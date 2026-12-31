import type { Card, CardLink, DeckScope, RollGroup } from '@/types';

const WIKI_LINK_REGEX = /\[\[([^[\]|]+?)(?:\|([^[\]]+?))?\]\]/g;
const ASSET_URI_REGEX = /rollidea:\/\/asset\/([A-Za-z0-9_-]+)/g;
const MD_IMAGE_REGEX = /!\[[^\]]*\]\([^)\s]+\)/g;
const MD_SYNTAX_REGEX =
  /(?:^|\n)\s*(?:#{1,6}\s|[-*+]\s|\d+\.\s|>|```|~~~|---|\*\*\*|___|\|)|[*_`~[\]<>\\]|==|https?:\/\/|www\./;
const EMPTY_CARDS: Card[] = [];
const EMPTY_NEIGHBORS: ResolvedLinkNeighbor[] = [];

export interface CardSummary {
  readonly hasBody: boolean;
  readonly hasImages: boolean;
  readonly hasMarkdownSyntax: boolean;
  readonly plainTextBody: string;
  readonly searchTextLower: string;
}

export interface CardIndex {
  readonly activeCards: Card[];
  readonly deletedCards: Card[];
  readonly activeById: Map<string, Card>;
  readonly activeByTitleLower: Map<string, Card>;
  /** In v0.5.0 flat model, all active cards are equal peers */
  readonly layer1Cards: Card[];
  readonly allTags: { name: string; count: number }[];
}

export type LinkSource = 'structured' | 'wiki' | 'both';

export interface ResolvedLinkEdge {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly source: LinkSource;
}

export interface ResolvedLinkNeighbor {
  readonly card: Card;
  readonly linkId: string;
  readonly source: LinkSource;
}

export interface GraphIndex {
  readonly activeLinks: CardLink[];
  readonly edges: ResolvedLinkEdge[];
  readonly edgesById: Map<string, ResolvedLinkEdge>;
  readonly neighborsByCardId: Map<string, ResolvedLinkNeighbor[]>;
}

const cardIndexCache = new WeakMap<readonly Card[], CardIndex>();
const cardSummaryCache = new WeakMap<Card, CardSummary>();
const groupTopicIdSetCache = new WeakMap<RollGroup, Set<string>>();
const scopedGroupCardsCache = new WeakMap<readonly Card[], WeakMap<RollGroup, Card[]>>();
const graphIndexCache = new WeakMap<readonly Card[], WeakMap<readonly CardLink[], GraphIndex>>();

function getGroupTopicIdSet(group: RollGroup): Set<string> {
  let set = groupTopicIdSetCache.get(group);
  if (!set) {
    set = new Set(group.topicIds);
    groupTopicIdSetCache.set(group, set);
  }
  return set;
}

/**
 * Canonical undirected link key so (A, B) and (B, A) always normalize to one unique edge.
 */
export function makeCanonicalLinkKey(
  aId: string,
  bId: string
): { id: string; sourceId: string; targetId: string } {
  const sourceId = aId < bId ? aId : bId;
  const targetId = aId < bId ? bId : aId;
  return {
    id: `${sourceId}::${targetId}`,
    sourceId,
    targetId,
  };
}

/**
 * Idempotent lossless migration from legacy v0.4.x parentId hierarchy -> v0.5.0 flat cards + CardLink edges.
 * - Any card with a non-null parentId pointing to an existing card gets a canonical bidirectional CardLink.
 * - All migrated cards have parentId reset to null without mutating body Markdown.
 */
export function migrateLegacyParentChildToLinks(
  cards: readonly Card[],
  existingLinks: readonly CardLink[],
  now = Date.now()
): { cards: Card[]; links: CardLink[]; migratedCount: number } {
  let hasLegacyParent = false;
  for (let i = 0; i < cards.length; i += 1) {
    if (cards[i].parentId !== null) {
      hasLegacyParent = true;
      break;
    }
  }
  if (!hasLegacyParent) {
    return {
      cards: cards as Card[],
      links: existingLinks as CardLink[],
      migratedCount: 0,
    };
  }

  const cardById = new Map(cards.map((c) => [c.id, c]));
  const linkMap = new Map(existingLinks.map((l) => [l.id, l]));
  let migratedCount = 0;

  const migratedCards = cards.map((card) => {
    if (card.parentId === null) return card;
    const parent = cardById.get(card.parentId);
    if (parent && parent.id !== card.id) {
      const { id, sourceId, targetId } = makeCanonicalLinkKey(parent.id, card.id);
      if (!linkMap.has(id)) {
        const createdTs = Math.max(card.createdAt || 1, parent.createdAt || 1);
        // Preserve deterministic historical timestamps (never wall-clock `now`) so a second
        // device upgrading from v0.4.x later cannot overwrite post-upgrade edits or link removals.
        const historicalUpdatedTs = Math.min(
          now,
          Math.max(card.updatedAt || createdTs, createdTs)
        );
        linkMap.set(id, {
          id,
          sourceId,
          targetId,
          createdAt: createdTs,
          updatedAt: historicalUpdatedTs,
          deletedAt: null,
        });
      }
    }
    migratedCount += 1;
    return {
      ...card,
      parentId: null,
    };
  });

  return {
    cards: migratedCards,
    links: Array.from(linkMap.values()),
    migratedCount,
  };
}

/**
 * Per-Card WeakMap memoized summary (hasBody, hasImages, lowercased search text).
 */
export function getCardSummary(card: Card): CardSummary {
  const cached = cardSummaryCache.get(card);
  if (cached) return cached;

  const plainTextBody = card.contentMd.replace(MD_IMAGE_REGEX, '').trim();
  const hasBody = plainTextBody.length > 0;
  const hasMarkdownSyntax = hasBody && MD_SYNTAX_REGEX.test(plainTextBody);
  const hasImages = Boolean(
    card.coverAssetId || card.contentMd.includes('rollidea://asset/')
  );
  const searchTextLower = `${card.title}\n${card.contentMd}\n${card.tags.join(' ')}`.toLowerCase();

  const summary: CardSummary = {
    hasBody,
    hasImages,
    hasMarkdownSyntax,
    plainTextBody,
    searchTextLower,
  };
  cardSummaryCache.set(card, summary);
  return summary;
}

/**
 * Per-array WeakMap shared structural index for O(1) lookups across all views.
 */
export function getCardIndex(cards: readonly Card[]): CardIndex {
  const cached = cardIndexCache.get(cards);
  if (cached) return cached;

  const activeCards: Card[] = [];
  const deletedCards: Card[] = [];
  for (let i = 0; i < cards.length; i += 1) {
    const c = cards[i];
    if (c.deletedAt === null) {
      activeCards.push(c);
    } else {
      deletedCards.push(c);
    }
  }

  activeCards.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
  deletedCards.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));

  const activeById = new Map<string, Card>();
  const activeByTitleLower = new Map<string, Card>();
  const tagCounts = new Map<string, number>();

  for (let i = 0; i < activeCards.length; i += 1) {
    const c = activeCards[i];
    activeById.set(c.id, c);
    const titleKey = c.title.trim().toLowerCase();
    if (titleKey && !activeByTitleLower.has(titleKey)) {
      activeByTitleLower.set(titleKey, c);
    }
    for (let t = 0; t < c.tags.length; t += 1) {
      const tag = c.tags[t];
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }

  const allTags = Array.from(tagCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));

  const index: CardIndex = {
    activeCards,
    deletedCards,
    activeById,
    activeByTitleLower,
    layer1Cards: activeCards,
    allTags,
  };
  cardIndexCache.set(cards, index);
  return index;
}

