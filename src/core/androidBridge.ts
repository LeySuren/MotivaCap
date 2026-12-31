import type { DeckScope, QuickCapturePayload } from '@/types';

/**
 * Safe helpers for Android WebView detection and calling @JavascriptInterface methods
 * on `window.RollideaAndroid`.
 *
 * IMPORTANT: Chromium's Android WebView (GinJavaBridge) requires methods on injected Java bridge
 * objects to be invoked directly on the bridge object (`bridge.method(...)`). Detaching a method
 * (`const fn = bridge.method; fn(...)`) loses `this` and throws `TypeError: Illegal invocation`.
 */

export function isAndroidApp(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    if (typeof window.RollideaAndroid === 'object' && window.RollideaAndroid !== null) {
      return true;
    }
    const isTauri = '__TAURI_INTERNALS__' in window;
    return isTauri && typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  } catch {
    return false;
  }
}

export function getDefaultHomeScope(): DeckScope {
  return isAndroidApp() ? { type: 'all' } : { type: 'root' };
}

export function hasAndroidKeepScreenOn(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.RollideaAndroid?.setKeepScreenOn === 'function'
    );
  } catch {
    return false;
  }
}

export function setAndroidKeepScreenOn(enabled: boolean): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const bridge = window.RollideaAndroid;
    if (!bridge || typeof bridge.setKeepScreenOn !== 'function') return false;
    bridge.setKeepScreenOn(enabled);
    return true;
  } catch {
    return false;
  }
}

/**
 * Atomically drains any cards captured offline via Android's native QuickCaptureActivity
 * (Control Center Quick Settings Tile or Flomo-style Home Widget).
 */
export function drainAndroidQuickCaptureInbox(): QuickCapturePayload[] {
  try {
    if (typeof window === 'undefined') return [];
    const bridge = window.RollideaAndroid;
    if (!bridge || typeof bridge.drainQuickCaptureInbox !== 'function') return [];
    const raw = bridge.drainQuickCaptureInbox();
    if (!raw || typeof raw !== 'string') return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const items: QuickCapturePayload[] = [];
    for (let i = 0; i < parsed.length; i += 1) {
      const entry = parsed[i] as Record<string, unknown> | null;
      if (!entry || typeof entry !== 'object') continue;
      const title = typeof entry.title === 'string' ? entry.title : '';
      const contentMd = typeof entry.contentMd === 'string' ? entry.contentMd : '';
      const createdAt =
        typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt)
          ? entry.createdAt
          : undefined;
      if (title.trim() || contentMd.trim()) {
        items.push({ title, contentMd, createdAt });
      }
    }
    return items;
  } catch {
    return [];
  }
}

export function hasAndroidQuickCaptureBridge(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.RollideaAndroid?.drainQuickCaptureInbox === 'function'
    );
  } catch {
    return false;
  }
}

export function requestAddAndroidQuickSettingsTile(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const bridge = window.RollideaAndroid;
    if (!bridge || typeof bridge.requestAddQuickSettingsTile !== 'function') return false;
    return Boolean(bridge.requestAddQuickSettingsTile());
  } catch {
    return false;
  }
}

export function requestPinAndroidQuickCaptureWidget(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const bridge = window.RollideaAndroid;
    if (!bridge || typeof bridge.requestPinQuickCaptureWidget !== 'function') return false;
    return Boolean(bridge.requestPinQuickCaptureWidget());
  } catch {
    return false;
  }
}

export function openAndroidQuickCaptureDialog(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const bridge = window.RollideaAndroid;
    if (!bridge || typeof bridge.openQuickCaptureDialog !== 'function') return false;
    return Boolean(bridge.openQuickCaptureDialog());
  } catch {
    return false;
  }
}
