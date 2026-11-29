use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

use crate::error::{IndexError, Result};
use crate::types::HashKind;
use unicode_normalization::UnicodeNormalization;

pub const SAMPLE_CHUNK: usize = 1024 * 1024;
pub const FULL_HASH_LIMIT: u64 = 64 * 1024 * 1024;

pub fn normalize_path_key(path: &str) -> String {
    path.replace('\\', "/")
        .nfc()
        .collect::<String>()
        .to_lowercase()
}

pub fn random_file_id() -> Result<String> {
    crate::error::random_id("f")
}

pub fn hash_reader<R: Read + Seek>(reader: &mut R, size: u64) -> Result<(String, HashKind)> {
    if size <= FULL_HASH_LIMIT {
        return Ok((full_hash_reader(reader)?, HashKind::Full));
    }
    Ok((sample_hash_reader(reader, size)?, HashKind::Sampled))
}

pub fn full_hash_reader<R: Read + Seek>(reader: &mut R) -> Result<String> {
    reader.seek(SeekFrom::Start(0))?;
    let mut hasher = blake3::Hasher::new();
    let mut buffer = vec![0_u8; SAMPLE_CHUNK];
    loop {
        let count = reader.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    Ok(hasher.finalize().to_hex().to_string())
}

pub fn sample_hash_reader<R: Read + Seek>(reader: &mut R, size: u64) -> Result<String> {
    let head_len = (size as usize).min(SAMPLE_CHUNK);
    let tail_len = (size.saturating_sub(head_len as u64) as usize).min(SAMPLE_CHUNK);
    reader.seek(SeekFrom::Start(0))?;
    let mut head = vec![0_u8; head_len];
    reader.read_exact(&mut head)?;
    let mut tail = vec![0_u8; tail_len];
    if tail_len > 0 {
        reader.seek(SeekFrom::Start(size - tail_len as u64))?;
        reader.read_exact(&mut tail)?;
    }
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"labkit-sampled-v1\0");
    hasher.update(&size.to_le_bytes());
    hasher.update(&head);
    hasher.update(&tail);
    Ok(hasher.finalize().to_hex().to_string())
}

pub fn hash_file(path: &std::path::Path) -> Result<(String, HashKind)> {
    let mut file = File::open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() {
        return Err(IndexError::Other(format!(
            "{} is not a file",
            path.display()
        )));
    }
    hash_reader(&mut file, metadata.len())
}
