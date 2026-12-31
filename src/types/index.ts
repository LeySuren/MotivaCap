export type MediaKind = 'image' | 'audio' | 'video' | 'file';

export type PlayMode = 'shuffle' | 'sequential';

export type DeckScope =
  | { type: 'root' }
  | { type: 'all' }
  | { type: 'canvas' }
  | { type: 'tag'; tagName: string };

export interface Card {
  id: string;
  /** @deprecated Legacy pre-v0.5.0 hierarchy field; always null in v0.5.0+ flat model (migrated to CardLink) */
  parentId: string | null;
  title: string;
  contentMd: string;
  coverAssetId: string | null;
  tags: string[];
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface CardLink {
  /** Canonical sorted undirected key `${minId}::${maxId}` */
  id: string;
  sourceId: string;
  targetId: string;
  createdAt: number;
  updatedAt: number;
  /** Non-null = soft-deleted tombstone for conflict-free multi-device WebDAV LWW sync */
  deletedAt: number | null;
}

export interface CanvasNodePosition {
  cardId: string;
  x: number;
  y: number;
  updatedAt: number;
}

export type ZoneColorId =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'teal'
  | 'blue'
  | 'purple'
  | 'pink';

/** Legacy v0.5.0 tone names kept for lossless storage/sync deserialization */
export type LegacyCanvasZoneTone = 'neutral' | 'accent' | 'warm' | 'cool';
/** Special neutral system inbox zone (does not occupy any of the 8 unique category hues) */
export type UnsortedZoneTone = 'unsorted';
export type CanvasZoneTone = ZoneColorId | UnsortedZoneTone | LegacyCanvasZoneTone;

export interface CanvasZone {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  tone: CanvasZoneTone;
  createdAt: number;
  updatedAt: number;
  /** Non-null = soft-deleted tombstone for conflict-free multi-device WebDAV LWW sync */
  deletedAt: number | null;
}

export interface GraphState {
  links: CardLink[];
  canvasPositions: CanvasNodePosition[];
  canvasZones: CanvasZone[];
}

export interface MediaAsset {
  id: string;
  kind: MediaKind;
  relPath: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  createdAt: number;
}

export interface DeckPlayState {
  deckKey: string;
  playMode: PlayMode;
  queue: string[];
  cursor: number;
  /** Recent history stack for smooth swipe-back across rounds */
  history: string[];
  updatedAt: number;
}

export type ThemePalette =
  | 'claude-code'
  | 'sepia-cafe'
  | 'notion-minimal'
  | 'linear-mono'
  | 'eink-paper';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface WebDavConfig {
  enabled: boolean;
  baseUrl: string;
  username: string;
  password: string;
}

export type SyncStatus = 'idle' | 'syncing' | 'success' | 'error';

export interface SyncSummary {
  pulledCards: number;
  pushedCards: number;
  downloadedAssets: number;
  uploadedAssets: number;
  syncedAt: number;
  /** True only when local DB rows/assets actually changed (false on 304 or push-only syncs) */
  localChanged?: boolean;
  /** True when custom focus groups changed locally during sync */
  rollGroupsChanged?: boolean;
  mergedRollGroups?: RollGroup[];
  /** True when graph links or canvas layout/zones changed locally during sync */
  graphChanged?: boolean;
  mergedGraphState?: GraphState;
}

export interface RollGroup {
  id: string;
  name: string;
  /** Card IDs included in this focus group (playlist-style many-to-many across all cards) */
  topicIds: string[];
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  /** Non-null = soft-deleted tombstone for multi-device WebDAV LWW sync */
  deletedAt: number | null;
}

export interface RemoteSyncManifest {
  version: 1;
  updatedAt: number;
  cards: Card[];
  assets: MediaAsset[];
  /** Optional custom focus groups (backwards-compatible with older sync manifests) */
  rollGroups?: RollGroup[];
  /** Optional bidirectional links & global canvas data (v0.5.0+, backwards-compatible) */
  links?: CardLink[];
  canvasPositions?: CanvasNodePosition[];
  canvasZones?: CanvasZone[];
}

export interface AppSettings {
  autoRollEnabled: boolean;
  autoRollSeconds: number;
  /** Android-only: keep screen awake while Auto-Roll is actively running */
  keepScreenOnDuringAutoRoll: boolean;
  sidebarCollapsed: boolean;
  themePalette: ThemePalette;
  themeMode: ThemeMode;
  webdav: WebDavConfig;
  lastSyncedAt: number | null;
  /** Named custom focus groups (synced via WebDAV & included in ZIP backups) */
  rollGroups: RollGroup[];
  /** Active focus group ID (null = all cards; local per-device preference) */
  activeRollGroupId: string | null;
  /** @deprecated Legacy pre-v0.4.1 exclusion list, auto-migrated into rollGroups on startup */
  excludedTopicIds: string[];
  /** Desktop-only global shortcut accelerator for system-wide Quick Capture (default 'Alt+Shift+Space') */
  quickCaptureShortcut?: string;
  /** Desktop-only: hide main window to system tray / menu bar on close so Quick Capture stays instant */
  closeToTray?: boolean;
}

export interface QuickCapturePayload {
  title: string;
  contentMd?: string;
  /** Optional pasted clipboard image as data URL (desktop Quick Capture) */
  imageDataUrl?: string | null;
  createdAt?: number;
}

export interface CardDraft {
  id?: string;
  /** @deprecated Always normalized to null in v0.5.0 flat model */
  parentId?: string | null;
  title: string;
  contentMd: string;
  coverAssetId?: string | null;
  tags: string[];
  /** Optional focus group ID to auto-include a newly created card */
  joinRollGroupId?: string | null;
  /** Optional card IDs to auto-link with a newly created card */
  linkToCardIds?: string[];
  /** Optional explicit initial canvas coordinate (e.g. double-clicking blank canvas) */
  initialCanvasPos?: { x: number; y: number } | null;
}

export interface RollideaBackupManifest {
  version: 1;
  exportedAt: number;
  cards: Card[];
  assets: MediaAsset[];
  /** Optional custom focus groups (backwards-compatible with older backups) */
  rollGroups?: RollGroup[];
  /** Optional v0.5.0 graph & canvas data (backwards-compatible with older backups) */
  links?: CardLink[];
  canvasPositions?: CanvasNodePosition[];
  canvasZones?: CanvasZone[];
}

export function scopeToDeckKey(scope: DeckScope, activeRollGroupId?: string | null): string {
  switch (scope.type) {
    case 'root':
      return activeRollGroupId ? `group:${activeRollGroupId}` : 'root';
    case 'all':
      return 'all';
    case 'canvas':
      return 'canvas';
    case 'tag':
      return `tag:${scope.tagName}`;
  }
}
