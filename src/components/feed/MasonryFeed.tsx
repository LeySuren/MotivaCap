import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { Card } from '@/types';
import { scopeToDeckKey } from '@/types';
import { useRollStore } from '@/store/useRollStore';
import { getCardSummary, getScopedCards } from '@/core/treeRules';
import { getCardZoneMap, getZoneCssVar } from '@/core/zoneColors';
import { preloadCardEditor } from '@/core/preloaders';

const PULL_THRESHOLD_PX = 54;
const PULL_MAX_PX = 82;
const SPINNER_RADIUS = 8.5;
const SPINNER_CIRCUMFERENCE = 2 * Math.PI * SPINNER_RADIUS;
const INITIAL_VISIBLE_CARDS = 60;
const LOAD_MORE_STEP = 60;

/**
 * Three closely matched vertical poster ratios that keep all cards feeling cohesive
 * in size (~10–16% variance) while producing Xiaohongshu's signature staggered column rhythm.
 */
const CARD_ASPECT_VARIANTS = [
  { aspectClass: 'aspect-[7/8]', heightRatio: 8 / 7 },
  { aspectClass: 'aspect-[4/5]', heightRatio: 5 / 4 },
  { aspectClass: 'aspect-[11/15]', heightRatio: 15 / 11 },
] as const;

type AspectVariant = (typeof CARD_ASPECT_VARIANTS)[number];

function hashCardId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getBaseVariantIndex(card: Card): number {
  const len = card.title.trim().length;
  const h = hashCardId(card.id);
  if (len <= 10) return h % 3 === 0 ? 1 : 0; // shorter titles favor 7:8 / 4:5
  if (len >= 18) return h % 3 === 0 ? 1 : 2; // longer titles favor 11:15 / 4:5
  return h % 3;
}

function estimateInitialColumnCount(): number {
  if (typeof window === 'undefined') return 2;
  const w = window.innerWidth;
  const sidebarCollapsed = useRollStore.getState().settings.sidebarCollapsed;
  const contentW = Math.min(1280, (w >= 1024 && !sidebarCollapsed ? w - 272 : w) - 40);
  return contentW >= 940 ? 4 : contentW >= 580 ? 3 : 2;
}

interface MasonryCardProps {
  card: Card;
  aspectClass: string;
  accentColor: string | null;
  onOpenReader: (cardId: string) => void;
}

const MasonryCardInner: React.FC<MasonryCardProps> = ({
  card,
  aspectClass,
  accentColor,
  onOpenReader,
}) => {
  const { hasBody, hasImages: hasImg } = getCardSummary(card);

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={() => onOpenReader(card.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenReader(card.id);
        }
      }}
      className={`group relative flex w-full cursor-pointer flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 text-left select-none transition-[translate,scale,border-color] duration-150 sm:hover:-translate-y-0.5 sm:hover:border-[var(--border-strong)] active:scale-[0.985] sm:p-4 ${aspectClass}`}
      style={{
        contain: 'layout paint style',
        contentVisibility: 'auto',
        containIntrinsicSize: 'auto 210px',
        boxShadow: 'var(--card-shadow)',
        backgroundImage: 'linear-gradient(to bottom, var(--card-glow) 0%, transparent 112px)',
      }}
      data-testid={`masonry-card-${card.id}`}
    >
      {/* Vertical-centered left-aligned mini-poster centerpiece */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col justify-center">
        <div
          className="mb-2.5 h-[3px] w-7 rounded-full transition-colors duration-200"
          style={{
            backgroundColor: accentColor ?? 'var(--accent)',
            opacity: accentColor ? 1 : 0.9,
          }}
          data-testid={`masonry-card-bar-${card.id}`}
        />
        <h2 className="line-clamp-5 text-[15.5px] leading-[1.38] font-extrabold tracking-tight text-[var(--text-primary)] sm:text-[17.5px] sm:leading-[1.34]">
          {card.title}
        </h2>
      </div>

      {/* Bottom-pinned micro-footer */}
      <div className="relative z-10 mt-2 flex h-5 shrink-0 items-center justify-end gap-1.5">
        {(hasBody || hasImg) && (
          <div className="flex shrink-0 items-center gap-1.5 text-[var(--text-muted)] opacity-55">
            {hasBody && <FileText className="h-3 w-3" aria-label="包含正文" />}
            {hasImg && <ImageIcon className="h-3 w-3" aria-label="包含图片" />}
          </div>
        )}
      </div>
    </article>
  );
};

const MasonryCard = memo(MasonryCardInner);

