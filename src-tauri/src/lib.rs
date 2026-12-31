mod markdown_import;
mod quick_capture;
mod webdav;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init());

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            quick_capture::setup_desktop_quick_capture(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            quick_capture::handle_desktop_window_event(window, event);
        });

    let app = builder
        .invoke_handler(tauri::generate_handler![
            webdav::webdav_test,
            webdav::webdav_get_text,
            webdav::webdav_get_text_conditional,
            webdav::webdav_put_text,
            webdav::webdav_get_base64,
            webdav::webdav_put_base64,
            webdav::webdav_download_asset_to_appdata,
            webdav::webdav_upload_asset_from_appdata,
            markdown_import::read_markdown_file_text,
            markdown_import::read_local_markdown_image,
            quick_capture::show_quick_capture_window,
            quick_capture::hide_quick_capture_window,
            quick_capture::submit_quick_capture,
            quick_capture::update_quick_capture_shortcut,
            quick_capture::set_close_to_tray,
            quick_capture::resize_quick_capture_window
        ])
        .build(tauri::generate_context!())
        .expect("error while building Rollidea");

    app.run(|_app_handle, _event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } = _event
        {
            if !has_visible_windows {
                quick_capture::show_main_window_internal(_app_handle);
            }
        }
    });
}
