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

export const ZONE_PAD_TOP = 60;
export const ZONE_PAD_X = 24;
export const ZONE_PAD_BOTTOM = 24;
export const ZONE_MIN_WIDTH = 300;
export const ZONE_MIN_HEIGHT = 216;
export const ZONE_COLLISION_GAP = 36;
export const ZONE_CARD_STEP_X = 276; // 236 card width + 40px gap (multiple of 12)
export const ZONE_CARD_GAP_Y = 36;
export const ZONE_DRAG_EDGE_GRACE = 36;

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

// ============================================================================
// Adaptive Thinking Zones: Auto-Fit, Smart Slot Placement & Collision Avoidance
// ============================================================================

export interface CanvasRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function rectsIntersect(a: CanvasRect, b: CanvasRect, pad = 0): boolean {
  return !(
    a.x + a.width + pad <= b.x ||
    b.x + b.width + pad <= a.x ||
    a.y + a.height + pad <= b.y ||
    b.y + b.height + pad <= a.y
  );
}

function rectIntersectionArea(a: CanvasRect, b: CanvasRect): number {
  const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

function getCardHeight(
  cardId: string,
  heightByCardId?: ReadonlyMap<string, number>
): number {
  const measured = heightByCardId?.get(cardId);
  return measured && measured > 40 ? measured : CANVAS_CARD_ESTIMATED_HEIGHT;
}

/**
 * Computes tightly-fitted, grid-snapped zone bounds around its member cards.
 * Empty zones smoothly contract to a clean compact placeholder anchored at (zone.x, zone.y).
 */
export function computeAutoFitZoneBounds(
  zone: Pick<CanvasZone, 'x' | 'y' | 'width' | 'height'>,
  memberRects: readonly CanvasRect[]
): CanvasRect {
  if (memberRects.length === 0) {
    return {
      x: snapToGrid(zone.x),
      y: snapToGrid(zone.y),
      width: ZONE_MIN_WIDTH,
      height: ZONE_MIN_HEIGHT,
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < memberRects.length; i += 1) {
    const r = memberRects[i];
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }

  const x = snapToGrid(minX - ZONE_PAD_X);
  const y = snapToGrid(minY - ZONE_PAD_TOP);
  const right = snapToGrid(maxX + ZONE_PAD_X);
  const bottom = snapToGrid(maxY + ZONE_PAD_BOTTOM);
  const width = Math.max(ZONE_MIN_WIDTH, Math.ceil((right - x) / CANVAS_GRID_STEP) * CANVAS_GRID_STEP);
  const height = Math.max(ZONE_MIN_HEIGHT, Math.ceil((bottom - y) / CANVAS_GRID_STEP) * CANVAS_GRID_STEP);

  return { x, y, width, height };
}

/**
 * Computes 1-to-1 spatial zone membership across all active cards and active zones.
 * Mirrors `getCardZoneMap` precedence: if two zones overlap, the topmost (later) zone wins.
 */
export function resolveZoneMembership(
  activeCardIds: readonly string[],
  positionByCardId: ReadonlyMap<string, { x: number; y: number }>,
  activeZones: readonly CanvasZone[],
  heightByCardId?: ReadonlyMap<string, number>
): {
  cardToZoneId: Map<string, string>;
  zoneToCardIds: Map<string, string[]>;
} {
  const cardToZoneId = new Map<string, string>();
  const zoneToCardIds = new Map<string, string[]>();
  for (let i = 0; i < activeZones.length; i += 1) {
    zoneToCardIds.set(activeZones[i].id, []);
  }
  if (activeZones.length === 0) {
    return { cardToZoneId, zoneToCardIds };
  }

  for (let i = 0; i < activeCardIds.length; i += 1) {
    const cardId = activeCardIds[i];
    const pos = positionByCardId.get(cardId);
    if (!pos) continue;
    const h = getCardHeight(cardId, heightByCardId);
    for (let zIdx = activeZones.length - 1; zIdx >= 0; zIdx -= 1) {
      const zone = activeZones[zIdx];
      if (isCardInsideZone(pos, zone, CANVAS_CARD_WIDTH, h)) {
        cardToZoneId.set(cardId, zone.id);
        zoneToCardIds.get(zone.id)!.push(cardId);
        break;
      }
    }
  }

  return { cardToZoneId, zoneToCardIds };
}

/**
 * Gradual edge-intent evaluation while or after dragging a card:
 * 1. Entering another zone (center inside or >= 35% area overlap) -> switches to that zone.
 * 2. Starting inside a zone and staying overlapping or within `ZONE_DRAG_EDGE_GRACE` (36px)
 *    of its border -> stays inside that zone so auto-fit stretches smoothly around it.
 * 3. Dragged clearly clear of its starting zone into blank space -> detaches (`null`).
 */
export function resolveDraggedCardTargetZone(
  cardRect: CanvasRect,
  initialZoneId: string | null,
  activeZones: readonly CanvasZone[]
): CanvasZone | null {
  const cardArea = Math.max(1, cardRect.width * cardRect.height);

  // Priority 1: Meaningful entry into any OTHER active zone (or any zone if started unzoned)
  for (let i = activeZones.length - 1; i >= 0; i -= 1) {
    const zone = activeZones[i];
    if (zone.id === initialZoneId) continue;
    if (
      isCardInsideZone(cardRect, zone, cardRect.width, cardRect.height) ||
      rectIntersectionArea(cardRect, zone) / cardArea >= 0.35
    ) {
      return zone;
    }
  }

  // Priority 2: Started inside a zone -> stay attached while touching or within edge grace
  if (initialZoneId) {
    const origZone = activeZones.find((z) => z.id === initialZoneId);
    if (origZone && rectsIntersect(cardRect, origZone, ZONE_DRAG_EDGE_GRACE)) {
      return origZone;
    }
  }

  return null;
}

/**
 * Finds tidy, non-overlapping grid slots inside (or cleanly extending) a target zone
 * for one or more incoming cards.
 */
export function findOpenSlotsInZone(
  zone: Pick<CanvasZone, 'x' | 'y' | 'width' | 'height'>,
  existingMemberRects: readonly CanvasRect[],
  incomingHeights: readonly number[]
): { x: number; y: number }[] {
  if (incomingHeights.length === 0) return [];

  let originX = snapToGrid(zone.x + ZONE_PAD_X);
  let originY = snapToGrid(zone.y + ZONE_PAD_TOP);
  let cols = 3;
  let maxCardH = CANVAS_CARD_ESTIMATED_HEIGHT;

  if (existingMemberRects.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < existingMemberRects.length; i += 1) {
      const r = existingMemberRects[i];
      if (r.x < minX) minX = r.x;
      if (r.y < minY) minY = r.y;
      if (r.x + r.width > maxX) maxX = r.x + r.width;
      if (r.height > maxCardH) maxCardH = r.height;
    }
    originX = snapToGrid(minX);
    originY = snapToGrid(minY);
    const spanCols = Math.max(1, Math.round((maxX - minX) / ZONE_CARD_STEP_X));
    cols = Math.max(3, Math.min(4, spanCols));
  }

  for (let i = 0; i < incomingHeights.length; i += 1) {
    if (incomingHeights[i] > maxCardH) maxCardH = incomingHeights[i];
  }
  const stepY = snapToGrid(Math.min(300, maxCardH) + ZONE_CARD_GAP_Y);

  const occupied: CanvasRect[] = existingMemberRects.map((r) => ({ ...r }));
  const placed: { x: number; y: number }[] = [];

  for (let k = 0; k < incomingHeights.length; k += 1) {
    const h = incomingHeights[k] > 40 ? incomingHeights[k] : CANVAS_CARD_ESTIMATED_HEIGHT;
    let found: { x: number; y: number } | null = null;
    for (let idx = 0; idx < 300; idx += 1) {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cx = snapToGrid(originX + col * ZONE_CARD_STEP_X);
      const cy = snapToGrid(originY + row * stepY);
      const cand: CanvasRect = { x: cx, y: cy, width: CANVAS_CARD_WIDTH, height: h };
      if (!occupied.some((o) => rectsIntersect(cand, o, 16))) {
        found = { x: cx, y: cy };
        occupied.push(cand);
        break;
      }
    }
    if (!found) {
      const fallback = {
        x: snapToGrid(originX + (k % cols) * ZONE_CARD_STEP_X),
        y: snapToGrid(originY + Math.ceil((occupied.length + 1) / cols) * stepY),
      };
      occupied.push({ ...fallback, width: CANVAS_CARD_WIDTH, height: h });
      found = fallback;
    }
    placed.push(found);
  }

  return placed;
}

/**
 * Places detached card(s) neatly outside an old zone (avoiding all active zones and other cards).
 */
export function findOpenSlotsOutsideZone(
  zone: CanvasRect,
  incomingHeights: readonly number[],
  existingCardRects: readonly CanvasRect[],
  activeZones: readonly CanvasRect[]
): { x: number; y: number }[] {
  if (incomingHeights.length === 0) return [];

  const occupiedCards: CanvasRect[] = existingCardRects.map((r) => ({ ...r }));
  const results: { x: number; y: number }[] = [];
  const clearance = ZONE_COLLISION_GAP + 12;

  const isFree = (cand: CanvasRect) =>
    !activeZones.some((z) => rectsIntersect(cand, z, 20)) &&
    !occupiedCards.some((c) => rectsIntersect(cand, c, 18));

  for (let k = 0; k < incomingHeights.length; k += 1) {
    const h = incomingHeights[k] > 40 ? incomingHeights[k] : CANVAS_CARD_ESTIMATED_HEIGHT;
    const stepY = snapToGrid(h + ZONE_CARD_GAP_Y);
    let found: { x: number; y: number } | null = null;

    for (let ring = 0; ring < 8 && !found; ring += 1) {
      const candidates: { x: number; y: number }[] = [];
      const rightX = snapToGrid(zone.x + zone.width + clearance + ring * ZONE_CARD_STEP_X);
      const bottomY = snapToGrid(zone.y + zone.height + clearance + ring * stepY);
      const leftX = snapToGrid(zone.x - clearance - CANVAS_CARD_WIDTH - ring * ZONE_CARD_STEP_X);
      const topY = snapToGrid(zone.y - clearance - h - ring * stepY);

      for (let i = 0; i <= 4; i += 1) {
        candidates.push({ x: rightX, y: snapToGrid(zone.y + ZONE_PAD_TOP + i * stepY) });
      }
      for (let i = 0; i <= 4; i += 1) {
        candidates.push({ x: snapToGrid(zone.x + i * ZONE_CARD_STEP_X), y: bottomY });
      }
      for (let i = 0; i <= 4; i += 1) {
        candidates.push({ x: leftX, y: snapToGrid(zone.y + ZONE_PAD_TOP + i * stepY) });
      }
      for (let i = 0; i <= 4; i += 1) {
        candidates.push({ x: snapToGrid(zone.x + i * ZONE_CARD_STEP_X), y: topY });
      }

      for (let cIdx = 0; cIdx < candidates.length; cIdx += 1) {
        const cand: CanvasRect = {
          x: candidates[cIdx].x,
          y: candidates[cIdx].y,
          width: CANVAS_CARD_WIDTH,
          height: h,
        };
        if (isFree(cand)) {
          found = candidates[cIdx];
          occupiedCards.push(cand);
          break;
        }
      }
    }

    if (!found) {
      const fallback = {
        x: snapToGrid(zone.x + zone.width + clearance + k * ZONE_CARD_STEP_X),
        y: snapToGrid(zone.y + ZONE_PAD_TOP),
      };
      occupiedCards.push({ ...fallback, width: CANVAS_CARD_WIDTH, height: h });
      found = fallback;
    }
    results.push(found);
  }

  return results;
}

/**
 * Finds the closest clean, non-overlapping origin for a brand-new zone of size `(targetW, targetH)`
 * anchored near `(preferredX, preferredY)`.
 */
export function findOpenOriginForNewZone(
  preferredX: number,
  preferredY: number,
  targetW: number,
  targetH: number,
  existingZones: readonly CanvasRect[]
): { x: number; y: number } {
  const startX = snapToGrid(preferredX);
  const startY = snapToGrid(preferredY);
  const isClear = (x: number, y: number) => {
    const rect: CanvasRect = { x, y, width: targetW, height: targetH };
    return !existingZones.some((z) => rectsIntersect(rect, z, ZONE_COLLISION_GAP));
  };

  if (isClear(startX, startY)) {
    return { x: startX, y: startY };
  }

  const stepX = snapToGrid(Math.max(120, Math.min(targetW, 360) + ZONE_COLLISION_GAP));
  const stepY = snapToGrid(Math.max(120, Math.min(targetH, 260) + ZONE_COLLISION_GAP));

  for (let radius = 1; radius <= 12; radius += 1) {
    const dirs: [number, number][] = [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];
    for (let d = 0; d < dirs.length; d += 1) {
      const cx = snapToGrid(startX + dirs[d][0] * radius * stepX);
      const cy = snapToGrid(startY + dirs[d][1] * radius * stepY);
      if (isClear(cx, cy)) return { x: cx, y: cy };
    }
  }

  const maxRight = existingZones.reduce((m, z) => Math.max(m, z.x + z.width), startX);
  return {
    x: snapToGrid(maxRight + ZONE_COLLISION_GAP + 24),
    y: startY,
  };
}

/**
 * Resolves overlaps between active zones by gently nudging neighboring zones (together with
 * all cards inside them) outward along the minimal separation axis, and protects unzoned cards
 * from being accidentally swallowed when a nearby zone expands.
 */
export function resolveZoneCollisionsAndProtectUnzoned(params: {
  allZones: readonly CanvasZone[];
  fixedZoneIds: ReadonlySet<string>;
  zoneToCardIds: ReadonlyMap<string, readonly string[]>;
  positionByCardId: ReadonlyMap<string, { x: number; y: number }>;
  activeCardIds: readonly string[];
  heightByCardId?: ReadonlyMap<string, number>;
  now?: number;
}): {
  nextZones: CanvasZone[];
  positionOverrides: Map<string, { x: number; y: number }>;
  movedZoneIds: Set<string>;
} {
  const {
    allZones,
    fixedZoneIds,
    zoneToCardIds,
    positionByCardId,
    activeCardIds,
    heightByCardId,
    now = Date.now(),
  } = params;

  const activeIndices: number[] = [];
  const working: CanvasRect[] = allZones.map((z, idx) => {
    if (z.deletedAt === null) activeIndices.push(idx);
    return { x: z.x, y: z.y, width: z.width, height: z.height };
  });

  // Track push hierarchy so anchored zones push neighbors outward without ping-pong oscillation
  const pushWave = new Map<string, number>();
  for (const id of fixedZoneIds) {
    pushWave.set(id, 0);
  }
  const shiftByZoneId = new Map<string, { dx: number; dy: number }>();

  const MAX_PASSES = 24;
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    let anyMoved = false;
    for (let ai = 0; ai < activeIndices.length; ai += 1) {
      const idxA = activeIndices[ai];
      const zoneA = allZones[idxA];
      for (let bi = ai + 1; bi < activeIndices.length; bi += 1) {
        const idxB = activeIndices[bi];
        const zoneB = allZones[idxB];

        const rectA = working[idxA];
        const rectB = working[idxB];
        const overlapX =
          Math.min(rectA.x + rectA.width, rectB.x + rectB.width) -
          Math.max(rectA.x, rectB.x) +
          ZONE_COLLISION_GAP;
        const overlapY =
          Math.min(rectA.y + rectA.height, rectB.y + rectB.height) -
          Math.max(rectA.y, rectB.y) +
          ZONE_COLLISION_GAP;

        if (overlapX <= 0 || overlapY <= 0) continue;

        const waveA = pushWave.get(zoneA.id) ?? Number.POSITIVE_INFINITY;
        const waveB = pushWave.get(zoneB.id) ?? Number.POSITIVE_INFINITY;

        // Higher wave moves away from lower wave (anchors stay put)
        const moveB = waveA <= waveB;
        const pusherIdx = moveB ? idxA : idxB;
        const moverIdx = moveB ? idxB : idxA;
        const pusher = working[pusherIdx];
        const mover = working[moverIdx];
        const moverZone = allZones[moverIdx];
        const pusherWave = Math.min(waveA, waveB);

        const pusherCx = pusher.x + pusher.width / 2;
        const pusherCy = pusher.y + pusher.height / 2;
        const moverCx = mover.x + mover.width / 2;
        const moverCy = mover.y + mover.height / 2;

        let shiftX = 0;
        let shiftY = 0;
        if (overlapX <= overlapY) {
          const sign = moverCx >= pusherCx ? 1 : -1;
          const dist = Math.ceil(overlapX / CANVAS_GRID_STEP) * CANVAS_GRID_STEP;
          shiftX = sign * dist;
        } else {
          const sign = moverCy >= pusherCy ? 1 : -1;
          const dist = Math.ceil(overlapY / CANVAS_GRID_STEP) * CANVAS_GRID_STEP;
          shiftY = sign * dist;
        }

        mover.x += shiftX;
        mover.y += shiftY;

        const prevShift = shiftByZoneId.get(moverZone.id) ?? { dx: 0, dy: 0 };
        shiftByZoneId.set(moverZone.id, {
          dx: prevShift.dx + shiftX,
          dy: prevShift.dy + shiftY,
        });

        const nextWave = Number.isFinite(pusherWave) ? pusherWave + 1 : 1;
        if ((pushWave.get(moverZone.id) ?? Number.POSITIVE_INFINITY) > nextWave) {
          pushWave.set(moverZone.id, nextWave);
        }
        anyMoved = true;
      }
    }
    if (!anyMoved) break;
  }

  const positionOverrides = new Map<string, { x: number; y: number }>();
  const movedZoneIds = new Set<string>();
  const zonedCardIds = new Set<string>();

  for (const [zoneId, memberIds] of zoneToCardIds.entries()) {
    for (let i = 0; i < memberIds.length; i += 1) {
      zonedCardIds.add(memberIds[i]);
    }
    const shift = shiftByZoneId.get(zoneId);
    if (!shift || (shift.dx === 0 && shift.dy === 0)) continue;
    movedZoneIds.add(zoneId);
    for (let i = 0; i < memberIds.length; i += 1) {
      const cid = memberIds[i];
      const pos = positionByCardId.get(cid);
      if (!pos) continue;
      positionOverrides.set(cid, { x: pos.x + shift.dx, y: pos.y + shift.dy });
    }
  }

  const finalActiveRects: CanvasRect[] = activeIndices.map((idx) => working[idx]);

  // Protect unzoned cards so an expanding/pushed zone never accidentally absorbs them
  const existingCardRects: CanvasRect[] = [];
  for (let i = 0; i < activeCardIds.length; i += 1) {
    const cid = activeCardIds[i];
    const pos = positionOverrides.get(cid) ?? positionByCardId.get(cid);
    if (!pos) continue;
    existingCardRects.push({
      x: pos.x,
      y: pos.y,
      width: CANVAS_CARD_WIDTH,
      height: getCardHeight(cid, heightByCardId),
    });
  }

  for (let i = 0; i < activeCardIds.length; i += 1) {
    const cid = activeCardIds[i];
    if (zonedCardIds.has(cid)) continue;
    const pos = positionByCardId.get(cid);
    if (!pos) continue;
    const h = getCardHeight(cid, heightByCardId);
    const collidingZone = finalActiveRects.find((z) =>
      isCardInsideZone(pos, z, CANVAS_CARD_WIDTH, h)
    );
    if (!collidingZone) continue;

    const otherCards = existingCardRects.filter(
      (r) => !(r.x === pos.x && r.y === pos.y && r.height === h)
    );
    const [safeSpot] = findOpenSlotsOutsideZone(collidingZone, [h], otherCards, finalActiveRects);
    if (safeSpot) {
      positionOverrides.set(cid, safeSpot);
      existingCardRects.push({ x: safeSpot.x, y: safeSpot.y, width: CANVAS_CARD_WIDTH, height: h });
    }
  }

  const nextZones = allZones.map((z, idx) => {
    if (z.deletedAt !== null) return z;
    const w = working[idx];
    if (w.x === z.x && w.y === z.y && w.width === z.width && w.height === z.height) {
      return z;
    }
    return {
      ...z,
      x: w.x,
      y: w.y,
      width: w.width,
      height: w.height,
      updatedAt: now,
    };
  });

  return { nextZones, positionOverrides, movedZoneIds };
}

