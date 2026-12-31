import type {
  CanvasNodePosition,
  CanvasZone,
  Card,
  CardLink,
  GraphState,
  MediaAsset,
  RemoteSyncManifest,
  RollGroup,
  SyncSummary,
  WebDavConfig,
} from '@/types';
import { DEFAULT_GRAPH_STATE, type StorageAdapter } from '@/storage/StorageAdapter';
import { extractAssetIdsFromMarkdown, migrateLegacyParentChildToLinks } from '@/core/treeRules';
import { normalizeAndDedupeZones } from '@/core/zoneColors';
import {
  blobToUint8,
  getDefaultWebDavTransport,
  type WebDavTransport,
} from '@/core/webdavClient';

export const REMOTE_MANIFEST_PATH = 'sync-manifest.json';

const ASSET_SYNC_CONCURRENCY = 4;

interface SyncEtagCacheEntry {
  etag: string;
  localFingerprint: string;
}

const syncEtagCache = new Map<string, SyncEtagCacheEntry>();

export function clearWebDavEtagCache(): void {
  syncEtagCache.clear();
}

function makeEtagCacheKey(config: WebDavConfig): string {
  return `${config.baseUrl.trim().replace(/\/+$/, '')}::${config.username.trim()}`;
}

function computeLocalSyncFingerprint(
  cards: readonly Card[],
  assets: readonly MediaAsset[],
  rollGroups: readonly RollGroup[] = [],
  graph: GraphState = DEFAULT_GRAPH_STATE
): string {
  const cardPart = [...cards]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((c) => `${c.id}:${c.updatedAt}:${c.deletedAt ?? ''}:${c.sortOrder}`)
    .join('|');
  const assetPart = [...assets]
    .map((a) => a.id)
    .sort()
    .join(',');
  const groupPart = [...rollGroups]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((g) => `${g.id}:${g.updatedAt}:${g.deletedAt ?? ''}:${g.sortOrder}:${g.name}:${g.topicIds.join(',')}`)
    .join('|');
  const linkPart = [...graph.links]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((l) => `${l.id}:${l.updatedAt}:${l.deletedAt ?? ''}`)
    .join('|');
  const posPart = [...graph.canvasPositions]
    .sort((a, b) => (a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : 0))
    .map((p) => `${p.cardId}:${p.x},${p.y}:${p.updatedAt}`)
    .join('|');
  const zonePart = [...graph.canvasZones]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((z) => `${z.id}:${z.updatedAt}:${z.deletedAt ?? ''}:${z.x},${z.y},${z.width},${z.height}:${z.tone}:${z.title}`)
    .join('|');
  return `${cards.length}#${assets.length}#${rollGroups.length}#${cardPart}#${assetPart}#${groupPart}#${linkPart}#${posPart}#${zonePart}`;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let index = 0;
  const workerCount = Math.min(limit, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (index < items.length) {
        const current = items[index];
        index += 1;
        await worker(current);
      }
    })
  );
}

export { isWebDavConfigured } from '@/core/webdavConfig';

/**
 * Heuristic to detect an untouched fresh-install starter deck so connecting a brand-new
 * second device to an existing WebDAV remote doesn't duplicate sample cards.
 */
export function isUntouchedStarterDeck(cards: readonly Card[]): boolean {
  if (cards.length === 0) return true;
  const starterTitles = new Set([
    '做一个「延迟显影」复古相机 App',
    '胶片颗粒与暗部青绿 LUT 思路',
    '首屏取景器极简交互草图',
    'MVP 两周冲刺里程碑',
    '客厅氛围光改造计划',
    '三路灯光色温与场景预设',
    '桌面理线与极简音响摆放',
    '零散灵感：手冲咖啡风味轮日记',
    '为什么「循环刷灵感」比文件夹更有效？',
  ]);
  return cards.every(
    (c) =>
      c.deletedAt === null &&
      c.createdAt === c.updatedAt &&
      starterTitles.has(c.title)
  );
}

