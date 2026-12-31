import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '@/storage';
import type { MediaAsset } from '@/types';

export interface RawMarkdownSource {
  fileName: string;
  content: string;
  /** Present on macOS/desktop Tauri when opened via native dialog or OS drag-and-drop */
  sourcePath?: string;
}

export interface ParsedMarkdownDraft {
  id: string;
  fileName: string;
  sourcePath?: string;
  title: string;
  contentMd: string;
  tags: string[];
  imageCandidateCount: number;
}

export interface LocalImagePayload {
  mime: string;
  base64: string;
  fileName: string;
}

interface RustMarkdownFilePayload {
  path: string;
  fileName: string;
  content: string;
}

const MARKDOWN_EXT_RE = /\.(md|markdown|mdown|mkd|txt)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif|bmp|svg)$/i;

export function isMarkdownFileName(name: string): boolean {
  return MARKDOWN_EXT_RE.test(name.trim());
}

export function stripMarkdownExt(fileName: string): string {
  const base = fileName.replace(/^.*[/\\]/, '').trim();
  const stripped = base.replace(MARKDOWN_EXT_RE, '').trim();
  return stripped || '未命名灵感';
}

export function isDesktopTauriRuntime(): boolean {
  if (!isTauriRuntime() || typeof navigator === 'undefined') return false;
  return !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function unquoteYamlValue(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed
        .slice(1, -1)
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .trim();
    }
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
      return trimmed.slice(1, -1).replace(/''/g, "'").trim();
    }
  }
  return trimmed;
}

function cleanTag(raw: string): string {
  return unquoteYamlValue(raw).replace(/^#+/, '').trim();
}

function dedupeTags(tags: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    const cleaned = cleanTag(t);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

function parseYamlFrontmatter(text: string): {
  title?: string;
  tags: string[];
  body: string;
} {
  const match = text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!match) {
    return { tags: [], body: text };
  }

  const fmBlock = match[1];
  const body = text.slice(match[0].length);
  const lines = fmBlock.split('\n');

  let title: string | undefined;
  const tags: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    // title: ...
    const titleMatch = line.match(/^\s*title\s*:\s*(.*)$/i);
    if (titleMatch) {
      const val = unquoteYamlValue(titleMatch[1]);
      if (val) title = val;
      continue;
    }

    // tags: ... or tag: ...
    const tagsMatch = line.match(/^\s*tags?\s*:\s*(.*)$/i);
    if (tagsMatch) {
      const rest = tagsMatch[1].trim();
      if (rest.startsWith('[') && rest.endsWith(']')) {
        const inner = rest.slice(1, -1).trim();
        if (inner) {
          for (const part of inner.split(',')) {
            const c = cleanTag(part);
            if (c) tags.push(c);
          }
        }
      } else if (rest.length > 0 && rest !== '[]') {
        for (const part of rest.split(',')) {
          const c = cleanTag(part);
          if (c) tags.push(c);
        }
      } else {
        // Multiline YAML list under tags:
        let j = i + 1;
        while (j < lines.length) {
          const itemMatch = lines[j].match(/^\s*-\s+(.*)$/);
          if (itemMatch) {
            const c = cleanTag(itemMatch[1]);
            if (c) tags.push(c);
            j += 1;
          } else if (lines[j].trim() === '') {
            j += 1;
          } else {
            break;
          }
        }
        i = j - 1;
      }
    }
  }

  return { title, tags: dedupeTags(tags), body };
}

/**
 * Strips leading H1 (`# Title`) if it appears as the very first non-empty line,
 * returning both the extracted heading and remaining body so title isn't duplicated.
 */
function extractLeadingH1(body: string): { h1?: string; rest: string } {
  const lines = body.split('\n');
  let firstIdx = 0;
  while (firstIdx < lines.length && lines[firstIdx].trim() === '') {
    firstIdx += 1;
  }
  if (firstIdx >= lines.length) {
    return { rest: '' };
  }

  const m = lines[firstIdx].match(/^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/);
  if (!m) {
    return { rest: body.trim() };
  }

  const h1 = m[1].trim();
  const remaining = lines.slice(firstIdx + 1).join('\n').replace(/^\n+/, '').trim();
  return { h1, rest: remaining };
}

