import { afterEach, describe, expect, it } from 'vitest';
import {
  getDefaultHomeScope,
  hasAndroidKeepScreenOn,
  isAndroidApp,
  setAndroidKeepScreenOn,
} from '@/core/androidBridge';

describe('androidBridge', () => {
  afterEach(() => {
    delete window.RollideaAndroid;
  });

  it('returns false safely and defaults to root scope when RollideaAndroid is absent (macOS/Windows/Web)', () => {
    delete window.RollideaAndroid;
    expect(isAndroidApp()).toBe(false);
    expect(getDefaultHomeScope()).toEqual({ type: 'root' });
    expect(hasAndroidKeepScreenOn()).toBe(false);
    expect(setAndroidKeepScreenOn(true)).toBe(false);
    expect(setAndroidKeepScreenOn(false)).toBe(false);
  });

  it('defaults to all-cards masonry scope on Android APK when RollideaAndroid bridge is present', () => {
    window.RollideaAndroid = {};
    expect(isAndroidApp()).toBe(true);
    expect(getDefaultHomeScope()).toEqual({ type: 'all' });
  });

  it('invokes setKeepScreenOn with RollideaAndroid as `this` (strict GinJavaBridge receiver)', () => {
    const calls: boolean[] = [];
    const bridge = {
      setKeepScreenOn(this: unknown, enabled: boolean) {
        // Mimic Chromium Android WebView GinJavaBridgeObject receiver check
        if (this !== bridge) {
          throw new TypeError('Illegal invocation');
        }
        calls.push(enabled);
      },
    };
    window.RollideaAndroid = bridge;

    expect(hasAndroidKeepScreenOn()).toBe(true);
    expect(setAndroidKeepScreenOn(true)).toBe(true);
    expect(setAndroidKeepScreenOn(false)).toBe(true);
    expect(calls).toEqual([true, false]);
  });

  it('never throws if native bridge raises an unexpected error', () => {
    window.RollideaAndroid = {
      setKeepScreenOn() {
        throw new Error('Java object is gone');
      },
    };

    expect(() => setAndroidKeepScreenOn(true)).not.toThrow();
    expect(setAndroidKeepScreenOn(true)).toBe(false);
  });
});