function cardsEqual(a: Card, b: Card): boolean {
  return (
    a.id === b.id &&
    a.parentId === b.parentId &&
    a.title === b.title &&
    a.contentMd === b.contentMd &&
    a.coverAssetId === b.coverAssetId &&
    a.sortOrder === b.sortOrder &&
    a.updatedAt === b.updatedAt &&
    a.deletedAt === b.deletedAt &&
    a.tags.length === b.tags.length &&
    a.tags.every((t, i) => t === b.tags[i])
  );
}

function rollGroupsEqual(a: RollGroup, b: RollGroup): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.sortOrder === b.sortOrder &&
    a.updatedAt === b.updatedAt &&
    a.deletedAt === b.deletedAt &&
    a.topicIds.length === b.topicIds.length &&
    a.topicIds.every((id, i) => id === b.topicIds[i])
  );
}

function linksEqual(a: CardLink, b: CardLink): boolean {
  return (
    a.id === b.id &&
    a.sourceId === b.sourceId &&
    a.targetId === b.targetId &&
    a.updatedAt === b.updatedAt &&
    a.deletedAt === b.deletedAt
  );
}

function positionsEqual(a: CanvasNodePosition, b: CanvasNodePosition): boolean {
  return (
    a.cardId === b.cardId &&
    a.x === b.x &&
    a.y === b.y &&
    a.updatedAt === b.updatedAt
  );
}

function zonesEqual(a: CanvasZone, b: CanvasZone): boolean {
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.tone === b.tone &&
    a.updatedAt === b.updatedAt &&
    a.deletedAt === b.deletedAt
  );
}

export interface RollGroupMergeResult {
  mergedGroups: RollGroup[];
  localChanged: boolean;
  remoteChanged: boolean;
}

export function mergeRollGroupsLww(
  localGroups: readonly RollGroup[],
  remoteGroups: readonly RollGroup[]
): RollGroupMergeResult {
  const localMap = new Map(localGroups.map((g) => [g.id, g]));
  const remoteMap = new Map(remoteGroups.map((g) => [g.id, g]));
  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);

  const mergedGroups: RollGroup[] = [];
  let localChanged = false;
  let remoteChanged = false;

  for (const id of allIds) {
    const local = localMap.get(id);
    const remote = remoteMap.get(id);

    if (local && !remote) {
      mergedGroups.push(local);
      remoteChanged = true;
    } else if (!local && remote) {
      mergedGroups.push(remote);
      localChanged = true;
    } else if (local && remote) {
      if (rollGroupsEqual(local, remote)) {
        mergedGroups.push(local);
      } else if (local.updatedAt > remote.updatedAt) {
        mergedGroups.push(local);
        remoteChanged = true;
      } else {
        mergedGroups.push(remote);
        localChanged = true;
      }
    }
  }

  mergedGroups.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
  return { mergedGroups, localChanged, remoteChanged };
}

export interface GraphMergeResult {
  mergedGraph: GraphState;
  localChanged: boolean;
  remoteChanged: boolean;
}

/**
 * Pure Last-Write-Wins (LWW) merger for bidirectional CardLinks, CanvasNodePositions, and CanvasZones.
 */
