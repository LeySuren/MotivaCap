import React, { useMemo } from 'react';
import {
  Check,
  ListFilter,
  Repeat,
  Shuffle,
  SlidersHorizontal,
  Sun,
  Timer,
} from 'lucide-react';
import { scopeToDeckKey } from '@/types';
import { useRollStore } from '@/store/useRollStore';
import {
  countValidTopicsInGroup,
  getActiveRollGroup,
  getActiveRollGroups,
  getCardIndex,
} from '@/core/treeRules';
import { hasAndroidKeepScreenOn } from '@/core/androidBridge';

const AUTO_ROLL_SECONDS_OPTIONS = [5, 8, 10, 15, 20, 30];

interface PlaybackOptionsPopoverProps {
  onClose: () => void;
}

export const PlaybackOptionsPopover: React.FC<PlaybackOptionsPopoverProps> = ({ onClose }) => {
  const cards = useRollStore((s) => s.cards);
  const scope = useRollStore((s) => s.scope);
  const rollGroups = useRollStore((s) => s.settings.rollGroups);
  const activeRollGroupId = useRollStore((s) => s.settings.activeRollGroupId);
  const autoRollSeconds = useRollStore((s) => s.settings.autoRollSeconds);
  const keepScreenOnDuringAutoRoll = useRollStore((s) => s.settings.keepScreenOnDuringAutoRoll);

  const setPlayMode = useRollStore((s) => s.setPlayMode);
  const setActiveRollGroup = useRollStore((s) => s.setActiveRollGroup);
  const updateSettings = useRollStore((s) => s.updateSettings);
  const setQueueModalOpen = useRollStore((s) => s.setQueueModalOpen);
  const notify = useRollStore((s) => s.notify);

  const activeGroup = useMemo(
    () => (scope.type === 'root' ? getActiveRollGroup(rollGroups, activeRollGroupId) : null),
    [scope.type, rollGroups, activeRollGroupId]
  );
  const activeGroups = useMemo(
    () => (scope.type === 'root' ? getActiveRollGroups(rollGroups) : []),
    [scope.type, rollGroups]
  );
  const deckKey = scopeToDeckKey(scope, activeGroup?.id ?? null);
  const playMode = useRollStore((s) => s.playStates[deckKey]?.playMode ?? 'shuffle');

  const totalTopicCount = useMemo(
    () => (scope.type === 'root' ? getCardIndex(cards).layer1Cards.length : 0),
    [cards, scope.type]
  );

  const groupCountsById = useMemo(() => {
    const map = new Map<string, number>();
    if (scope.type !== 'root') return map;
    for (let i = 0; i < activeGroups.length; i += 1) {
      const g = activeGroups[i];
      map.set(g.id, countValidTopicsInGroup(cards, g));
    }
    return map;
  }, [cards, scope.type, activeGroups]);

  const supportsAndroidKeepScreenOn = hasAndroidKeepScreenOn();

  return (
    <div
      className="mc-zoom-in absolute top-full right-0 z-40 mt-2 w-64 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-3 shadow-2xl"
      data-testid="playback-options-popover"
    >
      {/* Theme-Flow Named Focus Groups Quick Switcher */}
      {scope.type === 'root' && (
        <>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)]">
                <ListFilter className="h-3 w-3 text-[var(--accent)]" />
                队列分组
              </span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  setQueueModalOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)]"
                data-testid="open-roll-queue-btn"
              >
                <SlidersHorizontal className="h-3 w-3" />
                {activeGroups.length > 0 ? '管理分组' : '新建分组'}
              </button>
            </div>

            <div className="roll-scroll max-h-40 space-y-1 overflow-y-auto">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  void setActiveRollGroup(null);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                  activeGroup === null
                    ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-soft-text)]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]'
                }`}
                data-testid="quick-group-all"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Check
                    className={`h-3.5 w-3.5 shrink-0 ${
                      activeGroup === null ? 'text-[var(--accent)]' : 'opacity-0'
                    }`}
                  />
                  <span className="truncate">全部</span>
                </span>
                <span className="shrink-0 text-[10.5px] tabular-nums opacity-70">
                  {totalTopicCount}
                </span>
              </button>

              {activeGroups.map((group) => {
                const isCurrent = activeGroup?.id === group.id;
                const validCount = groupCountsById.get(group.id) ?? 0;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      void setActiveRollGroup(group.id);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                      isCurrent
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-soft-text)]'
                        : 'text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]'
                    }`}
                    data-testid={`quick-group-${group.id}`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Check
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isCurrent ? 'text-[var(--accent)]' : 'opacity-0'
                        }`}
                      />
                      <span className="truncate">{group.name}</span>
                    </span>
                    <span className="shrink-0 text-[10.5px] tabular-nums opacity-70">
                      {validCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="my-2.5 h-px bg-[var(--border-subtle)]" />
        </>
      )}

      {/* Play Order */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold text-[var(--text-muted)]">播放顺序</div>
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-1">
          <button
            type="button"
            onClick={() => setPlayMode('shuffle')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors ${
              playMode === 'shuffle'
                ? 'bg-[var(--bg-pill-active)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
            data-testid="playmode-shuffle-btn"
          >
            <Shuffle className="h-3.5 w-3.5" />
            乱序
          </button>
          <button
            type="button"
            onClick={() => setPlayMode('sequential')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors ${
              playMode === 'sequential'
                ? 'bg-[var(--bg-pill-active)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
            data-testid="playmode-sequential-btn"
          >
            <Repeat className="h-3.5 w-3.5" />
            顺序
          </button>
        </div>
      </div>

      {/* Auto-Roll Interval */}
      <div className="mt-3 space-y-1.5">
        <div className="flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)]">
          <Timer className="h-3 w-3 text-[var(--accent)]" />
          自动轮播间隔
        </div>
        <div className="grid grid-cols-3 gap-1">
          {AUTO_ROLL_SECONDS_OPTIONS.map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => void updateSettings({ autoRollSeconds: sec })}
              className={`rounded-lg border py-1 text-[11px] font-medium transition-colors ${
                autoRollSeconds === sec
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
              }`}
            >
              {sec} 秒
            </button>
          ))}
        </div>
      </div>

      {/* Android-only Keep Screen On during Auto-Roll */}
      {supportsAndroidKeepScreenOn && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 py-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-[11.5px] font-semibold text-[var(--text-primary)]">
              <Sun className="h-3 w-3 shrink-0 text-[var(--accent)]" />
              <span>轮播时保持常亮</span>
            </div>
            <p className="mt-0.5 text-[10px] leading-snug text-[var(--text-muted)]">
              暂停或切后台自动恢复熄屏
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={keepScreenOnDuringAutoRoll}
            aria-label="自动轮播时保持屏幕常亮"
            onClick={() => {
              const next = !keepScreenOnDuringAutoRoll;
              void updateSettings({ keepScreenOnDuringAutoRoll: next });
              notify(next ? '已开启自动轮播常亮' : '已关闭自动轮播常亮', 'info');
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              keepScreenOnDuringAutoRoll
                ? 'bg-[var(--accent)]'
                : 'bg-[var(--border-strong)]'
            }`}
            data-testid="android-keep-screen-on-switch"
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full shadow-xs transition-transform ${
                keepScreenOnDuringAutoRoll
                  ? 'translate-x-4.5 bg-[var(--accent-fg)]'
                  : 'translate-x-1 bg-[var(--bg-card)]'
              }`}
            />
          </button>
        </div>
      )}
    </div>
  );
};

export default PlaybackOptionsPopover;
