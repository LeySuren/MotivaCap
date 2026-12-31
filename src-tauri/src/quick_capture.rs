use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[cfg(desktop)]
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
#[cfg(desktop)]
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    window::Color,
    Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[cfg(desktop)]
pub const QUICK_CAPTURE_LABEL: &str = "quick-capture";
#[cfg(desktop)]
pub const DEFAULT_QUICK_CAPTURE_SHORTCUT: &str = "Alt+Shift+Space";
#[cfg(desktop)]
pub const EVENT_QUICK_CAPTURE_SUBMIT: &str = "motivacap://quick-capture-submit";
#[cfg(desktop)]
pub const EVENT_QUICK_CAPTURE_FOCUS: &str = "motivacap://quick-capture-focus";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickCapturePayload {
    pub title: String,
    pub content_md: Option<String>,
    pub image_data_url: Option<String>,
    pub created_at: Option<i64>,
}

#[cfg(desktop)]
static CLOSE_TO_TRAY: AtomicBool = AtomicBool::new(true);
#[cfg(desktop)]
static IS_QUITTING: AtomicBool = AtomicBool::new(false);
#[cfg(desktop)]
static ACTIVE_SHORTCUT: Mutex<Option<String>> = Mutex::new(None);
#[cfg(desktop)]
static BLUR_DISMISS_LOCK: AtomicBool = AtomicBool::new(false);

#[cfg(desktop)]
fn build_quick_capture_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        return Ok(existing);
    }

    let builder = WebviewWindowBuilder::new(
        app,
        QUICK_CAPTURE_LABEL,
        WebviewUrl::App("index.html?mode=quick-capture".into()),
    )
    .title("MotivaCap 速记")
    .inner_size(600.0, 164.0)
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .background_color(Color(0, 0, 0, 0))
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .center();

    #[cfg(target_os = "macos")]
    let builder = builder.visible_on_all_workspaces(true);

    builder.build().map_err(|e| format!("创建速记窗口失败: {e}"))
}

#[cfg(desktop)]
pub fn show_quick_capture_internal(app: &AppHandle) {
    let win = match build_quick_capture_window(app) {
        Ok(w) => w,
        Err(_) => return,
    };

    BLUR_DISMISS_LOCK.store(true, Ordering::SeqCst);
    let _ = win.center();
    let _ = win.show();
    let _ = win.unminimize();
    let _ = win.set_focus();
    let _ = win.emit(EVENT_QUICK_CAPTURE_FOCUS, ());

    // Briefly suppress immediate focus-loss bounce right as OS hands over focus
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(220));
        BLUR_DISMISS_LOCK.store(false, Ordering::SeqCst);
    });
}

#[cfg(desktop)]
pub fn hide_quick_capture_internal(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        let _ = win.hide();
    }

    // On macOS, if the main window is hidden in menu bar, hide the app process so OS
    // immediately returns keyboard focus to whatever external app the user was using.
    #[cfg(target_os = "macos")]
    {
        let main_visible = app
            .get_webview_window("main")
            .and_then(|w| w.is_visible().ok())
            .unwrap_or(false);
        if !main_visible {
            let _ = app.hide();
        }
    }
}

#[cfg(desktop)]
pub fn toggle_quick_capture_internal(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        if win.is_visible().unwrap_or(false) {
            hide_quick_capture_internal(app);
            return;
        }
    }
    show_quick_capture_internal(app);
}

#[cfg(desktop)]
pub fn show_main_window_internal(app: &AppHandle) {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.show();
        let _ = main_win.unminimize();
        let _ = main_win.set_focus();
    }
}

#[cfg(desktop)]
fn apply_global_shortcut(app: &AppHandle, raw_shortcut: &str) -> Result<String, String> {
    let trimmed = raw_shortcut.trim();
    if trimmed.is_empty() {
        return Err("快捷键不能为空".to_string());
    }

    let parsed: Shortcut = trimmed
        .parse()
        .map_err(|e| format!("快捷键格式无效（{trimmed}）: {e}"))?;

    let mut guard = ACTIVE_SHORTCUT
        .lock()
        .map_err(|_| "快捷键状态锁异常".to_string())?;

    if let Some(prev) = guard.as_deref() {
        if prev.eq_ignore_ascii_case(trimmed) && app.global_shortcut().is_registered(parsed) {
            return Ok(trimmed.to_string());
        }
        if let Ok(prev_sc) = prev.parse::<Shortcut>() {
            let _ = app.global_shortcut().unregister(prev_sc);
        }
    }

    app.global_shortcut()
        .on_shortcut(parsed, |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                toggle_quick_capture_internal(app_handle);
            }
        })
        .map_err(|e| format!("注册全局快捷键失败（可能已被其他软件占用）: {e}"))?;

    *guard = Some(trimmed.to_string());
    Ok(trimmed.to_string())
}

