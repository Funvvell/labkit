pub(crate) mod atomic;
mod config;
mod history;
mod trash;

pub use config::{read_config, remember_vault, write_config};
pub use history::{list_history, read_history, save_history, HistoryContent, HistoryItem};
pub use trash::{clear_trash, list_trash, restore_trash, trash_path, TrashItem};

use std::fs::{self, File, OpenOptions};
use std::io::Read;
use std::path::{Path, PathBuf};

use fs2::FileExt;
use labkit_path_guard::{is_reparse_point, PathGuard};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, Result};
use atomic::{mtime_ms, random_token, sha256_bytes, sha256_text, write_atomic, write_text_atomic};

pub const VAULT_SCHEMA: u32 = 1;
pub const VAULT_MARKER_DIR: &str = ".labkit";
pub const READ_FILE_LIMIT: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub root: String,
    pub name: String,
    pub schema_version: u32,
    pub project_count: usize,
    pub marker: bool,
    pub writable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSnapshot {
    pub path: String,
    pub text: String,
    pub sha256: String,
    pub mtime_ms: u64,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultListEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub mtime_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleResult {
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultMarker {
    schema_version: u32,
    created_at: String,
    app_version: String,
}

#[derive(Debug, Clone)]
pub struct VaultSession {
    pub root: PathBuf,
    pub guard: PathGuard,
}

impl VaultSession {
    pub fn open(root: impl AsRef<Path>) -> Result<Self> {
        let guard = PathGuard::new(root)?;
        let marker = read_marker(guard.root())?;
        if marker.schema_version != VAULT_SCHEMA {
            return Err(AppError::invalid(format!(
                "unsupported vault schema {}; expected {VAULT_SCHEMA}",
                marker.schema_version
            )));
        }
        Ok(Self {
            root: guard.root().to_path_buf(),
            guard,
        })
    }

    pub fn info(&self) -> Result<VaultInfo> {
        inspect_vault(&self.root)
    }

    pub fn read_text(&self, rel: &str) -> Result<VaultSnapshot> {
        let (resolved, mut file) = self.guard.open_read(rel)?;
        let metadata = file.metadata()?;
        if metadata.len() > READ_FILE_LIMIT as u64 {
            return Err(AppError::invalid(format!(
                "file exceeds the {READ_FILE_LIMIT}-byte vault read limit"
            )));
        }
        let mut bytes = Vec::with_capacity(metadata.len() as usize);
        file.read_to_end(&mut bytes)?;
        let text = String::from_utf8(bytes)
            .map_err(|_| AppError::invalid(format!("{} is not UTF-8", resolved.rel)))?;
        Ok(VaultSnapshot {
            path: resolved.rel,
            sha256: sha256_bytes(text.as_bytes()),
            mtime_ms: mtime_ms(&metadata),
            size: metadata.len(),
            text,
        })
    }

    pub fn read_batch(&self, paths: &[String]) -> Result<Vec<VaultSnapshot>> {
        paths.iter().map(|path| self.read_text(path)).collect()
    }

    pub fn list_dir(&self, rel: &str) -> Result<Vec<VaultListEntry>> {
        let resolved = self.guard.resolve(rel)?;
        if !resolved.path.is_dir() {
            return Err(AppError::invalid(format!(
                "{} is not a directory",
                resolved.rel
            )));
        }
        let mut entries = Vec::new();
        for entry in fs::read_dir(&resolved.path)? {
            let entry = entry?;
            let name = entry.file_name();
            if name
                .to_string_lossy()
                .eq_ignore_ascii_case(VAULT_MARKER_DIR)
            {
                continue;
            }
            let metadata = entry.metadata()?;
            if is_reparse_point(&metadata) {
                continue;
            }
            if !metadata.is_file() && !metadata.is_dir() {
                continue;
            }
            let path = entry.path();
            let relative = path
                .strip_prefix(&self.root)
                .map_err(|_| AppError::new("OUT_OF_SCOPE", "directory entry escaped the vault"))?
                .to_string_lossy()
                .replace('\\', "/");
            entries.push(VaultListEntry {
                path: relative,
                name: name.to_string_lossy().into_owned(),
                is_dir: metadata.is_dir(),
                size: if metadata.is_file() {
                    metadata.len()
                } else {
                    0
                },
                mtime_ms: mtime_ms(&metadata),
            });
        }
        entries.sort_by(|left, right| {
            right
                .is_dir
                .cmp(&left.is_dir)
                .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
        });
        Ok(entries)
    }

    pub fn write_text(
        &self,
        rel: &str,
        text: &str,
        expected_sha256: Option<&str>,
    ) -> Result<VaultSnapshot> {
        let normalized = labkit_path_guard::normalize_rel(rel)?;
        if normalized.is_empty() {
            return Err(AppError::invalid("cannot write the vault root"));
        }
        if let Some(expected) = expected_sha256 {
            if expected != "new"
                && (expected.len() != 64
                    || !expected
                        .chars()
                        .all(|character| character.is_ascii_hexdigit()))
            {
                return Err(AppError::invalid(
                    "expectedSha256 must be \"new\" or a 64-character SHA-256 hex digest",
                ));
            }
        }
        ensure_parent_directories(&self.guard, &normalized)?;
        let (_lock_file, parent_lock) = lock_path(&self.root, &self.guard, &normalized)?;
        let current = read_current_bytes(&self.guard, &normalized)?;
        if let Some(expected) = expected_sha256 {
            let actual = current
                .as_ref()
                .map(|(bytes, _)| sha256_bytes(bytes))
                .unwrap_or_else(|| "missing".to_owned());
            let valid = if expected == "new" {
                current.is_none()
            } else {
                actual.eq_ignore_ascii_case(expected)
            };
            if !valid {
                return Err(AppError::conflict(actual));
            }
        }
        if let Some((bytes, _)) = &current {
            save_history(&self.root, &normalized, bytes)?;
        }
        write_atomic(&parent_lock.resolved.path, text.as_bytes())?;
        self.read_text(&normalized)
    }

    pub fn create_bundle(
        &self,
        folder: &str,
        files: &[(String, String)],
        dirs: &[String],
    ) -> Result<BundleResult> {
        let normalized_folder = labkit_path_guard::normalize_rel(folder)?;
        if normalized_folder.is_empty() {
            return Err(AppError::invalid("bundle folder cannot be the vault root"));
        }
        let target = self.guard.resolve(&normalized_folder)?;
        if target.path.exists() {
            return Err(AppError::new(
                "CONFLICT",
                format!("bundle target already exists: {normalized_folder}"),
            ));
        }
        ensure_parent_directories(&self.guard, &normalized_folder)?;
        let target_lock = self.guard.lock_parent(&normalized_folder)?;
        let target_path = target_lock.resolved.path.clone();
        let parent = target_path
            .parent()
            .ok_or_else(|| AppError::io("bundle target has no parent"))?;
        let staging = loop {
            let candidate = parent.join(format!(".labkit-bundle-{}", random_token()?));
            if !candidate.exists() {
                break candidate;
            }
        };
        fs::create_dir(&staging)?;
        let result = (|| {
            let staging_guard = PathGuard::new(&staging)?;
            for relative in dirs {
                let normalized = labkit_path_guard::normalize_rel(relative)?;
                let folder_prefix = format!("{normalized_folder}/");
                let normalized = normalized
                    .strip_prefix(&folder_prefix)
                    .unwrap_or(&normalized);
                if normalized.is_empty() {
                    return Err(AppError::invalid("bundle directory path cannot be empty"));
                }
                ensure_parent_directories(&staging_guard, normalized)?;
                let _parent_lock = staging_guard.lock_parent(normalized)?;
                fs::create_dir_all(&staging_guard.resolve(normalized)?.path)?;
            }
            for (relative, text) in files {
                let normalized = labkit_path_guard::normalize_rel(relative)?;
                let folder_prefix = format!("{normalized_folder}/");
                let normalized = normalized
                    .strip_prefix(&folder_prefix)
                    .unwrap_or(&normalized);
                if normalized.is_empty() {
                    return Err(AppError::invalid("bundle file path cannot be empty"));
                }
                ensure_parent_directories(&staging_guard, normalized)?;
                let _parent_lock = staging_guard.lock_parent(normalized)?;
                write_atomic(&staging_guard.resolve(normalized)?.path, text.as_bytes())?;
            }
            fs::rename(&staging, &target_path)?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_dir_all(&staging);
        }
        result?;
        Ok(BundleResult {
            path: normalized_folder,
        })
    }

    pub fn trash(&self, rel: &str) -> Result<TrashItem> {
        let _lock = lock_path(&self.root, &self.guard, rel)?;
        trash_path(&self.root, &self.guard, rel)
    }

    pub fn restore_trash(&self, id: &str) -> Result<TrashItem> {
        let item = list_trash(&self.root)?
            .into_iter()
            .find(|item| item.id == id)
            .ok_or_else(|| AppError::not_found(format!("trash item not found: {id}")))?;
        ensure_parent_directories(&self.guard, &item.original_rel_path)?;
        let _lock = lock_path(&self.root, &self.guard, &item.original_rel_path)?;
        restore_trash(&self.root, &self.guard, id)
    }

    pub fn clear_trash(&self) -> Result<u64> {
        clear_trash(&self.root)
    }

    pub fn list_trash(&self) -> Result<Vec<TrashItem>> {
        list_trash(&self.root)
    }

    pub fn history_list(&self, rel: &str) -> Result<Vec<HistoryItem>> {
        let normalized = labkit_path_guard::normalize_rel(rel)?;
        list_history(&self.root, &normalized)
    }

    pub fn history_read(&self, id: &str) -> Result<HistoryContent> {
        read_history(&self.root, id)?
            .ok_or_else(|| AppError::not_found(format!("history item not found: {id}")))
    }

    pub fn history_restore(
        &self,
        id: &str,
        expected_sha256: Option<&str>,
    ) -> Result<VaultSnapshot> {
        let history = self.history_read(id)?;
        let normalized = labkit_path_guard::normalize_rel(&history.item.path)?;
        if let Some(expected) = expected_sha256 {
            if expected.len() != 64
                || !expected
                    .chars()
                    .all(|character| character.is_ascii_hexdigit())
            {
                return Err(AppError::invalid(
                    "expectedSha256 must be a SHA-256 hex digest",
                ));
            }
        }
        self.write_text(&normalized, &history.text, expected_sha256)
    }

    pub fn save_conflict_copy(&self, rel: &str, text: &str) -> Result<VaultSnapshot> {
        let normalized = labkit_path_guard::normalize_rel(rel)?;
        let source = Path::new(&normalized);
        let file_name = source.file_name().unwrap_or_default().to_string_lossy();
        let (stem, extension) = file_name
            .rsplit_once('.')
            .map(|(stem, extension)| (stem, format!(".{extension}")))
            .unwrap_or((&file_name, String::new()));
        let directory = internal_directory(&self.root, &["conflicts"])?;
        let path = directory.join(format!(
            "{stem}.conflict-{}-{}{extension}",
            chrono::Utc::now().format("%Y%m%d-%H%M%S"),
            random_token()?
        ));
        write_atomic(&path, text.as_bytes())?;
        let relative = path
            .strip_prefix(&self.root)
            .map_err(|_| AppError::new("OUT_OF_SCOPE", "conflict copy escaped the vault"))?
            .to_string_lossy()
            .replace('\\', "/");
        Ok(VaultSnapshot {
            path: relative,
            text: text.to_owned(),
            sha256: sha256_text(text),
            mtime_ms: mtime_ms(&fs::metadata(&path)?),
            size: text.len() as u64,
        })
    }
}

fn ensure_parent_directories(guard: &PathGuard, rel: &str) -> Result<()> {
    let resolved = guard.resolve(rel)?;
    if let Some(parent) = resolved.path.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent)?;
        }
    }
    Ok(())
}

