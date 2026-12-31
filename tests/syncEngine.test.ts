import { describe, expect, it, vi } from 'vitest';
import type { Card, MediaAsset, WebDavConfig } from '@/types';
import type { StorageAdapter } from '@/storage/StorageAdapter';
import type { WebDavTransport } from '@/core/webdavClient';
import { clearWebDavEtagCache, mergeCardsLww, mergeGraphStateLww, runWebDavSync } from '@/core/syncEngine';
import { WebStorageAdapter } from '@/storage/webAdapter';
import { seedStarterDataIfEmpty } from '@/storage/seedData';

class InMemoryWebDavServer implements WebDavTransport {
  readonly texts = new Map<string, string>();
  readonly binaries = new Map<string, Uint8Array>();
  uploadBinaryCount = 0;
  downloadBinaryCount = 0;

  async testConnection(_config: WebDavConfig): Promise<string> {
    return 'ok';
  }
  async getText(_config: WebDavConfig, relPath: string): Promise<string | null> {
    return this.texts.get(relPath) ?? null;
  }
  async putText(_config: WebDavConfig, relPath: string, content: string): Promise<void> {
    this.texts.set(relPath, content);
  }
  async getBytes(_config: WebDavConfig, relPath: string): Promise<Uint8Array | null> {
    const found = this.binaries.get(relPath);
    if (!found) return null;
    this.downloadBinaryCount += 1;
    return found.slice();
  }
  async putBytes(_config: WebDavConfig, relPath: string, bytes: Uint8Array): Promise<void> {
    this.uploadBinaryCount += 1;
    this.binaries.set(relPath, bytes.slice());
  }
}

const TEST_CONFIG: WebDavConfig = {
  enabled: true,
  baseUrl: 'https://dav.example.com/dav/Rollidea',
  username: 'tester',
  password: 'secret-app-password',
};

function makeCard(partial: Partial<Card> & { id: string; title: string }): Card {
  return {
    parentId: null,
    contentMd: '',
    coverAssetId: null,
    tags: [],
    sortOrder: 0,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    ...partial,
  };
}

