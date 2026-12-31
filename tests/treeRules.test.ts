import { describe, expect, it } from 'vitest';
import type { Card, CardLink, RollGroup } from '@/types';
import {
  extractAssetIdsFromMarkdown,
  extractWikiLinks,
  getAllTags,
  getGraphIndex,
  getLinkedNeighbors,
  getScopedCards,
  makeCanonicalLinkKey,
  migrateLegacyParentChildToLinks,
  removeWikiLinkFromMarkdown,
  resolveWikiLinkCard,
  searchCards,
} from '@/core/treeRules';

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

describe('treeRules (v0.5.0 flat model + bidirectional link graph)', () => {
  it('migrates legacy v0.4.x parentId cards losslessly into flat cards + canonical CardLinks', () => {
    const legacyCards: Card[] = [
      makeCard({ id: 'topic-a', title: '主题 A' }),
      makeCard({ id: 'sub-1', parentId: 'topic-a', title: '子卡 1' }),
      makeCard({ id: 'sub-2', parentId: 'topic-a', title: '子卡 2' }),
      makeCard({ id: 'orphan', parentId: 'missing-id', title: '孤儿卡' }),
    ];

    const res = migrateLegacyParentChildToLinks(legacyCards, [], 9000);
    expect(res.migratedCount).toBe(3);
    expect(res.cards.every((c) => c.parentId === null)).toBe(true);
    expect(res.links).toHaveLength(2);
    expect(res.links.map((l) => l.id).sort()).toEqual(['sub-1::topic-a', 'sub-2::topic-a']);

    // Idempotent on second run
    const second = migrateLegacyParentChildToLinks(res.cards, res.links, 9500);
    expect(second.migratedCount).toBe(0);
    expect(second.links).toHaveLength(2);
  });

  it('merges structured ID CardLinks and body [[wiki-links]] into a deduplicated bidirectional graph', () => {
    const cards: Card[] = [
      makeCard({ id: 'c1', title: '胶片相机', contentMd: '参考 [[客厅灯光]] 与 [[不存在的卡]]', sortOrder: 0 }),
      makeCard({ id: 'c2', title: '客厅灯光', contentMd: '', sortOrder: 1 }),
      makeCard({ id: 'c3', title: '颗粒算法', contentMd: '', sortOrder: 2 }),
      makeCard({ id: 'c4', title: '已删卡片', deletedAt: 2000 }),
    ];
    const links: CardLink[] = [
      { ...makeCanonicalLinkKey('c1', 'c3'), createdAt: 1000, updatedAt: 1000, deletedAt: null },
      { ...makeCanonicalLinkKey('c1', 'c2'), createdAt: 1000, updatedAt: 1000, deletedAt: null },
      // Soft-deleted link should be ignored
      { ...makeCanonicalLinkKey('c2', 'c3'), createdAt: 1000, updatedAt: 2000, deletedAt: 2000 },
      // Link to soft-deleted card should be ignored
      { ...makeCanonicalLinkKey('c1', 'c4'), createdAt: 1000, updatedAt: 1000, deletedAt: null },
    ];

    const graph = getGraphIndex(cards, links);
    expect(graph.edges).toHaveLength(2);
    expect(graph.edgesById.get('c1::c2')?.source).toBe('both');
    expect(graph.edgesById.get('c1::c3')?.source).toBe('structured');

    // Bidirectional symmetry: c2 sees c1 even though only c1 wrote [[客厅灯光]]
    expect(getLinkedNeighbors(cards, links, 'c1').map((n) => n.card.id)).toEqual(['c2', 'c3']);
    expect(getLinkedNeighbors(cards, links, 'c2').map((n) => n.card.id)).toEqual(['c1']);
    expect(getLinkedNeighbors(cards, links, 'c3').map((n) => n.card.id)).toEqual(['c1']);
  });

  it('strips targeted [[wiki-links]] cleanly while preserving surrounding prose and other links', () => {
    const target = makeCard({ id: 'c2', title: '客厅灯光' });
    const md = '参考 [[客厅灯光]] 和 [[客厅灯光|暖光方案]]，保留 [[胶片相机]]。';
    const cleaned = removeWikiLinkFromMarkdown(md, target);
    expect(cleaned).toBe('参考 客厅灯光 和 暖光方案，保留 [[胶片相机]]。');
  });

  it('filters scoped cards across root (with/without RollGroup), all, canvas, and tag scopes', () => {
    const c1 = makeCard({ id: 'c1', title: '卡1', tags: ['开发'], sortOrder: 0 });
    const c2 = makeCard({ id: 'c2', title: '卡2', tags: ['生活'], sortOrder: 1 });
    const c3 = makeCard({ id: 'c3', title: '卡3', tags: ['开发'], sortOrder: 2 });
    const del = makeCard({ id: 'd1', title: '已删', deletedAt: 5000 });
    const all = [c1, c2, c3, del];

    const focusGroup: RollGroup = {
      id: 'g1',
      name: '工作聚焦',
      topicIds: ['c1', 'c3'],
      sortOrder: 0,
      createdAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    };

    expect(getScopedCards(all, { type: 'root' }).map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
    expect(getScopedCards(all, { type: 'root' }, focusGroup).map((c) => c.id)).toEqual(['c1', 'c3']);
    expect(getScopedCards(all, { type: 'all' }, focusGroup).map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
    expect(getScopedCards(all, { type: 'canvas' }, focusGroup).map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
    expect(getScopedCards(all, { type: 'tag', tagName: '开发' }).map((c) => c.id)).toEqual(['c1', 'c3']);
  });

  it('extracts wiki-links, asset URIs, tags, and searches accurately', () => {
    const c1 = makeCard({
      id: 'c1',
      title: '胶片相机 App',
      contentMd: '参考 [[客厅改造计划|氛围光]] 与 ![图](rollidea://asset/01AAA) ![图2](rollidea://asset/01BBB)',
      tags: ['独立开发', '产品'],
    });
    const c2 = makeCard({ id: 'c2', title: '客厅改造计划', tags: ['产品'] });

    expect(extractWikiLinks(c1.contentMd)).toEqual([{ target: '客厅改造计划', alias: '氛围光' }]);
    expect(resolveWikiLinkCard([c1, c2], '客厅改造计划')?.id).toBe('c2');
    expect(extractAssetIdsFromMarkdown(c1.contentMd)).toEqual(['01AAA', '01BBB']);
    expect(getAllTags([c1, c2])).toEqual([
      { name: '产品', count: 2 },
      { name: '独立开发', count: 1 },
    ]);
    expect(searchCards([c1, c2], '氛围光').map((c) => c.id)).toEqual(['c1']);
  });
});