#[cfg(desktop)]
pub fn setup_desktop_quick_capture(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle();

    // 1. Register default global shortcut immediately (<1ms; overridden once frontend settings sync)
    let _ = apply_global_shortcut(handle, DEFAULT_QUICK_CAPTURE_SHORTCUT);

    // 2. Defer pre-warming the hidden borderless quick-capture WebView until after main window
    //    finishes cold-start first paint — eliminating CPU/I/O contention at startup while still
    //    keeping subsequent shortcut popups <50ms instant (if triggered earlier, it builds on demand).
    let prewarm_handle = handle.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(2400));
        if IS_QUITTING.load(Ordering::SeqCst) {
            return;
        }
        let main_thread_handle = prewarm_handle.clone();
        let _ = prewarm_handle.run_on_main_thread(move || {
            if !IS_QUITTING.load(Ordering::SeqCst) {
                let _ = build_quick_capture_window(&main_thread_handle);
            }
        });
    });

    // 3. Build native Menu Bar (macOS) / System Tray (Windows) icon
    let quick_item = MenuItem::with_id(handle, "quick_capture", "快速新建卡片", true, None::<&str>)?;
    let open_item = MenuItem::with_id(handle, "show_main", "打开 MotivaCap", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(handle)?;
    let quit_item = MenuItem::with_id(handle, "quit", "退出 MotivaCap", true, None::<&str>)?;
    let menu = Menu::with_items(handle, &[&quick_item, &open_item, &sep, &quit_item])?;

    let icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))?;

    TrayIconBuilder::with_id("motivacap-tray")
        .icon(icon)
        .tooltip("MotivaCap · 点击快速新建卡片")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app_handle, event| match event.id.as_ref() {
            "quick_capture" => show_quick_capture_internal(app_handle),
            "show_main" => show_main_window_internal(app_handle),
            "quit" => {
                IS_QUITTING.store(true, Ordering::SeqCst);
                app_handle.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_quick_capture_internal(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}

#[cfg(desktop)]
pub fn handle_desktop_window_event(window: &tauri::Window, event: &WindowEvent) {
    let label = window.label();
    if label == QUICK_CAPTURE_LABEL {
        match event {
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                hide_quick_capture_internal(window.app_handle());
            }
            WindowEvent::Focused(false) => {
                if !BLUR_DISMISS_LOCK.load(Ordering::SeqCst) {
                    hide_quick_capture_internal(window.app_handle());
                }
            }
            _ => {}
        }
    } else if label == "main" {
        if let WindowEvent::CloseRequested { api, .. } = event {
            if CLOSE_TO_TRAY.load(Ordering::SeqCst) && !IS_QUITTING.load(Ordering::SeqCst) {
                api.prevent_close();
                let _ = window.hide();
            }
        }
    }
}

#[tauri::command]
pub fn show_quick_capture_window(app: AppHandle) {
    #[cfg(desktop)]
    show_quick_capture_internal(&app);
    #[cfg(not(desktop))]
    let _ = app;
}

#[tauri::command]
pub fn hide_quick_capture_window(app: AppHandle) {
    #[cfg(desktop)]
    hide_quick_capture_internal(&app);
    #[cfg(not(desktop))]
    let _ = app;
}

#[tauri::command]
pub fn submit_quick_capture(app: AppHandle, payload: QuickCapturePayload) -> Result<(), String> {
    #[cfg(desktop)]
    {
        if let Some(main_win) = app.get_webview_window("main") {
            main_win
                .emit(EVENT_QUICK_CAPTURE_SUBMIT, &payload)
                .map_err(|e| format!("转发速记内容失败: {e}"))?;
        } else {
            app.emit(EVENT_QUICK_CAPTURE_SUBMIT, &payload)
                .map_err(|e| format!("广播速记内容失败: {e}"))?;
        }
        hide_quick_capture_internal(&app);
        Ok(())
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, payload);
        Ok(())
    }
}

#[tauri::command]
pub fn update_quick_capture_shortcut(app: AppHandle, shortcut: String) -> Result<String, String> {
    #[cfg(desktop)]
    {
        apply_global_shortcut(&app, &shortcut)
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(shortcut)
    }
}

#[tauri::command]
pub fn set_close_to_tray(enabled: bool) {
    #[cfg(desktop)]
    CLOSE_TO_TRAY.store(enabled, Ordering::SeqCst);
    #[cfg(not(desktop))]
    let _ = enabled;
}

#[tauri::command]
pub fn resize_quick_capture_window(app: AppHandle, height: f64) {
    #[cfg(desktop)]
    if let Some(win) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        let clamped = height.clamp(136.0, 480.0);
        let _ = win.set_size(tauri::LogicalSize::new(600.0, clamped));
    }
    #[cfg(not(desktop))]
    let _ = (app, height);
}
