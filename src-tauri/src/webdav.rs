use base64::Engine;
use reqwest::{header, Client, Method, StatusCode};
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::Manager;

static SHARED_HTTP_CLIENT: OnceLock<Client> = OnceLock::new();

fn get_client() -> Result<&'static Client, String> {
    if let Some(client) = SHARED_HTTP_CLIENT.get() {
        return Ok(client);
    }
    let client = Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(12))
        .pool_idle_timeout(Duration::from_secs(90))
        .pool_max_idle_per_host(6)
        .user_agent("MotivaCap/0.3")
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {}", e))?;
    let _ = SHARED_HTTP_CLIENT.set(client);
    Ok(SHARED_HTTP_CLIENT.get().expect("shared HTTP client initialized"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConditionalTextResponse {
    pub not_modified: bool,
    pub text: Option<String>,
    pub etag: Option<String>,
}

fn basic_auth_header(username: &str, password: &str) -> String {
    let raw = format!("{}:{}", username, password);
    let encoded = base64::engine::general_purpose::STANDARD.encode(raw.as_bytes());
    format!("Basic {}", encoded)
}

fn join_url(base_url: &str, rel_path: &str) -> String {
    let base = base_url.trim().trim_end_matches('/');
    let rel = rel_path.trim().trim_start_matches('/');
    if rel.is_empty() {
        format!("{}/", base)
    } else {
        format!("{}/{}", base, rel)
    }
}

fn map_status_error(action: &str, status: StatusCode) -> String {
    match status {
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
            format!("{}失败 ({})：请检查 WebDAV 账号与应用专用密码", action, status.as_u16())
        }
        StatusCode::CONFLICT => {
            format!("{}失败 (409)：目标上级目录不存在，请先在网盘中创建父目录", action)
        }
        _ => format!("{}失败：HTTP {}", action, status.as_u16()),
    }
}

async fn ensure_remote_dir(client: &Client, dir_url: &str, auth: &str) -> Result<(), String> {
    let mkcol = Method::from_bytes(b"MKCOL").map_err(|e| e.to_string())?;
    let resp = client
        .request(mkcol, dir_url)
        .header(header::AUTHORIZATION, auth)
        .send()
        .await
        .map_err(|e| format!("无法连接 WebDAV 服务器: {}", e))?;

    let status = resp.status();
    if status.is_success()
        || status == StatusCode::METHOD_NOT_ALLOWED
        || status == StatusCode::MOVED_PERMANENTLY
        || status == StatusCode::FOUND
    {
        return Ok(());
    }
    Err(map_status_error("创建远端目录", status))
}

#[tauri::command]
pub async fn webdav_test(
    base_url: String,
    username: String,
    password: String,
) -> Result<String, String> {
    let trimmed = base_url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("WebDAV 地址必须以 https:// 或 http:// 开头".to_string());
    }

    let client = get_client()?;
    let auth = basic_auth_header(&username, &password);
    let root_url = join_url(trimmed, "");

    let propfind = Method::from_bytes(b"PROPFIND").map_err(|e| e.to_string())?;
    let resp = client
        .request(propfind, &root_url)
        .header(header::AUTHORIZATION, &auth)
        .header("Depth", "0")
        .send()
        .await
        .map_err(|e| format!("连接 WebDAV 失败: {}", e))?;

    let status = resp.status();
    if status == StatusCode::NOT_FOUND {
        // Folder doesn't exist yet -> create it
        ensure_remote_dir(client, &root_url, &auth).await?;
    } else if !(status.is_success() || status.as_u16() == 207) {
        return Err(map_status_error("验证 WebDAV 连接", status));
    }

    // Ensure assets/ folder exists for incremental image sync
    let assets_url = join_url(trimmed, "assets/");
    ensure_remote_dir(client, &assets_url, &auth).await?;

    Ok("WebDAV 连接成功，目录已就绪".to_string())
}

#[tauri::command]
pub async fn webdav_get_text(
    base_url: String,
    rel_path: String,
    username: String,
    password: String,
) -> Result<Option<String>, String> {
    let res = webdav_get_text_conditional(base_url, rel_path, username, password, None).await?;
    Ok(res.text)
}

