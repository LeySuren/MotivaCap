import { ulid } from 'ulid';
import type Database from '@tauri-apps/plugin-sql';
import type { AppSettings, Card, DeckPlayState, GraphState, MediaAsset } from '@/types';
import { DEFAULT_GRAPH_STATE, DEFAULT_SETTINGS, type StorageAdapter } from './StorageAdapter';

interface CardRow {
  id: string;
  parent_id: string | null;
  title: string;
  content_md: string;
  cover_asset_id: string | null;
  tags_json: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface AssetRow {
  id: string;
  kind: 'image' | 'audio' | 'video' | 'file';
  rel_path: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  created_at: number;
}

interface PlayStateRow {
  deck_key: string;
  play_mode: 'shuffle' | 'sequential';
  queue_json: string;
  cursor_index: number;
  history_json: string;
  updated_at: number;
}

interface KvRow {
  value_json: string;
}

function joinAppDataPath(baseDir: string, relPath: string): string {
  const sep = baseDir.includes('\\') ? '\\' : '/';
  const cleanBase = baseDir.replace(/[\\/]+$/, '');
  const cleanRel = relPath.replace(/^[\\/]+/, '').replace(/[\\/]+/g, sep);
  return `${cleanBase}${sep}${cleanRel}`;
}

export class TauriStorageAdapter implements StorageAdapter {
  readonly driverName = 'tauri-sqlite' as const;
  private db: Database | null = null;
  private appDataBaseDir: string | null = null;
  private convertFileSrcFn: ((filePath: string, protocol?: string) => string) | null = null;
  private urlCache = new Map<string, string>();
  private assetMetaCache = new Map<string, { relPath: string; mimeType: string; updatedAt?: number }>();

  async init(): Promise<void> {
    if (this.db) return;
    const [{ default: SqlDatabase }, coreApi, pathApi] = await Promise.all([
      import('@tauri-apps/plugin-sql'),
      import('@tauri-apps/api/core'),
      import('@tauri-apps/api/path'),
    ]);
    this.convertFileSrcFn = coreApi.convertFileSrc;

    const [db, baseDir] = await Promise.all([
      SqlDatabase.load('sqlite:rollidea.db'),
      pathApi.appDataDir().catch(() => null),
    ]);
    this.appDataBaseDir = baseDir;

    // Fast-path schema check via PRAGMA user_version (1 round-trip on returning launches)
    const verRows = await db.select<{ user_version: number }[]>('PRAGMA user_version');
    const schemaVersion = verRows[0]?.user_version ?? 0;

    if (schemaVersion < 1) {
      const { mkdir, BaseDirectory } = await import('@tauri-apps/plugin-fs');
      await mkdir('assets', { baseDir: BaseDirectory.AppData, recursive: true }).catch(() => {});
      await db.execute('PRAGMA journal_mode = WAL;');
      await db.execute('PRAGMA synchronous = NORMAL;');
      await db.execute('PRAGMA busy_timeout = 5000;');
      await db.execute(`
        CREATE TABLE IF NOT EXISTS cards (
          id TEXT PRIMARY KEY NOT NULL,
          parent_id TEXT,
          title TEXT NOT NULL,
          content_md TEXT NOT NULL DEFAULT '',
          cover_asset_id TEXT,
          tags_json TEXT NOT NULL DEFAULT '[]',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER
        );
      `);
      await db.execute(`CREATE INDEX IF NOT EXISTS idx_cards_parent ON cards(parent_id);`);
      await db.execute(`
        CREATE TABLE IF NOT EXISTS media_assets (
          id TEXT PRIMARY KEY NOT NULL,
          kind TEXT NOT NULL DEFAULT 'image',
          rel_path TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          width INTEGER,
          height INTEGER,
          created_at INTEGER NOT NULL
        );
      `);
      await db.execute(`
        CREATE TABLE IF NOT EXISTS deck_states (
          deck_key TEXT PRIMARY KEY NOT NULL,
          play_mode TEXT NOT NULL DEFAULT 'shuffle',
          queue_json TEXT NOT NULL DEFAULT '[]',
          cursor_index INTEGER NOT NULL DEFAULT 0,
          history_json TEXT NOT NULL DEFAULT '[]',
          updated_at INTEGER NOT NULL
        );
      `);
      await db.execute(`
        CREATE TABLE IF NOT EXISTS kv_settings (
          key TEXT PRIMARY KEY NOT NULL,
          value_json TEXT NOT NULL
        );
      `);
      await db.execute('PRAGMA user_version = 1;');
    } else {
      // WAL mode is persistent on the DB file; apply light connection-level pragmas non-blockingly
      void db.execute('PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;').catch(() => {});
    }

    this.db = db;
  }

