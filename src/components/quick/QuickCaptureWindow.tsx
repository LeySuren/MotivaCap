import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlignLeft, ArrowUp, Image as ImageIcon, Inbox, X } from 'lucide-react';
import type { QuickCapturePayload } from '@/types';
import { applyThemeToDocument, normalizeThemePalette } from '@/core/themes';
import {
  EVENT_QUICK_CAPTURE_FOCUS,
  hideDesktopQuickCaptureWindow,
  isDesktopTauriRuntime,
  isMacPlatform,
  resizeDesktopQuickCaptureWindow,
  submitDesktopQuickCapture,
} from '@/core/desktopQuickCapture';

function syncThemeFromStorage(): void {
  try {
    const raw = localStorage.getItem('motivacap.theme.v1');
    const saved = raw ? (JSON.parse(raw) as { palette?: string; mode?: string }) : null;
    const palette = normalizeThemePalette(saved?.palette);
    const mode =
      saved?.mode === 'light' || saved?.mode === 'dark' || saved?.mode === 'system'
        ? saved.mode
        : 'system';
    applyThemeToDocument(palette, mode);
  } catch {
    // Fallback to document defaults
  }
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image'));
    reader.readAsDataURL(blob);
  });
}

export const QuickCaptureWindow: React.FC = () => {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [bodyOpen, setBodyOpen] = useState(false);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [webSavedHint, setWebSavedHint] = useState<string | null>(null);

  const titleRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const mac = isMacPlatform();

  // Keep outer transparent chrome (#root included!) & live theme synchronized with main window
  useEffect(() => {
    document.documentElement.setAttribute('data-quick-capture', 'true');
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    const rootEl = document.getElementById('root');
    if (rootEl) rootEl.style.background = 'transparent';
    syncThemeFromStorage();

    const onStorage = (e: StorageEvent) => {
      if (e.key === 'motivacap.theme.v1') syncThemeFromStorage();
    };
    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    const onSchemeChange = () => syncThemeFromStorage();

    window.addEventListener('storage', onStorage);
    mq?.addEventListener('change', onSchemeChange);
    return () => {
      window.removeEventListener('storage', onStorage);
      mq?.removeEventListener('change', onSchemeChange);
    };
  }, []);

  // Re-focus title input cleanly whenever Rust shows the pre-warmed window
  useEffect(() => {
    titleRef.current?.focus();
    if (!isDesktopTauriRuntime()) return;

    let unlisten: (() => void) | null = null;
    let disposed = false;
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen(EVENT_QUICK_CAPTURE_FOCUS, () => {
          syncThemeFromStorage();
          setTimeout(() => {
            titleRef.current?.focus();
            titleRef.current?.select();
          }, 20);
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
  }, []);

  // Dynamically resize the borderless floating window to exact card height + generous shadow cushion
  // (pt-5 = 20px, pb-9 = 36px -> 56px total vertical cushion so box-shadow is never clipped at window edge)
  useEffect(() => {
    const syncWindowHeight = () => {
      const cardHeight = cardRef.current?.offsetHeight ?? (bodyOpen ? 216 : 96);
      void resizeDesktopQuickCaptureWindow(Math.ceil(cardHeight + 56));
    };
    syncWindowHeight();

    const cardEl = cardRef.current;
    if (!cardEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncWindowHeight());
    ro.observe(cardEl);
    return () => ro.disconnect();
  }, [bodyOpen, imageDataUrl]);

  const resetForm = useCallback(() => {
    setTitle('');
    setBody('');
    setBodyOpen(false);
    setImageDataUrl(null);
  }, []);

  const handleDismiss = useCallback(() => {
    resetForm();
    void hideDesktopQuickCaptureWindow();
  }, [resetForm]);

  const canSubmit = title.trim().length > 0 || body.trim().length > 0 || Boolean(imageDataUrl);

  const handleSubmit = useCallback(async () => {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    const payload: QuickCapturePayload = {
      title: title.trim(),
      contentMd: body.trim(),
      imageDataUrl,
      createdAt: Date.now(),
    };
    try {
      if (isDesktopTauriRuntime()) {
        await submitDesktopQuickCapture(payload);
        resetForm();
      } else {
        // Standalone browser preview fallback (?mode=quick-capture)
        resetForm();
        setWebSavedHint('已收录至 Unsorted');
        setTimeout(() => setWebSavedHint(null), 1600);
      }
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, submitting, title, body, imageDataUrl, resetForm]);

  const handlePaste = useCallback(async (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (!blob) continue;
        e.preventDefault();
        try {
          const dataUrl = await readBlobAsDataUrl(blob);
          if (dataUrl) setImageDataUrl(dataUrl);
        } catch {
          // Ignore unreadable clipboard image
        }
        break;
      }
    }
  }, []);

  // Global Esc shortcut inside quick window
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleDismiss();
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleSubmit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDismiss, handleSubmit]);

  return (
    <div
      className="flex h-full w-full items-start justify-center px-7 pt-5 pb-9 select-none"
      style={{ background: 'transparent' }}
      data-testid="quick-capture-window"
    >
      <div
        ref={cardRef}
        className="w-full max-w-[544px] overflow-hidden rounded-[22px] border border-[var(--border-strong)] bg-[var(--bg-card)]"
        style={{
          boxShadow:
            '0 10px 24px rgba(0, 0, 0, 0.22), 0 2px 6px rgba(0, 0, 0, 0.12)',
        }}
      >
        {/* Top Row: Draggable Subtle Header + Unsorted Inbox Pill */}
        <div
          data-tauri-drag-region=""
          className="flex items-center justify-between px-4 pt-3 pb-1"
        >
          <div
            data-tauri-drag-region=""
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-card-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]"
          >
            <Inbox className="h-3 w-3 text-[var(--accent)]" />
            <span>Unsorted</span>
          </div>

          <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
            {webSavedHint ? (
              <span className="font-medium text-[var(--success-text)]">{webSavedHint}</span>
            ) : (
              <span>{bodyOpen ? `${mac ? '⌘' : 'Ctrl'} + Enter 保存` : 'Enter 秒存 · Tab 补正文'}</span>
            )}
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="关闭速记窗"
              title="取消 (Esc)"
              className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
              data-testid="quick-capture-close-btn"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Main Title Input Row */}
        <div className="flex items-center gap-2 px-4 pt-1.5 pb-3">
          <input
            ref={titleRef}
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onPaste={(e) => void handlePaste(e)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Tab' && !e.shiftKey) {
                e.preventDefault();
                setBodyOpen(true);
                setTimeout(() => bodyRef.current?.focus(), 20);
              } else if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                if (!bodyOpen) {
                  e.preventDefault();
                  void handleSubmit();
                } else {
                  e.preventDefault();
                  bodyRef.current?.focus();
                }
              }
            }}
            placeholder="记一条灵感…"
            maxLength={160}
            className="min-w-0 flex-1 bg-transparent text-[16px] font-semibold tracking-tight text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-muted)] focus:outline-none"
            data-testid="quick-capture-title-input"
          />

          <button
            type="button"
            onClick={() => {
              setBodyOpen((prev) => {
                const next = !prev;
                if (next) setTimeout(() => bodyRef.current?.focus(), 20);
                else setTimeout(() => titleRef.current?.focus(), 20);
                return next;
              });
            }}
            title={bodyOpen ? '收起正文' : '补充正文 (Tab)'}
            aria-label={bodyOpen ? '收起正文' : '补充正文'}
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${
              bodyOpen
                ? 'bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
                : 'text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]'
            }`}
            data-testid="quick-capture-expand-body-btn"
          >
            <AlignLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={!canSubmit || submitting}
            onClick={() => void handleSubmit()}
            title={bodyOpen ? `保存 (${mac ? '⌘' : 'Ctrl'} + Enter)` : '保存 (Enter)'}
            aria-label="保存到 Unsorted"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs transition hover:bg-[var(--accent-hover)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
            data-testid="quick-capture-submit-btn"
          >
            <ArrowUp className="h-4 w-4 stroke-[2.6]" />
          </button>
        </div>

        {/* Optional Expandable Body Textarea */}
        {bodyOpen && (
          <div className="border-t border-[var(--border-subtle)] px-4 py-2.5">
            <textarea
              ref={bodyRef}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onPaste={(e) => void handlePaste(e)}
              rows={4}
              placeholder="补充几句想法，或直接粘贴截图…"
              className="w-full resize-none bg-transparent text-[13px] leading-relaxed text-[var(--text-secondary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              data-testid="quick-capture-body-input"
            />
          </div>
        )}

        {/* Optional Pasted Clipboard Image Thumbnail Strip */}
        {imageDataUrl && (
          <div className="flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-4 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src={imageDataUrl}
                alt="已粘贴截图"
                className="h-12 w-16 shrink-0 rounded-lg border border-[var(--border-subtle)] object-cover"
              />
              <div className="flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
                <ImageIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>已附加剪贴板图片</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setImageDataUrl(null)}
              aria-label="移除粘贴图片"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--danger-soft)] hover:text-[var(--danger-text)]"
              data-testid="quick-capture-remove-image-btn"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
