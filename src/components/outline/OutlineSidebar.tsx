import React, { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { useRollStore } from '@/store/useRollStore';

const loadOutlineContent = () =>
  import('./OutlineContent').then((m) => ({ default: m.OutlineContent }));

const OutlineContent = lazy(loadOutlineContent);

function useIsDesktopLg(): boolean {
  const [isLg, setIsLg] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsLg(e.matches);
    setIsLg(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isLg;
}

const SidebarFallback: React.FC = () => (
  <div className="flex h-full w-full items-center justify-center bg-[var(--bg-sidebar)] text-xs text-[var(--text-muted)]">
    正在加载目录…
  </div>
);

const OutlineSidebarInner: React.FC = () => {
  const sidebarCollapsed = useRollStore((s) => s.settings.sidebarCollapsed);
  const mobileOutlineOpen = useRollStore((s) => s.mobileOutlineOpen);
  const setMobileOutlineOpen = useRollStore((s) => s.setMobileOutlineOpen);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isDesktopLg = useIsDesktopLg();

  // Idle-prewarm OutlineContent chunk on mobile after first paint so opening the drawer feels instant
  useEffect(() => {
    if (isDesktopLg) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(() => void loadOutlineContent(), { timeout: 2000 });
      return () => win.cancelIdleCallback?.(idleId);
    }
    const timer = window.setTimeout(() => void loadOutlineContent(), 1200);
    return () => window.clearTimeout(timer);
  }, [isDesktopLg]);

  return (
    <>
      {isDesktopLg && (
        <aside
          className={`h-full shrink-0 border-r border-[var(--border-subtle)] transition-[width] duration-200 ${
            sidebarCollapsed ? 'w-0 overflow-hidden border-r-0' : 'w-[272px]'
          }`}
        >
          {!sidebarCollapsed && (
            <div className="h-full w-[272px]">
              <Suspense fallback={<SidebarFallback />}>
                <OutlineContent searchInputRef={searchInputRef} />
              </Suspense>
            </div>
          )}
        </aside>
      )}

      {!isDesktopLg && mobileOutlineOpen && (
        <div
          className="mc-fade-in fixed inset-0 z-40 flex sm:backdrop-blur-xs"
          style={{ backgroundColor: 'var(--bg-overlay)' }}
          onClick={() => setMobileOutlineOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="mc-drawer-in h-full w-[82vw] max-w-[340px] border-r border-[var(--border-subtle)] shadow-2xl"
          >
            <Suspense fallback={<SidebarFallback />}>
              <OutlineContent onCloseMobile={() => setMobileOutlineOpen(false)} />
            </Suspense>
          </div>
        </div>
      )}
    </>
  );
};

export const OutlineSidebar = memo(OutlineSidebarInner);
