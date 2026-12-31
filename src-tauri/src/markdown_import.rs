use base64::Engine;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_MARKDOWN_BYTES: u64 = 10 * 1024 * 1024; // 10 MB
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024; // 20 MB

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownFilePayload {
    pub path: String,
    pub file_name: String,
    pub content: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImagePayload {
    pub mime: String,
    pub base64: String,
    pub file_name: String,
}

fn is_allowed_markdown_ext(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase());
    matches!(
        ext.as_deref(),
        Some("md") | Some("markdown") | Some("mdown") | Some("mkd") | Some("txt")
    )
}

fn mime_for_image_ext(path: &Path) -> Option<&'static str> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())?;
    match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "avif" => Some("image/avif"),
        "bmp" => Some("image/bmp"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex_slice = &input[i + 1..i + 3];
            if let Ok(val) = u8::from_str_radix(hex_slice, 16) {
                out.push(val);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn clean_image_ref(raw_ref: &str) -> String {
    let mut s = raw_ref.trim();
    if s.starts_with('<') && s.ends_with('>') && s.len() >= 2 {
        s = &s[1..s.len() - 1];
    }
    // Strip trailing query/hash fragments
    if let Some(idx) = s.find(['?', '#']) {
        s = &s[..idx];
    }
    let decoded = percent_decode(s.trim());
    if let Some(stripped) = decoded.strip_prefix("file://") {
        // On Windows file:///C:/path strips to /C:/path -> normalize to C:/path
        let bytes = stripped.as_bytes();
        if bytes.len() >= 3 && bytes[0] == b'/' && bytes[1].is_ascii_alphabetic() && bytes[2] == b':' {
            stripped[1..].to_string()
        } else {
            stripped.to_string()
        }
    } else {
        decoded
    }
}

fn resolve_candidate_image_path(md_path: &Path, cleaned_ref: &str) -> Option<PathBuf> {
    if cleaned_ref.is_empty() {
        return None;
    }

    let ref_path = Path::new(cleaned_ref);
    if ref_path.is_absolute() {
        return if ref_path.is_file() {
            Some(ref_path.to_path_buf())
        } else {
            None
        };
    }

    let base_dir = md_path.parent()?;
    let direct = base_dir.join(ref_path);
    if direct.is_file() {
        return Some(direct);
    }

    // Support Obsidian / Typora bare filename lookup in common sibling asset folders
    if !cleaned_ref.contains('/') && !cleaned_ref.contains('\\') {
        for folder in ["assets", "attachments", "images", "img", "media"] {
            let candidate = base_dir.join(folder).join(cleaned_ref);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

#[tauri::command]
pub fn read_markdown_file_text(path: String) -> Result<MarkdownFilePayload, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("文件路径为空".to_string());
    }

    let p = Path::new(trimmed);
    if !p.is_file() {
        return Err(format!("找不到文件：{}", trimmed));
    }
    if !is_allowed_markdown_ext(p) {
        return Err("仅支持导入 .md / .markdown / .txt 格式文件".to_string());
    }

    let meta = fs::metadata(p).map_err(|e| format!("读取文件信息失败：{}", e))?;
    if meta.len() > MAX_MARKDOWN_BYTES {
        return Err("单个 Markdown 文件不能超过 10MB".to_string());
    }

    let bytes = fs::read(p).map_err(|e| format!("读取文件失败：{}", e))?;
    let content = String::from_utf8(bytes)
        .map_err(|_| "文件不是有效的 UTF-8 文本编码，请先转为 UTF-8 后再导入".to_string())?;

    let file_name = p
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("untitled.md")
        .to_string();

    Ok(MarkdownFilePayload {
        path: trimmed.to_string(),
        file_name,
        content,
    })
}

#[tauri::command]
pub fn read_local_markdown_image(
    md_path: String,
    rel_ref: String,
) -> Result<Option<LocalImagePayload>, String> {
    let md_p = Path::new(md_path.trim());
    if !md_p.is_file() {
        return Ok(None);
    }

    let cleaned = clean_image_ref(&rel_ref);
    let Some(img_path) = resolve_candidate_image_path(md_p, &cleaned) else {
        return Ok(None);
    };

    let Some(mime) = mime_for_image_ext(&img_path) else {
        return Ok(None);
    };

    let meta = match fs::metadata(&img_path) {
        Ok(m) => m,
        Err(_) => return Ok(None),
    };
    if meta.len() == 0 || meta.len() > MAX_IMAGE_BYTES {
        return Ok(None);
    }

    let bytes = match fs::read(&img_path) {
        Ok(b) => b,
        Err(_) => return Ok(None),
    };

    let file_name = img_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("image")
        .to_string();

    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(Some(LocalImagePayload {
        mime: mime.to_string(),
        base64: encoded,
        file_name,
    }))
}