function isRemoteOrAssetRef(src: string): boolean {
  return /^(https?:\/\/|rollidea:\/\/asset\/)/i.test(src.trim());
}

function isDataImageUri(src: string): boolean {
  return /^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(src.trim());
}

/**
 * Splits Markdown into alternating prose segments and fenced/inline code segments
 * so image rewrites never touch code samples.
 */
function splitPreservingCode(md: string): { isCode: boolean; text: string }[] {
  const segments: { isCode: boolean; text: string }[] = [];
  // Match fenced code blocks (``` or ~~~) OR inline code (`...`)
  const codeRe = /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)|`[^`\n]+`/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = codeRe.exec(md)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ isCode: false, text: md.slice(lastIndex, match.index) });
    }
    segments.push({ isCode: true, text: match[0] });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < md.length) {
    segments.push({ isCode: false, text: md.slice(lastIndex) });
  }
  return segments;
}

function parseMarkdownImageTarget(inner: string): string {
  const trimmed = inner.trim();
  if (trimmed.startsWith('<')) {
    const closeIdx = trimmed.indexOf('>');
    if (closeIdx > 1) return trimmed.slice(1, closeIdx).trim();
  }
  // Drop optional title: `path/to/img.png "title"` or `'title'`
  const titleMatch = trimmed.match(/^(.+?)\s+(?:"[^"]*"|'[^']*')\s*$/);
  return (titleMatch ? titleMatch[1] : trimmed).trim();
}

export function countCandidateImages(contentMd: string, hasLocalPath: boolean): number {
  const unique = new Set<string>();
  const segments = splitPreservingCode(contentMd);

  for (const seg of segments) {
    if (seg.isCode) continue;

    // Standard Markdown images ![alt](target)
    for (const m of seg.text.matchAll(/!\[[^\]]*\]\(([^)\n]+)\)/g)) {
      const target = parseMarkdownImageTarget(m[1]);
      if (!target || isRemoteOrAssetRef(target)) continue;
      if (isDataImageUri(target) || hasLocalPath) {
        unique.add(target);
      }
    }

    // Obsidian embeds ![[image.png]] or ![[image.png|alt]]
    if (hasLocalPath) {
      for (const m of seg.text.matchAll(/!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]/g)) {
        const target = m[1].trim();
        if (IMAGE_EXT_RE.test(target)) {
          unique.add(target);
        }
      }
    }

    // HTML <img src="...">
    for (const m of seg.text.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
      const target = m[1].trim();
      if (!target || isRemoteOrAssetRef(target)) continue;
      if (isDataImageUri(target) || hasLocalPath) {
        unique.add(target);
      }
    }
  }

  return unique.size;
}

export function parseMarkdownDocument(source: RawMarkdownSource): ParsedMarkdownDraft {
  const normalized = source.content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const { title: fmTitle, tags, body } = parseYamlFrontmatter(normalized);

  let title = fmTitle?.trim() || '';
  let contentMd = body.trim();

  if (!title) {
    const { h1, rest } = extractLeadingH1(body);
    if (h1) {
      title = h1;
      contentMd = rest;
    }
  }

  if (!title) {
    title = stripMarkdownExt(source.fileName);
  }

  const imageCandidateCount = countCandidateImages(contentMd, Boolean(source.sourcePath));

  return {
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `md_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    fileName: source.fileName,
    sourcePath: source.sourcePath,
    title,
    contentMd,
    tags,
    imageCandidateCount,
  };
}

function base64ToBlob(base64: string, mime: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function decodeDataImageUri(uri: string): { blob: Blob; fileName: string } | null {
  const match = uri.trim().match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/i);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');
  try {
    const blob = base64ToBlob(base64, mime);
    const ext = mime.split('/')[1]?.replace('+xml', '') || 'png';
    return { blob, fileName: `embedded.${ext}` };
  } catch {
    return null;
  }
}

