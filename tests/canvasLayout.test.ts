import { describe, expect, it } from 'vitest';
import type { Card, CardLink } from '@/types';
import {
  CANVAS_CARD_WIDTH,
  computeAutoClusterLayout,
  computeBezierLinkGeometry,
  findOpenCanvasPosition,
  getCardIdsInsideZone,
  isCardInsideZone,
} from '@/core/canvasLayout';
import { makeCanonicalLinkKey } from '@/core/treeRules';

function makeCard(id: string, title: string, sortOrder = 0): Card {
  return {
    id,
    parentId: null,
    title,
    contentMd: '',
    coverAssetId: null,
    tags: [],
    sortOrder,
    createdAt: 1000 + sortOrder,
    updatedAt: 1000 + sortOrder,
    deletedAt: null,
  };
}

describe('canvasLayout (Milanote spatial math & auto-clustering)', () => {
  it('computes non-overlapping cluster layout grouping linked components together', () => {
    const cards = [
      makeCard('c1', '核心 A', 0),
      makeCard('c2', '关联 A1', 1),
      makeCard('c3', '关联 A2', 2),
      makeCard('c4', '孤立卡', 3),
    ];
    const links: CardLink[] = [
      { ...makeCanonicalLinkKey('c1', 'c2'), createdAt: 1000, updatedAt: 1000, deletedAt: null },
      { ...makeCanonicalLinkKey('c1', 'c3'), createdAt: 1000, updatedAt: 1000, deletedAt: null },
    ];

    const positions = computeAutoClusterLayout(cards, links, 5000);
    expect(positions).toHaveLength(4);

    // Verify zero pairwise overlap
    for (let i = 0; i < positions.length; i += 1) {
      for (let j = i + 1; j < positions.length; j += 1) {
        const a = positions[i];
        const b = positions[j];
        const overlaps =
          Math.abs(a.x - b.x) < CANVAS_CARD_WIDTH && Math.abs(a.y - b.y) < 120;
        expect(overlaps).toBe(false);
      }
    }
  });

  it('detects cards whose center lies inside a visual zone without mutating hierarchy', () => {
    const zone = { x: 100, y: 100, width: 500, height: 400 };
    expect(isCardInsideZone({ x: 120, y: 120 }, zone)).toBe(true);
    expect(isCardInsideZone({ x: 700, y: 120 }, zone)).toBe(false);

    const posMap = new Map([
      ['in1', { x: 140, y: 160 }],
      ['out1', { x: 680, y: 160 }],
    ]);
    expect(getCardIdsInsideZone(['in1', 'out1'], posMap, zone)).toEqual(['in1']);
  });

  it('finds non-overlapping open canvas slot beside an anchor and computes valid SVG Bezier paths', () => {
    const occupied = [{ x: 120, y: 120 }];
    const placed = findOpenCanvasPosition(occupied, { x: 120, y: 120 });
    expect(placed.x !== 120 || placed.y !== 120).toBe(true);

    const geom = computeBezierLinkGeometry(
      { x: 100, y: 100, width: CANVAS_CARD_WIDTH, height: 140 },
      { x: 460, y: 120, width: CANVAS_CARD_WIDTH, height: 140 }
    );
    expect(geom.start.side).toBe('right');
    expect(geom.end.side).toBe('left');
    expect(geom.path.startsWith('M ')).toBe(true);
    expect(geom.midX).toBeGreaterThan(300);
    expect(geom.midX).toBeLessThan(480);
  });
});