/**
 * Nested WeakMap-cached bidirectional graph index merging:
 * 1) Active structured CardLink edges (created on canvas, Link Manager, or legacy migration)
 * 2) Body Markdown [[wiki-links]] (both outgoing & incoming backlinks, resolved O(1) by ID or title)
 */
export function getGraphIndex(
  cards: readonly Card[],
  links: readonly CardLink[]
): GraphIndex {
  let byLinks = graphIndexCache.get(cards);
  if (byLinks) {
    const cached = byLinks.get(links);
    if (cached) return cached;
  } else {
    byLinks = new WeakMap<readonly CardLink[], GraphIndex>();
    graphIndexCache.set(cards, byLinks);
  }

  const cardIndex = getCardIndex(cards);
  const { activeCards, activeById, activeByTitleLower } = cardIndex;

  const activeLinks: CardLink[] = [];
  const edgeMap = new Map<string, { sourceId: string; targetId: string; structured: boolean; wiki: boolean }>();

  for (let i = 0; i < links.length; i += 1) {
    const link = links[i];
    if (link.deletedAt !== null) continue;
    if (link.sourceId === link.targetId) continue;
    if (!activeById.has(link.sourceId) || !activeById.has(link.targetId)) continue;
    activeLinks.push(link);
    const { id, sourceId, targetId } = makeCanonicalLinkKey(link.sourceId, link.targetId);
    const prev = edgeMap.get(id);
    if (prev) {
      prev.structured = true;
    } else {
      edgeMap.set(id, { sourceId, targetId, structured: true, wiki: false });
    }
  }

  // Merge body [[wiki-links]] with fast pre-check so plain cards skip regex entirely
  for (let i = 0; i < activeCards.length; i += 1) {
    const card = activeCards[i];
    if (!card.contentMd.includes('[[')) continue;
    const refs = extractWikiLinks(card.contentMd);
    for (let r = 0; r < refs.length; r += 1) {
      const trimmed = refs[r].target.trim();
      if (!trimmed) continue;
      const target = activeById.get(trimmed) ?? activeByTitleLower.get(trimmed.toLowerCase());
      if (!target || target.id === card.id) continue;
      const { id, sourceId, targetId } = makeCanonicalLinkKey(card.id, target.id);
      const prev = edgeMap.get(id);
      if (prev) {
        prev.wiki = true;
      } else {
        edgeMap.set(id, { sourceId, targetId, structured: false, wiki: true });
      }
    }
  }

  const edges: ResolvedLinkEdge[] = [];
  const edgesById = new Map<string, ResolvedLinkEdge>();
  const neighborsByCardId = new Map<string, ResolvedLinkNeighbor[]>();

  for (const [id, entry] of edgeMap.entries()) {
    const source: LinkSource =
      entry.structured && entry.wiki ? 'both' : entry.structured ? 'structured' : 'wiki';
    const edge: ResolvedLinkEdge = {
      id,
      sourceId: entry.sourceId,
      targetId: entry.targetId,
      source,
    };
    edges.push(edge);
    edgesById.set(id, edge);

    const a = activeById.get(entry.sourceId)!;
    const b = activeById.get(entry.targetId)!;

    let listA = neighborsByCardId.get(a.id);
    if (!listA) {
      listA = [];
      neighborsByCardId.set(a.id, listA);
    }
    listA.push({ card: b, linkId: id, source });

    let listB = neighborsByCardId.get(b.id);
    if (!listB) {
      listB = [];
      neighborsByCardId.set(b.id, listB);
    }
    listB.push({ card: a, linkId: id, source });
  }

  // Deterministic ordering for bottom pills: structured/both first, then card sortOrder / createdAt
  for (const list of neighborsByCardId.values()) {
    list.sort((x, y) => {
      const rankX = x.source === 'wiki' ? 1 : 0;
      const rankY = y.source === 'wiki' ? 1 : 0;
      if (rankX !== rankY) return rankX - rankY;
      return x.card.sortOrder - y.card.sortOrder || x.card.createdAt - y.card.createdAt;
    });
  }

  const result: GraphIndex = {
    activeLinks,
    edges,
    edgesById,
    neighborsByCardId,
  };
  byLinks.set(links, result);
  return result;
}