/**
 * Orchestrates dragging one or more cards on the canvas with gradual edge-intent detection,
 * automatic zone expansion/contraction, and sibling zone collision push-aside.
 */
export function planCanvasCardMoveWithAutoFit(params: {
  activeCards: readonly Card[];
  canvasPositions: readonly CanvasNodePosition[];
  canvasZones: readonly CanvasZone[];
  movedCards: readonly { cardId: string; x: number; y: number }[];
  initialZoneIdByCardId?: ReadonlyMap<string, string | null>;
  heightByCardId?: ReadonlyMap<string, number>;
  now?: number;
}): {
  nextPositions: CanvasNodePosition[];
  nextZones: CanvasZone[];
  changedZoneIds: string[];
} {
  const {
    activeCards,
    canvasPositions,
    canvasZones,
    movedCards,
    initialZoneIdByCardId,
    heightByCardId,
    now = Date.now(),
  } = params;

  const activeCardIds = activeCards.map((c) => c.id);
  const activeZones = canvasZones.filter((z) => z.deletedAt === null);

  const prevPosMap = new Map<string, { x: number; y: number }>();
  for (let i = 0; i < canvasPositions.length; i += 1) {
    prevPosMap.set(canvasPositions[i].cardId, {
      x: canvasPositions[i].x,
      y: canvasPositions[i].y,
    });
  }

  const { cardToZoneId: prevCardToZone, zoneToCardIds } = resolveZoneMembership(
    activeCardIds,
    prevPosMap,
    activeZones,
    heightByCardId
  );

  // Start with updated coordinates for moved cards
  const nextPosMap = new Map<string, { x: number; y: number }>(prevPosMap);
  const movedSet = new Set<string>();
  for (let i = 0; i < movedCards.length; i += 1) {
    const m = movedCards[i];
    nextPosMap.set(m.cardId, { x: Math.round(m.x), y: Math.round(m.y) });
    movedSet.add(m.cardId);
  }

  const affectedZoneIds = new Set<string>();
  const expandingZoneIds = new Set<string>();

  for (let i = 0; i < movedCards.length; i += 1) {
    const m = movedCards[i];
    const origZoneId =
      initialZoneIdByCardId !== undefined
        ? (initialZoneIdByCardId.get(m.cardId) ?? null)
        : (prevCardToZone.get(m.cardId) ?? null);
    const h = getCardHeight(m.cardId, heightByCardId);
    const cardRect: CanvasRect = {
      x: Math.round(m.x),
      y: Math.round(m.y),
      width: CANVAS_CARD_WIDTH,
      height: h,
    };

    const targetZone = resolveDraggedCardTargetZone(cardRect, origZoneId, activeZones);
    const targetZoneId = targetZone?.id ?? null;

    if (origZoneId && origZoneId !== targetZoneId) {
      const list = zoneToCardIds.get(origZoneId);
      if (list) {
        const idx = list.indexOf(m.cardId);
        if (idx >= 0) list.splice(idx, 1);
      }
      affectedZoneIds.add(origZoneId);
    }
    if (targetZoneId) {
      const list = zoneToCardIds.get(targetZoneId) ?? [];
      if (!list.includes(m.cardId)) list.push(m.cardId);
      zoneToCardIds.set(targetZoneId, list);
      affectedZoneIds.add(targetZoneId);
      expandingZoneIds.add(targetZoneId);
    }
  }

  if (affectedZoneIds.size === 0) {
    const posMap = new Map(canvasPositions.map((p) => [p.cardId, p]));
    for (const m of movedCards) {
      posMap.set(m.cardId, { cardId: m.cardId, x: Math.round(m.x), y: Math.round(m.y), updatedAt: now });
    }
    return {
      nextPositions: Array.from(posMap.values()),
      nextZones: canvasZones as CanvasZone[],
      changedZoneIds: [],
    };
  }

  // Auto-fit every affected zone around its updated member cards; auto-remove any zone that became empty
  const fittedZones = canvasZones.map((z) => {
    if (z.deletedAt !== null || !affectedZoneIds.has(z.id)) return z;
    const memberIds = zoneToCardIds.get(z.id) ?? [];
    if (memberIds.length === 0) {
      return { ...z, deletedAt: now, updatedAt: now };
    }
    const rects: CanvasRect[] = [];
    for (let i = 0; i < memberIds.length; i += 1) {
      const cid = memberIds[i];
      const pos = nextPosMap.get(cid);
      if (!pos) continue;
      rects.push({
        x: pos.x,
        y: pos.y,
        width: CANVAS_CARD_WIDTH,
        height: getCardHeight(cid, heightByCardId),
      });
    }
    const fitted = computeAutoFitZoneBounds(z, rects);
    if (
      fitted.x === z.x &&
      fitted.y === z.y &&
      fitted.width === z.width &&
      fitted.height === z.height
    ) {
      return z;
    }
    return { ...z, ...fitted, updatedAt: now };
  });

  const { nextZones, positionOverrides, movedZoneIds } = resolveZoneCollisionsAndProtectUnzoned({
    allZones: fittedZones,
    fixedZoneIds: expandingZoneIds.size > 0 ? expandingZoneIds : affectedZoneIds,
    zoneToCardIds,
    positionByCardId: nextPosMap,
    activeCardIds,
    heightByCardId,
    now,
  });

  const posMap = new Map(canvasPositions.map((p) => [p.cardId, p]));
  for (const m of movedCards) {
    const finalPt = positionOverrides.get(m.cardId) ?? { x: Math.round(m.x), y: Math.round(m.y) };
    posMap.set(m.cardId, { cardId: m.cardId, x: finalPt.x, y: finalPt.y, updatedAt: now });
  }
  for (const [cid, pt] of positionOverrides.entries()) {
    if (movedSet.has(cid)) continue;
    posMap.set(cid, { cardId: cid, x: pt.x, y: pt.y, updatedAt: now });
  }

  const changedZoneIds = Array.from(new Set([...affectedZoneIds, ...movedZoneIds]));
  return {
    nextPositions: Array.from(posMap.values()),
    nextZones,
    changedZoneIds,
  };
}

