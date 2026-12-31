import type {
  CanvasNodePosition,
  CanvasZone,
  CanvasZoneTone,
  ZoneColorId,
} from '@/types';
import {
  CANVAS_CARD_ESTIMATED_HEIGHT,
  CANVAS_CARD_WIDTH,
  isCardInsideZone,
} from './canvasGeometry';

export interface ZoneColorDef {
  readonly id: ZoneColorId;
  readonly label: string;
  readonly cssVar: string;
}

/**
 * 8 high-distinction hues for fuzzy thinking-zone categorization.
 * Each active thinking zone occupies one unique color (max 8 active zones).
 * Actual hex values live in CSS variables (--zone-*) tuned separately for light & dark themes.
 */
export const ZONE_COLOR_PALETTE: readonly ZoneColorDef[] = [
  { id: 'red', label: '珊瑚红', cssVar: 'var(--zone-red)' },
  { id: 'orange', label: '活力橙', cssVar: 'var(--zone-orange)' },
  { id: 'yellow', label: '向日葵黄', cssVar: 'var(--zone-yellow)' },
  { id: 'green', label: '森野绿', cssVar: 'var(--zone-green)' },
  { id: 'teal', label: '湖水青', cssVar: 'var(--zone-teal)' },
  { id: 'blue', label: '晴空蓝', cssVar: 'var(--zone-blue)' },
  { id: 'purple', label: '暮光紫', cssVar: 'var(--zone-purple)' },
  { id: 'pink', label: '玫瑰粉', cssVar: 'var(--zone-pink)' },
] as const;

export const MAX_CANVAS_ZONES = ZONE_COLOR_PALETTE.length;
export const UNSORTED_ZONE_TONE = 'unsorted' as const;
export const UNSORTED_ZONE_TITLE = 'Unsorted';

export function isUnsortedZone(
  zone: Pick<CanvasZone, 'tone'> | undefined | null
): boolean {
  return zone?.tone === UNSORTED_ZONE_TONE;
}

const VALID_ZONE_COLOR_SET = new Set<string>(ZONE_COLOR_PALETTE.map((c) => c.id));

const LEGACY_TONE_MAP: Record<string, ZoneColorId> = {
  accent: 'orange',
  warm: 'yellow',
  cool: 'blue',
  neutral: 'teal',
};

const ZONE_COLOR_BY_ID = new Map<ZoneColorId, ZoneColorDef>(
  ZONE_COLOR_PALETTE.map((c) => [c.id, c])
);

export function isZoneColorId(value: string | undefined | null): value is ZoneColorId {
  return typeof value === 'string' && VALID_ZONE_COLOR_SET.has(value);
}

/**
 * Normalizes any current or legacy v0.5.0 tone value into one of the 8 vivid ZoneColorIds.
 * Optionally avoids collisions against `usedColors`.
 */
export function normalizeZoneTone(
  raw: string | undefined | null,
  usedColors?: ReadonlySet<ZoneColorId>
): ZoneColorId {
  let candidate: ZoneColorId;
  if (isZoneColorId(raw)) {
    candidate = raw;
  } else if (raw && raw in LEGACY_TONE_MAP) {
    candidate = LEGACY_TONE_MAP[raw];
  } else {
    candidate = ZONE_COLOR_PALETTE[0].id;
  }

  if (!usedColors || !usedColors.has(candidate)) {
    return candidate;
  }

  for (let i = 0; i < ZONE_COLOR_PALETTE.length; i += 1) {
    const fallback = ZONE_COLOR_PALETTE[i].id;
    if (!usedColors.has(fallback)) return fallback;
  }
  return candidate;
}

export function getZoneColorDef(tone: CanvasZoneTone | undefined | null): ZoneColorDef {
  const id = normalizeZoneTone(tone);
  return ZONE_COLOR_BY_ID.get(id) ?? ZONE_COLOR_PALETTE[0];
}

export function getZoneCssVar(tone: CanvasZoneTone | undefined | null): string {
  if (tone === UNSORTED_ZONE_TONE) {
    return 'var(--text-muted)';
  }
  return getZoneColorDef(tone).cssVar;
}

/**
 * Returns the card accent color (`var(--zone-*)`) for colored thinking zones,
 * or `null` for unzoned cards AND cards inside the neutral `Unsorted` inbox zone
 * (so Single-Card / Masonry / Sidebar cards keep the default theme accent).
 */
