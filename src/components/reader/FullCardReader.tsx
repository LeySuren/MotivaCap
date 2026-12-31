import React, { lazy, Suspense, useMemo } from 'react';
import {
  ArrowRight,
  Compass,
  Edit3,
  Link2,
  MoreHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { useRollStore } from '@/store/useRollStore';
import { getCardIndex, getLinkedNeighbors } from '@/core/treeRules';
import { MarkdownRenderer } from '@/components/common/MarkdownRenderer';
import { useSubCardContextMenu } from '@/components/common/useSubCardContextMenu';

const LazyCardActionMenu = lazy(() => import('@/components/feed/CardActionMenu'));

export const FullCardReader: React.FC = () => {
  const readerCardId = useRollStore((s) => s.readerCardId);
  const cards = useRollStore((s) => s.cards);
  const links = useRollStore((s) => s.links);
  const closeReader = useRollStore((s) => s.closeReader);
  const openReader = useRollStore((s) => s.openReader);
  const openEditEditor = useRollStore((s) => s.openEditEditor);
  const openLinkModal = useRollStore((s) => s.openLinkModal);
  const locateCardOnCanvas = useRollStore((s) => s.locateCardOnCanvas);
  const disconnectCards = useRollStore((s) => s.disconnectCards);
  const toggleTaskInCard = useRollStore((s) => s.toggleTaskInCard);
  const openLightbox = useRollStore((s) => s.openLightbox);
  const softDeleteCard = useRollStore((s) => s.softDeleteCard);

  const cardIndex = useMemo(() => getCardIndex(cards), [cards]);
  const card = readerCardId ? (cardIndex.activeById.get(readerCardId) ?? null) : null;

  const linkedNeighbors = useMemo(
    () => (card ? getLinkedNeighbors(cards, links, card.id) : []),
    [cards, links, card]
  );
  const linkedCards = useMemo(() => linkedNeighbors.map((n) => n.card), [linkedNeighbors]);

  const { menuTarget, openMenuAt, closeMenu, shouldSuppressClick, containerProps } =
    useSubCardContextMenu(linkedCards, readerCardId ?? undefined);

  if (!card) return null;

  return (
    <div
      className="mc-fade-in fixed inset-0 z-40 flex items-end justify-center p-0 sm:items-center sm:p-6 sm:backdrop-blur-xs"
      style={{ backgroundColor: 'var(--bg-overlay)' }}
      onClick={() => closeReader()}
      data-testid="full-card-reader"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mc-sheet-in flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs text-[var(--accent-soft-text)]">
              {linkedCards.length > 0 ? (
                <>
                  <Link2 className="h-3 w-3" />
                  双链 · {linkedCards.length}
                </>
              ) : (
                <>
                  <Sparkles className="h-3 w-3" />
                  灵感卡片
                </>
              )}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              title="在思考画布中定位"
              onClick={() => locateCardOnCanvas(card.id)}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
              data-testid="reader-locate-canvas-btn"
            >
              <Compass className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openLinkModal(card.id)}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
              data-testid="reader-links-btn"
            >
              <Link2 className="h-3.5 w-3.5 text-[var(--accent)]" />
              双链
            </button>
            <button
              type="button"
              onClick={() => {
                closeReader();
                openEditEditor(card.id);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3 py-1.5 text-xs text-[var(--text-primary)] transition hover:border-[var(--border-strong)]"
            >
              <Edit3 className="h-3.5 w-3.5" />
              编辑
            </button>
            <button
              type="button"
              onClick={closeReader}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
              aria-label="关闭全文阅读"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Markdown Full Body */}
        <div className="roll-scroll min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6">
          <h1 className="text-2xl leading-snug font-bold text-[var(--text-primary)]">
            {card.title}
          </h1>

          <div className="mt-5">
            {card.contentMd.trim() ? (
              <MarkdownRenderer
                contentMd={card.contentMd}
                interactiveTasks
                onToggleTask={(idx) => void toggleTaskInCard(card.id, idx)}
                onImageClick={(url) => openLightbox(url)}
              />
            ) : (
              <p className="text-sm italic text-[var(--text-muted)]">暂无正文内容。</p>
            )}
          </div>

          {linkedCards.length > 0 && (
            <div className="mt-8 rounded-2xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] p-4">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-soft-text)]">
                  <Link2 className="h-3.5 w-3.5" />
                  双向关联卡片（{linkedCards.length} 张）
                </span>
                <button
                  type="button"
                  onClick={() => openLinkModal(card.id)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)]"
                >
                  管理关联
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-2.5 space-y-1.5" {...containerProps}>
                {linkedCards.map((peer) => {
                  const isMenuActive = menuTarget?.card.id === peer.id;
                  return (
                    <div
                      key={peer.id}
                      data-subcard-id={peer.id}
                      style={{ WebkitTouchCallout: 'none' }}
                      className={`flex w-full items-center gap-1 rounded-xl border transition-colors duration-150 ${
                        isMenuActive
                          ? 'border-[var(--accent)] bg-[var(--bg-card)]'
                          : 'border-transparent bg-[var(--bg-card)] hover:border-[var(--border-subtle)]'
                      }`}
                      data-testid={`reader-linked-row-${peer.id}`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (shouldSuppressClick()) return;
                          openReader(peer.id);
                        }}
                        className="flex min-w-0 flex-1 items-center justify-between px-3 py-2 text-left text-xs text-[var(--text-primary)]"
                      >
                        <span className="truncate">{peer.title}</span>
                        <ArrowRight className="ml-2 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      </button>
                      <button
                        type="button"
                        data-subcard-menu-ignore="true"
                        title="管理关联卡片（断开双链 / 定位 / 删除）"
                        aria-label={`管理关联卡片「${peer.title}」`}
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          openMenuAt(peer, rect.right, rect.bottom);
                        }}
                        className="mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-[color,background-color,scale] duration-150 hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] active:scale-90"
                        data-testid={`reader-linked-more-${peer.id}`}
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {menuTarget && (
        <Suspense fallback={null}>
          <LazyCardActionMenu
            card={menuTarget.card}
            anchor={{ x: menuTarget.x, y: menuTarget.y }}
            align="start"
            onClose={closeMenu}
            onEdit={() => {
              closeReader();
              openEditEditor(menuTarget.card.id);
            }}
            onLocateOnCanvas={() => locateCardOnCanvas(menuTarget.card.id)}
            onDisconnectLink={() => void disconnectCards(card.id, menuTarget.card.id)}
            onMoveToTrash={() => void softDeleteCard(menuTarget.card.id)}
          />
        </Suspense>
      )}
    </div>
  );
};
