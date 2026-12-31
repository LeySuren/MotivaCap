import JSZip from 'jszip';
import type {
  CanvasNodePosition,
  CanvasZone,
  Card,
  CardLink,
  GraphState,
  MediaAsset,
  RollGroup,
  RollideaBackupManifest,
} from '@/types';
import { DEFAULT_GRAPH_STATE, type StorageAdapter } from '@/storage/StorageAdapter';
import { blobToArrayBuffer } from '@/core/imageUtils';
import {
  extractAssetIdsFromMarkdown,
  getGraphIndex,
  migrateLegacyParentChildToLinks,
} from '@/core/treeRules';

function sanitizeFilename(name: string, fallback: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '-')
    .slice(0, 48);
  return cleaned || fallback;
}

function buildYamlFrontmatter(card: Card, linkedTitles: string[]): string {
  const escapedTitle = card.title.replace(/"/g, '\\"');
  const tagsYaml =
    card.tags.length > 0
      ? `[${card.tags.map((t) => `"${t.replace(/"/g, '\\"')}"`).join(', ')}]`
      : '[]';
  const linksYaml =
    linkedTitles.length > 0
      ? `[${linkedTitles.map((t) => `"${t.replace(/"/g, '\\"')}"`).join(', ')}]`
      : '[]';
  return [
    '---',
    `id: "${card.id}"`,
    `title: "${escapedTitle}"`,
    `tags: ${tagsYaml}`,
    `links: ${linksYaml}`,
    `created_at: ${new Date(card.createdAt).toISOString()}`,
    `updated_at: ${new Date(card.updatedAt).toISOString()}`,
    '---',
    '',
  ].join('\n');
}

function rewriteAssetUrisForExport(
  contentMd: string,
  assetMap: Map<string, MediaAsset>,
  prefix: string
): string {
  return contentMd.replace(/rollidea:\/\/asset\/([A-Za-z0-9_-]+)/g, (full, assetId: string) => {
    const asset = assetMap.get(assetId);
    if (!asset) return full;
    return `${prefix}${asset.relPath}`;
  });
}

/**
 * Exports all active cards, bidirectional links, canvas positions/zones & media assets into a portable .zip archive.
 */
