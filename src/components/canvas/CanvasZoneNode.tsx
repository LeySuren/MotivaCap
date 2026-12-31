import React, { memo, useEffect, useRef, useState } from 'react';
import { Edit3, GripHorizontal, Inbox, Trash2 } from 'lucide-react';
import type { CanvasZone, CanvasZoneTone, ZoneColorId } from '@/types';
import {
  getZoneCssVar,
  isUnsortedZone,
  normalizeZoneTone,
  ZONE_COLOR_PALETTE,
} from '@/core/zoneColors';

export type ZoneResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface CanvasZoneNodeProps {
  zone: CanvasZone;
  containedCount: number;
  selected: boolean;
  isDropTarget?: boolean;
  autoEditTitle: boolean;
  dimmed: boolean;
  opacityOverride?: number;
  locked: boolean;
  /** Shared map of all currently occupied unique zone colors across active zones */
  usedZoneByColor: ReadonlyMap<ZoneColorId, CanvasZone>;
  registerEl: (zoneId: string, el: HTMLDivElement | null) => void;
  onSelect: (zoneId: string) => void;
  onAutoEditConsumed: (zoneId: string) => void;
  onStartDrag: (zone: CanvasZone, e: React.PointerEvent<HTMLDivElement>) => void;
  onStartResize: (
    zone: CanvasZone,
    edge: ZoneResizeEdge,
    e: React.PointerEvent<HTMLButtonElement>
  ) => void;
  onRename: (zoneId: string, title: string) => void;
  onChangeTone: (zoneId: string, tone: CanvasZoneTone) => void;
  onDelete: (zoneId: string) => void;
}

