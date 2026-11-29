mod commands;
mod config_name;
mod error;
mod events;
mod index;
mod native_preview;
mod state;
mod vault;

pub use error::{AppError, ErrorPayload, Result};
pub use state::AppState;

use tauri::{Manager, WindowEvent};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::vault_create,
            commands::vault_open,
            commands::vault_info,
            commands::vault_read_text,
            commands::vault_write_text,
            commands::vault_read_batch,
            commands::vault_list_dir,
            commands::vault_create_bundle,
            commands::vault_trash,
            commands::vault_list_trash,
            commands::vault_restore_trash,
            commands::vault_clear_trash,
            commands::vault_history_list,
            commands::vault_history_read,
            commands::vault_history_restore,
            commands::vault_save_conflict_copy,
            commands::config_read,
            commands::config_write,
            commands::index_sync_roots,
            commands::index_scan,
            commands::index_cancel,
            commands::index_rebuild,
            commands::index_list_dir,
            commands::index_search_files,
            commands::index_search_docs,
            commands::index_preview,
            commands::index_thumbnail,
            commands::index_stats,
            commands::index_clear_thumbs,
            commands::file_reveal,
            commands::file_open,
            commands::file_read_binary,
            commands::native_preview_open,
            commands::native_preview_set_bounds,
            commands::native_preview_close
        ])
        .setup(|app| {
            let state = app.state::<AppState>();
            state.index.set_app(app.handle().clone());
            if let Ok(config) = vault::read_config() {
                if let Some(path) = config
                    .get("vaultPath")
                    .and_then(serde_json::Value::as_str)
                    .or_else(|| {
                        config
                            .get("lastVaultPath")
                            .and_then(serde_json::Value::as_str)
                    })
                {
                    if let Ok(session) = vault::VaultSession::open(path) {
                        if state.index.set_vault(&session.root).is_ok() {
                            if let Err(error) = app
                                .asset_protocol_scope()
                                .allow_directory(&session.root, true)
                            {
                                eprintln!("asset protocol scope for vault failed: {error}");
                            }
                            state.set_vault(session);
                            state.index.request_reconcile();
                        }
                    }
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Focused(true)) {
                window.state::<AppState>().index.request_reconcile();
            }
        })
        .run(tauri::generate_context!())
        .expect("failed to run LabKit desktop application");
}