#[tauri::command]
pub async fn webdav_get_text_conditional(
    base_url: String,
    rel_path: String,
    username: String,
    password: String,
    if_none_match: Option<String>,
) -> Result<ConditionalTextResponse, String> {
    let client = get_client()?;
    let auth = basic_auth_header(&username, &password);
    let url = join_url(&base_url, &rel_path);

    let mut req = client.get(&url).header(header::AUTHORIZATION, &auth);
    if let Some(etag) = if_none_match.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        req = req.header(header::IF_NONE_MATCH, etag);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("读取远端文件失败: {}", e))?;

    let status = resp.status();
    let etag = resp
        .headers()
        .get(header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    if status == StatusCode::NOT_MODIFIED {
        return Ok(ConditionalTextResponse {
            not_modified: true,
            text: None,
            etag: etag.or(if_none_match),
        });
    }
    if status == StatusCode::NOT_FOUND {
        return Ok(ConditionalTextResponse {
            not_modified: false,
            text: None,
            etag: None,
        });
    }
    if !status.is_success() {
        return Err(map_status_error("读取远端清单", status));
    }

    let text = resp
        .text()
        .await
        .map_err(|e| format!("解析远端文本失败: {}", e))?;
    Ok(ConditionalTextResponse {
        not_modified: false,
        text: Some(text),
        etag,
    })
}

