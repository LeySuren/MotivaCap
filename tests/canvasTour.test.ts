import { describe, expect, it } from 'vitest';
import type { Card, CardLink } from '@/types';
import { getGraphIndex, makeCanonicalLinkKey } from '@/core/treeRules';
import {
  buildCanvasTourQueue,
  computeCardFocusCamera,
  computeTourFlightPlan,
  interpolateTourCamera,
  TOUR_SHORT_HOP_WORLD_PX,
} from '@/core/canvasTour';
import { CANVAS_CARD_WIDTH } from '@/core/canvasLayout';

function makeCard(id: string, title: string): Card {
  return {
    id,
    parentId: null,
    title,
    contentMd: '',
    coverAssetId: null,
    tags: [],
    sortOrder: 0,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  };
}

function makeSeededRng(seed = 42): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('canvasTour (partially ordered cluster walk, random mode & adaptive Prezi camera)', () => {
  it('walks connected link clusters contiguously in cluster mode while randomizing cluster order', () => {
    const cards = [
      makeCard('a1', 'A1'),
      makeCard('a2', 'A2'),
      makeCard('a3', 'A3'),
      makeCard('b1', 'B1'),
      makeCard('b2', 'B2'),
      makeCard('solo', 'Solo'),
    ];
    const links: CardLink[] = [
      { ...makeCanonicalLinkKey('a1', 'a2'), createdAt: 1000, updatedAt: 1000, deletedAt: null },
      { ...makeCanonicalLinkKey('a2', 'a3'), createdAt: 1000, updatedAt: 1000, deletedAt: null },
      { ...makeCanonicalLinkKey('b1', 'b2'), createdAt: 1000, updatedAt: 1000, deletedAt: null },
    ];
    const graph = getGraphIndex(cards, links);
    const ids = cards.map((c) => c.id);

    const queue = buildCanvasTourQueue(ids, graph, 'cluster', {
      startCardId: 'a1',
      rng: makeSeededRng(7),
    });

    // Visits every card exactly once and starts with requested card
    expect(queue).toHaveLength(6);
    expect(new Set(queue).size).toBe(6);
    expect(queue[0]).toBe('a1');

    // Cluster A (a1-a2-a3) must be traversed consecutively along its chain before jumping
    expect(queue.slice(0, 3)).toEqual(['a1', 'a2', 'a3']);

    // Cluster B (b1, b2) must also stay adjacent wherever it lands
    const b1Idx = queue.indexOf('b1');
    const b2Idx = queue.indexOf('b2');
    expect(Math.abs(b1Idx - b2Idx)).toBe(1);
  });

  it('respects filtered scope subsets and avoids repeating the immediate last card on wraparound', () => {
    const cards = [
      makeCard('c1', 'C1'),
      makeCard('c2', 'C2'),
      makeCard('c3', 'C3'),
      makeCard('out', 'Outside'),
    ];
    const links: CardLink[] = [
      { ...makeCanonicalLinkKey('c1', 'out'), createdAt: 1000, updatedAt: 1000, deletedAt: null },
      { ...makeCanonicalLinkKey('c1', 'c2'), createdAt: 1000, updatedAt: 1000, deletedAt: null },
    ];
    const graph = getGraphIndex(cards, links);

    const scoped = ['c1', 'c2', 'c3'];
    const clusterNext = buildCanvasTourQueue(scoped, graph, 'cluster', {
      avoidFirstId: 'c1',
      rng: makeSeededRng(13),
    });
    expect(clusterNext).toHaveLength(3);
    expect(clusterNext.includes('out')).toBe(false);
    expect(clusterNext[0]).not.toBe('c1');

    const randomNext = buildCanvasTourQueue(scoped, graph, 'random', {
      avoidFirstId: 'c2',
      rng: makeSeededRng(99),
    });
    expect(randomNext).toHaveLength(3);
    expect(randomNext[0]).not.toBe('c2');
  });

  it('computes safe focus cameras and adaptive Prezi bird-eye arcs for long cross-cluster jumps', () => {
    const vw = 1280;
    const vh = 820;

    const camA = computeCardFocusCamera({ x: 100, y: 100 }, 160, vw, vh);
    const camNear = computeCardFocusCamera({ x: 420, y: 120 }, 160, vw, vh);
    const camFar = computeCardFocusCamera({ x: 1800, y: 900 }, 220, vw, vh);

    // Card remains comfortably framed and well zoomed on desktop
    expect(camA.zoom).toBeGreaterThan(1.1);
    expect(camA.zoom).toBeLessThanOrEqual(1.48);
    const screenLeft = camA.x + 100 * camA.zoom;
    const screenRight = screenLeft + CANVAS_CARD_WIDTH * camA.zoom;
    expect(screenLeft).toBeGreaterThan(60);
    expect(screenRight).toBeLessThan(vw - 60);

    // Short hop stays direct without bird's-eye zoom dip
    const nearPlan = computeTourFlightPlan(camA, camNear, vw, vh);
    expect(nearPlan.worldDistance).toBeLessThanOrEqual(TOUR_SHORT_HOP_WORLD_PX);
    expect(nearPlan.isLongJump).toBe(false);
    const nearMid = interpolateTourCamera(camA, camNear, 0.5, vw, vh);
    expect(nearMid.zoom).toBeCloseTo((camA.zoom + camNear.zoom) / 2, 3);

    // Long cross-cluster jump dips zoom cleanly at midpoint then swoops into target zoom
    const farPlan = computeTourFlightPlan(camA, camFar, vw, vh);
    expect(farPlan.isLongJump).toBe(true);
    expect(farPlan.durationMs).toBeGreaterThan(nearPlan.durationMs);
    const farMid = interpolateTourCamera(camA, camFar, 0.5, vw, vh);
    expect(farMid.zoom).toBeLessThan(Math.min(camA.zoom, camFar.zoom));
    const farEnd = interpolateTourCamera(camA, camFar, 1, vw, vh);
    expect(farEnd.zoom).toBeCloseTo(camFar.zoom, 4);
    expect(farEnd.x).toBeCloseTo(camFar.x, 4);
    expect(farEnd.y).toBeCloseTo(camFar.y, 4);
  });
});
