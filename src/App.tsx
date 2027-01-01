import React, { lazy, memo, Suspense, useEffect, useState } from 'react';
import { FileUp } from 'lucide-react';
import { RollideaLogo } from '@/components/common/RollideaLogo';
import { scopeToDeckKey } from '@/types';
import { flushPendingPlaySaves, useRollStore } from '@/store/useRollStore';
import { getActiveRollGroup, getScopedCards } from '@/core/treeRules';
import { applyThemeToDocument } from '@/core/themes';
import {
  drainAndroidQuickCaptureInbox,
  getDefaultHomeScope,
  isAndroidApp,
  setAndroidKeepScreenOn,
} from '@/core/androidBridge';
import type { QuickCapturePayload } from '@/types';

const DEFAULT_DESKTOP_QUICK_CAPTURE_SHORTCUT = 'Alt+Shift+Space';
const DESKTOP_QUICK_CAPTURE_SUBMIT_EVENT = 'motivacap://quick-capture-submit';
import { isWebDavConfigured } from '@/core/webdavConfig';
import { loadThinkingCanvas } from '@/core/preloaders';
import { OutlineSidebar } from '@/components/outline/OutlineSidebar';
import { FeedTopBar } from '@/components/feed/FeedTopBar';
import { CardDocumentPane } from '@/components/document/CardDocumentPane';

const MARKDOWN_EXT_RE = /\.(md|markdown|mdown|mkd|txt)$/i;

function isMarkdownFile(name: string): boolean {
  return MARKDOWN_EXT_RE.test(name.trim());
}

function isDesktopTauri(): boolean {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return false;
  return !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

const loadRollFeed = () =>
  import('@/components/feed/RollFeed').then((m) => ({ default: m.RollFeed }));
const loadMasonryFeed = () =>
  import('@/components/feed/MasonryFeed').then((m) => ({ default: m.MasonryFeed }));

const RollFeed = lazy(loadRollFeed);
const MasonryFeed = lazy(loadMasonryFeed);
const ThinkingCanvas = lazy(loadThinkingCanvas);
const RollQueueModal = lazy(() =>
  import('@/components/feed/RollQueueModal').then((m) => ({ default: m.RollQueueModal }))
);
const ImageLightbox = lazy(() =>
  import('@/components/reader/ImageLightbox').then((m) => ({ default: m.ImageLightbox }))
);
const MarkdownImportModal = lazy(() =>
  import('@/components/editor/MarkdownImportModal').then((m) => ({
    default: m.MarkdownImportModal,
  }))
);
const CardLinkModal = lazy(() =>
  import('@/components/organize/CardLinkModal').then((m) => ({
    default: m.CardLinkModal,
  }))
);
const TrashModal = lazy(() =>
  import('@/components/outline/TrashModal').then((m) => ({ default: m.TrashModal }))
);
const BackupModal = lazy(() =>
  import('@/components/settings/BackupModal').then((m) => ({ default: m.BackupModal }))
);

/**
 * Defers chunk download and mounts a modal only while it is open (zero background subscriptions).
 */
const LazyOverlayMount: React.FC<{ active: boolean; children: React.ReactNode }> = ({
  active,
  children,
}) => {
  if (!active) return null;
  return <Suspense fallback={null}>{children}</Suspense>;
};

/**
 * Isolated overlay host: opening/closing any modal never re-renders App, Sidebar, TopBar, or Feed.
 */
const AppOverlays: React.FC = memo(() => {
  const lightboxOpen = useRollStore((s) => Boolean(s.lightboxUrl));
  const linkModalOpen = useRollStore((s) => s.linkModal.open);
  const queueModalOpen = useRollStore((s) => s.queueModalOpen);
  const markdownImportOpen = useRollStore((s) => s.markdownImport.open);
  const trashOpen = useRollStore((s) => s.trashOpen);
  const backupOpen = useRollStore((s) => s.backupOpen);

  return (
    <>
      <LazyOverlayMount active={lightboxOpen}>
        <ImageLightbox />
      </LazyOverlayMount>
      <LazyOverlayMount active={linkModalOpen}>
        <CardLinkModal />
      </LazyOverlayMount>
      <LazyOverlayMount active={queueModalOpen}>
        <RollQueueModal />
      </LazyOverlayMount>
      <LazyOverlayMount active={markdownImportOpen}>
        <MarkdownImportModal />
      </LazyOverlayMount>
      <LazyOverlayMount active={trashOpen}>
        <TrashModal />
      </LazyOverlayMount>
      <LazyOverlayMount active={backupOpen}>
        <BackupModal />
      </LazyOverlayMount>
    </>
  );
});

/**
 * Isolated Toast host: showing/dismissing notifications triggers ZERO App root re-renders.
 */
const AppToast: React.FC = memo(() => {
  const toast = useRollStore((s) => s.toast);
  const clearToast = useRollStore((s) => s.clearToast);

  if (!toast) return null;

  return (
    <div
      key={toast.id}
      className="mc-toast-in pointer-events-none fixed bottom-16 left-1/2 z-50 max-w-[92vw] -translate-x-1/2 sm:bottom-17"
    >
      <div
        className="pointer-events-auto flex items-center gap-2.5 rounded-full border px-4 py-2 text-xs font-medium shadow-xl"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor:
            toast.tone === 'error'
              ? 'var(--danger-border)'
              : toast.tone === 'success'
                ? 'var(--success-border)'
                : 'var(--border-strong)',
          color:
            toast.tone === 'error'
              ? 'var(--danger-text)'
              : toast.tone === 'success'
                ? 'var(--success-text)'
                : 'var(--text-primary)',
        }}
        data-testid="app-toast"
      >
        <span className="truncate">{toast.text}</span>
        {toast.action && (
          <button
            type="button"
            onClick={() => {
              const action = toast.action;
              clearToast();
              void action?.onClick();
            }}
            className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-soft-text)] transition hover:bg-[var(--accent-soft-hover)] active:scale-95"
            data-testid="toast-action-btn"
          >
            {toast.action.label}
          </button>
        )}
      </div>
    </div>
  );
});