#[tauri::command]
pub async fn webdav_put_text(
    base_url: String,
    rel_path: String,
    username: String,
    password: String,
    content: String,
) -> Result<Option<String>, String> {
    let client = get_client()?;
    let auth = basic_auth_header(&username, &password);
    let url = join_url(&base_url, &rel_path);

    let mut resp = client
        .put(&url)
        .header(header::AUTHORIZATION, &auth)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .body(content.clone())
        .send()
        .await
        .map_err(|e| format!("上传远端清单失败: {}", e))?;

    if resp.status() == StatusCode::CONFLICT || resp.status() == StatusCode::NOT_FOUND {
        let root_url = join_url(&base_url, "");
        ensure_remote_dir(client, &root_url, &auth).await?;
        resp = client
            .put(&url)
            .header(header::AUTHORIZATION, &auth)
            .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
            .body(content)
            .send()
            .await
            .map_err(|e| format!("重试上传远端清单失败: {}", e))?;
    }

    if !resp.status().is_success() {
        return Err(map_status_error("上传远端清单", resp.status()));
    }
    let etag = resp
        .headers()
        .get(header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    Ok(etag)
}

#[tauri::command]
pub async fn webdav_get_base64(
    base_url: String,
    rel_path: String,
    username: String,
    password: String,
) -> Result<Option<String>, String> {
    let client = get_client()?;
    let auth = basic_auth_header(&username, &password);
    let url = join_url(&base_url, &rel_path);

    let resp = client
        .get(&url)
        .header(header::AUTHORIZATION, &auth)
        .send()
        .await
        .map_err(|e| format!("下载远端图片失败: {}", e))?;

    let status = resp.status();
    if status == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !status.is_success() {
        return Err(map_status_error("下载远端图片", status));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取远端图片字节失败: {}", e))?;
    Ok(Some(base64::engine::general_purpose::STANDARD.encode(&bytes)))
}

#[tauri::command]
pub async fn webdav_put_base64(
    base_url: String,
    rel_path: String,
    username: String,
    password: String,
    data_base64: String,
    mime_type: String,
) -> Result<(), String> {
    let client = get_client()?;
    let auth = basic_auth_header(&username, &password);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| format!("解码图片数据失败: {}", e))?;

    let url = join_url(&base_url, &rel_path);
    let mut resp = client
        .put(&url)
        .header(header::AUTHORIZATION, &auth)
        .header(header::CONTENT_TYPE, &mime_type)
        .body(bytes.clone())
        .send()
        .await
        .map_err(|e| format!("上传图片失败: {}", e))?;

    if resp.status() == StatusCode::CONFLICT || resp.status() == StatusCode::NOT_FOUND {
        let assets_url = join_url(&base_url, "assets/");
        ensure_remote_dir(client, &assets_url, &auth).await?;
        resp = client
            .put(&url)
            .header(header::AUTHORIZATION, &auth)
            .header(header::CONTENT_TYPE, &mime_type)
            .body(bytes)
            .send()
            .await
            .map_err(|e| format!("重试上传图片失败: {}", e))?;
    }

    if !resp.status().is_success() {
        return Err(map_status_error("上传图片", resp.status()));
    }
    Ok(())
}

/// Validates that `rel_path` strictly targets a single file directly under `assets/`
/// (preventing path traversal from untrusted remote manifests).
fn resolve_safe_appdata_asset_path(
    app: &tauri::AppHandle,
    rel_path: &str,
) -> Result<PathBuf, String> {
    let trimmed = rel_path.trim().trim_start_matches('/');
    let file_name = trimmed
        .strip_prefix("assets/")
        .ok_or_else(|| format!("非法资产路径: {}", rel_path))?;
    if file_name.is_empty()
        || file_name.contains('/')
        || file_name.contains('\\')
        || file_name.contains("..")
    {
        return Err(format!("非法资产文件名: {}", rel_path));
    }
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取 AppData 目录: {}", e))?;
    let assets_dir = app_data.join("assets");
    Ok(assets_dir.join(file_name))
}

/// Streams a remote WebDAV image directly into `$APPDATA/assets/<file>` in Rust
/// with zero Base64 encoding and zero WebView IPC binary copying.
#[tauri::command]
pub async fn webdav_download_asset_to_appdata(
    app: tauri::AppHandle,
    base_url: String,
    rel_path: String,
    username: String,
    password: String,
) -> Result<bool, String> {
    let target_path = resolve_safe_appdata_asset_path(&app, &rel_path)?;
    let client = get_client()?;
    let auth = basic_auth_header(&username, &password);
    let url = join_url(&base_url, &rel_path);

    let resp = client
        .get(&url)
        .header(header::AUTHORIZATION, &auth)
        .send()
        .await
        .map_err(|e| format!("下载远端图片失败: {}", e))?;

    let status = resp.status();
    if status == StatusCode::NOT_FOUND {
        return Ok(false);
    }
    if !status.is_success() {
        return Err(map_status_error("下载远端图片", status));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取远端图片字节失败: {}", e))?;

    if let Some(parent) = target_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建本地资产目录失败: {}", e))?;
    }
    fs::write(&target_path, &bytes).map_err(|e| format!("写入本地图片失败: {}", e))?;
    Ok(true)
}

/// Reads `$APPDATA/assets/<file>` directly in Rust and uploads via WebDAV PUT
/// with zero Base64 encoding and zero WebView IPC binary copying.
#[tauri::command]
pub async fn webdav_upload_asset_from_appdata(
    app: tauri::AppHandle,
    base_url: String,
    rel_path: String,
    username: String,
    password: String,
    mime_type: String,
) -> Result<bool, String> {
    let src_path = resolve_safe_appdata_asset_path(&app, &rel_path)?;
    let bytes = match fs::read(&src_path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(format!("读取本地图片失败: {}", e)),
    };

    let client = get_client()?;
    let auth = basic_auth_header(&username, &password);
    let url = join_url(&base_url, &rel_path);

    let mut resp = client
        .put(&url)
        .header(header::AUTHORIZATION, &auth)
        .header(header::CONTENT_TYPE, &mime_type)
        .body(bytes.clone())
        .send()
        .await
        .map_err(|e| format!("上传图片失败: {}", e))?;

    if resp.status() == StatusCode::CONFLICT || resp.status() == StatusCode::NOT_FOUND {
        let assets_url = join_url(&base_url, "assets/");
        ensure_remote_dir(client, &assets_url, &auth).await?;
        resp = client
            .put(&url)
            .header(header::AUTHORIZATION, &auth)
            .header(header::CONTENT_TYPE, &mime_type)
            .body(bytes)
            .send()
            .await
            .map_err(|e| format!("重试上传图片失败: {}", e))?;
    }

    if !resp.status().is_success() {
        return Err(map_status_error("上传图片", resp.status()));
    }
    Ok(true)
}
