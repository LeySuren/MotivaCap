import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import type { Card } from '@/types';

const LONG_PRESS_MS = 420;
const MOVE_CANCEL_PX = 8;

export interface SubCardMenuTarget {
  card: Card;
  x: number;
  y: number;
}

/**
 * Ultra-lightweight (<1 kB) container-delegated long-press + right-click hook for Layer 2 sub-cards.
 * - Zero per-pill closure allocation (binds ONE delegated handler pair on the parent container)
 * - Zero idle pointermove listeners (attaches passive window listeners ONLY while a press is held)
 * - Cancels cleanly if finger/pointer drags >= 8px so RollFeed swipes never conflict
 */
export function useSubCardContextMenu(subCards: readonly Card[], resetKey?: string) {
  const [menuTarget, setMenuTarget] = useState<SubCardMenuTarget | null>(null);
  const subCardsRef = useRef(subCards);
  subCardsRef.current = subCards;

  const cleanupPressRef = useRef<(() => void) | null>(null);
  const suppressClickUntilRef = useRef(0);

  const cancelLongPress = useCallback(() => {
    cleanupPressRef.current?.();
    cleanupPressRef.current = null;
  }, []);

  const closeMenu = useCallback(() => {
    cancelLongPress();
    setMenuTarget(null);
  }, [cancelLongPress]);

  // Close stale menu if the parent card changes (e.g. auto-roll or navigation)
  useEffect(() => {
    closeMenu();
  }, [resetKey, closeMenu]);

  useEffect(() => cancelLongPress, [cancelLongPress]);

  const openMenuAt = useCallback(
    (card: Card, x: number, y: number) => {
      cancelLongPress();
      setMenuTarget({ card, x, y });
    },
    [cancelLongPress]
  );

  const shouldSuppressClick = useCallback(
    () => performance.now() < suppressClickUntilRef.current,
    []
  );

  const findSubCardFromEventTarget = useCallback((rawTarget: EventTarget | null): Card | null => {
    const el = rawTarget instanceof HTMLElement ? rawTarget : null;
    if (!el || el.closest('[data-subcard-menu-ignore="true"]')) return null;
    const trigger = el.closest<HTMLElement>('[data-subcard-id]');
    const cardId = trigger?.dataset.subcardId;
    if (!cardId) return null;
    return subCardsRef.current.find((c) => c.id === cardId) ?? null;
  }, []);

  const containerProps = useMemo(
    () => ({
      onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
        const card = findSubCardFromEventTarget(e.target);
        if (!card) return;
        e.preventDefault();
        e.stopPropagation();
        openMenuAt(card, e.clientX, e.clientY);
      },
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const card = findSubCardFromEventTarget(e.target);
        if (!card) return;

        cancelLongPress();
        const startX = e.clientX;
        const startY = e.clientY;
        const pointerId = e.pointerId;

        const onWindowMove = (ev: PointerEvent) => {
          if (ev.pointerId !== pointerId) return;
          if (
            Math.abs(ev.clientX - startX) > MOVE_CANCEL_PX ||
            Math.abs(ev.clientY - startY) > MOVE_CANCEL_PX
          ) {
            cancelLongPress();
          }
        };
        const onWindowEnd = (ev: PointerEvent) => {
          if (ev.pointerId !== pointerId) return;
          cancelLongPress();
        };
        const onWindowInterrupt = () => {
          cancelLongPress();
        };

        const detachWindowListeners = () => {
          window.removeEventListener('pointermove', onWindowMove);
          window.removeEventListener('pointerup', onWindowEnd);
          window.removeEventListener('pointercancel', onWindowEnd);
          window.removeEventListener('dragstart', onWindowInterrupt, true);
          window.removeEventListener('scroll', onWindowInterrupt, true);
        };

        const timer = setTimeout(() => {
          detachWindowListeners();
          cleanupPressRef.current = null;
          suppressClickUntilRef.current = performance.now() + 500;
          try {
            navigator.vibrate?.(12);
          } catch {
            // Ignore when vibration API is unavailable
          }
          setMenuTarget({ card, x: startX, y: startY });
        }, LONG_PRESS_MS);

        window.addEventListener('pointermove', onWindowMove, { passive: true });
        window.addEventListener('pointerup', onWindowEnd, { passive: true });
        window.addEventListener('pointercancel', onWindowEnd, { passive: true });
        window.addEventListener('dragstart', onWindowInterrupt, { passive: true, capture: true });
        window.addEventListener('scroll', onWindowInterrupt, { passive: true, capture: true });

        cleanupPressRef.current = () => {
          clearTimeout(timer);
          detachWindowListeners();
        };
      },
    }),
    [cancelLongPress, findSubCardFromEventTarget, openMenuAt]
  );

  return {
    menuTarget,
    openMenuAt,
    closeMenu,
    shouldSuppressClick,
    containerProps,
  };
}
