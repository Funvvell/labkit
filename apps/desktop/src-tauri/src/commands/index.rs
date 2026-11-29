use labkit_index_core::{DocHit, FileEntry, IndexStats, RootSpec, ScanReport, SearchHit};
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, Result};
use crate::index::{IndexManager, Preview, ThumbnailResult};
use crate::state::AppState;

pub(crate) async fn blocking<F, T>(operation: F) -> Result<T>
where
    F: FnOnce() -> Result<T> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .map_err(AppError::io)?
}

#[tauri::command]
pub async fn index_sync_roots(
    state: State<'_, AppState>,
    app: AppHandle,
    roots: Vec<RootSpec>,
) -> Result<Vec<labkit_index_core::RootRecord>> {
    let manager = state.index.clone();
    let directories = roots
        .iter()
        .map(|root| root.path.clone())
        .collect::<Vec<_>>();
    let records = blocking(move || manager.sync_roots(roots)).await?;
    for directory in directories {
        if let Err(error) = app.asset_protocol_scope().allow_directory(directory, true) {
            eprintln!("asset protocol scope for data root failed: {error}");
        }
    }
    Ok(records)
}

#[tauri::command]
pub async fn index_scan(state: State<'_, AppState>, root_id: Option<String>) -> Result<ScanReport> {
    let manager = state.index.clone();
    blocking(move || manager.scan(root_id)).await
}

#[tauri::command]
pub fn index_cancel(state: State<'_, AppState>) -> bool {
    state.index.cancel()
}

#[tauri::command]
pub async fn index_rebuild(state: State<'_, AppState>) -> Result<ScanReport> {
    let manager = state.index.clone();
    blocking(move || manager.rebuild()).await
}

#[tauri::command]
pub async fn index_list_dir(
    state: State<'_, AppState>,
    root_id: String,
    path: String,
) -> Result<Vec<FileEntry>> {
    let manager = state.index.clone();
    blocking(move || manager.list_dir(&root_id, &path)).await
}

#[tauri::command]
pub async fn index_search_files(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<SearchHit>> {
    let manager = state.index.clone();
    blocking(move || manager.search_files(&query)).await
}

#[tauri::command]
pub async fn index_search_docs(state: State<'_, AppState>, query: String) -> Result<Vec<DocHit>> {
    let manager = state.index.clone();
    blocking(move || manager.search_docs(&query)).await
}

#[tauri::command]
pub async fn index_preview(
    state: State<'_, AppState>,
    root_id: String,
    path: String,
) -> Result<Preview> {
    let manager: IndexManager = state.index.clone();
    blocking(move || manager.preview(&root_id, &path)).await
}

#[tauri::command]
pub async fn index_thumbnail(
    state: State<'_, AppState>,
    root_id: String,
    path: String,
) -> Result<ThumbnailResult> {
    let manager = state.index.clone();
    blocking(move || manager.thumbnail(&root_id, &path)).await
}

#[tauri::command]
pub async fn index_stats(state: State<'_, AppState>) -> Result<IndexStats> {
    let manager = state.index.clone();
    blocking(move || manager.stats()).await
}

#[tauri::command]
pub async fn index_clear_thumbs(state: State<'_, AppState>) -> Result<u64> {
    let manager = state.index.clone();
    blocking(move || manager.clear_thumbs()).await
}

#[tauri::command]
pub async fn file_reveal(state: State<'_, AppState>, root_id: String, path: String) -> Result<()> {
    let manager = state.index.clone();
    blocking(move || manager.file_reveal(&root_id, &path)).await
}

#[tauri::command]
pub async fn file_open(state: State<'_, AppState>, root_id: String, path: String) -> Result<()> {
    let manager = state.index.clone();
    blocking(move || manager.file_open(&root_id, &path)).await
}

#[tauri::command]
pub async fn file_read_binary(
    state: State<'_, AppState>,
    root_id: String,
    path: String,
) -> Result<Response> {
    let manager = state.index.clone();
    let bytes =
        blocking(move || manager.file_read_binary(&root_id, &path, 64 * 1024 * 1024)).await?;
    Ok(Response::new(bytes))
}
