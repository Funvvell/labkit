use serde::Serialize;
use tauri::{AppHandle, Emitter};

use labkit_index_core::{RootStatus, ScanReport};

pub const VAULT_CHANGED: &str = "vault://changed";
pub const SCAN_PROGRESS: &str = "index://scan-progress";
pub const INDEX_CHANGED: &str = "index://changed";
pub const SCAN_COMPLETE: &str = "index://scan-complete";
pub const ROOT_STATUS: &str = "index://root-status";
pub const INDEX_ERROR: &str = "index://error";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultChanged {
    pub paths: Vec<String>,
    pub operation: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub scan_id: String,
    pub root_id: Option<String>,
    pub phase: String,
    pub seen: u64,
    pub total: u64,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexChanged {
    pub root_id: Option<String>,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RootStatusChanged {
    pub root_id: String,
    pub status: RootStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexErrorEvent {
    pub scope: String,
    pub code: String,
    pub message: String,
    pub recovered: bool,
}

pub fn emit_vault_changed(app: &AppHandle, paths: Vec<String>, operation: &str) {
    let _ = app.emit(
        VAULT_CHANGED,
        VaultChanged {
            paths,
            operation: operation.to_owned(),
        },
    );
}

pub fn emit_scan_progress(app: &AppHandle, payload: ScanProgress) {
    let _ = app.emit(SCAN_PROGRESS, payload);
}

pub fn emit_index_changed(app: &AppHandle, root_id: Option<String>, paths: Vec<String>) {
    let _ = app.emit(INDEX_CHANGED, IndexChanged { root_id, paths });
}

pub fn emit_scan_complete(app: &AppHandle, report: ScanReport) {
    let _ = app.emit(SCAN_COMPLETE, report);
}

pub fn emit_root_status(app: &AppHandle, payload: RootStatusChanged) {
    let _ = app.emit(ROOT_STATUS, payload);
}

pub fn emit_index_error(app: &AppHandle, scope: &str, code: &str, message: &str, recovered: bool) {
    let _ = app.emit(
        INDEX_ERROR,
        IndexErrorEvent {
            scope: scope.to_owned(),
            code: code.to_owned(),
            message: message.to_owned(),
            recovered,
        },
    );
}
