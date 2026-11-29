use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, Result};
use crate::vault::atomic::{random_token, write_text_atomic};
use labkit_path_guard::PathGuard;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashItem {
    pub id: String,
    pub original_rel_path: String,
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub trashed_at: String,
}

fn trash_root(root: &Path) -> Result<PathBuf> {
    crate::vault::internal_directory(root, &["trash"])
}

fn valid_id(id: &str) -> bool {
    id.starts_with("trash_")
        && id.len() == 30
        && id[6..]
            .chars()
            .all(|character| character.is_ascii_hexdigit())
}

fn item_directory(root: &Path, id: &str) -> Result<PathBuf> {
    if !valid_id(id) {
        return Err(AppError::invalid("invalid trash id"));
    }
    Ok(trash_root(root)?.join(id))
}

pub fn trash_path(root: &Path, guard: &PathGuard, rel: &str) -> Result<TrashItem> {
    let source = guard.resolve(rel)?;
    if source.rel.is_empty() {
        return Err(AppError::invalid("cannot trash the vault root"));
    }
    let metadata = fs::symlink_metadata(&source.path)?;
    if metadata.file_type().is_symlink() {
        return Err(AppError::new("OUT_OF_SCOPE", "cannot trash a link"));
    }
    let base = trash_root(root)?;
    let id = format!("trash_{}", random_token()?);
    let destination = base.join(&id);
    fs::create_dir(&destination)?;
    let item = TrashItem {
        id: id.clone(),
        original_rel_path: source.rel.clone(),
        name: source
            .path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        is_dir: metadata.is_dir(),
        size: if metadata.is_file() {
            metadata.len()
        } else {
            0
        },
        trashed_at: Utc::now().to_rfc3339(),
    };
    let data = destination.join("data");
    if let Err(error) = fs::rename(&source.path, &data) {
        let _ = fs::remove_dir_all(&destination);
        return Err(error.into());
    }
    if let Err(error) = write_text_atomic(
        &destination.join("metadata.json"),
        &serde_json::to_string_pretty(&item)?,
    ) {
        let _ = fs::rename(&data, &source.path);
        let _ = fs::remove_dir_all(&destination);
        return Err(error);
    }
    Ok(item)
}

pub fn list_trash(root: &Path) -> Result<Vec<TrashItem>> {
    let base = trash_root(root)?;
    if !base.exists() {
        return Ok(Vec::new());
    }
    let mut items = Vec::new();
    for entry in fs::read_dir(base)? {
        let entry = entry?;
        let entry_metadata = fs::symlink_metadata(entry.path())?;
        if labkit_path_guard::is_reparse_point(&entry_metadata) || !entry_metadata.is_dir() {
            continue;
        }
        let name = entry.file_name();
        let Some(id) = name.to_str() else { continue };
        if !valid_id(id) {
            continue;
        }
        let metadata_path = entry.path().join("metadata.json");
        let metadata = match fs::symlink_metadata(&metadata_path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        };
        if labkit_path_guard::is_reparse_point(&metadata) || !metadata.is_file() {
            continue;
        }
        let bytes = match fs::read(&metadata_path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        };
        match serde_json::from_slice::<TrashItem>(&bytes) {
            Ok(item) if item.id == id => items.push(item),
            Ok(_) | Err(_) => {}
        }
    }
    items.sort_by(|left, right| right.trashed_at.cmp(&left.trashed_at));
    Ok(items)
}

pub fn restore_trash(root: &Path, guard: &PathGuard, id: &str) -> Result<TrashItem> {
    let directory = item_directory(root, id)?;
    let directory_metadata = fs::symlink_metadata(&directory).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            AppError::not_found(format!("trash item not found: {id}"))
        } else {
            error.into()
        }
    })?;
    if labkit_path_guard::is_reparse_point(&directory_metadata) || !directory_metadata.is_dir() {
        return Err(AppError::new("OUT_OF_SCOPE", "unsafe trash item directory"));
    }
    let metadata_path = directory.join("metadata.json");
    let metadata_file = fs::symlink_metadata(&metadata_path)?;
    if labkit_path_guard::is_reparse_point(&metadata_file) || !metadata_file.is_file() {
        return Err(AppError::new("OUT_OF_SCOPE", "unsafe trash metadata"));
    }
    let bytes = fs::read(&metadata_path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            AppError::not_found(format!("trash item not found: {id}"))
        } else {
            error.into()
        }
    })?;
    let item: TrashItem = serde_json::from_slice(&bytes)?;
    if item.id != id {
        return Err(AppError::invalid("trash metadata id mismatch"));
    }
    let target = guard.resolve(&item.original_rel_path)?;
    if target.path.exists() {
        return Err(AppError::new(
            "CONFLICT",
            format!("restore target already exists: {}", item.original_rel_path),
        ));
    }
    let data = directory.join("data");
    let data_metadata = fs::symlink_metadata(&data)
        .map_err(|_| AppError::new("INVALID_FORMAT", "trash payload is missing"))?;
    if labkit_path_guard::is_reparse_point(&data_metadata) {
        return Err(AppError::new("OUT_OF_SCOPE", "unsafe trash payload"));
    }
    if let Some(parent) = target.path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(&data, &target.path)?;
    let _ = fs::remove_file(&metadata_path);
    let _ = fs::remove_dir(&directory);
    Ok(item)
}

pub fn clear_trash(root: &Path) -> Result<u64> {
    let base = trash_root(root)?;
    if !base.exists() {
        return Ok(0);
    }
    let mut removed = 0;
    for entry in fs::read_dir(base)? {
        let entry = entry?;
        let entry_metadata = fs::symlink_metadata(entry.path())?;
        if labkit_path_guard::is_reparse_point(&entry_metadata) {
            return Err(AppError::new("OUT_OF_SCOPE", "unsafe trash entry"));
        }
        if entry_metadata.is_dir() {
            fs::remove_dir_all(entry.path())?;
            removed += 1;
        }
    }
    Ok(removed)
}
