import type { CanvasZone } from '@/types';

export const CANVAS_CARD_WIDTH = 236;
export const CANVAS_CARD_ESTIMATED_HEIGHT = 176;
export const CANVAS_GRID_STEP = 12;

export function snapToGrid(value: number, step = CANVAS_GRID_STEP): number {
  return Math.round(value / step) * step;
}

/**
 * Checks whether a card's visual center point falls inside a visual zone's bounds.
 * Pure spatial containment — no rigid hierarchy lock-in.
 */
export function isCardInsideZone(
  pos: { x: number; y: number },
  zone: Pick<CanvasZone, 'x' | 'y' | 'width' | 'height'>,
  cardWidth = CANVAS_CARD_WIDTH,
  cardHeight = CANVAS_CARD_ESTIMATED_HEIGHT
): boolean {
  const cx = pos.x + cardWidth / 2;
  const cy = pos.y + cardHeight / 2;
  return (
    cx >= zone.x &&
    cx <= zone.x + zone.width &&
    cy >= zone.y &&
    cy <= zone.y + zone.height
  );
}
