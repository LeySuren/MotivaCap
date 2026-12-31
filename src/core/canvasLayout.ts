import type {
  CanvasNodePosition,
  CanvasZone,
  Card,
  CardLink,
} from '@/types';
import { getGraphIndex } from './treeRules';

export const CANVAS_CARD_WIDTH = 236;
export const CANVAS_CARD_ESTIMATED_HEIGHT = 176;
export const CANVAS_GRID_STEP = 12;

const COL_GAP = 60;
const ROW_GAP = 64;
const CLUSTER_GAP = 108;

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

/**
 * Returns IDs of all active cards whose center currently lies inside the given zone.
 */
export function getCardIdsInsideZone(
  activeCardIds: readonly string[],
  positionByCardId: ReadonlyMap<string, { x: number; y: number }>,
  zone: Pick<CanvasZone, 'x' | 'y' | 'width' | 'height'>,
  heightByCardId?: ReadonlyMap<string, number>
): string[] {
  const result: string[] = [];
  for (let i = 0; i < activeCardIds.length; i += 1) {
    const id = activeCardIds[i];
    const pos = positionByCardId.get(id);
    if (!pos) continue;
    const h = heightByCardId?.get(id) ?? CANVAS_CARD_ESTIMATED_HEIGHT;
    if (isCardInsideZone(pos, zone, CANVAS_CARD_WIDTH, h)) {
      result.push(id);
    }
  }
  return result;
}

function rectsOverlap(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  padX = 24,
  padY = 24
): boolean {
  return (
    Math.abs(ax - bx) < CANVAS_CARD_WIDTH + padX &&
    Math.abs(ay - by) < CANVAS_CARD_ESTIMATED_HEIGHT + padY
  );
}

/**
 * Finds a clean non-overlapping canvas coordinate for a card that doesn't have a saved position yet.
 * If it already has a linked neighbor with a saved position, places it neatly beside that neighbor;
 * otherwise places it in the next tidy open grid slot.
 */
export function findOpenCanvasPosition(
  existingPositions: readonly { x: number; y: number }[],
  anchorPos?: { x: number; y: number } | null
): { x: number; y: number } {
  const isFree = (x: number, y: number) =>
    !existingPositions.some((p) => rectsOverlap(x, y, p.x, p.y));

  if (anchorPos) {
    const stepX = CANVAS_CARD_WIDTH + COL_GAP;
    const stepY = CANVAS_CARD_ESTIMATED_HEIGHT + ROW_GAP;
    const offsets = [
      [stepX, 0],
      [0, stepY],
      [stepX, stepY],
      [-stepX, 0],
      [0, -stepY],
      [stepX, -stepY],
      [-stepX, stepY],
      [stepX * 2, 0],
      [0, stepY * 2],
    ];
    for (const [dx, dy] of offsets) {
      const cx = snapToGrid(anchorPos.x + dx);
      const cy = snapToGrid(anchorPos.y + dy);
      if (isFree(cx, cy)) return { x: cx, y: cy };
    }
  }

  const cols = 4;
  const stepX = CANVAS_CARD_WIDTH + COL_GAP;
  const stepY = CANVAS_CARD_ESTIMATED_HEIGHT + ROW_GAP;
  for (let idx = 0; idx < 400; idx += 1) {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = snapToGrid(120 + col * stepX);
    const cy = snapToGrid(120 + row * stepY);
    if (isFree(cx, cy)) return { x: cx, y: cy };
  }

  return {
    x: snapToGrid(120 + existingPositions.length * 36),
    y: snapToGrid(120 + existingPositions.length * 36),
  };
}

/**
 * Ensures every active card has a deterministic canvas coordinate without disturbing cards
 * that already have saved user positions.
 */