/**
 * Orchestrates assigning 1 or N cards directly from the card color picker to:
 * - An existing zone (`targetZoneId`), OR
 * - A brand-new zone (`createZoneSpec`), OR
 * - Unzoned / detached (`targetZoneId === null && !createZoneSpec`).
 *
 * Moves cards into tidy slots, auto-fits all affected zones, and pushes colliding zones aside.
 */
export function planAssignCardsToZone(params: {
  activeCards: readonly Card[];
  canvasPositions: readonly CanvasNodePosition[];
  canvasZones: readonly CanvasZone[];
  cardIds: readonly string[];
  targetZoneId: string | null;
  createZoneSpec?: { id: string; title: string; tone: CanvasZone['tone'] } | null;
  heightByCardId?: ReadonlyMap<string, number>;
  now?: number;
}): {
  nextPositions: CanvasNodePosition[];
  nextZones: CanvasZone[];
  targetZone: CanvasZone | null;
  changed: boolean;
} {
  const {
    activeCards,
    canvasPositions,
    canvasZones,
    cardIds,
    targetZoneId,
    createZoneSpec = null,
    heightByCardId,
    now = Date.now(),
  } = params;

  const activeCardIdSet = new Set(activeCards.map((c) => c.id));
  const uniqueCardIds = Array.from(new Set(cardIds.filter((id) => activeCardIdSet.has(id))));
  if (uniqueCardIds.length === 0) {
    return {
      nextPositions: canvasPositions as CanvasNodePosition[],
      nextZones: canvasZones as CanvasZone[],
      targetZone: null,
      changed: false,
    };
  }

  const activeCardIds = activeCards.map((c) => c.id);
  const activeZones = canvasZones.filter((z) => z.deletedAt === null);

  const posMap = new Map<string, { x: number; y: number }>();
  for (let i = 0; i < canvasPositions.length; i += 1) {
    posMap.set(canvasPositions[i].cardId, {
      x: canvasPositions[i].x,
      y: canvasPositions[i].y,
    });
  }

  const { cardToZoneId, zoneToCardIds } = resolveZoneMembership(
    activeCardIds,
    posMap,
    activeZones,
    heightByCardId
  );

  // Case A: Detach cards from their current zone(s)
  if (!targetZoneId && !createZoneSpec) {
    const cardsLeaving = uniqueCardIds.filter((id) => cardToZoneId.has(id));
    if (cardsLeaving.length === 0) {
      return {
        nextPositions: canvasPositions as CanvasNodePosition[],
        nextZones: canvasZones as CanvasZone[],
        targetZone: null,
        changed: false,
      };
    }

    const leavingSet = new Set(cardsLeaving);
    const affectedOldZones = new Set<string>();
    const byOldZone = new Map<string, string[]>();
    for (const cid of cardsLeaving) {
      const oldZid = cardToZoneId.get(cid)!;
      affectedOldZones.add(oldZid);
      const group = byOldZone.get(oldZid) ?? [];
      group.push(cid);
      byOldZone.set(oldZid, group);
      const members = zoneToCardIds.get(oldZid);
      if (members) {
        const idx = members.indexOf(cid);
        if (idx >= 0) members.splice(idx, 1);
      }
    }

    const nonLeavingRects: CanvasRect[] = [];
    for (const cid of activeCardIds) {
      if (leavingSet.has(cid)) continue;
      const p = posMap.get(cid);
      if (!p) continue;
      nonLeavingRects.push({
        x: p.x,
        y: p.y,
        width: CANVAS_CARD_WIDTH,
        height: getCardHeight(cid, heightByCardId),
      });
    }

    const activeZoneRects: CanvasRect[] = activeZones
      .filter((z) => !affectedOldZones.has(z.id) || (zoneToCardIds.get(z.id)?.length ?? 0) > 0)
      .map((z) => ({
        x: z.x,
        y: z.y,
        width: z.width,
        height: z.height,
      }));

    const movedPosMap = new Map<string, { x: number; y: number }>();
    for (const [oldZid, groupCardIds] of byOldZone.entries()) {
      const oldZone = activeZones.find((z) => z.id === oldZid);
      if (!oldZone) continue;
      // If the old zone has 0 remaining cards, it will be auto-removed right underneath — keep card(s) calmly in place!
      if ((zoneToCardIds.get(oldZid)?.length ?? 0) === 0) continue;
      const heights = groupCardIds.map((cid) => getCardHeight(cid, heightByCardId));
      const spots = findOpenSlotsOutsideZone(oldZone, heights, nonLeavingRects, activeZoneRects);
      for (let i = 0; i < groupCardIds.length; i += 1) {
        const cid = groupCardIds[i];
        const spot = spots[i];
        posMap.set(cid, spot);
        movedPosMap.set(cid, spot);
        nonLeavingRects.push({
          x: spot.x,
          y: spot.y,
          width: CANVAS_CARD_WIDTH,
          height: heights[i],
        });
      }
    }

    // Auto-shrink vacated old zone(s), or auto-remove any zone that became empty
    const nextZones = canvasZones.map((z) => {
      if (z.deletedAt !== null || !affectedOldZones.has(z.id)) return z;
      const memberIds = zoneToCardIds.get(z.id) ?? [];
      if (memberIds.length === 0) {
        return { ...z, deletedAt: now, updatedAt: now };
      }
      const rects: CanvasRect[] = [];
      for (const cid of memberIds) {
        const p = posMap.get(cid);
        if (!p) continue;
        rects.push({
          x: p.x,
          y: p.y,
          width: CANVAS_CARD_WIDTH,
          height: getCardHeight(cid, heightByCardId),
        });
      }
      const fitted = computeAutoFitZoneBounds(z, rects);
      if (
        fitted.x === z.x &&
        fitted.y === z.y &&
        fitted.width === z.width &&
        fitted.height === z.height
      ) {
        return z;
      }
      return { ...z, ...fitted, updatedAt: now };
    });

    const mergedPositions = new Map(canvasPositions.map((p) => [p.cardId, p]));
    for (const [cid, pt] of movedPosMap.entries()) {
      mergedPositions.set(cid, { cardId: cid, x: pt.x, y: pt.y, updatedAt: now });
    }

    return {
      nextPositions: Array.from(mergedPositions.values()),
      nextZones,
      targetZone: null,
      changed: true,
    };
  }

  // Case B: Create a brand-new zone of an unoccupied color and place card(s) into it
  if (createZoneSpec) {
    const affectedZones = new Set<string>([createZoneSpec.id]);
    const anyWasInOldZone = uniqueCardIds.some((id) => cardToZoneId.has(id));

    for (const cid of uniqueCardIds) {
      const oldZid = cardToZoneId.get(cid);
      if (oldZid) {
        affectedZones.add(oldZid);
        const members = zoneToCardIds.get(oldZid);
        if (members) {
          const idx = members.indexOf(cid);
          if (idx >= 0) members.splice(idx, 1);
        }
      }
    }

    const incomingHeights = uniqueCardIds.map((cid) => getCardHeight(cid, heightByCardId));
    const maxIncomingH = Math.max(CANVAS_CARD_ESTIMATED_HEIGHT, ...incomingHeights);
    const cols = Math.min(3, uniqueCardIds.length);
    const rows = Math.ceil(uniqueCardIds.length / cols);
    const stepY = snapToGrid(Math.min(300, maxIncomingH) + ZONE_CARD_GAP_Y);
    const estContentW = cols * ZONE_CARD_STEP_X - (ZONE_CARD_STEP_X - CANVAS_CARD_WIDTH);
    const estContentH = rows * stepY - (stepY - maxIncomingH);
    const estZoneW = Math.max(ZONE_MIN_WIDTH, snapToGrid(estContentW + ZONE_PAD_X * 2));
    const estZoneH = Math.max(ZONE_MIN_HEIGHT, snapToGrid(estContentH + ZONE_PAD_TOP + ZONE_PAD_BOTTOM));

    const hasExistingFirstPos = posMap.has(uniqueCardIds[0]);
    const firstPos = posMap.get(uniqueCardIds[0]) ?? { x: 84, y: 120 };
    const existingZoneRects: CanvasRect[] = activeZones.map((z) => ({
      x: z.x,
      y: z.y,
      width: z.width,
      height: z.height,
    }));

    const movedPosMap = new Map<string, { x: number; y: number }>();

    // Single unzoned card in open space -> wrap right around it in place!
    // (For brand-new cards without prior canvas coords, e.g. Quick Capture into Unsorted, always place in clean open spot)
    let newZoneBounds: CanvasRect;
    if (
      uniqueCardIds.length === 1 &&
      hasExistingFirstPos &&
      !anyWasInOldZone &&
      createZoneSpec.tone !== 'unsorted' &&
      !existingZoneRects.some((z) =>
        rectsIntersect(
          {
            x: snapToGrid(firstPos.x - ZONE_PAD_X),
            y: snapToGrid(firstPos.y - ZONE_PAD_TOP),
            width: estZoneW,
            height: estZoneH,
          },
          z,
          ZONE_COLLISION_GAP
        )
      )
    ) {
      newZoneBounds = computeAutoFitZoneBounds(
        { x: firstPos.x - ZONE_PAD_X, y: firstPos.y - ZONE_PAD_TOP, width: estZoneW, height: estZoneH },
        [{ x: firstPos.x, y: firstPos.y, width: CANVAS_CARD_WIDTH, height: incomingHeights[0] }]
      );
    } else {
      const preferredOriginX = hasExistingFirstPos
        ? firstPos.x - ZONE_PAD_X
        : existingZoneRects.length > 0
          ? Math.min(...existingZoneRects.map((z) => z.x))
          : 60;
      const preferredOriginY = hasExistingFirstPos
        ? firstPos.y - ZONE_PAD_TOP
        : existingZoneRects.length > 0
          ? Math.max(...existingZoneRects.map((z) => z.y + z.height)) + ZONE_COLLISION_GAP + 12
          : 60;
      const origin = findOpenOriginForNewZone(
        preferredOriginX,
        preferredOriginY,
        estZoneW,
        estZoneH,
        existingZoneRects
      );
      const draftZone: CanvasRect = {
        x: origin.x,
        y: origin.y,
        width: estZoneW,
        height: estZoneH,
      };
      const slots = findOpenSlotsInZone(draftZone, [], incomingHeights);
      const memberRects: CanvasRect[] = [];
      for (let i = 0; i < uniqueCardIds.length; i += 1) {
        const cid = uniqueCardIds[i];
        const pt = slots[i];
        posMap.set(cid, pt);
        movedPosMap.set(cid, pt);
        memberRects.push({
          x: pt.x,
          y: pt.y,
          width: CANVAS_CARD_WIDTH,
          height: incomingHeights[i],
        });
      }
      newZoneBounds = computeAutoFitZoneBounds(draftZone, memberRects);
    }

    const newZone: CanvasZone = {
      id: createZoneSpec.id,
      title: createZoneSpec.title,
      x: newZoneBounds.x,
      y: newZoneBounds.y,
      width: newZoneBounds.width,
      height: newZoneBounds.height,
      tone: createZoneSpec.tone,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    zoneToCardIds.set(newZone.id, [...uniqueCardIds]);

    // Auto-shrink any old zones that lost cards; auto-remove any zone that became empty
    const combinedZones = [
      ...canvasZones.map((z) => {
        if (z.deletedAt !== null || !affectedZones.has(z.id)) return z;
        const memberIds = zoneToCardIds.get(z.id) ?? [];
        if (memberIds.length === 0) {
          return { ...z, deletedAt: now, updatedAt: now };
        }
        const rects: CanvasRect[] = [];
        for (const cid of memberIds) {
          const p = posMap.get(cid);
          if (!p) continue;
          rects.push({
            x: p.x,
            y: p.y,
            width: CANVAS_CARD_WIDTH,
            height: getCardHeight(cid, heightByCardId),
          });
        }
        const fitted = computeAutoFitZoneBounds(z, rects);
        return { ...z, ...fitted, updatedAt: now };
      }),
      newZone,
    ];

    const { nextZones, positionOverrides } = resolveZoneCollisionsAndProtectUnzoned({
      allZones: combinedZones,
      fixedZoneIds: new Set([newZone.id]),
      zoneToCardIds,
      positionByCardId: posMap,
      activeCardIds,
      heightByCardId,
      now,
    });

    const mergedPositions = new Map(canvasPositions.map((p) => [p.cardId, p]));
    for (const [cid, pt] of movedPosMap.entries()) {
      const finalPt = positionOverrides.get(cid) ?? pt;
      mergedPositions.set(cid, { cardId: cid, x: finalPt.x, y: finalPt.y, updatedAt: now });
    }
    for (const [cid, pt] of positionOverrides.entries()) {
      mergedPositions.set(cid, { cardId: cid, x: pt.x, y: pt.y, updatedAt: now });
    }

    const finalTargetZone = nextZones.find((z) => z.id === newZone.id) ?? newZone;
    return {
      nextPositions: Array.from(mergedPositions.values()),
      nextZones,
      targetZone: finalTargetZone,
      changed: true,
    };
  }

  // Case C: Assign card(s) to an existing zone
  const targetZone = activeZones.find((z) => z.id === targetZoneId);
  if (!targetZone) {
    return {
      nextPositions: canvasPositions as CanvasNodePosition[],
      nextZones: canvasZones as CanvasZone[],
      targetZone: null,
      changed: false,
    };
  }

  const incomingCardIds = uniqueCardIds.filter((cid) => cardToZoneId.get(cid) !== targetZone.id);
  if (incomingCardIds.length === 0) {
    return {
      nextPositions: canvasPositions as CanvasNodePosition[],
      nextZones: canvasZones as CanvasZone[],
      targetZone,
      changed: false,
    };
  }

  const affectedZones = new Set<string>([targetZone.id]);
  for (const cid of incomingCardIds) {
    const oldZid = cardToZoneId.get(cid);
    if (oldZid && oldZid !== targetZone.id) {
      affectedZones.add(oldZid);
      const oldMembers = zoneToCardIds.get(oldZid);
      if (oldMembers) {
        const idx = oldMembers.indexOf(cid);
        if (idx >= 0) oldMembers.splice(idx, 1);
      }
    }
  }

  const targetMembers = zoneToCardIds.get(targetZone.id) ?? [];
  const existingTargetRects: CanvasRect[] = [];
  for (const cid of targetMembers) {
    const p = posMap.get(cid);
    if (!p) continue;
    existingTargetRects.push({
      x: p.x,
      y: p.y,
      width: CANVAS_CARD_WIDTH,
      height: getCardHeight(cid, heightByCardId),
    });
  }

  const incomingHeights = incomingCardIds.map((cid) => getCardHeight(cid, heightByCardId));
  const openSlots = findOpenSlotsInZone(targetZone, existingTargetRects, incomingHeights);

  const movedPosMap = new Map<string, { x: number; y: number }>();
  for (let i = 0; i < incomingCardIds.length; i += 1) {
    const cid = incomingCardIds[i];
    const slot = openSlots[i];
    posMap.set(cid, slot);
    movedPosMap.set(cid, slot);
    if (!targetMembers.includes(cid)) targetMembers.push(cid);
  }
  zoneToCardIds.set(targetZone.id, targetMembers);

  // Auto-fit target zone (expands) AND any vacated old zones (shrink or auto-remove if empty)
  const fittedZones = canvasZones.map((z) => {
    if (z.deletedAt !== null || !affectedZones.has(z.id)) return z;
    const memberIds = zoneToCardIds.get(z.id) ?? [];
    if (memberIds.length === 0) {
      return { ...z, deletedAt: now, updatedAt: now };
    }
    const rects: CanvasRect[] = [];
    for (const cid of memberIds) {
      const p = posMap.get(cid);
      if (!p) continue;
      rects.push({
        x: p.x,
        y: p.y,
        width: CANVAS_CARD_WIDTH,
        height: getCardHeight(cid, heightByCardId),
      });
    }
    const fitted = computeAutoFitZoneBounds(z, rects);
    if (
      fitted.x === z.x &&
      fitted.y === z.y &&
      fitted.width === z.width &&
      fitted.height === z.height
    ) {
      return z;
    }
    return { ...z, ...fitted, updatedAt: now };
  });

  const { nextZones, positionOverrides } = resolveZoneCollisionsAndProtectUnzoned({
    allZones: fittedZones,
    fixedZoneIds: new Set([targetZone.id]),
    zoneToCardIds,
    positionByCardId: posMap,
    activeCardIds,
    heightByCardId,
    now,
  });

  const mergedPositions = new Map(canvasPositions.map((p) => [p.cardId, p]));
  for (const [cid, pt] of movedPosMap.entries()) {
    const finalPt = positionOverrides.get(cid) ?? pt;
    mergedPositions.set(cid, { cardId: cid, x: finalPt.x, y: finalPt.y, updatedAt: now });
  }
  for (const [cid, pt] of positionOverrides.entries()) {
    mergedPositions.set(cid, { cardId: cid, x: pt.x, y: pt.y, updatedAt: now });
  }

  const finalTargetZone = nextZones.find((z) => z.id === targetZone.id) ?? targetZone;
  return {
    nextPositions: Array.from(mergedPositions.values()),
    nextZones,
    targetZone: finalTargetZone,
    changed: true,
  };
}

/**
 * Re-fits any active zone that previously contained one or more removed/deleted cards.
 */
export function planAutoFitZonesAfterCardRemoval(params: {
  remainingActiveCards: readonly Card[];
  canvasPositions: readonly CanvasNodePosition[];
  canvasZones: readonly CanvasZone[];
  removedCardIds: readonly string[];
  heightByCardId?: ReadonlyMap<string, number>;
  now?: number;
}): {
  nextZones: CanvasZone[];
  changed: boolean;
} {
  const {
    remainingActiveCards,
    canvasPositions,
    canvasZones,
    removedCardIds,
    heightByCardId,
    now = Date.now(),
  } = params;

  const activeZones = canvasZones.filter((z) => z.deletedAt === null);
  if (activeZones.length === 0 || removedCardIds.length === 0) {
    return { nextZones: canvasZones as CanvasZone[], changed: false };
  }

  const posMap = new Map<string, { x: number; y: number }>();
  for (let i = 0; i < canvasPositions.length; i += 1) {
    posMap.set(canvasPositions[i].cardId, {
      x: canvasPositions[i].x,
      y: canvasPositions[i].y,
    });
  }

  // Find which zones contained any of the removed cards
  const affectedZoneIds = new Set<string>();
  for (const cid of removedCardIds) {
    const pos = posMap.get(cid);
    if (!pos) continue;
    const h = getCardHeight(cid, heightByCardId);
    for (let zIdx = activeZones.length - 1; zIdx >= 0; zIdx -= 1) {
      const zone = activeZones[zIdx];
      if (isCardInsideZone(pos, zone, CANVAS_CARD_WIDTH, h)) {
        affectedZoneIds.add(zone.id);
        break;
      }
    }
  }

  if (affectedZoneIds.size === 0) {
    return { nextZones: canvasZones as CanvasZone[], changed: false };
  }

  const remainingIds = remainingActiveCards.map((c) => c.id);
  const { zoneToCardIds } = resolveZoneMembership(
    remainingIds,
    posMap,
    activeZones,
    heightByCardId
  );

  let changed = false;
  const nextZones = canvasZones.map((z) => {
    if (z.deletedAt !== null || !affectedZoneIds.has(z.id)) return z;
    const memberIds = zoneToCardIds.get(z.id) ?? [];
    if (memberIds.length === 0) {
      changed = true;
      return { ...z, deletedAt: now, updatedAt: now };
    }
    const rects: CanvasRect[] = [];
    for (const cid of memberIds) {
      const p = posMap.get(cid);
      if (!p) continue;
      rects.push({
        x: p.x,
        y: p.y,
        width: CANVAS_CARD_WIDTH,
        height: getCardHeight(cid, heightByCardId),
      });
    }
    const fitted = computeAutoFitZoneBounds(z, rects);
    if (
      fitted.x === z.x &&
      fitted.y === z.y &&
      fitted.width === z.width &&
      fitted.height === z.height
    ) {
      return z;
    }
    changed = true;
    return { ...z, ...fitted, updatedAt: now };
  });

  return { nextZones: changed ? nextZones : (canvasZones as CanvasZone[]), changed };
}
