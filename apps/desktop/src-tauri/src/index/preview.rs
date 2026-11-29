use std::fs;
use std::io::{Cursor, Read};

use base64::{engine::general_purpose::STANDARD, Engine};
use encoding_rs::{GBK, UTF_16BE, UTF_16LE, WINDOWS_1252};
use serde::Serialize;

use crate::error::Result;
use crate::vault::atomic::mtime_ms;
use labkit_path_guard::{is_cloud_placeholder, PathGuard};

pub const TEXT_READ_LIMIT: usize = 1024 * 1024;
pub const TEXT_CHAR_LIMIT: usize = 2_000_000;
pub const CSV_ROW_LIMIT: usize = 200;
pub const CSV_COLUMN_LIMIT: usize = 50;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveEntry {
    pub name: String,
    pub size: u64,
    pub compressed_size: u64,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub root_id: String,
    pub path: String,
    pub abs_path: String,
    pub name: String,
    pub kind: String,
    pub mime: Option<String>,
    pub size: u64,
    pub mtime_ms: u64,
    pub cloud: bool,
    pub truncated: bool,
    pub text: Option<String>,
    pub data_url: Option<String>,
    pub columns: Option<Vec<String>>,
    pub rows: Option<Vec<Vec<String>>>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub archive_entries: Option<Vec<ArchiveEntry>>,
}

