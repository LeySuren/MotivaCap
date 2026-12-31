import type { DeckScope } from '@/types';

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