export function getCardAccentColorCss(
  zone: Pick<CanvasZone, 'tone'> | undefined | null
): string | null {
  if (!zone || isUnsortedZone(zone)) return null;
  return getZoneCssVar(zone.tone);
}

/**
 * Maps each currently occupied ZoneColorId -> the active CanvasZone owning it.
 * Neutral `Unsorted` inbox zones never consume any of the 8 unique category colors.
 * Pass `excludeZoneId` when inspecting available colors for a specific zone's picker.
 */
export function getUsedZoneColorMap(
  zones: readonly CanvasZone[],
  excludeZoneId?: string
): Map<ZoneColorId, CanvasZone> {
  const used = new Map<ZoneColorId, CanvasZone>();
  for (let i = 0; i < zones.length; i += 1) {
    const z = zones[i];
    if (z.deletedAt !== null) continue;
    if (isUnsortedZone(z)) continue;
    if (excludeZoneId && z.id === excludeZoneId) continue;
    const colorId = normalizeZoneTone(z.tone);
    if (!used.has(colorId)) {
      used.set(colorId, z);
    }
  }
  return used;
}

/**
 * Picks the first unused color from the 8-hue palette, or null if all 8 hues are occupied.
 */
export function pickFirstAvailableZoneColor(
  zones: readonly CanvasZone[],
  excludeZoneId?: string
): ZoneColorId | null {
  const used = getUsedZoneColorMap(zones, excludeZoneId);
  for (let i = 0; i < ZONE_COLOR_PALETTE.length; i += 1) {
    const id = ZONE_COLOR_PALETTE[i].id;
    if (!used.has(id)) return id;
  }
  return null;
}

/**
 * Upgrades legacy v0.5.0 tone names (`neutral`/`accent`/`warm`/`cool`) into the 8-hue palette
 * and resolves any duplicate colors across active zones deterministically (oldest keeps its hue).
 */
export function normalizeAndDedupeZones(
  zones: readonly CanvasZone[]
): { zones: CanvasZone[]; changed: boolean } {
  if (zones.length === 0) return { zones: zones as CanvasZone[], changed: false };

  // Sort active zones deterministically (createdAt asc, id asc) so color ownership is stable across devices
  const activeOrdered = zones
    .filter((z) => z.deletedAt === null)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const used = new Set<ZoneColorId>();
  const assignedById = new Map<string, CanvasZoneTone>();
  for (let i = 0; i < activeOrdered.length; i += 1) {
    const z = activeOrdered[i];
    if (isUnsortedZone(z)) {
      assignedById.set(z.id, UNSORTED_ZONE_TONE);
      continue;
    }
    const resolved = normalizeZoneTone(z.tone, used);
    used.add(resolved);
    assignedById.set(z.id, resolved);
  }

  let changed = false;
  const nextZones = zones.map((z) => {
    if (isUnsortedZone(z)) return z;
    const targetTone =
      z.deletedAt === null ? (assignedById.get(z.id) ?? normalizeZoneTone(z.tone)) : normalizeZoneTone(z.tone);
    if (z.tone === targetTone) return z;
    changed = true;
    return {
      ...z,
      tone: targetTone,
    };
  });

  return {
    zones: changed ? nextZones : (zones as CanvasZone[]),
    changed,
  };
}

const EMPTY_CARD_ZONE_MAP = new Map<string, CanvasZone>();
const EMPTY_CARD_ACCENT_RECORD: Record<string, string> = {};

const cardZoneMapCache = new WeakMap<
  readonly CanvasNodePosition[],
  WeakMap<readonly CanvasZone[], Map<string, CanvasZone>>
>();

const cardAccentRecordCache = new WeakMap<
  readonly CanvasNodePosition[],
  WeakMap<readonly CanvasZone[], Record<string, string>>
>();

function hasActiveZone(canvasZones: readonly CanvasZone[]): boolean {
  for (let i = 0; i < canvasZones.length; i += 1) {
    if (canvasZones[i].deletedAt === null) return true;
  }
  return false;
}

/**
 * Nested WeakMap-memoized spatial index: maps cardId -> owning active CanvasZone.
 * If two zones overlap, the topmost zone (later in render order / more recently updated) wins.
 * Cards outside all zones are absent from the map (so UI falls back to theme `var(--accent)`).
 */