export async function exportBackupZip(storage: StorageAdapter): Promise<Blob> {
  const zip = new JSZip();
  const [allCards, allAssets, settings, graphState] = await Promise.all([
    storage.listCards(),
    storage.listAssets(),
    storage.getSettings(),
    storage.getGraphState ? storage.getGraphState() : Promise.resolve(DEFAULT_GRAPH_STATE),
  ]);
  const activeCards = allCards.filter((c) => c.deletedAt === null);
  const activeIdSet = new Set(activeCards.map((c) => c.id));
  const activeRollGroups: RollGroup[] = (settings.rollGroups ?? []).filter(
    (g) => g.deletedAt === null
  );
  const activeLinks: CardLink[] = (graphState.links ?? []).filter(
    (l) => l.deletedAt === null && activeIdSet.has(l.sourceId) && activeIdSet.has(l.targetId)
  );
  const activePositions: CanvasNodePosition[] = (graphState.canvasPositions ?? []).filter((p) =>
    activeIdSet.has(p.cardId)
  );
  const activeZones: CanvasZone[] = (graphState.canvasZones ?? []).filter(
    (z) => z.deletedAt === null
  );

  const referencedIds = new Set<string>();
  for (const card of activeCards) {
    if (card.coverAssetId) referencedIds.add(card.coverAssetId);
    for (const id of extractAssetIdsFromMarkdown(card.contentMd)) {
      referencedIds.add(id);
    }
  }
  const assets = allAssets.filter((a) => referencedIds.has(a.id));
  const assetMap = new Map(assets.map((a) => [a.id, a]));

  const manifest: RollideaBackupManifest = {
    version: 1,
    exportedAt: Date.now(),
    cards: activeCards,
    assets,
    rollGroups: activeRollGroups,
    links: activeLinks,
    canvasPositions: activePositions,
    canvasZones: activeZones,
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  // Human-readable flat Markdown files with links listed cleanly in frontmatter
  const graphIndex = getGraphIndex(activeCards, activeLinks);
  const usedFiles = new Set<string>();
  for (const card of activeCards) {
    let fileName = `${sanitizeFilename(card.title, card.id.slice(-6))}.md`;
    if (usedFiles.has(fileName)) {
      fileName = `${sanitizeFilename(card.title, 'card')}-${card.id.slice(-4)}.md`;
    }
    usedFiles.add(fileName);
    const linkedTitles = (graphIndex.neighborsByCardId.get(card.id) ?? []).map((n) => n.card.title);
    const md =
      buildYamlFrontmatter(card, linkedTitles) +
      rewriteAssetUrisForExport(card.contentMd, assetMap, '../');
    zip.file(`cards/${fileName}`, md);
  }

  for (const asset of assets) {
    const blob = await storage.getAssetBlob(asset.id);
    if (blob) {
      const bytes = new Uint8Array(await blobToArrayBuffer(blob));
      zip.file(asset.relPath, bytes);
    }
  }

  const outBytes = await zip.generateAsync({ type: 'uint8array' });
  return new Blob([outBytes.slice()], { type: 'application/zip' });
}

export interface ImportResult {
  importedCards: number;
  importedAssets: number;
  importedGroups: number;
  importedLinks: number;
}

/**
 * Restores cards, links, canvas positions/zones & media assets from a MotivaCap .zip backup.
 * Automatically migrates legacy v0.4.x parentId cards into flat cards + bidirectional CardLinks.
 */
export async function importBackupZip(
  storage: StorageAdapter,
  zipData: Blob | ArrayBuffer | Uint8Array
): Promise<ImportResult> {
  const zip = await JSZip.loadAsync(zipData);
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) {
    throw new Error('备份包缺少 manifest.json，无法识别为有效的 MotivaCap 备份');
  }

  const manifestText = await manifestFile.async('string');
  const manifest = JSON.parse(manifestText) as RollideaBackupManifest;
  if (manifest.version !== 1 || !Array.isArray(manifest.cards)) {
    throw new Error('不支持的备份包格式或版本');
  }

  let importedAssets = 0;
  for (const asset of manifest.assets ?? []) {
    const file = zip.file(asset.relPath);
    if (!file) continue;
    const u8 = await file.async('uint8array');
    const blob = new Blob([u8.slice()], { type: asset.mimeType || 'application/octet-stream' });
    await storage.putAssetWithMeta(asset, blob);
    importedAssets += 1;
  }

  const now = Date.now();
  const rawRestoredCards: Card[] = manifest.cards.map((card) => ({
    ...card,
    deletedAt: null,
  }));
  const rawManifestLinks: CardLink[] = Array.isArray(manifest.links)
    ? manifest.links.map((l) => ({ ...l, deletedAt: null }))
    : [];

  // Losslessly convert any legacy v0.4.x parentId hierarchy into flat cards + CardLinks
  const migrated = migrateLegacyParentChildToLinks(rawRestoredCards, rawManifestLinks, now);
  const restoredCards = migrated.cards;

  if (storage.upsertCardsBatch) {
    await storage.upsertCardsBatch(restoredCards);
  } else {
    for (const card of restoredCards) {
      await storage.upsertCard(card);
    }
  }

  // Merge graph links, canvas positions, and canvas zones into existing graph state
  let importedLinks = 0;
  if (storage.saveGraphState) {
    const currentGraph: GraphState = storage.getGraphState
      ? await storage.getGraphState()
      : { links: [], canvasPositions: [], canvasZones: [] };
    const linkMap = new Map(currentGraph.links.map((l) => [l.id, l]));
    for (const link of migrated.links) {
      linkMap.set(link.id, { ...link, deletedAt: null, updatedAt: Math.max(link.updatedAt, now) });
      importedLinks += 1;
    }

    const posMap = new Map(currentGraph.canvasPositions.map((p) => [p.cardId, p]));
    for (const pos of manifest.canvasPositions ?? []) {
      if (pos && typeof pos.cardId === 'string' && typeof pos.x === 'number' && typeof pos.y === 'number') {
        posMap.set(pos.cardId, { ...pos, updatedAt: Math.max(pos.updatedAt || now, now) });
      }
    }

    const zoneMap = new Map(currentGraph.canvasZones.map((z) => [z.id, z]));
    for (const z of manifest.canvasZones ?? []) {
      if (z && typeof z.id === 'string') {
        zoneMap.set(z.id, { ...z, deletedAt: null, updatedAt: Math.max(z.updatedAt || now, now) });
      }
    }

    await storage.saveGraphState({
      links: Array.from(linkMap.values()),
      canvasPositions: Array.from(posMap.values()),
      canvasZones: Array.from(zoneMap.values()),
    });
  }

  let importedGroups = 0;
  if (Array.isArray(manifest.rollGroups) && manifest.rollGroups.length > 0) {
    const currentSettings = await storage.getSettings();
    const existingById = new Map<string, RollGroup>(
      (currentSettings.rollGroups ?? []).map((g) => [g.id, g])
    );
    for (const raw of manifest.rollGroups) {
      if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string') continue;
      const restored: RollGroup = {
        id: raw.id,
        name: raw.name.trim() || '未命名分组',
        topicIds: Array.isArray(raw.topicIds) ? Array.from(new Set(raw.topicIds)) : [],
        sortOrder: typeof raw.sortOrder === 'number' ? raw.sortOrder : existingById.size,
        createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
        updatedAt: Math.max(typeof raw.updatedAt === 'number' ? raw.updatedAt : now, now),
        deletedAt: null,
      };
      existingById.set(restored.id, restored);
      importedGroups += 1;
    }
    if (importedGroups > 0) {
      await storage.saveSettings({
        ...currentSettings,
        rollGroups: Array.from(existingById.values()),
      });
    }
  }

  return {
    importedCards: restoredCards.length,
    importedAssets,
    importedGroups,
    importedLinks,
  };
}
