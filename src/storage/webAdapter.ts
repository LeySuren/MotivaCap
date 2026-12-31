import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { ulid } from 'ulid';
import type { AppSettings, Card, DeckPlayState, GraphState, MediaAsset } from '@/types';
import { blobToArrayBuffer } from '@/core/imageUtils';
import { DEFAULT_GRAPH_STATE, DEFAULT_SETTINGS, type StorageAdapter } from './StorageAdapter';

interface RollideaDB extends DBSchema {
  cards: {
    key: string;
    value: Card;
    indexes: { 'by-parent': string };
  };
  assets: {
    key: string;
    value: MediaAsset;
  };
  assetBlobs: {
    key: string;
    value: { id: string; bytes: ArrayBuffer; mimeType: string };
  };
  playStates: {
    key: string;
    value: DeckPlayState;
  };
  settings: {
    key: string;
    value: AppSettings | GraphState;
  };
}

const DB_NAME = 'rollidea-local-v1';
const DB_VERSION = 1;

export class WebStorageAdapter implements StorageAdapter {
  readonly driverName = 'web-indexeddb' as const;
  private db: IDBPDatabase<RollideaDB> | null = null;
  private urlCache = new Map<string, string>();
  private readonly dbName: string;

  constructor(dbName = DB_NAME) {
    this.dbName = dbName;
  }

  async init(): Promise<void> {
    if (this.db) return;
    this.db = await openDB<RollideaDB>(this.dbName, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('cards')) {
          const store = db.createObjectStore('cards', { keyPath: 'id' });
          store.createIndex('by-parent', 'parentId');
        }
        if (!db.objectStoreNames.contains('assets')) {
          db.createObjectStore('assets', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('assetBlobs')) {
          db.createObjectStore('assetBlobs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('playStates')) {
          db.createObjectStore('playStates', { keyPath: 'deckKey' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings');
        }
      },
    });
  }

  private requireDb(): IDBPDatabase<RollideaDB> {
    if (!this.db) {
      throw new Error('WebStorageAdapter not initialized');
    }
    return this.db;
  }

  async listCards(): Promise<Card[]> {
    const db = this.requireDb();
    return db.getAll('cards');
  }

  async upsertCard(card: Card): Promise<void> {
    const db = this.requireDb();
    await db.put('cards', card);
  }

  async upsertCardsBatch(cards: Card[]): Promise<void> {
    if (cards.length === 0) return;
    const db = this.requireDb();
    const tx = db.transaction('cards', 'readwrite');
    for (const card of cards) {
      await tx.store.put(card);
    }
    await tx.done;
  }

  async deleteCardPermanently(cardId: string): Promise<void> {
    const db = this.requireDb();
    await db.delete('cards', cardId);
  }

  async deleteCardsPermanentlyBatch(cardIds: string[]): Promise<void> {
    if (cardIds.length === 0) return;
    const db = this.requireDb();
    const tx = db.transaction('cards', 'readwrite');
    for (const id of cardIds) {
      await tx.store.delete(id);
    }
    await tx.done;
  }

  async listAssets(): Promise<MediaAsset[]> {
    const db = this.requireDb();
    return db.getAll('assets');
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
    const db = this.requireDb();
    const bytes = await blobToArrayBuffer(blob);
    const tx = db.transaction(['assets', 'assetBlobs'], 'readwrite');
    await tx.objectStore('assets').put(asset);
    await tx.objectStore('assetBlobs').put({
      id: asset.id,
      bytes,
      mimeType: asset.mimeType || blob.type || 'application/octet-stream',
    });
    await tx.done;

    const existingUrl = this.urlCache.get(asset.id);
    if (existingUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(existingUrl);
      this.urlCache.delete(asset.id);
    }
  }

  async getAssetBlob(assetId: string): Promise<Blob | null> {
    const db = this.requireDb();
    const row = await db.get('assetBlobs', assetId);
    if (!row) return null;
    return new Blob([row.bytes], { type: row.mimeType });
  }

  async getAssetUrl(assetId: string): Promise<string | null> {
    const cached = this.urlCache.get(assetId);
    if (cached) return cached;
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
    const tx = db.transaction(['assets', 'assetBlobs'], 'readwrite');
    await tx.objectStore('assets').delete(assetId);
    await tx.objectStore('assetBlobs').delete(assetId);
    await tx.done;

    this.revokeAssetUrl(assetId);
  }

  async getAllPlayStates(): Promise<Record<string, DeckPlayState>> {
    const db = this.requireDb();
    const rows = await db.getAll('playStates');
    const result: Record<string, DeckPlayState> = {};
    for (const row of rows) {
      result[row.deckKey] = row;
    }
    return result;
  }

  async savePlayState(state: DeckPlayState): Promise<void> {
    const db = this.requireDb();
    await db.put('playStates', state);
  }

  async getSettings(): Promise<AppSettings> {
    const db = this.requireDb();
    const saved = (await db.get('settings', 'app')) as Partial<AppSettings> | undefined;
    return { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    const db = this.requireDb();
    await db.put('settings', settings, 'app');
  }

  async getGraphState(): Promise<GraphState> {
    const db = this.requireDb();
    const saved = (await db.get('settings', 'graph_v1')) as Partial<GraphState> | undefined;
    return {
      links: Array.isArray(saved?.links) ? saved.links : [...DEFAULT_GRAPH_STATE.links],
      canvasPositions: Array.isArray(saved?.canvasPositions)
        ? saved.canvasPositions
        : [...DEFAULT_GRAPH_STATE.canvasPositions],
      canvasZones: Array.isArray(saved?.canvasZones)
        ? saved.canvasZones
        : [...DEFAULT_GRAPH_STATE.canvasZones],
    };
  }

  async saveGraphState(state: GraphState): Promise<void> {
    const db = this.requireDb();
    await db.put('settings', state, 'graph_v1');
  }
}
