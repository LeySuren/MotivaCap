import { create } from 'zustand';
import { ulid } from 'ulid';
import type {
  AppSettings,
  CanvasNodePosition,
  CanvasZone,
  CanvasZoneTone,
  Card,
  CardDraft,
  CardLink,
  DeckPlayState,
  DeckScope,
  GraphState,
  MediaAsset,
  PlayMode,
  QuickCapturePayload,
  RollGroup,
  SyncStatus,
  SyncSummary,
  WebDavConfig,
  ZoneColorId,
} from '@/types';
import { scopeToDeckKey } from '@/types';
import {
  createInitialPlayState,
  jumpToCard,
  stepNextCard,
  stepPrevCard,
  switchPlayMode,
  syncPlayState,
} from '@/core/shuffleEngine';
import {
  extractAssetIdsFromMarkdown,
  getActiveCards,
  getActiveRollGroup,
  getCardIndex,
  getScopedCards,
  makeCanonicalLinkKey,
  migrateLegacyParentChildToLinks,
  removeWikiLinkFromMarkdown,
  resolveWikiLinkCard,
} from '@/core/treeRules';
import {
  getUsedZoneColorMap,
  getZoneColorDef,
  isUnsortedZone,
  MAX_CANVAS_ZONES,
  normalizeAndDedupeZones,
  normalizeZoneTone,
  pickFirstAvailableZoneColor,
  UNSORTED_ZONE_TITLE,
  UNSORTED_ZONE_TONE,
} from '@/core/zoneColors';

let canvasLayoutPromise: Promise<typeof import('@/core/canvasLayout')> | null = null;
function loadCanvasLayout(): Promise<typeof import('@/core/canvasLayout')> {
  canvasLayoutPromise ??= import('@/core/canvasLayout');
  return canvasLayoutPromise;
}
import type { ParsedMarkdownDraft } from '@/core/markdownImport';
import type { ImportResult } from '@/core/backupZip';
import { toggleTaskCheckboxInMarkdown } from '@/core/taskToggle';
import { isWebDavConfigured } from '@/core/webdavConfig';
import { normalizeThemePalette } from '@/core/themes';
import { getDefaultHomeScope, hasAndroidKeepScreenOn } from '@/core/androidBridge';
import {
  DEFAULT_GRAPH_STATE,
  DEFAULT_SETTINGS,
  loadStorageAdapter,
  type StorageAdapter,
} from '@/storage';

export interface ToastAction {
  label: string;
  onClick: () => unknown;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone?: 'info' | 'success' | 'error';
  action?: ToastAction;
}

interface EditorState {
  open: boolean;
  sessionId: number;
  mode: 'create' | 'edit';
  editingCardId: string | null;
  initialLinkCardId: string | null;
  initialCanvasPos: { x: number; y: number } | null;
}

interface MarkdownImportState {
  open: boolean;
  drafts: ParsedMarkdownDraft[];
}

interface LinkModalState {
  open: boolean;
  cardId: string | null;
}

export type CanvasFilter =
  | { type: 'none' }
  | { type: 'zone'; zoneId: string }
  | { type: 'group'; groupId: string }
  | { type: 'tag'; tagName: string };

export interface MarkdownImportCommitItem {
  title: string;
  contentMd: string;
  tags: string[];
  sourcePath?: string;
}

interface RollStore {
  initialized: boolean;
  driverName: 'web-indexeddb' | 'tauri-sqlite';
  cards: Card[];
  links: CardLink[];
  canvasPositions: CanvasNodePosition[];
  canvasZones: CanvasZone[];
  assets: MediaAsset[];
  assetUrls: Record<string, string>;
  playStates: Record<string, DeckPlayState>;
  settings: AppSettings;

  // Navigation & Active View
  scope: DeckScope;
  returnScope: DeckScope;
  /** Roaming back-stack when jumping along linked card pills in Single-Card Feed */
  linkTrail: string[];
  /** Currently viewed card while roaming along links (allows seamless cross-group roaming) */
  roamingCardId: string | null;
  /** One-shot focus card ID when clicking "在画布中定位" */
  canvasFocusCardId: string | null;
  /** One-shot focus zone ID when clicking "定位" in zone assignment toast */
  canvasFocusZoneId: string | null;
  /** Spotlight filter on the global infinite Thinking Canvas */
  canvasFilter: CanvasFilter;
  /** Mobile/touch default-locked browse mode on Thinking Canvas (prevents accidental card drags) */
  canvasLocked: boolean;
  /** True while Thinking Canvas Auto-Tour is actively running & unpaused (drives Android keep-awake) */
  canvasTourPlaying: boolean;
  swipeDirection: 1 | -1;

  // Modals & Overlays
  readerCardId: string | null;
  lightboxUrl: string | null;
  editor: EditorState;
  markdownImport: MarkdownImportState;
  linkModal: LinkModalState;
  queueModalOpen: boolean;
  mobileOutlineOpen: boolean;
  trashOpen: boolean;
  backupOpen: boolean;
  searchQuery: string;
  toast: ToastMessage | null;

  // WebDAV Sync State
  syncStatus: SyncStatus;
  syncError: string | null;
  lastSyncSummary: SyncSummary | null;

  // Actions
  init: (customAdapter?: StorageAdapter) => Promise<void>;
  notify: (text: string, tone?: 'info' | 'success' | 'error', action?: ToastAction) => void;
  clearToast: () => void;

  // WebDAV Sync Actions
  syncNow: (opts?: { silent?: boolean }) => Promise<SyncSummary | null>;
  testWebDav: (config: WebDavConfig) => Promise<string>;

  // Navigation & Deck Control
  setScope: (scope: DeckScope, focusCardId?: string) => void;
  exitToParentScope: () => void;
  openCardById: (cardId: string) => void;
  openWikiLink: (targetTitle: string) => void;
  roamToLinkedCard: (fromCardId: string, targetCardId: string) => void;
  popLinkTrail: () => void;
  clearLinkTrail: () => void;
  locateCardOnCanvas: (cardId: string) => void;
  clearCanvasFocus: () => void;
  locateZoneOnCanvas: (zoneId: string) => void;
  clearCanvasZoneFocus: () => void;
  setCanvasFilter: (filter: CanvasFilter) => void;
  toggleCanvasLocked: () => void;
  setCanvasTourPlaying: (playing: boolean) => void;

  // Feed Swipe & Playback
  nextCard: () => void;
  prevCard: () => void;
  setPlayMode: (mode: PlayMode) => void;
  togglePlayMode: () => void;
  reshuffleCurrentDeck: () => void;
  toggleAutoRoll: () => void;
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  setActiveRollGroup: (groupId: string | null) => Promise<void>;
  createRollGroup: (name: string, topicIds?: string[]) => Promise<RollGroup | null>;
  renameRollGroup: (groupId: string, name: string) => Promise<boolean>;
  updateRollGroupTopics: (groupId: string, topicIds: string[]) => Promise<void>;
  toggleTopicInRollGroup: (groupId: string, topicId: string) => Promise<void>;
  deleteRollGroup: (groupId: string) => Promise<void>;

  // Card CRUD
  saveCard: (
    draft: CardDraft,
    opts?: {
      silent?: boolean;
      stayInEditor?: boolean;
      openReaderAfterCreate?: boolean;
    }
  ) => Promise<Card>;
  quickCaptureCards: (
    items: QuickCapturePayload[],
    opts?: { silent?: boolean }
  ) => Promise<Card[]>;
  toggleTaskInCard: (cardId: string, taskIndex: number) => Promise<void>;
  softDeleteCard: (cardId: string) => Promise<void>;
  batchSoftDeleteCards: (cardIds: string[]) => Promise<number>;
  restoreCard: (cardId: string) => Promise<void>;
  permanentlyDeleteCard: (cardId: string) => Promise<void>;

  // Bidirectional Links & Thinking Canvas
  connectCards: (cardAId: string, cardBId: string) => Promise<boolean>;
  disconnectCards: (cardAId: string, cardBId: string) => Promise<boolean>;
  toggleCardLink: (cardAId: string, cardBId: string) => Promise<boolean>;
  setCanvasPositions: (updates: { cardId: string; x: number; y: number }[]) => Promise<void>;
  commitCanvasCardMove: (
    movedCards: { cardId: string; x: number; y: number }[],
    opts?: {
      initialZoneIdByCardId?: ReadonlyMap<string, string | null>;
      heightByCardId?: ReadonlyMap<string, number>;
    }
  ) => Promise<void>;
  assignCardsToZoneColor: (
    cardIds: string[],
    colorId: ZoneColorId | null,
    opts?: { heightByCardId?: ReadonlyMap<string, number> }
  ) => Promise<CanvasZone | null>;
  autoArrangeCanvas: () => Promise<void>;
  createCanvasZone: (draft: {
    title?: string;
    x: number;
    y: number;
    width?: number;
    height?: number;
    tone?: CanvasZoneTone;
  }) => Promise<CanvasZone | null>;
  updateCanvasZone: (
    zoneId: string,
    patch: Partial<Pick<CanvasZone, 'title' | 'x' | 'y' | 'width' | 'height' | 'tone'>>,
    cardPosUpdates?: { cardId: string; x: number; y: number }[]
  ) => Promise<void>;
  deleteCanvasZone: (zoneId: string) => Promise<void>;
  restoreCanvasZone: (zoneId: string) => Promise<void>;

  // Image Assets
  uploadImage: (file: Blob) => Promise<{ asset: MediaAsset; url: string }>;
  ensureAssetUrl: (assetId: string) => Promise<string | null>;
  pruneOrphanAssets: () => Promise<number>;

  // Backup & Markdown Import
  exportZip: () => Promise<Blob>;
  importZip: (file: Blob | ArrayBuffer) => Promise<ImportResult>;
  openMarkdownImportModal: (drafts: ParsedMarkdownDraft[]) => void;
  closeMarkdownImportModal: () => void;
  commitMarkdownImports: (
    items: MarkdownImportCommitItem[],
    extraTags?: string[]
  ) => Promise<{ importedCards: number; importedImages: number }>;

  // UI Overlays
  openReader: (cardId: string) => void;
  closeReader: () => void;
  openLightbox: (url: string) => void;
  closeLightbox: () => void;
  openCreateEditor: (opts?: {
    linkCardId?: string | null;
    canvasPos?: { x: number; y: number } | null;
  }) => void;
  openEditEditor: (cardId: string) => void;
  closeEditor: () => void;
  openLinkModal: (cardId: string) => void;
  closeLinkModal: () => void;
  setQueueModalOpen: (open: boolean) => void;
  setMobileOutlineOpen: (open: boolean) => void;
  setTrashOpen: (open: boolean) => void;
  setBackupOpen: (open: boolean) => void;
  setSearchQuery: (q: string) => void;
  handleBackAction: () => boolean;
}

let activeStorage: StorageAdapter | null = null;
let initInFlight: Promise<void> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
const pendingPlaySaves = new Map<
  string,
  { timer: ReturnType<typeof setTimeout>; state: DeckPlayState }
>();
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let syncRunning = false;
let syncQueuedAfterCurrent = false;

const MAX_CACHED_ASSET_URLS = 60;
const assetUrlLru = new Map<string, true>();
const inFlightAssetLoads = new Map<string, Promise<string | null>>();

function touchAssetUrlLru(assetId: string): void {
  assetUrlLru.delete(assetId);
  assetUrlLru.set(assetId, true);
}

function insertAssetUrlWithLru(
  current: Record<string, string>,
  assetId: string,
  url: string,
  storage: StorageAdapter
): Record<string, string> {
  touchAssetUrlLru(assetId);
  const next: Record<string, string> = { ...current, [assetId]: url };
  while (assetUrlLru.size > MAX_CACHED_ASSET_URLS) {
    const oldest = assetUrlLru.keys().next().value;
    if (!oldest || oldest === assetId) break;
    assetUrlLru.delete(oldest);
    delete next[oldest];
    storage.revokeAssetUrl?.(oldest);
  }
  return next;
}

