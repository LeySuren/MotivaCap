import type { WebDavConfig } from '@/types';
import { isTauriRuntime } from '@/storage';
import { blobToArrayBuffer } from '@/core/imageUtils';

export interface ConditionalTextResult {
  notModified: boolean;
  text: string | null;
  etag: string | null;
}

export interface WebDavTransport {
  testConnection(config: WebDavConfig): Promise<string>;
  getText(config: WebDavConfig, relPath: string): Promise<string | null>;
  getTextConditional?(
    config: WebDavConfig,
    relPath: string,
    ifNoneMatch?: string | null
  ): Promise<ConditionalTextResult>;
  putText(config: WebDavConfig, relPath: string, content: string): Promise<string | null | void>;
  getBytes(config: WebDavConfig, relPath: string): Promise<Uint8Array | null>;
  putBytes(
    config: WebDavConfig,
    relPath: string,
    bytes: Uint8Array,
    mimeType: string
  ): Promise<void>;
  /** Native Tauri zero-IPC fast path: Rust downloads directly to $APPDATA/assets/ */
  downloadAssetDirectToAppData?(config: WebDavConfig, relPath: string): Promise<boolean>;
  /** Native Tauri zero-IPC fast path: Rust reads $APPDATA/assets/ and uploads directly */
  uploadAssetDirectFromAppData?(
    config: WebDavConfig,
    relPath: string,
    mimeType: string
  ): Promise<boolean>;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function blobToUint8(blob: Blob): Promise<Uint8Array> {
  const buf = await blobToArrayBuffer(blob);
  return new Uint8Array(buf);
}

function joinWebDavUrl(baseUrl: string, relPath: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  const rel = relPath.trim().replace(/^\/+/, '');
  return rel ? `${base}/${rel}` : `${base}/`;
}

function makeBasicAuth(username: string, password: string): string {
  const utf8Bytes = new TextEncoder().encode(`${username}:${password}`);
  return `Basic ${uint8ToBase64(utf8Bytes)}`;
}

class TauriWebDavTransport implements WebDavTransport {
  async testConnection(config: WebDavConfig): Promise<string> {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('webdav_test', {
      baseUrl: config.baseUrl.trim(),
      username: config.username.trim(),
      password: config.password,
    });
  }

  async getText(config: WebDavConfig, relPath: string): Promise<string | null> {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string | null>('webdav_get_text', {
      baseUrl: config.baseUrl.trim(),
      relPath,
      username: config.username.trim(),
      password: config.password,
    });
  }

  async getTextConditional(
    config: WebDavConfig,
    relPath: string,
    ifNoneMatch?: string | null
  ): Promise<ConditionalTextResult> {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<ConditionalTextResult>('webdav_get_text_conditional', {
      baseUrl: config.baseUrl.trim(),
      relPath,
      username: config.username.trim(),
      password: config.password,
      ifNoneMatch: ifNoneMatch ?? null,
    });
  }

  async putText(config: WebDavConfig, relPath: string, content: string): Promise<string | null> {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string | null>('webdav_put_text', {
      baseUrl: config.baseUrl.trim(),
      relPath,
      username: config.username.trim(),
      password: config.password,
      content,
    });
  }

  async getBytes(config: WebDavConfig, relPath: string): Promise<Uint8Array | null> {
    const { invoke } = await import('@tauri-apps/api/core');
    const b64 = await invoke<string | null>('webdav_get_base64', {
      baseUrl: config.baseUrl.trim(),
      relPath,
      username: config.username.trim(),
      password: config.password,
    });
    return b64 ? base64ToUint8(b64) : null;
  }

  async putBytes(
    config: WebDavConfig,
    relPath: string,
    bytes: Uint8Array,
    mimeType: string
  ): Promise<void> {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<void>('webdav_put_base64', {
      baseUrl: config.baseUrl.trim(),
      relPath,
      username: config.username.trim(),
      password: config.password,
      dataBase64: uint8ToBase64(bytes),
      mimeType,
    });
  }

  async downloadAssetDirectToAppData(config: WebDavConfig, relPath: string): Promise<boolean> {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<boolean>('webdav_download_asset_to_appdata', {
      baseUrl: config.baseUrl.trim(),
      relPath,
      username: config.username.trim(),
      password: config.password,
    });
  }

