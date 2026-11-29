use serde::Deserialize;
use tauri::{State, Window};

use crate::commands::index::blocking;
use crate::error::{AppError, Result};
use crate::native_preview::{self, PreviewSession, ScreenRect};
use crate::state::AppState;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePreviewBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePreviewInfo {
    pub hwnd: isize,
    pub thread_id: u32,
}

#[tauri::command]
pub async fn native_preview_open(
    window: Window,
    state: State<'_, AppState>,
    root_id: String,
    path: String,
    bounds: NativePreviewBounds,
) -> Result<NativePreviewInfo> {
    let absolute = state.index.file_abs_path(&root_id, &path)?;
    let session = open_at(&window, absolute, bounds).await?;
    if let Some(previous) = state
        .native_preview
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .replace(session.clone())
    {
        native_preview::close_session(&previous);
    }
    Ok(NativePreviewInfo {
        hwnd: session.hwnd,
        thread_id: session.thread_id,
    })
}

#[tauri::command]
pub async fn native_preview_set_bounds(
    window: Window,
    state: State<'_, AppState>,
    bounds: NativePreviewBounds,
) -> Result<()> {
    let session = state
        .native_preview
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
        .ok_or_else(|| AppError::not_found("no native preview is open"))?;
    let rect = to_screen_rect(&window, bounds)?;
    native_preview::resize_session(&session, rect);
    Ok(())
}

#[tauri::command]
pub async fn native_preview_close(state: State<'_, AppState>) -> Result<()> {
    if let Some(session) = state
        .native_preview
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .take()
    {
        native_preview::close_session(&session);
    }
    Ok(())
}

async fn open_at(
    window: &Window,
    absolute: std::path::PathBuf,
    bounds: NativePreviewBounds,
) -> Result<PreviewSession> {
    let rect = to_screen_rect(window, bounds)?;
    let owner = owner_handle(window)?;
    blocking(move || native_preview::open_session(owner, absolute, rect)).await
}

fn to_screen_rect(window: &Window, bounds: NativePreviewBounds) -> Result<ScreenRect> {
    let origin = window.inner_position().map_err(AppError::io)?;
    let scale = window.scale_factor().map_err(AppError::io)?;
    Ok(ScreenRect {
        x: origin.x + (bounds.x * scale).round() as i32,
        y: origin.y + (bounds.y * scale).round() as i32,
        width: (bounds.width * scale).round().max(1.0) as i32,
        height: (bounds.height * scale).round().max(1.0) as i32,
    })
}

#[cfg(windows)]
fn owner_handle(window: &Window) -> Result<isize> {
    Ok(window.hwnd().map_err(AppError::io)?.0 as isize)
}

#[cfg(not(windows))]
fn owner_handle(_window: &Window) -> Result<isize> {
    Err(AppError::new(
        "NOT_SUPPORTED",
        "native preview is only available on Windows",
    ))
}
