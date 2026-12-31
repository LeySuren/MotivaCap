import type { AppSettings, Card, DeckPlayState, GraphState, MediaAsset } from '@/types';

export interface StorageAdapter {
  readonly driverName: 'web-indexeddb' | 'tauri-sqlite';

  init(): Promise<void>;

  // Cards
  listCards(): Promise<Card[]>;
  upsertCard(card: Card): Promise<void>;
  upsertCardsBatch?(cards: Card[]): Promise<void>;
  deleteCardPermanently(cardId: string): Promise<void>;
  deleteCardsPermanentlyBatch?(cardIds: string[]): Promise<void>;

  // Media Assets
  listAssets(): Promise<MediaAsset[]>;
  saveImageAsset(file: Blob, opts?: { ext?: string; width?: number; height?: number }): Promise<MediaAsset>;
  putAssetWithMeta(asset: MediaAsset, blob: Blob): Promise<void>;
  /** Records asset metadata only when binary bytes were written directly to disk by Rust */
  putAssetMetaOnly?(asset: MediaAsset): Promise<void>;
  getAssetBlob(assetId: string): Promise<Blob | null>;
  getAssetUrl(assetId: string): Promise<string | null>;
  /** Optional zero-IPC synchronous URL resolver (Tauri assetProtocol fast path). */
  getAssetUrlSync?(assetId: string): string | null;
  revokeAssetUrl?(assetId: string): void;
  deleteAsset(assetId: string): Promise<void>;

  // Deck Play States
  getAllPlayStates(): Promise<Record<string, DeckPlayState>>;
  savePlayState(state: DeckPlayState): Promise<void>;

  // App Settings
  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;

  // Graph Links & Thinking Canvas State (v0.5.0)
  getGraphState?(): Promise<GraphState>;
  saveGraphState?(state: GraphState): Promise<void>;
}

export const DEFAULT_GRAPH_STATE: GraphState = {
  links: [],
  canvasPositions: [],
  canvasZones: [],
};

export const DEFAULT_SETTINGS: AppSettings = {
  autoRollEnabled: false,
  autoRollSeconds: 10,
  keepScreenOnDuringAutoRoll: true,
  sidebarCollapsed: false,
  themePalette: 'claude-code',
  themeMode: 'system',
  webdav: {
    enabled: false,
    baseUrl: '',
    username: '',
    password: '',
  },
  lastSyncedAt: null,
  rollGroups: [],
  activeRollGroupId: null,
  excludedTopicIds: [],
  quickCaptureShortcut: 'Alt+Shift+Space',
  closeToTray: true,
};