  async uploadAssetDirectFromAppData(
    config: WebDavConfig,
    relPath: string,
    mimeType: string
  ): Promise<boolean> {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<boolean>('webdav_upload_asset_from_appdata', {
      baseUrl: config.baseUrl.trim(),
      relPath,
      username: config.username.trim(),
      password: config.password,
      mimeType,
    });
  }
}

class BrowserWebDavTransport implements WebDavTransport {
  async testConnection(config: WebDavConfig): Promise<string> {
    const url = joinWebDavUrl(config.baseUrl, '');
    const resp = await fetch(url, {
      method: 'PROPFIND',
      headers: {
        Authorization: makeBasicAuth(config.username.trim(), config.password),
        Depth: '0',
      },
    });
    if (resp.status === 404) {
      const mk = await fetch(url, {
        method: 'MKCOL',
        headers: { Authorization: makeBasicAuth(config.username.trim(), config.password) },
      });
      if (!mk.ok && mk.status !== 405) {
        throw new Error(`创建远端目录失败：HTTP ${mk.status}`);
      }
    } else if (!resp.ok && resp.status !== 207) {
      throw new Error(`验证 WebDAV 连接失败：HTTP ${resp.status}`);
    }
    return 'WebDAV 连接成功';
  }

  async getText(config: WebDavConfig, relPath: string): Promise<string | null> {
    const resp = await fetch(joinWebDavUrl(config.baseUrl, relPath), {
      method: 'GET',
      headers: { Authorization: makeBasicAuth(config.username.trim(), config.password) },
    });
    if (resp.status === 404) return null;
    if (!resp.ok) throw new Error(`读取远端清单失败：HTTP ${resp.status}`);
    return resp.text();
  }

  async getTextConditional(
    config: WebDavConfig,
    relPath: string,
    ifNoneMatch?: string | null
  ): Promise<ConditionalTextResult> {
    const headers: Record<string, string> = {
      Authorization: makeBasicAuth(config.username.trim(), config.password),
    };
    if (ifNoneMatch && ifNoneMatch.trim()) {
      headers['If-None-Match'] = ifNoneMatch.trim();
    }
    const resp = await fetch(joinWebDavUrl(config.baseUrl, relPath), {
      method: 'GET',
      headers,
    });
    const etag = resp.headers.get('ETag');
    if (resp.status === 304) {
      return { notModified: true, text: null, etag: etag ?? ifNoneMatch ?? null };
    }
    if (resp.status === 404) {
      return { notModified: false, text: null, etag: null };
    }
    if (!resp.ok) throw new Error(`读取远端清单失败：HTTP ${resp.status}`);
    return { notModified: false, text: await resp.text(), etag };
  }

  async putText(config: WebDavConfig, relPath: string, content: string): Promise<string | null> {
    const resp = await fetch(joinWebDavUrl(config.baseUrl, relPath), {
      method: 'PUT',
      headers: {
        Authorization: makeBasicAuth(config.username.trim(), config.password),
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: content,
    });
    if (!resp.ok) throw new Error(`上传远端清单失败：HTTP ${resp.status}`);
    return resp.headers.get('ETag');
  }

  async getBytes(config: WebDavConfig, relPath: string): Promise<Uint8Array | null> {
    const resp = await fetch(joinWebDavUrl(config.baseUrl, relPath), {
      method: 'GET',
      headers: { Authorization: makeBasicAuth(config.username.trim(), config.password) },
    });
    if (resp.status === 404) return null;
    if (!resp.ok) throw new Error(`下载远端图片失败：HTTP ${resp.status}`);
    return new Uint8Array(await resp.arrayBuffer());
  }

  async putBytes(
    config: WebDavConfig,
    relPath: string,
    bytes: Uint8Array,
    mimeType: string
  ): Promise<void> {
    const resp = await fetch(joinWebDavUrl(config.baseUrl, relPath), {
      method: 'PUT',
      headers: {
        Authorization: makeBasicAuth(config.username.trim(), config.password),
        'Content-Type': mimeType,
      },
      body: bytes.slice(),
    });
    if (!resp.ok) throw new Error(`上传图片失败：HTTP ${resp.status}`);
  }
}

export function getDefaultWebDavTransport(): WebDavTransport {
  return isTauriRuntime() ? new TauriWebDavTransport() : new BrowserWebDavTransport();
}