export function getCardZoneMap(
  canvasPositions: readonly CanvasNodePosition[],
  canvasZones: readonly CanvasZone[],
  heightByCardId?: ReadonlyMap<string, number>
): Map<string, CanvasZone> {
  if (canvasPositions.length === 0 || !hasActiveZone(canvasZones)) {
    return EMPTY_CARD_ZONE_MAP;
  }

  if (!heightByCardId) {
    let inner = cardZoneMapCache.get(canvasPositions);
    if (inner) {
      const hit = inner.get(canvasZones);
      if (hit) return hit;
    } else {
      inner = new WeakMap();
      cardZoneMapCache.set(canvasPositions, inner);
    }

    const result = computeCardZoneMap(canvasPositions, canvasZones);
    inner.set(canvasZones, result);
    return result;
  }

  return computeCardZoneMap(canvasPositions, canvasZones, heightByCardId);
}

/**
 * WeakMap-memoized compact map of `cardId -> 'var(--zone-*)'` for cards inside a colored zone.
 * Unzoned cards and cards in neutral `Unsorted` are omitted so selectors wrapped with `useShallow`
 * avoid re-rendering sidebars/feeds whenever canvas cards move without changing category colors.
 */
export function getCardAccentColorRecord(
  canvasPositions: readonly CanvasNodePosition[],
  canvasZones: readonly CanvasZone[]
): Record<string, string> {
  if (canvasPositions.length === 0 || !hasActiveZone(canvasZones)) {
    return EMPTY_CARD_ACCENT_RECORD;
  }

  let inner = cardAccentRecordCache.get(canvasPositions);
  if (inner) {
    const hit = inner.get(canvasZones);
    if (hit) return hit;
  } else {
    inner = new WeakMap();
    cardAccentRecordCache.set(canvasPositions, inner);
  }

  const zoneMap = getCardZoneMap(canvasPositions, canvasZones);
  if (zoneMap.size === 0) {
    inner.set(canvasZones, EMPTY_CARD_ACCENT_RECORD);
    return EMPTY_CARD_ACCENT_RECORD;
  }

  const record: Record<string, string> = {};
  let count = 0;
  for (const [cardId, zone] of zoneMap.entries()) {
    const css = getCardAccentColorCss(zone);
    if (css) {
      record[cardId] = css;
      count += 1;
    }
  }
  const result = count === 0 ? EMPTY_CARD_ACCENT_RECORD : record;
  inner.set(canvasZones, result);
  return result;
}

function computeCardZoneMap(
  canvasPositions: readonly CanvasNodePosition[],
  canvasZones: readonly CanvasZone[],
  heightByCardId?: ReadonlyMap<string, number>
): Map<string, CanvasZone> {
  const map = new Map<string, CanvasZone>();
  if (canvasPositions.length === 0 || canvasZones.length === 0) return map;

  const activeZones: CanvasZone[] = [];
  for (let i = 0; i < canvasZones.length; i += 1) {
    if (canvasZones[i].deletedAt === null) activeZones.push(canvasZones[i]);
  }
  if (activeZones.length === 0) return map;

  // Iterate zones in paint order; later zone overwrites earlier on overlap
  for (let pIdx = 0; pIdx < canvasPositions.length; pIdx += 1) {
    const pos = canvasPositions[pIdx];
    const h = heightByCardId?.get(pos.cardId) ?? CANVAS_CARD_ESTIMATED_HEIGHT;
    for (let zIdx = activeZones.length - 1; zIdx >= 0; zIdx -= 1) {
      const zone = activeZones[zIdx];
      if (isCardInsideZone(pos, zone, CANVAS_CARD_WIDTH, h)) {
        map.set(pos.cardId, zone);
        break;
      }
    }
  }

  return map;
}

/**
 * Convenience helper for single-card components (`FeedCard`, `MasonryCard`, `OutlineContent`):
 * returns the CSS color expression (`var(--zone-*)`) if the card lies inside a thinking zone,
 * or `null` if it is unzoned (caller falls back to `var(--accent)`).
 */
export function getCardZoneColorCss(
  canvasPositions: readonly CanvasNodePosition[],
  canvasZones: readonly CanvasZone[],
  cardId: string
): string | null {
  const zone = getCardZoneMap(canvasPositions, canvasZones).get(cardId);
  return getCardAccentColorCss(zone);
}
