import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Compass, Edit3, Link2, Plus, Trash2, Unlink2, X } from 'lucide-react';
import type { Card } from '@/types';

const MENU_WIDTH_PX = 216;
const MENU_EST_HEIGHT_PX = 250;

interface CardActionMenuProps {
  card: Card;
  anchor: { x: number; y: number };
  align?: 'end' | 'start';
  onClose: () => void;
  onEdit: () => void;
  onManageLinks?: () => void;
  onCreateLinkedCard?: () => void;
  onLocateOnCanvas?: () => void;
  onDisconnectLink?: () => void;
  onMoveToTrash: () => void;
}

export const CardActionMenu: React.FC<CardActionMenuProps> = ({
  card,
  anchor,
  align = 'end',
  onClose,
  onEdit,
  onManageLinks,
  onCreateLinkedCard,
  onLocateOnCanvas,
  onDisconnectLink,
  onMoveToTrash,
}) => {
  const openedAtRef = useRef(performance.now());

  useEffect(() => {
    openedAtRef.current = performance.now();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onResize = () => onClose();
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [card.id, anchor.x, anchor.y, onClose]);

  if (typeof document === 'undefined') return null;

  const isMobileViewport = window.innerWidth < 640;

  let popoverStyle: React.CSSProperties | undefined;
  if (!isMobileViewport) {
    const pad = 12;
    const rawLeft = align === 'start' ? anchor.x : anchor.x - MENU_WIDTH_PX;
    const left = Math.max(pad, Math.min(rawLeft, window.innerWidth - MENU_WIDTH_PX - pad));
    const fitsBelow = anchor.y + MENU_EST_HEIGHT_PX + pad <= window.innerHeight;
    const top = fitsBelow
      ? Math.max(pad, anchor.y + 6)
      : Math.max(pad, anchor.y - MENU_EST_HEIGHT_PX - 6);
    popoverStyle = {
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      width: `${MENU_WIDTH_PX}px`,
    };
  }

  const runAction = (fn: () => void) => {
    onClose();
    fn();
  };

  const itemClass = (mobile: boolean) =>
    mobile
      ? 'flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left text-sm font-medium text-[var(--text-primary)] transition-colors active:bg-[var(--bg-control-hover)]'
      : 'flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-control-hover)]';

  const iconClass = (mobile: boolean, accent = false) =>
    `${mobile ? 'h-4 w-4' : 'h-3.5 w-3.5'} shrink-0 ${accent ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'}`;

  const renderMenuBody = (mobile: boolean) => (
    <div className={mobile ? 'space-y-1.5' : 'mt-1 space-y-0.5'}>
      <button
        type="button"
        role="menuitem"
        onClick={() => runAction(onEdit)}
        className={itemClass(mobile)}
        data-testid="card-menu-edit"
      >
        <Edit3 className={iconClass(mobile)} />
        <span>编辑卡片</span>
      </button>

      {onManageLinks && (
        <button
          type="button"
          role="menuitem"
          onClick={() => runAction(onManageLinks)}
          className={itemClass(mobile)}
          data-testid="card-menu-links"
        >
          <Link2 className={iconClass(mobile, true)} />
          <span>管理双链关联</span>
        </button>
      )}

      {onCreateLinkedCard && (
        <button
          type="button"
          role="menuitem"
          onClick={() => runAction(onCreateLinkedCard)}
          className={itemClass(mobile)}
          data-testid="card-menu-create-linked"
        >
          <Plus className={iconClass(mobile, true)} />
          <span>新建关联卡片</span>
        </button>
      )}

      {onLocateOnCanvas && (
        <button
          type="button"
          role="menuitem"
          onClick={() => runAction(onLocateOnCanvas)}
          className={itemClass(mobile)}
          data-testid="card-menu-locate-canvas"
        >
          <Compass className={iconClass(mobile, true)} />
          <span>在思考画布中定位</span>
        </button>
      )}

      {onDisconnectLink && (
        <button
          type="button"
          role="menuitem"
          onClick={() => runAction(onDisconnectLink)}
          className={itemClass(mobile)}
          data-testid="card-menu-disconnect"
        >
          <Unlink2 className={iconClass(mobile, true)} />
          <span>断开此双链</span>
        </button>
      )}

      <div className="my-1 h-px bg-[var(--border-subtle)]" />

      <button
        type="button"
        role="menuitem"
        onClick={() => runAction(onMoveToTrash)}
        className={
          mobile
            ? 'flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left text-sm font-semibold transition-opacity active:opacity-80'
            : 'flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-colors hover:bg-[var(--danger-soft)]'
        }
        style={{
          color: 'var(--danger-text)',
          backgroundColor: mobile ? 'var(--danger-soft)' : undefined,
        }}
        data-testid="card-menu-delete"
      >
        <Trash2 className={mobile ? 'h-4 w-4 shrink-0' : 'h-3.5 w-3.5 shrink-0'} />
        <span>移入回收站</span>
      </button>
    </div>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-50"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (performance.now() - openedAtRef.current < 220) return;
        onClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      data-testid="card-action-menu-backdrop"
    >
      {isMobileViewport ? (
        <div
          className="mc-fade-in flex h-full w-full items-end justify-center"
          style={{ backgroundColor: 'var(--bg-overlay)' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="mc-sheet-in w-full max-w-md rounded-t-3xl border-t border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 pt-3.5 pb-6 shadow-2xl"
            role="menu"
            aria-label={`操作卡片「${card.title}」`}
            data-testid="card-action-menu"
          >
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[10.5px] font-medium text-[var(--text-muted)]">灵感卡片</div>
                <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {card.title}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭菜单"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderMenuBody(true)}
          </div>
        </div>
      ) : (
        <div
          style={{
            ...popoverStyle,
            boxShadow: '0 14px 36px rgba(0, 0, 0, 0.18)',
          }}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="mc-zoom-in fixed rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-1.5"
          role="menu"
          aria-label={`操作卡片「${card.title}」`}
          data-testid="card-action-menu"
        >
          <div className="truncate border-b border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-muted)]">
            {card.title}
          </div>
          {renderMenuBody(false)}
        </div>
      )}
    </div>,
    document.body
  );
};

export default CardActionMenu;