export function mergeGraphStateLww(
  local: GraphState,
  remote: GraphState,
  replaceStarterLocal = false
): GraphMergeResult {
  if (replaceStarterLocal) {
    const hasRemote =
      remote.links.length > 0 ||
      remote.canvasPositions.length > 0 ||
      remote.canvasZones.length > 0;
    return {
      mergedGraph: {
        links: [...remote.links],
        canvasPositions: [...remote.canvasPositions],
        canvasZones: [...remote.canvasZones],
      },
      localChanged: hasRemote || local.links.length > 0 || local.canvasZones.length > 0,
      remoteChanged: false,
    };
  }

  let localChanged = false;
  let remoteChanged = false;

  // 1. Links LWW
  const localLinks = new Map(local.links.map((l) => [l.id, l]));
  const remoteLinks = new Map(remote.links.map((l) => [l.id, l]));
  const allLinkIds = new Set<string>([...localLinks.keys(), ...remoteLinks.keys()]);
  const mergedLinks: CardLink[] = [];
  for (const id of allLinkIds) {
    const l = localLinks.get(id);
    const r = remoteLinks.get(id);
    if (l && !r) {
      mergedLinks.push(l);
      remoteChanged = true;
    } else if (!l && r) {
      mergedLinks.push(r);
      localChanged = true;
    } else if (l && r) {
      if (linksEqual(l, r)) {
        mergedLinks.push(l);
      } else if (l.updatedAt > r.updatedAt) {
        mergedLinks.push(l);
        remoteChanged = true;
      } else {
        mergedLinks.push(r);
        localChanged = true;
      }
    }
  }

  // 2. Canvas Node Positions LWW
  const localPos = new Map(local.canvasPositions.map((p) => [p.cardId, p]));
  const remotePos = new Map(remote.canvasPositions.map((p) => [p.cardId, p]));
  const allCardIds = new Set<string>([...localPos.keys(), ...remotePos.keys()]);
  const mergedPositions: CanvasNodePosition[] = [];
  for (const cardId of allCardIds) {
    const l = localPos.get(cardId);
    const r = remotePos.get(cardId);
    if (l && !r) {
      mergedPositions.push(l);
      remoteChanged = true;
    } else if (!l && r) {
      mergedPositions.push(r);
      localChanged = true;
    } else if (l && r) {
      if (positionsEqual(l, r)) {
        mergedPositions.push(l);
      } else if (l.updatedAt > r.updatedAt) {
        mergedPositions.push(l);
        remoteChanged = true;
      } else {
        mergedPositions.push(r);
        localChanged = true;
      }
    }
  }

  // 3. Canvas Zones LWW
  const localZones = new Map(local.canvasZones.map((z) => [z.id, z]));
  const remoteZones = new Map(remote.canvasZones.map((z) => [z.id, z]));
  const allZoneIds = new Set<string>([...localZones.keys(), ...remoteZones.keys()]);
  const mergedZones: CanvasZone[] = [];
  for (const id of allZoneIds) {
    const l = localZones.get(id);
    const r = remoteZones.get(id);
    if (l && !r) {
      mergedZones.push(l);
      remoteChanged = true;
    } else if (!l && r) {
      mergedZones.push(r);
      localChanged = true;
    } else if (l && r) {
      if (zonesEqual(l, r)) {
        mergedZones.push(l);
      } else if (l.updatedAt > r.updatedAt) {
        mergedZones.push(l);
        remoteChanged = true;
      } else {
        mergedZones.push(r);
        localChanged = true;
      }
    }
  }

  const normalizedZones = normalizeAndDedupeZones(mergedZones);
  if (normalizedZones.changed) {
    localChanged = true;
    remoteChanged = true;
  }

  return {
    mergedGraph: {
      links: mergedLinks,
      canvasPositions: mergedPositions,
      canvasZones: normalizedZones.zones,
    },
    localChanged,
    remoteChanged,
  };
}

export interface CardMergeResult {
  mergedCards: Card[];
  cardsToPersistLocal: Card[];
  cardsToDeleteLocalIds: string[];
  remoteChanged: boolean;
  pulledCount: number;
  pushedCount: number;
  replacedStarterLocal: boolean;
}

/**
 * Pure Last-Write-Wins (LWW) card merger for v0.5.0 flat card model.
 */
