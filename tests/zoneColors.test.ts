import { describe, expect, it } from 'vitest';
import type { CanvasNodePosition, CanvasZone } from '@/types';
import {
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
});
