use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, Result};
use crate::vault::atomic::{
    random_token, sha256_bytes, sha256_text, write_atomic, write_text_atomic,
};

pub const HISTORY_LIMIT: usize = 20;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryItem {
    pub id: String,
    pub path: String,
    pub created_at: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryContent {
    #[serde(flatten)]
    pub item: HistoryItem,
    pub text: String,
}

fn history_root(root: &Path) -> Result<PathBuf> {
    crate::vault::internal_directory(root, &["history"])
}

fn path_directory(root: &Path, rel: &str) -> Result<PathBuf> {
    Ok(history_root(root)?.join(&sha256_text(rel)[..32]))
}

fn valid_id(id: &str) -> bool {
    id.starts_with("h_")
        && id.len() == 26
        && id[2..]
            .chars()
            .all(|character| character.is_ascii_hexdigit())
}

pub fn save_history(root: &Path, rel: &str, bytes: &[u8]) -> Result<HistoryItem> {
    let directory = path_directory(root, rel)?;
    fs::create_dir_all(&directory)?;
    let metadata = fs::symlink_metadata(&directory)?;
    if labkit_path_guard::is_reparse_point(&metadata) || !metadata.is_dir() {
        return Err(AppError::new("OUT_OF_SCOPE", "unsafe history directory"));
    }
    let id = format!("h_{}", random_token()?);
    let created_at = Utc::now().to_rfc3339();
    let item = HistoryItem {
        id: id.clone(),
        path: rel.to_owned(),
        created_at,
        size: bytes.len() as u64,
        sha256: sha256_bytes(bytes),
    };
    write_atomic(&directory.join(format!("{id}.snapshot")), bytes)?;
    write_text_atomic(
        &directory.join(format!("{id}.json")),
        &serde_json::to_string_pretty(&item)?,
    )?;
    prune_history(&directory)?;
    Ok(item)
}

fn prune_history(directory: &Path) -> Result<()> {
    let mut items = read_history_directory(directory)?;
    items.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    for item in items.into_iter().skip(HISTORY_LIMIT) {
        let _ = fs::remove_file(directory.join(format!("{}.snapshot", item.id)));
        let _ = fs::remove_file(directory.join(format!("{}.json", item.id)));
    }
    Ok(())
}

fn read_history_directory(directory: &Path) -> Result<Vec<HistoryItem>> {
    let mut items = Vec::new();
    let directory_metadata = match fs::symlink_metadata(directory) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(items),
        Err(error) => return Err(error.into()),
    };
    if labkit_path_guard::is_reparse_point(&directory_metadata) || !directory_metadata.is_dir() {
        return Err(AppError::new("OUT_OF_SCOPE", "unsafe history directory"));
    }
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        if entry.path().extension().and_then(|value| value.to_str()) != Some("json") {
            continue;
        }
        let metadata = fs::symlink_metadata(entry.path())?;
        if labkit_path_guard::is_reparse_point(&metadata) || !metadata.is_file() {
            continue;
        }
        let bytes = match fs::read(entry.path()) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        };
        match serde_json::from_slice::<HistoryItem>(&bytes) {
            Ok(item) if valid_id(&item.id) => items.push(item),
            Ok(_) | Err(_) => {}
        }
    }
    Ok(items)
}

pub fn list_history(root: &Path, rel: &str) -> Result<Vec<HistoryItem>> {
    let mut items = read_history_directory(&path_directory(root, rel)?)?;
    items.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    Ok(items)
}

fn find_metadata(root: &Path, id: &str) -> Result<Option<(PathBuf, HistoryItem)>> {
    if !valid_id(id) {
        return Err(AppError::invalid("invalid history id"));
    }
    let base = history_root(root)?;
    if !base.exists() {
        return Ok(None);
    }
    for directory in fs::read_dir(base)? {
        let directory = directory?;
        let metadata = fs::symlink_metadata(directory.path())?;
        if labkit_path_guard::is_reparse_point(&metadata) || !metadata.is_dir() {
            continue;
        }
        let metadata_path = directory.path().join(format!("{id}.json"));
        let metadata = match fs::symlink_metadata(&metadata_path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        };
        if labkit_path_guard::is_reparse_point(&metadata) || !metadata.is_file() {
            continue;
        }
        let bytes = fs::read(metadata_path)?;
        let item: HistoryItem = serde_json::from_slice(&bytes)?;
        if item.id == id {
            return Ok(Some((directory.path(), item)));
        }
    }
    Ok(None)
}

pub fn read_history(root: &Path, id: &str) -> Result<Option<HistoryContent>> {
    let Some((directory, item)) = find_metadata(root, id)? else {
        return Ok(None);
    };
    let snapshot = directory.join(format!("{id}.snapshot"));
    let metadata = fs::symlink_metadata(&snapshot)?;
    if labkit_path_guard::is_reparse_point(&metadata) || !metadata.is_file() {
        return Err(AppError::new("OUT_OF_SCOPE", "unsafe history snapshot"));
    }
    let bytes = fs::read(snapshot)?;
    let text =
        String::from_utf8(bytes).map_err(|_| AppError::invalid("history snapshot is not UTF-8"))?;
    if sha256_text(&text) != item.sha256 {
        return Err(AppError::invalid("history snapshot checksum mismatch"));
    }
    Ok(Some(HistoryContent { item, text }))
}
