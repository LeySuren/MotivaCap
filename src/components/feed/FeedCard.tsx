import React, {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Image as ImageIcon,
  Link2,
  MoreHorizontal,
  Sparkles,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { Card, PlayMode } from '@/types';
import { resolveAssetUrlSync, useRollStore } from '@/store/useRollStore';
import {
  extractAssetIdsFromMarkdown,
  getCardSummary,
  getLinkedNeighbors,
  type ResolvedLinkNeighbor,
} from '@/core/treeRules';
import { getCardZoneMap, getZoneCssVar } from '@/core/zoneColors';
import { useSubCardContextMenu } from '@/components/common/useSubCardContextMenu';

const EMPTY_NEIGHBORS: ResolvedLinkNeighbor[] = [];
const EMPTY_IDS: string[] = [];
const EXCERPT_PROSE_CLASS =
  '!text-[13.5px] !leading-[1.68] !text-[var(--text-secondary)] [&_h1]:!mt-0 [&_h1]:!text-sm [&_h2]:!mt-0 [&_h2]:!text-sm [&_h3]:!mt-0 [&_h3]:!text-sm [&_p]:!my-1';

const LazyMarkdownRenderer = lazy(() =>
  import('@/components/common/MarkdownRenderer').then((m) => ({ default: m.MarkdownRenderer }))
);
const LazyCardActionMenu = lazy(() => import('@/components/feed/CardActionMenu'));

const PlainTextExcerpt: React.FC<{ text: string }> = memo(({ text }) => {
  const paragraphs = useMemo(() => text.split(/\n{2,}/), [text]);
  return (
    <div className={`roll-prose whitespace-pre-line ${EXCERPT_PROSE_CLASS}`}>
      {paragraphs.map((para, idx) => (
        <p key={idx}>{para}</p>
      ))}
    </div>
  );
});

interface FeedCardProps {
  card: Card;
  playMode: PlayMode;
  sequentialIndex: number;
  totalInDeck: number;
  isRoaming?: boolean;
  onRoamToLinkedCard: (fromCardId: string, targetCardId: string) => void;
  onOpenFullReader: (cardId: string) => void;
}

const FeedCardInner: React.FC<FeedCardProps> = ({
  card,
  playMode,
  sequentialIndex,
  totalInDeck,
  isRoaming = false,
  onRoamToLinkedCard,
  onOpenFullReader,
}) => {
  const ensureAssetUrl = useRollStore((s) => s.ensureAssetUrl);
  const openCreateEditor = useRollStore((s) => s.openCreateEditor);
  const openEditEditor = useRollStore((s) => s.openEditEditor);
  const openLinkModal = useRollStore((s) => s.openLinkModal);
  const locateCardOnCanvas = useRollStore((s) => s.locateCardOnCanvas);
  const disconnectCards = useRollStore((s) => s.disconnectCards);
  const softDeleteCard = useRollStore((s) => s.softDeleteCard);

  const [cardMenuAnchor, setCardMenuAnchor] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    setCardMenuAnchor(null);
  }, [card.id]);

  // Targeted O(1) WeakMap graph index selector: unrelated card/link edits never re-render this FeedCard
  const linkedNeighbors = useRollStore(
    useShallow((s) => getLinkedNeighbors(s.cards, s.links, card.id) ?? EMPTY_NEIGHBORS)
  );
  const cardZoneMap = useRollStore((s) => getCardZoneMap(s.canvasPositions, s.canvasZones));
  const ownZone = cardZoneMap.get(card.id);
  const titleBarColor = ownZone ? getZoneCssVar(ownZone.tone) : 'var(--accent)';

  const excerptRef = useRef<HTMLDivElement | null>(null);
  const excerptContentRef = useRef<HTMLDivElement | null>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);

  const cardSummary = getCardSummary(card);
  const hasTextBody = cardSummary.hasBody;

  const mdAssetIds = useMemo(
    () => (cardSummary.hasImages ? extractAssetIdsFromMarkdown(card.contentMd) : EMPTY_IDS),
    [cardSummary.hasImages, card.contentMd]
  );
  const coverId = card.coverAssetId ?? mdAssetIds[0] ?? null;
  const storedCoverUrl = useRollStore((s) => (coverId ? s.assetUrls[coverId] : undefined));
  const coverUrl = storedCoverUrl ?? (coverId ? resolveAssetUrlSync(coverId) : undefined);

  useEffect(() => {
    if (coverId && !coverUrl) {
      void ensureAssetUrl(coverId);
    }
  }, [coverId, coverUrl, ensureAssetUrl]);

  const maxVisibleLinkPills = useMemo(() => {
    if (coverUrl && hasTextBody) return 8;
    if (coverUrl || hasTextBody) return 10;
    return 14;
  }, [coverUrl, hasTextBody]);

  const visibleLinkedCards = useMemo(
    () => linkedNeighbors.slice(0, maxVisibleLinkPills).map((n) => n.card),
    [linkedNeighbors, maxVisibleLinkPills]
  );
  const overflowLinkCount = Math.max(0, linkedNeighbors.length - visibleLinkedCards.length);

  const { menuTarget, closeMenu, shouldSuppressClick, containerProps } =
    useSubCardContextMenu(visibleLinkedCards, card.id);

  const checkOverflow = useCallback(() => {
    const el = excerptRef.current;
    if (!el) return;
    const nextOverflow = el.scrollHeight > el.clientHeight + 4;
    setIsOverflowing((prev) => (prev === nextOverflow ? prev : nextOverflow));
  }, []);

  useLayoutEffect(() => {
    checkOverflow();
  }, [card.id, card.contentMd, checkOverflow]);

  useEffect(() => {
    const outer = excerptRef.current;
    const inner = excerptContentRef.current;
    if (!outer) return;
    const ro = new ResizeObserver(checkOverflow);
    ro.observe(outer);
    if (inner) ro.observe(inner);
    return () => {
      ro.disconnect();
    };
  }, [checkOverflow, hasTextBody]);

  const formattedDate = useMemo(() => {
    const d = new Date(card.updatedAt);
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  }, [card.updatedAt]);

  const counterText = isRoaming
    ? `双链漫游 · ${formattedDate}`
    : playMode === 'sequential'
      ? `${sequentialIndex + 1} / ${totalInDeck} · ${formattedDate}`
      : `共 ${totalInDeck} 张 · ${formattedDate}`;

  return (
    <article
      className="relative flex h-full w-full flex-col overflow-hidden rounded-[26px] border border-[var(--border-subtle)] bg-[var(--bg-card)] select-none"
      style={{ contain: 'layout paint style', boxShadow: 'var(--card-shadow)' }}
      data-testid="feed-card"
    >
      {/* Subtle theme-coordinated top ambient tint */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-56"
        style={{
          backgroundImage: 'linear-gradient(to bottom, var(--card-glow), transparent)',
        }}
      />

      {/* Top Meta Strip */}
      <header className="relative z-10 shrink-0 px-5 pt-5 pb-2 sm:px-8 sm:pt-6">
        <div className="flex items-start justify-between gap-2 sm:items-center">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium tracking-wide text-[var(--accent-soft-text)]">
                {linkedNeighbors.length > 0 ? (
                  <>
                    <Link2 className="h-3 w-3" />
                    双链 · {linkedNeighbors.length}
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3 w-3" />
                    灵感卡片
                  </>
                )}
              </span>
            </div>

            <div className="mt-1.5 text-[11px] font-medium tabular-nums text-[var(--text-muted)] sm:hidden">
              {counterText}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden text-[11px] font-medium tabular-nums text-[var(--text-muted)] sm:inline">
              {counterText}
            </span>
            <button
              type="button"
              title="编辑、管理双链或在画布中定位"
              aria-label="更多操作"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                setCardMenuAnchor({ x: rect.right, y: rect.bottom });
              }}
              className="-mt-0.5 -mr-1 flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-[color,background-color,scale] duration-150 hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] active:scale-90 sm:mt-0 sm:mr-0"
              data-testid="feed-card-more-btn"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Centerpiece: Title-Hero Poster Zone + Restrained Compact Preview */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col justify-center px-5 sm:px-8">
        <div className="shrink-0">
          <div
            className="mb-4 h-1 w-10 rounded-full transition-colors duration-200"
            style={{ backgroundColor: titleBarColor }}
            data-testid="feed-card-accent-bar"
          />
          <h1 className="text-[1.75rem] leading-[1.28] font-extrabold tracking-tight text-[var(--text-primary)] sm:text-[2.25rem] sm:leading-[1.24]">
            {card.title}
          </h1>
        </div>

        {coverUrl && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenFullReader(card.id);
            }}
            className="group relative mt-5 block h-28 w-full shrink-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-left sm:h-36"
          >
            <img
              src={coverUrl}
              alt={card.title}
              decoding="async"
              className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
            />
            {mdAssetIds.length > 1 && (
              <span className="absolute right-2.5 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10.5px] font-medium text-white">
                <ImageIcon className="h-3 w-3" />
                {mdAssetIds.length} 张图
              </span>
            )}
          </button>
        )}

        {hasTextBody && (
          <div className="mt-4 shrink-0 sm:mt-5">
            <div className="relative">
              <div
                ref={excerptRef}
                className={`overflow-hidden ${
                  linkedNeighbors.length > 0
                    ? coverUrl
                      ? 'max-h-[58px] sm:max-h-[72px]'
                      : 'max-h-[82px] sm:max-h-[104px]'
                    : coverUrl
                      ? 'max-h-[82px] sm:max-h-[96px]'
                      : 'max-h-[124px] sm:max-h-[144px]'
                }`}
                data-testid="feed-card-body"
              >
                <div ref={excerptContentRef}>
                  {cardSummary.hasMarkdownSyntax ? (
                    <Suspense fallback={<PlainTextExcerpt text={cardSummary.plainTextBody} />}>
                      <LazyMarkdownRenderer
                        contentMd={card.contentMd}
                        hideImages
                        className={EXCERPT_PROSE_CLASS}
                      />
                    </Suspense>
                  ) : (
                    <PlainTextExcerpt text={cardSummary.plainTextBody} />
                  )}
                </div>
              </div>

              {isOverflowing && (
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-9"
                  style={{
                    backgroundImage:
                      'linear-gradient(to top, var(--bg-card), color-mix(in srgb, var(--bg-card) 82%, transparent), transparent)',
                  }}
                />
              )}
            </div>

            <div className="mt-1.5 flex items-center">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenFullReader(card.id);
                }}
                className="text-xs font-medium text-[var(--accent)] no-underline underline-offset-4 transition hover:underline hover:decoration-[var(--accent)]"
                data-testid="expand-full-btn"
              >
                {isOverflowing || mdAssetIds.length > 0 ? '展开全文' : '阅读详情'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom-Anchored Bidirectional Linked Cards Pills (fills upward cleanly from card bottom) */}
      {linkedNeighbors.length > 0 ? (
        <section
          className="relative z-10 shrink-0 px-5 pt-2 pb-5 sm:px-8 sm:pb-6"
          data-testid="feed-card-linked-pills"
        >
          <div aria-hidden="true" className="mb-3 flex items-center gap-2.5">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)] opacity-85" />
            <div className="h-px flex-1 bg-[var(--border-subtle)]" />
          </div>
          <div className="flex flex-wrap gap-1.5" {...containerProps}>
            {visibleLinkedCards.map((peer) => {
              const isMenuActive = menuTarget?.card.id === peer.id;
              const peerZone = cardZoneMap.get(peer.id);
              const peerDotColor = peerZone ? getZoneCssVar(peerZone.tone) : 'var(--accent)';
              return (
                <button
                  key={peer.id}
                  type="button"
                  data-subcard-id={peer.id}
                  title={`${peer.title}（点击漫游跳转 · 右键或长按管理）`}
                  style={{ WebkitTouchCallout: 'none' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (shouldSuppressClick()) return;
                    onRoamToLinkedCard(card.id, peer.id);
                  }}
                  className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-[color,background-color,border-color,scale] duration-150 active:scale-95 sm:max-w-[260px] ${
                    isMenuActive
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-soft-text)]'
                  }`}
                  data-testid={`linked-pill-${peer.id}`}
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: peerDotColor, opacity: peerZone ? 0.95 : 0.8 }}
                  />
                  <span className="truncate">{peer.title}</span>
                </button>
              );
            })}
            {overflowLinkCount > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openLinkModal(card.id);
                }}
                className="inline-flex items-center rounded-full border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-soft-text)] transition hover:bg-[var(--accent-soft-hover)] active:scale-95"
                data-testid="linked-pills-overflow"
              >
                +{overflowLinkCount} 条
              </button>
            )}
          </div>
        </section>
      ) : (
        <div className="h-5 shrink-0 sm:h-6" />
      )}

      {menuTarget && (
        <Suspense fallback={null}>
          <LazyCardActionMenu
            card={menuTarget.card}
            anchor={{ x: menuTarget.x, y: menuTarget.y }}
            align="start"
            onClose={closeMenu}
            onEdit={() => openEditEditor(menuTarget.card.id)}
            onLocateOnCanvas={() => locateCardOnCanvas(menuTarget.card.id)}
            onDisconnectLink={() => void disconnectCards(card.id, menuTarget.card.id)}
            onMoveToTrash={() => void softDeleteCard(menuTarget.card.id)}
          />
        </Suspense>
      )}

      {cardMenuAnchor && (
        <Suspense fallback={null}>
          <LazyCardActionMenu
            card={card}
            anchor={cardMenuAnchor}
            onClose={() => setCardMenuAnchor(null)}
            onEdit={() => openEditEditor(card.id)}
            onManageLinks={() => openLinkModal(card.id)}
            onCreateLinkedCard={() => openCreateEditor({ linkCardId: card.id })}
            onLocateOnCanvas={() => locateCardOnCanvas(card.id)}
            onMoveToTrash={() => void softDeleteCard(card.id)}
          />
        </Suspense>
      )}
    </article>
  );
};

export const FeedCard = memo(FeedCardInner);