pub(crate) fn internal_directory(root: &Path, parts: &[&str]) -> Result<PathBuf> {
    let mut current = root.join(VAULT_MARKER_DIR);
    let metadata = fs::symlink_metadata(&current)?;
    if is_reparse_point(&metadata) || !metadata.is_dir() {
        return Err(AppError::new("OUT_OF_SCOPE", "unsafe .labkit directory"));
    }
    for part in parts {
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(metadata) => {
                if is_reparse_point(&metadata) || !metadata.is_dir() {
                    return Err(AppError::new(
                        "OUT_OF_SCOPE",
                        "unsafe internal vault directory",
                    ));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                match fs::create_dir(&current) {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                        let metadata = fs::symlink_metadata(&current)?;
                        if is_reparse_point(&metadata) || !metadata.is_dir() {
                            return Err(AppError::new(
                                "OUT_OF_SCOPE",
                                "unsafe internal vault directory",
                            ));
                        }
                    }
                    Err(error) => return Err(error.into()),
                }
            }
            Err(error) => return Err(error.into()),
        }
    }
    Ok(current)
}

fn lock_path(
    root: &Path,
    guard: &PathGuard,
    rel: &str,
) -> Result<(File, labkit_path_guard::ParentLock)> {
    let normalized = labkit_path_guard::normalize_rel(rel)?;
    let lock_directory = internal_directory(root, &["locks"])?;
    let lock_path = lock_directory.join(format!("{}.lock", sha256_text(&normalized)));
    if let Ok(metadata) = fs::symlink_metadata(&lock_path) {
        if is_reparse_point(&metadata) || !metadata.is_file() {
            return Err(AppError::new("OUT_OF_SCOPE", "unsafe vault lock file"));
        }
    }
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x0020_0000);
    }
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
    let file = options.open(lock_path)?;
    let lock_metadata = file.metadata()?;
    if is_reparse_point(&lock_metadata) || !lock_metadata.is_file() {
        return Err(AppError::new("OUT_OF_SCOPE", "unsafe vault lock file"));
    }
    file.lock_exclusive()?;
    let parent = guard.lock_parent(&normalized)?;
    Ok((file, parent))
}