export function resolveAllCanvasPositions(
  activeCards: readonly Card[],
  links: readonly CardLink[],
  savedPositions: readonly CanvasNodePosition[],
  now = Date.now()
): {
  positionByCardId: Map<string, CanvasNodePosition>;
  newlyPlaced: CanvasNodePosition[];
} {
  const positionByCardId = new Map<string, CanvasNodePosition>();
  for (let i = 0; i < savedPositions.length; i += 1) {
    positionByCardId.set(savedPositions[i].cardId, savedPositions[i]);
  }

  const graph = getGraphIndex(activeCards, links);
  const occupied: { x: number; y: number }[] = [];
  for (const c of activeCards) {
    const pos = positionByCardId.get(c.id);
    if (pos) occupied.push({ x: pos.x, y: pos.y });
  }

  const newlyPlaced: CanvasNodePosition[] = [];
  for (let i = 0; i < activeCards.length; i += 1) {
    const card = activeCards[i];
    if (positionByCardId.has(card.id)) continue;

    // Prefer placing near a linked neighbor that already has a position
    let anchor: { x: number; y: number } | null = null;
    const neighbors = graph.neighborsByCardId.get(card.id);
    if (neighbors) {
      for (const nb of neighbors) {
        const nbPos = positionByCardId.get(nb.card.id);
        if (nbPos) {
          anchor = { x: nbPos.x, y: nbPos.y };
          break;
        }
      }
    }

    const placed = findOpenCanvasPosition(occupied, anchor);
    const entry: CanvasNodePosition = {
      cardId: card.id,
      x: placed.x,
      y: placed.y,
      updatedAt: now,
    };
    positionByCardId.set(card.id, entry);
    occupied.push(placed);
    newlyPlaced.push(entry);
  }

  return { positionByCardId, newlyPlaced };
}

/**
 * One-click Milanote cluster auto-layout:
 * - Groups linked cards into connected components (BFS), placing hub cards (highest degree) first
 *   and arranging each cluster in a clean compact grid with breathing room between clusters.
 * - Places isolated (0-link) cards together in a tidy grid to the right/bottom.
 */
export function computeAutoClusterLayout(
  activeCards: readonly Card[],
  links: readonly CardLink[],
  now = Date.now()
): CanvasNodePosition[] {
  if (activeCards.length === 0) return [];

  const graph = getGraphIndex(activeCards, links);
  const visited = new Set<string>();
  const multiClusters: Card[][] = [];
  const singletons: Card[] = [];

  for (const card of activeCards) {
    if (visited.has(card.id)) continue;
    const neighbors = graph.neighborsByCardId.get(card.id);
    if (!neighbors || neighbors.length === 0) {
      visited.add(card.id);
      singletons.push(card);
      continue;
    }

    // BFS connected component
    const comp: Card[] = [];
    const queue: Card[] = [card];
    visited.add(card.id);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      const nbs = graph.neighborsByCardId.get(cur.id) ?? [];
      for (const nb of nbs) {
        if (!visited.has(nb.card.id)) {
          visited.add(nb.card.id);
          queue.push(nb.card);
        }
      }
    }

    // Put highest-degree hub card first inside each cluster
    comp.sort((a, b) => {
      const degA = graph.neighborsByCardId.get(a.id)?.length ?? 0;
      const degB = graph.neighborsByCardId.get(b.id)?.length ?? 0;
      if (degB !== degA) return degB - degA;
      return a.sortOrder - b.sortOrder || a.createdAt - b.createdAt;
    });
    multiClusters.push(comp);
  }

  // Largest clusters first for balanced visual hierarchy
  multiClusters.sort((a, b) => b.length - a.length);

  const stepX = CANVAS_CARD_WIDTH + COL_GAP;
  const stepY = CANVAS_CARD_ESTIMATED_HEIGHT + ROW_GAP;
  const results: CanvasNodePosition[] = [];

  const groupsToPlace: Card[][] = [...multiClusters];
  if (singletons.length > 0) {
    groupsToPlace.push(singletons);
  }

  let cursorX = 120;
  let cursorY = 120;
  let rowMaxHeight = 0;
  const maxRowWidth = 1480;

  for (const group of groupsToPlace) {
    const cols =
      group.length <= 2 ? group.length : group.length <= 6 ? 2 : group.length <= 12 ? 3 : 4;
    const rows = Math.ceil(group.length / cols);
    const blockW = cols * stepX - COL_GAP;
    const blockH = rows * stepY - ROW_GAP;

    if (cursorX > 120 && cursorX + blockW > maxRowWidth) {
      cursorX = 120;
      cursorY += rowMaxHeight + CLUSTER_GAP;
      rowMaxHeight = 0;
    }

    for (let i = 0; i < group.length; i += 1) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      results.push({
        cardId: group[i].id,
        x: snapToGrid(cursorX + col * stepX),
        y: snapToGrid(cursorY + row * stepY),
        updatedAt: now,
      });
    }

    cursorX += blockW + CLUSTER_GAP;
    rowMaxHeight = Math.max(rowMaxHeight, blockH);
  }

  return results;
}

