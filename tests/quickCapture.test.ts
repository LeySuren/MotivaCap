import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getCardZoneColorCss,
  getCardZoneMap,
  getUsedZoneColorMap,
  isUnsortedZone,
  MAX_CANVAS_ZONES,
  normalizeAndDedupeZones,
  UNSORTED_ZONE_TONE,
} from '@/core/zoneColors';
import {
  formatAcceleratorLabel,
  keyboardEventToAccelerator,
} from '@/core/desktopQuickCapture';
import {
  drainAndroidQuickCaptureInbox,
  requestAddAndroidQuickSettingsTile,
  requestPinAndroidQuickCaptureWidget,
} from '@/core/androidBridge';
import { WebStorageAdapter } from '@/storage/webAdapter';
import { useRollStore } from '@/store/useRollStore';

describe('Quick Capture & Neutral Unsorted Inbox Zone', () => {
  afterEach(() => {
    delete window.RollideaAndroid;
  });

  it('creates neutral Unsorted zone without consuming 8-color quota, auto-expands, and auto-removes when emptied', async () => {
    const adapter = new WebStorageAdapter(`motivacap-quick-capture-${Date.now()}`);
    await useRollStore.getState().init(adapter);

    // 1. Capture first quick card -> auto-creates neutral Unsorted zone
    const firstBatch = await useRollStore.getState().quickCaptureCards([
      { title: '第一条速记灵感', contentMd: '补充一行正文' },
    ]);
    expect(firstBatch).toHaveLength(1);
    const c1 = firstBatch[0];

    const s1 = useRollStore.getState();
    const unsorted1 = s1.canvasZones.find((z) => z.deletedAt === null && isUnsortedZone(z));
    expect(unsorted1).toBeDefined();
    expect(unsorted1?.tone).toBe(UNSORTED_ZONE_TONE);
    expect(unsorted1?.title).toBe('Unsorted');

    // Card spatially sits inside Unsorted, yet keeps null colored accent (falls back to default theme accent)
    const map1 = getCardZoneMap(s1.canvasPositions, s1.canvasZones);
    expect(map1.get(c1.id)?.id).toBe(unsorted1!.id);
    expect(getCardZoneColorCss(s1.canvasPositions, s1.canvasZones, c1.id)).toBeNull();

    // Unsorted does NOT consume any of the 8 unique category colors
    expect(getUsedZoneColorMap(s1.canvasZones).size).toBe(2); // only starter blue + green
    expect(normalizeAndDedupeZones(s1.canvasZones).changed).toBe(false);

    // 2. Capture second quick card -> joins the SAME Unsorted zone and expands it
    const secondBatch = await useRollStore.getState().quickCaptureCards([
      { title: '第二条速记灵感' },
    ]);
    expect(secondBatch).toHaveLength(1);
    const c2 = secondBatch[0];

    const s2 = useRollStore.getState();
    const unsorted2 = s2.canvasZones.find((z) => z.deletedAt === null && isUnsortedZone(z))!;
    expect(unsorted2.id).toBe(unsorted1!.id);
    expect(unsorted2.width).toBeGreaterThan(unsorted1!.width);
    const map2 = getCardZoneMap(s2.canvasPositions, s2.canvasZones);
    expect(map2.get(c2.id)?.id).toBe(unsorted2.id);

    // 3. Still able to fill ALL 8 unique colored zones alongside Unsorted
    for (let i = 0; i < MAX_CANVAS_ZONES - 2; i += 1) {
      const created = await useRollStore.getState().createCanvasZone({
        title: `彩色区 ${i + 1}`,
        x: i * 120,
        y: 1600,
      });
      expect(created).not.toBeNull();
    }
    expect(getUsedZoneColorMap(useRollStore.getState().canvasZones).size).toBe(MAX_CANVAS_ZONES);

    // 4. Move both quick cards out of Unsorted into blue -> Unsorted auto-removes cleanly
    await useRollStore.getState().assignCardsToZoneColor([c1.id, c2.id], 'blue');
    const s3 = useRollStore.getState();
    expect(s3.canvasZones.some((z) => z.deletedAt === null && isUnsortedZone(z))).toBe(false);

    // 5. Next quick capture automatically spawns a fresh Unsorted zone again
    const thirdBatch = await useRollStore.getState().quickCaptureCards([
      { title: '重新出现的速记' },
    ]);
    expect(thirdBatch).toHaveLength(1);
    const s4 = useRollStore.getState();
    expect(s4.canvasZones.some((z) => z.deletedAt === null && isUnsortedZone(z))).toBe(true);
  });

  it('converts keyboard events to Tauri accelerators and formats macOS/Windows labels cleanly', () => {
    expect(
      keyboardEventToAccelerator({
        code: 'Space',
        key: ' ',
        altKey: true,
        shiftKey: true,
        ctrlKey: false,
        metaKey: false,
      })
    ).toBe('Alt+Shift+Space');

    expect(
      keyboardEventToAccelerator({
        code: 'KeyN',
        key: 'n',
        altKey: false,
        shiftKey: true,
        ctrlKey: false,
        metaKey: true,
      })
    ).toBe('CommandOrControl+Shift+N');

    // Bare keys or modifier-only presses are rejected
    expect(
      keyboardEventToAccelerator({
        code: 'Space',
        key: ' ',
        altKey: false,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
      })
    ).toBeNull();
    expect(
      keyboardEventToAccelerator({
        code: 'ShiftLeft',
        key: 'Shift',
        altKey: false,
        shiftKey: true,
        ctrlKey: false,
        metaKey: false,
      })
    ).toBeNull();

    expect(formatAcceleratorLabel('Alt+Shift+Space', true)).toBe('⌥ ⇧ Space');
    expect(formatAcceleratorLabel('Alt+Shift+Space', false)).toBe('Alt + Shift + Space');
    expect(formatAcceleratorLabel('CommandOrControl+Shift+N', true)).toBe('⌘ ⇧ N');
    expect(formatAcceleratorLabel('CommandOrControl+Shift+N', false)).toBe('Ctrl + Shift + N');
  });

  it('drains Android native quick-capture inbox and invokes tile/widget bridge methods with intact receiver', () => {
    const drainSpy = vi.fn(function (this: unknown) {
      expect(this).toBe(window.RollideaAndroid);
      return JSON.stringify([
        { title: '地铁灵感', contentMd: '写一个极简播客工具', createdAt: 1735600000000 },
        { title: '', contentMd: '' },
      ]);
    });
    const addTileSpy = vi.fn(function (this: unknown) {
      expect(this).toBe(window.RollideaAndroid);
      return true;
    });
    const pinWidgetSpy = vi.fn(function (this: unknown) {
      expect(this).toBe(window.RollideaAndroid);
      return true;
    });

    window.RollideaAndroid = {
      drainQuickCaptureInbox: drainSpy,
      requestAddQuickSettingsTile: addTileSpy,
      requestPinQuickCaptureWidget: pinWidgetSpy,
    };

    const items = drainAndroidQuickCaptureInbox();
    expect(items).toEqual([
      { title: '地铁灵感', contentMd: '写一个极简播客工具', createdAt: 1735600000000 },
    ]);
    expect(requestAddAndroidQuickSettingsTile()).toBe(true);
    expect(requestPinAndroidQuickCaptureWidget()).toBe(true);
  });
});
