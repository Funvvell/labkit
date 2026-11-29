use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RootKind {
    Vault,
    Data,
}

impl RootKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Vault => "vault",
            Self::Data => "data",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RootStatus {
    Active,
    Offline,
    Missing,
    Revoked,
}

impl RootStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Offline => "offline",
            Self::Missing => "missing",
            Self::Revoked => "revoked",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootSpec {
    #[serde(default)]
    pub root_id: Option<String>,
    pub path: String,
    pub kind: RootKind,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootRecord {
    pub root_id: String,
    pub path: String,
    pub path_key: String,
    pub kind: RootKind,
    pub project_id: Option<String>,
    pub label: Option<String>,
    pub status: RootStatus,
    pub last_scan_at: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HashKind {
    Full,
    Sampled,
    None,
}

impl HashKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Sampled => "sampled",
            Self::None => "none",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub file_id: String,
    pub root_id: String,
    pub rel_path: String,
    pub path_key: String,
    pub parent_key: Option<String>,
    pub name: String,
    pub name_lower: String,
    pub ext: Option<String>,
    pub kind: String,
    pub size: i64,
    pub mtime_ms: Option<i64>,
    pub content_hash: Option<String>,
    pub hash_kind: Option<String>,
    pub hash_state: String,
    pub text_state: String,
    pub thumb_state: String,
    pub file_attrs: Option<i64>,
    pub missing: bool,
    pub first_seen_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentInput {
    pub file_id: String,
    pub body: String,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub doc_id: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub initials: Option<String>,
    #[serde(default)]
    pub doc_type: Option<String>,
    #[serde(default)]
    pub date: Option<String>,
    #[serde(default)]
    pub tags: Option<String>,
    #[serde(default)]
    pub mtime_ms: Option<i64>,
    #[serde(default)]
    pub hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocHit {
    pub rowid: i64,
    pub file_id: Option<String>,
    pub path: String,
    pub kind: String,
    pub doc_id: Option<String>,
    pub project_id: Option<String>,
    pub title: String,
    pub initials: Option<String>,
    pub doc_type: Option<String>,
    pub date: Option<String>,
    pub tags: Option<String>,
    pub mtime_ms: Option<i64>,
    pub snippet: String,
    pub score: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub root_id: Option<String>,
    #[serde(default)]
    pub ext: Option<String>,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub min_size: Option<i64>,
    #[serde(default)]
    pub max_size: Option<i64>,
    #[serde(default)]
    pub modified_after_ms: Option<i64>,
    #[serde(default)]
    pub include_missing: bool,
    #[serde(default)]
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub file_id: String,
    pub root_id: String,
    pub rel_path: String,
    pub name: String,
    pub ext: Option<String>,
    pub kind: String,
    pub size: i64,
    pub mtime_ms: Option<i64>,
    pub content_hash: Option<String>,
    pub hash_kind: Option<String>,
    pub text_state: String,
    pub missing: bool,
    pub cloud: bool,
    pub score: i64,
    pub match_kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub scan_id: String,
    pub root_id: Option<String>,
    pub seen: u64,
    pub added: u64,
    pub updated: u64,
    pub removed: u64,
    pub status: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStats {
    pub roots: u64,
    pub entries: u64,
    pub files: u64,
    pub dirs: u64,
    pub hashed: u64,
    pub missing: u64,
    pub documents: u64,
    pub db_bytes: u64,
    pub thumb_bytes: u64,
    pub thumbnails: u64,
    pub last_scan_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbRecord {
    pub content_hash: String,
    pub file_id: Option<String>,
    pub width: i64,
    pub height: i64,
    pub format: String,
    pub bytes: i64,
    pub blob_path: String,
    pub created_at: String,
    pub last_used_at: String,
}
