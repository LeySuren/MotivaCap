import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ListFilter,
  Plus,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { scopeToDeckKey } from '@/types';
import { useRollStore } from '@/store/useRollStore';
import { getActiveRollGroup, getCardIndex, getScopedCards } from '@/core/treeRules';
import { peekNextCardId, peekPrevCardId } from '@/core/shuffleEngine';
import { preloadCardEditor } from '@/core/preloaders';
import { FeedCard } from './FeedCard';

const CARD_GAP_PX = 14;
const SWIPE_COMMIT_RATIO = 0.16;
const SWIPE_VELOCITY_PX_PER_MS = 0.42;
const SWIPE_X_THRESHOLD = 72;
const TRANSITION_MS = 250;
const TRANSITION_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const WHEEL_COOLDOWN_MS = 320;
const WHEEL_HORIZONTAL_THRESHOLD = 44;
const WHEEL_HORIZONTAL_COOLDOWN_MS = 500;
const WHEEL_IDLE_RESET_MS = 180;

function isAnyOverlayOpen(s: ReturnType<typeof useRollStore.getState>): boolean {
  return Boolean(
    s.readerCardId ||
      s.editor.open ||
      s.linkModal.open ||
      s.queueModalOpen ||
      s.markdownImport.open ||
      s.trashOpen ||
      s.backupOpen
  );
}