export function getLinkedNeighbors(
  cards: readonly Card[],
  links: readonly CardLink[],
  cardId: string
): ResolvedLinkNeighbor[] {
  return getGraphIndex(cards, links).neighborsByCardId.get(cardId) ?? EMPTY_NEIGHBORS;
}

export function getActiveCards(cards: readonly Card[]): Card[] {
  return getCardIndex(cards).activeCards;
}

export function getDeletedCards(cards: readonly Card[]): Card[] {
  return getCardIndex(cards).deletedCards;
}

export function getActiveRollGroups(groups: readonly RollGroup[] | undefined): RollGroup[] {
  if (!groups || groups.length === 0) return [];
  return groups
    .filter((g) => g.deletedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
}

export function getActiveRollGroup(
  groups: readonly RollGroup[] | undefined,
  activeGroupId: string | null | undefined
): RollGroup | null {
  if (!groups || !activeGroupId) return null;
  return groups.find((g) => g.id === activeGroupId && g.deletedAt === null) ?? null;
}

export function countValidTopicsInGroup(cards: readonly Card[], group: RollGroup): number {
  if (group.topicIds.length === 0) return 0;
  const { activeById } = getCardIndex(cards);
  const topicSet = getGroupTopicIdSet(group);
  let count = 0;
  for (const id of topicSet) {
    if (activeById.has(id)) {
      count += 1;
    }
  }
  return count;
}

export function getScopedCards(
  cards: readonly Card[],
  scope: DeckScope,
  activeGroup?: RollGroup | null
): Card[] {
  const index = getCardIndex(cards);

  switch (scope.type) {
    case 'root': {
      if (!activeGroup) return index.activeCards;
      if (activeGroup.topicIds.length === 0) return EMPTY_CARDS;
      let byGroup = scopedGroupCardsCache.get(cards);
      if (!byGroup) {
        byGroup = new WeakMap<RollGroup, Card[]>();
        scopedGroupCardsCache.set(cards, byGroup);
      }
      let filtered = byGroup.get(activeGroup);
      if (!filtered) {
        const allowedSet = getGroupTopicIdSet(activeGroup);
        filtered = index.activeCards.filter((c) => allowedSet.has(c.id));
        byGroup.set(activeGroup, filtered);
      }
      return filtered;
    }
    case 'all':
    case 'canvas':
      return index.activeCards;
    case 'tag':
      return index.activeCards.filter((c) => c.tags.includes(scope.tagName));
  }
}

export function getAllTags(cards: readonly Card[]): { name: string; count: number }[] {
  return getCardIndex(cards).allTags;
}

export function extractWikiLinks(contentMd: string): { target: string; alias?: string }[] {
  const results: { target: string; alias?: string }[] = [];
  const regex = new RegExp(WIKI_LINK_REGEX.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(contentMd)) !== null) {
    results.push({
      target: match[1].trim(),
      alias: match[2]?.trim(),
    });
  }
  return results;
}