const CanvasZoneNodeInner: React.FC<CanvasZoneNodeProps> = ({
  zone,
  containedCount,
  selected,
  isDropTarget = false,
  autoEditTitle,
  dimmed,
  opacityOverride,
  locked,
  usedZoneByColor,
  registerEl,
  onSelect,
  onAutoEditConsumed,
  onStartDrag,
  onStartResize,
  onRename,
  onChangeTone,
  onDelete,
}) => {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(zone.title);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const unsorted = isUnsortedZone(zone);
  const normalizedTone = unsorted ? 'unsorted' : normalizeZoneTone(zone.tone);
  const toneVar = getZoneCssVar(normalizedTone);

  useEffect(() => {
    setTitleDraft(zone.title);
  }, [zone.title]);

  useEffect(() => {
    if (autoEditTitle && !locked) {
      setTitleDraft(zone.title);
      setEditingTitle(true);
      onAutoEditConsumed(zone.id);
    }
  }, [autoEditTitle, locked, zone.id, zone.title, onAutoEditConsumed]);

  useEffect(() => {
    if (editingTitle) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingTitle]);

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim() || '思考分区';
    if (trimmed !== zone.title) {
      onRename(zone.id, trimmed);
    } else {
      setTitleDraft(zone.title);
    }
  };

  const handleResizePointerDown = (
    edge: ZoneResizeEdge,
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    e.stopPropagation();
    onSelect(zone.id);
    onStartResize(zone, edge, e);
  };

  return (
    <div
      ref={(el) => registerEl(zone.id, el)}
      style={{
        backgroundColor: unsorted
          ? isDropTarget && !locked
            ? 'color-mix(in srgb, var(--text-muted) 15%, var(--bg-card))'
            : 'color-mix(in srgb, var(--text-muted) 8%, var(--bg-card))'
          : isDropTarget && !locked
            ? `color-mix(in srgb, ${toneVar} 23%, var(--bg-card))`
            : `color-mix(in srgb, ${toneVar} 16%, var(--bg-card))`,
        borderColor: unsorted
          ? isDropTarget && !locked
            ? 'var(--text-secondary)'
            : 'color-mix(in srgb, var(--text-muted) 48%, var(--border-subtle))'
          : isDropTarget && !locked
            ? toneVar
            : `color-mix(in srgb, ${toneVar} 74%, var(--border-subtle))`,
        borderStyle: isDropTarget && !locked ? 'solid' : 'dashed',
        boxShadow:
          isDropTarget && !locked
            ? `0 0 0 3px color-mix(in srgb, ${toneVar} 55%, transparent), 0 14px 36px color-mix(in srgb, ${toneVar} 18%, transparent)`
            : selected && !locked
              ? `0 0 0 2.5px color-mix(in srgb, ${toneVar} 55%, transparent), 0 12px 32px color-mix(in srgb, ${toneVar} 12%, transparent)`
              : undefined,
        left: `${zone.x}px`,
        top: `${zone.y}px`,
        width: `${zone.width}px`,
        height: `${zone.height}px`,
        opacity: opacityOverride ?? (dimmed ? 0.16 : 1),
      }}
      className="group/zone absolute rounded-[22px] border-2 transition-[opacity,box-shadow,border-color,background-color] duration-200 select-none"
      data-canvas-zone-id={zone.id}
      data-zone-color={normalizedTone}
      data-drop-target={isDropTarget && !locked ? 'true' : 'false'}
      data-testid={`canvas-zone-${zone.id}`}
    >
      {/* Zone Header Bar (drag here to carry zone + all cards spatially inside it) */}
      <div
        style={{
          backgroundColor: `color-mix(in srgb, ${toneVar} 11%, transparent)`,
          borderBottomColor: `color-mix(in srgb, ${toneVar} 26%, transparent)`,
        }}
        onPointerDown={(e) => {
          if (locked || editingTitle) return;
          e.stopPropagation();
          onSelect(zone.id);
          onStartDrag(zone, e);
        }}
        onDoubleClick={(e) => {
          if (locked) return;
          e.stopPropagation();
          setEditingTitle(true);
        }}
        className={`flex items-center justify-between gap-2 rounded-t-[20px] border-b border-dashed px-3.5 py-2.5 ${
          locked ? 'pointer-events-none' : 'cursor-grab active:cursor-grabbing'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {!locked && (
            <GripHorizontal
              className="h-3.5 w-3.5 shrink-0 opacity-65"
              style={{ color: toneVar }}
            />
          )}
          {unsorted ? (
            <Inbox
              aria-hidden="true"
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--text-secondary)' }}
            />
          ) : (
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full shadow-xs"
              style={{ backgroundColor: toneVar }}
            />
          )}
          {editingTitle && !locked ? (
            <input
              ref={inputRef}
              type="text"
              value={titleDraft}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTitle();
                if (e.key === 'Escape') {
                  setTitleDraft(zone.title);
                  setEditingTitle(false);
                }
              }}
              maxLength={32}
              className="min-w-0 flex-1 rounded-md border bg-[var(--bg-card)] px-1.5 py-0.5 text-xs font-semibold text-[var(--text-primary)] outline-none"
              style={{ borderColor: toneVar }}
              data-testid={`canvas-zone-title-input-${zone.id}`}
            />
          ) : (
            <>
              <span
                className="truncate text-xs font-bold tracking-tight"
                style={{
                  color: `color-mix(in srgb, ${toneVar} 76%, var(--text-primary))`,
                }}
                title="双击或点击右侧铅笔图标自定义分区名称"
                data-testid={`canvas-zone-title-${zone.id}`}
              >
                {zone.title}
              </span>
              {!locked && (
                <button
                  type="button"
                  title="重命名分区"
                  aria-label={`重命名分区「${zone.title}」`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(zone.id);
                    setEditingTitle(true);
                  }}
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)] ${
                    selected ? 'opacity-90' : 'opacity-0 group-hover/zone:opacity-85'
                  }`}
                  data-testid={`canvas-zone-rename-btn-${zone.id}`}
                >
                  <Edit3 className="h-3 w-3" />
                </button>
              )}
            </>
          )}
          {containedCount > 0 && (
            <span
              className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums"
              style={{
                backgroundColor: `color-mix(in srgb, ${toneVar} 18%, var(--bg-card))`,
                color: `color-mix(in srgb, ${toneVar} 82%, var(--text-primary))`,
              }}
            >
              {containedCount} 张
            </span>
          )}
        </div>

        {/* Zone Quick Controls: floated above top-right so narrow 1-card zones never squeeze their title */}
        {!locked && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`absolute -top-9 right-0 z-30 pb-2 transition-opacity ${
              selected
                ? 'pointer-events-auto opacity-100'
                : 'pointer-events-none opacity-0 group-hover/zone:pointer-events-auto group-hover/zone:opacity-100'
            }`}
          >
            <div className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] px-2 py-1 shadow-lg">
              {!unsorted &&
                ZONE_COLOR_PALETTE.map((c) => {
                  const isCurrent = normalizedTone === c.id;
                  const rawOwner = usedZoneByColor.get(c.id);
                  const owner = rawOwner && rawOwner.id !== zone.id ? rawOwner : undefined;
                  const isOccupied = Boolean(owner);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={isOccupied}
                      aria-label={
                        isOccupied
                          ? `${c.label}（已被「${owner!.title}」占用）`
                          : `设为${c.label}`
                      }
                      title={
                        isOccupied
                          ? `${c.label} · 已被「${owner!.title}」占用`
                          : isCurrent
                            ? `当前颜色：${c.label}`
                            : `切换为「${c.label}」`
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isOccupied || isCurrent) return;
                        onChangeTone(zone.id, c.id);
                      }}
                      className={`relative flex h-4 w-4 items-center justify-center rounded-full border transition-transform ${
                        isOccupied
                          ? 'cursor-not-allowed border-transparent opacity-25'
                          : isCurrent
                            ? 'scale-115 border-[var(--text-primary)] ring-2 ring-[var(--bg-card)]'
                            : 'cursor-pointer border-transparent opacity-90 hover:scale-120'
                      }`}
                      style={{ backgroundColor: c.cssVar }}
                      data-occupied={isOccupied ? 'true' : 'false'}
                      data-testid={`canvas-zone-color-${zone.id}-${c.id}`}
                    >
                      {isOccupied && (
                        <span
                          aria-hidden="true"
                          className="h-[1.5px] w-3.5 -rotate-45 rounded-full bg-[var(--text-primary)]"
                        />
                      )}
                    </button>
                  );
                })}
              <button
                type="button"
                title={unsorted ? '移除 Unsorted 收集框（保留内部卡片）' : '删除分区框（保留内部卡片）'}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(zone.id);
                }}
                className={`${unsorted ? '' : 'ml-1 '}flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--danger-soft)] hover:text-[var(--danger-text)]`}
                data-testid={`canvas-zone-delete-${zone.id}`}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 4 Full-Edge Resize Bars (Top / Bottom / Left / Right) + 4 Corner Handles */}
      {!locked && (
        <>
          {/* North (Top) Edge */}
          <button
            type="button"
            aria-label="向上调整分区高度"
            title="上下拖拽调整顶部边界"
            onPointerDown={(e) => handleResizePointerDown('n', e)}
            className="group/edge absolute -top-1.5 inset-x-4 z-10 flex h-3 cursor-ns-resize items-center justify-center"
            data-testid={`canvas-zone-resize-${zone.id}-n`}
          >
            <span
              className={`h-1 w-9 rounded-full transition-opacity ${
                selected
                  ? 'opacity-80'
                  : 'opacity-0 group-hover/zone:opacity-45 group-hover/edge:opacity-95'
              }`}
              style={{ backgroundColor: toneVar }}
            />
          </button>

          {/* South (Bottom) Edge */}
          <button
            type="button"
            aria-label="向下调整分区高度"
            title="上下拖拽调整底部边界"
            onPointerDown={(e) => handleResizePointerDown('s', e)}
            className="group/edge absolute -bottom-1.5 inset-x-4 z-10 flex h-3 cursor-ns-resize items-center justify-center"
            data-testid={`canvas-zone-resize-${zone.id}-s`}
          >
            <span
              className={`h-1 w-9 rounded-full transition-opacity ${
                selected
                  ? 'opacity-80'
                  : 'opacity-0 group-hover/zone:opacity-45 group-hover/edge:opacity-95'
              }`}
              style={{ backgroundColor: toneVar }}
            />
          </button>

          {/* West (Left) Edge */}
          <button
            type="button"
            aria-label="向左调整分区宽度"
            title="左右拖拽调整左侧边界"
            onPointerDown={(e) => handleResizePointerDown('w', e)}
            className="group/edge absolute -left-1.5 inset-y-4 z-10 flex w-3 cursor-ew-resize items-center justify-center"
            data-testid={`canvas-zone-resize-${zone.id}-w`}
          >
            <span
              className={`h-9 w-1 rounded-full transition-opacity ${
                selected
                  ? 'opacity-80'
                  : 'opacity-0 group-hover/zone:opacity-45 group-hover/edge:opacity-95'
              }`}
              style={{ backgroundColor: toneVar }}
            />
          </button>

          {/* East (Right) Edge */}
          <button
            type="button"
            aria-label="向右调整分区宽度"
            title="左右拖拽调整右侧边界"
            onPointerDown={(e) => handleResizePointerDown('e', e)}
            className="group/edge absolute -right-1.5 inset-y-4 z-10 flex w-3 cursor-ew-resize items-center justify-center"
            data-testid={`canvas-zone-resize-${zone.id}-e`}
          >
            <span
              className={`h-9 w-1 rounded-full transition-opacity ${
                selected
                  ? 'opacity-80'
                  : 'opacity-0 group-hover/zone:opacity-45 group-hover/edge:opacity-95'
              }`}
              style={{ backgroundColor: toneVar }}
            />
          </button>

          {/* 4 Corner Handles (NW / NE / SW / SE) */}
          <button
            type="button"
            aria-label="调整左上角分区尺寸"
            onPointerDown={(e) => handleResizePointerDown('nw', e)}
            className={`absolute -top-1.5 -left-1.5 z-20 flex h-4 w-4 cursor-nwse-resize items-start justify-start p-0.5 transition-opacity ${
              selected ? 'opacity-90' : 'opacity-0 group-hover/zone:opacity-75'
            }`}
            style={{ color: toneVar }}
            data-testid={`canvas-zone-resize-${zone.id}-nw`}
          >
            <span className="h-2.5 w-2.5 rounded-tl-sm border-t-2 border-l-2 border-current" />
          </button>

          <button
            type="button"
            aria-label="调整右上角分区尺寸"
            onPointerDown={(e) => handleResizePointerDown('ne', e)}
            className={`absolute -top-1.5 -right-1.5 z-20 flex h-4 w-4 cursor-nesw-resize items-start justify-end p-0.5 transition-opacity ${
              selected ? 'opacity-90' : 'opacity-0 group-hover/zone:opacity-75'
            }`}
            style={{ color: toneVar }}
            data-testid={`canvas-zone-resize-${zone.id}-ne`}
          >
            <span className="h-2.5 w-2.5 rounded-tr-sm border-t-2 border-r-2 border-current" />
          </button>

          <button
            type="button"
            aria-label="调整左下角分区尺寸"
            onPointerDown={(e) => handleResizePointerDown('sw', e)}
            className={`absolute -bottom-1.5 -left-1.5 z-20 flex h-4 w-4 cursor-nesw-resize items-end justify-start p-0.5 transition-opacity ${
              selected ? 'opacity-90' : 'opacity-0 group-hover/zone:opacity-75'
            }`}
            style={{ color: toneVar }}
            data-testid={`canvas-zone-resize-${zone.id}-sw`}
          >
            <span className="h-2.5 w-2.5 rounded-bl-sm border-b-2 border-l-2 border-current" />
          </button>

          <button
            type="button"
            aria-label="调整右下角分区尺寸"
            onPointerDown={(e) => handleResizePointerDown('se', e)}
            className={`absolute -right-1.5 -bottom-1.5 z-20 flex h-4 w-4 cursor-nwse-resize items-end justify-end p-0.5 transition-opacity ${
              selected ? 'opacity-90' : 'opacity-0 group-hover/zone:opacity-75'
            }`}
            style={{ color: toneVar }}
            data-testid={`canvas-zone-resize-${zone.id}-se`}
          >
            <span className="h-2.5 w-2.5 rounded-br-sm border-r-2 border-b-2 border-current" />
          </button>
        </>
      )}
    </div>
  );
};

export const CanvasZoneNode = memo(CanvasZoneNodeInner);