  private requireDb(): Database {
    if (!this.db) throw new Error('TauriStorageAdapter not initialized');
    return this.db;
  }

  async listCards(): Promise<Card[]> {
    const db = this.requireDb();
    const rows = await db.select<CardRow[]>('SELECT * FROM cards');
    return rows.map((r) => ({
      id: r.id,
      parentId: r.parent_id,
      title: r.title,
      contentMd: r.content_md,
      coverAssetId: r.cover_asset_id,
      tags: JSON.parse(r.tags_json || '[]') as string[],
      sortOrder: r.sort_order,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      deletedAt: r.deleted_at,
    }));
  }

  async upsertCard(card: Card): Promise<void> {
    const db = this.requireDb();
    await db.execute(
      `INSERT INTO cards (id, parent_id, title, content_md, cover_asset_id, tags_json, sort_order, created_at, updated_at, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT(id) DO UPDATE SET
         parent_id = excluded.parent_id,
         title = excluded.title,
         content_md = excluded.content_md,
         cover_asset_id = excluded.cover_asset_id,
         tags_json = excluded.tags_json,
         sort_order = excluded.sort_order,
         updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at`,
      [
        card.id,
        card.parentId,
        card.title,
        card.contentMd,
        card.coverAssetId,
        JSON.stringify(card.tags),
        card.sortOrder,
        card.createdAt,
        card.updatedAt,
        card.deletedAt,
      ]
    );
  }

