import type { QuickCapturePayload } from '@/types';

export const DEFAULT_QUICK_CAPTURE_SHORTCUT = 'Alt+Shift+Space';
export const EVENT_QUICK_CAPTURE_SUBMIT = 'motivacap://quick-capture-submit';
export const EVENT_QUICK_CAPTURE_FOCUS = 'motivacap://quick-capture-focus';

export function isDesktopTauriRuntime(): boolean {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return false;
  return !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

const MODIFIER_ONLY_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
]);

/**
 * Converts a browser KeyboardEvent (during shortcut recording in Settings) into a valid
 * Tauri global-shortcut accelerator string (e.g., `Alt+Shift+Space`, `CommandOrControl+Shift+N`).
 * Returns null if the pressed key is modifier-only or lacks at least one modifier key.
 */
export function keyboardEventToAccelerator(
  e: Pick<KeyboardEvent, 'code' | 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>
): string | null {
  if (MODIFIER_ONLY_CODES.has(e.code)) return null;
  if (e.key === 'Escape' || e.key === 'Tab') return null;

  const mods: string[] = [];
  if (e.metaKey || e.ctrlKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');

  // Require at least one modifier key so global shortcut never hijacks normal typing
  if (mods.length === 0) return null;

  let mainKey: string | null = null;
  if (e.code === 'Space') {
    mainKey = 'Space';
  } else if (/^Key[A-Z]$/.test(e.code)) {
    mainKey = e.code.slice(3);
  } else if (/^Digit[0-9]$/.test(e.code)) {
    mainKey = e.code.slice(5);
  } else if (/^F([1-9]|1[0-2])$/.test(e.code)) {
    mainKey = e.code;
  } else if (
    e.code === 'Minus' ||
    e.code === 'Equal' ||
    e.code === 'BracketLeft' ||
    e.code === 'BracketRight' ||
    e.code === 'Backslash' ||
    e.code === 'Semicolon' ||
    e.code === 'Quote' ||
    e.code === 'Comma' ||
    e.code === 'Period' ||
    e.code === 'Slash' ||
    e.code === 'Backquote'
  ) {
    mainKey = e.code;
  }

  if (!mainKey) return null;
  return [...mods, mainKey].join('+');
}

/**
 * Formats a Tauri accelerator string into friendly macOS / Windows display labels.
 */
export function formatAcceleratorLabel(accelerator: string, mac = isMacPlatform()): string {
  const parts = accelerator
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return '';

  return parts
    .map((part) => {
      switch (part) {
        case 'CommandOrControl':
        case 'CmdOrCtrl':
          return mac ? '⌘' : 'Ctrl';
        case 'Super':
        case 'Meta':
        case 'Command':
        case 'Cmd':
          return mac ? '⌘' : 'Win';
        case 'Control':
        case 'Ctrl':
          return mac ? '⌃' : 'Ctrl';
        case 'Alt':
        case 'Option':
          return mac ? '⌥' : 'Alt';
        case 'Shift':
          return mac ? '⇧' : 'Shift';
        case 'Space':
          return 'Space';
        default:
          return part;
      }
    })
    .join(mac ? ' ' : ' + ');
}

export async function syncDesktopQuickCaptureShortcut(shortcut: string): Promise<string> {
  if (!isDesktopTauriRuntime()) return shortcut;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('update_quick_capture_shortcut', { shortcut });
}

export async function syncDesktopCloseToTray(enabled: boolean): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke<void>('set_close_to_tray', { enabled });
}

export async function openDesktopQuickCaptureWindow(): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke<void>('show_quick_capture_window');
}

export async function hideDesktopQuickCaptureWindow(): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke<void>('hide_quick_capture_window');
}

export async function resizeDesktopQuickCaptureWindow(height: number): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke<void>('resize_quick_capture_window', { height });
}

export async function submitDesktopQuickCapture(payload: QuickCapturePayload): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke<void>('submit_quick_capture', { payload });
}
