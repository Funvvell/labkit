use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, Result};
use crate::events::emit_vault_changed;
use crate::state::AppState;
use crate::vault::{
    self, BundleResult, HistoryContent, HistoryItem, TrashItem, VaultInfo, VaultListEntry,
    VaultSnapshot,
};

async fn blocking<F, T>(operation: F) -> Result<T>
where
    F: FnOnce() -> Result<T> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .map_err(AppError::io)?
}

#[tauri::command]
pub async fn vault_create(
    state: State<'_, AppState>,
    app: AppHandle,
    parent_path: String,
    name: String,
    sample: Option<bool>,
) -> Result<VaultInfo> {
    let state_value = state.inner().clone();
    let session =
        blocking(move || vault::create_vault(&parent_path, &name, sample.unwrap_or(false))).await?;
    vault::remember_vault(&session.root)?;
    state_value.index.set_vault(&session.root)?;
    state_value.set_vault(session.clone());
    state_value.index.request_reconcile();
    if let Err(error) = app
        .asset_protocol_scope()
        .allow_directory(&session.root, true)
    {
        eprintln!("asset protocol scope for vault failed: {error}");
    }
    emit_vault_changed(
        &app,
        vec![session.root.to_string_lossy().into_owned()],
        "created",
    );
    session.info()
}

#[tauri::command]
pub async fn vault_open(
    state: State<'_, AppState>,
    app: AppHandle,
    path: String,
) -> Result<VaultInfo> {
    let state_value = state.inner().clone();
    let session = blocking(move || vault::VaultSession::open(&path)).await?;
    vault::remember_vault(&session.root)?;
    state_value.index.set_vault(&session.root)?;
    state_value.set_vault(session.clone());
    state_value.index.request_reconcile();
    if let Err(error) = app
        .asset_protocol_scope()
        .allow_directory(&session.root, true)
    {
        eprintln!("asset protocol scope for vault failed: {error}");
    }
    emit_vault_changed(
        &app,
        vec![session.root.to_string_lossy().into_owned()],
        "opened",
    );
    session.info()
}

#[tauri::command]
pub async fn vault_info(state: State<'_, AppState>) -> Result<VaultInfo> {
    let state_value = state.inner().clone();
    blocking(move || state_value.current_vault()?.info()).await
}

#[tauri::command]
pub async fn vault_read_text(state: State<'_, AppState>, path: String) -> Result<VaultSnapshot> {
    let state_value = state.inner().clone();
    blocking(move || state_value.current_vault()?.read_text(&path)).await
}

#[tauri::command]
pub async fn vault_write_text(
    state: State<'_, AppState>,
    app: AppHandle,
    path: String,
    text: String,
    expected_sha256: Option<String>,
) -> Result<VaultSnapshot> {
    let state_value = state.inner().clone();
    let command_state = state_value.clone();
    let snapshot = blocking(move || {
        command_state
            .current_vault()?
            .write_text(&path, &text, expected_sha256.as_deref())
    })
    .await?;
    state_value.index.request_reconcile();
    emit_vault_changed(&app, vec![snapshot.path.clone()], "written");
    Ok(snapshot)
}