export const App: React.FC = () => {
  const initialized = useRollStore((s) => s.initialized);
  const init = useRollStore((s) => s.init);
  const scope = useRollStore((s) => s.scope);
  const themePalette = useRollStore((s) => s.settings.themePalette);
  const themeMode = useRollStore((s) => s.settings.themeMode);
  const quickCaptureShortcut = useRollStore((s) => s.settings.quickCaptureShortcut);
  const closeToTray = useRollStore((s) => s.settings.closeToTray);
  const autoRollEnabled = useRollStore((s) => s.settings.autoRollEnabled);
  const canvasTourPlaying = useRollStore((s) => s.canvasTourPlaying);
  const keepScreenOnDuringAutoRoll = useRollStore((s) => s.settings.keepScreenOnDuringAutoRoll);
  const [draggingMd, setDraggingMd] = useState(false);

  const isMasonryScope = scope.type === 'all' || scope.type === 'tag';

  useEffect(() => {
    // Preload the active platform's default home view chunk in parallel with DB init()
    // so first paint never stalls behind a second post-SQLite Suspense waterfall
    const homeScope = getDefaultHomeScope();
    if (homeScope.type === 'all') {
      void loadMasonryFeed();
    } else {
      void loadRollFeed();
    }
    void init();
  }, [init]);

  // Idle-prewarm the secondary home view chunk after first paint so switching via top bar is 0ms instant
  useEffect(() => {
    if (!initialized) return;
    const prewarmSecondaryView = () => {
      const homeScope = getDefaultHomeScope();
      if (homeScope.type === 'all') {
        void loadRollFeed();
      } else {
        void loadMasonryFeed();
      }
    };
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(prewarmSecondaryView, { timeout: 1800 });
      return () => win.cancelIdleCallback?.(idleId);
    }
    const timer = window.setTimeout(prewarmSecondaryView, 900);
    return () => window.clearTimeout(timer);
  }, [initialized]);

  // Android-only: sync FLAG_KEEP_SCREEN_ON with Auto-Roll state (single-card feed only)
  useEffect(() => {
    const shouldKeepAwake =
      initialized &&
      keepScreenOnDuringAutoRoll &&
      ((scope.type === 'root' && autoRollEnabled) ||
        (scope.type === 'canvas' && canvasTourPlaying));
    setAndroidKeepScreenOn(shouldKeepAwake);
    return () => {
      setAndroidKeepScreenOn(false);
    };
  }, [initialized, scope.type, autoRollEnabled, canvasTourPlaying, keepScreenOnDuringAutoRoll]);

  // Apply theme palette + Day/Night/System mode and listen to OS dark mode changes
  useEffect(() => {
    applyThemeToDocument(themePalette, themeMode);
    if (themeMode !== 'system' || typeof window.matchMedia !== 'function') return;

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyThemeToDocument(themePalette, 'system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [themePalette, themeMode]);

  // Desktop Tauri: sync user's Quick Capture global shortcut & close-to-tray preference with Rust
  useEffect(() => {
    if (!initialized || !isDesktopTauri()) return;
    const shortcut = quickCaptureShortcut || DEFAULT_DESKTOP_QUICK_CAPTURE_SHORTCUT;
    void import('@/core/desktopQuickCapture')
      .then(({ syncDesktopQuickCaptureShortcut }) => syncDesktopQuickCaptureShortcut(shortcut))
      .catch(() => {});
  }, [initialized, quickCaptureShortcut]);

  useEffect(() => {
    if (!initialized || !isDesktopTauri()) return;
    void import('@/core/desktopQuickCapture')
      .then(({ syncDesktopCloseToTray }) => syncDesktopCloseToTray(closeToTray ?? true))
      .catch(() => {});
  }, [initialized, closeToTray]);

  // Desktop Tauri: listen for submissions emitted by the borderless Quick Capture window
  useEffect(() => {
    if (!initialized || !isDesktopTauri()) return;
    let unlisten: (() => void) | null = null;
    let disposed = false;

    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<QuickCapturePayload>(DESKTOP_QUICK_CAPTURE_SUBMIT_EVENT, (event) => {
          const payload = event.payload;
          if (!payload) return;
          void useRollStore.getState().quickCaptureCards([payload]);
        })
      )
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [initialized]);

  // Android native: drain any cards captured offline via Control Center Tile or Home Widget
  useEffect(() => {
    if (!initialized || !isAndroidApp()) return;
    const drainNow = () => {
      const items = drainAndroidQuickCaptureInbox();
      if (items.length > 0) {
        void useRollStore.getState().quickCaptureCards(items);
      }
    };
    drainNow();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        drainNow();
      }
    };
    const onNativePing = () => drainNow();

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', drainNow);
    window.addEventListener('motivacap:android-inbox-updated', onNativePing);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', drainNow);
      window.removeEventListener('motivacap:android-inbox-updated', onNativePing);
    };
  }, [initialized]);

  // Auto-pull WebDAV sync when app returns to foreground (throttled >= 15s)
  useEffect(() => {
    let lastAutoPull = 0;
    const maybePull = () => {
      const state = useRollStore.getState();
      if (!state.initialized || !isWebDavConfigured(state.settings.webdav)) return;
      const now = Date.now();
      if (now - lastAutoPull < 15_000) return;
      lastAutoPull = now;
      void state.syncNow({ silent: true });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        maybePull();
      } else if (document.visibilityState === 'hidden') {
        flushPendingPlaySaves();
      }
    };

    const onPageHide = () => {
      flushPendingPlaySaves();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', maybePull);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', maybePull);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  // Global desktop keyboard navigation (macOS-friendly)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const state = useRollStore.getState();
      const target = e.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (state.settings.sidebarCollapsed) {
          void state.updateSettings({ sidebarCollapsed: false });
        }
        state.setMobileOutlineOpen(true);
        setTimeout(() => {
          document.getElementById('rollidea-global-search')?.focus();
        }, 60);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        state.openCreateEditor();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        if (state.readerCardId) {
          e.preventDefault();
          state.openEditEditor(state.readerCardId);
          return;
        }
        if (state.editor.open && state.editor.mode === 'edit' && state.editor.editingCardId) {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('motivacap:doc-pane-toggle-mode'));
          return;
        }
      }

      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        void state.updateSettings({ sidebarCollapsed: !state.settings.sidebarCollapsed });
        return;
      }

      if (e.key === 'Escape') {
        if (state.handleBackAction()) {
          e.preventDefault();
        }
        return;
      }

      if (
        isTyping ||
        state.editor.open ||
        state.linkModal.open ||
        state.queueModalOpen ||
        state.markdownImport.open ||
        state.trashOpen ||
        state.backupOpen ||
        state.readerCardId ||
        state.lightboxUrl
      ) {
        return;
      }

      // In canvas / masonry scopes, let native or canvas interactions handle Arrow keys & Space
      if (state.scope.type === 'canvas' || state.scope.type === 'all' || state.scope.type === 'tag') {
        if (e.key === 'ArrowLeft' && state.scope.type === 'tag') {
          e.preventDefault();
          state.setScope({ type: 'root' });
        }
        return;
      }

      const activeGroup =
        state.scope.type === 'root'
          ? getActiveRollGroup(state.settings.rollGroups, state.settings.activeRollGroupId)
          : null;
      const scoped = getScopedCards(state.cards, state.scope, activeGroup);
      const deckState = state.playStates[scopeToDeckKey(state.scope, activeGroup?.id ?? null)];
      const activeId = state.roamingCardId ?? deckState?.queue[deckState.cursor];
      const currentCard =
        (activeId ? state.cards.find((c) => c.id === activeId && c.deletedAt === null) : null) ??
        scoped[0] ??
        null;

      switch (e.key) {
        case 'ArrowDown':
        case 'j':
        case 'J':
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('rollidea:swipe', { detail: 1 }));
          break;
        case 'ArrowUp':
        case 'k':
        case 'K':
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('rollidea:swipe', { detail: -1 }));
          break;
        case 'ArrowLeft':
          if (state.linkTrail.length > 0) {
            e.preventDefault();
            state.popLinkTrail();
          }
          break;
        case 'o':
        case 'O':
          if (currentCard) {
            e.preventDefault();
            state.openReader(currentCard.id);
          }
          break;
        case 'e':
        case 'E':
          if (currentCard) {
            e.preventDefault();
            state.openEditEditor(currentCard.id);
          }
          break;
        case 'l':
        case 'L':
          if (currentCard) {
            e.preventDefault();
            state.openLinkModal(currentCard.id);
          }
          break;
        case ' ':
          e.preventDefault();
          state.toggleAutoRoll();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Android hardware/gesture back interception via History API sentinel
  useEffect(() => {
    const pushSentinel = () => {
      window.history.pushState({ rollideaSentinel: true }, '');
    };
    pushSentinel();

    const onPopState = () => {
      const handled = useRollStore.getState().handleBackAction();
      if (handled) {
        pushSentinel();
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Global Markdown file drag-and-drop (native Tauri webview on desktop + HTML5 fallback on Web; skipped on Android)
  useEffect(() => {
    if (!initialized || isAndroidApp()) return;

    if (isDesktopTauri()) {
      let unlisten: (() => void) | null = null;
      let disposed = false;

      void import('@tauri-apps/api/webview')
        .then(({ getCurrentWebview }) =>
          getCurrentWebview().onDragDropEvent(async (event) => {
            const payload = event.payload;
            if (payload.type === 'enter') {
              const hasMd = payload.paths.some((p) => isMarkdownFile(p));
              setDraggingMd(hasMd);
            } else if (payload.type === 'leave') {
              setDraggingMd(false);
            } else if (payload.type === 'drop') {
              setDraggingMd(false);
              const mdPaths = payload.paths.filter((p) => isMarkdownFile(p));
              if (mdPaths.length === 0) return;

              const { loadMarkdownDraftsFromPaths } = await import('@/core/markdownImport');
              const res = await loadMarkdownDraftsFromPaths(mdPaths);
              const state = useRollStore.getState();
              if (res.drafts.length > 0) {
                state.openMarkdownImportModal(res.drafts);
              }
              if (res.errors.length > 0) {
                state.notify(res.errors[0], 'error');
              }
            }
          })
        )
        .then((fn) => {
          if (disposed) {
            fn();
          } else {
            unlisten = fn;
          }
        })
        .catch(() => {
          // Ignore if drag-drop listener unavailable
        });

      return () => {
        disposed = true;
        unlisten?.();
      };
    }

    // Browser / Web preview HTML5 drag-and-drop fallback
    let dragDepth = 0;
    const hasFilePayload = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFilePayload(e)) return;
      if (useRollStore.getState().editor.open) return;
      e.preventDefault();
      dragDepth += 1;
      setDraggingMd(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFilePayload(e)) return;
      if (useRollStore.getState().editor.open) return;
      e.preventDefault();
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFilePayload(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        setDraggingMd(false);
      }
    };

    const onDrop = async (e: DragEvent) => {
      dragDepth = 0;
      setDraggingMd(false);
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      const mdFiles = Array.from(files).filter((f) => isMarkdownFile(f.name));
      if (mdFiles.length === 0) return;

      e.preventDefault();
      const { loadMarkdownDraftsFromBrowserFiles } = await import('@/core/markdownImport');
      const res = await loadMarkdownDraftsFromBrowserFiles(mdFiles);
      const state = useRollStore.getState();
      if (res.drafts.length > 0) {
        state.openMarkdownImportModal(res.drafts);
      }
      if (res.errors.length > 0) {
        state.notify(res.errors[0], 'error');
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [initialized]);

  if (!initialized) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-secondary)]">
        <RollideaLogo className="h-12 w-12 animate-pulse rounded-2xl shadow-md" />
        <p className="mt-3 text-xs tracking-wide text-[var(--text-muted)]">正在唤醒灵感卡组…</p>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <OutlineSidebar />

      <main
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
        style={{
          backgroundImage: 'radial-gradient(ellipse at top, var(--bg-stage-glow), transparent 58%)',
        }}
      >
        <FeedTopBar />
        <Suspense
          fallback={
            <div className="flex h-full w-full items-center justify-center text-xs text-[var(--text-muted)]">
              正在加载视图…
            </div>
          }
        >
          {scope.type === 'canvas' ? (
            <ThinkingCanvas />
          ) : isMasonryScope ? (
            <MasonryFeed />
          ) : (
            <RollFeed />
          )}
        </Suspense>
      </main>

      <CardDocumentPane />

      <AppOverlays />

      {/* Global Drag-and-Drop Overlay for Markdown Import */}
      {draggingMd && (
        <div
          className="mc-fade-in pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-6 sm:backdrop-blur-xs"
          style={{ backgroundColor: 'var(--bg-overlay)' }}
        >
          <div className="mc-sheet-in flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-[var(--accent)] bg-[var(--bg-card)] px-10 py-8 text-center shadow-2xl">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <FileUp className="h-6 w-6" />
            </div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              松开鼠标，导入 Markdown 卡片
            </div>
            <div className="text-xs text-[var(--text-muted)]">
              支持单个或多个 .md 文件，自动提取标题、标签与本地图片
            </div>
          </div>
        </div>
      )}

      {/* Theme-aware Toast Notification (isolated from App tree) */}
      <AppToast />
    </div>
  );
};

export default App;