export type AnchorSide = 'top' | 'right' | 'bottom' | 'left';

export interface AnchorPoint {
  x: number;
  y: number;
  side: AnchorSide;
}

export function getCardAnchorPoint(
  rect: { x: number; y: number; width: number; height: number },
  side: AnchorSide
): AnchorPoint {
  switch (side) {
    case 'top':
      return { x: rect.x + rect.width / 2, y: rect.y, side };
    case 'right':
      return { x: rect.x + rect.width, y: rect.y + rect.height / 2, side };
    case 'bottom':
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height, side };
    case 'left':
      return { x: rect.x, y: rect.y + rect.height / 2, side };
  }
}

/**
 * Picks clean closest side anchors between two card rectangles and produces
 * a smooth cubic Bezier SVG path + midpoint for the disconnect pill.
 */
export function computeBezierLinkGeometry(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): { path: string; midX: number; midY: number; start: AnchorPoint; end: AnchorPoint } {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  const dx = bx - ax;
  const dy = by - ay;

  let startSide: AnchorSide;
  let endSide: AnchorSide;
  if (Math.abs(dx) >= Math.abs(dy)) {
    startSide = dx >= 0 ? 'right' : 'left';
    endSide = dx >= 0 ? 'left' : 'right';
  } else {
    startSide = dy >= 0 ? 'bottom' : 'top';
    endSide = dy >= 0 ? 'top' : 'bottom';
  }

  const start = getCardAnchorPoint(a, startSide);
  const end = getCardAnchorPoint(b, endSide);

  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  const curve = Math.max(36, Math.min(130, dist * 0.36));

  const offset = (pt: AnchorPoint) => {
    switch (pt.side) {
      case 'right':
        return { x: pt.x + curve, y: pt.y };
      case 'left':
        return { x: pt.x - curve, y: pt.y };
      case 'bottom':
        return { x: pt.x, y: pt.y + curve };
      case 'top':
        return { x: pt.x, y: pt.y - curve };
    }
  };

  const c1 = offset(start);
  const c2 = offset(end);
  const path = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  // Exact cubic Bezier midpoint at t = 0.5
  const midX = 0.125 * start.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * end.x;
  const midY = 0.125 * start.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * end.y;

  return { path, midX, midY, start, end };
}

/**
 * Computes a smooth elastic preview Bezier path from an anchor handle to the live cursor point.
 */
export function computeDraftBezierPath(start: AnchorPoint, endX: number, endY: number): string {
  const dist = Math.hypot(endX - start.x, endY - start.y);
  const curve = Math.max(30, Math.min(110, dist * 0.34));
  let c1x = start.x;
  let c1y = start.y;
  if (start.side === 'right') c1x += curve;
  else if (start.side === 'left') c1x -= curve;
  else if (start.side === 'bottom') c1y += curve;
  else c1y -= curve;

  const c2x = endX - (endX - start.x) * 0.2;
  const c2y = endY - (endY - start.y) * 0.2;
  return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`;
}
