//! Hosts the Windows shell `IPreviewHandler` in a small owned popup window.
//!
//! The preview pane itself is rendered by WebView2. Office binary formats
//! (doc/xls/ppt/msg/...) cannot be rendered there, so we ask the same COM
//! handler Explorer uses to paint its reading pane. The host window is a
//! separate, non-activating popup owned by the LabKit main window, positioned
//! over the in-app preview area. If anything fails, the frontend falls back to
//! its own renderer or the system default program.

use std::path::PathBuf;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSession {
    pub hwnd: isize,
    pub thread_id: u32,
}

#[cfg(windows)]
pub use imp::{close, open, set_bounds};

#[cfg(not(windows))]
pub fn open(
    _owner: isize,
    _path: PathBuf,
    _rect: ScreenRect,
) -> crate::error::Result<PreviewSession> {
    Err(crate::error::AppError::new(
        "NOT_SUPPORTED",
        "native preview is only available on Windows",
    ))
}

#[cfg(not(windows))]
pub fn close(_session: &PreviewSession) {}

#[cfg(not(windows))]
pub fn set_bounds(_session: &PreviewSession, _rect: ScreenRect) {}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::path::{Path, PathBuf};
    use std::sync::mpsc;
    use std::time::Duration;

    use windows::core::{Interface, GUID, HSTRING, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, CLSCTX_LOCAL_SERVER,
        COINIT_APARTMENTTHREADED, STGM_READ,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Shell::PropertiesSystem::IInitializeWithFile;
    use windows::Win32::UI::Shell::{
        IInitializeWithItem, IPreviewHandler, IShellItem, SHCreateItemFromParsingName,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
        GetWindowLongPtrW, LoadCursorW, PostMessageW, PostQuitMessage, RegisterClassW,
        SetWindowLongPtrW, SetWindowPos, ShowWindow, TranslateMessage, CREATESTRUCTW,
        GWLP_USERDATA, HWND_TOP, IDC_ARROW, MSG, SWP_NOACTIVATE, SW_SHOWNOACTIVATE, WM_CLOSE,
        WM_DESTROY, WM_NCCREATE, WNDCLASSW, WNDCLASS_STYLES, WS_CLIPCHILDREN, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_POPUP,
    };

    use super::{PreviewSession, ScreenRect};
    use crate::error::{AppError, Result};

    struct HostState {
        handler: Option<IPreviewHandler>,
    }

    pub fn open(owner: isize, path: PathBuf, rect: ScreenRect) -> Result<PreviewSession> {
        let (sender, receiver) = mpsc::channel::<Result<PreviewSession>>();
        std::thread::spawn(move || run_host(owner, path, rect, sender));
        receiver
            .recv_timeout(Duration::from_secs(15))
            .map_err(|_| AppError::new("PREVIEW_TIMEOUT", "Windows 预览组件启动超时"))?
    }

    fn run_host(
        owner: isize,
        path: PathBuf,
        rect: ScreenRect,
        sender: mpsc::Sender<Result<PreviewSession>>,
    ) {
        unsafe {
            let initialized = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            if initialized.is_err() {
                let _ = sender.send(Err(AppError::new(
                    "PREVIEW_COM",
                    "无法初始化 Windows 预览组件",
                )));
                return;
            }
            match create_host(owner, &path, rect) {
                Ok((hwnd, session)) => {
                    let _ = sender.send(Ok(session));
                    message_loop();
                    let _ = DestroyWindow(hwnd);
                }
                Err(error) => {
                    let _ = sender.send(Err(error));
                }
            }
            CoUninitialize();
        }
    }

    unsafe fn create_host(
        owner: isize,
        path: &Path,
        rect: ScreenRect,
    ) -> Result<(HWND, PreviewSession)> {
        let instance = GetModuleHandleW(None)
            .map_err(|error| AppError::new("PREVIEW_WINDOW", error.message()))?;
        let class_name = HSTRING::from("LabKitNativePreview");
        let cursor = LoadCursorW(None, IDC_ARROW).unwrap_or_default();
        let class = WNDCLASSW {
            style: WNDCLASS_STYLES(0),
            lpfnWndProc: Some(window_proc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: windows::Win32::Foundation::HINSTANCE(instance.0),
            hIcon: Default::default(),
            hCursor: cursor,
            hbrBackground: Default::default(),
            lpszMenuName: PCWSTR::null(),
            lpszClassName: PCWSTR(class_name.as_ptr()),
        };
        let _ = RegisterClassW(&class);

        let state = Box::new(HostState { handler: None });
        let raw_state = Box::into_raw(state);
        let hwnd = match CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            PCWSTR(class_name.as_ptr()),
            PCWSTR::null(),
            WS_POPUP | WS_CLIPCHILDREN,
            rect.x,
            rect.y,
            rect.width.max(1),
            rect.height.max(1),
            Some(HWND(owner as *mut c_void)),
            None,
            Some(windows::Win32::Foundation::HINSTANCE(instance.0)),
            Some(raw_state as *const c_void),
        ) {
            Ok(hwnd) => hwnd,
            Err(error) => {
                let _ = Box::from_raw(raw_state);
                return Err(AppError::new(
                    "PREVIEW_WINDOW",
                    format!("无法创建 Windows 预览窗口：{}", error.message()),
                ));
            }
        };

        let handler = match create_handler(path) {
            Ok(handler) => handler,
            Err(error) => {
                let _ = DestroyWindow(hwnd);
                return Err(error);
            }
        };
        let native_rect = windows::Win32::Foundation::RECT {
            left: 0,
            top: 0,
            right: rect.width.max(1),
            bottom: rect.height.max(1),
        };
        if let Err(error) = handler.SetWindow(hwnd, &native_rect) {
            let _ = DestroyWindow(hwnd);
            return Err(AppError::new(
                "PREVIEW_HANDLER",
                format!("预览组件无法绑定窗口：{}", error.message()),
            ));
        }
        let _ = handler.SetRect(&native_rect);
        if let Err(error) = handler.DoPreview() {
            let _ = DestroyWindow(hwnd);
            return Err(AppError::new(
                "PREVIEW_HANDLER",
                format!("预览组件无法渲染该文件：{}", error.message()),
            ));
        }
        let state = &mut *(GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut HostState);
        state.handler = Some(handler);
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOP),
            rect.x,
            rect.y,
            rect.width.max(1),
            rect.height.max(1),
            SWP_NOACTIVATE,
        );
        Ok((
            hwnd,
            PreviewSession {
                hwnd: hwnd.0 as isize,
                thread_id: GetCurrentThreadId(),
            },
        ))
    }

    unsafe fn create_handler(path: &Path) -> Result<IPreviewHandler> {
        let extension = path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let clsid = handler_clsid(&extension)?;
        let handler: IPreviewHandler = CoCreateInstance(&clsid, None, CLSCTX_LOCAL_SERVER)
            .or_else(|_| CoCreateInstance(&clsid, None, CLSCTX_ALL))
            .map_err(|error| {
                AppError::new(
                    "PREVIEW_HANDLER",
                    format!("无法创建预览组件：{}", error.message()),
                )
            })?;
        let path_wide = HSTRING::from(path.as_os_str());
        let path_ptr = PCWSTR(path_wide.as_ptr());
        if let Ok(initializer) = handler.cast::<IInitializeWithFile>() {
            initializer
                .Initialize(path_ptr, STGM_READ.0)
                .map_err(|error| {
                    AppError::new(
                        "PREVIEW_HANDLER",
                        format!("预览组件初始化失败：{}", error.message()),
                    )
                })?;
            return Ok(handler);
        }
        if let Ok(initializer) = handler.cast::<IInitializeWithItem>() {
            let item: IShellItem =
                SHCreateItemFromParsingName(path_ptr, None).map_err(|error| {
                    AppError::new(
                        "PREVIEW_HANDLER",
                        format!("无法读取文件：{}", error.message()),
                    )
                })?;
            initializer
                .Initialize(&item, STGM_READ.0)
                .map_err(|error| {
                    AppError::new(
                        "PREVIEW_HANDLER",
                        format!("预览组件初始化失败：{}", error.message()),
                    )
                })?;
            return Ok(handler);
        }
        Err(AppError::new(
            "PREVIEW_UNSUPPORTED",
            "该文件类型没有可用的 Windows 预览组件",
        ))
    }

    unsafe fn handler_clsid(extension: &str) -> Result<GUID> {
        use winreg::enums::HKEY_CLASSES_ROOT;
        use winreg::RegKey;

        let hkcr = RegKey::predef(HKEY_CLASSES_ROOT);
        let subkey = format!(r".{extension}\ShellEx\{{8895b1c6-b41f-4c1c-a562-0d564250836f}}");
        let fallback = r"*\ShellEx\{8895b1c6-b41f-4c1c-a562-0d564250836f}";
        let key = hkcr
            .open_subkey(&subkey)
            .or_else(|_| hkcr.open_subkey(fallback))
            .map_err(|_| {
                AppError::new(
                    "PREVIEW_UNSUPPORTED",
                    format!("没有为 .{extension} 注册 Windows 预览组件"),
                )
            })?;
        let value: String = key.get_value("").map_err(|_| {
            AppError::new(
                "PREVIEW_UNSUPPORTED",
                format!("没有为 .{extension} 注册 Windows 预览组件"),
            )
        })?;
        let uuid = uuid::Uuid::parse_str(value.trim_matches(['{', '}']))
            .map_err(|_| AppError::new("PREVIEW_HANDLER", "预览组件 CLSID 无效"))?;
        Ok(GUID::from_u128(uuid.as_u128()))
    }

    unsafe extern "system" fn window_proc(
        hwnd: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match message {
            WM_NCCREATE => {
                let create = lparam.0 as *const CREATESTRUCTW;
                if !create.is_null() {
                    SetWindowLongPtrW(hwnd, GWLP_USERDATA, (*create).lpCreateParams as isize);
                }
                DefWindowProcW(hwnd, message, wparam, lparam)
            }
            WM_CLOSE => {
                let _ = DestroyWindow(hwnd);
                LRESULT(0)
            }
            WM_DESTROY => {
                let raw = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut HostState;
                if !raw.is_null() {
                    let state = Box::from_raw(raw);
                    if let Some(handler) = state.handler {
                        let _ = handler.Unload();
                    }
                }
                PostQuitMessage(0);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, message, wparam, lparam),
        }
    }

    unsafe fn message_loop() {
        let mut message = MSG::default();
        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }

    pub fn set_bounds(session: &PreviewSession, rect: ScreenRect) {
        unsafe {
            let _ = SetWindowPos(
                HWND(session.hwnd as *mut c_void),
                Some(HWND_TOP),
                rect.x,
                rect.y,
                rect.width.max(1),
                rect.height.max(1),
                SWP_NOACTIVATE,
            );
        }
    }

    pub fn close(session: &PreviewSession) {
        unsafe {
            let _ = PostMessageW(
                Some(HWND(session.hwnd as *mut c_void)),
                WM_CLOSE,
                WPARAM(0),
                LPARAM(0),
            );
        }
    }
}

pub fn open_session(
    owner: isize,
    path: PathBuf,
    rect: ScreenRect,
) -> crate::error::Result<PreviewSession> {
    open(owner, path, rect)
}

pub fn close_session(session: &PreviewSession) {
    close(session);
}

pub fn resize_session(session: &PreviewSession, rect: ScreenRect) {
    set_bounds(session, rect);
}