describe('syncEngine (WebDAV LWW + incremental assets)', () => {
  it('merges cards with pure Last-Write-Wins and propagates soft-deletes', () => {
    const local = [
      makeCard({ id: 'c1', title: 'Local Newer', updatedAt: 3000 }),
      makeCard({ id: 'c2', title: 'Local Older', updatedAt: 1000 }),
      makeCard({ id: 'c3', title: 'Local Only', updatedAt: 2000 }),
    ];
    const remote = [
      makeCard({ id: 'c1', title: 'Remote Older', updatedAt: 2000 }),
      makeCard({ id: 'c2', title: 'Remote Deleted', updatedAt: 4000, deletedAt: 4000 }),
      makeCard({ id: 'c4', title: 'Remote Only', updatedAt: 2500 }),
    ];

    const res = mergeCardsLww(local, remote);
    const byId = new Map(res.mergedCards.map((c) => [c.id, c]));

    expect(byId.get('c1')?.title).toBe('Local Newer');
    expect(byId.get('c2')?.deletedAt).toBe(4000);
    expect(byId.get('c3')?.title).toBe('Local Only');
    expect(byId.get('c4')?.title).toBe('Remote Only');
    expect(res.remoteChanged).toBe(true);
  });

  it('merges bidirectional links, canvas positions, and zones via pure LWW and migrates legacy remote parentId', async () => {
    const mergedGraph = mergeGraphStateLww(
      {
        links: [{ id: 'a::b', sourceId: 'a', targetId: 'b', createdAt: 1000, updatedAt: 2000, deletedAt: null }],
        canvasPositions: [{ cardId: 'a', x: 100, y: 200, updatedAt: 3000 }],
        canvasZones: [{ id: 'z1', title: 'Local Zone', x: 0, y: 0, width: 400, height: 300, tone: 'accent', createdAt: 1000, updatedAt: 4000, deletedAt: null }],
      },
      {
        links: [{ id: 'a::b', sourceId: 'a', targetId: 'b', createdAt: 1000, updatedAt: 5000, deletedAt: 5000 }],
        canvasPositions: [{ cardId: 'a', x: 300, y: 400, updatedAt: 1500 }],
        canvasZones: [{ id: 'z1', title: 'Old Remote Zone', x: 0, y: 0, width: 400, height: 300, tone: 'neutral', createdAt: 1000, updatedAt: 2000, deletedAt: null }],
      }
    );

    expect(mergedGraph.mergedGraph.links[0].deletedAt).toBe(5000);
    expect(mergedGraph.mergedGraph.canvasPositions[0].x).toBe(100);
    expect(mergedGraph.mergedGraph.canvasZones[0].title).toBe('Local Zone');

    // Legacy v0.4.x remote manifest with parentId auto-migrates into flat cards + CardLinks on sync
    const server = new InMemoryWebDavServer();
    server.texts.set(
      'sync-manifest.json',
      JSON.stringify({
        version: 1,
        updatedAt: 5000,
        cards: [
          makeCard({ id: 'p1', title: '旧一级主题', updatedAt: 4000 }),
          makeCard({ id: 's1', parentId: 'p1', title: '旧二级子卡', updatedAt: 4500 }),
        ],
        assets: [],
      })
    );
    const dev = new WebStorageAdapter(`rollidea-legacy-sync-${Date.now()}`);
    await dev.init();
    const res = await runWebDavSync(dev, TEST_CONFIG, server);
    expect(res.pulledCards).toBe(2);
    const localCards = await dev.listCards();
    expect(localCards.every((c) => c.parentId === null)).toBe(true);
    const graph = await dev.getGraphState();
    expect(graph.links.some((l) => l.id === 'p1::s1' && l.deletedAt === null)).toBe(true);

    // Multi-device sequential upgrade safety:
    // Device A edits s1 and disconnects p1::s1 after upgrading to v0.5.0
    await dev.upsertCard(makeCard({ id: 's1', title: '设备A新标题', updatedAt: 12000 }));
    await dev.saveGraphState({
      ...graph,
      links: graph.links.map((l) =>
        l.id === 'p1::s1' ? { ...l, updatedAt: 12000, deletedAt: 12000 } : l
      ),
    });
    await runWebDavSync(dev, TEST_CONFIG, server);

    // Device B still had stale v0.4.2 local DB and upgrades later at t = 15000
    const devB = new WebStorageAdapter(`rollidea-legacy-sync-b-${Date.now()}`);
    await devB.init();
    await devB.upsertCard(makeCard({ id: 'p1', title: '旧一级主题', updatedAt: 4000 }));
    await devB.upsertCard(makeCard({ id: 's1', parentId: 'p1', title: '旧二级子卡', updatedAt: 4500 }));

    // Simulate Device B local migration on startup (preserving historical timestamps)
    const { migrateLegacyParentChildToLinks } = await import('@/core/treeRules');
    const devBMigrated = migrateLegacyParentChildToLinks(await devB.listCards(), [], 15000);
    await Promise.all(devBMigrated.cards.map((c) => devB.upsertCard(c)));
    await devB.saveGraphState({
      links: devBMigrated.links,
      canvasPositions: [],
      canvasZones: [],
    });

    await runWebDavSync(devB, TEST_CONFIG, server);
    const devBCards = await devB.listCards();
    const devBS1 = devBCards.find((c) => c.id === 's1');
    const devBGraph = await devB.getGraphState();
    expect(devBS1?.title).toBe('设备A新标题');
    expect(devBGraph.links.find((l) => l.id === 'p1::s1')?.deletedAt).toBe(12000);
  });

  it('syncs cards + images incrementally between Device A and fresh Device B without duplicating starter cards', async () => {
    const server = new InMemoryWebDavServer();

    // Device A (e.g. macOS) creates a real card with an image
    const deviceA = new WebStorageAdapter(`rollidea-sync-a-${Date.now()}`);
    await deviceA.init();
    const imgAsset = await deviceA.saveImageAsset(new Blob(['PNGDATA123'], { type: 'image/png' }), {
      ext: 'png',
    });
    const userCard = makeCard({
      id: 'USER_CARD_1',
      title: '跨端同步测试灵感',
      contentMd: `![配图](rollidea://asset/${imgAsset.id})\n\n来自 macOS`,
      coverAssetId: imgAsset.id,
      tags: ['同步'],
      createdAt: 5000,
      updatedAt: 6000,
    });
    await deviceA.upsertCard(userCard);

    const pushRes = await runWebDavSync(deviceA, TEST_CONFIG, server);
    expect(pushRes.pushedCards).toBe(1);
    expect(pushRes.uploadedAssets).toBe(1);
    expect(server.uploadBinaryCount).toBe(1);

    // Second sync on Device A without changes -> ZERO image re-uploads
    const noopRes = await runWebDavSync(deviceA, TEST_CONFIG, server);
    expect(noopRes.uploadedAssets).toBe(0);
    expect(server.uploadBinaryCount).toBe(1);

    // Fresh Device B (e.g. Android) starts with untouched starter seed cards
    const deviceB = new WebStorageAdapter(`rollidea-sync-b-${Date.now()}`);
    await deviceB.init();
    await seedStarterDataIfEmpty(deviceB);
    expect((await deviceB.listCards()).length).toBeGreaterThan(5);

    // Device B syncs -> adopts Device A's library cleanly (no duplicate starter cards) and downloads the image
    const pullRes = await runWebDavSync(deviceB, TEST_CONFIG, server);
    expect(pullRes.pulledCards).toBe(1);
    expect(pullRes.downloadedAssets).toBe(1);

    const bCards = await deviceB.listCards();
    expect(bCards.map((c) => c.id)).toEqual(['USER_CARD_1']);
    const bImg = await deviceB.getAssetBlob(imgAsset.id);
    expect(bImg).not.toBeNull();
    expect(bImg!.size).toBe(10);

    // Device B edits the card -> pushes update -> Device A pulls it cleanly
    await deviceB.upsertCard({
      ...userCard,
      title: '跨端同步测试灵感（手机修改版）',
      updatedAt: 9000,
    });
    await runWebDavSync(deviceB, TEST_CONFIG, server);
    await runWebDavSync(deviceA, TEST_CONFIG, server);

    const aCardsAfter = await deviceA.listCards();
    expect(aCardsAfter[0].title).toBe('跨端同步测试灵感（手机修改版）');
    // Image was already cached on both devices -> still only 1 upload & 1 download total!
    expect(server.uploadBinaryCount).toBe(1);
    expect(server.downloadBinaryCount).toBe(1);
  });

  it('short-circuits unchanged foreground pulls via ETag 304 and bypasses 304 on local edits', async () => {
    clearWebDavEtagCache();
    let etagCounter = 0;
    let currentEtag: string | null = null;
    let textPayload: string | null = null;
    let fullGetCount = 0;
    let notModifiedCount = 0;

    const conditionalTransport: WebDavTransport = {
      async testConnection() {
        return 'ok';
      },
      async getText() {
        return textPayload;
      },
      async getTextConditional(_cfg, _relPath, ifNoneMatch) {
        if (ifNoneMatch && currentEtag && ifNoneMatch === currentEtag) {
          notModifiedCount += 1;
          return { notModified: true, text: null, etag: currentEtag };
        }
        fullGetCount += 1;
        return { notModified: false, text: textPayload, etag: currentEtag };
      },
      async putText(_cfg, _relPath, content) {
        textPayload = content;
        etagCounter += 1;
        currentEtag = `"v${etagCounter}"`;
        return currentEtag;
      },
      async getBytes() {
        return null;
      },
      async putBytes() {},
    };

    const cfg: WebDavConfig = {
      ...TEST_CONFIG,
      baseUrl: `https://dav.example.com/dav/etag-${Date.now()}`,
    };
    const storage = new WebStorageAdapter(`rollidea-etag-${Date.now()}`);
    await storage.init();
    const card = makeCard({ id: 'ETAG_1', title: '初始卡片', updatedAt: 5000 });
    await storage.upsertCard(card);

    // First sync pushes compact JSON and caches ETag
    const first = await runWebDavSync(storage, cfg, conditionalTransport);
    expect(first.pushedCards).toBe(1);
    expect(textPayload).not.toContain('\n'); // compact JSON

    // Second sync with zero local or remote changes hits 304 Not Modified
    const second = await runWebDavSync(storage, cfg, conditionalTransport);
    expect(second.pulledCards).toBe(0);
    expect(second.pushedCards).toBe(0);
    expect(notModifiedCount).toBe(1);
    expect(fullGetCount).toBe(1);

    // Local edit invalidates local fingerprint -> bypasses 304 and pushes change
    await storage.upsertCard({ ...card, title: '本地已修改', updatedAt: 6000 });
    const third = await runWebDavSync(storage, cfg, conditionalTransport);
    expect(third.pushedCards).toBe(1);
    expect(fullGetCount).toBe(2);
    expect(textPayload).toContain('本地已修改');
  });

  it('uses zero-IPC direct asset transfer when transport and storage support it', async () => {
    clearWebDavEtagCache();
    let directUploads = 0;
    let directDownloads = 0;
    let base64Fallbacks = 0;
    let metaOnlyCalls = 0;
    let remoteManifestJson: string | null = null;

    const directTransport: WebDavTransport = {
      async testConnection() {
        return 'ok';
      },
      async getText() {
        return remoteManifestJson;
      },
      async putText(_cfg, _relPath, content) {
        remoteManifestJson = content;
        return '"direct-1"';
      },
      async getBytes() {
        base64Fallbacks += 1;
        return null;
      },
      async putBytes() {
        base64Fallbacks += 1;
      },
      async uploadAssetDirectFromAppData() {
        directUploads += 1;
        return true;
      },
      async downloadAssetDirectToAppData() {
        directDownloads += 1;
        return true;
      },
    };

    const devA = new WebStorageAdapter(`direct-a-${Date.now()}`);
    await devA.init();
    const img = await devA.saveImageAsset(new Blob(['abc'], { type: 'image/png' }), { ext: 'png' });
    await devA.upsertCard(
      makeCard({
        id: 'DIRECT_CARD',
        title: '直传图卡',
        contentMd: `![x](rollidea://asset/${img.id})`,
        coverAssetId: img.id,
        updatedAt: 5000,
      })
    );

    const cfg: WebDavConfig = {
      ...TEST_CONFIG,
      baseUrl: `https://dav.example.com/dav/direct-${Date.now()}`,
    };
    const resA = await runWebDavSync(devA, cfg, directTransport);
    expect(resA.uploadedAssets).toBe(1);
    expect(directUploads).toBe(1);
    expect(base64Fallbacks).toBe(0);

    // Device B with putAssetMetaOnly downloads directly without getBytes/putAssetWithMeta
    const devB: StorageAdapter = new WebStorageAdapter(`direct-b-${Date.now()}`);
    await devB.init();
    devB.putAssetMetaOnly = async (asset: MediaAsset) => {
      metaOnlyCalls += 1;
      await devB.putAssetWithMeta(asset, new Blob(['ok'], { type: asset.mimeType }));
    };

    const resB = await runWebDavSync(devB, cfg, directTransport);
    expect(resB.downloadedAssets).toBe(1);
    expect(resB.localChanged).toBe(true);
    expect(directDownloads).toBe(1);
    expect(metaOnlyCalls).toBe(1);
    expect(base64Fallbacks).toBe(0);
  });

  it('reuses in-memory cards/assets snapshot and reports localChanged=false on 304/push-only syncs', async () => {
    clearWebDavEtagCache();
    let etag: string | null = null;
    let payload: string | null = null;

    const transport: WebDavTransport = {
      async testConnection() {
        return 'ok';
      },
      async getText() {
        return payload;
      },
      async getTextConditional(_cfg, _relPath, ifNoneMatch) {
        if (ifNoneMatch && etag && ifNoneMatch === etag) {
          return { notModified: true, text: null, etag };
        }
        return { notModified: false, text: payload, etag };
      },
      async putText(_cfg, _relPath, content) {
        payload = content;
        etag = '"mem-etag-1"';
        return etag;
      },
      async getBytes() {
        return null;
      },
      async putBytes() {},
    };

    const storage = new WebStorageAdapter(`mem-reuse-${Date.now()}`);
    await storage.init();
    const card = makeCard({ id: 'MEM_1', title: '内存态卡片', updatedAt: 5000 });
    await storage.upsertCard(card);

    const listCardsSpy = vi.spyOn(storage, 'listCards');
    const listAssetsSpy = vi.spyOn(storage, 'listAssets');

    const cfg: WebDavConfig = {
      ...TEST_CONFIG,
      baseUrl: `https://dav.example.com/dav/mem-${Date.now()}`,
    };

    // Push-only sync reusing in-memory arrays -> 0 SQLite listCards/listAssets calls & localChanged=false
    const push = await runWebDavSync(storage, cfg, transport, {
      localCards: [card],
      localAssets: [],
    });
    expect(push.pushedCards).toBe(1);
    expect(push.localChanged).toBe(false);
    expect(listCardsSpy).not.toHaveBeenCalled();
    expect(listAssetsSpy).not.toHaveBeenCalled();

    // Subsequent 304 Not Modified -> still 0 SQLite reads & localChanged=false
    const cached304 = await runWebDavSync(storage, cfg, transport, {
      localCards: [card],
      localAssets: [],
    });
    expect(cached304.pulledCards).toBe(0);
    expect(cached304.localChanged).toBe(false);
    expect(listCardsSpy).not.toHaveBeenCalled();
    expect(listAssetsSpy).not.toHaveBeenCalled();
  });
});