const RollFeedInner: React.FC = () => {
  const cards = useRollStore((s) => s.cards);
  const scope = useRollStore((s) => s.scope);
  const linkTrailLength = useRollStore((s) => s.linkTrail.length);
  const roamingCardId = useRollStore((s) => s.roamingCardId);
  const activeGroup = useRollStore((s) =>
    s.scope.type === 'root'
      ? getActiveRollGroup(s.settings.rollGroups, s.settings.activeRollGroupId)
      : null
  );
  const deckKey = scopeToDeckKey(scope, activeGroup?.id ?? null);
  const playState = useRollStore((s) => s.playStates[deckKey]);
  const autoRollEnabled = useRollStore((s) => s.settings.autoRollEnabled);
  const autoRollSeconds = useRollStore((s) => s.settings.autoRollSeconds);
  const autoRollPausedByOverlay = useRollStore(
    (s) => s.settings.autoRollEnabled && isAnyOverlayOpen(s)
  );

  const nextCard = useRollStore((s) => s.nextCard);
  const prevCard = useRollStore((s) => s.prevCard);
  const roamToLinkedCard = useRollStore((s) => s.roamToLinkedCard);
  const popLinkTrail = useRollStore((s) => s.popLinkTrail);
  const exitToParentScope = useRollStore((s) => s.exitToParentScope);
  const openReader = useRollStore((s) => s.openReader);
  const openCreateEditor = useRollStore((s) => s.openCreateEditor);
  const setQueueModalOpen = useRollStore((s) => s.setQueueModalOpen);
  const setActiveRollGroup = useRollStore((s) => s.setActiveRollGroup);

  const [isHoldPaused, setIsHoldPaused] = useState(false);

  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const currentSlotRef = useRef<HTMLDivElement | null>(null);
  const rightExitHintRef = useRef<HTMLDivElement | null>(null);
  const autoProgressBarRef = useRef<HTMLDivElement | null>(null);

  const dragRef = useRef({
    active: false,
    hasDragged: false,
    captured: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    velocityY: 0,
    axis: null as 'y' | 'x' | null,
    dx: 0,
    dy: 0,
    startedInMidZone: false,
  });

  const suppressClickUntilRef = useRef(0);

  const pendingCommitRef = useRef<{
    direction: 1 | -1;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  const lastWheelAtRef = useRef(0);
  const wheelGestureRef = useRef({
    lockedAxis: null as 'x' | 'y' | null,
    accumX: 0,
    triggeredX: false,
    lastHorizontalAt: 0,
    idleTimer: null as ReturnType<typeof setTimeout> | null,
  });

  const scopedCards = useMemo(
    () => getScopedCards(cards, scope, activeGroup),
    [cards, scope, activeGroup]
  );
  const scopedIds = useMemo(() => scopedCards.map((c) => c.id), [scopedCards]);
  const indexById = useMemo(
    () => new Map(scopedIds.map((id, i) => [id, i])),
    [scopedIds]
  );
  const cardById = useMemo(() => new Map(scopedCards.map((c) => [c.id, c])), [scopedCards]);
  const playMode = playState?.playMode ?? 'shuffle';

  const roamedCard = useMemo(
    () => (roamingCardId ? (getCardIndex(cards).activeById.get(roamingCardId) ?? null) : null),
    [cards, roamingCardId]
  );

  const currentCard = useMemo(() => {
    if (roamedCard) return roamedCard;
    if (scopedCards.length === 0) return null;
    const currentId = playState?.queue[playState.cursor];
    return (currentId ? cardById.get(currentId) : null) ?? scopedCards[0];
  }, [roamedCard, scopedCards, cardById, playState]);

  const prevCardObj = useMemo(() => {
    if (scopedCards.length <= 1) return null;
    const id = peekPrevCardId(playState, scopedIds);
    return id ? (cardById.get(id) ?? null) : null;
  }, [scopedCards.length, playState, scopedIds, cardById]);

  const nextCardObj = useMemo(() => {
    if (scopedCards.length <= 1) return null;
    const id = peekNextCardId(playState, scopedIds);
    return id ? (cardById.get(id) ?? null) : null;
  }, [scopedCards.length, playState, scopedIds, cardById]);

  const getSequentialIndex = useCallback(
    (cardId: string) => indexById.get(cardId) ?? 0,
    [indexById]
  );

  const ringSlots = useMemo(() => {
    if (!currentCard) return [];
    const samePrevNext = Boolean(
      prevCardObj && nextCardObj && prevCardObj.id === nextCardObj.id
    );
    const slots: {
      key: string;
      role: 'prev' | 'current' | 'next';
      card: typeof currentCard;
      transform: string;
    }[] = [];
    if (prevCardObj && prevCardObj.id !== currentCard.id) {
      slots.push({
        key: samePrevNext ? `${prevCardObj.id}::prev` : prevCardObj.id,
        role: 'prev',
        card: prevCardObj,
        transform: `translate3d(0, calc(-100% - ${CARD_GAP_PX}px), 0)`,
      });
    }
    slots.push({
      key: currentCard.id,
      role: 'current',
      card: currentCard,
      transform: 'translate3d(0, 0, 0)',
    });
    if (nextCardObj && nextCardObj.id !== currentCard.id) {
      slots.push({
        key: samePrevNext ? `${nextCardObj.id}::next` : nextCardObj.id,
        role: 'next',
        card: nextCardObj,
        transform: `translate3d(0, calc(100% + ${CARD_GAP_PX}px), 0)`,
      });
    }
    return slots;
  }, [currentCard, prevCardObj, nextCardObj]);

  const activeCursorKey = `${deckKey}:${playState?.cursor ?? 0}:${currentCard?.id ?? ''}`;
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (track) {
      track.style.transition = 'none';
      track.style.transform = 'translate3d(0, 0, 0)';
    }
    const currSlot = currentSlotRef.current;
    if (currSlot) {
      currSlot.style.transition = 'none';
      currSlot.style.transform = 'translate3d(0, 0, 0)';
    }
    if (rightExitHintRef.current) {
      rightExitHintRef.current.style.opacity = '0';
    }
  }, [activeCursorKey]);

  const flushPendingCommit = useCallback(() => {
    const pending = pendingCommitRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingCommitRef.current = null;
    if (pending.direction === 1) {
      nextCard();
    } else {
      prevCard();
    }
  }, [nextCard, prevCard]);

  useEffect(() => {
    return () => {
      if (pendingCommitRef.current) {
        clearTimeout(pendingCommitRef.current.timer);
        pendingCommitRef.current = null;
      }
    };
  }, []);

  const animateSwipe = useCallback(
    (direction: 1 | -1) => {
      if (scopedCards.length <= 1) return;
      if (pendingCommitRef.current) {
        flushPendingCommit();
      }

      const track = trackRef.current;
      const stage = stageRef.current;
      if (!track || !stage) {
        if (direction === 1) nextCard();
        else prevCard();
        return;
      }

      const stepPx = stage.clientHeight + CARD_GAP_PX;
      const targetY = direction === 1 ? -stepPx : stepPx;

      track.style.transition = `transform ${TRANSITION_MS}ms ${TRANSITION_EASING}`;
      track.style.transform = `translate3d(0, ${targetY}px, 0)`;

      const timer = setTimeout(() => {
        pendingCommitRef.current = null;
        if (direction === 1) {
          nextCard();
        } else {
          prevCard();
        }
      }, TRANSITION_MS);

      pendingCommitRef.current = { direction, timer };
    },
    [scopedCards.length, flushPendingCommit, nextCard, prevCard]
  );

  useEffect(() => {
    const onSwipeEvent = (e: Event) => {
      const dir = (e as CustomEvent<1 | -1>).detail;
      if (dir === 1 || dir === -1) {
        animateSwipe(dir);
      }
    };
    window.addEventListener('rollidea:swipe', onSwipeEvent);
    return () => window.removeEventListener('rollidea:swipe', onSwipeEvent);
  }, [animateSwipe]);

  // Auto-Roll pauses cleanly while roaming along a linked trail or when overlays are active
  useEffect(() => {
    const bar = autoProgressBarRef.current;
    if (
      !autoRollEnabled ||
      isHoldPaused ||
      autoRollPausedByOverlay ||
      linkTrailLength > 0 ||
      scopedCards.length <= 1
    ) {
      if (bar) {
        bar.style.transition = 'none';
        bar.style.transform = 'scaleX(0)';
      }
      return;
    }

    const durationMs = Math.max(3, autoRollSeconds) * 1000;
    let rafId1 = 0;
    let rafId2 = 0;

    if (bar) {
      bar.style.transition = 'none';
      bar.style.transform = 'scaleX(0)';
      rafId1 = requestAnimationFrame(() => {
        rafId2 = requestAnimationFrame(() => {
          const el = autoProgressBarRef.current;
          if (!el) return;
          el.style.transition = `transform ${durationMs}ms linear`;
          el.style.transform = 'scaleX(1)';
        });
      });
    }

    const timer = window.setTimeout(() => {
      animateSwipe(1);
    }, durationMs);

    return () => {
      cancelAnimationFrame(rafId1);
      cancelAnimationFrame(rafId2);
      window.clearTimeout(timer);
    };
  }, [
    autoRollEnabled,
    autoRollSeconds,
    isHoldPaused,
    autoRollPausedByOverlay,
    linkTrailLength,
    scopedCards.length,
    activeCursorKey,
    animateSwipe,
  ]);

  const canSwipeRightBack = linkTrailLength > 0 || scope.type === 'tag';

  // Mouse wheel & macOS trackpad swipe (vertical card flip + right-swipe pop link trail)
  useEffect(() => {
    const el = feedContainerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (isAnyOverlayOpen(useRollStore.getState())) return;
      const absX = Math.abs(e.deltaX);
      const absY = Math.abs(e.deltaY);
      if (absX < 3 && absY < 3) return;

      const wg = wheelGestureRef.current;
      if (wg.idleTimer) clearTimeout(wg.idleTimer);
      wg.idleTimer = setTimeout(() => {
        wg.lockedAxis = null;
        wg.accumX = 0;
        wg.triggeredX = false;
        wg.idleTimer = null;
      }, WHEEL_IDLE_RESET_MS);

      if (!wg.lockedAxis) {
        if (absX > absY * 1.6 && absX >= 8) {
          wg.lockedAxis = 'x';
        } else if (absY >= 14 && absY > absX * 1.15) {
          wg.lockedAxis = 'y';
        } else {
          return;
        }
      }

      if (wg.lockedAxis === 'x') {
        e.preventDefault();
        if (wg.triggeredX) return;
        wg.accumX += e.deltaX;
        const now = Date.now();
        if (
          Math.abs(wg.accumX) >= WHEEL_HORIZONTAL_THRESHOLD &&
          now - wg.lastHorizontalAt >= WHEEL_HORIZONTAL_COOLDOWN_MS
        ) {
          wg.triggeredX = true;
          wg.lastHorizontalAt = now;
          if (wg.accumX < 0 && canSwipeRightBack) {
            if (linkTrailLength > 0) popLinkTrail();
            else exitToParentScope();
          }
        }
        return;
      }

      if (scopedCards.length <= 1 || absY < 18) return;
      const now = Date.now();
      if (now - lastWheelAtRef.current < WHEEL_COOLDOWN_MS) return;
      lastWheelAtRef.current = now;
      animateSwipe(e.deltaY > 0 ? 1 : -1);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (wheelGestureRef.current.idleTimer) {
        clearTimeout(wheelGestureRef.current.idleTimer);
        wheelGestureRef.current.idleTimer = null;
      }
    };
  }, [
    canSwipeRightBack,
    linkTrailLength,
    scopedCards.length,
    popLinkTrail,
    exitToParentScope,
    animateSwipe,
  ]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select')) return;

      if (pendingCommitRef.current) {
        flushPendingCommit();
      }

      if (autoRollEnabled) {
        setIsHoldPaused(true);
      }

      const d = dragRef.current;
      d.active = true;
      d.hasDragged = false;
      d.captured = false;
      d.pointerId = e.pointerId;
      d.startX = e.clientX;
      d.startY = e.clientY;
      d.lastY = e.clientY;
      d.lastTime = performance.now();
      d.velocityY = 0;
      d.axis = null;
      d.dx = 0;
      d.dy = 0;
      d.startedInMidZone = e.clientX > 22 && e.clientX < window.innerWidth - 22;

      const track = trackRef.current;
      if (track) track.style.transition = 'none';
      const currSlot = currentSlotRef.current;
      if (currSlot) currSlot.style.transition = 'none';
    },
    [flushPendingCommit, autoRollEnabled]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const d = dragRef.current;
      if (!d.active || d.pointerId !== e.pointerId) return;

      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      d.dx = dx;
      d.dy = dy;

      const now = performance.now();
      const dt = now - d.lastTime;
      if (dt > 0) {
        d.velocityY = (e.clientY - d.lastY) / dt;
        d.lastY = e.clientY;
        d.lastTime = now;
      }

      if (!d.axis) {
        if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
        d.hasDragged = true;
        if (!d.captured) {
          d.captured = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore if pointer capture unavailable
          }
        }
        const allowRightBack = d.startedInMidZone && canSwipeRightBack && dx > 0;
        if (allowRightBack && Math.abs(dx) > Math.abs(dy) * 1.25) {
          d.axis = 'x';
        } else {
          d.axis = 'y';
        }
      }

      if (d.axis === 'y') {
        const track = trackRef.current;
        if (!track) return;
        const effectiveDy = scopedCards.length <= 1 ? dy * 0.25 : dy;
        track.style.transform = `translate3d(0, ${effectiveDy}px, 0)`;
      } else if (d.axis === 'x') {
        const currSlot = currentSlotRef.current;
        if (canSwipeRightBack && dx > 0) {
          if (currSlot) {
            const clampedX = Math.min(130, Math.max(0, dx * 0.55));
            currSlot.style.transform = `translate3d(${clampedX}px, 0, 0)`;
          }
          if (rightExitHintRef.current) {
            rightExitHintRef.current.style.opacity = dx > 48 ? '1' : '0';
          }
        } else if (currSlot) {
          currSlot.style.transform = 'translate3d(0, 0, 0)';
        }
      }
    },
    [canSwipeRightBack, scopedCards.length]
  );

  const finishDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const d = dragRef.current;
      if (!d.active || d.pointerId !== e.pointerId) return;
      d.active = false;
      setIsHoldPaused(false);

      if (d.captured) {
        d.captured = false;
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }

      if (rightExitHintRef.current) {
        rightExitHintRef.current.style.opacity = '0';
      }

      if (!d.hasDragged) return;

      suppressClickUntilRef.current = performance.now() + 280;

      if (d.axis === 'x') {
        const currSlot = currentSlotRef.current;
        if (currSlot) {
          currSlot.style.transition = `transform 200ms ${TRANSITION_EASING}`;
          currSlot.style.transform = 'translate3d(0, 0, 0)';
        }
        if (canSwipeRightBack && d.dx > SWIPE_X_THRESHOLD) {
          if (linkTrailLength > 0) popLinkTrail();
          else exitToParentScope();
        }
        return;
      }

      const track = trackRef.current;
      const stage = stageRef.current;
      if (!track || !stage) return;

      if (scopedCards.length <= 1) {
        track.style.transition = `transform 220ms ${TRANSITION_EASING}`;
        track.style.transform = 'translate3d(0, 0, 0)';
        return;
      }

      const thresholdPx = Math.max(48, stage.clientHeight * SWIPE_COMMIT_RATIO);
      if (d.dy < -thresholdPx || d.velocityY < -SWIPE_VELOCITY_PX_PER_MS) {
        animateSwipe(1);
      } else if (d.dy > thresholdPx || d.velocityY > SWIPE_VELOCITY_PX_PER_MS) {
        animateSwipe(-1);
      } else {
        track.style.transition = `transform 200ms ${TRANSITION_EASING}`;
        track.style.transform = 'translate3d(0, 0, 0)';
      }
    },
    [
      canSwipeRightBack,
      linkTrailLength,
      scopedCards.length,
      popLinkTrail,
      exitToParentScope,
      animateSwipe,
    ]
  );

  const handleClickCapture = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (performance.now() < suppressClickUntilRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  const handleRoamToLinkedCard = useCallback(
    (fromCardId: string, targetCardId: string) => roamToLinkedCard(fromCardId, targetCardId),
    [roamToLinkedCard]
  );
  const handleOpenReader = useCallback((cardId: string) => openReader(cardId), [openReader]);

  if (!currentCard) {
    if (scope.type === 'root' && activeGroup) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
            <ListFilter className="h-7 w-7" />
          </div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">
            分组「{activeGroup.name}」还没有卡片
          </h2>
          <p className="mt-1.5 max-w-xs text-sm text-[var(--text-secondary)]">
            往这个聚焦分组勾选需要刷的卡片，或者先切回全部卡片浏览。
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => setQueueModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-fg)] shadow-md transition hover:bg-[var(--accent-hover)] active:scale-95"
              data-testid="empty-queue-customize-btn"
            >
              <ListFilter className="h-4 w-4" />
              编辑分组卡片
            </button>
            <button
              type="button"
              onClick={() => void setActiveRollGroup(null)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-control-hover)] active:scale-95"
              data-testid="empty-queue-restore-all-btn"
            >
              <RotateCcw className="h-4 w-4 text-[var(--accent)]" />
              切回全部卡片
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
          <Sparkles className="h-7 w-7" />
        </div>
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">这里还没有卡片</h2>
        <p className="mt-1.5 max-w-xs text-sm text-[var(--text-secondary)]">
          写下你的第一条灵感卡片，随时上下刷出新火花，或在思考画布中自由连线。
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
    <div
      ref={feedContainerRef}
      className="@container relative flex h-full w-full touch-none flex-col items-center justify-center overflow-hidden px-3 pt-14 pb-17 sm:px-6 sm:pt-16 sm:pb-18 lg:px-8 lg:pt-18 lg:pb-19"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onClickCapture={handleClickCapture}
    >
      {/* Centered Symmetrical Card Stage */}
      <div className="relative flex h-full w-full max-w-[600px] flex-col items-center justify-center lg:max-w-[560px]">
        {/* Immersive 3-Slot GPU Virtual Carousel */}
        <div
          ref={stageRef}
          className="relative min-h-0 w-full flex-1 max-h-[760px] touch-none overflow-hidden rounded-[26px]"
        >
          <div
            ref={trackRef}
            className="relative h-full w-full"
            style={{ willChange: 'transform', transform: 'translate3d(0, 0, 0)' }}
          >
            {ringSlots.map((slot) => {
              const isCurrent = slot.role === 'current';
              return (
                <div
                  key={slot.key}
                  ref={isCurrent ? currentSlotRef : undefined}
                  aria-hidden={isCurrent ? undefined : true}
                  className={isCurrent ? 'absolute inset-0' : 'pointer-events-none absolute inset-0'}
                  style={{
                    willChange: isCurrent ? 'transform' : undefined,
                    transform: slot.transform,
                    transition: 'none',
                  }}
                >
                  <FeedCard
                    card={slot.card}
                    playMode={playMode}
                    sequentialIndex={getSequentialIndex(slot.card.id)}
                    totalInDeck={scopedCards.length}
                    isRoaming={isCurrent && Boolean(roamedCard)}
                    onRoamToLinkedCard={handleRoamToLinkedCard}
                    onOpenFullReader={handleOpenReader}
                  />
                </div>
              );
            })}
          </div>

          {/* Right-swipe visual cue (pop link trail / exit tag) */}
          <div
            ref={rightExitHintRef}
            style={{ opacity: 0 }}
            className="pointer-events-none absolute top-1/2 left-4 z-30 -translate-y-1/2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] shadow-lg transition-opacity duration-150"
          >
            {linkTrailLength > 0 ? '← 松手返回上一张' : '← 松手返回卡片流'}
          </div>
        </div>

        {/* Desktop-only subtle Prev / Next side arrows (shown only when container has room) */}
        {scopedCards.length > 1 && (
          <div className="pointer-events-none absolute top-1/2 -right-14 hidden -translate-y-1/2 flex-col items-center gap-2 @[680px]:flex">
            <button
              type="button"
              title="上一张 (↑ / K)"
              onClick={() => animateSwipe(-1)}
              className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] shadow-xs transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] active:scale-90"
              data-testid="desktop-prev-btn"
            >
              <ChevronUp className="h-5 w-5" />
            </button>
            <button
              type="button"
              title="下一张 (↓ / J)"
              onClick={() => animateSwipe(1)}
              className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] shadow-xs transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] active:scale-90"
              data-testid="desktop-next-btn"
            >
              <ChevronDown className="h-5 w-5" />
            </button>
          </div>
        )}
      </div>

      {/* Bottom-Centered Pill Create Card FAB */}
      <button
        type="button"
        title="新建卡片 (Cmd+N)"
        onPointerEnter={preloadCardEditor}
        onPointerDown={(e) => {
          e.stopPropagation();
          preloadCardEditor();
        }}
        onClick={(e) => {
          e.stopPropagation();
          openCreateEditor();
        }}
        className="absolute bottom-4 left-1/2 z-30 flex h-9 w-[108px] -translate-x-1/2 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-md transition-[background-color,scale] duration-150 hover:bg-[var(--accent-hover)] active:scale-95 sm:bottom-4.5 sm:w-[126px] lg:bottom-5"
        data-testid="rail-new-card"
      >
        <Plus className="h-[18px] w-[18px] stroke-[2.5]" />
      </button>

      {/* Auto-Roll sleek progress indicator at very bottom */}
      {autoRollEnabled && linkTrailLength === 0 && scopedCards.length > 1 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 h-1 overflow-hidden bg-[var(--border-subtle)]">
          <div
            ref={autoProgressBarRef}
            className="h-full w-full origin-left bg-[var(--accent)]"
            style={{ transform: 'scaleX(0)', willChange: 'transform' }}
          />
        </div>
      )}
    </div>
  );
};

export const RollFeed = memo(RollFeedInner);
