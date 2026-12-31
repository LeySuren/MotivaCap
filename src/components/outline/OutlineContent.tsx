import React, { lazy, memo, Suspense, useDeferredValue, useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  Cloud,
  CloudOff,
  RefreshCw,
  Search,
  Settings,
  Tag as TagIcon,
  Trash2,
  X,
} from 'lucide-react';
import { RollideaLogo } from '@/components/common/RollideaLogo';
import { useSubCardContextMenu } from '@/components/common/useSubCardContextMenu';
import { useRollStore } from '@/store/useRollStore';
import { isWebDavConfigured } from '@/core/webdavConfig';
import { getCardIndex, getGraphIndex, searchCards } from '@/core/treeRules';
import { getCardAccentColorCss, getCardZoneMap } from '@/core/zoneColors';

const LazyCardActionMenu = lazy(() => import('@/components/feed/CardActionMenu'));

const OutlineContentInner: React.FC<{
  onCloseMobile?: () => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
}> = ({ onCloseMobile, searchInputRef }) => {
  const cards = useRollStore((s) => s.cards);
  const links = useRollStore((s) => s.links);
  const cardZoneMap = useRollStore((s) => getCardZoneMap(s.canvasPositions, s.canvasZones));
  const activeTagName = useRollStore((s) =>
    s.scope.type === 'tag' ? s.scope.tagName : null
  );
  const searchQuery = useRollStore((s) => s.searchQuery);
  const setSearchQuery = useRollStore((s) => s.setSearchQuery);
  const setScope = useRollStore((s) => s.setScope);
  const openCardById = useRollStore((s) => s.openCardById);
  const openCreateEditor = useRollStore((s) => s.openCreateEditor);
  const openEditEditor = useRollStore((s) => s.openEditEditor);
  const openLinkModal = useRollStore((s) => s.openLinkModal);
  const locateCardOnCanvas = useRollStore((s) => s.locateCardOnCanvas);
  const softDeleteCard = useRollStore((s) => s.softDeleteCard);
  const batchSoftDeleteCards = useRollStore((s) => s.batchSoftDeleteCards);
  const webdav = useRollStore((s) => s.settings.webdav);
  const syncStatus = useRollStore((s) => s.syncStatus);
  const syncError = useRollStore((s) => s.syncError);
  const syncNow = useRollStore((s) => s.syncNow);
  const setTrashOpen = useRollStore((s) => s.setTrashOpen);
  const setBackupOpen = useRollStore((s) => s.setBackupOpen);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const webdavReady = isWebDavConfigured(webdav);

  const { activeCards, deletedCards, allTags } = useMemo(() => getCardIndex(cards), [cards]);
  const graphIndex = useMemo(() => getGraphIndex(cards, links), [cards, links]);

  const { activeCardIds, activeCardIdSet } = useMemo(() => {
    const ids: string[] = [];
    const idSet = new Set<string>();
    for (const c of activeCards) {
      ids.push(c.id);
      idSet.add(c.id);
    }
    return { activeCardIds: ids, activeCardIdSet: idSet };
  }, [activeCards]);

  const cardContextMenu = useSubCardContextMenu(activeCards, selectMode ? 'select' : 'browse');

  const deletedCount = deletedCards.length;
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const searchResults = useMemo(
    () => (deferredSearchQuery.trim() ? searchCards(cards, deferredSearchQuery) : []),
    [cards, deferredSearchQuery]
  );

  const activeSelectedIds = useMemo(
    () => selectedIds.filter((id) => activeCardIdSet.has(id)),
    [activeCardIdSet, selectedIds]
  );
  const selectedSet = useMemo(() => new Set(activeSelectedIds), [activeSelectedIds]);

  const toggleSelectCard = (cardId: string) => {
    setConfirmBatchDelete(false);
    setSelectedIds((prev) =>
      prev.includes(cardId) ? prev.filter((id) => id !== cardId) : [...prev, cardId]
    );
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds([]);
    setConfirmBatchDelete(false);
  };

  return (
    <div className="flex h-full flex-col bg-[var(--bg-sidebar)] text-[var(--text-primary)]">
      {/* Brand Header */}
      <div className="flex shrink-0 items-center justify-between px-4 pt-4 pb-3">
        <div className="flex items-center gap-2.5">
          <RollideaLogo className="h-8 w-8 shrink-0 rounded-xl shadow-xs" />
          <div>
            <div className="text-sm font-bold tracking-tight text-[var(--text-primary)]">
              MotivaCap
            </div>
            <div className="text-[10px] text-[var(--text-muted)]">双链灵感卡组 · 思考画布</div>
          </div>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--secondary-soft)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Search Box */}
      <div className="shrink-0 px-3 pb-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            ref={searchInputRef}
            id="rollidea-global-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索灵感、正文或标签… (Cmd+K)"
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] py-2 pr-8 pl-8 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none transition focus:border-[var(--accent)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div
        className="roll-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4"
        {...cardContextMenu.containerProps}
      >
        {searchQuery.trim() ? (
          <div>
            <div className="mb-2 px-1 text-[11px] font-medium text-[var(--text-muted)]">
              搜索结果（{searchResults.length}）
            </div>
            {searchResults.length === 0 ? (
              <p className="px-2 py-4 text-xs text-[var(--text-muted)]">没有匹配的卡片</p>
            ) : (
              <div className="space-y-1">
                {searchResults.map((c) => {
                  const isMenuOpen = cardContextMenu.menuTarget?.card.id === c.id;
                  const degree = graphIndex.neighborsByCardId.get(c.id)?.length ?? 0;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      data-subcard-id={selectMode ? undefined : c.id}
                      style={{ WebkitTouchCallout: 'none' }}
                      onClick={() => {
                        if (cardContextMenu.shouldSuppressClick()) return;
                        openCardById(c.id);
                        onCloseMobile?.();
                      }}
                      className={`flex w-full select-none items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                        isMenuOpen
                          ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent-soft-border)]'
                          : 'hover:bg-[var(--bg-control-hover)]'
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--text-primary)]">
                        {c.title}
                      </span>
                      {degree > 0 && (
                        <span className="shrink-0 text-[10px] tabular-nums text-[var(--text-muted)] opacity-55">
                          {degree}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Flat Card Directory */}
            <div className="mt-1">
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  全部卡片 · {activeCards.length}
                </span>
                <button
                  type="button"
                  title={selectMode ? '退出多选模式' : '多选批量删除'}
                  onClick={() => {
                    if (selectMode) {
                      exitSelectMode();
                    } else {
                      setSelectMode(true);
                      setSelectedIds([]);
                      setConfirmBatchDelete(false);
                    }
                  }}
                  className={`inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[10.5px] font-medium transition-colors ${
                    selectMode
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--accent)]'
                  }`}
                  data-testid="sidebar-multiselect-toggle"
                >
                  <CheckSquare className="h-3 w-3" />
                  <span>{selectMode ? '完成' : '多选'}</span>
                </button>
              </div>

              {selectMode && (
                <div
                  className="mb-2 flex items-center justify-between rounded-xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)]/70 px-2.5 py-1.5 text-[11px] text-[var(--accent-soft-text)]"
                  data-testid="sidebar-multiselect-bar"
                >
                  <span className="font-medium">
                    已选 <strong>{activeSelectedIds.length}</strong> 张
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmBatchDelete(false);
                      if (activeSelectedIds.length === activeCardIds.length) {
                        setSelectedIds([]);
                      } else {
                        setSelectedIds(activeCardIds);
                      }
                    }}
                    className="font-medium text-[var(--accent)] hover:underline"
                  >
                    {activeSelectedIds.length === activeCardIds.length && activeCardIds.length > 0
                      ? '清空'
                      : '全选'}
                  </button>
                </div>
              )}

              <div className="space-y-0.5">
                {activeCards.map((card) => {
                  const degree = graphIndex.neighborsByCardId.get(card.id)?.length ?? 0;
                  const isSelected = selectMode && selectedSet.has(card.id);
                  const isMenuTarget = cardContextMenu.menuTarget?.card.id === card.id;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      data-subcard-id={selectMode ? undefined : card.id}
                      style={{
                        WebkitTouchCallout: 'none',
                        contentVisibility: 'auto',
                        containIntrinsicSize: 'auto 34px',
                      }}
                      onClick={() => {
                        if (selectMode) {
                          toggleSelectCard(card.id);
                          return;
                        }
                        if (cardContextMenu.shouldSuppressClick()) return;
                        openCardById(card.id);
                        onCloseMobile?.();
                      }}
                      className={`group flex w-full select-none items-center gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                        isSelected || isMenuTarget
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-soft-text)] ring-1 ring-[var(--accent-soft-border)]'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-control-hover)]'
                      }`}
                      data-testid={`sidebar-card-${card.id}`}
                    >
                      {selectMode ? (
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            isSelected
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                              : 'border-[var(--border-strong)] bg-[var(--bg-card)]'
                          }`}
                        >
                          {isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                        </span>
                      ) : (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-200"
                          style={{
                            backgroundColor: (() => {
                              const z = cardZoneMap.get(card.id);
                              return getCardAccentColorCss(z) ?? 'var(--accent)';
                            })(),
                            opacity: cardZoneMap.has(card.id) ? 0.95 : 0.7,
                          }}
                          data-testid={`sidebar-card-dot-${card.id}`}
                        />
                      )}

                      <span className="min-w-0 flex-1 truncate text-xs font-medium">
                        {card.title}
                      </span>

                      {degree > 0 && (
                        <span
                          title={`${degree} 条双链关联`}
                          className="shrink-0 pr-0.5 text-[10px] font-normal tabular-nums text-[var(--text-muted)] opacity-55"
                        >
                          {degree}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tags Section */}
            {allTags.length > 0 && (
              <div className="mt-5">
                <div className="mb-2 px-1 text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  标签 · {allTags.length}
                </div>
                <div className="flex flex-wrap gap-1.5 px-0.5">
                  {allTags.map((tag) => {
                    const isActive = activeTagName === tag.name;
                    return (
                      <button
                        key={tag.name}
                        type="button"
                        onClick={() => {
                          setScope({ type: 'tag', tagName: tag.name });
                          onCloseMobile?.();
                        }}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                          isActive
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-soft-text)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <TagIcon className="h-2.5 w-2.5 opacity-65" />
                        <span>{tag.name}</span>
                        <span className="text-[10px] tabular-nums opacity-60">{tag.count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer: Batch Actions or Trash + Settings + Sync */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] p-3">
        {selectMode ? (
          <div className="space-y-2">
            {confirmBatchDelete && activeSelectedIds.length > 0 && (
              <div
                className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-[11px]"
                style={{
                  borderColor: 'var(--danger-border)',
                  backgroundColor: 'var(--danger-soft)',
                  color: 'var(--danger-text)',
                }}
              >
                <span>移入回收站 {activeSelectedIds.length} 张？</span>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setConfirmBatchDelete(false)}
                    className="rounded-lg bg-[var(--bg-card)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const ids = [...activeSelectedIds];
                      exitSelectMode();
                      await batchSoftDeleteCards(ids);
                    }}
                    className="rounded-lg bg-[var(--bg-card)] px-2.5 py-1 text-[11px] font-semibold"
                    style={{ color: 'var(--danger-text)' }}
                    data-testid="sidebar-batch-delete-confirm-btn"
                  >
                    确认删除
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={activeSelectedIds.length === 0}
              onClick={() => setConfirmBatchDelete((v) => !v)}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold transition disabled:opacity-45"
              style={{
                borderColor: 'var(--danger-border)',
                backgroundColor: 'var(--danger-soft)',
                color: 'var(--danger-text)',
              }}
              data-testid="sidebar-batch-delete-btn"
            >
              <Trash2 className="h-3.5 w-3.5" />
              移入回收站{activeSelectedIds.length > 0 ? ` (${activeSelectedIds.length})` : ''}
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setTrashOpen(true);
                onCloseMobile?.();
              }}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] py-2 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              回收站
              {deletedCount > 0 && (
                <span
                  className="rounded-full px-1.5 text-[10px]"
                  style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger-text)' }}
                >
                  {deletedCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setBackupOpen(true);
                onCloseMobile?.();
              }}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] py-2 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              data-testid="open-backup-btn"
            >
              <Settings className="h-3.5 w-3.5 text-[var(--accent)]" />
              设置
            </button>

            {webdavReady && (
              <button
                type="button"
                title={
                  syncStatus === 'syncing'
                    ? '正在同步 WebDAV…'
                    : syncStatus === 'error'
                      ? `同步出错：${syncError ?? '点击重试'}`
                      : '立即同步 WebDAV'
                }
                onClick={() => void syncNow({ silent: false })}
                className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-xl border transition-colors active:scale-95"
                style={{
                  borderColor:
                    syncStatus === 'error' ? 'var(--danger-border)' : 'var(--border-subtle)',
                  backgroundColor:
                    syncStatus === 'error' ? 'var(--danger-soft)' : 'var(--bg-card)',
                  color:
                    syncStatus === 'error'
                      ? 'var(--danger-text)'
                      : syncStatus === 'syncing'
                        ? 'var(--accent)'
                        : 'var(--text-secondary)',
                }}
                data-testid="sidebar-sync-btn"
              >
                {syncStatus === 'syncing' ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : syncStatus === 'error' ? (
                  <CloudOff className="h-3.5 w-3.5" />
                ) : (
                  <Cloud className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {cardContextMenu.menuTarget && (() => {
        const target = cardContextMenu.menuTarget;
        const targetId = target.card.id;
        return (
          <Suspense fallback={null}>
            <LazyCardActionMenu
              card={target.card}
              anchor={{ x: target.x, y: target.y }}
              align="start"
              onClose={cardContextMenu.closeMenu}
              onEdit={() => {
                openEditEditor(targetId);
                onCloseMobile?.();
              }}
              onManageLinks={() => {
                openLinkModal(targetId);
                onCloseMobile?.();
              }}
              onCreateLinkedCard={() => {
                openCreateEditor({ linkCardId: targetId });
                onCloseMobile?.();
              }}
              onLocateOnCanvas={() => {
                locateCardOnCanvas(targetId);
                onCloseMobile?.();
              }}
              onMoveToTrash={() => {
                void softDeleteCard(targetId);
              }}
            />
          </Suspense>
        );
      })()}
    </div>
  );
};

export const OutlineContent = memo(OutlineContentInner);
