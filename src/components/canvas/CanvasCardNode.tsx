import React, { memo, useEffect, useMemo } from 'react';
import { BookOpen, Check, CircleOff, Edit3, Link2 } from 'lucide-react';
import type { CanvasZone, Card, ZoneColorId } from '@/types';
import { resolveAssetUrlSync, useRollStore } from '@/store/useRollStore';
import { extractAssetIdsFromMarkdown, getCardSummary } from '@/core/treeRules';
import { CANVAS_CARD_WIDTH, type AnchorSide } from '@/core/canvasLayout';
import { ZONE_COLOR_PALETTE } from '@/core/zoneColors';

const EMPTY_IDS: string[] = [];
const HANDLE_SIDES: { side: AnchorSide; posClass: string }[] = [
  { side: 'top', posClass: '-top-2 left-1/2 -translate-x-1/2' },
  { side: 'right', posClass: 'top-1/2 -right-2 -translate-y-1/2' },
  { side: 'bottom', posClass: '-bottom-2 left-1/2 -translate-x-1/2' },
  { side: 'left', posClass: 'top-1/2 -left-2 -translate-y-1/2' },
];

interface CanvasCardNodeProps {
  card: Card;
  x: number;
  y: number;
  linkCount: number;
  accentColor?: string | null;
  zoneColorId?: ZoneColorId | null;
  owningZoneTitle?: string | null;
  usedZoneByColor: ReadonlyMap<ZoneColorId, CanvasZone>;
  colorPickerOpen?: boolean;
  selected: boolean;
  multiSelected?: boolean;
  isLinkTarget: boolean;
  dimmed: boolean;
  opacityOverride?: number;
  tourFocused?: boolean;
  tourActive?: boolean;
  locked: boolean;
  registerEl: (cardId: string, el: HTMLElement | null) => void;
  onSelect: (cardId: string) => void;
  onStartDrag: (cardId: string, e: React.PointerEvent<HTMLElement>) => void;
  onStartLinkDrag: (cardId: string, side: AnchorSide, e: React.PointerEvent<HTMLButtonElement>) => void;
  onOpenReader: (cardId: string) => void;
  onOpenEdit: (cardId: string) => void;
  onToggleColorPicker: (cardId: string) => void;
  onAssignZoneColor: (cardId: string, colorId: ZoneColorId | null) => void;
}