function clearAllCachedAssetUrls(storage?: StorageAdapter | null): void {
  for (const id of assetUrlLru.keys()) {
    storage?.revokeAssetUrl?.(id);
  }
  assetUrlLru.clear();
  inFlightAssetLoads.clear();
}

function cancelPendingPlaySave(deckKey: string): void {
  const prev = pendingPlaySaves.get(deckKey);
  if (prev) {
    clearTimeout(prev.timer);
    pendingPlaySaves.delete(deckKey);
  }
}

function clearAllPendingPlaySaves(): void {
  for (const entry of pendingPlaySaves.values()) {
    clearTimeout(entry.timer);
  }
  pendingPlaySaves.clear();
}

function scheduleSavePlayState(state: DeckPlayState): void {
  cancelPendingPlaySave(state.deckKey);
  const timer = setTimeout(() => {
    pendingPlaySaves.delete(state.deckKey);
    if (activeStorage) {
      void activeStorage.savePlayState(state).catch(() => {});
    }
  }, 600);
  pendingPlaySaves.set(state.deckKey, { timer, state });
}

async function savePlayStateImmediate(state: DeckPlayState): Promise<void> {
  cancelPendingPlaySave(state.deckKey);
  await getStorage().savePlayState(state);
}

export function flushPendingPlaySaves(): void {
  if (!activeStorage || pendingPlaySaves.size === 0) return;
  const storage = activeStorage;
  for (const [deckKey, entry] of pendingPlaySaves.entries()) {
    clearTimeout(entry.timer);
    pendingPlaySaves.delete(deckKey);
    void storage.savePlayState(entry.state).catch(() => {});
  }
}

function scheduleDebouncedAutoSync(trigger: () => void): void {
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    autoSyncTimer = null;
    trigger();
  }, 3000);
}

function getStorage(): StorageAdapter {
  if (!activeStorage) {
    throw new Error('Storage adapter accessed before store init()');
  }
  return activeStorage;
}

export function resolveAssetUrlSync(assetId: string): string | undefined {
  return activeStorage?.getAssetUrlSync?.(assetId) ?? undefined;
}

async function persistCardsBatch(storage: StorageAdapter, cards: Card[]): Promise<void> {
  if (cards.length === 0) return;
  if (storage.upsertCardsBatch) {
    await storage.upsertCardsBatch(cards);
  } else {
    await Promise.all(cards.map((c) => storage.upsertCard(c)));
  }
}

async function persistGraphState(storage: StorageAdapter, graph: GraphState): Promise<void> {
  if (storage.saveGraphState) {
    await storage.saveGraphState(graph);
  }
}

function collectAllReferencedAssetIds(cards: readonly Card[]): Set<string> {
  const referenced = new Set<string>();
  for (const card of cards) {
    if (card.coverAssetId) referenced.add(card.coverAssetId);
    for (const id of extractAssetIdsFromMarkdown(card.contentMd)) {
      referenced.add(id);
    }
  }
  return referenced;
}

function getOrSyncDeckState(
  playStates: Record<string, DeckPlayState>,
  cards: Card[],
  scope: DeckScope,
  focusCardId?: string,
  activeGroup?: RollGroup | null
): DeckPlayState {
  const resolvedGroup = scope.type === 'root' ? (activeGroup ?? null) : null;
  const deckKey = scopeToDeckKey(scope, resolvedGroup?.id ?? null);
  const scopedIds = getScopedCards(cards, scope, resolvedGroup).map((c) => c.id);
  const existing = playStates[deckKey];

  if (!existing) {
    return createInitialPlayState(deckKey, scopedIds, 'shuffle', focusCardId);
  }
  const synced = syncPlayState(existing, scopedIds);
  if (focusCardId && scopedIds.includes(focusCardId)) {
    return jumpToCard(synced, scopedIds, focusCardId);
  }
  return synced;
}

function mergeCanvasPositionUpdates(
  current: readonly CanvasNodePosition[],
  updates: readonly { cardId: string; x: number; y: number }[],
  now: number
): CanvasNodePosition[] {
  if (updates.length === 0) return current as CanvasNodePosition[];
  const map = new Map<string, CanvasNodePosition>(current.map((p) => [p.cardId, p]));
  for (const u of updates) {
    map.set(u.cardId, {
      cardId: u.cardId,
      x: Math.round(u.x),
      y: Math.round(u.y),
      updatedAt: now,
    });
  }
  return Array.from(map.values());
}

function sanitizeCanvasFilter(
  filter: CanvasFilter,
  zones: readonly CanvasZone[]
): CanvasFilter {
  if (filter.type !== 'zone') return filter;
  const targetId = filter.zoneId;
  return zones.some((z) => z.id === targetId && z.deletedAt === null)
    ? filter
    : { type: 'none' };
}

