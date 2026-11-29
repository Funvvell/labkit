use std::path::PathBuf;

use rusqlite;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum IndexError {
    #[error("database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("invalid root: {0}")]
    InvalidRoot(String),
    #[error("root not found: {0}")]
    RootNotFound(String),
    #[error("entry not found: {0}")]
    EntryNotFound(String),
    #[error("overlapping roots: {0}")]
    OverlappingRoot(String),
    #[error("invalid query: {0}")]
    InvalidQuery(String),
    #[error("corrupt index database: {0}")]
    Corrupt(String),
    #[error("{0}")]
    Other(String),
}

impl IndexError {
    pub fn is_corruption(&self) -> bool {
        match self {
            Self::Corrupt(_) => true,
            Self::Database(error) => matches!(
                error,
                rusqlite::Error::SqliteFailure(_, Some(message))
                    if message.contains("malformed")
                        || message.contains("not a database")
                        || message.contains("corrupt")
            ),
            _ => false,
        }
    }
}

pub type Result<T> = std::result::Result<T, IndexError>;

pub fn random_id(prefix: &str) -> Result<String> {
    let mut bytes = [0_u8; 16];
    getrandom::getrandom(&mut bytes)
        .map_err(|error| IndexError::Other(format!("random id: {error}")))?;
    Ok(format!(
        "{prefix}_{}",
        bytes
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    ))
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

pub fn canonical_display(path: &std::path::Path) -> String {
    path.to_string_lossy().into_owned()
}

pub fn db_sidecars(path: &std::path::Path) -> [PathBuf; 2] {
    [
        PathBuf::from(format!("{}-wal", path.display())),
        PathBuf::from(format!("{}-shm", path.display())),
    ]
}