export function mergeCardsLww(
  localCards: readonly Card[],
  remoteCards: readonly Card[]
): CardMergeResult {
  // Fresh second device connecting to non-empty remote -> adopt remote cleanly
  if (remoteCards.length > 0 && isUntouchedStarterDeck(localCards)) {
    const remoteIds = new Set(remoteCards.map((c) => c.id));
    const localIdsToDrop = localCards
      .filter((c) => !remoteIds.has(c.id))
      .map((c) => c.id);
    return {
      mergedCards: [...remoteCards],
      cardsToPersistLocal: [...remoteCards],
      cardsToDeleteLocalIds: localIdsToDrop,
      remoteChanged: false,
      pulledCount: remoteCards.length,
      pushedCount: 0,
      replacedStarterLocal: true,
    };
  }

  const localMap = new Map(localCards.map((c) => [c.id, c]));
  const remoteMap = new Map(remoteCards.map((c) => [c.id, c]));
  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);

  const mergedCards: Card[] = [];
  const cardsToPersistLocal: Card[] = [];
  let remoteChanged = false;
  let pulledCount = 0;
  let pushedCount = 0;

  for (const id of allIds) {
    const local = localMap.get(id);
    const remote = remoteMap.get(id);

    if (local && !remote) {
      mergedCards.push(local);
      remoteChanged = true;
      pushedCount += 1;
    } else if (!local && remote) {
      mergedCards.push(remote);
      cardsToPersistLocal.push(remote);
      pulledCount += 1;
    } else if (local && remote) {
      if (cardsEqual(local, remote)) {
        mergedCards.push(local);
      } else if (local.updatedAt > remote.updatedAt) {
        mergedCards.push(local);
        remoteChanged = true;
        pushedCount += 1;
      } else {
        mergedCards.push(remote);
        cardsToPersistLocal.push(remote);
        pulledCount += 1;
      }
    }
  }

  return {
    mergedCards,
    cardsToPersistLocal,
    cardsToDeleteLocalIds: [],
    remoteChanged,
    pulledCount,
    pushedCount,
    replacedStarterLocal: false,
  };
}

function collectReferencedAssetIds(cards: readonly Card[]): Set<string> {
  const ids = new Set<string>();
  for (const card of cards) {
    if (card.deletedAt !== null) continue;
    if (card.coverAssetId) ids.add(card.coverAssetId);
    for (const id of extractAssetIdsFromMarkdown(card.contentMd)) {
      ids.add(id);
    }
  }
  return ids;
}

export interface WebDavSyncOptions {
  localCards?: readonly Card[];
  localAssets?: readonly MediaAsset[];
  localRollGroups?: readonly RollGroup[];
  localGraphState?: GraphState;
}