export const useRollStore = create<RollStore>((set, get) => ({
  initialized: false,
  driverName: 'web-indexeddb',
  cards: [],
  links: [],
  canvasPositions: [],
  canvasZones: [],
  assets: [],
  assetUrls: {},
  playStates: {},
  settings: DEFAULT_SETTINGS,

  scope: getDefaultHomeScope(),
  returnScope: getDefaultHomeScope(),
  linkTrail: [],
  roamingCardId: null,
  canvasFocusCardId: null,
  canvasFocusZoneId: null,
  canvasFilter: { type: 'none' },
  canvasLocked:
    typeof window !== 'undefined' &&
    (typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 640
      : false),
  canvasTourPlaying: false,
  swipeDirection: 1,

  readerCardId: null,
  lightboxUrl: null,
  editor: {
    open: false,
    sessionId: 0,
    mode: 'create',
    editingCardId: null,
    initialLinkCardId: null,
    initialCanvasPos: null,
  },
  markdownImport: {
    open: false,
    drafts: [],
  },
  linkModal: {
    open: false,
    cardId: null,
  },
  queueModalOpen: false,
  mobileOutlineOpen: false,
  trashOpen: false,
  backupOpen: false,
  searchQuery: '',
  toast: null,
  syncStatus: 'idle',
  syncError: null,
  lastSyncSummary: null,

  notify(text, tone = 'info', action) {
    if (toastTimer) clearTimeout(toastTimer);
    const id = ulid();
    set({ toast: { id, text, tone, action } });
    toastTimer = setTimeout(() => {
      if (get().toast?.id === id) {
        set({ toast: null });
      }
    }, action ? 4400 : 2600);
  },

  clearToast() {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    set({ toast: null });
  },

  async init(customAdapter) {
    if (get().initialized && !customAdapter) return;
    if (initInFlight && !customAdapter) return initInFlight;

    const run = async () => {
      clearAllPendingPlaySaves();
      const storage = customAdapter ?? (await loadStorageAdapter());
      activeStorage = storage;
      await storage.init();

      let [cards, assets, playStates, rawSettings, graphState] = await Promise.all([
        storage.listCards(),
        storage.listAssets(),
        storage.getAllPlayStates(),
        storage.getSettings(),
        storage.getGraphState ? storage.getGraphState() : Promise.resolve(DEFAULT_GRAPH_STATE),
      ]);

      if (cards.length === 0) {
        const { seedStarterDataIfEmpty } = await import('@/storage/seedData');
        const seeded = await seedStarterDataIfEmpty(storage, true);
        if (seeded) {
          [cards, assets, graphState] = await Promise.all([
            storage.listCards(),
            storage.listAssets(),
            storage.getGraphState ? storage.getGraphState() : Promise.resolve(DEFAULT_GRAPH_STATE),
          ]);
        }
      }

      // Automatic one-time lossless migration: convert any legacy v0.4.x parentId hierarchy -> flat cards + CardLinks
      const migration = migrateLegacyParentChildToLinks(cards, graphState.links);
      const zoneNorm = normalizeAndDedupeZones(graphState.canvasZones);
      if (migration.migratedCount > 0 || zoneNorm.changed) {
        const legacyIds = new Set(cards.filter((c) => c.parentId !== null).map((c) => c.id));
        cards = migration.cards;
        graphState = {
          ...graphState,
          links: migration.links,
          canvasZones: zoneNorm.zones,
        };
        const changedCards = cards.filter((c) => legacyIds.has(c.id));
        await Promise.all([
          changedCards.length > 0 ? persistCardsBatch(storage, changedCards) : Promise.resolve(),
          persistGraphState(storage, graphState),
        ]).catch(() => {});
      }

      let rollGroups: RollGroup[] = Array.isArray(rawSettings.rollGroups)
        ? rawSettings.rollGroups
        : [];
      let activeRollGroupId: string | null =
        typeof rawSettings.activeRollGroupId === 'string' ? rawSettings.activeRollGroupId : null;
      let migratedLegacyQueue = false;

      const legacyExcluded = Array.isArray(rawSettings.excludedTopicIds)
        ? rawSettings.excludedTopicIds
        : [];
      if (rollGroups.length === 0 && legacyExcluded.length > 0) {
        const excludedSet = new Set(legacyExcluded);
        const includedIds = getActiveCards(cards)
          .filter((c) => !excludedSet.has(c.id))
          .map((c) => c.id);
        const now = Date.now();
        const migrated: RollGroup = {
          id: ulid(),
          name: '自定义队列',
          topicIds: includedIds,
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };
        rollGroups = [migrated];
        activeRollGroupId = migrated.id;
        migratedLegacyQueue = true;
      }

      if (activeRollGroupId && !getActiveRollGroup(rollGroups, activeRollGroupId)) {
        activeRollGroupId = null;
      }

      const settings: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...rawSettings,
        keepScreenOnDuringAutoRoll:
          typeof rawSettings.keepScreenOnDuringAutoRoll === 'boolean'
            ? rawSettings.keepScreenOnDuringAutoRoll
            : DEFAULT_SETTINGS.keepScreenOnDuringAutoRoll,
        themePalette: normalizeThemePalette(rawSettings.themePalette),
        rollGroups,
        activeRollGroupId,
        excludedTopicIds: [],
      };

      if (migratedLegacyQueue) {
        void storage.saveSettings(settings).catch(() => {});
      }

      clearAllCachedAssetUrls(activeStorage);
      const assetUrls: Record<string, string> = {};

      const initialScope: DeckScope = getDefaultHomeScope();
      const activeGroup = getActiveRollGroup(settings.rollGroups, settings.activeRollGroupId);
      const prevDeckState =
        playStates[scopeToDeckKey(initialScope, initialScope.type === 'root' ? activeGroup?.id : null)];
      const initialState = getOrSyncDeckState(
        playStates,
        cards,
        initialScope,
        undefined,
        activeGroup
      );
      const nextPlayStates = { ...playStates, [initialState.deckKey]: initialState };

      set({
        initialized: true,
        driverName: storage.driverName,
        cards,
        links: graphState.links,
        canvasPositions: graphState.canvasPositions,
        canvasZones: graphState.canvasZones,
        assets,
        assetUrls,
        playStates: nextPlayStates,
        settings,
        scope: initialScope,
        returnScope: initialScope,
        linkTrail: [],
        roamingCardId: null,
        canvasFocusCardId: null,
  canvasFocusZoneId: null,
        canvasFilter: { type: 'none' },
      });

      if (
        !prevDeckState ||
        prevDeckState.cursor !== initialState.cursor ||
        prevDeckState.queue.length !== initialState.queue.length
      ) {
        scheduleSavePlayState(initialState);
      }

      if (isWebDavConfigured(settings.webdav)) {
        void get().syncNow({ silent: true });
      }
    };

    const promise = run().finally(() => {
      if (initInFlight === promise) {
        initInFlight = null;
      }
    });
    if (!customAdapter) {
      initInFlight = promise;
    }
    return promise;
  },

  async testWebDav(config) {
    const { getDefaultWebDavTransport } = await import('@/core/webdavClient');
    return getDefaultWebDavTransport().testConnection(config);
  },

  async syncNow(opts) {
    const silent = opts?.silent ?? false;
    const { settings } = get();
    if (!isWebDavConfigured(settings.webdav)) {
      if (!silent) {
        get().notify('请先在设置中启用并填好 WebDAV 参数', 'error');
      }
      return null;
    }

    if (syncRunning) {
      syncQueuedAfterCurrent = true;
      return null;
    }

    syncRunning = true;
    set({ syncStatus: 'syncing', syncError: null });

    try {
      const storage = getStorage();
      const preSyncState = get();
      const { runWebDavSync } = await import('@/core/syncEngine');
      const summary = await runWebDavSync(storage, preSyncState.settings.webdav, undefined, {
        localCards: preSyncState.cards,
        localAssets: preSyncState.assets,
        localRollGroups: preSyncState.settings.rollGroups,
        localGraphState: {
          links: preSyncState.links,
          canvasPositions: preSyncState.canvasPositions,
          canvasZones: preSyncState.canvasZones,
        },
      });

      const hasLocalCardChanges =
        summary.localChanged ?? (summary.pulledCards > 0 || summary.downloadedAssets > 0);
      const hasGroupChanges = Boolean(summary.rollGroupsChanged && summary.mergedRollGroups);
      const hasGraphChanges = Boolean(summary.graphChanged && summary.mergedGraphState);
      const hasAnyTransfer =
        hasLocalCardChanges ||
        hasGroupChanges ||
        hasGraphChanges ||
        summary.pushedCards > 0 ||
        summary.uploadedAssets > 0;

      if (!hasLocalCardChanges && !hasGroupChanges && !hasGraphChanges) {
        const nextSettings: AppSettings = {
          ...get().settings,
          lastSyncedAt: summary.syncedAt,
        };
        if (hasAnyTransfer || !silent) {
          void storage.saveSettings(nextSettings).catch(() => {});
        }
        set({
          settings: nextSettings,
          syncStatus: 'success',
          syncError: null,
          lastSyncSummary: summary,
        });
      } else if (!hasLocalCardChanges) {
        const currentSettings = get().settings;
        const mergedGroups = hasGroupChanges
          ? summary.mergedRollGroups!
          : currentSettings.rollGroups;
        const nextActiveGroupId = getActiveRollGroup(mergedGroups, currentSettings.activeRollGroupId)
          ? currentSettings.activeRollGroupId
          : null;
        const nextSettings: AppSettings = {
          ...currentSettings,
          rollGroups: mergedGroups,
          activeRollGroupId: nextActiveGroupId,
          lastSyncedAt: summary.syncedAt,
        };
        const activeGroup = getActiveRollGroup(mergedGroups, nextActiveGroupId);
        const rootDeckState = getOrSyncDeckState(
          get().playStates,
          get().cards,
          { type: 'root' },
          undefined,
          activeGroup
        );
        const nextPlayStates = hasGroupChanges
          ? { ...get().playStates, [rootDeckState.deckKey]: rootDeckState }
          : get().playStates;

        await Promise.all([
          hasGroupChanges ? savePlayStateImmediate(rootDeckState) : Promise.resolve(),
          storage.saveSettings(nextSettings),
        ]);
        const nextGraph = hasGraphChanges ? summary.mergedGraphState! : null;
        set((state) => ({
          settings: nextSettings,
          playStates: nextPlayStates,
          links: nextGraph ? nextGraph.links : state.links,
          canvasPositions: nextGraph ? nextGraph.canvasPositions : state.canvasPositions,
          canvasZones: nextGraph ? nextGraph.canvasZones : state.canvasZones,
          syncStatus: 'success',
          syncError: null,
          lastSyncSummary: summary,
        }));
      } else {
        const [cards, assets] = await Promise.all([storage.listCards(), storage.listAssets()]);
        const validAssetIds = new Set(assets.map((a) => a.id));
        const assetUrls: Record<string, string> = {};
        for (const [id, url] of Object.entries(get().assetUrls)) {
          if (validAssetIds.has(id)) {
            assetUrls[id] = url;
          } else {
            assetUrlLru.delete(id);
            storage.revokeAssetUrl?.(id);
          }
        }

        const currentSettings = get().settings;
        const mergedGroups = summary.mergedRollGroups ?? currentSettings.rollGroups;
        const nextActiveGroupId = getActiveRollGroup(mergedGroups, currentSettings.activeRollGroupId)
          ? currentSettings.activeRollGroupId
          : null;
        const activeGroup = getActiveRollGroup(mergedGroups, nextActiveGroupId);
        const nextScope = get().scope;
        const deckState = getOrSyncDeckState(
          get().playStates,
          cards,
          nextScope,
          undefined,
          activeGroup
        );
        const nextPlayStates = { ...get().playStates, [deckState.deckKey]: deckState };
        const nextSettings: AppSettings = {
          ...currentSettings,
          rollGroups: mergedGroups,
          activeRollGroupId: nextActiveGroupId,
          lastSyncedAt: summary.syncedAt,
        };
        await Promise.all([
          savePlayStateImmediate(deckState),
          storage.saveSettings(nextSettings),
        ]);

        const nextGraph = summary.mergedGraphState;
        set((state) => ({
          cards,
          assets,
          assetUrls,
          links: nextGraph ? nextGraph.links : state.links,
          canvasPositions: nextGraph ? nextGraph.canvasPositions : state.canvasPositions,
          canvasZones: nextGraph ? nextGraph.canvasZones : state.canvasZones,
          playStates: nextPlayStates,
          settings: nextSettings,
          syncStatus: 'success',
          syncError: null,
          lastSyncSummary: summary,
        }));
      }

      if (!silent) {
        const changes =
          summary.pulledCards +
          summary.pushedCards +
          summary.downloadedAssets +
          summary.uploadedAssets;
        get().notify(
          changes > 0
            ? `同步完成：拉取 ${summary.pulledCards} 卡 / 推送 ${summary.pushedCards} 卡`
            : hasGraphChanges || hasGroupChanges
              ? '同步完成，画布与分组已更新'
              : '同步完成，当前已是最新',
          'success'
        );
      }

      return summary;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ syncStatus: 'error', syncError: msg });
      if (!silent) {
        get().notify(msg, 'error');
      }
      return null;
    } finally {
      syncRunning = false;
      if (syncQueuedAfterCurrent) {
        syncQueuedAfterCurrent = false;
        void get().syncNow({ silent: true });
      }
    }
  },

  setScope(scope, focusCardId) {
    const { cards, playStates, settings } = get();
    const activeGroup = getActiveRollGroup(settings.rollGroups, settings.activeRollGroupId);
    const deckState = getOrSyncDeckState(
      playStates,
      cards,
      scope,
      focusCardId,
      activeGroup
    );
    const nextPlayStates =
      scope.type === 'canvas' ? playStates : { ...playStates, [deckState.deckKey]: deckState };
    if (scope.type !== 'canvas') {
      scheduleSavePlayState(deckState);
    }

    set((state) => ({
      scope,
      returnScope: scope.type === 'tag' ? state.returnScope : scope,
      playStates: nextPlayStates,
      linkTrail: [],
      roamingCardId: null,
      mobileOutlineOpen: false,
    }));
  },

  exitToParentScope() {
    const { scope, returnScope, linkTrail } = get();
    if (linkTrail.length > 0) {
      get().popLinkTrail();
      return;
    }
    const homeScope = getDefaultHomeScope();
    if (scope.type === 'tag') {
      const target = returnScope.type === 'tag' ? homeScope : returnScope;
      get().setScope(target);
      return;
    }
    if (scope.type !== homeScope.type) {
      get().setScope(homeScope);
    }
  },

  openCardById(cardId) {
    const { cards, settings, scope, readerCardId, editor } = get();
    const card = getCardIndex(cards).activeById.get(cardId);
    if (!card) return;

    const docPaneOpen = Boolean(readerCardId || editor.open);

    if (scope.type === 'canvas') {
      if (docPaneOpen) {
        set((state) => ({
          canvasFocusCardId: card.id,
          mobileOutlineOpen: false,
          readerCardId: card.id,
          editor: state.editor.open
            ? {
                open: false,
                sessionId: state.editor.sessionId,
                mode: 'create',
                editingCardId: null,
                initialLinkCardId: null,
                initialCanvasPos: null,
              }
            : state.editor,
        }));
      } else {
        set({ canvasFocusCardId: card.id, mobileOutlineOpen: false, readerCardId: null });
      }
      return;
    }

    if (docPaneOpen) {
      set((state) => ({
        readerCardId: card.id,
        mobileOutlineOpen: false,
        editor: state.editor.open
          ? {
              open: false,
              sessionId: state.editor.sessionId,
              mode: 'create',
              editingCardId: null,
              initialLinkCardId: null,
              initialCanvasPos: null,
            }
          : state.editor,
      }));
      return;
    }

    const activeGroup = getActiveRollGroup(settings.rollGroups, settings.activeRollGroupId);
    if (activeGroup && !activeGroup.topicIds.includes(card.id)) {
      set({ readerCardId: card.id, mobileOutlineOpen: false });
      return;
    }
    get().setScope({ type: 'root' }, card.id);
    set({ readerCardId: null, mobileOutlineOpen: false });
  },

  openWikiLink(targetTitle) {
    const target = resolveWikiLinkCard(get().cards, targetTitle);
    if (!target) {
      get().notify(`未找到卡片「${targetTitle}」`, 'error');
      return;
    }
    const { scope, readerCardId, editor } = get();
    if (readerCardId || editor.open) {
      get().openReader(target.id);
      get().notify(`已跳转至「${target.title}」`, 'info');
      return;
    }
    if (scope.type === 'root') {
      const activeGroup = getActiveRollGroup(
        get().settings.rollGroups,
        get().settings.activeRollGroupId
      );
      const deckKey = scopeToDeckKey(scope, activeGroup?.id ?? null);
      const ps = get().playStates[deckKey];
      const currentId = get().roamingCardId ?? ps?.queue[ps.cursor];
      if (currentId && currentId !== target.id) {
        get().roamToLinkedCard(currentId, target.id);
        return;
      }
    }
    get().openCardById(target.id);
    get().notify(`已跳转至「${target.title}」`, 'info');
  },

  roamToLinkedCard(fromCardId, targetCardId) {
    if (fromCardId === targetCardId) return;
    const { cards, linkTrail } = get();
    const target = getCardIndex(cards).activeById.get(targetCardId);
    if (!target) return;

    const nextTrail =
      linkTrail[linkTrail.length - 1] === fromCardId ? linkTrail : [...linkTrail, fromCardId];
    set({
      scope: { type: 'root' },
      linkTrail: nextTrail,
      roamingCardId: target.id,
      readerCardId: null,
      mobileOutlineOpen: false,
    });
  },

  popLinkTrail() {
    const { linkTrail } = get();
    if (linkTrail.length === 0) {
      set({ roamingCardId: null });
      return;
    }
    const prevCardId = linkTrail[linkTrail.length - 1];
    const nextTrail = linkTrail.slice(0, -1);
    set({
      linkTrail: nextTrail,
      roamingCardId: nextTrail.length > 0 ? prevCardId : null,
    });
  },

  clearLinkTrail() {
    set({ linkTrail: [], roamingCardId: null });
  },

  locateCardOnCanvas(cardId) {
    const card = getCardIndex(get().cards).activeById.get(cardId);
    if (!card) return;
    set({
      scope: { type: 'canvas' },
      canvasFocusCardId: cardId,
      linkTrail: [],
      roamingCardId: null,
      readerCardId: null,
      mobileOutlineOpen: false,
    });
  },

  clearCanvasFocus() {
    set({ canvasFocusCardId: null });
  },

  locateZoneOnCanvas(zoneId) {
    const zone = get().canvasZones.find((z) => z.id === zoneId && z.deletedAt === null);
    if (!zone) return;
    set({
      scope: { type: 'canvas' },
      canvasFocusZoneId: zoneId,
      linkTrail: [],
      roamingCardId: null,
      readerCardId: null,
      mobileOutlineOpen: false,
    });
  },

  clearCanvasZoneFocus() {
    set({ canvasFocusZoneId: null });
  },

  setCanvasFilter(filter) {
    set({ canvasFilter: filter });
  },

  toggleCanvasLocked() {
    const next = !get().canvasLocked;
    set({ canvasLocked: next });
    get().notify(
      next ? '画布已锁定（浏览防误触模式）' : '画布已解锁（可拖动卡片与拉线建链）',
      'info'
    );
  },

  setCanvasTourPlaying(playing) {
    if (get().canvasTourPlaying !== playing) {
      set({ canvasTourPlaying: playing });
    }
  },

  nextCard() {
    const { scope, cards, playStates, settings } = get();
    const activeGroup = getActiveRollGroup(settings.rollGroups, settings.activeRollGroupId);
    const deckKey = scopeToDeckKey(scope, activeGroup?.id ?? null);
    const scopedIds = getScopedCards(cards, scope, activeGroup).map((c) => c.id);
    if (scopedIds.length === 0) return;

    const current = playStates[deckKey] ?? createInitialPlayState(deckKey, scopedIds, 'shuffle');
    const next = stepNextCard(current, scopedIds);
    const nextPlayStates = { ...playStates, [deckKey]: next };
    scheduleSavePlayState(next);
    set({
      playStates: nextPlayStates,
      swipeDirection: 1,
      linkTrail: [],
      roamingCardId: null,
    });
  },

  prevCard() {
    const { scope, cards, playStates, settings } = get();
    const activeGroup = getActiveRollGroup(settings.rollGroups, settings.activeRollGroupId);
    const deckKey = scopeToDeckKey(scope, activeGroup?.id ?? null);
    const scopedIds = getScopedCards(cards, scope, activeGroup).map((c) => c.id);
    if (scopedIds.length === 0) return;

    const current = playStates[deckKey] ?? createInitialPlayState(deckKey, scopedIds, 'shuffle');
    const prev = stepPrevCard(current, scopedIds);
    const nextPlayStates = { ...playStates, [deckKey]: prev };
    scheduleSavePlayState(prev);
    set({
      playStates: nextPlayStates,
      swipeDirection: -1,
      linkTrail: [],
      roamingCardId: null,
    });
  },

  setPlayMode(mode) {
    const { scope, cards, playStates, settings } = get();
    const activeGroup = getActiveRollGroup(settings.rollGroups, settings.activeRollGroupId);
    const deckKey = scopeToDeckKey(scope, activeGroup?.id ?? null);
    const scopedIds = getScopedCards(cards, scope, activeGroup).map((c) => c.id);
    const current = playStates[deckKey] ?? createInitialPlayState(deckKey, scopedIds, mode);
    const switched = switchPlayMode(current, scopedIds, mode);
    const nextPlayStates = { ...playStates, [deckKey]: switched };
    scheduleSavePlayState(switched);
    set({ playStates: nextPlayStates, linkTrail: [], roamingCardId: null });
    get().notify(mode === 'shuffle' ? '已切换为乱序循环' : '已切换为顺序循环', 'info');
  },

  togglePlayMode() {
    const { scope, playStates, settings } = get();
    const activeGroup = getActiveRollGroup(settings.rollGroups, settings.activeRollGroupId);
    const currentMode =
      playStates[scopeToDeckKey(scope, activeGroup?.id ?? null)]?.playMode ?? 'shuffle';
    get().setPlayMode(currentMode === 'shuffle' ? 'sequential' : 'shuffle');
  },

  reshuffleCurrentDeck() {
    const { scope, cards, playStates, settings } = get();
    const activeGroup = getActiveRollGroup(settings.rollGroups, settings.activeRollGroupId);
    const deckKey = scopeToDeckKey(scope, activeGroup?.id ?? null);
    const scopedIds = getScopedCards(cards, scope, activeGroup).map((c) => c.id);
    if (scopedIds.length === 0) return;

    const prevQueue = playStates[deckKey]?.queue ?? [];
    let nextState = createInitialPlayState(deckKey, scopedIds, 'shuffle');
    if (scopedIds.length > 1) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const same =
          prevQueue.length === nextState.queue.length &&
          prevQueue.every((id, i) => id === nextState.queue[i]);
        if (!same) break;
        nextState = createInitialPlayState(deckKey, scopedIds, 'shuffle');
      }
    }

    const nextPlayStates = { ...playStates, [deckKey]: nextState };
    scheduleSavePlayState(nextState);
    set({ playStates: nextPlayStates, linkTrail: [], roamingCardId: null });
    get().notify(`已重新打乱 ${scopedIds.length} 张卡片顺序`, 'info');
  },

  toggleAutoRoll() {
    const { settings } = get();
    const nextEnabled = !settings.autoRollEnabled;
    void get().updateSettings({ autoRollEnabled: nextEnabled });
    const androidKeepOn = hasAndroidKeepScreenOn() && settings.keepScreenOnDuringAutoRoll;
    get().notify(
      nextEnabled
        ? `已开启自动轮播（每 ${settings.autoRollSeconds} 秒${androidKeepOn ? ' · 保持常亮' : ''}）`
        : '已关闭自动轮播',
      'info'
    );
  },

  async updateSettings(partial) {
    const next = { ...get().settings, ...partial };
    set({ settings: next });
    await getStorage().saveSettings(next);
  },

  async setActiveRollGroup(groupId) {
    const { cards, playStates, settings } = get();
    const targetGroup = groupId ? getActiveRollGroup(settings.rollGroups, groupId) : null;
    const resolvedId = targetGroup ? targetGroup.id : null;
    const nextSettings: AppSettings = { ...settings, activeRollGroupId: resolvedId };

    const rootState = getOrSyncDeckState(playStates, cards, { type: 'root' }, undefined, targetGroup);
    const nextPlayStates = { ...playStates, [rootState.deckKey]: rootState };

    set({
      settings: nextSettings,
      playStates: nextPlayStates,
      linkTrail: [],
      roamingCardId: null,
    });
    scheduleSavePlayState(rootState);
    try {
      await getStorage().saveSettings(nextSettings);
      get().notify(
        targetGroup ? `已切换至「${targetGroup.name}」` : '已切换至「全部卡片」',
        'info'
      );
    } catch {
      set({ settings, playStates });
      get().notify('切换分组失败，已恢复原状态', 'error');
    }
  },

  async createRollGroup(name, topicIds = []) {
    const trimmed = name.trim();
    if (!trimmed) {
      get().notify('请先输入分组名称', 'error');
      return null;
    }

    const { cards, settings } = get();
    const validIds = getCardIndex(cards).activeById;
    const cleanedIds = Array.from(new Set(topicIds.filter((id) => validIds.has(id))));

    const activeGroups = settings.rollGroups.filter((g) => g.deletedAt === null);
    const nextSortOrder =
      activeGroups.length > 0 ? Math.max(...activeGroups.map((g) => g.sortOrder)) + 1 : 0;
    const now = Date.now();
    const newGroup: RollGroup = {
      id: ulid(),
      name: trimmed.slice(0, 32),
      topicIds: cleanedIds,
      sortOrder: nextSortOrder,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const nextSettings: AppSettings = {
      ...settings,
      rollGroups: [...settings.rollGroups, newGroup],
    };

    set({ settings: nextSettings });
    try {
      await getStorage().saveSettings(nextSettings);
      get().notify(`已创建分组「${newGroup.name}」`, 'success');
      if (isWebDavConfigured(nextSettings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
      return newGroup;
    } catch {
      set({ settings });
      get().notify('创建分组失败，请重试', 'error');
      return null;
    }
  },

  async renameRollGroup(groupId, name) {
    const trimmed = name.trim();
    if (!trimmed) {
      get().notify('分组名称不能为空', 'error');
      return false;
    }

    const { settings } = get();
    const target = getActiveRollGroup(settings.rollGroups, groupId);
    if (!target) return false;
    const finalName = trimmed.slice(0, 32);
    if (target.name === finalName) return true;

    const now = Date.now();
    const nextSettings: AppSettings = {
      ...settings,
      rollGroups: settings.rollGroups.map((g) =>
        g.id === groupId ? { ...g, name: finalName, updatedAt: now } : g
      ),
    };

    set({ settings: nextSettings });
    try {
      await getStorage().saveSettings(nextSettings);
      get().notify(`已重命名为「${finalName}」`, 'success');
      if (isWebDavConfigured(nextSettings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
      return true;
    } catch {
      set({ settings });
      get().notify('重命名失败，已恢复原名称', 'error');
      return false;
    }
  },

  async updateRollGroupTopics(groupId, topicIds) {
    const { cards, playStates, settings } = get();
    const target = getActiveRollGroup(settings.rollGroups, groupId);
    if (!target) return;

    const validIds = getCardIndex(cards).activeById;
    const cleaned = Array.from(new Set(topicIds.filter((id) => validIds.has(id))));
    const now = Date.now();
    const updatedGroup: RollGroup = { ...target, topicIds: cleaned, updatedAt: now };

    const nextSettings: AppSettings = {
      ...settings,
      rollGroups: settings.rollGroups.map((g) => (g.id === groupId ? updatedGroup : g)),
    };

    let nextPlayStates = playStates;
    if (settings.activeRollGroupId === groupId) {
      const groupDeckState = getOrSyncDeckState(
        playStates,
        cards,
        { type: 'root' },
        undefined,
        updatedGroup
      );
      nextPlayStates = { ...playStates, [groupDeckState.deckKey]: groupDeckState };
      scheduleSavePlayState(groupDeckState);
    }

    set({ settings: nextSettings, playStates: nextPlayStates });
    try {
      await getStorage().saveSettings(nextSettings);
      if (isWebDavConfigured(nextSettings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ settings, playStates });
      get().notify('更新分组卡片失败，已恢复原状态', 'error');
    }
  },

  async toggleTopicInRollGroup(groupId, topicId) {
    const { settings } = get();
    const target = getActiveRollGroup(settings.rollGroups, groupId);
    if (!target) return;
    const exists = target.topicIds.includes(topicId);
    const nextTopicIds = exists
      ? target.topicIds.filter((id) => id !== topicId)
      : [...target.topicIds, topicId];
    await get().updateRollGroupTopics(groupId, nextTopicIds);
  },

  async deleteRollGroup(groupId) {
    const { cards, playStates, settings, canvasFilter } = get();
    const target = getActiveRollGroup(settings.rollGroups, groupId);
    if (!target) return;

    const now = Date.now();
    const wasActive = settings.activeRollGroupId === groupId;
    const nextSettings: AppSettings = {
      ...settings,
      activeRollGroupId: wasActive ? null : settings.activeRollGroupId,
      rollGroups: settings.rollGroups.map((g) =>
        g.id === groupId ? { ...g, deletedAt: now, updatedAt: now } : g
      ),
    };

    let nextPlayStates = playStates;
    if (wasActive) {
      const rootState = getOrSyncDeckState(playStates, cards, { type: 'root' }, undefined, null);
      nextPlayStates = { ...playStates, [rootState.deckKey]: rootState };
      scheduleSavePlayState(rootState);
    }

    const nextCanvasFilter: CanvasFilter =
      canvasFilter.type === 'group' && canvasFilter.groupId === groupId
        ? { type: 'none' }
        : canvasFilter;

    set({
      settings: nextSettings,
      playStates: nextPlayStates,
      canvasFilter: nextCanvasFilter,
    });
    try {
      await getStorage().saveSettings(nextSettings);
      get().notify(
        wasActive
          ? `已删除分组「${target.name}」，并切回全部卡片`
          : `已删除分组「${target.name}」`,
        'info'
      );
      if (isWebDavConfigured(nextSettings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ settings, playStates, canvasFilter });
      get().notify('删除分组失败，已恢复原状态', 'error');
    }
  },

  async saveCard(draft, opts) {
    const { cards, links, canvasPositions, canvasZones, scope, playStates } = get();
    const now = Date.now();
    const existing = draft.id ? cards.find((c) => c.id === draft.id) : undefined;

    const cleanedTags = Array.from(
      new Set(draft.tags.map((t) => t.trim().replace(/^#/, '')).filter(Boolean))
    );

    const mdAssets = extractAssetIdsFromMarkdown(draft.contentMd);
    const coverAssetId =
      draft.coverAssetId !== undefined ? draft.coverAssetId : (mdAssets[0] ?? null);

    const activeCards = getActiveCards(cards);
    const nextSortOrder = existing
      ? existing.sortOrder
      : activeCards.reduce((max, c) => Math.max(max, c.sortOrder), -1) + 1;

    const savedCard: Card = {
      id: existing?.id ?? ulid(),
      parentId: null,
      title: draft.title.trim() || '未命名灵感',
      contentMd: draft.contentMd,
      coverAssetId,
      tags: cleanedTags,
      sortOrder: nextSortOrder,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
    };

    const nextCards = existing
      ? cards.map((c) => (c.id === savedCard.id ? savedCard : c))
      : [...cards, savedCard];

    // Optional initial bidirectional links (e.g. "新建关联卡片")
    let nextLinks = links;
    let graphDirty = false;
    if (!existing && draft.linkToCardIds && draft.linkToCardIds.length > 0) {
      const linkMap = new Map(links.map((l) => [l.id, l]));
      for (const peerId of draft.linkToCardIds) {
        if (!peerId || peerId === savedCard.id) continue;
        if (!getCardIndex(nextCards).activeById.has(peerId)) continue;
        const key = makeCanonicalLinkKey(savedCard.id, peerId);
        linkMap.set(key.id, {
          ...key,
          createdAt: linkMap.get(key.id)?.createdAt ?? now,
          updatedAt: now,
          deletedAt: null,
        });
        graphDirty = true;
      }
      if (graphDirty) {
        nextLinks = Array.from(linkMap.values());
      }
    }

    // Optional explicit initial canvas coordinate (e.g. double-clicking blank canvas space)
    let nextCanvasPositions = canvasPositions;
    let nextCanvasZones = canvasZones;
    if (!existing && draft.initialCanvasPos) {
      const { planCanvasCardMoveWithAutoFit } = await loadCanvasLayout();
      const moved = planCanvasCardMoveWithAutoFit({
        activeCards: getActiveCards(nextCards),
        canvasPositions,
        canvasZones,
        movedCards: [
          {
            cardId: savedCard.id,
            x: draft.initialCanvasPos.x,
            y: draft.initialCanvasPos.y,
          },
        ],
        initialZoneIdByCardId: new Map([[savedCard.id, null]]),
        now,
      });
      nextCanvasPositions = moved.nextPositions;
      nextCanvasZones = moved.nextZones;
      graphDirty = true;
    }

    const currentSettings = get().settings;
    let nextSettings = currentSettings;
    let joinedGroupName: string | null = null;
    if (!existing && draft.joinRollGroupId) {
      const targetGroup = getActiveRollGroup(currentSettings.rollGroups, draft.joinRollGroupId);
      if (targetGroup && !targetGroup.topicIds.includes(savedCard.id)) {
        joinedGroupName = targetGroup.name;
        nextSettings = {
          ...currentSettings,
          rollGroups: currentSettings.rollGroups.map((g) =>
            g.id === targetGroup.id
              ? { ...g, topicIds: [...g.topicIds, savedCard.id], updatedAt: now }
              : g
          ),
        };
      }
    }

    const targetScope: DeckScope = scope;
    const activeGroup = getActiveRollGroup(nextSettings.rollGroups, nextSettings.activeRollGroupId);
    const keepCurrentSingleCard = Boolean(
      (!existing && draft.linkToCardIds && draft.linkToCardIds.length > 0 && scope.type === 'root') ||
        (existing && opts?.stayInEditor)
    );
    const focusCardId = keepCurrentSingleCard ? undefined : savedCard.id;

    const deckState =
      targetScope.type === 'canvas'
        ? null
        : getOrSyncDeckState(playStates, nextCards, targetScope, focusCardId, activeGroup);
    const nextPlayStates = deckState
      ? { ...playStates, [deckState.deckKey]: deckState }
      : playStates;

    set((state) => ({
      cards: nextCards,
      links: nextLinks,
      canvasPositions: nextCanvasPositions,
      canvasZones: nextCanvasZones,
      settings: nextSettings,
      scope: targetScope,
      playStates: nextPlayStates,
      readerCardId:
        !existing && opts?.openReaderAfterCreate ? savedCard.id : state.readerCardId,
      editor: opts?.stayInEditor
        ? state.editor
        : {
            open: false,
            sessionId: state.editor.sessionId,
            mode: 'create',
            editingCardId: null,
            initialLinkCardId: null,
            initialCanvasPos: null,
          },
    }));
    if (deckState) {
      scheduleSavePlayState(deckState);
    }

    try {
      await getStorage().upsertCard(savedCard);
      if (graphDirty) {
        await persistGraphState(getStorage(), {
          links: nextLinks,
          canvasPositions: nextCanvasPositions,
          canvasZones: nextCanvasZones,
        });
      }
      if (nextSettings !== currentSettings) {
        await getStorage().saveSettings(nextSettings);
      }
    } catch (err) {
      if (deckState) cancelPendingPlaySave(deckState.deckKey);
      set({
        cards,
        links,
        canvasPositions,
        canvasZones,
        settings: currentSettings,
        scope,
        playStates,
      });
      get().notify('保存卡片失败，已回滚', 'error');
      throw err;
    }

    if (!opts?.silent) {
      get().notify(
        existing
          ? '卡片已保存'
          : draft.linkToCardIds && draft.linkToCardIds.length > 0
            ? '已创建并建立双链关联'
            : joinedGroupName
              ? `已创建新卡片并加入「${joinedGroupName}」`
              : activeGroup && scope.type === 'root'
                ? '已创建新卡片（保存在全部卡片）'
                : '已创建新卡片',
        'success'
      );
    }
    if (existing && !opts?.silent) {
      void get().pruneOrphanAssets();
    }
    if (isWebDavConfigured(get().settings.webdav)) {
      scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
    }
    return savedCard;
  },

  async quickCaptureCards(items, opts) {
    const cleaned = items.filter(
      (item) =>
        item.title.trim().length > 0 ||
        (item.contentMd ?? '').trim().length > 0 ||
        Boolean(item.imageDataUrl)
    );
    if (cleaned.length === 0) return [];

    const createdCards: Card[] = [];
    const baseNow = Date.now();
    const initialActive = getActiveCards(get().cards);
    let nextSortOrder = initialActive.reduce((max, c) => Math.max(max, c.sortOrder), -1) + 1;

    for (let i = 0; i < cleaned.length; i += 1) {
      const item = cleaned[i];
      const ts = item.createdAt && item.createdAt > 0 ? item.createdAt : baseNow + i;
      let contentMd = (item.contentMd ?? '').trim();
      let coverAssetId: string | null = null;

      if (item.imageDataUrl && item.imageDataUrl.startsWith('data:')) {
        try {
          const commaIdx = item.imageDataUrl.indexOf(',');
          if (commaIdx > 0) {
            const header = item.imageDataUrl.slice(5, commaIdx);
            const mime = header.split(';')[0] || 'image/png';
            const b64 = item.imageDataUrl.slice(commaIdx + 1);
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let b = 0; b < bin.length; b += 1) {
              bytes[b] = bin.charCodeAt(b);
            }
            const blob = new Blob([bytes], { type: mime });
            const { asset } = await get().uploadImage(blob);
            coverAssetId = asset.id;
            const imgMd = `![速记图片](rollidea://asset/${asset.id})`;
            contentMd = contentMd ? `${imgMd}\n\n${contentMd}` : imgMd;
          }
        } catch {
          // Proceed saving text card even if clipboard image decode fails
        }
      }

      const fallbackTitle = contentMd
        .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
        .split('\n')
        .map((l) => l.trim())
        .find(Boolean)
        ?.slice(0, 60);
      const title = item.title.trim() || fallbackTitle || '快速灵感';

      createdCards.push({
        id: ulid(),
        parentId: null,
        title,
        contentMd,
        coverAssetId,
        tags: [],
        sortOrder: nextSortOrder,
        createdAt: ts,
        updatedAt: Math.max(baseNow, ts),
        deletedAt: null,
      });
      nextSortOrder += 1;
    }

    const { resolveAllCanvasPositions, planAssignCardsToZone } = await loadCanvasLayout();
    const { cards, links, canvasPositions, canvasZones, playStates, settings } = get();
    const prevActiveCards = getActiveCards(cards);
    const nextCards = [...cards, ...createdCards];
    const nextActiveCards = [...prevActiveCards, ...createdCards];
    const now = Date.now();

    // Ensure all pre-existing active cards have concrete canvas positions first (without pre-placing new captures)
    const { positionByCardId: existingPosMap } = resolveAllCanvasPositions(
      prevActiveCards,
      links,
      canvasPositions,
      now
    );
    const existingPositions = Array.from(existingPosMap.values());

    const existingUnsorted = canvasZones.find(
      (z) => z.deletedAt === null && isUnsortedZone(z)
    );

    const planned = planAssignCardsToZone({
      activeCards: nextActiveCards,
      canvasPositions: existingPositions,
      canvasZones,
      cardIds: createdCards.map((c) => c.id),
      targetZoneId: existingUnsorted ? existingUnsorted.id : null,
      createZoneSpec: existingUnsorted
        ? null
        : {
            id: ulid(),
            title: UNSORTED_ZONE_TITLE,
            tone: UNSORTED_ZONE_TONE,
          },
      now,
    });

    const activeGroup = getActiveRollGroup(settings.rollGroups, settings.activeRollGroupId);
    const nextPlayStates = { ...playStates };
    const scopesToSync: DeckScope[] = [{ type: 'root' }, { type: 'all' }];
    const savedKeys = new Set<string>();
    for (const s of scopesToSync) {
      const key = scopeToDeckKey(s, s.type === 'root' ? activeGroup?.id : null);
      if (savedKeys.has(key)) continue;
      savedKeys.add(key);
      nextPlayStates[key] = getOrSyncDeckState(
        nextPlayStates,
        nextCards,
        s,
        undefined,
        activeGroup
      );
    }

    set({
      cards: nextCards,
      canvasPositions: planned.nextPositions,
      canvasZones: planned.nextZones,
      playStates: nextPlayStates,
    });

    try {
      await persistCardsBatch(getStorage(), createdCards);
      await persistGraphState(getStorage(), {
        links,
        canvasPositions: planned.nextPositions,
        canvasZones: planned.nextZones,
      });
      await Promise.all(
        Array.from(savedKeys).map((key) => savePlayStateImmediate(nextPlayStates[key]))
      );
    } catch (err) {
      set({ cards, canvasPositions, canvasZones, playStates });
      if (!opts?.silent) {
        get().notify('速记保存失败，已回滚', 'error');
      }
      throw err;
    }

    if (!opts?.silent) {
      get().notify(
        createdCards.length > 1
          ? `已收录 ${createdCards.length} 条速记到 Unsorted`
          : `已收录「${createdCards[0].title}」到 Unsorted`,
        'success'
      );
    }
    if (isWebDavConfigured(get().settings.webdav)) {
      scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
    }
    return createdCards;
  },

  async toggleTaskInCard(cardId, taskIndex) {
    const prevCard = get().cards.find((c) => c.id === cardId);
    if (!prevCard) return;
    const nextMd = toggleTaskCheckboxInMarkdown(prevCard.contentMd, taskIndex);
    if (nextMd === prevCard.contentMd) return;
    const updated: Card = { ...prevCard, contentMd: nextMd, updatedAt: Date.now() };

    set((state) => ({
      cards: state.cards.map((c) => (c.id === cardId ? updated : c)),
    }));
    try {
      await getStorage().upsertCard(updated);
      if (isWebDavConfigured(get().settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set((state) => ({
        cards: state.cards.map((c) => (c.id === cardId ? prevCard : c)),
      }));
      get().notify('保存待办状态失败，已回滚', 'error');
    }
  },

  async softDeleteCard(cardId) {
    const initialZones = get().canvasZones;
    const layoutMod = initialZones.some((z) => z.deletedAt === null)
      ? await loadCanvasLayout()
      : null;

    const {
      cards,
      links,
      canvasPositions,
      canvasZones,
      scope,
      playStates,
      readerCardId,
      roamingCardId,
      linkTrail,
    } = get();
    const target = cards.find((c) => c.id === cardId);
    if (!target) return;

    const now = Date.now();
    const nextCards = cards.map((c) =>
      c.id === cardId ? { ...c, deletedAt: now, updatedAt: now } : c
    );

    const activeGroup = getActiveRollGroup(
      get().settings.rollGroups,
      get().settings.activeRollGroupId
    );
    const deckState =
      scope.type === 'canvas'
        ? null
        : getOrSyncDeckState(playStates, nextCards, scope, undefined, activeGroup);
    const nextPlayStates = deckState
      ? { ...playStates, [deckState.deckKey]: deckState }
      : playStates;

    const zoneFit = layoutMod
      ? layoutMod.planAutoFitZonesAfterCardRemoval({
          remainingActiveCards: getActiveCards(nextCards),
          canvasPositions,
          canvasZones,
          removedCardIds: [cardId],
          now,
        })
      : { nextZones: canvasZones, changed: false };

    const cleanedTrail = linkTrail.filter((id) => id !== cardId);
    const nextRoaming = roamingCardId === cardId ? null : roamingCardId;
    const nextCanvasFilter = sanitizeCanvasFilter(get().canvasFilter, zoneFit.nextZones);

    set({
      cards: nextCards,
      canvasZones: zoneFit.nextZones,
      canvasFilter: nextCanvasFilter,
      playStates: nextPlayStates,
      readerCardId: readerCardId === cardId ? null : readerCardId,
      linkTrail: nextRoaming ? cleanedTrail : [],
      roamingCardId: nextRoaming,
    });
    if (deckState) {
      scheduleSavePlayState(deckState);
    }

    try {
      await getStorage().upsertCard({ ...target, deletedAt: now, updatedAt: now });
      if (zoneFit.changed) {
        await persistGraphState(getStorage(), {
          links,
          canvasPositions,
          canvasZones: zoneFit.nextZones,
        });
      }
      get().notify(`已移入回收站「${target.title}」`, 'info', {
        label: '撤销',
        onClick: () => get().restoreCard(cardId),
      });
      if (isWebDavConfigured(get().settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ cards, canvasZones, playStates, readerCardId, linkTrail, roamingCardId });
      get().notify('移入回收站失败，已恢复原状态', 'error');
    }
  },

  async batchSoftDeleteCards(cardIds) {
    const layoutMod = get().canvasZones.some((z) => z.deletedAt === null)
      ? await loadCanvasLayout()
      : null;

    const { cards, links, canvasPositions, canvasZones, scope, playStates, settings } = get();
    const activeById = getCardIndex(cards).activeById;
    const idsToDelete = new Set<string>();
    for (const id of cardIds) {
      if (activeById.has(id)) idsToDelete.add(id);
    }
    if (idsToDelete.size === 0) return 0;

    const now = Date.now();
    const nextCards = cards.map((c) =>
      idsToDelete.has(c.id) ? { ...c, deletedAt: now, updatedAt: now } : c
    );

    const zoneFit = layoutMod
      ? layoutMod.planAutoFitZonesAfterCardRemoval({
          remainingActiveCards: getActiveCards(nextCards),
          canvasPositions,
          canvasZones,
          removedCardIds: Array.from(idsToDelete),
          now,
        })
      : { nextZones: canvasZones, changed: false };

    await persistCardsBatch(
      getStorage(),
      nextCards.filter((c) => idsToDelete.has(c.id))
    );
    if (zoneFit.changed) {
      await persistGraphState(getStorage(), {
        links,
        canvasPositions,
        canvasZones: zoneFit.nextZones,
      });
    }

    const activeGroup = getActiveRollGroup(settings.rollGroups, settings.activeRollGroupId);
    const scopesToSync: DeckScope[] = [{ type: 'root' }, { type: 'all' }];
    if (scope.type === 'tag') scopesToSync.push(scope);

    const nextPlayStates = { ...playStates };
    const savedKeys = new Set<string>();
    for (const s of scopesToSync) {
      const key = scopeToDeckKey(s, s.type === 'root' ? activeGroup?.id : null);
      if (savedKeys.has(key)) continue;
      savedKeys.add(key);
      nextPlayStates[key] = getOrSyncDeckState(
        nextPlayStates,
        nextCards,
        s,
        undefined,
        activeGroup
      );
    }
    await Promise.all(
      Array.from(savedKeys).map((key) => savePlayStateImmediate(nextPlayStates[key]))
    );

    set((state) => ({
      cards: nextCards,
      canvasZones: zoneFit.nextZones,
      canvasFilter: sanitizeCanvasFilter(state.canvasFilter, zoneFit.nextZones),
      playStates: nextPlayStates,
      linkTrail: [],
      roamingCardId: null,
      readerCardId:
        state.readerCardId && idsToDelete.has(state.readerCardId) ? null : state.readerCardId,
    }));

    get().notify(`已将 ${idsToDelete.size} 张卡片移入回收站`, 'info');
    if (isWebDavConfigured(settings.webdav)) {
      scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
    }
    return idsToDelete.size;
  },

  async restoreCard(cardId) {
    const initialState = get();
    const initialSavedPos = initialState.canvasPositions.find((p) => p.cardId === cardId);
    const layoutMod =
      initialSavedPos && initialState.canvasZones.some((z) => z.deletedAt === null)
        ? await loadCanvasLayout()
        : null;

    const { cards, links, canvasPositions, canvasZones, scope, playStates } = get();
    const target = cards.find((c) => c.id === cardId);
    if (!target) return;

    const now = Date.now();
    const restored: Card = {
      ...target,
      parentId: null,
      deletedAt: null,
      updatedAt: now,
    };

    const nextCards = cards.map((c) => (c.id === cardId ? restored : c));
    const activeGroup = getActiveRollGroup(
      get().settings.rollGroups,
      get().settings.activeRollGroupId
    );
    const deckState =
      scope.type === 'canvas'
        ? null
        : getOrSyncDeckState(playStates, nextCards, scope, undefined, activeGroup);
    const nextPlayStates = deckState
      ? { ...playStates, [deckState.deckKey]: deckState }
      : playStates;

    const savedPos = canvasPositions.find((p) => p.cardId === cardId);
    let nextPositions = canvasPositions;
    let nextZones = canvasZones;
    let graphChanged = false;
    if (savedPos && layoutMod && canvasZones.some((z) => z.deletedAt === null)) {
      const refit = layoutMod.planCanvasCardMoveWithAutoFit({
        activeCards: getActiveCards(nextCards),
        canvasPositions,
        canvasZones,
        movedCards: [{ cardId, x: savedPos.x, y: savedPos.y }],
        initialZoneIdByCardId: new Map([[cardId, null]]),
        now,
      });
      if (refit.changedZoneIds.length > 0) {
        nextPositions = refit.nextPositions;
        nextZones = refit.nextZones;
        graphChanged = true;
      }
    }

    set({
      cards: nextCards,
      canvasPositions: nextPositions,
      canvasZones: nextZones,
      playStates: nextPlayStates,
    });
    if (deckState) {
      scheduleSavePlayState(deckState);
    }
    try {
      await getStorage().upsertCard(restored);
      if (graphChanged) {
        await persistGraphState(getStorage(), {
          links,
          canvasPositions: nextPositions,
          canvasZones: nextZones,
        });
      }
      get().notify('已从回收站恢复', 'success');
      if (isWebDavConfigured(get().settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ cards, canvasPositions, canvasZones, playStates });
      get().notify('恢复失败，请重试', 'error');
    }
  },

  async permanentlyDeleteCard(cardId) {
    const layoutMod = get().canvasZones.some((z) => z.deletedAt === null)
      ? await loadCanvasLayout()
      : null;

    const now = Date.now();
    const { cards, links, canvasPositions, canvasZones } = get();
    const remainingActive = getActiveCards(cards).filter((c) => c.id !== cardId);
    const zoneFit = layoutMod
      ? layoutMod.planAutoFitZonesAfterCardRemoval({
          remainingActiveCards: remainingActive,
          canvasPositions,
          canvasZones,
          removedCardIds: [cardId],
          now,
        })
      : { nextZones: canvasZones, changed: false };
    const nextLinks = links.map((l) =>
      l.sourceId === cardId || l.targetId === cardId
        ? { ...l, deletedAt: l.deletedAt ?? now, updatedAt: now }
        : l
    );
    const nextPositions = canvasPositions.filter((p) => p.cardId !== cardId);

    await getStorage().deleteCardPermanently(cardId);
    await persistGraphState(getStorage(), {
      links: nextLinks,
      canvasPositions: nextPositions,
      canvasZones: zoneFit.nextZones,
    });

    set((state) => ({
      cards: state.cards.filter((c) => c.id !== cardId),
      links: nextLinks,
      canvasPositions: nextPositions,
      canvasZones: zoneFit.nextZones,
      canvasFilter: sanitizeCanvasFilter(state.canvasFilter, zoneFit.nextZones),
    }));
    await get().pruneOrphanAssets();
    get().notify('已永久删除', 'info');
    if (isWebDavConfigured(get().settings.webdav)) {
      scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
    }
  },

  async connectCards(cardAId, cardBId) {
    if (!cardAId || !cardBId || cardAId === cardBId) return false;
    const { cards, links, canvasPositions, canvasZones, settings } = get();
    const index = getCardIndex(cards);
    const cardA = index.activeById.get(cardAId);
    const cardB = index.activeById.get(cardBId);
    if (!cardA || !cardB) return false;

    const key = makeCanonicalLinkKey(cardAId, cardBId);
    const existing = links.find((l) => l.id === key.id);
    if (existing && existing.deletedAt === null) {
      return true;
    }

    const now = Date.now();
    const nextLink: CardLink = {
      ...key,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
    };
    const nextLinks = existing
      ? links.map((l) => (l.id === key.id ? nextLink : l))
      : [...links, nextLink];

    set({ links: nextLinks });
    try {
      await persistGraphState(getStorage(), {
        links: nextLinks,
        canvasPositions,
        canvasZones,
      });
      get().notify(`已建立双链「${cardA.title}」↔「${cardB.title}」`, 'success');
      if (isWebDavConfigured(settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
      return true;
    } catch {
      set({ links });
      get().notify('建立双链失败，已恢复原状态', 'error');
      return false;
    }
  },

  async disconnectCards(cardAId, cardBId) {
    if (!cardAId || !cardBId || cardAId === cardBId) return false;
    const { cards, links, canvasPositions, canvasZones, settings } = get();
    const index = getCardIndex(cards);
    const cardA = index.activeById.get(cardAId);
    const cardB = index.activeById.get(cardBId);
    const key = makeCanonicalLinkKey(cardAId, cardBId);
    const now = Date.now();

    const existing = links.find((l) => l.id === key.id && l.deletedAt === null);
    const nextLinks = existing
      ? links.map((l) => (l.id === key.id ? { ...l, deletedAt: now, updatedAt: now } : l))
      : links;

    // Also strip any body [[wiki-links]] between A and B so disconnecting on canvas always takes effect
    const updatedCards: Card[] = [];
    let nextCards = cards;
    if (cardA && cardB) {
      const cleanedA = removeWikiLinkFromMarkdown(cardA.contentMd, cardB);
      const cleanedB = removeWikiLinkFromMarkdown(cardB.contentMd, cardA);
      if (cleanedA !== cardA.contentMd || cleanedB !== cardB.contentMd) {
        nextCards = cards.map((c) => {
          if (c.id === cardA.id && cleanedA !== cardA.contentMd) {
            const u = { ...c, contentMd: cleanedA, updatedAt: now };
            updatedCards.push(u);
            return u;
          }
          if (c.id === cardB.id && cleanedB !== cardB.contentMd) {
            const u = { ...c, contentMd: cleanedB, updatedAt: now };
            updatedCards.push(u);
            return u;
          }
          return c;
        });
      }
    }

    if (!existing && updatedCards.length === 0) return false;

    set({ cards: nextCards, links: nextLinks });
    try {
      if (existing) {
        await persistGraphState(getStorage(), {
          links: nextLinks,
          canvasPositions,
          canvasZones,
        });
      }
      if (updatedCards.length > 0) {
        await persistCardsBatch(getStorage(), updatedCards);
      }
      get().notify('已断开双链关联', 'info', {
        label: '撤销',
        onClick: () => get().connectCards(cardAId, cardBId),
      });
      if (isWebDavConfigured(settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
      return true;
    } catch {
      set({ cards, links });
      get().notify('断开双链失败，已恢复原状态', 'error');
      return false;
    }
  },

  async toggleCardLink(cardAId, cardBId) {
    const key = makeCanonicalLinkKey(cardAId, cardBId);
    const { cards, links } = get();
    const index = getCardIndex(cards);
    const cardA = index.activeById.get(cardAId);
    const cardB = index.activeById.get(cardBId);
    if (!cardA || !cardB) return false;

    const hasStructured = links.some((l) => l.id === key.id && l.deletedAt === null);
    const hasWiki =
      removeWikiLinkFromMarkdown(cardA.contentMd, cardB) !== cardA.contentMd ||
      removeWikiLinkFromMarkdown(cardB.contentMd, cardA) !== cardB.contentMd;

    if (hasStructured || hasWiki) {
      return get().disconnectCards(cardAId, cardBId);
    }
    return get().connectCards(cardAId, cardBId);
  },

  async setCanvasPositions(updates) {
    if (updates.length === 0) return;
    const { links, canvasPositions, canvasZones, settings } = get();
    const now = Date.now();
    const nextPositions = mergeCanvasPositionUpdates(canvasPositions, updates, now);

    set({ canvasPositions: nextPositions });
    try {
      await persistGraphState(getStorage(), {
        links,
        canvasPositions: nextPositions,
        canvasZones,
      });
      if (isWebDavConfigured(settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ canvasPositions });
      get().notify('保存画布坐标失败', 'error');
    }
  },

  async commitCanvasCardMove(movedCards, opts) {
    if (movedCards.length === 0) return;
    const { resolveAllCanvasPositions, planCanvasCardMoveWithAutoFit } = await loadCanvasLayout();
    const { cards, links, canvasPositions, canvasZones, settings } = get();
    const activeCards = getActiveCards(cards);
    const now = Date.now();

    const { positionByCardId } = resolveAllCanvasPositions(activeCards, links, canvasPositions, now);
    const resolvedPositions = Array.from(positionByCardId.values());

    const planned = planCanvasCardMoveWithAutoFit({
      activeCards,
      canvasPositions: resolvedPositions,
      canvasZones,
      movedCards,
      initialZoneIdByCardId: opts?.initialZoneIdByCardId,
      heightByCardId: opts?.heightByCardId,
      now,
    });

    set({
      canvasPositions: planned.nextPositions,
      canvasZones: planned.nextZones,
      canvasFilter: sanitizeCanvasFilter(get().canvasFilter, planned.nextZones),
    });
    try {
      await persistGraphState(getStorage(), {
        links,
        canvasPositions: planned.nextPositions,
        canvasZones: planned.nextZones,
      });
      if (isWebDavConfigured(settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ canvasPositions, canvasZones });
      get().notify('保存画布位置失败，已恢复原状态', 'error');
    }
  },

  async assignCardsToZoneColor(cardIds, colorId, opts) {
    if (cardIds.length === 0) return null;
    const { resolveAllCanvasPositions, planAssignCardsToZone } = await loadCanvasLayout();
    const { cards, links, canvasPositions, canvasZones, settings } = get();
    const activeCards = getActiveCards(cards);
    const activeSet = new Set(activeCards.map((c) => c.id));
    const uniqueIds = Array.from(new Set(cardIds.filter((id) => activeSet.has(id))));
    if (uniqueIds.length === 0) return null;

    const now = Date.now();
    const { positionByCardId } = resolveAllCanvasPositions(activeCards, links, canvasPositions, now);
    const resolvedPositions = Array.from(positionByCardId.values());

    let targetZoneId: string | null = null;
    let createZoneSpec: { id: string; title: string; tone: CanvasZoneTone } | null = null;
    let createdNew = false;

    if (colorId !== null) {
      const usedMap = getUsedZoneColorMap(canvasZones);
      const existingZone = usedMap.get(colorId);
      if (existingZone) {
        targetZoneId = existingZone.id;
      } else {
        const colorDef = getZoneColorDef(colorId);
        createZoneSpec = {
          id: ulid(),
          title: `${colorDef.label}分区`,
          tone: colorId,
        };
        createdNew = true;
      }
    }

    const planned = planAssignCardsToZone({
      activeCards,
      canvasPositions: resolvedPositions,
      canvasZones,
      cardIds: uniqueIds,
      targetZoneId,
      createZoneSpec,
      heightByCardId: opts?.heightByCardId,
      now,
    });

    if (!planned.changed) {
      return planned.targetZone;
    }

    set({
      canvasPositions: planned.nextPositions,
      canvasZones: planned.nextZones,
      canvasFilter: sanitizeCanvasFilter(get().canvasFilter, planned.nextZones),
    });

    try {
      await persistGraphState(getStorage(), {
        links,
        canvasPositions: planned.nextPositions,
        canvasZones: planned.nextZones,
      });
      if (isWebDavConfigured(settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ canvasPositions, canvasZones });
      get().notify('更新大类归属失败，已恢复原状态', 'error');
      return null;
    }

    const finalZone = planned.targetZone;
    if (finalZone) {
      const countText = uniqueIds.length > 1 ? ` ${uniqueIds.length} 张卡片` : '';
      const msg = createdNew
        ? `已新建「${finalZone.title}」并归入${countText}`
        : uniqueIds.length > 1
          ? `已将 ${uniqueIds.length} 张卡片归入「${finalZone.title}」`
          : `已归入「${finalZone.title}」`;
      get().notify(msg, 'success', {
        label: '定位',
        onClick: () => get().locateZoneOnCanvas(finalZone.id),
      });
    } else {
      get().notify(
        uniqueIds.length > 1 ? `已将 ${uniqueIds.length} 张卡片移出大类` : '已移出大类',
        'info'
      );
    }

    return finalZone;
  },

  async autoArrangeCanvas() {
    const { computeAutoClusterLayout } = await loadCanvasLayout();
    const { cards, links, canvasPositions, canvasZones, settings } = get();
    const activeCards = getActiveCards(cards);
    if (activeCards.length === 0) return;

    const prevPositions = canvasPositions;
    const now = Date.now();
    const nextPositions = computeAutoClusterLayout(activeCards, links, now);

    set({ canvasPositions: nextPositions });
    try {
      await persistGraphState(getStorage(), {
        links,
        canvasPositions: nextPositions,
        canvasZones,
      });
      get().notify('已按双链脉络自动整理画布', 'success', {
        label: '撤销',
        onClick: async () => {
          const cur = get();
          const undoNow = Date.now();
          const restored = prevPositions.map((p) => ({ ...p, updatedAt: undoNow }));
          set({ canvasPositions: restored });
          await persistGraphState(getStorage(), {
            links: cur.links,
            canvasPositions: restored,
            canvasZones: cur.canvasZones,
          });
        },
      });
      if (isWebDavConfigured(settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ canvasPositions: prevPositions });
      get().notify('自动整理失败，已恢复原位置', 'error');
    }
  },

  async createCanvasZone(draft) {
    const { links, canvasPositions, canvasZones, settings } = get();
    const usedMap = getUsedZoneColorMap(canvasZones);
    const requestedTone = draft.tone ? normalizeZoneTone(draft.tone) : null;
    const assignedTone =
      requestedTone && !usedMap.has(requestedTone)
        ? requestedTone
        : pickFirstAvailableZoneColor(canvasZones);

    if (!assignedTone) {
      get().notify(
        `已达到 ${MAX_CANVAS_ZONES} 个思考分区上限（每个分区颜色唯一），可先删除闲置分区`,
        'info'
      );
      return null;
    }

    const now = Date.now();
    const zone: CanvasZone = {
      id: ulid(),
      title: draft.title?.trim() || '思考分区',
      x: Math.round(draft.x),
      y: Math.round(draft.y),
      width: Math.max(264, Math.round(draft.width ?? 560)),
      height: Math.max(180, Math.round(draft.height ?? 380)),
      tone: assignedTone,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    const nextZones = [...canvasZones, zone];
    set({ canvasZones: nextZones });
    try {
      await persistGraphState(getStorage(), {
        links,
        canvasPositions,
        canvasZones: nextZones,
      });
      if (isWebDavConfigured(settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ canvasZones });
      get().notify('创建分区框失败', 'error');
      return null;
    }
    return zone;
  },

  async updateCanvasZone(zoneId, patch, cardPosUpdates) {
    const { links, canvasPositions, canvasZones, settings } = get();
    const target = canvasZones.find((z) => z.id === zoneId && z.deletedAt === null);
    if (!target) return;

    let resolvedTone = target.tone;
    if (patch.tone !== undefined) {
      if (isUnsortedZone(target)) {
        return;
      }
      const normalized = normalizeZoneTone(patch.tone);
      const otherUsed = getUsedZoneColorMap(canvasZones, zoneId);
      const owner = otherUsed.get(normalized);
      if (owner) {
        get().notify(`该颜色已被「${owner.title}」占用，每个分区颜色唯一`, 'info');
        return;
      }
      resolvedTone = normalized;
    }

    const now = Date.now();
    const updatedZone: CanvasZone = {
      ...target,
      ...patch,
      tone: resolvedTone,
      x: patch.x !== undefined ? Math.round(patch.x) : target.x,
      y: patch.y !== undefined ? Math.round(patch.y) : target.y,
      width: patch.width !== undefined ? Math.max(240, Math.round(patch.width)) : target.width,
      height: patch.height !== undefined ? Math.max(180, Math.round(patch.height)) : target.height,
      updatedAt: now,
    };
    const nextZones = canvasZones.map((z) => (z.id === zoneId ? updatedZone : z));
    const nextPositions =
      cardPosUpdates && cardPosUpdates.length > 0
        ? mergeCanvasPositionUpdates(canvasPositions, cardPosUpdates, now)
        : canvasPositions;

    set({ canvasZones: nextZones, canvasPositions: nextPositions });
    try {
      await persistGraphState(getStorage(), {
        links,
        canvasPositions: nextPositions,
        canvasZones: nextZones,
      });
      if (isWebDavConfigured(settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ canvasZones, canvasPositions });
      get().notify('更新分区框失败，已恢复原状态', 'error');
    }
  },

  async deleteCanvasZone(zoneId) {
    const { links, canvasPositions, canvasZones, canvasFilter, settings } = get();
    const target = canvasZones.find((z) => z.id === zoneId && z.deletedAt === null);
    if (!target) return;

    const now = Date.now();
    const nextZones = canvasZones.map((z) =>
      z.id === zoneId ? { ...z, deletedAt: now, updatedAt: now } : z
    );
    const nextFilter: CanvasFilter =
      canvasFilter.type === 'zone' && canvasFilter.zoneId === zoneId
        ? { type: 'none' }
        : canvasFilter;
    set({ canvasZones: nextZones, canvasFilter: nextFilter });
    try {
      await persistGraphState(getStorage(), {
        links,
        canvasPositions,
        canvasZones: nextZones,
      });
      get().notify(`已移除分区框「${target.title}」（卡片已保留）`, 'info', {
        label: '撤销',
        onClick: () => get().restoreCanvasZone(zoneId),
      });
      if (isWebDavConfigured(settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ canvasZones, canvasFilter });
      get().notify('删除分区框失败', 'error');
    }
  },

  async restoreCanvasZone(zoneId) {
    const { links, canvasPositions, canvasZones, settings } = get();
    const target = canvasZones.find((z) => z.id === zoneId);
    if (!target) return;

    let restoredTone: CanvasZoneTone;
    if (isUnsortedZone(target)) {
      restoredTone = UNSORTED_ZONE_TONE;
    } else {
      const otherUsed = getUsedZoneColorMap(canvasZones, zoneId);
      const desired = normalizeZoneTone(target.tone);
      const picked = !otherUsed.has(desired)
        ? desired
        : pickFirstAvailableZoneColor(canvasZones, zoneId);
      if (!picked) {
        get().notify(
          `已达到 ${MAX_CANVAS_ZONES} 个思考分区上限，无法撤销恢复该分区`,
          'info'
        );
        return;
      }
      restoredTone = picked;
    }

    const now = Date.now();
    const nextZones = canvasZones.map((z) =>
      z.id === zoneId ? { ...z, tone: restoredTone, deletedAt: null, updatedAt: now } : z
    );
    set({ canvasZones: nextZones });
    try {
      await persistGraphState(getStorage(), {
        links,
        canvasPositions,
        canvasZones: nextZones,
      });
      if (isWebDavConfigured(settings.webdav)) {
        scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
      }
    } catch {
      set({ canvasZones });
    }
  },

  async uploadImage(file) {
    const { processImageFile } = await import('@/core/imageUtils');
    const processed = await processImageFile(file);
    const storage = getStorage();
    const asset = await storage.saveImageAsset(processed.blob, {
      ext: processed.ext,
      width: processed.width,
      height: processed.height,
    });
    const url = (await storage.getAssetUrl(asset.id)) ?? '';
    set((state) => ({
      assets: [...state.assets, asset],
      assetUrls: url ? insertAssetUrlWithLru(state.assetUrls, asset.id, url, storage) : state.assetUrls,
    }));
    return { asset, url };
  },

  async ensureAssetUrl(assetId) {
    const existing = get().assetUrls[assetId];
    if (existing) {
      touchAssetUrlLru(assetId);
      return existing;
    }
    const inflight = inFlightAssetLoads.get(assetId);
    if (inflight) return inflight;

    const storage = getStorage();
    const promise = storage
      .getAssetUrl(assetId)
      .then((url) => {
        if (url) {
          set((state) => ({
            assetUrls: insertAssetUrlWithLru(state.assetUrls, assetId, url, storage),
          }));
        }
        return url;
      })
      .finally(() => {
        inFlightAssetLoads.delete(assetId);
      });

    inFlightAssetLoads.set(assetId, promise);
    return promise;
  },

  async pruneOrphanAssets() {
    if (get().editor.open) return 0;

    const { cards, assets } = get();
    if (assets.length === 0) return 0;

    const referencedIds = collectAllReferencedAssetIds(cards);
    const orphanIds = assets.filter((a) => !referencedIds.has(a.id)).map((a) => a.id);
    if (orphanIds.length === 0) return 0;

    const storage = getStorage();
    const deletedSet = new Set<string>();
    await Promise.all(
      orphanIds.map(async (id) => {
        try {
          await storage.deleteAsset(id);
          assetUrlLru.delete(id);
          inFlightAssetLoads.delete(id);
          deletedSet.add(id);
        } catch {
          // Ignore individual deletion failure and continue GC
        }
      })
    );

    if (deletedSet.size > 0) {
      set((state) => {
        const nextUrls: Record<string, string> = {};
        for (const [id, url] of Object.entries(state.assetUrls)) {
          if (!deletedSet.has(id)) nextUrls[id] = url;
        }
        return {
          assets: state.assets.filter((a) => !deletedSet.has(a.id)),
          assetUrls: nextUrls,
        };
      });
    }
    return deletedSet.size;
  },

  async exportZip() {
    const { exportBackupZip } = await import('@/core/backupZip');
    return exportBackupZip(getStorage());
  },

  async importZip(file) {
    const storage = getStorage();
    const { importBackupZip } = await import('@/core/backupZip');
    const res = await importBackupZip(storage, file);
    const [cards, assets, refreshedSettings, rawGraphState] = await Promise.all([
      storage.listCards(),
      storage.listAssets(),
      storage.getSettings(),
      storage.getGraphState ? storage.getGraphState() : Promise.resolve(DEFAULT_GRAPH_STATE),
    ]);
    const importedZoneNorm = normalizeAndDedupeZones(rawGraphState.canvasZones);
    const graphState: GraphState = importedZoneNorm.changed
      ? { ...rawGraphState, canvasZones: importedZoneNorm.zones }
      : rawGraphState;
    if (importedZoneNorm.changed) {
      await persistGraphState(storage, graphState).catch(() => {});
    }
    clearAllCachedAssetUrls(storage);
    const assetUrls: Record<string, string> = {};
    const homeScope: DeckScope = getDefaultHomeScope();
    const mergedSettings: AppSettings = {
      ...get().settings,
      rollGroups: Array.isArray(refreshedSettings.rollGroups)
        ? refreshedSettings.rollGroups
        : get().settings.rollGroups,
    };
    const activeGroup = getActiveRollGroup(
      mergedSettings.rollGroups,
      mergedSettings.activeRollGroupId
    );
    const deckState = getOrSyncDeckState(
      get().playStates,
      cards,
      homeScope,
      undefined,
      activeGroup
    );
    const nextPlayStates = { ...get().playStates, [deckState.deckKey]: deckState };
    await savePlayStateImmediate(deckState);

    set({
      cards,
      links: graphState.links,
      canvasPositions: graphState.canvasPositions,
      canvasZones: graphState.canvasZones,
      assets,
      assetUrls,
      settings: mergedSettings,
      scope: homeScope,
      returnScope: homeScope,
      linkTrail: [],
      roamingCardId: null,
      playStates: nextPlayStates,
    });
    const linkNote = res.importedLinks > 0 ? `、${res.importedLinks} 条双链` : '';
    const groupNote = res.importedGroups > 0 ? `、${res.importedGroups} 个分组` : '';
    get().notify(
      `已导入 ${res.importedCards} 张卡片、${res.importedAssets} 张图片${linkNote}${groupNote}`,
      'success'
    );
    return res;
  },

  openMarkdownImportModal(drafts) {
    if (drafts.length === 0) return;
    set({
      markdownImport: {
        open: true,
        drafts,
      },
      backupOpen: false,
      mobileOutlineOpen: false,
    });
  },

  closeMarkdownImportModal() {
    set({
      markdownImport: {
        open: false,
        drafts: [],
      },
    });
  },

  async commitMarkdownImports(items, extraTags = []) {
    if (items.length === 0) {
      return { importedCards: 0, importedImages: 0 };
    }

    const { cards, scope, playStates } = get();
    const cleanedExtraTags = Array.from(
      new Set(extraTags.map((t) => t.trim().replace(/^#/, '')).filter(Boolean))
    );

    const activeCards = getActiveCards(cards);
    let nextSortOrder = activeCards.reduce((max, c) => Math.max(max, c.sortOrder), -1) + 1;

    const { rewriteImportedMarkdownImages } = await import('@/core/markdownImport');
    const createdCards: Card[] = [];
    let totalImportedImages = 0;

    for (const item of items) {
      const { contentMd: rewrittenMd, importedImageCount } =
        await rewriteImportedMarkdownImages({
          contentMd: item.contentMd,
          sourcePath: item.sourcePath,
          uploadImage: get().uploadImage,
        });
      totalImportedImages += importedImageCount;

      const mdAssets = extractAssetIdsFromMarkdown(rewrittenMd);
      const mergedTags = Array.from(
        new Set([
          ...item.tags.map((t) => t.trim().replace(/^#/, '')).filter(Boolean),
          ...cleanedExtraTags,
        ])
      );

      const now = Date.now();
      createdCards.push({
        id: ulid(),
        parentId: null,
        title: item.title.trim() || '未命名灵感',
        contentMd: rewrittenMd,
        coverAssetId: mdAssets[0] ?? null,
        tags: mergedTags,
        sortOrder: nextSortOrder,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      });
      nextSortOrder += 1;
    }

    await persistCardsBatch(getStorage(), createdCards);

    const latestCards = [...get().cards, ...createdCards];
    const firstCard = createdCards[0];
    const targetScope: DeckScope = scope.type === 'all' || scope.type === 'canvas' ? scope : { type: 'root' };

    const activeGroup = getActiveRollGroup(
      get().settings.rollGroups,
      get().settings.activeRollGroupId
    );
    const deckState =
      targetScope.type === 'canvas'
        ? null
        : getOrSyncDeckState(playStates, latestCards, targetScope, firstCard.id, activeGroup);
    const nextPlayStates = deckState
      ? { ...playStates, [deckState.deckKey]: deckState }
      : playStates;
    if (deckState) {
      await savePlayStateImmediate(deckState);
    }

    set((state) => ({
      cards: latestCards,
      scope: targetScope,
      playStates: nextPlayStates,
      markdownImport: {
        open: false,
        drafts: [],
      },
      editor: state.editor.open
        ? {
            open: false,
            sessionId: state.editor.sessionId,
            mode: 'create',
            editingCardId: null,
            initialLinkCardId: null,
            initialCanvasPos: null,
          }
        : state.editor,
    }));

    const imgNote = totalImportedImages > 0 ? `（含 ${totalImportedImages} 张本地图片）` : '';
    get().notify(`已导入 ${createdCards.length} 张 Markdown 卡片${imgNote}`, 'success');
    if (isWebDavConfigured(get().settings.webdav)) {
      scheduleDebouncedAutoSync(() => void get().syncNow({ silent: true }));
    }

    return { importedCards: createdCards.length, importedImages: totalImportedImages };
  },

  openReader(cardId) {
    set((state) => ({
      readerCardId: cardId,
      editor: state.editor.open
        ? {
            open: false,
            sessionId: state.editor.sessionId,
            mode: 'create',
            editingCardId: null,
            initialLinkCardId: null,
            initialCanvasPos: null,
          }
        : state.editor,
    }));
  },
  closeReader() {
    set({ readerCardId: null });
  },
  openLightbox(url) {
    set({ lightboxUrl: url });
  },
  closeLightbox() {
    set({ lightboxUrl: null });
  },
  openCreateEditor(opts) {
    set((state) => ({
      readerCardId: null,
      editor: {
        open: true,
        sessionId: state.editor.sessionId + 1,
        mode: 'create',
        editingCardId: null,
        initialLinkCardId: opts?.linkCardId ?? null,
        initialCanvasPos: opts?.canvasPos ?? null,
      },
    }));
  },
  openEditEditor(cardId) {
    const card = get().cards.find((c) => c.id === cardId);
    if (!card) return;
    set((state) => ({
      readerCardId: null,
      editor: {
        open: true,
        sessionId: state.editor.sessionId + 1,
        mode: 'edit',
        editingCardId: cardId,
        initialLinkCardId: null,
        initialCanvasPos: null,
      },
    }));
  },
  closeEditor() {
    set((state) => ({
      editor: {
        open: false,
        sessionId: state.editor.sessionId,
        mode: 'create',
        editingCardId: null,
        initialLinkCardId: null,
        initialCanvasPos: null,
      },
    }));
  },
  openLinkModal(cardId) {
    const card = getCardIndex(get().cards).activeById.get(cardId);
    if (!card) return;
    set({ linkModal: { open: true, cardId } });
  },
  closeLinkModal() {
    set({ linkModal: { open: false, cardId: null } });
  },
  setQueueModalOpen(open) {
    set({ queueModalOpen: open });
  },
  setMobileOutlineOpen(open) {
    set({ mobileOutlineOpen: open });
  },
  setTrashOpen(open) {
    set({ trashOpen: open });
  },
  setBackupOpen(open) {
    set({ backupOpen: open });
  },
  setSearchQuery(q) {
    set({ searchQuery: q });
  },

  handleBackAction() {
    const state = get();
    if (state.lightboxUrl) {
      set({ lightboxUrl: null });
      return true;
    }
    if (state.markdownImport.open) {
      state.closeMarkdownImportModal();
      return true;
    }
    if (state.linkModal.open) {
      state.closeLinkModal();
      return true;
    }
    if (state.queueModalOpen) {
      set({ queueModalOpen: false });
      return true;
    }
    if (state.editor.open) {
      state.closeEditor();
      return true;
    }
    if (state.trashOpen) {
      set({ trashOpen: false });
      return true;
    }
    if (state.backupOpen) {
      set({ backupOpen: false });
      return true;
    }
    if (state.readerCardId) {
      set({ readerCardId: null });
      return true;
    }
    if (state.mobileOutlineOpen) {
      set({ mobileOutlineOpen: false });
      return true;
    }
    if (state.linkTrail.length > 0) {
      state.popLinkTrail();
      return true;
    }
    const homeScope = getDefaultHomeScope();
    if (state.scope.type !== homeScope.type) {
      state.exitToParentScope();
      return true;
    }
    return false;
  },
}));
