import { describe, expect, it } from 'vitest';
import type { CanvasNodePosition, CanvasZone } from '@/types';
import {
  getCardAccentColorRecord,
  getCardZoneColorCss,
  getCardZoneMap,
  getUsedZoneColorMap,
  MAX_CANVAS_ZONES,
  normalizeAndDedupeZones,
  pickFirstAvailableZoneColor,
  ZONE_COLOR_PALETTE,
} from '@/core/zoneColors';
import { WebStorageAdapter } from '@/storage/webAdapter';
import { useRollStore } from '@/store/useRollStore';

function makeZone(
  id: string,
  tone: CanvasZone['tone'],
  overrides: Partial<CanvasZone> = {}
): CanvasZone {
  return {
    id,
    title: `分区 ${id}`,
    x: 0,
    y: 0,
    width: 400,
    height: 300,
    tone,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    ...overrides,
  };
}

describe('zoneColors (8-hue unique thinking zones + spatial card color inheritance)', () => {
  it('normalizes legacy v0.5.0 tones and deduplicates colliding colors across active zones', () => {
    const legacyZones: CanvasZone[] = [
      makeZone('z1', 'accent', { createdAt: 1000 }),
      makeZone('z2', 'warm', { createdAt: 1100 }),
      makeZone('z3', 'cool', { createdAt: 1200 }),
      makeZone('z4', 'neutral', { createdAt: 1300 }),
      // Duplicate color collision with z3 ('cool' -> 'blue')
      makeZone('z5', 'blue', { createdAt: 1400 }),
    ];

    const { zones, changed } = normalizeAndDedupeZones(legacyZones);
    expect(changed).toBe(true);
    const activeTones = zones.map((z) => z.tone);
    expect(new Set(activeTones).size).toBe(5);
    expect(activeTones.slice(0, 4)).toEqual(['orange', 'yellow', 'blue', 'teal']);
    expect(activeTones[4]).not.toBe('blue');

    // Idempotent second pass
    const second = normalizeAndDedupeZones(zones);
    expect(second.changed).toBe(false);
  });

  it('tracks occupied colors and caps unique palette at 8 hues', () => {
    const eightZones = ZONE_COLOR_PALETTE.map((c, idx) =>
      makeZone(`z${idx}`, c.id, { createdAt: 1000 + idx })
    );
    expect(eightZones).toHaveLength(MAX_CANVAS_ZONES);
    expect(pickFirstAvailableZoneColor(eightZones)).toBeNull();

    // Soft-deleted zone frees its color
    const withOneDeleted = eightZones.map((z, idx) =>
      idx === 3 ? { ...z, deletedAt: 2000 } : z
    );
    expect(pickFirstAvailableZoneColor(withOneDeleted)).toBe('green');
    expect(getUsedZoneColorMap(withOneDeleted).has('green')).toBe(false);
  });

  it('maps cards inside zones to their owning zone color and returns null for unzoned cards', () => {
    const zBlue = makeZone('zb', 'blue', { x: 0, y: 0, width: 500, height: 400 });
    const zGreen = makeZone('zg', 'green', { x: 300, y: 0, width: 500, height: 400 });
    const positions: CanvasNodePosition[] = [
      { cardId: 'in-blue', x: 40, y: 80, updatedAt: 1000 },
      { cardId: 'in-overlap', x: 320, y: 80, updatedAt: 1000 },
      { cardId: 'in-green', x: 540, y: 80, updatedAt: 1000 },
      { cardId: 'outside', x: 1200, y: 900, updatedAt: 1000 },
    ];

    const map = getCardZoneMap(positions, [zBlue, zGreen]);
    expect(map.get('in-blue')?.id).toBe('zb');
    // Overlapping card resolves deterministically to topmost (later) zone
    expect(map.get('in-overlap')?.id).toBe('zg');
    expect(map.get('in-green')?.id).toBe('zg');
    expect(map.has('outside')).toBe(false);

    expect(getCardZoneColorCss(positions, [zBlue, zGreen], 'in-blue')).toBe('var(--zone-blue)');
    expect(getCardZoneColorCss(positions, [zBlue, zGreen], 'outside')).toBeNull();
  });

  it('enforces unique zone colors, 8-zone cap, rename, 4-edge resize, and zone filter cleanup in store', async () => {
    const adapter = new WebStorageAdapter(`rollidea-zone-colors-${Date.now()}`);
    await useRollStore.getState().init(adapter);

    // Seed creates 2 starter zones (blue + green)
    const initialZones = useRollStore.getState().canvasZones.filter((z) => z.deletedAt === null);
    expect(initialZones).toHaveLength(2);
    expect(new Set(initialZones.map((z) => z.tone)).size).toBe(2);

    // Create 6 more zones to fill all 8 unique hues
    const createdIds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const created = await useRollStore.getState().createCanvasZone({
        title: `自定义区 ${i + 1}`,
        x: i * 100,
        y: 800,
      });
      expect(created).not.toBeNull();
      if (created) createdIds.push(created.id);
    }

    const allActive = useRollStore.getState().canvasZones.filter((z) => z.deletedAt === null);
    expect(allActive).toHaveLength(8);
    expect(new Set(allActive.map((z) => z.tone)).size).toBe(8);

    // 9th zone is rejected cleanly
    const ninth = await useRollStore.getState().createCanvasZone({
      title: '第九个分区',
      x: 0,
      y: 0,
    });
    expect(ninth).toBeNull();

    // Trying to change zone 0 to zone 1's occupied color is blocked
    const z0 = allActive[0];
    const z1 = allActive[1];
    await useRollStore.getState().updateCanvasZone(z0.id, { tone: z1.tone });
    expect(useRollStore.getState().canvasZones.find((z) => z.id === z0.id)?.tone).toBe(z0.tone);

    // Rename & 4-edge resize (updating x, y, width, height) succeeds
    await useRollStore.getState().updateCanvasZone(z0.id, {
      title: '灵感大类 A',
      x: 24,
      y: 36,
      width: 640,
      height: 500,
    });
    const updatedZ0 = useRollStore.getState().canvasZones.find((z) => z.id === z0.id)!;
    expect(updatedZ0.title).toBe('灵感大类 A');
    expect(updatedZ0.x).toBe(24);
    expect(updatedZ0.y).toBe(36);
    expect(updatedZ0.width).toBe(640);
    expect(updatedZ0.height).toBe(500);

    // Deleting an active spotlighted zone resets canvasFilter to 'none' and frees its color
    useRollStore.getState().setCanvasFilter({ type: 'zone', zoneId: z0.id });
    expect(useRollStore.getState().canvasFilter).toEqual({ type: 'zone', zoneId: z0.id });
    await useRollStore.getState().deleteCanvasZone(z0.id);
    expect(useRollStore.getState().canvasFilter).toEqual({ type: 'none' });

    // Now a new zone can take the freed color
    const replacement = await useRollStore.getState().createCanvasZone({
      title: '接替分区',
      x: 0,
      y: 0,
    });
    expect(replacement?.tone).toBe(z0.tone);
  });

  it('assigns single & multiple cards directly by zone color (existing, auto-create new, detach) with auto-fit & delete shrink', async () => {
    const adapter = new WebStorageAdapter(`rollidea-zone-assign-${Date.now()}`);
    await useRollStore.getState().init(adapter);

    const state0 = useRollStore.getState();
    const activeCards = state0.cards.filter((c) => c.deletedAt === null);
    const activeZones = state0.canvasZones.filter((z) => z.deletedAt === null);
    const blueZone = activeZones.find((z) => z.tone === 'blue')!;
    const cardMap0 = getCardZoneMap(state0.canvasPositions, activeZones);

    // Find an unzoned starter card (seedData has 2 unzoned cards)
    const unzonedCards = activeCards.filter((c) => !cardMap0.has(c.id));
    expect(unzonedCards.length).toBeGreaterThanOrEqual(2);

    // 1. Assign 1 unzoned card to existing blue zone -> card moves inside blue & toast offers "定位"
    const assignedZone = await useRollStore
      .getState()
      .assignCardsToZoneColor([unzonedCards[0].id], 'blue');
    expect(assignedZone?.id).toBe(blueZone.id);
    expect(useRollStore.getState().toast?.action?.label).toBe('定位');

    const state1 = useRollStore.getState();
    const map1 = getCardZoneMap(state1.canvasPositions, state1.canvasZones);
    expect(map1.get(unzonedCards[0].id)?.id).toBe(blueZone.id);

    // 2. Click "定位" action -> sets one-shot canvasFocusZoneId
    useRollStore.getState().toast?.action?.onClick();
    expect(useRollStore.getState().canvasFocusZoneId).toBe(blueZone.id);
    useRollStore.getState().clearCanvasZoneFocus();
    expect(useRollStore.getState().canvasFocusZoneId).toBeNull();

    // 3. Assign another card to an UNOCCUPIED color ('purple') -> auto-creates purple zone wrapping it!
    const createdPurple = await useRollStore
      .getState()
      .assignCardsToZoneColor([unzonedCards[1].id], 'purple');
    expect(createdPurple).not.toBeNull();
    expect(createdPurple?.tone).toBe('purple');
    const state2 = useRollStore.getState();
    const map2 = getCardZoneMap(state2.canvasPositions, state2.canvasZones);
    expect(map2.get(unzonedCards[1].id)?.id).toBe(createdPurple!.id);

    // 4. Detach the ONLY card in purple (assign color = null) -> auto-removes empty purple zone, frees color, and resets zone filter
    useRollStore.getState().setCanvasFilter({ type: 'zone', zoneId: createdPurple!.id });
    const posBeforeDetach = state2.canvasPositions.find((p) => p.cardId === unzonedCards[1].id)!;
    await useRollStore.getState().assignCardsToZoneColor([unzonedCards[1].id], null);
    const state3 = useRollStore.getState();
    const map3 = getCardZoneMap(state3.canvasPositions, state3.canvasZones);
    expect(map3.has(unzonedCards[1].id)).toBe(false);
    // Empty purple zone was auto-removed and its color is free again
    expect(
      state3.canvasZones.find((z) => z.id === createdPurple!.id)?.deletedAt
    ).not.toBeNull();
    expect(getUsedZoneColorMap(state3.canvasZones).has('purple')).toBe(false);
    expect(state3.canvasFilter).toEqual({ type: 'none' });
    // Card stayed calmly in place since its sole zone disappeared underneath it
    const posAfterDetach = state3.canvasPositions.find((p) => p.cardId === unzonedCards[1].id)!;
    expect(posAfterDetach.x).toBe(posBeforeDetach.x);
    expect(posAfterDetach.y).toBe(posBeforeDetach.y);

    // 5. Batch-assign 2 cards to purple -> creates a fresh purple zone wrapping both cards cleanly
    const freshPurple = await useRollStore
      .getState()
      .assignCardsToZoneColor([unzonedCards[0].id, unzonedCards[1].id], 'purple');
    expect(freshPurple).not.toBeNull();
    const state4 = useRollStore.getState();
    const map4 = getCardZoneMap(state4.canvasPositions, state4.canvasZones);
    expect(map4.get(unzonedCards[0].id)?.id).toBe(freshPurple!.id);
    expect(map4.get(unzonedCards[1].id)?.id).toBe(freshPurple!.id);
    const purpleAfterBatch = state4.canvasZones.find((z) => z.id === freshPurple!.id)!;

    // 6. Soft-deleting one card inside purple automatically shrinks purple zone; deleting the last auto-removes it
    await useRollStore.getState().softDeleteCard(unzonedCards[1].id);
    const purpleAfterDeleteOne = useRollStore
      .getState()
      .canvasZones.find((z) => z.id === freshPurple!.id)!;
    expect(purpleAfterDeleteOne.deletedAt).toBeNull();
    expect(purpleAfterDeleteOne.width).toBeLessThan(purpleAfterBatch.width);

    await useRollStore.getState().softDeleteCard(unzonedCards[0].id);
    const purpleAfterDeleteAll = useRollStore
      .getState()
      .canvasZones.find((z) => z.id === freshPurple!.id)!;
    expect(purpleAfterDeleteAll.deletedAt).not.toBeNull();
  });

  it('memoizes getCardAccentColorRecord and returns stable empty singletons when no colored zones apply', () => {
    const posA: CanvasNodePosition[] = [{ cardId: 'c1', x: 40, y: 80, updatedAt: 1000 }];
    const posB: CanvasNodePosition[] = [{ cardId: 'c1', x: 64, y: 80, updatedAt: 1001 }];
    const deletedZones: CanvasZone[] = [makeZone('zd', 'blue', { deletedAt: 2000 })];

    // No active zones -> returns identical singleton references even across different position arrays
    expect(getCardZoneMap(posA, deletedZones)).toBe(getCardZoneMap(posB, deletedZones));
    expect(getCardAccentColorRecord(posA, deletedZones)).toBe(
      getCardAccentColorRecord(posB, deletedZones)
    );

    // Unsorted inbox cards omit colored accent keys; colored zone cards map to their CSS var
    const zones: CanvasZone[] = [
      makeZone('z-unsorted', 'unsorted', { x: 0, y: 0, width: 320, height: 260 }),
      makeZone('z-teal', 'teal', { x: 400, y: 0, width: 320, height: 260 }),
    ];
    const positions: CanvasNodePosition[] = [
      { cardId: 'in-unsorted', x: 30, y: 60, updatedAt: 1000 },
      { cardId: 'in-teal', x: 430, y: 60, updatedAt: 1000 },
      { cardId: 'outside', x: 1000, y: 900, updatedAt: 1000 },
    ];
    const rec1 = getCardAccentColorRecord(positions, zones);
    const rec2 = getCardAccentColorRecord(positions, zones);
    expect(rec1).toBe(rec2);
    expect(rec1).toEqual({ 'in-teal': 'var(--zone-teal)' });
  });
});
