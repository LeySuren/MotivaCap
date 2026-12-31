import React, { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Layers,
  ListFilter,
  Lock,
  Menu,
  PanelLeft,
  Pause,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Tag as TagIcon,
  Unlock,
} from 'lucide-react';
import { scopeToDeckKey } from '@/types';
import { useRollStore } from '@/store/useRollStore';
import {
  countValidTopicsInGroup,
  getActiveRollGroup,
  getActiveRollGroups,
  getAllTags,
  getCardIndex,
  getScopedCards,
} from '@/core/treeRules';
import { isWebDavConfigured } from '@/core/webdavConfig';
import { hasAndroidKeepScreenOn } from '@/core/androidBridge';
import { preloadThinkingCanvas } from '@/core/preloaders';
import { getCardZoneMap, getZoneCssVar } from '@/core/zoneColors';

const LazyPlaybackOptionsPopover = lazy(() => import('./PlaybackOptionsPopover'));

const MasonryGridIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 24 24"
    className={className}
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3.5" y="3" width="7" height="9.25" rx="2.5" />
    <rect x="3.5" y="14.75" width="7" height="6.25" rx="2.5" />
    <rect x="13.5" y="3" width="7" height="6.25" rx="2.5" />
    <rect x="13.5" y="11.75" width="7" height="9.25" rx="2.5" />
  </svg>
);

const ThinkingCanvasIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 24 24"
    className={className}
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="4" width="6.5" height="5.5" rx="1.6" />
    <rect x="14.5" y="4" width="6.5" height="5.5" rx="1.6" />
    <rect x="8.75" y="14.5" width="6.5" height="5.5" rx="1.6" />
    <path d="M9.5 6.75h5M6.25 9.5v2.25c0 1.1.9 2 2 2H12v.75M17.75 9.5v2.25c0 1.1-.9 2-2 2H12" />
  </svg>
);

