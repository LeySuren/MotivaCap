import { describe, expect, it } from 'vitest';
import type { CanvasNodePosition, CanvasZone, Card, CardLink } from '@/types';
import {
  CANVAS_CARD_ESTIMATED_HEIGHT,
  CANVAS_CARD_WIDTH,
  computeAutoClusterLayout,
  computeAutoFitZoneBounds,
  computeBezierLinkGeometry,
  findOpenCanvasPosition,
  getCardIdsInsideZone,
  isCardInsideZone,
  planAssignCardsToZone,
  planAutoFitZonesAfterCardRemoval,
  planCanvasCardMoveWithAutoFit,
  resolveDraggedCardTargetZone,
  ZONE_COLLISION_GAP,
  ZONE_MIN_HEIGHT,
  ZONE_MIN_WIDTH,
  ZONE_PAD_BOTTOM,
  ZONE_PAD_TOP,
  ZONE_PAD_X,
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

function makeZone(
  id: string,
  tone: CanvasZone['tone'],
  x: number,
  y: number,
  width: number,
  height: number
): CanvasZone {
  return {
    id,
    title: `分区 ${id}`,
    x,
    y,
    width,
    height,
    tone,
    createdAt: 1000,
    updatedAt: 1000,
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

  it('auto-fits zone bounds tightly around member cards and contracts empty zones cleanly', () => {
    const zone = makeZone('z1', 'blue', 0, 0, 900, 700);
    const emptyFit = computeAutoFitZoneBounds(zone, []);
    expect(emptyFit).toEqual({
      x: 0,
      y: 0,
      width: ZONE_MIN_WIDTH,
      height: ZONE_MIN_HEIGHT,
    });

    const singleFit = computeAutoFitZoneBounds(zone, [
      { x: 120, y: 180, width: CANVAS_CARD_WIDTH, height: 180 },
    ]);
    expect(singleFit.x).toBe(120 - ZONE_PAD_X);
    expect(singleFit.y).toBe(180 - ZONE_PAD_TOP);
    expect(singleFit.width).toBeGreaterThanOrEqual(CANVAS_CARD_WIDTH + ZONE_PAD_X * 2);
    expect(singleFit.height).toBeGreaterThanOrEqual(180 + ZONE_PAD_TOP + ZONE_PAD_BOTTOM);
  });

  it('evaluates gradual drag edge intent: stretches near border, detaches clearly outside, switches on other zone', () => {
    const zBlue = makeZone('zb', 'blue', 100, 100, 400, 320);
    const zGreen = makeZone('zg', 'green', 700, 100, 400, 320);
    const zones = [zBlue, zGreen];

    // Dragging card slightly past right border (within 36px grace) -> stays in blue zone
    const nearEdge = resolveDraggedCardTargetZone(
      { x: 520, y: 180, width: CANVAS_CARD_WIDTH, height: CANVAS_CARD_ESTIMATED_HEIGHT },
      'zb',
      zones
    );
    expect(nearEdge?.id).toBe('zb');

    // Dragging card clearly outside into open blank space -> detaches (null)
    const detached = resolveDraggedCardTargetZone(
      { x: 1200, y: 600, width: CANVAS_CARD_WIDTH, height: CANVAS_CARD_ESTIMATED_HEIGHT },
      'zb',
      zones
    );
    expect(detached).toBeNull();

    // Dragging card into green zone -> switches cleanly to green zone
    const switched = resolveDraggedCardTargetZone(
      { x: 740, y: 180, width: CANVAS_CARD_WIDTH, height: CANVAS_CARD_ESTIMATED_HEIGHT },
      'zb',
      zones
    );
    expect(switched?.id).toBe('zg');
  });

  it('expands target zone and pushes colliding sibling zone (with its cards) aside on card assignment', () => {
    const cards = [
      makeCard('c1', '蓝1', 0),
      makeCard('c2', '蓝2', 1),
      makeCard('c3', '绿1', 2),
      makeCard('c4', '未分类', 3),
    ];
    // Blue zone has 2 cards horizontally; Green zone sits immediately to its right
    const zBlue = makeZone('zb', 'blue', 60, 60, 564, 264);
    const zGreen = makeZone('zg', 'green', 660, 60, 300, 264);
    const positions: CanvasNodePosition[] = [
      { cardId: 'c1', x: 84, y: 120, updatedAt: 1000 },
      { cardId: 'c2', x: 360, y: 120, updatedAt: 1000 },
      { cardId: 'c3', x: 684, y: 120, updatedAt: 1000 },
      { cardId: 'c4', x: 100, y: 700, updatedAt: 1000 },
    ];

    // Assign c4 to blue -> blue expands rightward to 3rd column, colliding with green!
    const res = planAssignCardsToZone({
      activeCards: cards,
      canvasPositions: positions,
      canvasZones: [zBlue, zGreen],
      cardIds: ['c4'],
      targetZoneId: 'zb',
      now: 5000,
    });

    expect(res.changed).toBe(true);
    const nextBlue = res.nextZones.find((z) => z.id === 'zb')!;
    const nextGreen = res.nextZones.find((z) => z.id === 'zg')!;
    const posMap = new Map(res.nextPositions.map((p) => [p.cardId, p]));

    // c4 now lies inside blue
    expect(isCardInsideZone(posMap.get('c4')!, nextBlue)).toBe(true);
    // Blue expanded to wrap 3 cards cleanly
    expect(nextBlue.width).toBeGreaterThan(zBlue.width);
    // Green was pushed aside so the two zones remain separated by >= ZONE_COLLISION_GAP
    expect(nextGreen.x).toBeGreaterThanOrEqual(nextBlue.x + nextBlue.width + ZONE_COLLISION_GAP);
    // Green's own card c3 moved together with green!
    expect(isCardInsideZone(posMap.get('c3')!, nextGreen)).toBe(true);
  });

  it('auto-shrinks a zone when a card is dragged clearly out or removed', () => {
    const cards = [makeCard('c1', '卡1', 0), makeCard('c2', '卡2', 1)];
    const zBlue = makeZone('zb', 'blue', 60, 60, 564, 264);
    const positions: CanvasNodePosition[] = [
      { cardId: 'c1', x: 84, y: 120, updatedAt: 1000 },
      { cardId: 'c2', x: 360, y: 120, updatedAt: 1000 },
    ];

    // Drag c2 far outside blue zone -> blue shrinks around c1
    const moved = planCanvasCardMoveWithAutoFit({
      activeCards: cards,
      canvasPositions: positions,
      canvasZones: [zBlue],
      movedCards: [{ cardId: 'c2', x: 1000, y: 600 }],
      initialZoneIdByCardId: new Map([['c2', 'zb']]),
      now: 6000,
    });
    const shrunkAfterDrag = moved.nextZones.find((z) => z.id === 'zb')!;
    expect(shrunkAfterDrag.width).toBeLessThan(zBlue.width);
    expect(isCardInsideZone({ x: 84, y: 120 }, shrunkAfterDrag)).toBe(true);

    // Deleting c2 directly also shrinks blue zone
    const afterDelete = planAutoFitZonesAfterCardRemoval({
      remainingActiveCards: [cards[0]],
      canvasPositions: positions,
      canvasZones: [zBlue],
      removedCardIds: ['c2'],
      now: 7000,
    });
    expect(afterDelete.changed).toBe(true);
    expect(afterDelete.nextZones[0].width).toBeLessThan(zBlue.width);

    // Dragging the LAST card out of a zone auto-removes the emptied zone
    const afterDragLast = planCanvasCardMoveWithAutoFit({
      activeCards: [cards[0]],
      canvasPositions: [{ cardId: 'c1', x: 84, y: 120, updatedAt: 1000 }],
      canvasZones: [zBlue],
      movedCards: [{ cardId: 'c1', x: 1200, y: 800 }],
      initialZoneIdByCardId: new Map([['c1', 'zb']]),
      now: 8000,
    });
    expect(afterDragLast.nextZones[0].deletedAt).toBe(8000);

    // Deleting the LAST card of a zone also auto-removes the emptied zone
    const afterDeleteLast = planAutoFitZonesAfterCardRemoval({
      remainingActiveCards: [],
      canvasPositions: [{ cardId: 'c1', x: 84, y: 120, updatedAt: 1000 }],
      canvasZones: [zBlue],
      removedCardIds: ['c1'],
      now: 9000,
    });
    expect(afterDeleteLast.changed).toBe(true);
    expect(afterDeleteLast.nextZones[0].deletedAt).toBe(9000);
  });
});
