import React, { useMemo, useState } from 'react';
import { Check, Link2, Plus, Search, Unlink2, X } from 'lucide-react';
import { useRollStore } from '@/store/useRollStore';
import { getCardIndex, getGraphIndex, getLinkedNeighbors } from '@/core/treeRules';

export const CardLinkModal: React.FC = () => {
  const linkModal = useRollStore((s) => s.linkModal);
  const cards = useRollStore((s) => s.cards);
  const links = useRollStore((s) => s.links);
  const closeLinkModal = useRollStore((s) => s.closeLinkModal);
  const toggleCardLink = useRollStore((s) => s.toggleCardLink);
  const openCreateEditor = useRollStore((s) => s.openCreateEditor);

  const [query, setQuery] = useState('');

  const cardIndex = useMemo(() => getCardIndex(cards), [cards]);
  const sourceCard = linkModal.cardId ? (cardIndex.activeById.get(linkModal.cardId) ?? null) : null;

  const linkedNeighbors = useMemo(
    () => (sourceCard ? getLinkedNeighbors(cards, links, sourceCard.id) : []),
    [cards, links, sourceCard]
  );

  const linkedSet = useMemo(
    () => new Set(linkedNeighbors.map((n) => n.card.id)),
    [linkedNeighbors]
  );

  const graphIndex = useMemo(() => getGraphIndex(cards, links), [cards, links]);

  const candidates = useMemo(() => {
    if (!sourceCard) return [];
    const q = query.trim().toLowerCase();
    return cardIndex.activeCards
      .filter((c) => {
        if (c.id === sourceCard.id) return false;
        if (!q) return true;
        return (
          c.title.toLowerCase().includes(q) ||
          c.tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const aLinked = linkedSet.has(a.id) ? 0 : 1;
        const bLinked = linkedSet.has(b.id) ? 0 : 1;
        if (aLinked !== bLinked) return aLinked - bLinked;
        return a.sortOrder - b.sortOrder || b.updatedAt - a.updatedAt;
      });
  }, [cardIndex.activeCards, sourceCard, query, linkedSet]);

  if (!linkModal.open || !sourceCard) return null;

  return (
    <div
      className="mc-fade-in fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-5 sm:backdrop-blur-xs"
      style={{ backgroundColor: 'var(--bg-overlay)' }}
      onClick={closeLinkModal}
      data-testid="card-link-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mc-sheet-in flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <Link2 className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <span>管理双链关联</span>
              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent-soft-text)]">
                {linkedNeighbors.length}
              </span>
            </div>
            <div className="mt-0.5 truncate text-[11.5px] text-[var(--text-muted)]">
              当前卡片：{sourceCard.title}
            </div>
          </div>
          <button
            type="button"
            onClick={closeLinkModal}
            aria-label="关闭双链管理"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search + Quick New Linked Card */}
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索卡片标题或标签…"
              autoFocus
              className="w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] py-1.5 pr-3 pl-8 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
              data-testid="link-modal-search"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              const cid = sourceCard.id;
              closeLinkModal();
              openCreateEditor({ linkCardId: cid });
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-95"
            data-testid="link-modal-create-new"
          >
            <Plus className="h-3.5 w-3.5" />
            新建关联卡
          </button>
        </div>

        {/* Candidates List */}
        <div className="roll-scroll min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-3">
          {candidates.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              {query.trim() ? '没有匹配的卡片' : '暂无其他可关联的卡片'}
            </div>
          ) : (
            candidates.map((card) => {
              const isLinked = linkedSet.has(card.id);
              const degree = graphIndex.neighborsByCardId.get(card.id)?.length ?? 0;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => void toggleCardLink(sourceCard.id, card.id)}
                  className={`flex w-full items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                    isLinked
                      ? 'border-[var(--accent-soft-border)] bg-[var(--accent-soft)]/55 text-[var(--text-primary)]'
                      : 'border-transparent bg-[var(--bg-card-subtle)]/50 text-[var(--text-primary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-card-subtle)]'
                  }`}
                  data-testid={`link-candidate-${card.id}`}
                >
                  <span
                    className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                      isLinked
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'border-[var(--border-strong)] bg-[var(--bg-card)]'
                    }`}
                  >
                    {isLinked && <Check className="h-3 w-3 stroke-[3]" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium">{card.title}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                    {isLinked ? (
                      <span className="inline-flex items-center gap-0.5 font-medium text-[var(--accent-soft-text)]">
                        <Unlink2 className="h-3 w-3 opacity-80" />
                        已关联
                      </span>
                    ) : degree > 0 ? (
                      <span className="tabular-nums opacity-65">{degree}</span>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