const CanvasCardNodeInner: React.FC<CanvasCardNodeProps> = ({
  card,
  x,
  y,
  linkCount,
  accentColor = null,
  zoneColorId = null,
  owningZoneTitle = null,
  usedZoneByColor,
  colorPickerOpen = false,
  selected,
  multiSelected = false,
  isLinkTarget,
  dimmed,
  opacityOverride,
  tourFocused = false,
  tourActive = false,
  locked,
  registerEl,
  onSelect,
  onStartDrag,
  onStartLinkDrag,
  onOpenReader,
  onOpenEdit,
  onToggleColorPicker,
  onAssignZoneColor,
}) => {
  const ensureAssetUrl = useRollStore((s) => s.ensureAssetUrl);
  const summary = getCardSummary(card);
  const mdAssetIds = useMemo(
    () => (summary.hasImages ? extractAssetIdsFromMarkdown(card.contentMd) : EMPTY_IDS),
    [summary.hasImages, card.contentMd]
  );
  const coverId = card.coverAssetId ?? mdAssetIds[0] ?? null;
  const storedCoverUrl = useRollStore((s) => (coverId ? s.assetUrls[coverId] : undefined));
  const coverUrl = storedCoverUrl ?? (coverId ? resolveAssetUrlSync(coverId) : undefined);

  useEffect(() => {
    if (coverId && !coverUrl) {
      void ensureAssetUrl(coverId);
    }
  }, [coverId, coverUrl, ensureAssetUrl]);

  const excerpt = useMemo(() => {
    if (!summary.hasBody) return '';
    return summary.plainTextBody
      .replace(/\[\[([^[\]|]+?)(?:\|([^[\]]+?))?\]\]/g, (_, target: string, alias?: string) => alias || target)
      .replace(/[#>*`~=_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }, [summary.hasBody, summary.plainTextBody]);

  const focusColor = accentColor ?? 'var(--accent)';
  const resolvedOpacity = opacityOverride ?? (dimmed ? 0.16 : 1);

  return (
    <article
      ref={(el) => registerEl(card.id, el)}
      style={{
        left: `${x}px`,
        top: `${y}px`,
        width: `${CANVAS_CARD_WIDTH}px`,
        opacity: resolvedOpacity,
        borderColor: tourFocused ? focusColor : undefined,
        boxShadow: tourFocused
          ? `0 0 0 2.5px ${focusColor}, 0 0 0 8px color-mix(in srgb, ${focusColor} 20%, transparent), 0 18px 42px rgba(0, 0, 0, 0.2)`
          : isLinkTarget
            ? '0 0 0 2px var(--accent), 0 10px 28px rgba(0,0,0,0.18)'
            : selected
              ? '0 0 0 2px var(--accent), var(--card-shadow)'
              : 'var(--card-shadow)',
      }}
      onPointerDown={(e) => {
        if (tourActive) {
          e.stopPropagation();
          return;
        }
        if (locked) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();
        onStartDrag(card.id, e);
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (tourActive || locked) {
          onOpenReader(card.id);
        }
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpenReader(card.id);
      }}
      className={`group/card absolute flex flex-col rounded-2xl border bg-[var(--bg-card)] p-3.5 transition-[opacity,box-shadow,border-color] duration-300 select-none ${
        colorPickerOpen
          ? 'z-30 border-[var(--accent)]'
          : tourFocused
            ? 'z-20'
            : isLinkTarget
              ? 'border-[var(--accent)]'
              : selected
                ? 'border-[var(--accent)]'
                : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
      } ${tourActive || locked ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'}`}
      data-canvas-card-id={card.id}
      data-selected={selected ? 'true' : 'false'}
      data-tour-focused={tourFocused ? 'true' : 'false'}
      data-testid={`canvas-card-${card.id}`}
    >
      {/* Top Accent Bar (inherits owning thinking zone color; clickable in unlocked mode to pick zone color) */}
      {!locked && !tourActive ? (
        <button
          type="button"
          title={
            owningZoneTitle
              ? `当前大类：${owningZoneTitle}（点击切换大类颜色）`
              : '点击选择归属大类颜色'
          }
          aria-label="选择卡片归属大类颜色"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(card.id);
            onToggleColorPicker(card.id);
          }}
          className="group/bar -mx-1.5 -mt-1.5 mb-1 inline-flex w-fit cursor-pointer items-center rounded-md px-1.5 py-1.5 transition hover:bg-[var(--bg-control-hover)]"
          data-testid={`canvas-card-bar-btn-${card.id}`}
        >
          <span
            className="block h-[3px] w-7 rounded-full transition-[width,height,background-color] duration-150 group-hover/bar:h-[4px] group-hover/bar:w-9"
            style={{
              backgroundColor: accentColor ?? 'var(--accent)',
              opacity: accentColor ? 1 : 0.9,
            }}
            data-testid={`canvas-card-bar-${card.id}`}
          />
        </button>
      ) : (
        <div
          className="mb-2 h-[3px] w-7 rounded-full transition-colors duration-200"
          style={{
            backgroundColor: accentColor ?? 'var(--accent)',
            opacity: accentColor ? 1 : 0.9,
          }}
          data-testid={`canvas-card-bar-${card.id}`}
        />
      )}

      {/* Title */}
      <h3 className="line-clamp-3 text-[13.5px] leading-[1.35] font-bold tracking-tight text-[var(--text-primary)]">
        {card.title}
      </h3>

      {/* Optional compact cover preview */}
      {coverUrl && (
        <div className="mt-2 h-20 w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]">
          <img
            src={coverUrl}
            alt={card.title}
            decoding="async"
            draggable={false}
            className="h-full w-full object-cover"
          />
        </div>
      )}

      {/* Optional compact body excerpt (when no cover) */}
      {!coverUrl && excerpt && (
        <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-[1.45] text-[var(--text-secondary)]">
          {excerpt}
        </p>
      )}

      {/* Micro Footer: Link Degree */}
      {linkCount > 0 && (
        <div className="mt-2.5 flex items-center justify-end">
          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[var(--accent-soft-text)]">
            <Link2 className="h-2.5 w-2.5" />
            {linkCount}
          </span>
        </div>
      )}

      {/* Floating 8-Color Flat Zone Picker Popover */}
      {colorPickerOpen && !locked && !tourActive && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="mc-fade-in absolute -top-11 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] px-2 py-1.5 whitespace-nowrap shadow-xl"
          data-testid={`canvas-card-color-popover-${card.id}`}
        >
          {ZONE_COLOR_PALETTE.map((c) => {
            const owner = usedZoneByColor.get(c.id);
            const isCurrent = zoneColorId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                aria-label={
                  isCurrent
                    ? `当前大类：${owner?.title ?? c.label}`
                    : owner
                      ? `归入大类「${owner.title}」`
                      : `新建「${c.label}分区」并归入`
                }
                title={
                  isCurrent
                    ? `当前大类：${owner?.title ?? c.label}`
                    : owner
                      ? `归入「${owner.title}」`
                      : `新建「${c.label}分区」并归入`
                }
                onClick={(e) => {
                  e.stopPropagation();
                  onAssignZoneColor(card.id, c.id);
                }}
                className={`relative flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-120 active:scale-95 ${
                  isCurrent
                    ? 'scale-110 ring-2 ring-[var(--text-primary)] ring-offset-1 ring-offset-[var(--bg-card)]'
                    : owner
                      ? 'ring-1 ring-black/15'
                      : 'opacity-85 hover:opacity-100'
                }`}
                style={{ backgroundColor: c.cssVar }}
                data-zone-exists={owner ? 'true' : 'false'}
                data-testid={`canvas-card-zone-dot-${card.id}-${c.id}`}
              >
                {isCurrent && <Check className="h-3 w-3 stroke-[3] text-white drop-shadow-xs" />}
                {!isCurrent && owner && (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-white/85 shadow-2xs"
                  />
                )}
              </button>
            );
          })}
          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--border-subtle)]" />
          <button
            type="button"
            disabled={!zoneColorId}
            title={zoneColorId ? '移出当前大类' : '当前未归属大类'}
            aria-label="移出当前大类"
            onClick={(e) => {
              e.stopPropagation();
              if (!zoneColorId) return;
              onAssignZoneColor(card.id, null);
            }}
            className="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-30"
            data-testid={`canvas-card-zone-clear-${card.id}`}
          >
            <CircleOff className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Quick Action Bar when Single Card Selected in Unlocked Mode */}
      {selected && !multiSelected && !colorPickerOpen && !locked && !tourActive && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute -top-9 right-0 flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] p-1 shadow-lg"
        >
          <button
            type="button"
            title={
              owningZoneTitle
                ? `大类：${owningZoneTitle}（点击切换大类颜色）`
                : '选择归属大类颜色'
            }
            aria-label="选择归属大类颜色"
            onClick={(e) => {
              e.stopPropagation();
              onToggleColorPicker(card.id);
            }}
            className="flex h-6 w-6 items-center justify-center rounded-full transition hover:bg-[var(--bg-control-hover)]"
            data-testid={`canvas-card-color-btn-${card.id}`}
          >
            <span
              className={`block h-3.5 w-3.5 rounded-full transition-transform ${
                accentColor
                  ? 'ring-1 ring-black/15'
                  : 'border-[1.5px] border-dashed border-[var(--text-muted)]'
              }`}
              style={accentColor ? { backgroundColor: accentColor } : undefined}
            />
          </button>
          <span aria-hidden="true" className="h-3.5 w-px bg-[var(--border-subtle)]" />
          <button
            type="button"
            title="阅读全文"
            onClick={(e) => {
              e.stopPropagation();
              onOpenReader(card.id);
            }}
            className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
          >
            <BookOpen className="h-3 w-3" />
          </button>
          <button
            type="button"
            title="编辑卡片"
            onClick={(e) => {
              e.stopPropagation();
              onOpenEdit(card.id);
            }}
            className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
          >
            <Edit3 className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Milanote-Style 4-Edge Connection Handles (drag to connect to any other card!) */}
      {!locked &&
        !tourActive &&
        !multiSelected &&
        HANDLE_SIDES.map(({ side, posClass }) => (
          <button
            key={side}
            type="button"
            aria-label={`从${side}边拖出双链连线`}
            title="拖出连线建立双链"
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelect(card.id);
              onStartLinkDrag(card.id, side, e);
            }}
            onClick={(e) => e.stopPropagation()}
            className={`absolute ${posClass} z-20 flex h-4 w-4 cursor-crosshair items-center justify-center rounded-full border-2 border-[var(--accent)] bg-[var(--bg-card)] shadow-xs transition-[opacity,scale] duration-150 hover:scale-125 hover:bg-[var(--accent)] ${
              selected ? 'opacity-100' : 'opacity-0 group-hover/card:opacity-100'
            }`}
            data-testid={`canvas-handle-${card.id}-${side}`}
          />
        ))}
    </article>
  );
};

export const CanvasCardNode = memo(CanvasCardNodeInner);