/**
 * Strips [[target]] / [[target|alias]] wiki-link syntax pointing to `targetCard` (replacing with plain label text)
 * so disconnecting a body-sourced wiki-link keeps surrounding prose readable.
 */
export function removeWikiLinkFromMarkdown(contentMd: string, targetCard: Card): string {
  if (!contentMd.includes('[[')) return contentMd;
  const targetId = targetCard.id;
  const targetTitleLower = targetCard.title.trim().toLowerCase();
  const regex = new RegExp(WIKI_LINK_REGEX.source, 'g');
  return contentMd.replace(regex, (full, rawTarget: string, rawAlias?: string) => {
    const trimmed = rawTarget.trim();
    if (trimmed === targetId || trimmed.toLowerCase() === targetTitleLower) {
      return rawAlias?.trim() || trimmed;
    }
    return full;
  });
}

export function resolveWikiLinkCard(cards: readonly Card[], target: string): Card | null {
  const trimmed = target.trim();
  const normalized = trimmed.toLowerCase();
  if (!normalized) return null;
  const index = getCardIndex(cards);
  return index.activeById.get(trimmed) ?? index.activeByTitleLower.get(normalized) ?? null;
}

export function extractAssetIdsFromMarkdown(contentMd: string): string[] {
  const ids = new Set<string>();
  const regex = new RegExp(ASSET_URI_REGEX.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(contentMd)) !== null) {
    ids.add(match[1]);
  }
  return Array.from(ids);
}

export function searchCards(cards: readonly Card[], query: string): Card[] {
  const q = query.trim().toLowerCase();
  const active = getCardIndex(cards).activeCards;
  if (!q) return active;

  return active.filter((card) => getCardSummary(card).searchTextLower.includes(q));
}