pub fn preview_file(root_id: &str, guard: &PathGuard, rel: &str) -> Result<Preview> {
    let resolved = guard.resolve(rel)?;
    let metadata = fs::symlink_metadata(&resolved.path)?;
    let mut preview = Preview {
        root_id: root_id.to_owned(),
        path: resolved.rel.clone(),
        abs_path: resolved.path.to_string_lossy().into_owned(),
        name: resolved
            .path
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_default(),
        kind: if metadata.is_dir() {
            "directory"
        } else {
            "metadata"
        }
        .into(),
        mime: None,
        size: if metadata.is_file() {
            metadata.len()
        } else {
            0
        },
        mtime_ms: mtime_ms(&metadata),
        cloud: is_cloud_placeholder(&metadata),
        truncated: false,
        text: None,
        data_url: None,
        columns: None,
        rows: None,
        width: None,
        height: None,
        archive_entries: None,
    };
    if metadata.is_dir() {
        return Ok(preview);
    }
    if preview.cloud {
        preview.kind = "cloud".into();
        return Ok(preview);
    }
    let extension = resolved
        .path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    preview.mime = Some(mime_for_extension(&extension).to_owned());
    if matches!(extension.as_str(), "pdf") {
        preview.kind = "pdf".into();
        return Ok(preview);
    }
    if is_video_extension(&extension) {
        preview.kind = "video".into();
        return Ok(preview);
    }
    if is_audio_extension(&extension) {
        preview.kind = "audio".into();
        return Ok(preview);
    }
    if extension == "docx" {
        preview.kind = "docx".into();
        return Ok(preview);
    }
    if matches!(extension.as_str(), "xlsx" | "xlsm") {
        preview.kind = "xlsx".into();
        return Ok(preview);
    }
    if extension == "zip" {
        preview.kind = "archive".into();
        if let Ok((_, file)) = guard.open_read(&resolved.rel) {
            if let Ok(mut archive) = zip::ZipArchive::new(file) {
                let mut entries = Vec::new();
                for index in 0..archive.len().min(200) {
                    if let Ok(entry) = archive.by_index(index) {
                        entries.push(ArchiveEntry {
                            name: entry.name().to_owned(),
                            size: entry.size(),
                            compressed_size: entry.compressed_size(),
                            is_dir: entry.is_dir(),
                        });
                    }
                }
                preview.truncated = archive.len() > 200;
                preview.archive_entries = Some(entries);
            }
        }
        return Ok(preview);
    }
    if matches!(
        extension.as_str(),
        "doc" | "docm" | "ppt" | "pptx" | "xls" | "vsd" | "vsdx" | "msg" | "rtf"
    ) {
        preview.kind = "office-native".into();
        return Ok(preview);
    }
    if is_image_extension(&extension) {
        preview.kind = "image".into();
        if extension == "svg" {
            return Ok(preview);
        }
        if metadata.len() <= 16 * 1024 * 1024 {
            if let Ok((_, mut file)) = guard.open_read(&resolved.rel) {
                let mut bytes = Vec::with_capacity(metadata.len() as usize);
                if file
                    .by_ref()
                    .take(16 * 1024 * 1024)
                    .read_to_end(&mut bytes)
                    .is_ok()
                {
                    let mime = preview
                        .mime
                        .clone()
                        .unwrap_or_else(|| "application/octet-stream".into());
                    preview.data_url =
                        Some(format!("data:{mime};base64,{}", STANDARD.encode(&bytes)));
                    if let Ok(reader) =
                        image::ImageReader::new(Cursor::new(&bytes)).with_guessed_format()
                    {
                        if let Ok((width, height)) = reader.into_dimensions() {
                            preview.width = Some(width);
                            preview.height = Some(height);
                        }
                    }
                }
            }
        } else if metadata.len() <= 128 * 1024 * 1024 {
            if let Ok((_, mut file)) = guard.open_read(&resolved.rel) {
                let mut bytes = Vec::with_capacity(TEXT_READ_LIMIT);
                if file
                    .by_ref()
                    .take(TEXT_READ_LIMIT as u64)
                    .read_to_end(&mut bytes)
                    .is_ok()
                {
                    if let Ok(reader) =
                        image::ImageReader::new(Cursor::new(&bytes)).with_guessed_format()
                    {
                        if let Ok((width, height)) = reader.into_dimensions() {
                            preview.width = Some(width);
                            preview.height = Some(height);
                        }
                    }
                }
            }
        }
        return Ok(preview);
    }
    if !is_text_extension(&extension) {
        return Ok(preview);
    }
    let (_, mut file) = guard.open_read(&resolved.rel)?;
    let mut bytes = Vec::with_capacity((metadata.len() as usize).min(TEXT_READ_LIMIT));
    file.by_ref()
        .take(TEXT_READ_LIMIT as u64)
        .read_to_end(&mut bytes)?;
    preview.truncated = metadata.len() > TEXT_READ_LIMIT as u64;
    let Some(text) = decode_text(&bytes) else {
        preview.kind = "binary".into();
        return Ok(preview);
    };
    let text = if extension == "csv" || extension == "tsv" {
        let delimiter = if extension == "csv" { b',' } else { b'\t' };
        let (columns, rows) = parse_delimited(&text, delimiter);
        preview.kind = extension;
        preview.columns = Some(columns);
        preview.rows = Some(rows);
        text
    } else {
        preview.kind = "text".into();
        text
    };
    let text = truncate_chars(text, TEXT_CHAR_LIMIT, &mut preview.truncated);
    preview.text = Some(text);
    Ok(preview)
}

pub fn decode_text(bytes: &[u8]) -> Option<String> {
    let (encoded, strip_bom) = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        (&bytes[3..], true)
    } else if bytes.starts_with(&[0xFF, 0xFE]) {
        return Some(UTF_16LE.decode(&bytes[2..]).0.into_owned());
    } else if bytes.starts_with(&[0xFE, 0xFF]) {
        return Some(UTF_16BE.decode(&bytes[2..]).0.into_owned());
    } else {
        (bytes, false)
    };
    let _ = strip_bom;
    if let Ok(text) = std::str::from_utf8(encoded) {
        return Some(text.to_owned());
    }
    for encoding in [GBK, WINDOWS_1252] {
        let (text, _, malformed) = encoding.decode(encoded);
        if !malformed {
            return Some(text.into_owned());
        }
    }
    None
}

fn truncate_chars(mut text: String, limit: usize, truncated: &mut bool) -> String {
    if text.chars().count() > limit {
        text = text.chars().take(limit).collect();
        *truncated = true;
    }
    text
}

