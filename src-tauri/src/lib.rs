mod markdown_import;
mod webdav;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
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
            markdown_import::read_local_markdown_image
        ])
        .run(tauri::generate_context!())
        .expect("error while running Rollidea");
}
