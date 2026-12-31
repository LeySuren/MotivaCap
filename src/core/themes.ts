import type { ThemeMode, ThemePalette } from '@/types';

export interface ThemePaletteMeta {
  id: ThemePalette;
  name: string;
  subtitle: string;
  light: {
    canvas: string;
    card: string;
    text: string;
    accent: string;
  };
  dark: {
    canvas: string;
    card: string;
    text: string;
    accent: string;
  };
}

export const THEME_PALETTES: ThemePaletteMeta[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    subtitle: '编辑部米白 / 终端炭黑 · 珊瑚陶橙',
    light: { canvas: '#F5F4EE', card: '#FAF9F5', text: '#141413', accent: '#D97757' },
    dark: { canvas: '#191918', card: '#232220', text: '#ECEAE4', accent: '#E07D5A' },
  },
  {
    id: 'sepia-cafe',
    name: '咖啡馆羊皮纸',
    subtitle: '滤蓝光羊皮纸 / 深烘焙可可 · 焦糖棕',
    light: { canvas: '#EFE6D5', card: '#F8F1E3', text: '#3B2E25', accent: '#9A5B2C' },
    dark: { canvas: '#1A1512', card: '#241D18', text: '#EAE0D2', accent: '#D49562' },
  },
  {
    id: 'notion-minimal',
    name: '纸感极简',
    subtitle: '低饱和纸白 / 纯石墨黑 · 单点绯红',
    light: { canvas: '#F7F7F5', card: '#FFFFFF', text: '#37352F', accent: '#D44C47' },
    dark: { canvas: '#191919', card: '#242424', text: '#E8E7E3', accent: '#E06C66' },
  },
  {
    id: 'linear-mono',
    name: '极简曜石',
    subtitle: '极纯白 / 深邃曜石黑 · 银灰高反差',
    light: { canvas: '#F6F6F7', card: '#FFFFFF', text: '#09090B', accent: '#18181B' },
    dark: { canvas: '#08090A', card: '#121316', text: '#FAFAFA', accent: '#FAFAFA' },
  },
  {
    id: 'eink-paper',
    name: '墨水屏纸墨',
    subtitle: '哑光石白纸面 / 柔和夜墨 · 零彩干扰',
    light: { canvas: '#EAE9E4', card: '#F6F5F0', text: '#151513', accent: '#242421' },
    dark: { canvas: '#121211', card: '#1B1B19', text: '#DFDDD6', accent: '#D4D2CA' },
  },
];

declare global {
  interface Window {
    RollideaAndroid?: {
      setSystemBars?: (bgHex: string, isLight: boolean) => void;
      setKeepScreenOn?: (enabled: boolean) => void;
      drainQuickCaptureInbox?: () => string;
      requestAddQuickSettingsTile?: () => boolean;
      requestPinQuickCaptureWidget?: () => boolean;
      openQuickCaptureDialog?: () => boolean;
    };
  }
}

export function resolveThemeMode(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

export function normalizeThemePalette(palette: string | undefined | null): ThemePalette {
  const found = THEME_PALETTES.find((p) => p.id === palette);
  return found ? found.id : THEME_PALETTES[0].id;
}

export function getPaletteMeta(palette: ThemePalette): ThemePaletteMeta {
  return THEME_PALETTES.find((p) => p.id === palette) ?? THEME_PALETTES[0];
}

export const THEME_BOOT_CACHE_KEY = 'motivacap.theme.v1';

export function applyThemeToDocument(palette: ThemePalette, mode: ThemeMode): 'light' | 'dark' {
  const resolved = resolveThemeMode(mode);
  if (typeof document === 'undefined') return resolved;

  const meta = getPaletteMeta(palette);
  const canvasHex = resolved === 'light' ? meta.light.canvas : meta.dark.canvas;

  const root = document.documentElement;
  root.setAttribute('data-theme', meta.id);
  root.setAttribute('data-mode', resolved);
  root.classList.toggle('dark', resolved === 'dark');

  // Mirror lightweight theme preference to localStorage so index.html can apply it before first paint
  try {
    localStorage.setItem(THEME_BOOT_CACHE_KEY, JSON.stringify({ palette: meta.id, mode }));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }

  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', canvasHex);
  }

  // Dynamically swap SVG favicon between Day (FLAT 3) and Night (FLAT 5) logos
  const iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (iconLink) {
    iconLink.href = resolved === 'dark' ? '/logo-dark.svg' : '/logo-light.svg';
  }

  // Sync Android native status bar & navigation bar colors and light/dark icons
  try {
    window.RollideaAndroid?.setSystemBars?.(canvasHex, resolved === 'light');
  } catch {
    // Ignore outside Android WebView
  }

  return resolved;
}