fn read_current_bytes(
    guard: &PathGuard,
    rel: &str,
) -> Result<Option<(Vec<u8>, std::fs::Metadata)>> {
    match guard.open_read(rel) {
        Ok((_, mut file)) => {
            let metadata = file.metadata()?;
            if metadata.len() > READ_FILE_LIMIT as u64 {
                return Err(AppError::invalid("current file exceeds vault read limit"));
            }
            let mut bytes = Vec::with_capacity(metadata.len() as usize);
            file.read_to_end(&mut bytes)?;
            String::from_utf8(bytes.clone())
                .map_err(|_| AppError::invalid("current vault file is not UTF-8"))?;
            Ok(Some((bytes, metadata)))
        }
        Err(error) if error.kind == labkit_path_guard::GuardErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn read_marker(root: &Path) -> Result<VaultMarker> {
    let directory = root.join(VAULT_MARKER_DIR);
    let metadata = fs::symlink_metadata(&directory)?;
    if is_reparse_point(&metadata) || !metadata.is_dir() {
        return Err(AppError::new("OUT_OF_SCOPE", "unsafe .labkit directory"));
    }
    let path = directory.join("vault.json");
    let marker_metadata = fs::symlink_metadata(&path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            AppError::not_found("vault marker is missing")
        } else {
            error.into()
        }
    })?;
    if is_reparse_point(&marker_metadata) || !marker_metadata.is_file() {
        return Err(AppError::new("OUT_OF_SCOPE", "unsafe vault marker"));
    }
    let bytes = fs::read(&path)?;
    let marker: VaultMarker = serde_json::from_slice(&bytes)?;
    Ok(marker)
}

