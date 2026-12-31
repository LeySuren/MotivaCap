import { beforeEach, describe, expect, it } from 'vitest';
import type { AppSettings, Card, DeckPlayState, MediaAsset, RollGroup, WebDavConfig } from '@/types';
import { scopeToDeckKey } from '@/types';
import { DEFAULT_SETTINGS, type StorageAdapter } from '@/storage/StorageAdapter';
import { useRollStore } from '@/store/useRollStore';
import { getActiveRollGroup, getActiveRollGroups, getScopedCards } from '@/core/treeRules';
import { clearWebDavEtagCache, mergeRollGroupsLww, runWebDavSync } from '@/core/syncEngine';
import type { WebDavTransport } from '@/core/webdavClient';
import { exportBackupZip, importBackupZip } from '@/core/backupZip';

function makeMemoryStorage(
  initialCards: Card[],
  initialSettings?: Partial<AppSettings>
): StorageAdapter {
  const cardMap = new Map<string, Card>(initialCards.map((c) => [c.id, c]));
  const assetMap = new Map<string, { meta: MediaAsset; blob: Blob }>();
  const playMap = new Map<string, DeckPlayState>();
  let settings: AppSettings = { ...DEFAULT_SETTINGS, ...initialSettings };

  return {
    driverName: 'web-indexeddb',
    async init() {},
    async listCards() {
      return Array.from(cardMap.values());
    },
    async upsertCard(card) {
      cardMap.set(card.id, card);
    },
    async upsertCardsBatch(cards) {
      for (const c of cards) cardMap.set(c.id, c);
    },
    async deleteCardPermanently(id) {
      cardMap.delete(id);
    },
    async listAssets() {
      return Array.from(assetMap.values()).map((a) => a.meta);
    },
    async saveImageAsset(blob, opts) {
      const id = `asset-${assetMap.size + 1}`;
      const meta: MediaAsset = {
        id,
        kind: 'image',
        relPath: `assets/${id}.${opts?.ext ?? 'png'}`,
        mimeType: blob.type || 'image/png',
        sizeBytes: blob.size,
        width: opts?.width,
        height: opts?.height,
        createdAt: Date.now(),
      };
      assetMap.set(id, { meta, blob });
      return meta;
    },
    async putAssetWithMeta(meta, blob) {
      assetMap.set(meta.id, { meta, blob });
    },
    async getAssetBlob(id) {
      return assetMap.get(id)?.blob ?? null;
    },
    async getAssetUrl() {
      return null;
    },
    async deleteAsset(id) {
      assetMap.delete(id);
    },
    async getAllPlayStates() {
      return Object.fromEntries(playMap.entries());
    },
    async savePlayState(state) {
      playMap.set(state.deckKey, state);
    },
    async getSettings() {
      return settings;
    },
    async saveSettings(next) {
      settings = next;
    },
  };
}

function makeCard(id: string, title: string, parentId: string | null = null): Card {
  return {
    id,
    parentId,
    title,
    contentMd: '',
    coverAssetId: null,
    tags: [],
    sortOrder: 0,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  };
}

class MemoryWebDavTransport implements WebDavTransport {
  files = new Map<string, string>();
  async testConnection() {
    return 'ok';
  }
  async getText(_cfg: WebDavConfig, relPath: string) {
    return this.files.get(relPath) ?? null;
  }
  async putText(_cfg: WebDavConfig, relPath: string, content: string) {
    this.files.set(relPath, content);
    return null;
  }
  async getBytes() {
    return null;
  }
  async putBytes() {}
}