const CanvasFilterPopover: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const cards = useRollStore((s) => s.cards);
  const canvasPositions = useRollStore((s) => s.canvasPositions);
  const canvasZones = useRollStore((s) => s.canvasZones);
  const rollGroups = useRollStore((s) => s.settings.rollGroups);
  const canvasFilter = useRollStore((s) => s.canvasFilter);
  const setCanvasFilter = useRollStore((s) => s.setCanvasFilter);
  const setQueueModalOpen = useRollStore((s) => s.setQueueModalOpen);

  const activeZones = useMemo(
    () => canvasZones.filter((z) => z.deletedAt === null),
    [canvasZones]
  );
  const zoneCardCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    const activeCardIds = new Set(getCardIndex(cards).activeCards.map((c) => c.id));
    const cardZoneMap = getCardZoneMap(canvasPositions, canvasZones);
    for (const [cardId, zone] of cardZoneMap.entries()) {
      if (!activeCardIds.has(cardId)) continue;
      counts.set(zone.id, (counts.get(zone.id) ?? 0) + 1);
    }
    return counts;
  }, [cards, canvasPositions, canvasZones]);

  const activeGroups = useMemo(() => getActiveRollGroups(rollGroups), [rollGroups]);
  const allTags = useMemo(() => getAllTags(cards).slice(0, 12), [cards]);

  return (
    <div
      className="mc-zoom-in absolute top-full right-0 z-40 mt-2 w-64 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-2.5 shadow-2xl"
      data-testid="canvas-filter-popover"
    >
      <div className="mb-1.5 flex items-center justify-between px-2">
        <span className="text-[11px] font-semibold text-[var(--text-muted)]">
          聚光灯聚焦筛选
        </span>
        <button
          type="button"
          onClick={() => {
            onClose();
            setQueueModalOpen(true);
          }}
          className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)]"
          data-testid="canvas-manage-groups-btn"
        >
          <SlidersHorizontal className="h-3 w-3" />
          {activeGroups.length > 0 ? '管理分组' : '新建分组'}
        </button>
      </div>
      <div className="roll-scroll max-h-72 space-y-1 overflow-y-auto">
        <button
          type="button"
          onClick={() => {
            setCanvasFilter({ type: 'none' });
            onClose();
          }}
          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
            canvasFilter.type === 'none'
              ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-soft-text)]'
              : 'text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]'
          }`}
          data-testid="canvas-filter-none"
        >
          <span className="flex items-center gap-1.5">
            <Check
              className={`h-3.5 w-3.5 ${
                canvasFilter.type === 'none' ? 'text-[var(--accent)]' : 'opacity-0'
              }`}
            />
            显示全部
          </span>
        </button>

        {activeZones.length > 0 && (
          <>
            <div className="px-2 pt-2 pb-0.5 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              思考分区
            </div>
            {activeZones.map((z) => {
              const selected = canvasFilter.type === 'zone' && canvasFilter.zoneId === z.id;
              const zoneVar = getZoneCssVar(z.tone);
              return (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => {
                    setCanvasFilter(
                      selected ? { type: 'none' } : { type: 'zone', zoneId: z.id }
                    );
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                    selected
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-soft-text)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]'
                  }`}
                  data-testid={`canvas-filter-zone-${z.id}`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Check
                      className={`h-3.5 w-3.5 shrink-0 ${
                        selected ? 'text-[var(--accent)]' : 'opacity-0'
                      }`}
                    />
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: zoneVar }}
                    />
                    <span className="truncate">{z.title}</span>
                  </span>
                  <span className="shrink-0 text-[10.5px] tabular-nums opacity-70">
                    {zoneCardCountMap.get(z.id) ?? 0}
                  </span>
                </button>
              );
            })}
          </>
        )}

        {activeGroups.length > 0 && (
          <>
            <div className="px-2 pt-2 pb-0.5 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              自定义分组
            </div>
            {activeGroups.map((g) => {
              const selected = canvasFilter.type === 'group' && canvasFilter.groupId === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setCanvasFilter({ type: 'group', groupId: g.id });
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                    selected
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-soft-text)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]'
                  }`}
                  data-testid={`canvas-filter-group-${g.id}`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Check
                      className={`h-3.5 w-3.5 shrink-0 ${
                        selected ? 'text-[var(--accent)]' : 'opacity-0'
                      }`}
                    />
                    <span className="truncate">{g.name}</span>
                  </span>
                  <span className="shrink-0 text-[10.5px] tabular-nums opacity-70">
                    {countValidTopicsInGroup(cards, g)}
                  </span>
                </button>
              );
            })}
          </>
        )}

        {allTags.length > 0 && (
          <>
            <div className="px-2 pt-2 pb-0.5 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              标签聚焦
            </div>
            <div className="flex flex-wrap gap-1 px-1.5 py-1">
              {allTags.map((t) => {
                const selected = canvasFilter.type === 'tag' && canvasFilter.tagName === t.name;
                return (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => {
                      setCanvasFilter(
                        selected ? { type: 'none' } : { type: 'tag', tagName: t.name }
                      );
                      onClose();
                    }}
                    className={`inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-soft-text)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                    data-testid={`canvas-filter-tag-${t.name}`}
                  >
                    <span>#{t.name}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

const FeedTopBarInner: React.FC = () => {
  const scope = useRollStore((s) => s.scope);
  const linkTrailLength = useRollStore((s) => s.linkTrail.length);
  const prevTrailCardTitle = useRollStore((s) => {
    if (s.linkTrail.length === 0) return null;
    const prevId = s.linkTrail[s.linkTrail.length - 1];
    return getCardIndex(s.cards).activeById.get(prevId)?.title ?? null;
  });

  const activeGroupId = useRollStore((s) =>
    s.scope.type === 'root'
      ? (getActiveRollGroup(s.settings.rollGroups, s.settings.activeRollGroupId)?.id ?? null)
      : null
  );
  const activeGroupName = useRollStore((s) =>
    s.scope.type === 'root'
      ? (getActiveRollGroup(s.settings.rollGroups, s.settings.activeRollGroupId)?.name ?? null)
      : null
  );
  const canvasFilterLabel = useRollStore((s) => {
    if (s.scope.type !== 'canvas') return null;
    if (s.canvasFilter.type === 'zone') {
      const targetId = s.canvasFilter.zoneId;
      const z = s.canvasZones.find(
        (item) => item.id === targetId && item.deletedAt === null
      );
      return z?.title ?? null;
    }
    if (s.canvasFilter.type === 'group') {
      return (
        getActiveRollGroup(s.settings.rollGroups, s.canvasFilter.groupId)?.name ?? null
      );
    }
    if (s.canvasFilter.type === 'tag') {
      return `#${s.canvasFilter.tagName}`;
    }
    return null;
  });
  const canvasFilterZoneColor = useRollStore((s) => {
    if (s.scope.type !== 'canvas' || s.canvasFilter.type !== 'zone') return null;
    const targetId = s.canvasFilter.zoneId;
    const z = s.canvasZones.find(
      (item) => item.id === targetId && item.deletedAt === null
    );
    return z ? getZoneCssVar(z.tone) : null;
  });
  const canvasLocked = useRollStore((s) => s.canvasLocked);
  const contextualCount = useRollStore((s) =>
    s.scope.type === 'tag' ? getScopedCards(s.cards, s.scope).length : 0
  );

  const autoRollEnabled = useRollStore((s) => s.settings.autoRollEnabled);
  const keepScreenOnDuringAutoRoll = useRollStore((s) => s.settings.keepScreenOnDuringAutoRoll);
  const sidebarCollapsed = useRollStore((s) => s.settings.sidebarCollapsed);
  const showSyncErrorBadge = useRollStore(
    (s) => isWebDavConfigured(s.settings.webdav) && s.syncStatus === 'error'
  );

  const setScope = useRollStore((s) => s.setScope);
  const exitToParentScope = useRollStore((s) => s.exitToParentScope);
  const popLinkTrail = useRollStore((s) => s.popLinkTrail);
  const clearLinkTrail = useRollStore((s) => s.clearLinkTrail);
  const reshuffleCurrentDeck = useRollStore((s) => s.reshuffleCurrentDeck);
  const toggleAutoRoll = useRollStore((s) => s.toggleAutoRoll);
  const toggleCanvasLocked = useRollStore((s) => s.toggleCanvasLocked);
  const updateSettings = useRollStore((s) => s.updateSettings);
  const setMobileOutlineOpen = useRollStore((s) => s.setMobileOutlineOpen);

  const [reshuffling, setReshuffling] = useState(false);
  const [playbackMenuOpen, setPlaybackMenuOpen] = useState(false);
  const [canvasFilterOpen, setCanvasFilterOpen] = useState(false);
  const rightMenuRef = useRef<HTMLDivElement | null>(null);
  const reshuffleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const deckKey = scopeToDeckKey(scope, activeGroupId);
  const isMasonryScope = scope.type === 'all' || scope.type === 'tag';
  const isCanvasScope = scope.type === 'canvas';

  useEffect(() => {
    setPlaybackMenuOpen(false);
    setCanvasFilterOpen(false);
  }, [deckKey]);

  useEffect(() => {
    return () => {
      if (reshuffleTimerRef.current) {
        clearTimeout(reshuffleTimerRef.current);
        reshuffleTimerRef.current = null;
      }
    };
  }, []);

  const anyMenuOpen = playbackMenuOpen || canvasFilterOpen;
  useEffect(() => {
    if (!anyMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rightMenuRef.current && !rightMenuRef.current.contains(e.target as Node)) {
        setPlaybackMenuOpen(false);
        setCanvasFilterOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPlaybackMenuOpen(false);
        setCanvasFilterOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [anyMenuOpen]);

  const handleClosePlaybackMenu = useCallback(() => setPlaybackMenuOpen(false), []);
  const handleCloseCanvasFilter = useCallback(() => setCanvasFilterOpen(false), []);

  const handleReshuffleClick = useCallback(() => {
    reshuffleCurrentDeck();
    setReshuffling(true);
    window.dispatchEvent(new CustomEvent('motivacap:masonry-refresh'));
    if (reshuffleTimerRef.current) {
      clearTimeout(reshuffleTimerRef.current);
    }
    reshuffleTimerRef.current = setTimeout(() => {
      reshuffleTimerRef.current = null;
      setReshuffling(false);
    }, 480);
  }, [reshuffleCurrentDeck]);

  const androidKeepAwakeActive =
    hasAndroidKeepScreenOn() &&
    scope.type === 'root' &&
    autoRollEnabled &&
    keepScreenOnDuringAutoRoll;

  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-2.5 pt-2.5 pb-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:px-5 sm:pt-3.5">
      <div className="pointer-events-none flex min-w-0 flex-1 items-center gap-1.5 sm:contents">
        {/* Left Anchor: Directory / Sidebar Toggle */}
        <div className="pointer-events-auto flex shrink-0 items-center justify-start sm:min-w-0">
          <button
            type="button"
            title={showSyncErrorBadge ? '打开目录与设置（WebDAV 同步出错）' : '打开目录与设置'}
            onClick={() => setMobileOutlineOpen(true)}
            className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-primary)] shadow-xs transition-colors hover:bg-[var(--bg-control-hover)] sm:h-9 sm:w-9 lg:hidden"
            data-testid="mobile-outline-btn"
          >
            <Menu className="h-4 w-4" />
            {showSyncErrorBadge && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-canvas)]"
                style={{ backgroundColor: 'var(--danger-text)' }}
              />
            )}
          </button>

          <button
            type="button"
            title="折叠/展开左侧目录 (Cmd+\)"
            onClick={() => void updateSettings({ sidebarCollapsed: !sidebarCollapsed })}
            className="relative hidden h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] shadow-xs transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] lg:flex"
            data-testid="desktop-sidebar-toggle"
          >
            <PanelLeft className="h-4 w-4" />
            {sidebarCollapsed && showSyncErrorBadge && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-canvas)]"
                style={{ backgroundColor: 'var(--danger-text)' }}
              />
            )}
          </button>
        </div>

        {/* Center Anchor: 3-Icon Scope Switcher or Contextual Roaming / Tag Back Pill */}
        <div className="pointer-events-auto flex min-w-0 items-center sm:justify-center">
          {scope.type === 'root' && linkTrailLength > 0 ? (
            <button
              type="button"
              onClick={popLinkTrail}
              onContextMenu={(e) => {
                e.preventDefault();
                clearLinkTrail();
              }}
              title="点击返回上一张关联卡片（右键直接回到起点）"
              className="flex max-w-[180px] items-center gap-1.5 rounded-full border border-[var(--accent-soft-border)] bg-[var(--bg-control)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-xs transition-[border-color,scale] duration-150 hover:border-[var(--accent)] active:scale-95 sm:max-w-[300px]"
              data-testid="roam-back-btn"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <span className="truncate">
                {prevTrailCardTitle ? `返回「${prevTrailCardTitle}」` : '返回上一张'}
              </span>
              {linkTrailLength > 1 && (
                <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[var(--accent-soft-text)]">
                  {linkTrailLength}
                </span>
              )}
            </button>
          ) : scope.type === 'tag' ? (
            <button
              type="button"
              onClick={exitToParentScope}
              className="flex max-w-full items-center gap-1 rounded-full border border-[var(--accent-soft-border)] bg-[var(--bg-control)] px-3 py-1.5 text-xs font-medium text-[var(--accent-soft-text)] shadow-xs transition-[border-color,scale] duration-150 hover:border-[var(--accent)] active:scale-95 sm:max-w-[260px]"
              data-testid="exit-tag-btn"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <TagIcon className="h-3 w-3 shrink-0" />
              <span className="truncate">#{scope.tagName}</span>
              <span className="shrink-0 text-[10px] opacity-75">({contextualCount})</span>
            </button>
          ) : (
            <div
              className="flex shrink-0 items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-0.5 shadow-xs"
              role="tablist"
              aria-label="切换浏览模式"
            >
              <button
                type="button"
                role="tab"
                aria-selected={scope.type === 'root'}
                aria-label="单卡流"
                title="单卡流"
                onClick={() => setScope({ type: 'root' })}
                className={`flex h-7 w-[34px] items-center justify-center rounded-full transition-colors sm:w-10 ${
                  scope.type === 'root'
                    ? 'bg-[var(--bg-pill-active)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
                data-testid="scope-root-btn"
              >
                <Layers className="h-4 w-4 shrink-0" />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope.type === 'all'}
                aria-label="全库混刷"
                title="全库混刷"
                onClick={() => setScope({ type: 'all' })}
                className={`flex h-7 w-[34px] items-center justify-center rounded-full transition-colors sm:w-10 ${
                  scope.type === 'all'
                    ? 'bg-[var(--bg-pill-active)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
                data-testid="scope-all-btn"
              >
                <MasonryGridIcon className="h-4 w-4 shrink-0" />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope.type === 'canvas'}
                aria-label="思考画布"
                title="思考画布（Milanote 关系白板）"
                onPointerEnter={preloadThinkingCanvas}
                onPointerDown={preloadThinkingCanvas}
                onClick={() => setScope({ type: 'canvas' })}
                className={`flex h-7 w-[34px] items-center justify-center rounded-full transition-colors sm:w-10 ${
                  scope.type === 'canvas'
                    ? 'bg-[var(--bg-pill-active)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
                data-testid="scope-canvas-btn"
              >
                <ThinkingCanvasIcon className="h-4 w-4 shrink-0" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right Anchor: Context-Minimal Control */}
      <div
        ref={rightMenuRef}
        className="pointer-events-auto relative flex shrink-0 items-center justify-end gap-1.5 sm:min-w-0"
      >
        {isCanvasScope ? (
          <>
            <button
              type="button"
              title={
                canvasLocked
                  ? '当前锁定浏览（点击解锁以拖动卡片和连线）'
                  : '当前已解锁编辑（点击锁定防止误触）'
              }
              aria-pressed={!canvasLocked}
              onClick={toggleCanvasLocked}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border shadow-xs transition-colors active:scale-95 sm:h-9 sm:w-9 ${
                canvasLocked
                  ? 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  : 'border-[var(--accent-soft-border)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
              }`}
              data-testid="canvas-lock-toggle-btn"
            >
              {canvasLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              title="按思考分区、分组或标签聚光灯聚焦画布"
              aria-expanded={canvasFilterOpen}
              onClick={() => setCanvasFilterOpen((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium shadow-xs transition-colors active:scale-95 sm:h-9 sm:px-3 ${
                canvasFilterLabel
                  ? 'border-[var(--accent-soft-border)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              data-testid="canvas-filter-btn"
            >
              {canvasFilterZoneColor ? (
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: canvasFilterZoneColor }}
                />
              ) : (
                <ListFilter className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="max-w-[78px] truncate sm:max-w-[116px]">
                {canvasFilterLabel ?? '筛选'}
              </span>
              <ChevronDown
                className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                  canvasFilterOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {canvasFilterOpen && <CanvasFilterPopover onClose={handleCloseCanvasFilter} />}
          </>
        ) : isMasonryScope ? (
          <button
            type="button"
            title="换一批顺序"
            onClick={handleReshuffleClick}
            className="hidden h-9 w-9 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] shadow-xs transition-[color,border-color,scale] duration-150 hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-95 sm:flex"
            data-testid="masonry-reshuffle-btn"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${reshuffling ? 'animate-spin text-[var(--accent)]' : ''}`} />
          </button>
        ) : (
          <div className="relative">
            <div
              className={`inline-flex items-center rounded-full border shadow-xs transition-colors ${
                autoRollEnabled
                  ? 'border-[var(--accent-soft-border)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
                  : activeGroupName
                    ? 'border-[var(--accent-soft-border)] bg-[var(--bg-control)] text-[var(--text-secondary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)]'
              }`}
            >
              <button
                type="button"
                title={
                  autoRollEnabled
                    ? androidKeepAwakeActive
                      ? '暂停自动轮播（保持常亮中）'
                      : '暂停自动轮播 (Space)'
                    : '开启自动轮播 (Space)'
                }
                onClick={toggleAutoRoll}
                className="relative flex h-8 items-center justify-center gap-1 rounded-l-full pr-1.5 pl-2.5 text-xs font-medium transition-opacity hover:opacity-85 active:scale-95 sm:h-9 sm:pr-2 sm:pl-3"
                data-testid="autoroll-toggle-btn"
              >
                {autoRollEnabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {androidKeepAwakeActive && (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
                  />
                )}
              </button>

              <span
                aria-hidden="true"
                className="h-3.5 w-px bg-[var(--border-subtle)] opacity-75"
              />

              <button
                type="button"
                title={
                  activeGroupName
                    ? `当前分组「${activeGroupName}」（点击切换分组或播放设置）`
                    : '切换队列分组与播放设置'
                }
                aria-expanded={playbackMenuOpen}
                onClick={() => setPlaybackMenuOpen((v) => !v)}
                className={`relative flex h-8 items-center justify-center gap-1 rounded-r-full transition-colors hover:text-[var(--text-primary)] active:scale-95 sm:h-9 ${
                  activeGroupName ? 'pr-2 pl-2 sm:pr-2.5 sm:pl-2.5' : 'pr-2 pl-1.5 sm:pr-2.5 sm:pl-2'
                }`}
                data-testid="playback-options-btn"
              >
                {activeGroupName && (
                  <span
                    className="max-w-[78px] truncate text-[11px] font-semibold text-[var(--accent-soft-text)] sm:max-w-[116px]"
                    data-testid="active-roll-group-label"
                  >
                    {activeGroupName}
                  </span>
                )}
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
                    playbackMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </div>

            {playbackMenuOpen && (
              <Suspense fallback={null}>
                <LazyPlaybackOptionsPopover onClose={handleClosePlaybackMenu} />
              </Suspense>
            )}
          </div>
        )}
      </div>
    </header>
  );
};

export const FeedTopBar = memo(FeedTopBarInner);