fn inspect_vault(root: &Path) -> Result<VaultInfo> {
    let marker = read_marker(root)?;
    let projects = root.join("projects");
    let project_count = if projects.is_dir() {
        fs::read_dir(projects)?
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false))
            .count()
    } else {
        0
    };
    Ok(VaultInfo {
        root: root.to_string_lossy().into_owned(),
        name: root
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        schema_version: marker.schema_version,
        project_count,
        marker: true,
        writable: !fs::metadata(root)?.permissions().readonly(),
    })
}

const README: &str = r#"# LabKit 项目库

Markdown 是唯一真源。课题位于 `projects/<folder>/`，记录位于其 `records/` 目录，任务位于 `tasks.md`。索引、缩略图和回收站均可从 Markdown 与数据文件重建。
"#;

fn write_initial_files(root: &Path, sample: bool) -> Result<()> {
    fs::create_dir_all(root.join("projects"))?;
    fs::create_dir_all(root.join("templates"))?;
    let marker = VaultMarker {
        schema_version: VAULT_SCHEMA,
        created_at: chrono::Utc::now().to_rfc3339(),
        app_version: env!("CARGO_PKG_VERSION").to_owned(),
    };
    write_text_atomic(&root.join("README.md"), README)?;
    write_text_atomic(
        &root.join(VAULT_MARKER_DIR).join("vault.json"),
        &serde_json::to_string_pretty(&marker)?,
    )?;
    write_text_atomic(
        &root.join("templates").join("project.md"),
        "---\nlabkit: project\nschema: 1\nid: p_REPLACE\ntitle: 新课题\nstatus: planning\ncreated: 2026-11-29\nupdated: 2026-11-29\ntags: []\n---\n\n# 新课题\n",
    )?;
    write_text_atomic(
        &root.join("templates").join("tasks.md"),
        "---\nlabkit: tasks\nschema: 1\nproject: p_REPLACE\n---\n\n- [ ] 新任务 ^t_REPLACE\n",
    )?;
    write_text_atomic(
        &root.join("templates").join("record-experiment.md"),
        "---\nlabkit: record\nschema: 1\nid: r_REPLACE\nproject: p_REPLACE\ntype: experiment\ndate: 2026-11-29\ntitle: 新实验记录\ntags: []\nfiles: []\n---\n\n# 新实验记录\n",
    )?;
    write_text_atomic(
        &root.join("templates").join("record-meeting.md"),
        "---\nlabkit: record\nschema: 1\nid: r_REPLACE\nproject: p_REPLACE\ntype: meeting\ndate: 2026-11-29\ntitle: 新会议记录\ntags: []\nfiles: []\n---\n\n# 新会议记录\n",
    )?;
    write_text_atomic(
        &root.join("templates").join("record-result.md"),
        "---\nlabkit: record\nschema: 1\nid: r_REPLACE\nproject: p_REPLACE\ntype: result\ndate: 2026-11-29\ntitle: 新结果记录\ntags: []\nfiles: []\n---\n\n# 新结果记录\n",
    )?;
    if sample {
        let samples = [
            ("liver-iri", "小鼠肝损伤模型", "active"),
            ("metabolic-cohort", "滇中人群代谢综合征队列", "active"),
            ("gastric-ihc", "胃癌 IHC 定量与预后", "planning"),
        ];
        for (slug, title, status) in samples {
            let project_id = format!("p_{}", random_token()?);
            let record_id = format!("r_{}", random_token()?);
            let task_id = format!("t_{}", random_token()?);
            let folder = root.join("projects").join(slug);
            fs::create_dir_all(folder.join("records"))?;
            write_text_atomic(
                &folder.join("project.md"),
                &format!("---\nlabkit: project\nschema: 1\nid: {project_id}\ntitle: {title}\nslug: {slug}\nstatus: {status}\ncreated: 2026-11-29\nupdated: 2026-11-29\ntags: [示例]\n---\n\n# {title}\n\n## 目标\n在这里记录研究目标与进展。\n\n## 下一步\n明确下一步行动。\n"),
            )?;
            write_text_atomic(
                &folder.join("tasks.md"),
                &format!("---\nlabkit: tasks\nschema: 1\nproject: {project_id}\n---\n\n# 任务\n\n- [ ] 阅读示例记录 ^{task_id}\n"),
            )?;
            write_text_atomic(
                &folder.join("records").join("welcome.md"),
                &format!("---\nlabkit: record\nschema: 1\nid: {record_id}\nproject: {project_id}\ntype: note\ndate: 2026-11-29\ntitle: 欢迎使用 LabKit\ntags: [示例]\nfiles: []\n---\n\n# 欢迎使用 LabKit\n\n这是示例记录。Markdown 内容可以自由编辑。\n"),
            )?;
            if slug == "liver-iri" {
                fs::create_dir_all(folder.join("data"))?;
                write_text_atomic(
                    &folder.join("data").join("week8.csv"),
                    "group,animal,fibrosis_area\ncontrol,1,0.12\nccl4,1,0.38\n",
                )?;
                write_text_atomic(
                    &folder.join("records").join("week8-result.md"),
                    &format!("---\nlabkit: record\nschema: 1\nid: {}\nproject: {project_id}\ntype: result\ndate: 2026-11-29\ntitle: 第 8 周纤维化统计\ntags: [示例, 结果]\nfiles:\n  - root: self\n    path: data/week8.csv\n---\n\n# 第 8 周纤维化统计\n\n## 结果\n给药组纤维化面积高于对照组。\n", random_token()?),
                )?;
            }
        }
    }
    Ok(())
}