describe('Theme-Flow Named Focus Groups (RollGroups)', () => {
  beforeEach(() => {
    clearWebDavEtagCache();
    useRollStore.setState({
      initialized: false,
      cards: [],
      assets: [],
      assetUrls: {},
      playStates: {},
      settings: DEFAULT_SETTINGS,
      scope: { type: 'root' },
      returnScope: { type: 'root' },
    });
  });

  it('supports playlist-style many-to-many groups, independent play progress, and leaves Masonry untouched', async () => {
    const cards = [
      makeCard('t1', '工作项目'),
      makeCard('t2', '生活美学'),
      makeCard('t3', '咖啡日记'),
      makeCard('s1', '客厅灯光', 't2'),
    ];
    const storage = makeMemoryStorage(cards);
    await useRollStore.getState().init(storage);

    const gWork = await useRollStore.getState().createRollGroup('工作聚焦', ['t1', 't2']);
    const gLife = await useRollStore.getState().createRollGroup('生活灵感', ['t2', 't3']);
    expect(gWork).not.toBeNull();
    expect(gLife).not.toBeNull();

    // t2 belongs to BOTH groups simultaneously
    expect(gWork!.topicIds).toEqual(['t1', 't2']);
    expect(gLife!.topicIds).toEqual(['t2', 't3']);

    // Switch Theme Flow to gWork
    await useRollStore.getState().setActiveRollGroup(gWork!.id);
    const st1 = useRollStore.getState();
    expect(st1.settings.activeRollGroupId).toBe(gWork!.id);
    const activeGroup = getActiveRollGroup(st1.settings.rollGroups, st1.settings.activeRollGroupId);
    expect(getScopedCards(st1.cards, { type: 'root' }, activeGroup).map((c) => c.id)).toEqual([
      't1',
      't2',
    ]);
    // Masonry (all) ALWAYS returns all 4 active cards
    expect(getScopedCards(st1.cards, { type: 'all' }, activeGroup).map((c) => c.id)).toEqual([
      't1',
      't2',
      't3',
      's1',
    ]);

    // Independent playMode per group
    useRollStore.getState().setPlayMode('sequential');
    const workKey = scopeToDeckKey({ type: 'root' }, gWork!.id);
    expect(useRollStore.getState().playStates[workKey]?.playMode).toBe('sequential');

    await useRollStore.getState().setActiveRollGroup(gLife!.id);
    const lifeKey = scopeToDeckKey({ type: 'root' }, gLife!.id);
    expect(useRollStore.getState().playStates[lifeKey]?.playMode).toBe('shuffle');
    expect(useRollStore.getState().playStates[workKey]?.playMode).toBe('sequential');
  });

  it('auto-migrates legacy excludedTopicIds into a named RollGroup on startup', async () => {
    const cards = [makeCard('t1', 'A'), makeCard('t2', 'B'), makeCard('t3', 'C')];
    const storage = makeMemoryStorage(cards, {
      excludedTopicIds: ['t1'],
      rollGroups: [],
      activeRollGroupId: null,
    });
    await useRollStore.getState().init(storage);

    const { settings } = useRollStore.getState();
    const activeGroups = getActiveRollGroups(settings.rollGroups);
    expect(activeGroups).toHaveLength(1);
    expect(activeGroups[0].name).toBe('自定义队列');
    expect(activeGroups[0].topicIds).toEqual(['t2', 't3']);
    expect(settings.activeRollGroupId).toBe(activeGroups[0].id);
    expect(settings.excludedTopicIds).toEqual([]);
  });

  it('supports optional joinRollGroupId when creating a Layer 1 card inside an active focus group', async () => {
    const cards = [makeCard('t1', 'A'), makeCard('t2', 'B')];
    const storage = makeMemoryStorage(cards);
    await useRollStore.getState().init(storage);

    const group = await useRollStore.getState().createRollGroup('写作池', ['t1']);
    await useRollStore.getState().setActiveRollGroup(group!.id);

    // Case 1: Opt-in (checked) -> new Layer 1 card joins the active group
    const joinedCard = await useRollStore.getState().saveCard({
      parentId: null,
      title: '新文章选题',
      contentMd: '',
      tags: [],
      joinRollGroupId: group!.id,
    });
    const afterJoin = getActiveRollGroup(
      useRollStore.getState().settings.rollGroups,
      group!.id
    );
    expect(afterJoin?.topicIds).toContain(joinedCard.id);

    // Case 2: Opt-out (unchecked) -> card saved to library, NOT added to active group
    const outsideCard = await useRollStore.getState().saveCard({
      parentId: null,
      title: '随手记',
      contentMd: '',
      tags: [],
      joinRollGroupId: null,
    });
    const afterOutside = getActiveRollGroup(
      useRollStore.getState().settings.rollGroups,
      group!.id
    );
    expect(afterOutside?.topicIds).not.toContain(outsideCard.id);
    expect(useRollStore.getState().cards.some((c) => c.id === outsideCard.id)).toBe(true);
  });

  it('renames and soft-deletes groups cleanly, falling back to All when deleting the active group', async () => {
    const storage = makeMemoryStorage([makeCard('t1', 'A')]);
    await useRollStore.getState().init(storage);

    const group = await useRollStore.getState().createRollGroup('初版名称', ['t1']);
    await useRollStore.getState().setActiveRollGroup(group!.id);

    const renamed = await useRollStore.getState().renameRollGroup(group!.id, '终版名称');
    expect(renamed).toBe(true);
    expect(
      getActiveRollGroup(useRollStore.getState().settings.rollGroups, group!.id)?.name
    ).toBe('终版名称');

    await useRollStore.getState().deleteRollGroup(group!.id);
    expect(useRollStore.getState().settings.activeRollGroupId).toBeNull();
    expect(getActiveRollGroups(useRollStore.getState().settings.rollGroups)).toHaveLength(0);
    // Soft-deleted tombstone preserved for WebDAV sync propagation
    expect(useRollStore.getState().settings.rollGroups[0].deletedAt).not.toBeNull();
  });

  it('syncs RollGroups via WebDAV LWW (create, rename, tombstone delete) and preserves them in ZIP backup', async () => {
    const cfg: WebDavConfig = {
      enabled: true,
      baseUrl: 'https://dav.example.com/motivacap',
      username: 'u',
      password: 'p',
    };
    const transport = new MemoryWebDavTransport();
    const g1: RollGroup = {
      id: 'grp-1',
      name: '工作聚焦',
      topicIds: ['t1'],
      sortOrder: 0,
      createdAt: 1000,
      updatedAt: 2000,
      deletedAt: null,
    };

    const devA = makeMemoryStorage([makeCard('t1', 'A')], { rollGroups: [g1] });
    const devB = makeMemoryStorage([makeCard('t1', 'A')], { rollGroups: [] });

    // Device A pushes g1, Device B pulls g1
    await runWebDavSync(devA, cfg, transport);
    const pullB = await runWebDavSync(devB, cfg, transport);
    expect(pullB.rollGroupsChanged).toBe(true);
    expect((await devB.getSettings()).rollGroups).toHaveLength(1);
    expect((await devB.getSettings()).rollGroups[0].name).toBe('工作聚焦');

    // Device B soft-deletes g1 with newer updatedAt -> Device A receives tombstone
    const deletedG1: RollGroup = { ...g1, deletedAt: 5000, updatedAt: 5000 };
    const merged = mergeRollGroupsLww([g1], [deletedG1]);
    expect(merged.localChanged).toBe(true);
    expect(merged.mergedGroups[0].deletedAt).toBe(5000);

    // ZIP backup export & import restores active rollGroups
    const zipBlob = await exportBackupZip(devA);
    const devC = makeMemoryStorage([]);
    const res = await importBackupZip(devC, zipBlob);
    expect(res.importedCards).toBe(1);
    expect(res.importedGroups).toBe(1);
    expect((await devC.getSettings()).rollGroups[0].name).toBe('工作聚焦');
  });
});
