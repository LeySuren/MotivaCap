import { describe, expect, it, vi } from 'vitest';
import type { MediaAsset } from '@/types';
import { getCardSummary } from '@/core/treeRules';
import type { StorageAdapter } from '@/storage/StorageAdapter';
import { WebStorageAdapter } from '@/storage/webAdapter';
import { flushPendingPlaySaves, resolveAssetUrlSync, useRollStore } from '@/store/useRollStore';

function makeAsset(id: string): MediaAsset {
  return {
    id,
    kind: 'image',
    relPath: `assets/${id}.png`,
    mimeType: 'image/png',
    sizeBytes: 4,
    createdAt: Date.now(),
  };
}

describe('lazy image asset loading & LRU cache', () => {
  it('does not eagerly load asset URLs and reads listCards() only once on returning cold start', async () => {
    const adapter = new WebStorageAdapter(`lazy-assets-init-${Date.now()}`);
    await adapter.init();
    await adapter.upsertCard({
      id: 'existing-card-1',
      parentId: null,
      title: '已有卡片',
      contentMd: '',
      coverAssetId: null,
      tags: [],
      sortOrder: 0,
      createdAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    });
    await adapter.putAssetWithMeta(makeAsset('img-1'), new Blob(['test'], { type: 'image/png' }));
    await adapter.putAssetWithMeta(makeAsset('img-2'), new Blob(['test'], { type: 'image/png' }));

    const getAssetUrlSpy = vi.spyOn(adapter, 'getAssetUrl');
    const listCardsSpy = vi.spyOn(adapter, 'listCards');

    await useRollStore.getState().init(adapter);

    expect(getAssetUrlSpy).not.toHaveBeenCalled();
    expect(listCardsSpy).toHaveBeenCalledTimes(1);
    expect(useRollStore.getState().assets.length).toBeGreaterThanOrEqual(2);
    expect(useRollStore.getState().assetUrls).toEqual({});
  });

  it('deduplicates concurrent ensureAssetUrl requests and evicts oldest URLs past LRU cap', async () => {
    const adapter = new WebStorageAdapter(`lazy-assets-lru-${Date.now()}`);
    await adapter.init();

    const total = 65;
    for (let i = 0; i < total; i++) {
      await adapter.putAssetWithMeta(
        makeAsset(`img-${i}`),
        new Blob([`data-${i}`], { type: 'image/png' })
      );
    }

    let counter = 0;
    const getAssetUrlSpy = vi.spyOn(adapter, 'getAssetUrl').mockImplementation(async (id) => {
      counter += 1;
      return `blob:mock/${id}/${counter}`;
    });
    const revokeSpy = vi.spyOn(adapter, 'revokeAssetUrl');

    await useRollStore.getState().init(adapter);

    // Concurrent calls for the same asset should only trigger one storage read
    const [u1, u2, u3] = await Promise.all([
      useRollStore.getState().ensureAssetUrl('img-0'),
      useRollStore.getState().ensureAssetUrl('img-0'),
      useRollStore.getState().ensureAssetUrl('img-0'),
    ]);
    expect(u1).toBe(u2);
    expect(u2).toBe(u3);
    expect(getAssetUrlSpy).toHaveBeenCalledTimes(1);

    // Load 64 more unique assets -> cache cap (60) should evict the 5 oldest entries
    for (let i = 1; i < total; i++) {
      await useRollStore.getState().ensureAssetUrl(`img-${i}`);
    }

    const cachedKeys = Object.keys(useRollStore.getState().assetUrls);
    expect(cachedKeys.length).toBe(60);
    expect(useRollStore.getState().assetUrls['img-0']).toBeUndefined();
    expect(useRollStore.getState().assetUrls['img-4']).toBeUndefined();
    expect(useRollStore.getState().assetUrls['img-5']).toBeDefined();
    expect(useRollStore.getState().assetUrls['img-64']).toBeDefined();
    expect(revokeSpy).toHaveBeenCalledTimes(5);
    expect(revokeSpy).toHaveBeenCalledWith('img-0');
  });

  it('prunes orphan assets on permanent delete while preserving images still referenced in Trash', async () => {
    const adapter = new WebStorageAdapter(`orphan-gc-${Date.now()}`);
    await adapter.init();
    await adapter.putAssetWithMeta(makeAsset('img-keep'), new Blob(['k'], { type: 'image/png' }));
    await adapter.putAssetWithMeta(makeAsset('img-trash'), new Blob(['t'], { type: 'image/png' }));
    await adapter.putAssetWithMeta(makeAsset('img-orphan'), new Blob(['o'], { type: 'image/png' }));

    await adapter.upsertCard({
      id: 'card-active',
      parentId: null,
      title: '活跃卡',
      contentMd: '![a](rollidea://asset/img-keep)',
      coverAssetId: 'img-keep',
      tags: [],
      sortOrder: 0,
      createdAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    });
    await adapter.upsertCard({
      id: 'card-trashed',
      parentId: null,
      title: '回收站卡',
      contentMd: '![b](rollidea://asset/img-trash)',
      coverAssetId: 'img-trash',
      tags: [],
      sortOrder: 1,
      createdAt: 1000,
      updatedAt: 1000,
      deletedAt: 2000,
    });
    await adapter.upsertCard({
      id: 'card-doomed',
      parentId: null,
      title: '将彻底删除',
      contentMd: '![c](rollidea://asset/img-orphan)',
      coverAssetId: 'img-orphan',
      tags: [],
      sortOrder: 2,
      createdAt: 1000,
      updatedAt: 1000,
      deletedAt: 2000,
    });

    await useRollStore.getState().init(adapter);
    await useRollStore.getState().permanentlyDeleteCard('card-doomed');

    const remainingIds = (await adapter.listAssets()).map((a) => a.id).sort();
    expect(remainingIds).toEqual(['img-keep', 'img-trash']);
    expect(useRollStore.getState().assets.map((a) => a.id).sort()).toEqual([
      'img-keep',
      'img-trash',
    ]);
  });

  it('applies optimistic toggleTaskInCard immediately and rolls back on storage failure', async () => {
    const adapter = new WebStorageAdapter(`optimistic-task-${Date.now()}`);
    await adapter.init();
    await adapter.upsertCard({
      id: 'task-card',
      parentId: null,
      title: '待办卡',
      contentMd: '- [ ] 写代码',
      coverAssetId: null,
      tags: [],
      sortOrder: 0,
      createdAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    });

    await useRollStore.getState().init(adapter);

    let rejectWrite!: (err: Error) => void;
    vi.spyOn(adapter, 'upsertCard').mockImplementationOnce(
      () =>
        new Promise<void>((_res, rej) => {
          rejectWrite = rej;
        })
    );

    const pending = useRollStore.getState().toggleTaskInCard('task-card', 0);
    // Immediately flipped in memory BEFORE storage resolves
    expect(useRollStore.getState().cards.find((c) => c.id === 'task-card')?.contentMd).toBe(
      '- [x] 写代码'
    );

    // Storage fails -> rolls back cleanly
    rejectWrite(new Error('disk full'));
    await pending;
    expect(useRollStore.getState().cards.find((c) => c.id === 'task-card')?.contentMd).toBe(
      '- [ ] 写代码'
    );
  });

  it('resolves Tauri asset URLs synchronously via resolveAssetUrlSync without async IPC', async () => {
    const adapter: StorageAdapter = new WebStorageAdapter(`sync-url-${Date.now()}`);
    await adapter.init();
    adapter.getAssetUrlSync = (id: string) =>
      id === 'img-sync-1' ? 'asset://localhost/app/assets/img-sync-1.webp' : null;
    const asyncSpy = vi.spyOn(adapter, 'getAssetUrl');

    await useRollStore.getState().init(adapter);
    expect(resolveAssetUrlSync('img-sync-1')).toBe('asset://localhost/app/assets/img-sync-1.webp');
    expect(resolveAssetUrlSync('missing-id')).toBeUndefined();
    expect(asyncSpy).not.toHaveBeenCalled();
  });

  it('optimistically closes editor and inserts card on saveCard, rolling back on write failure', async () => {
    const adapter = new WebStorageAdapter(`optimistic-save-${Date.now()}`);
    await adapter.init();
    await useRollStore.getState().init(adapter);

    useRollStore.getState().openCreateEditor();
    expect(useRollStore.getState().editor.open).toBe(true);

    let rejectWrite!: (err: Error) => void;
    vi.spyOn(adapter, 'upsertCard').mockImplementationOnce(
      () =>
        new Promise<void>((_res, rej) => {
          rejectWrite = rej;
        })
    );

    const beforeCount = useRollStore.getState().cards.length;
    const savePromise = useRollStore.getState().saveCard({
      parentId: null,
      title: '乐观保存测试',
      contentMd: '纯文本段落',
      tags: ['性能'],
    });

    // Immediately closed & visible BEFORE storage write settles
    expect(useRollStore.getState().editor.open).toBe(false);
    expect(useRollStore.getState().cards.length).toBe(beforeCount + 1);
    expect(useRollStore.getState().cards.some((c) => c.title === '乐观保存测试')).toBe(true);

    // Storage fails -> rolls back cleanly and rejects
    rejectWrite(new Error('io error'));
    await expect(savePromise).rejects.toThrow('io error');
    expect(useRollStore.getState().cards.length).toBe(beforeCount);
    expect(useRollStore.getState().cards.some((c) => c.title === '乐观保存测试')).toBe(false);
  });

  it('prevents stale debounced playState timer from overwriting newer reshuffle state', async () => {
    const adapter = new WebStorageAdapter(`playstate-race-${Date.now()}`);
    await adapter.init();
    for (let i = 0; i < 4; i++) {
      await adapter.upsertCard({
        id: `race-card-${i}`,
        parentId: null,
        title: `卡片 ${i}`,
        contentMd: '',
        coverAssetId: null,
        tags: [],
        sortOrder: i,
        createdAt: 1000 + i,
        updatedAt: 1000 + i,
        deletedAt: null,
      });
    }
    await useRollStore.getState().init(adapter);
    flushPendingPlaySaves();

    const savePlaySpy = vi.spyOn(adapter, 'savePlayState');
    useRollStore.getState().nextCard();
    useRollStore.getState().reshuffleCurrentDeck();
    const expectedQueue = useRollStore.getState().playStates.root.queue;

    flushPendingPlaySaves();
    expect(savePlaySpy).toHaveBeenCalledTimes(1);
    expect(savePlaySpy.mock.calls[0][0].queue).toEqual(expectedQueue);
  });

  it('distinguishes plain-text excerpts from Markdown syntax in getCardSummary', () => {
    const plain = getCardSummary({
      id: 'p1',
      parentId: null,
      title: '纯文本',
      contentMd: '第一段灵感记录\n第二行补充说明\n\n第二段纯文字。',
      coverAssetId: null,
      tags: [],
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    });
    expect(plain.hasBody).toBe(true);
    expect(plain.hasMarkdownSyntax).toBe(false);

    const rich = getCardSummary({
      id: 'r1',
      parentId: null,
      title: '富文本',
      contentMd: '包含 **加粗** 或 - [ ] 待办',
      coverAssetId: null,
      tags: [],
      sortOrder: 1,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    });
    expect(rich.hasBody).toBe(true);
    expect(rich.hasMarkdownSyntax).toBe(true);
  });
});