  async upsertCardsBatch(cards: Card[]): Promise<void> {
    if (cards.length === 0) return;
    if (cards.length === 1) {
      await this.upsertCard(cards[0]);
      return;
    }
    const db = this.requireDb();
    // Single-statement multi-row INSERT executes atomically on one sqlx pool connection (10 columns * 40 = 400 params)
    const CHUNK_SIZE = 40;
    for (let offset = 0; offset < cards.length; offset += CHUNK_SIZE) {
      const chunk = cards.slice(offset, offset + CHUNK_SIZE);
      const placeholders: string[] = [];
      const params: unknown[] = [];
      chunk.forEach((card, idx) => {
        const base = idx * 10;
        placeholders.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10})`
        );
        params.push(
          card.id,
          card.parentId,
          card.title,
          card.contentMd,
          card.coverAssetId,
          JSON.stringify(card.tags),
          card.sortOrder,
          card.createdAt,
          card.updatedAt,
          card.deletedAt
        );
      });
      await db.execute(
        `INSERT INTO cards (id, parent_id, title, content_md, cover_asset_id, tags_json, sort_order, created_at, updated_at, deleted_at)
         VALUES ${placeholders.join(', ')}
         ON CONFLICT(id) DO UPDATE SET
           parent_id = excluded.parent_id,
           title = excluded.title,
           content_md = excluded.content_md,
           cover_asset_id = excluded.cover_asset_id,
           tags_json = excluded.tags_json,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at`,
        params
      );
    }
  }

  async deleteCardPermanently(cardId: string): Promise<void> {
    const db = this.requireDb();
    await db.execute('DELETE FROM cards WHERE id = $1', [cardId]);
  }

  async deleteCardsPermanentlyBatch(cardIds: string[]): Promise<void> {
    if (cardIds.length === 0) return;
    if (cardIds.length === 1) {
      await this.deleteCardPermanently(cardIds[0]);
      return;
    }
    const db = this.requireDb();
    const CHUNK_SIZE = 100;
    for (let offset = 0; offset < cardIds.length; offset += CHUNK_SIZE) {
      const chunk = cardIds.slice(offset, offset + CHUNK_SIZE);
      const placeholders = chunk.map((_, idx) => `$${idx + 1}`).join(', ');
      await db.execute(`DELETE FROM cards WHERE id IN (${placeholders})`, chunk);
    }
  }

  async listAssets(): Promise<MediaAsset[]> {
    const db = this.requireDb();
    const rows = await db.select<AssetRow[]>('SELECT * FROM media_assets');
    this.assetMetaCache.clear();
    return rows.map((r) => {
      this.assetMetaCache.set(r.id, { relPath: r.rel_path, mimeType: r.mime_type });
      return {
        id: r.id,
        kind: r.kind,
        relPath: r.rel_path,
        mimeType: r.mime_type,
        sizeBytes: r.size_bytes,
        width: r.width ?? undefined,
        height: r.height ?? undefined,
        createdAt: r.created_at,
      };
    });
  }

  async saveImageAsset(
    file: Blob,
    opts?: { ext?: string; width?: number; height?: number }
  ): Promise<MediaAsset> {
    const id = ulid();
    const mimeType = file.type || 'image/png';
    const ext = opts?.ext || (mimeType.split('/')[1]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg') ?? 'png');
    const asset: MediaAsset = {
      id,
      kind: 'image',
      relPath: `assets/${id}.${ext}`,
      mimeType,
      sizeBytes: file.size,
      width: opts?.width,
      height: opts?.height,
      createdAt: Date.now(),
    };
    await this.putAssetWithMeta(asset, file);
    return asset;
  }

  async putAssetWithMeta(asset: MediaAsset, blob: Blob): Promise<void> {
    const { writeFile, mkdir, BaseDirectory } = await import('@tauri-apps/plugin-fs');
    await mkdir('assets', { baseDir: BaseDirectory.AppData, recursive: true }).catch(() => {});

    const bytes = new Uint8Array(await blob.arrayBuffer());
    await writeFile(asset.relPath, bytes, { baseDir: BaseDirectory.AppData });
    await this.putAssetMetaOnly(asset);
  }

  async putAssetMetaOnly(asset: MediaAsset): Promise<void> {
    const db = this.requireDb();
    await db.execute(
      `INSERT INTO media_assets (id, kind, rel_path, mime_type, size_bytes, width, height, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT(id) DO UPDATE SET
         rel_path = excluded.rel_path,
         mime_type = excluded.mime_type,
         size_bytes = excluded.size_bytes,
         width = excluded.width,
         height = excluded.height`,
      [
        asset.id,
        asset.kind,
        asset.relPath,
        asset.mimeType,
        asset.sizeBytes,
        asset.width ?? null,
        asset.height ?? null,
        asset.createdAt,
      ]
    );

    this.assetMetaCache.set(asset.id, {
      relPath: asset.relPath,
      mimeType: asset.mimeType,
      updatedAt: Date.now(),
    });
    this.revokeAssetUrl(asset.id);
  }

  private async resolveAssetMeta(
    assetId: string
  ): Promise<{ relPath: string; mimeType: string; updatedAt?: number } | null> {
    let meta = this.assetMetaCache.get(assetId);
    if (!meta) {
      const db = this.requireDb();
      const rows = await db.select<AssetRow[]>('SELECT * FROM media_assets WHERE id = $1', [assetId]);
      if (rows.length === 0) return null;
      meta = { relPath: rows[0].rel_path, mimeType: rows[0].mime_type };
      this.assetMetaCache.set(assetId, meta);
    }
    return meta;
  }

  async getAssetBlob(assetId: string): Promise<Blob | null> {
    const meta = await this.resolveAssetMeta(assetId);
    if (!meta) return null;
    const { readFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');
    try {
      const bytes = await readFile(meta.relPath, { baseDir: BaseDirectory.AppData });
      return new Blob([bytes.slice()], { type: meta.mimeType || 'application/octet-stream' });
    } catch {
      return null;
    }
  }

  getAssetUrlSync(assetId: string): string | null {
    const cached = this.urlCache.get(assetId);
    if (cached) return cached;

    if (!this.appDataBaseDir || !this.convertFileSrcFn) return null;
    const meta = this.assetMetaCache.get(assetId);
    if (!meta) return null;

    try {
      const absPath = joinAppDataPath(this.appDataBaseDir, meta.relPath);
      const baseAssetUrl = this.convertFileSrcFn(absPath);
      const url = meta.updatedAt ? `${baseAssetUrl}?v=${meta.updatedAt}` : baseAssetUrl;
      this.urlCache.set(assetId, url);
      return url;
    } catch {
      return null;
    }
  }

  async getAssetUrl(assetId: string): Promise<string | null> {
    const syncUrl = this.getAssetUrlSync(assetId);
    if (syncUrl) return syncUrl;

    // Fast path: zero-IPC native Tauri asset protocol (convertFileSrc) streams directly from disk
    if (this.appDataBaseDir && this.convertFileSrcFn) {
      const meta = await this.resolveAssetMeta(assetId);
      if (!meta) return null;
      const resolved = this.getAssetUrlSync(assetId);
      if (resolved) return resolved;
    }

    const blob = await this.getAssetBlob(assetId);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    this.urlCache.set(assetId, url);
    return url;
  }

  revokeAssetUrl(assetId: string): void {
    const cached = this.urlCache.get(assetId);
    if (cached) {
      if (
        cached.startsWith('blob:') &&
        typeof URL !== 'undefined' &&
        typeof URL.revokeObjectURL === 'function'
      ) {
        URL.revokeObjectURL(cached);
      }
      this.urlCache.delete(assetId);
    }
  }

  async deleteAsset(assetId: string): Promise<void> {
    const db = this.requireDb();
    const cachedMeta = this.assetMetaCache.get(assetId);
    let relPath = cachedMeta?.relPath;
    if (!relPath) {
      const rows = await db.select<AssetRow[]>('SELECT * FROM media_assets WHERE id = $1', [assetId]);
      relPath = rows[0]?.rel_path;
    }
    if (relPath) {
      const { remove, BaseDirectory } = await import('@tauri-apps/plugin-fs');
      await remove(relPath, { baseDir: BaseDirectory.AppData }).catch(() => {});
    }
    await db.execute('DELETE FROM media_assets WHERE id = $1', [assetId]);
    this.assetMetaCache.delete(assetId);
    this.revokeAssetUrl(assetId);
  }

  async getAllPlayStates(): Promise<Record<string, DeckPlayState>> {
    const db = this.requireDb();
    const rows = await db.select<PlayStateRow[]>('SELECT * FROM deck_states');
    const result: Record<string, DeckPlayState> = {};
    for (const r of rows) {
      result[r.deck_key] = {
        deckKey: r.deck_key,
        playMode: r.play_mode,
        queue: JSON.parse(r.queue_json || '[]') as string[],
        cursor: r.cursor_index,
        history: JSON.parse(r.history_json || '[]') as string[],
        updatedAt: r.updated_at,
      };
    }
    return result;
  }

  async savePlayState(state: DeckPlayState): Promise<void> {
    const db = this.requireDb();
    await db.execute(
      `INSERT INTO deck_states (deck_key, play_mode, queue_json, cursor_index, history_json, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT(deck_key) DO UPDATE SET
         play_mode = excluded.play_mode,
         queue_json = excluded.queue_json,
         cursor_index = excluded.cursor_index,
         history_json = excluded.history_json,
         updated_at = excluded.updated_at`,
      [
        state.deckKey,
        state.playMode,
        JSON.stringify(state.queue),
        state.cursor,
        JSON.stringify(state.history),
        state.updatedAt,
      ]
    );
  }

  async getSettings(): Promise<AppSettings> {
    const db = this.requireDb();
    const rows = await db.select<KvRow[]>('SELECT value_json FROM kv_settings WHERE key = $1', ['app']);
    if (rows.length === 0) return { ...DEFAULT_SETTINGS };
    try {
      return { ...DEFAULT_SETTINGS, ...(JSON.parse(rows[0].value_json) as Partial<AppSettings>) };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    const db = this.requireDb();
    await db.execute(
      `INSERT INTO kv_settings (key, value_json) VALUES ($1, $2)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      ['app', JSON.stringify(settings)]
    );
  }

  async getGraphState(): Promise<GraphState> {
    const db = this.requireDb();
    const rows = await db.select<KvRow[]>('SELECT value_json FROM kv_settings WHERE key = $1', [
      'graph_v1',
    ]);
    if (rows.length === 0) {
      return { links: [], canvasPositions: [], canvasZones: [] };
    }
    try {
      const parsed = JSON.parse(rows[0].value_json) as Partial<GraphState>;
      return {
        links: Array.isArray(parsed.links) ? parsed.links : DEFAULT_GRAPH_STATE.links,
        canvasPositions: Array.isArray(parsed.canvasPositions)
          ? parsed.canvasPositions
          : DEFAULT_GRAPH_STATE.canvasPositions,
        canvasZones: Array.isArray(parsed.canvasZones)
          ? parsed.canvasZones
          : DEFAULT_GRAPH_STATE.canvasZones,
      };
    } catch {
      return { links: [], canvasPositions: [], canvasZones: [] };
    }
  }

  async saveGraphState(state: GraphState): Promise<void> {
    const db = this.requireDb();
    await db.execute(
      `INSERT INTO kv_settings (key, value_json) VALUES ($1, $2)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      ['graph_v1', JSON.stringify(state)]
    );
  }
}
