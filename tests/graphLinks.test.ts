import { beforeEach, describe, expect, it } from 'vitest';
import type { AppSettings, Card, DeckPlayState, GraphState, MediaAsset } from '@/types';
import { DEFAULT_GRAPH_STATE, DEFAULT_SETTINGS, type StorageAdapter } from '@/storage/StorageAdapter';
import { useRollStore } from '@/store/useRollStore';
import { getLinkedNeighbors } from '@/core/treeRules';

function makeMemoryStorage(initialCards: Card[], initialGraph?: GraphState): StorageAdapter {
  const cardMap = new Map<string, Card>(initialCards.map((c) => [c.id, c]));
  const assetMap = new Map<string, { meta: MediaAsset; blob: Blob }>();
  const playMap = new Map<string, DeckPlayState>();
  let settings: AppSettings = { ...DEFAULT_SETTINGS };
  let graphState: GraphState = initialGraph ?? { ...DEFAULT_GRAPH_STATE };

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
    async getGraphState() {
      return graphState;
    },
    async saveGraphState(next) {
      graphState = next;
    },
  };
}

function makeCard(id: string, title: string, partial?: Partial<Card>): Card {
  return {
    id,
    parentId: null,
    title,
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

describe('v0.5.0 Bidirectional Links, Roaming Trail & Thinking Canvas Store Actions', () => {
  beforeEach(() => {
    useRollStore.setState({
      initialized: false,
      cards: [],
      links: [],
      canvasPositions: [],
      canvasZones: [],
      assets: [],
      assetUrls: {},
      playStates: {},
      settings: DEFAULT_SETTINGS,
      scope: { type: 'root' },
      returnScope: { type: 'root' },
      linkTrail: [],
      roamingCardId: null,
      canvasFilter: { type: 'none' },
      canvasFocusCardId: null,
    });
  });

  it('auto-migrates legacy parentId cards into bidirectional links on init()', async () => {
    const storage = makeMemoryStorage([
      makeCard('p1', '相机项目'),
      makeCard('s1', '颗粒算法', { parentId: 'p1' }),
    ]);
    await useRollStore.getState().init(storage);

    const state = useRollStore.getState();
    expect(state.cards.every((c) => c.parentId === null)).toBe(true);
    expect(getLinkedNeighbors(state.cards, state.links, 'p1').map((n) => n.card.id)).toEqual(['s1']);
    expect(getLinkedNeighbors(state.cards, state.links, 's1').map((n) => n.card.id)).toEqual(['p1']);
  });

  it('connects, disconnects (including wiki-links), and supports undo via Toast action', async () => {
    const storage = makeMemoryStorage([
      makeCard('a', '卡片 A', { contentMd: '参考 [[卡片 B]]' }),
      makeCard('b', '卡片 B'),
      makeCard('c', '卡片 C'),
    ]);
    await useRollStore.getState().init(storage);

    // Connect A <-> C structurally
    await useRollStore.getState().connectCards('a', 'c');
    expect(
      getLinkedNeighbors(useRollStore.getState().cards, useRollStore.getState().links, 'a').map(
        (n) => n.card.id
      )
    ).toEqual(['c', 'b']);

    // Disconnect A <-> B (strips wiki-link from body Markdown too!)
    await useRollStore.getState().disconnectCards('a', 'b');
    const afterDisconnect = useRollStore.getState();
    expect(afterDisconnect.cards.find((c) => c.id === 'a')?.contentMd).toBe('参考 卡片 B');
    expect(getLinkedNeighbors(afterDisconnect.cards, afterDisconnect.links, 'a').map((n) => n.card.id)).toEqual([
      'c',
    ]);
    // Undo toast restores link
    expect(afterDisconnect.toast?.action?.label).toBe('撤销');
    await afterDisconnect.toast!.action!.onClick();
    expect(
      getLinkedNeighbors(useRollStore.getState().cards, useRollStore.getState().links, 'a').map(
        (n) => n.card.id
      )
    ).toContain('b');
  });

  it('roams multi-hop across linked cards (even outside active RollGroup) and pops back cleanly', async () => {
    const storage = makeMemoryStorage([
      makeCard('a', '起点卡'),
      makeCard('b', '中继卡'),
      makeCard('c', '远端卡'),
    ]);
    await useRollStore.getState().init(storage);
    await useRollStore.getState().connectCards('a', 'b');
    await useRollStore.getState().connectCards('b', 'c');

    // Put only card A in active focus group
    const grp = await useRollStore.getState().createRollGroup('聚焦', ['a']);
    await useRollStore.getState().setActiveRollGroup(grp!.id);

    // Roam A -> B -> C without dropping the focus group
    useRollStore.getState().roamToLinkedCard('a', 'b');
    expect(useRollStore.getState().roamingCardId).toBe('b');
    expect(useRollStore.getState().linkTrail).toEqual(['a']);

    useRollStore.getState().roamToLinkedCard('b', 'c');
    expect(useRollStore.getState().roamingCardId).toBe('c');
    expect(useRollStore.getState().linkTrail).toEqual(['a', 'b']);

    // Pop back C -> B -> A (handleBackAction pops trail first!)
    expect(useRollStore.getState().handleBackAction()).toBe(true);
    expect(useRollStore.getState().roamingCardId).toBe('b');
    expect(useRollStore.getState().linkTrail).toEqual(['a']);

    expect(useRollStore.getState().handleBackAction()).toBe(true);
    expect(useRollStore.getState().roamingCardId).toBeNull();
    expect(useRollStore.getState().linkTrail).toEqual([]);
    expect(useRollStore.getState().settings.activeRollGroupId).toBe(grp!.id);
  });

  it('creates/moves/deletes visual zones (preserving cards inside) and auto-arranges with undo', async () => {
    const storage = makeMemoryStorage([
      makeCard('a', '卡片 A'),
      makeCard('b', '卡片 B'),
    ]);
    await useRollStore.getState().init(storage);
    await useRollStore.getState().setCanvasPositions([
      { cardId: 'a', x: 100, y: 120 },
      { cardId: 'b', x: 380, y: 120 },
    ]);

    const zone = await useRollStore.getState().createCanvasZone({
      title: '核心构想',
      x: 60,
      y: 60,
      width: 580,
      height: 360,
      tone: 'accent',
    });
    expect(zone).not.toBeNull();
    expect(useRollStore.getState().canvasZones).toHaveLength(1);

    // Drag zone + carry cards atomically
    await useRollStore.getState().updateCanvasZone(zone!.id, { x: 160, y: 160 }, [
      { cardId: 'a', x: 200, y: 220 },
      { cardId: 'b', x: 480, y: 220 },
    ]);
    expect(useRollStore.getState().canvasZones[0].x).toBe(160);
    expect(useRollStore.getState().canvasPositions.find((p) => p.cardId === 'a')?.x).toBe(200);

    // Delete zone -> cards remain untouched, and undo restores zone
    await useRollStore.getState().deleteCanvasZone(zone!.id);
    expect(useRollStore.getState().canvasZones[0].deletedAt).not.toBeNull();
    expect(useRollStore.getState().cards.every((c) => c.deletedAt === null)).toBe(true);
    await useRollStore.getState().restoreCanvasZone(zone!.id);
    expect(useRollStore.getState().canvasZones[0].deletedAt).toBeNull();

    // Auto-arrange + undo restores exact prior coordinates
    await useRollStore.getState().connectCards('a', 'b');
    await useRollStore.getState().autoArrangeCanvas();
    const undoAction = useRollStore.getState().toast?.action;
    expect(undoAction?.label).toBe('撤销');
    await undoAction!.onClick();
    expect(useRollStore.getState().canvasPositions.find((p) => p.cardId === 'a')?.x).toBe(200);
  });
});
