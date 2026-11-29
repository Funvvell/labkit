use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use getrandom::getrandom;
use sha2::{Digest, Sha256};

use crate::error::{AppError, Result};

pub fn sha256_bytes(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>()
}

pub fn sha256_text(text: &str) -> String {
    sha256_bytes(text.as_bytes())
}

pub fn mtime_ms(metadata: &fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub fn random_token() -> Result<String> {
    let mut bytes = [0_u8; 12];
    getrandom(&mut bytes).map_err(AppError::io)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

pub fn unique_temp_path(parent: &Path, label: &str) -> Result<PathBuf> {
    for _ in 0..128 {
        let candidate = parent.join(format!(".{label}.{}.tmp", random_token()?));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err(AppError::io("could not allocate a unique temporary path"))
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::io("atomic write target has no parent"))?;
    let temporary = unique_temp_path(parent, "labkit-write")?;
    let result = (|| {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(0x0020_0000);
        }
        let mut file = options.open(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, path)?;
        sync_parent_best_effort(parent);
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

pub fn write_text_atomic(path: &Path, text: &str) -> Result<()> {
    write_atomic(path, text.as_bytes())
}

fn sync_parent_best_effort(parent: &Path) {
    if let Ok(directory) = File::open(parent) {
        let _ = directory.sync_all();
    }
}