export async function runWebDavSync(
  storage: StorageAdapter,
  config: WebDavConfig,
  transport: WebDavTransport = getDefaultWebDavTransport(),
  opts?: WebDavSyncOptions
): Promise<SyncSummary> {
  if (!config.baseUrl.trim() || !config.username.trim() || !config.password) {
    throw new Error('请先填写完整的 WebDAV 地址、账号与应用密码');
  }

  const [localCards, localAssets, initialSettings, loadedGraph] = await Promise.all([
    opts?.localCards ? Promise.resolve(opts.localCards) : storage.listCards(),
    opts?.localAssets ? Promise.resolve(opts.localAssets) : storage.listAssets(),
    opts?.localRollGroups ? Promise.resolve(null) : storage.getSettings(),
    opts?.localGraphState
      ? Promise.resolve(opts.localGraphState)
      : storage.getGraphState
        ? storage.getGraphState()
        : Promise.resolve(DEFAULT_GRAPH_STATE),
  ]);
  const localRollGroups: readonly RollGroup[] =
    opts?.localRollGroups ?? initialSettings?.rollGroups ?? [];
  const localGraph: GraphState = loadedGraph ?? DEFAULT_GRAPH_STATE;

  const cacheKey = makeEtagCacheKey(config);
  const localFingerprint = computeLocalSyncFingerprint(
    localCards,
    localAssets,
    localRollGroups,
    localGraph
  );
  const cached = syncEtagCache.get(cacheKey);
  const canUseConditional = Boolean(
    transport.getTextConditional &&
      cached?.etag &&
      cached.localFingerprint === localFingerprint
  );

  let remoteRaw: string | null = null;
  let remoteEtag: string | null = cached?.etag ?? null;

  if (transport.getTextConditional) {
    const cond = await transport.getTextConditional(
      config,
      REMOTE_MANIFEST_PATH,
      canUseConditional ? cached?.etag : null
    );
    if (cond.notModified) {
      return {
        pulledCards: 0,
        pushedCards: 0,
        downloadedAssets: 0,
        uploadedAssets: 0,
        syncedAt: Date.now(),
        localChanged: false,
        rollGroupsChanged: false,
        graphChanged: false,
      };
    }
    remoteRaw = cond.text;
    remoteEtag = cond.etag;
  } else {
    remoteRaw = await transport.getText(config, REMOTE_MANIFEST_PATH);
  }

  let remoteManifest: RemoteSyncManifest | null = null;
  if (remoteRaw && remoteRaw.trim()) {
    const parsed = JSON.parse(remoteRaw) as RemoteSyncManifest;
    if (parsed.version !== 1 || !Array.isArray(parsed.cards)) {
      throw new Error('远端 sync-manifest.json 版本不受支持');
    }
    remoteManifest = parsed;
  }

  // Seamlessly migrate any legacy v0.4.x remote parentId cards into flat cards + CardLinks
  const rawRemoteCards = remoteManifest?.cards ?? [];
  const rawRemoteLinks = Array.isArray(remoteManifest?.links) ? remoteManifest.links : [];
  const remoteMigrated = migrateLegacyParentChildToLinks(rawRemoteCards, rawRemoteLinks);

  const remoteCards = remoteMigrated.cards;
  const remoteAssets = remoteManifest?.assets ?? [];
  const remoteRollGroups = Array.isArray(remoteManifest?.rollGroups)
    ? remoteManifest.rollGroups
    : [];
  const remoteGraph: GraphState = {
    links: remoteMigrated.links,
    canvasPositions: Array.isArray(remoteManifest?.canvasPositions)
      ? remoteManifest.canvasPositions
      : [],
    canvasZones: Array.isArray(remoteManifest?.canvasZones) ? remoteManifest.canvasZones : [],
  };

  const merge = mergeCardsLww(localCards, remoteCards);
  const groupMerge = mergeRollGroupsLww(localRollGroups, remoteRollGroups);
  const graphMerge = mergeGraphStateLww(localGraph, remoteGraph, merge.replacedStarterLocal);

  const localAssetMap = new Map(localAssets.map((a) => [a.id, a]));
  const remoteAssetMap = new Map(remoteAssets.map((a) => [a.id, a]));
  const referencedIds = collectReferencedAssetIds(merge.mergedCards);

  // 1. Download missing remote assets concurrently
  const missingLocalAssets: MediaAsset[] = [];
  for (const assetId of referencedIds) {
    if (localAssetMap.has(assetId)) continue;
    const remoteMeta = remoteAssetMap.get(assetId);
    if (remoteMeta) missingLocalAssets.push(remoteMeta);
  }
  const canDirectDownload = Boolean(
    transport.downloadAssetDirectToAppData && storage.putAssetMetaOnly
  );
  let downloadedAssets = 0;
  await runWithConcurrency(missingLocalAssets, ASSET_SYNC_CONCURRENCY, async (remoteMeta) => {
    if (canDirectDownload) {
      const ok = await transport.downloadAssetDirectToAppData!(config, remoteMeta.relPath);
      if (!ok) return;
      await storage.putAssetMetaOnly!(remoteMeta);
    } else {
      const bytes = await transport.getBytes(config, remoteMeta.relPath);
      if (!bytes) return;
      const blob = new Blob([bytes.slice()], {
        type: remoteMeta.mimeType || 'application/octet-stream',
      });
      await storage.putAssetWithMeta(remoteMeta, blob);
    }
    localAssetMap.set(remoteMeta.id, remoteMeta);
    downloadedAssets += 1;
  });

  // 2. Upload missing local assets concurrently
  const missingRemoteAssets: MediaAsset[] = [];
  for (const assetId of referencedIds) {
    if (remoteAssetMap.has(assetId)) continue;
    const localMeta = localAssetMap.get(assetId);
    if (localMeta) missingRemoteAssets.push(localMeta);
  }
  const canDirectUpload = Boolean(transport.uploadAssetDirectFromAppData);
  let uploadedAssets = 0;
  await runWithConcurrency(missingRemoteAssets, ASSET_SYNC_CONCURRENCY, async (localMeta) => {
    const mime = localMeta.mimeType || 'application/octet-stream';
    if (canDirectUpload) {
      const ok = await transport.uploadAssetDirectFromAppData!(config, localMeta.relPath, mime);
      if (!ok) return;
    } else {
      const blob = await storage.getAssetBlob(localMeta.id);
      if (!blob) return;
      const bytes = await blobToUint8(blob);
      await transport.putBytes(config, localMeta.relPath, bytes, mime);
    }
    remoteAssetMap.set(localMeta.id, localMeta);
    uploadedAssets += 1;
  });

  // 3. Apply local DB updates
  if (merge.cardsToDeleteLocalIds.length > 0) {
    if (storage.deleteCardsPermanentlyBatch) {
      await storage.deleteCardsPermanentlyBatch(merge.cardsToDeleteLocalIds);
    } else {
      for (const dropId of merge.cardsToDeleteLocalIds) {
        await storage.deleteCardPermanently(dropId);
      }
    }
  }
  if (merge.cardsToPersistLocal.length > 0) {
    if (storage.upsertCardsBatch) {
      await storage.upsertCardsBatch(merge.cardsToPersistLocal);
    } else {
      for (const card of merge.cardsToPersistLocal) {
        await storage.upsertCard(card);
      }
    }
  }

  if (groupMerge.localChanged) {
    const currentSettings = initialSettings ?? (await storage.getSettings());
    await storage.saveSettings({
      ...currentSettings,
      rollGroups: groupMerge.mergedGroups,
    });
  }

  if (graphMerge.localChanged && storage.saveGraphState) {
    await storage.saveGraphState(graphMerge.mergedGraph);
  }

  // 4. Push updated sync-manifest.json if needed
  const syncedAt = Date.now();
  const mergedAssets: MediaAsset[] = Array.from(remoteAssetMap.values()).filter((a) =>
    referencedIds.has(a.id)
  );
  const needsRemotePush =
    !remoteManifest ||
    remoteMigrated.migratedCount > 0 ||
    merge.remoteChanged ||
    groupMerge.remoteChanged ||
    graphMerge.remoteChanged ||
    uploadedAssets > 0;

  if (needsRemotePush) {
    const nextManifest: RemoteSyncManifest = {
      version: 1,
      updatedAt: syncedAt,
      cards: merge.mergedCards,
      assets: mergedAssets,
      rollGroups: groupMerge.mergedGroups,
      links: graphMerge.mergedGraph.links,
      canvasPositions: graphMerge.mergedGraph.canvasPositions,
      canvasZones: graphMerge.mergedGraph.canvasZones,
    };
    const putEtag = await transport.putText(
      config,
      REMOTE_MANIFEST_PATH,
      JSON.stringify(nextManifest)
    );
    remoteEtag = typeof putEtag === 'string' && putEtag.trim() ? putEtag : null;
  }

  if (remoteEtag) {
    const finalFingerprint = computeLocalSyncFingerprint(
      merge.mergedCards,
      Array.from(localAssetMap.values()),
      groupMerge.mergedGroups,
      graphMerge.mergedGraph
    );
    syncEtagCache.set(cacheKey, { etag: remoteEtag, localFingerprint: finalFingerprint });
  } else {
    syncEtagCache.delete(cacheKey);
  }

  const localChanged =
    merge.cardsToDeleteLocalIds.length > 0 ||
    merge.cardsToPersistLocal.length > 0 ||
    downloadedAssets > 0;

  return {
    pulledCards: merge.pulledCount,
    pushedCards: merge.pushedCount,
    downloadedAssets,
    uploadedAssets,
    syncedAt,
    localChanged,
    rollGroupsChanged: groupMerge.localChanged,
    mergedRollGroups: groupMerge.mergedGroups,
    graphChanged: graphMerge.localChanged,
    mergedGraphState: graphMerge.mergedGraph,
  };
}
