import React, { lazy, Suspense, useMemo } from 'react';
import {
  ArrowLeft,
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
import { getCardZoneColorCss } from '@/core/zoneColors';
import { preloadCardEditor } from '@/core/preloaders';
import { MarkdownRenderer } from '@/components/common/MarkdownRenderer';
import { useSubCardContextMenu } from '@/components/common/useSubCardContextMenu';

const LazyCardActionMenu = lazy(() => import('@/components/feed/CardActionMenu'));

export interface CardDocumentReadViewProps {
  cardId: string;
  canStepBack: boolean;
  onStepBack: () => void;
  onNavigateLinkedCard: (peerCardId: string) => void;
  onClose: () => void;
}

export const CardDocumentReadView: React.FC<CardDocumentReadViewProps> = ({
  cardId,
  canStepBack,
  onStepBack,
  onNavigateLinkedCard,
  onClose,
}) => {
  const cards = useRollStore((s) => s.cards);
  const links = useRollStore((s) => s.links);
  const accentColor = useRollStore(
    (s) => getCardZoneColorCss(s.canvasPositions, s.canvasZones, cardId) ?? 'var(--accent)'
  );
  const openEditEditor = useRollStore((s) => s.openEditEditor);
  const openLinkModal = useRollStore((s) => s.openLinkModal);
  const locateCardOnCanvas = useRollStore((s) => s.locateCardOnCanvas);
  const disconnectCards = useRollStore((s) => s.disconnectCards);
  const toggleTaskInCard = useRollStore((s) => s.toggleTaskInCard);
  const openLightbox = useRollStore((s) => s.openLightbox);
  const softDeleteCard = useRollStore((s) => s.softDeleteCard);

  const cardIndex = useMemo(() => getCardIndex(cards), [cards]);
  const card = cardIndex.activeById.get(cardId) ?? null;

  const linkedNeighbors = useMemo(
    () => (card ? getLinkedNeighbors(cards, links, card.id) : []),
    [cards, links, card]
  );
  const linkedCards = useMemo(() => linkedNeighbors.map((n) => n.card), [linkedNeighbors]);

  const { menuTarget, openMenuAt, closeMenu, shouldSuppressClick, containerProps } =
    useSubCardContextMenu(linkedCards, cardId);

  if (!card) return null;

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-card)]"
      data-testid="full-card-reader"
    >
      {/* Obsidian Minimal Single-Row Top Header (pixel-aligned with Edit View) */}
      <header className="flex shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2.5 sm:px-5 sm:py-3">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          {canStepBack ? (
            <button
              type="button"
              onClick={onStepBack}
              title="返回上一张关联卡片"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
              data-testid="doc-pane-back-btn"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              aria-label="返回"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] lg:hidden"
              data-testid="doc-pane-mobile-back-btn"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}

          <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-[var(--accent-soft-border)] bg-[var(--accent-soft)]/80 px-2.5 py-1 text-[11px] font-medium text-[var(--accent-soft-text)]">
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: accentColor }}
            />
            {linkedCards.length > 0 ? (
              <span className="truncate">双链 · {linkedCards.length}</span>
            ) : (
              <span className="inline-flex items-center gap-1 truncate">
                <Sparkles className="h-3 w-3 shrink-0" />
                阅读模式
              </span>
            )}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            title="在思考画布中定位"
            aria-label="在思考画布中定位"
            onClick={() => locateCardOnCanvas(card.id)}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
            data-testid="reader-locate-canvas-btn"
          >
            <Compass className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="管理双向链接"
            onClick={() => openLinkModal(card.id)}
            className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            data-testid="reader-links-btn"
          >
            <Link2 className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span className="hidden sm:inline">双链</span>
          </button>
          <button
            type="button"
            title="切换到编辑模式 (Cmd/Ctrl+E)"
            onPointerEnter={preloadCardEditor}
            onPointerDown={preloadCardEditor}
            onClick={() => openEditEditor(card.id)}
            className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-95"
            data-testid="doc-pane-to-edit-btn"
          >
            <Edit3 className="h-3.5 w-3.5" />
            <span>编辑</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="hidden h-7 w-7 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-muted)] transition hover:text-[var(--text-primary)] lg:flex"
            aria-label="关闭文档面板"
            title="关闭 (Esc)"
            data-testid="doc-pane-close-btn"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Full-Page Obsidian Reading Canvas (exact same horizontal/vertical rhythm as Edit View) */}
      <div className="roll-scroll min-h-0 flex-1 overflow-y-auto px-6 pt-6 pb-20 sm:px-8 sm:pt-7">
        <div
          className="mb-2.5 h-[3px] w-8 rounded-full transition-colors duration-200"
          style={{ backgroundColor: accentColor }}
        />

        <h1 className="text-2xl leading-snug font-bold tracking-tight text-[var(--text-primary)]">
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
            <p className="text-sm italic text-[var(--text-muted)]">
              暂无正文内容，点击右上角「编辑」或按 Cmd/Ctrl+E 开始写作。
            </p>
          )}
        </div>

        {linkedCards.length > 0 && (
          <div className="mt-8 rounded-2xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)]/75 p-4">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-soft-text)]">
                <Link2 className="h-3.5 w-3.5" />
                双向关联卡片（{linkedCards.length} 张）
              </span>
              <button
                type="button"
                onClick={() => openLinkModal(card.id)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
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
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-card)] hover:border-[var(--accent-soft-border)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (shouldSuppressClick()) return;
                        onNavigateLinkedCard(peer.id);
                      }}
                      className="flex min-w-0 flex-1 select-none items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                    >
                      <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                        {peer.title}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    </button>
                    <button
                      type="button"
                      title="更多操作（编辑 / 断开双链 / 删除）"
                      aria-label={`管理「${peer.title}」`}
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        openMenuAt(peer, rect.right, rect.bottom + 6);
                      }}
                      className="mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {menuTarget && (
        <Suspense fallback={null}>
          <LazyCardActionMenu
            card={menuTarget.card}
            anchor={{ x: menuTarget.x, y: menuTarget.y }}
            onClose={closeMenu}
            onEdit={() => openEditEditor(menuTarget.card.id)}
            onManageLinks={() => openLinkModal(menuTarget.card.id)}
            onLocateOnCanvas={() => locateCardOnCanvas(menuTarget.card.id)}
            onDisconnectLink={() => void disconnectCards(card.id, menuTarget.card.id)}
            onMoveToTrash={() => void softDeleteCard(menuTarget.card.id)}
          />
        </Suspense>
      )}
    </div>
  );
};