#[tauri::command]
pub async fn vault_read_batch(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<VaultSnapshot>> {
    let state_value = state.inner().clone();
    blocking(move || state_value.current_vault()?.read_batch(&paths)).await
}

#[tauri::command]
pub async fn vault_list_dir(
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<VaultListEntry>> {
    let state_value = state.inner().clone();
    blocking(move || state_value.current_vault()?.list_dir(&path)).await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleFile {
    pub path: String,
    pub text: String,
}

#[tauri::command]
pub async fn vault_create_bundle(
    state: State<'_, AppState>,
    app: AppHandle,
    folder: String,
    files: Vec<BundleFile>,
    dirs: Option<Vec<String>>,
) -> Result<BundleResult> {
    let state_value = state.inner().clone();
    let files: Vec<(String, String)> = files
        .into_iter()
        .map(|file| (file.path, file.text))
        .collect();
    let dirs = dirs.unwrap_or_default();
    let command_state = state_value.clone();
    let result = blocking(move || {
        command_state
            .current_vault()?
            .create_bundle(&folder, &files, &dirs)
    })
    .await?;
    state_value.index.request_reconcile();
    emit_vault_changed(&app, vec![result.path.clone()], "bundle-created");
    Ok(result)
}

#[tauri::command]
pub async fn vault_trash(
    state: State<'_, AppState>,
    app: AppHandle,
    path: String,
) -> Result<TrashItem> {
    let state_value = state.inner().clone();
    let command_state = state_value.clone();
    let item = blocking(move || command_state.current_vault()?.trash(&path)).await?;
    state_value.index.request_reconcile();
    emit_vault_changed(&app, vec![item.original_rel_path.clone()], "trashed");
    Ok(item)
}

#[tauri::command]
pub async fn vault_list_trash(state: State<'_, AppState>) -> Result<Vec<TrashItem>> {
    let state_value = state.inner().clone();
    blocking(move || {
        let session = state_value.current_vault()?;
        vault::list_trash(&session.root)
    })
    .await
}

#[tauri::command]
pub async fn vault_restore_trash(
    state: State<'_, AppState>,
    app: AppHandle,
    id: String,
) -> Result<TrashItem> {
    let state_value = state.inner().clone();
    let command_state = state_value.clone();
    let item = blocking(move || command_state.current_vault()?.restore_trash(&id)).await?;
    state_value.index.request_reconcile();
    emit_vault_changed(&app, vec![item.original_rel_path.clone()], "restored");
    Ok(item)
}

#[tauri::command]
pub async fn vault_clear_trash(state: State<'_, AppState>, app: AppHandle) -> Result<u64> {
    let state_value = state.inner().clone();
    let removed = blocking(move || state_value.current_vault()?.clear_trash()).await?;
    emit_vault_changed(&app, vec![".labkit/trash".into()], "trash-cleared");
    Ok(removed)
}

#[tauri::command]
pub async fn vault_history_list(
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<HistoryItem>> {
    let state_value = state.inner().clone();
    blocking(move || state_value.current_vault()?.history_list(&path)).await
}

#[tauri::command]
pub async fn vault_history_read(state: State<'_, AppState>, id: String) -> Result<HistoryContent> {
    let state_value = state.inner().clone();
    blocking(move || state_value.current_vault()?.history_read(&id)).await
}

#[tauri::command]
pub async fn vault_history_restore(
    state: State<'_, AppState>,
    app: AppHandle,
    id: String,
    expected_sha256: Option<String>,
) -> Result<VaultSnapshot> {
    let state_value = state.inner().clone();
    let command_state = state_value.clone();
    let snapshot = blocking(move || {
        command_state
            .current_vault()?
            .history_restore(&id, expected_sha256.as_deref())
    })
    .await?;
    state_value.index.request_reconcile();
    emit_vault_changed(&app, vec![snapshot.path.clone()], "history-restored");
    Ok(snapshot)
}

#[tauri::command]
pub async fn vault_save_conflict_copy(
    state: State<'_, AppState>,
    app: AppHandle,
    path: String,
    text: String,
) -> Result<VaultSnapshot> {
    let state_value = state.inner().clone();
    let snapshot = blocking(move || {
        state_value
            .current_vault()?
            .save_conflict_copy(&path, &text)
    })
    .await?;
    emit_vault_changed(&app, vec![snapshot.path.clone()], "conflict-copy");
    Ok(snapshot)
}

#[tauri::command]
pub async fn config_read() -> Result<Value> {
    blocking(vault::read_config).await
}

#[tauri::command]
pub async fn config_write(config: Value) -> Result<Value> {
    blocking(move || {
        vault::write_config(&config)?;
        vault::read_config()
    })
    .await
}