const MasonryFeedInner: React.FC = () => {
  const cards = useRollStore((s) => s.cards);
  const scope = useRollStore((s) => s.scope);
  const deckKey = scopeToDeckKey(scope);
  const playState = useRollStore((s) => s.playStates[deckKey]);
  const cardZoneMap = useRollStore((s) => getCardZoneMap(s.canvasPositions, s.canvasZones));

  const openReader = useRollStore((s) => s.openReader);
  const openCreateEditor = useRollStore((s) => s.openCreateEditor);
  const reshuffleCurrentDeck = useRollStore((s) => s.reshuffleCurrentDeck);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const pullIndicatorRef = useRef<HTMLDivElement | null>(null);
  const pullSvgRef = useRef<SVGSVGElement | null>(null);
  const pullArcRef = useRef<SVGCircleElement | null>(null);
  const suppressClickUntilRef = useRef(0);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [columnCount, setColumnCount] = useState(estimateInitialColumnCount);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_CARDS);

  // Floating Xiaohongshu-style circular pull-to-refresh (zero React re-renders during drag, cards stay fixed)
  const [isRefreshing, setIsRefreshing] = useState(false);
  const isRefreshingRef = useRef(false);
  const pullRef = useRef({
    active: false,
    startY: 0,
    startX: 0,
    lockedPull: false,
    distance: 0,
  });

  const applyPullVisuals = useCallback((distance: number, animate: boolean) => {
    const indicator = pullIndicatorRef.current;
    const svg = pullSvgRef.current;
    const arc = pullArcRef.current;
    if (!indicator) return;

    const progress = Math.min(1, distance / PULL_THRESHOLD_PX);
    const overPull = Math.max(0, distance - PULL_THRESHOLD_PX) / (PULL_MAX_PX - PULL_THRESHOLD_PX);
    const y = distance > 0 ? -16 + distance * 0.92 : -20;
    const scale = distance > 0 ? 0.72 + progress * 0.28 + overPull * 0.05 : 0.7;
    const opacity = distance > 4 ? Math.min(1, (distance - 4) / 22) : 0;

    indicator.style.transition = animate
      ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease'
      : 'none';
    indicator.style.transform = `translate3d(-50%, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
    indicator.style.opacity = opacity.toFixed(3);

    if (svg && !isRefreshingRef.current) {
      svg.style.transform = `rotate(${Math.round(distance * 4.5)}deg)`;
    }
    if (arc && !isRefreshingRef.current) {
      const fillRatio = 0.12 + progress * 0.66;
      arc.style.strokeDashoffset = `${(SPINNER_CIRCUMFERENCE * (1 - fillRatio)).toFixed(2)}`;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, []);

  // Responsive 2 / 3 / 4 staggered masonry columns
  useEffect(() => {
    const el = gridContainerRef.current;
    if (!el) return;
    const updateCols = () => {
      const w = el.clientWidth;
      const next = w >= 940 ? 4 : w >= 580 ? 3 : 2;
      setColumnCount((prev) => (prev === next ? prev : next));
    };
    updateCols();
    const ro = new ResizeObserver(updateCols);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scroll smoothly back to top when top-bar refresh button is tapped
  useEffect(() => {
    const onRefresh = () => {
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    };
    window.addEventListener('motivacap:masonry-refresh', onRefresh);
    return () => window.removeEventListener('motivacap:masonry-refresh', onRefresh);
  }, []);

  const scopedCards = useMemo(() => getScopedCards(cards, scope), [cards, scope]);

  const orderedCards = useMemo(() => {
    if (scopedCards.length === 0) return [];
    const byId = new Map(scopedCards.map((c) => [c.id, c]));
    const queue = playState?.queue;
    if (!queue || queue.length === 0) return scopedCards;

    const result: Card[] = [];
    const seen = new Set<string>();
    for (const id of queue) {
      const card = byId.get(id);
      if (card && !seen.has(id)) {
        seen.add(id);
        result.push(card);
      }
    }
    for (const card of scopedCards) {
      if (!seen.has(card.id)) {
        result.push(card);
      }
    }
    return result;
  }, [scopedCards, playState]);

  // Reset progressive render window whenever scope or shuffle order changes
  const feedResetKey = `${deckKey}:${playState?.updatedAt ?? 0}`;
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_CARDS);
  }, [feedResetKey]);

  const visibleCards = useMemo(
    () => orderedCards.slice(0, visibleCount),
    [orderedCards, visibleCount]
  );
  const hasMoreCards = visibleCount < orderedCards.length;

  // Progressively append next batch before reaching bottom so 5,000+ card libraries stay instant
  useEffect(() => {
    if (!hasMoreCards) return;
    const sentinel = loadMoreSentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root || typeof IntersectionObserver === 'undefined') return;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(orderedCards.length, prev + LOAD_MORE_STEP));
        }
      },
      { root, rootMargin: '420px 0px' }
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [hasMoreCards, orderedCards.length]);

  // Shortest-column masonry distribution with guaranteed top-row stagger between adjacent columns
  const columns = useMemo(() => {
    const cols: { card: Card; variant: AspectVariant }[][] = Array.from(
      { length: columnCount },
      () => []
    );
    const heights = new Array<number>(columnCount).fill(0);
    const firstRowVariantIdx: number[] = [];

    for (let idx = 0; idx < visibleCards.length; idx++) {
      const card = visibleCards[idx];
      let targetCol = 0;

      if (idx < columnCount) {
        targetCol = idx;
      } else {
        for (let i = 1; i < columnCount; i++) {
          if (heights[i] < heights[targetCol]) targetCol = i;
        }
      }

      let variantIdx = getBaseVariantIndex(card);

      // Guarantee adjacent cards in the top row have noticeably distinct heights (7:8 vs 11:15)
      if (idx < columnCount) {
        if (idx === 0) {
          variantIdx = variantIdx === 1 ? 0 : variantIdx;
        } else {
          const prevIdx = firstRowVariantIdx[idx - 1];
          if (prevIdx === 0) {
            variantIdx = 2; // pair 7:8 next to 11:15 for crisp stagger
          } else if (prevIdx === 2) {
            variantIdx = 0; // pair 11:15 next to 7:8
          } else {
            variantIdx = idx % 2 === 0 ? 0 : 2;
          }
        }
        firstRowVariantIdx.push(variantIdx);
      } else {
        // Avoid accidental re-alignment with immediate left/right neighbor column bottom
        const currentH = heights[targetCol];
        const candidateH = currentH + CARD_ASPECT_VARIANTS[variantIdx].heightRatio;
        const leftH = targetCol > 0 ? heights[targetCol - 1] : -1;
        const rightH = targetCol < columnCount - 1 ? heights[targetCol + 1] : -1;
        if (Math.abs(candidateH - leftH) < 0.08 || Math.abs(candidateH - rightH) < 0.08) {
          variantIdx = (variantIdx + 1) % CARD_ASPECT_VARIANTS.length;
        }
      }

      const variant = CARD_ASPECT_VARIANTS[variantIdx];
      cols[targetCol].push({ card, variant });
      heights[targetCol] += variant.heightRatio + 0.07;
    }

    return cols;
  }, [visibleCards, columnCount]);

  const handleOpenReader = useCallback((id: string) => openReader(id), [openReader]);

  const triggerPullRefresh = useCallback(() => {
    if (isRefreshingRef.current) return;
    isRefreshingRef.current = true;
    setIsRefreshing(true);

    // Hold floating circular spinner smoothly at resting drop height while spinning
    const indicator = pullIndicatorRef.current;
    const svg = pullSvgRef.current;
    const arc = pullArcRef.current;
    if (indicator) {
      indicator.style.transition =
        'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease';
      indicator.style.transform = 'translate3d(-50%, 34px, 0) scale(1)';
      indicator.style.opacity = '1';
    }
    if (svg) {
      svg.style.transform = '';
    }
    if (arc) {
      arc.style.strokeDashoffset = `${(SPINNER_CIRCUMFERENCE * 0.25).toFixed(2)}`;
    }

    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      reshuffleCurrentDeck();
      isRefreshingRef.current = false;
      setIsRefreshing(false);
      applyPullVisuals(0, true);
    }, 420);
  }, [applyPullVisuals, reshuffleCurrentDeck]);

  const startPull = useCallback((clientX: number, clientY: number) => {
    const scroller = scrollRef.current;
    if (!scroller || scroller.scrollTop > 2 || isRefreshingRef.current) return;
    pullRef.current = {
      active: true,
      startX: clientX,
      startY: clientY,
      lockedPull: false,
      distance: 0,
    };
  }, []);

  const movePull = useCallback(
    (clientX: number, clientY: number, cancelNative?: () => void) => {
      const p = pullRef.current;
      if (!p.active || isRefreshingRef.current) return;
      const scroller = scrollRef.current;
      if (!scroller || scroller.scrollTop > 2) {
        p.active = false;
        if (p.distance > 0) {
          p.distance = 0;
          applyPullVisuals(0, true);
        }
        return;
      }

      const dx = clientX - p.startX;
      const dy = clientY - p.startY;
      if (!p.lockedPull) {
        if (dy < -6) {
          p.active = false;
          return;
        }
        if (dy < 8) return;
        if (Math.abs(dx) > dy) {
          p.active = false;
          return;
        }
        p.lockedPull = true;
      }

      if (dy <= 0) {
        p.distance = 0;
        applyPullVisuals(0, false);
        return;
      }

      cancelNative?.();
      // Rubber-band damping so spinner eases naturally without moving the cards underneath
      const damped = Math.min(PULL_MAX_PX, Math.round(dy * 0.48));
      p.distance = damped;
      applyPullVisuals(damped, false);
    },
    [applyPullVisuals]
  );

  const endPull = useCallback(() => {
    const p = pullRef.current;
    if (!p.active) return;
    const dist = p.distance;
    const wasLocked = p.lockedPull;
    p.active = false;
    p.lockedPull = false;
    p.distance = 0;

    if (wasLocked && dist > 6) {
      suppressClickUntilRef.current = performance.now() + 260;
    }

    if (dist >= PULL_THRESHOLD_PX) {
      triggerPullRefresh();
    } else if (dist > 0) {
      applyPullVisuals(0, true);
    }
  }, [applyPullVisuals, triggerPullRefresh]);

  // Keep scrolling 100% on the compositor thread when scrolled down:
  // attach non-passive touchmove ONLY for a touch that starts at the top (scrollTop <= 2),
  // and detach immediately on release or if the gesture turns out not to be a downward pull.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;

    let detachActiveTouch: (() => void) | null = null;

    const detach = () => {
      detachActiveTouch?.();
      detachActiveTouch = null;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || scroller.scrollTop > 2 || isRefreshingRef.current) {
        return;
      }
      detach();
      startPull(e.touches[0].clientX, e.touches[0].clientY);
      if (!pullRef.current.active) return;

      const onTouchMove = (ev: TouchEvent) => {
        if (ev.touches.length !== 1) {
          endPull();
          detach();
          return;
        }
        movePull(ev.touches[0].clientX, ev.touches[0].clientY, () => {
          if (ev.cancelable) ev.preventDefault();
        });
        if (!pullRef.current.active) {
          detach();
        }
      };

      const onTouchEnd = () => {
        endPull();
        detach();
      };

      scroller.addEventListener('touchmove', onTouchMove, { passive: false });
      scroller.addEventListener('touchend', onTouchEnd, { passive: true });
      scroller.addEventListener('touchcancel', onTouchEnd, { passive: true });

      detachActiveTouch = () => {
        scroller.removeEventListener('touchmove', onTouchMove);
        scroller.removeEventListener('touchend', onTouchEnd);
        scroller.removeEventListener('touchcancel', onTouchEnd);
      };
    };

    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    return () => {
      scroller.removeEventListener('touchstart', onTouchStart);
      detach();
    };
  }, [startPull, movePull, endPull]);

  const handleClickCapture = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (performance.now() < suppressClickUntilRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  if (orderedCards.length === 0) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
          <Sparkles className="h-7 w-7" />
        </div>
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">这里还没有灵感卡片</h2>
        <p className="mt-1.5 max-w-xs text-sm text-[var(--text-secondary)]">
          写下你的第一条生活灵感或项目想法，随时在灵感墙中发现新火花。
        </p>
        <button
          type="button"
          onClick={() => openCreateEditor()}
          className="mt-6 inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-fg)] shadow-md transition hover:bg-[var(--accent-hover)] active:scale-95"
        >
          <Plus className="h-4 w-4" />
          新建卡片
        </button>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden" data-testid="masonry-feed">
      {/* Top subtle backdrop fade behind floating FeedTopBar */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 z-20 h-14 sm:h-16"
        style={{
          backgroundImage:
            'linear-gradient(to bottom, var(--bg-canvas) 45%, color-mix(in srgb, var(--bg-canvas) 65%, transparent) 80%, transparent)',
        }}
      />

      {/* Xiaohongshu-style Floating Circular Pull-to-Refresh Spinner (cards underneath stay stationary) */}
      <div
        ref={pullIndicatorRef}
        aria-hidden={!isRefreshing}
        className="pointer-events-none absolute top-11 left-1/2 z-30 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] sm:top-13"
        style={{
          transform: 'translate3d(-50%, -20px, 0) scale(0.7)',
          opacity: 0,
          willChange: 'transform, opacity',
          boxShadow: '0 6px 20px rgba(0, 0, 0, 0.14)',
        }}
        data-testid="masonry-pull-indicator"
      >
        <svg
          ref={pullSvgRef}
          viewBox="0 0 24 24"
          className={`h-5 w-5 ${isRefreshing ? 'animate-spin' : ''}`}
          style={isRefreshing ? { animationDuration: '700ms' } : undefined}
        >
          <circle
            cx="12"
            cy="12"
            r={SPINNER_RADIUS}
            fill="none"
            stroke="var(--border-subtle)"
            strokeWidth="2.4"
            opacity="0.55"
          />
          <circle
            ref={pullArcRef}
            cx="12"
            cy="12"
            r={SPINNER_RADIUS}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={SPINNER_CIRCUMFERENCE}
            strokeDashoffset={SPINNER_CIRCUMFERENCE * 0.88}
            transform="rotate(-90 12 12)"
          />
        </svg>
      </div>

      {/* Scrollable Staggered Masonry Container (cards never shift vertically on pull) */}
      <div
        ref={scrollRef}
        className="roll-scroll h-full w-full overflow-y-auto px-2.5 pt-13 pb-24 sm:px-5 sm:pt-15 sm:pb-24 lg:px-7"
        style={{ overscrollBehaviorY: 'contain' }}
        onClickCapture={handleClickCapture}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button === 0) {
            const target = e.target as HTMLElement | null;
            if (!target?.closest('button, a, input, textarea')) {
              startPull(e.clientX, e.clientY);
            }
          }
        }}
        onPointerMove={(e) => {
          if (e.pointerType === 'mouse' && pullRef.current.active) {
            movePull(e.clientX, e.clientY, () => e.preventDefault());
          }
        }}
        onPointerUp={(e) => {
          if (e.pointerType === 'mouse') endPull();
        }}
        onPointerCancel={(e) => {
          if (e.pointerType === 'mouse') endPull();
        }}
      >
        {/* Staggered Multi-Column Xiaohongshu Waterfall */}
        <div
          ref={gridContainerRef}
          className="mx-auto flex w-full max-w-[1280px] items-start gap-2.5 sm:gap-3.5"
          data-testid="masonry-grid"
        >
          {columns.map((colItems, colIdx) => (
            <div key={colIdx} className="flex min-w-0 flex-1 flex-col gap-2.5 sm:gap-3.5">
              {colItems.map(({ card, variant }) => {
                const zone = cardZoneMap.get(card.id);
                return (
                  <MasonryCard
                    key={card.id}
                    card={card}
                    aspectClass={variant.aspectClass}
                    accentColor={zone ? getZoneCssVar(zone.tone) : null}
                    onOpenReader={handleOpenReader}
                  />
                );
              })}
            </div>
          ))}
        </div>

        {/* Progressive Load-More Sentinel (keeps initial DOM <= 60 cards even on huge libraries) */}
        {hasMoreCards && (
          <div
            ref={loadMoreSentinelRef}
            className="mt-4 flex items-center justify-center py-2 text-[11px] text-[var(--text-muted)]"
            data-testid="masonry-load-more-sentinel"
          >
            正在加载更多灵感（已显示 {visibleCards.length} / {orderedCards.length}）…
          </div>
        )}

        {/* Subtle End-of-Feed Reshuffle Trigger */}
        <div className="mt-6 flex items-center justify-center pb-2">
          <button
            type="button"
            onClick={() => {
              reshuffleCurrentDeck();
              scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3.5 py-1.5 text-[11.5px] font-medium text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-95"
            data-testid="masonry-bottom-reshuffle-btn"
          >
            <RefreshCw className="h-3 w-3" />
            共 {orderedCards.length} 张 · 换一批顺序
          </button>
        </div>
      </div>

      {/* Bottom-Centered Pill Create Card FAB (matches RollFeed & top view-switcher width) */}
      <button
        type="button"
        title="新建卡片 (Cmd+N)"
        onPointerEnter={preloadCardEditor}
        onPointerDown={preloadCardEditor}
        onClick={() => openCreateEditor()}
        className="absolute bottom-4 left-1/2 z-30 flex h-9 w-[108px] -translate-x-1/2 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-md transition-[background-color,scale] duration-150 hover:bg-[var(--accent-hover)] active:scale-95 sm:bottom-4.5 sm:w-[126px] lg:bottom-5"
        data-testid="masonry-new-card-fab"
      >
        <Plus className="h-[18px] w-[18px] stroke-[2.5]" />
      </button>
    </div>
  );
};

export const MasonryFeed = memo(MasonryFeedInner);
