import type { GraphIndex } from './treeRules';
import { CANVAS_CARD_ESTIMATED_HEIGHT, CANVAS_CARD_WIDTH } from './canvasLayout';

export type CanvasTourMode = 'cluster' | 'random';

export interface TourCamera {
  x: number;
  y: number;
  zoom: number;
}

export const TOUR_SHORT_HOP_WORLD_PX = 580;

function shuffleCopy<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Builds a cyclic tour queue of card IDs for the Thinking Canvas:
 * - `'cluster'` (部分有序 · 脉络漫游): shuffles connected link clusters randomly, enters each cluster
 *   at a random card (or `startCardId`), walks continuously along bidirectional links (DFS chain),
 *   then hops randomly to the next unvisited cluster.
 * - `'random'` (全图随机): pure Fisher-Yates shuffle across all cards in the current scope.
 */
export function buildCanvasTourQueue(
  cardIds: readonly string[],
  graphIndex: Pick<GraphIndex, 'neighborsByCardId'>,
  mode: CanvasTourMode,
  opts?: {
    startCardId?: string | null;
    avoidFirstId?: string | null;
    rng?: () => number;
  }
): string[] {
  if (cardIds.length <= 1) return [...cardIds];

  const rng = opts?.rng ?? Math.random;
  const scopeSet = new Set(cardIds);
  const startCardId =
    opts?.startCardId && scopeSet.has(opts.startCardId) ? opts.startCardId : null;
  const avoidFirstId = opts?.avoidFirstId ?? null;

  if (mode === 'random') {
    if (startCardId) {
      const rest = shuffleCopy(
        cardIds.filter((id) => id !== startCardId),
        rng
      );
      return [startCardId, ...rest];
    }
    const shuffled = shuffleCopy(cardIds, rng);
    if (avoidFirstId && shuffled[0] === avoidFirstId && shuffled.length > 1) {
      const swapIdx = 1 + Math.floor(rng() * (shuffled.length - 1));
      [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
    }
    return shuffled;
  }

  // Cluster mode (部分有序): discover connected components strictly inside `scopeSet`
  const visitedComp = new Set<string>();
  const components: string[][] = [];

  for (let i = 0; i < cardIds.length; i += 1) {
    const seed = cardIds[i];
    if (visitedComp.has(seed)) continue;
    const comp: string[] = [];
    const bfs: string[] = [seed];
    visitedComp.add(seed);
    while (bfs.length > 0) {
      const cur = bfs.shift()!;
      comp.push(cur);
      const neighbors = graphIndex.neighborsByCardId.get(cur) ?? [];
      for (let nIdx = 0; nIdx < neighbors.length; nIdx += 1) {
        const nbId = neighbors[nIdx].card.id;
        if (scopeSet.has(nbId) && !visitedComp.has(nbId)) {
          visitedComp.add(nbId);
          bfs.push(nbId);
        }
      }
    }
    components.push(comp);
  }

  // Shuffle component order so cross-cluster hops feel fresh every round
  const orderedComponents = shuffleCopy(components, rng);

  // If caller explicitly selected a start card, move its cluster to front
  if (startCardId) {
    const idx = orderedComponents.findIndex((c) => c.includes(startCardId));
    if (idx > 0) {
      const [chosen] = orderedComponents.splice(idx, 1);
      orderedComponents.unshift(chosen);
    }
  } else if (avoidFirstId && orderedComponents.length > 1) {
    // Prefer starting the next round in a different cluster than the card we just finished
    const firstHasAvoid = orderedComponents[0].includes(avoidFirstId);
    if (firstHasAvoid) {
      const altIdx = orderedComponents.findIndex((c) => !c.includes(avoidFirstId));
      if (altIdx > 0) {
        [orderedComponents[0], orderedComponents[altIdx]] = [
          orderedComponents[altIdx],
          orderedComponents[0],
        ];
      }
    }
  }

  // Within each component, do a randomized link-following DFS chain walk
  const result: string[] = [];
  for (let cIdx = 0; cIdx < orderedComponents.length; cIdx += 1) {
    const comp = orderedComponents[cIdx];
    if (comp.length === 1) {
      result.push(comp[0]);
      continue;
    }

    let entry: string;
    if (cIdx === 0 && startCardId && comp.includes(startCardId)) {
      entry = startCardId;
    } else if (cIdx === 0 && avoidFirstId && comp.length > 1) {
      const candidates = comp.filter((id) => id !== avoidFirstId);
      entry = candidates[Math.floor(rng() * candidates.length)];
    } else {
      entry = comp[Math.floor(rng() * comp.length)];
    }

    const walked = new Set<string>();
    const dfs = (id: string) => {
      walked.add(id);
      result.push(id);
      const rawNeighbors = graphIndex.neighborsByCardId.get(id) ?? [];
      const scopedNeighborIds: string[] = [];
      for (let i = 0; i < rawNeighbors.length; i += 1) {
        const nbId = rawNeighbors[i].card.id;
        if (scopeSet.has(nbId) && !walked.has(nbId)) {
          scopedNeighborIds.push(nbId);
        }
      }
      const nextOrder = shuffleCopy(scopedNeighborIds, rng);
      for (let i = 0; i < nextOrder.length; i += 1) {
        if (!walked.has(nextOrder[i])) {
          dfs(nextOrder[i]);
        }
      }
    };

    dfs(entry);
  }

  if (!startCardId && avoidFirstId && result[0] === avoidFirstId && result.length > 1) {
    const first = result.shift()!;
    result.push(first);
  }

  return result;
}

/**
 * Computes the ideal camera position & zoom to spotlight a single card clearly inside
 * the viewport safe area (respecting top bar & bottom playback bar on desktop & mobile).
 */
export function computeCardFocusCamera(
  pos: { x: number; y: number },
  cardHeight: number,
  viewportW: number,
  viewportH: number
): TourCamera {
  const h = Math.max(80, cardHeight || CANVAS_CARD_ESTIMATED_HEIGHT);
  const isCompact = viewportW < 640;
  const padX = isCompact ? 34 : 88;
  const padTop = isCompact ? 72 : 84;
  const padBottom = isCompact ? 104 : 112;

  const availW = Math.max(180, viewportW - padX * 2);
  const availH = Math.max(160, viewportH - padTop - padBottom);

  const preferredZoom = isCompact ? 1.18 : 1.48;
  const fitW = (availW * (isCompact ? 0.88 : 0.62)) / CANVAS_CARD_WIDTH;
  const fitH = (availH * 0.68) / h;
  const zoom = Math.max(0.72, Math.min(preferredZoom, fitW, fitH));

  const cardCenterX = pos.x + CANVAS_CARD_WIDTH / 2;
  const cardCenterY = pos.y + h / 2;
  const targetScreenX = viewportW / 2;
  const targetScreenY = padTop + availH / 2;

  return {
    x: targetScreenX - cardCenterX * zoom,
    y: targetScreenY - cardCenterY * zoom,
    zoom,
  };
}

function getCameraWorldCenter(
  cam: TourCamera,
  viewportW: number,
  viewportH: number
): { cx: number; cy: number } {
  const safeZoom = Math.max(0.05, cam.zoom);
  return {
    cx: (viewportW / 2 - cam.x) / safeZoom,
    cy: (viewportH / 2 - cam.y) / safeZoom,
  };
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function computeTourFlightPlan(
  fromCam: TourCamera,
  toCam: TourCamera,
  viewportW: number,
  viewportH: number
): { durationMs: number; isLongJump: boolean; worldDistance: number } {
  const a = getCameraWorldCenter(fromCam, viewportW, viewportH);
  const b = getCameraWorldCenter(toCam, viewportW, viewportH);
  const worldDistance = Math.hypot(b.cx - a.cx, b.cy - a.cy);
  const isLongJump = worldDistance > TOUR_SHORT_HOP_WORLD_PX;

  if (!isLongJump) {
    const durationMs = Math.round(520 + (worldDistance / TOUR_SHORT_HOP_WORLD_PX) * 200);
    return { durationMs, isLongJump: false, worldDistance };
  }

  const extra = Math.min(340, ((worldDistance - TOUR_SHORT_HOP_WORLD_PX) / 1400) * 340);
  return {
    durationMs: Math.round(920 + extra),
    isLongJump: true,
    worldDistance,
  };
}

/**
 * Adaptive Prezi-style camera flight interpolation:
 * - Short hop (linked neighbor): direct smooth cubic glide at crisp focus zoom.
 * - Long cross-cluster jump: smooth parabolic bird's-eye zoom dip mid-flight so the user
 *   glimpses colored thinking zones & link topography before swooping in onto the next card.
 */
export function interpolateTourCamera(
  fromCam: TourCamera,
  toCam: TourCamera,
  rawProgress: number,
  viewportW: number,
  viewportH: number
): TourCamera {
  const t = Math.max(0, Math.min(1, rawProgress));
  if (t <= 0) return fromCam;
  if (t >= 1) return toCam;

  const eased = easeInOutCubic(t);
  const fromCenter = getCameraWorldCenter(fromCam, viewportW, viewportH);
  const toCenter = getCameraWorldCenter(toCam, viewportW, viewportH);
  const dist = Math.hypot(toCenter.cx - fromCenter.cx, toCenter.cy - fromCenter.cy);

  const cx = fromCenter.cx + (toCenter.cx - fromCenter.cx) * eased;
  const cy = fromCenter.cy + (toCenter.cy - fromCenter.cy) * eased;

  const baseZoom = fromCam.zoom + (toCam.zoom - fromCam.zoom) * eased;
  let zoom = baseZoom;

  if (dist > TOUR_SHORT_HOP_WORLD_PX) {
    // Distance-scaled bird's-eye zoom-out arch peaking cleanly at t = 0.5
    const minEndpointZoom = Math.min(fromCam.zoom, toCam.zoom);
    const desiredSpanZoom = Math.min(viewportW, viewportH) / (dist * 1.15);
    const dipTarget = Math.max(0.38, Math.min(minEndpointZoom * 0.72, Math.max(0.45, desiredSpanZoom)));
    const dipDepth = Math.max(0, baseZoom - dipTarget);
    const arch = Math.sin(Math.PI * t);
    zoom = baseZoom - dipDepth * arch;
  }

  return {
    x: viewportW / 2 - cx * zoom,
    y: viewportH / 2 - cy * zoom,
    zoom,
  };
}
