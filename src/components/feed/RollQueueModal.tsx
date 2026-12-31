import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  Edit3,
  Layers,
  Link2,
  ListFilter,
  Play,
  Plus,
  RotateCcw,
  Search,
  Shuffle,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useRollStore } from '@/store/useRollStore';
import {
  countValidTopicsInGroup,
  getActiveRollGroup,
  getActiveRollGroups,
  getCardIndex,
  getGraphIndex,
} from '@/core/treeRules';

export const RollQueueModal: React.FC = () => {
  const open = useRollStore((s) => s.queueModalOpen);
  const setQueueModalOpen = useRollStore((s) => s.setQueueModalOpen);
  const scope = useRollStore((s) => s.scope);
  const canvasFilter = useRollStore((s) => s.canvasFilter);
  const cards = useRollStore((s) => s.cards);
  const links = useRollStore((s) => s.links);
  const rollGroups = useRollStore((s) => s.settings.rollGroups);
  const activeRollGroupId = useRollStore((s) => s.settings.activeRollGroupId);

  const setActiveRollGroup = useRollStore((s) => s.setActiveRollGroup);
  const setCanvasFilter = useRollStore((s) => s.setCanvasFilter);
  const createRollGroup = useRollStore((s) => s.createRollGroup);
  const renameRollGroup = useRollStore((s) => s.renameRollGroup);
  const updateRollGroupTopics = useRollStore((s) => s.updateRollGroupTopics);
  const toggleTopicInRollGroup = useRollStore((s) => s.toggleTopicInRollGroup);
  const deleteRollGroup = useRollStore((s) => s.deleteRollGroup);

  const isCanvasScope = scope.type === 'canvas';
  const activeGroups = useMemo(() => getActiveRollGroups(rollGroups), [rollGroups]);
  const activePlayingGroup = useMemo(() => {
    if (isCanvasScope) {
      return canvasFilter.type === 'group'
        ? getActiveRollGroup(rollGroups, canvasFilter.groupId)
        : null;
    }
    return getActiveRollGroup(rollGroups, activeRollGroupId);
  }, [isCanvasScope, canvasFilter, rollGroups, activeRollGroupId]);

  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    () => activePlayingGroup?.id ?? activeGroups[0]?.id ?? null
  );
  const [creating, setCreating] = useState(() => activeGroups.length === 0);
  const [newGroupName, setNewGroupName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  // Sync selected group when modal opens or activeGroups changes (e.g. after deleting a group)
  useEffect(() => {
    if (!open) return;
    if (activeGroups.length === 0) {
      setSelectedGroupId(null);
      setCreating(true);
      setRenaming(false);
      setConfirmDelete(false);
      return;
    }
    if (!selectedGroupId || !activeGroups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(activePlayingGroup?.id ?? activeGroups[0].id);
      setRenaming(false);
      setConfirmDelete(false);
    }
  }, [open, activeGroups, activePlayingGroup?.id, selectedGroupId]);

  const selectedGroup = useMemo(
    () => activeGroups.find((g) => g.id === selectedGroupId) ?? null,
    [activeGroups, selectedGroupId]
  );

  const cardIndex = useMemo(() => getCardIndex(cards), [cards]);
  const graphIndex = useMemo(() => getGraphIndex(cards, links), [cards, links]);
  const layer1Topics = cardIndex.activeCards;

  const topicTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of layer1Topics) {
      for (const tag of t.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
      .map(([name]) => name);
  }, [layer1Topics]);

  const selectedTopicSet = useMemo(
    () => new Set(selectedGroup?.topicIds ?? []),
    [selectedGroup]
  );

  const groupCountsById = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < activeGroups.length; i += 1) {
      const g = activeGroups[i];
      map.set(g.id, countValidTopicsInGroup(cards, g));
    }
    return map;
  }, [cards, activeGroups]);

  const selectedValidCount = selectedGroup ? (groupCountsById.get(selectedGroup.id) ?? 0) : 0;

  const filteredTopics = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return layer1Topics.filter((topic) => {
      if (selectedTag && !topic.tags.includes(selectedTag)) return false;
      if (!q) return true;
      return (
        topic.title.toLowerCase().includes(q) ||
        topic.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [layer1Topics, deferredQuery, selectedTag]);

  const isFiltered = query.trim().length > 0 || selectedTag !== null;

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const created = await createRollGroup(newGroupName, []);
    if (!created) return;
    setNewGroupName('');
    setCreating(false);
    setRenaming(false);
    setConfirmDelete(false);
    setSelectedGroupId(created.id);
  };

  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroup) return;
    const ok = await renameRollGroup(selectedGroup.id, renameDraft);
    if (ok) {
      setRenaming(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (!selectedGroup) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    const idToDelete = selectedGroup.id;
    setConfirmDelete(false);
    setRenaming(false);
    await deleteRollGroup(idToDelete);
  };

  const handleSelectVisible = () => {
    if (!selectedGroup) return;
    const next = new Set(selectedGroup.topicIds);
    for (const t of filteredTopics) next.add(t.id);
    void updateRollGroupTopics(selectedGroup.id, Array.from(next));
  };

  const handleClearVisible = () => {
    if (!selectedGroup) return;
    const visibleIds = new Set(filteredTopics.map((t) => t.id));
    const next = selectedGroup.topicIds.filter((id) => !visibleIds.has(id));
    void updateRollGroupTopics(selectedGroup.id, next);
  };

  const handleInvertVisible = () => {
    if (!selectedGroup) return;
    const next = new Set(selectedGroup.topicIds);
    for (const t of filteredTopics) {
      if (next.has(t.id)) next.delete(t.id);
      else next.add(t.id);
    }
    void updateRollGroupTopics(selectedGroup.id, Array.from(next));
  };

  if (!open) return null;

  return (
    <div
      className="mc-fade-in fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-5 sm:backdrop-blur-xs"
      style={{ backgroundColor: 'var(--bg-overlay)' }}
      onClick={() => setQueueModalOpen(false)}
      data-testid="roll-queue-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mc-sheet-in flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ListFilter className="h-4 w-4 text-[var(--accent)]" />
            <span className="text-sm font-semibold text-[var(--text-primary)]">
              聚焦分组管理
            </span>
            <span className="rounded-full bg-[var(--secondary-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--secondary-soft-text)]">
              {activeGroups.length} 个分组
            </span>
          </div>
          <button
            type="button"
            onClick={() => setQueueModalOpen(false)}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
            aria-label="关闭分组管理"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Group Tabs & Inline Creation */}
        <div className="shrink-0 space-y-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/55 px-5 py-3">
          <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
            将任意卡片按场景编成多个聚焦分组（同一张卡可加入多个分组），可用于「单卡流」轮播以及「思考画布」聚光灯筛选。
          </p>

          <div className="flex flex-wrap items-center gap-1.5">
            {activeGroups.map((group) => {
              const isSelected = selectedGroup?.id === group.id;
              const isActivePlaying = activePlayingGroup?.id === group.id;
              const count = groupCountsById.get(group.id) ?? 0;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => {
                    setSelectedGroupId(group.id);
                    setCreating(false);
                    setRenaming(false);
                    setConfirmDelete(false);
                  }}
                  className={`inline-flex max-w-[180px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)] shadow-xs'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                  }`}
                  data-testid={`group-tab-${group.id}`}
                >
                  {isActivePlaying && (
                    <span
                      title={isCanvasScope ? '当前画布正在聚焦此分组' : '当前单卡流正在刷此分组'}
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                    />
                  )}
                  <span className="truncate">{group.name}</span>
                  <span className="shrink-0 text-[10.5px] tabular-nums opacity-70">{count}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => {
                setCreating((v) => !v);
                setRenaming(false);
                setConfirmDelete(false);
              }}
              className={`inline-flex items-center gap-1 rounded-full border border-dashed px-3 py-1 text-xs font-medium transition-colors ${
                creating
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
                  : 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
              }`}
              data-testid="new-group-toggle-btn"
            >
              <Plus className="h-3.5 w-3.5" />
              新建分组
            </button>
          </div>

          {creating && (
            <form
              onSubmit={(e) => void handleCreateGroup(e)}
              className="flex items-center gap-2 pt-0.5"
              data-testid="new-group-form"
            >
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="输入分组名（如：工作聚焦、生活灵感）…"
                maxLength={32}
                autoFocus
                className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
                data-testid="new-group-name-input"
              />
              <button
                type="submit"
                disabled={!newGroupName.trim()}
                className="shrink-0 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-45"
                data-testid="new-group-submit-btn"
              >
                创建
              </button>
              {activeGroups.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false);
                    setNewGroupName('');
                  }}
                  className="shrink-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  取消
                </button>
              )}
            </form>
          )}
        </div>

        {/* Selected Group Body */}
        {selectedGroup ? (
          <>
            {/* Selected Group Header & Actions */}
            <div className="shrink-0 space-y-2.5 border-b border-[var(--border-subtle)] px-5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {renaming ? (
                  <form
                    onSubmit={(e) => void handleSaveRename(e)}
                    className="flex min-w-0 flex-1 items-center gap-1.5"
                  >
                    <input
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      maxLength={32}
                      autoFocus
                      className="min-w-0 flex-1 rounded-xl border border-[var(--accent)] bg-[var(--bg-card-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] outline-none"
                      data-testid="rename-group-input"
                    />
                    <button
                      type="submit"
                      disabled={!renameDraft.trim()}
                      className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-fg)] disabled:opacity-45"
                      data-testid="rename-group-save-btn"
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenaming(false)}
                      className="rounded-lg bg-[var(--bg-card-subtle)] px-2 py-1 text-[11px] text-[var(--text-muted)]"
                    >
                      取消
                    </button>
                  </form>
                ) : (
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {selectedGroup.name}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">
                      已选 {selectedValidCount} / {layer1Topics.length} 张
                    </span>
                    <button
                      type="button"
                      title="重命名分组"
                      onClick={() => {
                        setRenameDraft(selectedGroup.name);
                        setRenaming(true);
                        setConfirmDelete(false);
                      }}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
                      data-testid="rename-group-btn"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title={confirmDelete ? '再次点击确认删除分组' : '删除分组'}
                      onClick={() => void handleDeleteGroup()}
                      className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-lg px-1.5 text-[11px] transition ${
                        confirmDelete
                          ? 'font-semibold'
                          : 'text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger-text)]'
                      }`}
                      style={
                        confirmDelete
                          ? {
                              backgroundColor: 'var(--danger-soft)',
                              color: 'var(--danger-text)',
                            }
                          : undefined
                      }
                      data-testid="delete-group-btn"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {confirmDelete && <span>确认删除</span>}
                    </button>
                  </div>
                )}

                {!renaming && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isCanvasScope) {
                        setCanvasFilter({ type: 'group', groupId: selectedGroup.id });
                      } else {
                        void setActiveRollGroup(selectedGroup.id);
                      }
                      setQueueModalOpen(false);
                    }}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[11.5px] font-semibold transition active:scale-95 ${
                      activePlayingGroup?.id === selectedGroup.id
                        ? 'border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
                        : 'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]'
                    }`}
                    data-testid="activate-selected-group-btn"
                  >
                    <Play className="h-3 w-3" />
                    {isCanvasScope
                      ? activePlayingGroup?.id === selectedGroup.id
                        ? '正在聚焦此组'
                        : '聚焦此分组'
                      : activePlayingGroup?.id === selectedGroup.id
                        ? '正在刷此组'
                        : '刷此分组'}
                  </button>
                )}
              </div>

              {/* Search & Tag Filter */}
              {layer1Topics.length > 5 && (
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="筛选一级卡片标题或标签…"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] py-1.5 pr-8 pl-8 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              {topicTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedTag(null)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                      selectedTag === null
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    全部标签
                  </button>
                  {topicTags.slice(0, 8).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                        selectedTag === tag
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}

              {/* Quick Batch Actions */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSelectVisible}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                  data-testid="queue-select-all-btn"
                >
                  <CheckSquare className="h-3 w-3" />
                  {isFiltered ? '全选筛选' : '全选'}
                </button>
                <button
                  type="button"
                  onClick={handleInvertVisible}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                  data-testid="queue-invert-btn"
                >
                  <Shuffle className="h-3 w-3" />
                  反选
                </button>
                <button
                  type="button"
                  onClick={handleClearVisible}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  data-testid="queue-clear-btn"
                >
                  <Square className="h-3 w-3" />
                  {isFiltered ? '取消筛选' : '清空'}
                </button>
              </div>
            </div>

            {/* Flat Card Checklist */}
            <div className="roll-scroll min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 py-3">
              {filteredTopics.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  {layer1Topics.length === 0 ? '暂无卡片' : '没有匹配的卡片'}
                </div>
              ) : (
                filteredTopics.map((topic) => {
                  const checked = selectedTopicSet.has(topic.id);
                  const linkCount = graphIndex.neighborsByCardId.get(topic.id)?.length ?? 0;
                  return (
                    <button
                      key={topic.id}
                      type="button"
                      onClick={() => void toggleTopicInRollGroup(selectedGroup.id, topic.id)}
                      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 50px' }}
                      className={`flex w-full items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${
                        checked
                          ? 'border-[var(--accent-soft-border)] bg-[var(--accent-soft)]/55 text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/65 text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                      }`}
                      data-testid={`queue-topic-item-${topic.id}`}
                    >
                      <span
                        className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          checked
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'border-[var(--border-strong)] bg-[var(--bg-card)]'
                        }`}
                      >
                        {checked && <Check className="h-3 w-3 stroke-[3]" />}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold">{topic.title}</div>
                        {linkCount > 0 && (
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                            <span className="inline-flex items-center gap-0.5">
                              <Link2 className="h-2.5 w-2.5 text-[var(--accent)]" />
                              {linkCount} 条双链
                            </span>
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Layers className="h-5 w-5" />
            </div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              还没有自定义分组
            </div>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--text-muted)]">
              在上方输入一个分组名（比如「工作聚焦」或「生活灵感」），勾选需要聚焦的卡片，即可在顶栏一键切换或聚光灯筛选。
            </p>
          </div>
        )}

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/40 px-5 py-3">
          <div className="flex min-w-0 items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <span className="truncate">
              {isCanvasScope ? '当前画布聚焦：' : '当前单卡流：'}
              <strong className="font-semibold text-[var(--text-primary)]">
                {activePlayingGroup ? activePlayingGroup.name : '全部'}
              </strong>
            </span>
            {activePlayingGroup && (
              <button
                type="button"
                onClick={() => {
                  if (isCanvasScope) {
                    setCanvasFilter({ type: 'none' });
                  } else {
                    void setActiveRollGroup(null);
                  }
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                data-testid="queue-reset-all-btn"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                {isCanvasScope ? '显示全部' : '切回全部'}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setQueueModalOpen(false)}
            className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
