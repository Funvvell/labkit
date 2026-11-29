use std::fs;
use std::io::{Cursor, Read};
use std::path::Path;

use base64::{engine::general_purpose::STANDARD, Engine};
use labkit_index_core::ThumbRecord;
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::error::{AppError, Result};
use crate::index::preview::is_image_extension;
use labkit_path_guard::{is_cloud_placeholder, PathGuard};

pub const THUMBNAIL_SIZE: u32 = 256;
pub const THUMBNAIL_READ_LIMIT: u64 = 128 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailResult {
    pub root_id: String,
    pub path: String,
    pub content_hash: String,
    pub mime: String,
    pub width: u32,
    pub height: u32,
    pub data_url: String,
}

pub fn generate_thumbnail(
    root_id: &str,
    guard: &PathGuard,
    rel: &str,
    thumbnail_directory: &Path,
) -> Result<(ThumbnailResult, ThumbRecord)> {
    let resolved = guard.resolve(rel)?;
    let extension = resolved
        .path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !is_image_extension(&extension) {
        return Err(AppError::invalid(
            "thumbnail requested for a non-image file",
        ));
    }
    let metadata = fs::symlink_metadata(&resolved.path)?;
    if is_cloud_placeholder(&metadata) {
        return Err(AppError::new(
            "INDEX_OFFLINE",
            "cloud placeholder was not downloaded",
        ));
    }
    if metadata.len() > THUMBNAIL_READ_LIMIT {
        return Err(AppError::invalid("image exceeds thumbnail read limit"));
    }
    let (_, mut file) = guard.open_read(&resolved.rel)?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.by_ref()
        .take(THUMBNAIL_READ_LIMIT)
        .read_to_end(&mut bytes)?;
    let content_hash = Sha256::digest(&bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let reader = image::ImageReader::new(Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|error| AppError::invalid(error.to_string()))?;
    let (width, height) = reader
        .into_dimensions()
        .map_err(|error| AppError::invalid(error.to_string()))?;
    if u64::from(width).saturating_mul(u64::from(height)) > 100_000_000 {
        return Err(AppError::invalid(
            "image dimensions exceed safe thumbnail limit",
        ));
    }
    let image = image::ImageReader::new(Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|error| AppError::invalid(error.to_string()))?
        .decode()
        .map_err(|error| AppError::invalid(error.to_string()))?;
    let thumbnail = image.thumbnail(THUMBNAIL_SIZE, THUMBNAIL_SIZE);
    let mut encoded = Cursor::new(Vec::new());
    thumbnail
        .write_to(&mut encoded, image::ImageFormat::Png)
        .map_err(|error| AppError::invalid(error.to_string()))?;
    let png = encoded.into_inner();
    fs::create_dir_all(thumbnail_directory)?;
    let blob_path = thumbnail_directory.join(format!("{content_hash}.png"));
    crate::vault::atomic::write_atomic(&blob_path, &png)?;
    let now = chrono::Utc::now().to_rfc3339();
    let record = ThumbRecord {
        content_hash: content_hash.clone(),
        file_id: None,
        width: i64::from(thumbnail.width()),
        height: i64::from(thumbnail.height()),
        format: "png".into(),
        bytes: png.len() as i64,
        blob_path: blob_path.to_string_lossy().into_owned(),
        created_at: now.clone(),
        last_used_at: now,
    };
    let result = ThumbnailResult {
        root_id: root_id.to_owned(),
        path: resolved.rel,
        content_hash,
        mime: "image/png".into(),
        width: thumbnail.width(),
        height: thumbnail.height(),
        data_url: format!("data:image/png;base64,{}", STANDARD.encode(png)),
    };
    Ok((result, record))
}