pub fn create_vault(
    parent_path: impl AsRef<Path>,
    name: &str,
    sample: bool,
) -> Result<VaultSession> {
    let normalized_name = labkit_path_guard::normalize_rel(name)?;
    if normalized_name.is_empty() || normalized_name.contains('/') {
        return Err(AppError::invalid(
            "vault name must be one safe path component",
        ));
    }
    let parent = parent_path.as_ref().to_path_buf();
    fs::create_dir_all(&parent)?;
    let parent = parent.canonicalize()?;
    let target = parent.join(&normalized_name);
    if target.exists() {
        return Err(AppError::new(
            "CONFLICT",
            format!("vault target already exists: {}", target.display()),
        ));
    }
    let staging = loop {
        let candidate = parent.join(format!(".labkit-vault-{}", random_token()?));
        if !candidate.exists() {
            break candidate;
        }
    };
    fs::create_dir(&staging)?;
    let result: Result<()> = (|| {
        fs::create_dir(staging.join(VAULT_MARKER_DIR))?;
        write_initial_files(&staging, sample)?;
        fs::rename(&staging, &target)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result?;
    VaultSession::open(target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Barrier};

    fn fixture() -> (tempfile::TempDir, VaultSession) {
        let temp = tempfile::tempdir().unwrap();
        let session = create_vault(temp.path(), "vault", false).unwrap();
        (temp, session)
    }

    #[test]
    fn cas_conflict_preserves_disk_and_history_is_capped() {
        let (_temp, session) = fixture();
        let mut latest = None;
        let mut original_hash = None;
        for index in 0..25 {
            let expected = latest
                .as_ref()
                .map(|snapshot: &VaultSnapshot| snapshot.sha256.as_str());
            let snapshot = session
                .write_text("projects/p/project.md", &format!("v{index}"), expected)
                .unwrap();
            original_hash.get_or_insert_with(|| snapshot.sha256.clone());
            latest = Some(snapshot);
        }
        assert_eq!(
            session.history_list("projects/p/project.md").unwrap().len(),
            history::HISTORY_LIMIT
        );
        let stale = session.write_text(
            "projects/p/project.md",
            "bad",
            Some(&original_hash.unwrap()),
        );
        assert!(stale.is_err());
        assert_eq!(
            session.read_text("projects/p/project.md").unwrap().text,
            "v24"
        );
        let history = session.history_list("projects/p/project.md").unwrap();
        let snapshot = session.history_read(&history[0].id).unwrap();
        assert_eq!(snapshot.text, "v23");
        session
            .history_restore(&history[0].id, Some(&latest.as_ref().unwrap().sha256))
            .unwrap();
        assert_eq!(
            session.read_text("projects/p/project.md").unwrap().text,
            "v23"
        );
    }

    #[test]
    fn concurrent_cas_allows_exactly_one_writer() {
        let (_temp, session) = fixture();
        let initial = session
            .write_text("projects/p/project.md", "base", None)
            .unwrap();
        let barrier = Arc::new(Barrier::new(8));
        let mut threads = Vec::new();
        for index in 0..8 {
            let session = session.clone();
            let barrier = barrier.clone();
            let expected = initial.sha256.clone();
            threads.push(std::thread::spawn(move || {
                barrier.wait();
                session.write_text(
                    "projects/p/project.md",
                    &format!("writer-{index}"),
                    Some(&expected),
                )
            }));
        }
        let mut successes = 0;
        let mut conflicts = 0;
        for thread in threads {
            match thread.join().unwrap() {
                Ok(_) => successes += 1,
                Err(error) if error.code == "CONFLICT" => conflicts += 1,
                Err(error) => panic!("unexpected write error: {error}"),
            }
        }
        assert_eq!((successes, conflicts), (1, 7));
        assert!(session
            .read_text("projects/p/project.md")
            .unwrap()
            .text
            .starts_with("writer-"));
    }

    #[test]
    fn trash_restores_original_path() {
        let (_temp, session) = fixture();
        session
            .write_text("projects/p/project.md", "body", None)
            .unwrap();
        let item = session.trash("projects/p/project.md").unwrap();
        assert_eq!(session.list_trash().unwrap().len(), 1);
        session.restore_trash(&item.id).unwrap();
        assert_eq!(
            session.read_text("projects/p/project.md").unwrap().text,
            "body"
        );
        let conflict = session
            .save_conflict_copy("projects/p/project.md", "mine")
            .unwrap();
        assert!(conflict.path.starts_with(".labkit/conflicts/"));
        session.trash("projects/p/project.md").unwrap();
        assert_eq!(session.clear_trash().unwrap(), 1);
    }

    #[test]
    fn bundle_success_does_not_leave_internal_staging_files() {
        let (_temp, session) = fixture();
        session
            .create_bundle(
                "projects/p",
                &[
                    ("project.md".into(), "# P".into()),
                    ("records/r.md".into(), "# R".into()),
                ],
                &[
                    "data".into(),
                    "outputs".into(),
                    "records".into(),
                    "stages".into(),
                ],
            )
            .unwrap();
        assert_eq!(
            session.read_text("projects/p/records/r.md").unwrap().text,
            "# R"
        );
        assert!(session.root.join("projects/p/data").is_dir());
        assert!(session.root.join("projects/p/outputs").is_dir());
        assert!(session.root.join("projects/p/stages").is_dir());
        assert!(!session.root.join("projects/p/.labkit").exists());
    }

    #[test]
    fn bundle_failure_leaves_no_target() {
        let (_temp, session) = fixture();
        let error = session.create_bundle("projects/p", &[("../escape".into(), "x".into())], &[]);
        assert!(error.is_err());
        assert!(!session.root.join("projects/p").exists());
    }
}