fn parse_delimited(text: &str, delimiter: u8) -> (Vec<String>, Vec<Vec<String>>) {
    let mut records: Vec<Vec<String>> = Vec::new();
    let mut row = Vec::new();
    let mut field = Vec::new();
    let mut quoted = false;
    let bytes = text.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        let byte = bytes[index];
        if quoted {
            if byte == b'"' {
                if index + 1 < bytes.len() && bytes[index + 1] == b'"' {
                    field.push(b'"');
                    index += 1;
                } else {
                    quoted = false;
                }
            } else {
                field.push(byte);
            }
        } else if byte == b'"' && field.is_empty() {
            quoted = true;
        } else if byte == delimiter {
            row.push(String::from_utf8_lossy(&field).into_owned());
            field.clear();
        } else if byte == b'\n' || byte == b'\r' {
            if byte == b'\r' && index + 1 < bytes.len() && bytes[index + 1] == b'\n' {
                index += 1;
            }
            row.push(String::from_utf8_lossy(&field).into_owned());
            field.clear();
            if row.len() > 1 || !row[0].is_empty() {
                records.push(std::mem::take(&mut row));
            }
            if records.len() >= CSV_ROW_LIMIT {
                break;
            }
        } else {
            field.push(byte);
        }
        index += 1;
    }
    if records.len() < CSV_ROW_LIMIT && (!field.is_empty() || !row.is_empty()) {
        row.push(String::from_utf8_lossy(&field).into_owned());
        records.push(row);
    }
    for record in &mut records {
        if record.len() > CSV_COLUMN_LIMIT {
            record.truncate(CSV_COLUMN_LIMIT);
        }
    }
    let columns = records.first().cloned().unwrap_or_default();
    let rows = records.into_iter().skip(1).collect();
    (columns, rows)
}

pub fn is_image_extension(extension: &str) -> bool {
    matches!(
        extension,
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "tif" | "tiff" | "svg" | "avif"
    )
}

pub fn is_video_extension(extension: &str) -> bool {
    matches!(extension, "mp4" | "m4v" | "mov" | "webm" | "mkv" | "avi")
}

pub fn is_audio_extension(extension: &str) -> bool {
    matches!(extension, "mp3" | "wav" | "flac" | "m4a" | "ogg" | "aac")
}

pub fn is_text_extension(extension: &str) -> bool {
    matches!(
        extension,
        "" | "txt"
            | "md"
            | "markdown"
            | "csv"
            | "tsv"
            | "fasta"
            | "fa"
            | "fna"
            | "ffn"
            | "fastq"
            | "fq"
            | "bed"
            | "vcf"
            | "gtf"
            | "gff"
            | "gff3"
            | "sam"
            | "json"
            | "jsonl"
            | "log"
            | "yaml"
            | "yml"
            | "toml"
            | "ini"
            | "cfg"
            | "py"
            | "r"
            | "rmd"
            | "tex"
            | "rs"
            | "js"
            | "jsx"
            | "ts"
            | "tsx"
            | "css"
            | "html"
            | "htm"
            | "xml"
    )
}

pub fn mime_for_extension(extension: &str) -> &'static str {
    match extension {
        "md" | "markdown" => "text/markdown",
        "txt" | "log" => "text/plain",
        "csv" => "text/csv",
        "tsv" => "text/tab-separated-values",
        "json" | "jsonl" => "application/json",
        "yaml" | "yml" => "application/yaml",
        "fasta" | "fa" | "fna" | "ffn" | "fastq" | "fq" | "bed" | "vcf" | "gtf" | "gff"
        | "gff3" | "sam" => "text/plain",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "m4a" => "audio/mp4",
        "ogg" => "audio/ogg",
        "aac" => "audio/aac",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" | "xlsm" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "zip" => "application/zip",
        "rtf" => "application/rtf",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_encodings_and_limits_csv() {
        assert_eq!(decode_text("中文".as_bytes()).as_deref(), Some("中文"));
        assert!(decode_text(&[0xFF, 0xFE, 0x41, 0x00]).is_some());
        let mut text = String::from("a,b\n");
        for index in 0..250 {
            text.push_str(&format!("{index},{index}\n"));
        }
        let (columns, rows) = parse_delimited(&text, b',');
        assert_eq!(columns, vec!["a", "b"]);
        assert!(rows.len() < CSV_ROW_LIMIT);
    }
}
