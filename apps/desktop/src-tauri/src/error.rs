use serde::Serialize;

use labkit_index_core::IndexError;
use labkit_path_guard::GuardError;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorPayload {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual_sha256: Option<String>,
}

impl AppError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            actual_sha256: None,
        }
    }

    pub fn conflict(actual_sha256: impl Into<String>) -> Self {
        Self {
            code: "CONFLICT",
            message: "file changed since it was read; disk content was not overwritten".into(),
            actual_sha256: Some(actual_sha256.into()),
        }
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new("NOT_FOUND", message)
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("INVALID_FORMAT", message)
    }

    pub fn io(error: impl std::fmt::Display) -> Self {
        Self::new("IO", error.to_string())
    }

    pub fn payload(&self) -> ErrorPayload {
        ErrorPayload {
            code: self.code.to_owned(),
            message: self.message.clone(),
            actual_sha256: self.actual_sha256.clone(),
        }
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}

impl From<GuardError> for AppError {
    fn from(value: GuardError) -> Self {
        use labkit_path_guard::GuardErrorKind;
        match value.kind {
            GuardErrorKind::OutOfScope => Self::new("OUT_OF_SCOPE", value.message),
            GuardErrorKind::NotFound => Self::not_found(value.message),
            GuardErrorKind::Io => Self::io(value.message),
        }
    }
}

impl From<IndexError> for AppError {
    fn from(value: IndexError) -> Self {
        match value {
            IndexError::RootNotFound(id) => Self::not_found(format!("root not found: {id}")),
            IndexError::EntryNotFound(path) => Self::not_found(format!("entry not found: {path}")),
            IndexError::InvalidRoot(message) | IndexError::InvalidQuery(message) => {
                Self::invalid(message)
            }
            IndexError::OverlappingRoot(message) => Self::new("CONFLICT", message),
            IndexError::Database(error) => Self::io(error),
            IndexError::Io(error) => Self::io(error),
            IndexError::Corrupt(message) => {
                Self::io(format!("index database is corrupt: {message}"))
            }
            IndexError::Other(message) => Self::new("INDEX_OFFLINE", message),
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(value: std::io::Error) -> Self {
        if value.kind() == std::io::ErrorKind::NotFound {
            Self::not_found(value.to_string())
        } else {
            Self::io(value)
        }
    }
}

impl From<serde_json::Error> for AppError {
    fn from(value: serde_json::Error) -> Self {
        Self::invalid(value.to_string())
    }
}

pub type Result<T> = std::result::Result<T, AppError>;
