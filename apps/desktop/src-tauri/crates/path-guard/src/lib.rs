//! Fail-closed, platform-neutral relative path validation plus no-follow opens.
//!
//! Every caller resolves against a canonical root. Existing links/reparse points are
//! rejected component by component and the final opened handle is checked again.

use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const MAX_REL_CHARS: usize = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum GuardErrorKind {
    OutOfScope,
    NotFound,
    Io,
}

#[derive(Debug, Error, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[error("{message}")]
pub struct GuardError {
    pub kind: GuardErrorKind,
    pub message: String,
}

impl GuardError {
    pub fn out_of_scope(message: impl Into<String>) -> Self {
        Self {
            kind: GuardErrorKind::OutOfScope,
            message: message.into(),
        }
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self {
            kind: GuardErrorKind::NotFound,
            message: message.into(),
        }
    }

    pub fn io(message: impl Into<String>) -> Self {
        Self {
            kind: GuardErrorKind::Io,
            message: message.into(),
        }
    }
}

impl From<io::Error> for GuardError {
    fn from(value: io::Error) -> Self {
        let kind = if value.kind() == io::ErrorKind::NotFound {
            GuardErrorKind::NotFound
        } else {
            GuardErrorKind::Io
        };
        Self {
            kind,
            message: value.to_string(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct ResolvedPath {
    pub root: PathBuf,
    pub path: PathBuf,
    pub rel: String,
}

/// Keeps a checked parent directory handle alive while a same-directory write commits.
#[derive(Debug)]
pub struct ParentLock {
    pub resolved: ResolvedPath,
    _directory: Option<File>,
}

#[derive(Debug, Clone)]
pub struct PathGuard {
    root: PathBuf,
}

fn reserved_name(segment: &str) -> bool {
    let base = segment
        .split(['.', ' '])
        .next()
        .unwrap_or(segment)
        .trim_end_matches(['.', ' '])
        .to_ascii_uppercase();
    if matches!(
        base.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CLOCK$" | "CONIN$" | "CONOUT$"
    ) {
        return true;
    }
    let digits = base
        .strip_prefix("COM")
        .or_else(|| base.strip_prefix("LPT"));
    matches!(
        digits,
        Some("1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
    ) || matches!(digits, Some("¹" | "²" | "³"))
}

/// Normalize a user-facing relative path. An empty string denotes the root.
pub fn normalize_rel(raw: &str) -> Result<String, GuardError> {
    if raw.chars().count() > MAX_REL_CHARS {
        return Err(GuardError::out_of_scope("relative path is too long"));
    }
    if raw.chars().any(char::is_control) {
        return Err(GuardError::out_of_scope(
            "relative path contains NUL or control characters",
        ));
    }
    let slashed = raw.replace('\\', "/");
    if slashed.contains(':') {
        return Err(GuardError::out_of_scope(
            "drive paths and alternate data streams are forbidden",
        ));
    }
    if slashed.starts_with('/') || Path::new(&slashed).is_absolute() {
        return Err(GuardError::out_of_scope("absolute paths are forbidden"));
    }
    if slashed.is_empty() {
        return Ok(String::new());
    }
    let parsed = Path::new(&slashed);
    let mut parts = Vec::new();
    for component in parsed.components() {
        match component {
            Component::Normal(value) => {
                let part = value.to_string_lossy();
                if part.is_empty() || part == "." || part == ".." {
                    return Err(GuardError::out_of_scope("invalid path component"));
                }
                if part.ends_with('.') || part.ends_with(' ') {
                    return Err(GuardError::out_of_scope(
                        "trailing dots and spaces are forbidden",
                    ));
                }
                if part.eq_ignore_ascii_case(".labkit") {
                    return Err(GuardError::out_of_scope(".labkit is an internal directory"));
                }
                if reserved_name(&part) {
                    return Err(GuardError::out_of_scope(
                        "Windows reserved device names are forbidden",
                    ));
                }
                parts.push(part.into_owned());
            }
            Component::CurDir => {
                return Err(GuardError::out_of_scope(
                    "dot path components are forbidden",
                ));
            }
            Component::ParentDir => {
                return Err(GuardError::out_of_scope("parent traversal is forbidden"));
            }
            Component::RootDir | Component::Prefix(_) => {
                return Err(GuardError::out_of_scope("absolute paths are forbidden"));
            }
        }
    }
    if parts.is_empty() {
        return Err(GuardError::out_of_scope("invalid relative path"));
    }
    Ok(parts.join("/"))
}

pub fn is_reparse_point(metadata: &fs::Metadata) -> bool {
    if metadata.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0000_0400;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn is_cloud_placeholder(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
        const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x0004_0000;
        let attributes = metadata.file_attributes();
        attributes & (FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | FILE_ATTRIBUTE_RECALL_ON_OPEN) != 0
    }
    #[cfg(not(windows))]
    {
        let _ = metadata;
        false
    }
}

pub fn canonical_root(root: impl AsRef<Path>) -> Result<PathBuf, GuardError> {
    let root = root.as_ref();
    let metadata = fs::symlink_metadata(root)?;
    if is_reparse_point(&metadata) {
        return Err(GuardError::out_of_scope("root is a link or reparse point"));
    }
    let canonical = root.canonicalize()?;
    if !canonical.is_dir() {
        return Err(GuardError::out_of_scope("root is not a directory"));
    }
    Ok(canonical)
}

impl PathGuard {
    pub fn new(root: impl AsRef<Path>) -> Result<Self, GuardError> {
        let root = root.as_ref().to_path_buf();
        Ok(Self {
            root: canonical_root(root)?,
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn resolve_root(&self) -> ResolvedPath {
        ResolvedPath {
            root: self.root.clone(),
            path: self.root.clone(),
            rel: String::new(),
        }
    }

    pub fn resolve(&self, raw: &str) -> Result<ResolvedPath, GuardError> {
        let rel = normalize_rel(raw)?;
        if rel.is_empty() {
            self.check_root()?;
            return Ok(self.resolve_root());
        }
        let mut current = self.root.clone();
        let parts: Vec<&str> = rel.split('/').collect();
        let mut first_missing = None;
        for (index, part) in parts.iter().enumerate() {
            current.push(part);
            match fs::symlink_metadata(&current) {
                Ok(metadata) => {
                    if is_reparse_point(&metadata) {
                        return Err(GuardError::out_of_scope(format!(
                            "link or reparse point is forbidden: {}",
                            current.display()
                        )));
                    }
                    if !metadata.is_file() && !metadata.is_dir() {
                        return Err(GuardError::out_of_scope("target is not a regular item"));
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    first_missing = Some(index);
                    break;
                }
                Err(error) => return Err(error.into()),
            }
        }
        let checked = if let Some(index) = first_missing {
            let ancestor = self.root.join(parts[..index].join("/"));
            let canonical_ancestor = ancestor.canonicalize()?;
            if !canonical_ancestor.starts_with(&self.root) {
                return Err(GuardError::out_of_scope("ancestor escapes the root"));
            }
            canonical_ancestor.join(parts[index..].join("/"))
        } else {
            let canonical = current.canonicalize()?;
            if !canonical.starts_with(&self.root) {
                return Err(GuardError::out_of_scope("target escapes the root"));
            }
            canonical
        };
        Ok(ResolvedPath {
            root: self.root.clone(),
            path: checked,
            rel,
        })
    }

    fn check_root(&self) -> Result<(), GuardError> {
        let metadata = fs::symlink_metadata(&self.root)?;
        if is_reparse_point(&metadata) || !metadata.is_dir() {
            return Err(GuardError::out_of_scope(
                "root is no longer a safe directory",
            ));
        }
        Ok(())
    }

    /// Open a regular file without following the final link/reparse point and
    /// validate the opened handle as well as the pathname.
    pub fn open_read(&self, raw: &str) -> Result<(ResolvedPath, File), GuardError> {
        let resolved = self.resolve(raw)?;
        if resolved.rel.is_empty() {
            return Err(GuardError::out_of_scope("root is not a file"));
        }
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            #[cfg(target_os = "linux")]
            let no_follow = 0x0002_0000;
            #[cfg(target_os = "macos")]
            let no_follow = 0x0000_0100;
            #[cfg(not(any(target_os = "linux", target_os = "macos")))]
            let no_follow = 0;
            options.custom_flags(no_follow);
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
            const FILE_SHARE_READ: u32 = 0x0000_0001;
            const FILE_SHARE_WRITE: u32 = 0x0000_0002;
            options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
            options.share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE);
        }
        let file = match options.open(&resolved.path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Err(GuardError::not_found(format!(
                    "file does not exist: {}",
                    resolved.rel
                )));
            }
            Err(error) => return Err(error.into()),
        };
        let metadata = file.metadata()?;
        if !metadata.is_file() || is_reparse_point(&metadata) {
            return Err(GuardError::out_of_scope(
                "opened target is not a safe regular file",
            ));
        }
        Ok((resolved, file))
    }

    /// Re-resolve immediately before a write and hold a handle to its parent.
    pub fn lock_parent(&self, raw: &str) -> Result<ParentLock, GuardError> {
        let resolved = self.resolve(raw)?;
        if resolved.rel.is_empty() {
            return Err(GuardError::out_of_scope("cannot write the root"));
        }
        let parent = resolved
            .path
            .parent()
            .ok_or_else(|| GuardError::out_of_scope("target has no parent"))?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
            const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
            const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
            const FILE_SHARE_READ: u32 = 0x0000_0001;
            const FILE_SHARE_WRITE: u32 = 0x0000_0002;
            let mut options = OpenOptions::new();
            options.read(true);
            options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS);
            options.share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE);
            let directory = options.open(parent)?;
            let metadata = directory.metadata()?;
            if !metadata.is_dir() || metadata.file_attributes() & 0x0000_0400 != 0 {
                return Err(GuardError::out_of_scope("unsafe parent directory"));
            }
            Ok(ParentLock {
                resolved,
                _directory: Some(directory),
            })
        }
        #[cfg(not(windows))]
        {
            let metadata = fs::symlink_metadata(parent)?;
            if !metadata.is_dir() || is_reparse_point(&metadata) {
                return Err(GuardError::out_of_scope("unsafe parent directory"));
            }
            Ok(ParentLock {
                resolved,
                _directory: None,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_windows_separators() {
        assert_eq!(
            normalize_rel("projects\\p1\\project.md").unwrap(),
            "projects/p1/project.md"
        );
        assert_eq!(normalize_rel("").unwrap(), "");
    }

    #[test]
    fn rejects_traversal_ads_reserved_and_internal_paths() {
        for bad in [
            "../secret",
            "a/../b",
            "C:/Windows/win.ini",
            "\\\\server\\share\\x",
            "/etc/passwd",
            "file.txt:stream",
            "bad\0name",
            "CON.txt",
            "LPT9.md",
            "COM1",
            "name.",
            "name ",
            ".labkit/vault.json",
            "a/.LABKIT/x",
            "./file",
        ] {
            assert!(normalize_rel(bad).is_err(), "accepted unsafe path: {bad:?}");
        }
    }

    #[test]
    fn resolves_inside_canonical_root() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::create_dir(temp.path().join("a")).unwrap();
        std::fs::write(temp.path().join("a/file.txt"), "x").unwrap();
        let guard = PathGuard::new(temp.path()).unwrap();
        let resolved = guard.resolve("a/file.txt").unwrap();
        assert!(resolved.path.starts_with(guard.root()));
        #[cfg(windows)]
        assert!(resolved.path.to_string_lossy().starts_with("\\\\?\\"));
        assert!(guard.open_read("a/file.txt").is_ok());
        assert!(guard.open_read("missing.txt").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_directory_junctions() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("target");
        std::fs::create_dir(&target).unwrap();
        let link = temp.path().join("junction");
        let status = std::process::Command::new("cmd.exe")
            .args(["/D", "/C", "mklink", "/J"])
            .arg(&link)
            .arg(&target)
            .status();
        if !matches!(status, Ok(status) if status.success()) {
            return;
        }
        let guard = PathGuard::new(temp.path()).unwrap();
        assert!(guard.resolve("junction").is_err());
        assert!(guard.resolve("junction/file.txt").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_symlink_when_os_allows_creating_one() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("target.txt");
        std::fs::write(&target, "secret").unwrap();
        let link = temp.path().join("link.txt");
        if std::os::windows::fs::symlink_file(&target, &link).is_err() {
            return;
        }
        let guard = PathGuard::new(temp.path()).unwrap();
        assert!(guard.resolve("link.txt").is_err());
        assert!(guard.open_read("link.txt").is_err());
    }
}