export interface RewriteImagesOptions {
  contentMd: string;
  sourcePath?: string;
  uploadImage: (blob: Blob) => Promise<{ asset: MediaAsset }>;
  /** Overrideable for unit tests; defaults to Rust `read_local_markdown_image` on desktop Tauri */
  loadLocalImage?: (mdPath: string, relRef: string) => Promise<LocalImagePayload | null>;
}

export interface RewriteImagesResult {
  contentMd: string;
  importedImageCount: number;
}

async function defaultLoadLocalImage(
  mdPath: string,
  relRef: string
): Promise<LocalImagePayload | null> {
  if (!isDesktopTauriRuntime()) return null;
  try {
    return await invoke<LocalImagePayload | null>('read_local_markdown_image', {
      mdPath,
      relRef,
    });
  } catch {
    return null;
  }
}

/**
 * Rewrites embedded Base64 data URIs (all platforms) and local relative image links
 * (desktop Tauri with `sourcePath`) into persisted `rollidea://asset/<id>` references.
 */
export async function rewriteImportedMarkdownImages(
  options: RewriteImagesOptions
): Promise<RewriteImagesResult> {
  const { contentMd, sourcePath, uploadImage } = options;
  const loadLocalImage = options.loadLocalImage ?? defaultLoadLocalImage;

  const cache = new Map<string, string | null>();
  let importedImageCount = 0;

  const ingestTarget = async (rawTarget: string): Promise<string | null> => {
    const key = rawTarget.trim();
    if (!key || isRemoteOrAssetRef(key)) return null;
    if (cache.has(key)) return cache.get(key) ?? null;

    if (isDataImageUri(key)) {
      const decoded = decodeDataImageUri(key);
      if (!decoded) {
        cache.set(key, null);
        return null;
      }
      try {
        const { asset } = await uploadImage(decoded.blob);
        const uri = `rollidea://asset/${asset.id}`;
        cache.set(key, uri);
        importedImageCount += 1;
        return uri;
      } catch {
        cache.set(key, null);
        return null;
      }
    }

    if (sourcePath) {
      const local = await loadLocalImage(sourcePath, key);
      if (local && local.base64) {
        try {
          const blob = base64ToBlob(local.base64, local.mime || 'image/png');
          const { asset } = await uploadImage(blob);
          const uri = `rollidea://asset/${asset.id}`;
          cache.set(key, uri);
          importedImageCount += 1;
          return uri;
        } catch {
          cache.set(key, null);
          return null;
        }
      }
    }

    cache.set(key, null);
    return null;
  };

  const segments = splitPreservingCode(contentMd);
  const rebuilt: string[] = [];

  for (const seg of segments) {
    if (seg.isCode) {
      rebuilt.push(seg.text);
      continue;
    }

    let text = seg.text;

    // 1. Standard Markdown images: ![alt](target)
    const mdImgRe = /!\[([^\]]*)\]\(([^)\n]+)\)/g;
    const mdMatches = Array.from(text.matchAll(mdImgRe));
    if (mdMatches.length > 0) {
      let out = '';
      let cursor = 0;
      for (const m of mdMatches) {
        const idx = m.index ?? 0;
        out += text.slice(cursor, idx);
        const alt = m[1];
        const target = parseMarkdownImageTarget(m[2]);
        const replaced = await ingestTarget(target);
        out += replaced ? `![${alt}](${replaced})` : m[0];
        cursor = idx + m[0].length;
      }
      out += text.slice(cursor);
      text = out;
    }

    // 2. Obsidian image embeds: ![[path/img.png]] or ![[img.png|alt]]
    if (sourcePath) {
      const obsRe = /!\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]/g;
      const obsMatches = Array.from(text.matchAll(obsRe));
      if (obsMatches.length > 0) {
        let out = '';
        let cursor = 0;
        for (const m of obsMatches) {
          const idx = m.index ?? 0;
          out += text.slice(cursor, idx);
          const target = m[1].trim();
          const altOrSize = (m[2] ?? '').trim();
          if (IMAGE_EXT_RE.test(target)) {
            const replaced = await ingestTarget(target);
            if (replaced) {
              const alt =
                altOrSize && !/^\d+(x\d+)?$/.test(altOrSize)
                  ? altOrSize
                  : target.replace(/^.*[/\\]/, '').replace(/\.[^.]+$/, '');
              out += `![${alt}](${replaced})`;
            } else {
              out += m[0];
            }
          } else {
            out += m[0];
          }
          cursor = idx + m[0].length;
        }
        out += text.slice(cursor);
        text = out;
      }
    }

    // 3. Inline HTML <img src="...">
    const htmlImgRe = /<img\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>/gi;
    const htmlMatches = Array.from(text.matchAll(htmlImgRe));
    if (htmlMatches.length > 0) {
      let out = '';
      let cursor = 0;
      for (const m of htmlMatches) {
        const idx = m.index ?? 0;
        out += text.slice(cursor, idx);
        const rawAttrs = `${m[1]} ${m[3]}`;
        const src = m[2].trim();
        const replaced = await ingestTarget(src);
        if (replaced) {
          const altMatch = rawAttrs.match(/\balt=["']([^"']*)["']/i);
          const alt = altMatch ? altMatch[1] : '';
          out += `![${alt}](${replaced})`;
        } else {
          out += m[0];
        }
        cursor = idx + m[0].length;
      }
      out += text.slice(cursor);
      text = out;
    }

    rebuilt.push(text);
  }

  return {
    contentMd: rebuilt.join(''),
    importedImageCount,
  };
}

export interface LoadMarkdownBatchResult {
  drafts: ParsedMarkdownDraft[];
  skipped: string[];
  errors: string[];
}

/**
 * Reads local file paths on desktop Tauri (used by native dialog and OS drag-and-drop).
 */
export async function loadMarkdownDraftsFromPaths(
  paths: string[]
): Promise<LoadMarkdownBatchResult> {
  const drafts: ParsedMarkdownDraft[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];

  for (const filePath of paths) {
    const fileName = filePath.replace(/^.*[/\\]/, '');
    if (!isMarkdownFileName(fileName)) {
      skipped.push(fileName || filePath);
      continue;
    }
    try {
      const payload = await invoke<RustMarkdownFilePayload>('read_markdown_file_text', {
        path: filePath,
      });
      drafts.push(
        parseMarkdownDocument({
          fileName: payload.fileName,
          content: payload.content,
          sourcePath: payload.path,
        })
      );
    } catch (err) {
      errors.push(`${fileName}：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { drafts, skipped, errors };
}

function readBrowserFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'));
    reader.readAsText(file, 'utf-8');
  });
}

/**
 * Reads File objects from <input type="file"> or browser HTML5 drag-and-drop.
 */
export async function loadMarkdownDraftsFromBrowserFiles(
  files: FileList | File[]
): Promise<LoadMarkdownBatchResult> {
  const list = Array.from(files);
  const drafts: ParsedMarkdownDraft[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];

  for (const file of list) {
    if (!isMarkdownFileName(file.name)) {
      skipped.push(file.name);
      continue;
    }
    if (file.size > 10 * 1024 * 1024) {
      errors.push(`${file.name}：超过 10MB 大小限制`);
      continue;
    }
    try {
      const content = await readBrowserFileText(file);
      drafts.push(
        parseMarkdownDocument({
          fileName: file.name,
          content,
        })
      );
    } catch (err) {
      errors.push(`${file.name}：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { drafts, skipped, errors };
}

/**
 * Opens native file picker on desktop Tauri (preserving disk paths for local image ingestion).
 * Returns `null` if the current runtime should fall back to an HTML `<input type="file">`.
 */
export async function pickDesktopMarkdownFiles(): Promise<LoadMarkdownBatchResult | null> {
  if (!isDesktopTauriRuntime()) return null;

  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({
      multiple: true,
      directory: false,
      title: '选择本地 Markdown 文件',
      filters: [{ name: 'Markdown 文档', extensions: ['md', 'markdown', 'mdown', 'mkd', 'txt'] }],
    });
    if (!selected) {
      return { drafts: [], skipped: [], errors: [] };
    }
    const paths = Array.isArray(selected) ? selected : [selected];
    return await loadMarkdownDraftsFromPaths(paths);
  } catch {
    return null;
  }
}
