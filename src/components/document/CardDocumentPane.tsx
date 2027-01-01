import React, { lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRollStore } from '@/store/useRollStore';
import { getCardIndex } from '@/core/treeRules';
import { loadCardDocumentEditView, loadCardDocumentReadView } from '@/core/preloaders';

const CardDocumentReadView = lazy(loadCardDocumentReadView);
const CardDocumentEditView = lazy(loadCardDocumentEditView);

type ViewportTier = 'mobile' | 'medium' | 'wide';

function getViewportTier(): ViewportTier {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'wide';
  if (window.matchMedia('(min-width: 1280px)').matches) return 'wide';
  if (window.matchMedia('(min-width: 1024px)').matches) return 'medium';
  return 'mobile';
}

function useViewportTier(): ViewportTier {
  const [tier, setTier] = useState<ViewportTier>(getViewportTier);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mqWide = window.matchMedia('(min-width: 1280px)');
    const mqMed = window.matchMedia('(min-width: 1024px)');
    const sync = () => setTier(getViewportTier());
    sync();
    mqWide.addEventListener('change', sync);
    mqMed.addEventListener('change', sync);
    return () => {
      mqWide.removeEventListener('change', sync);
      mqMed.removeEventListener('change', sync);
    };
  }, []);

  return tier;
}

const PaneFallback: React.FC = () => (
  <div className="flex h-full w-full items-center justify-center bg-[var(--bg-card)] text-xs text-[var(--text-muted)]">
    正在载入文档…
  </div>
);

const CardDocumentPaneInner: React.FC = () => {
  const readerCardId = useRollStore((s) => s.readerCardId);
  const editor = useRollStore((s) => s.editor);
  const editingCard = useRollStore((s) => {
    if (!s.editor.open || s.editor.mode !== 'edit' || !s.editor.editingCardId) return null;
    return getCardIndex(s.cards).activeById.get(s.editor.editingCardId) ?? null;
  });
  const sidebarCollapsed = useRollStore((s) => s.settings.sidebarCollapsed);
  const openReader = useRollStore((s) => s.openReader);
  const closeReader = useRollStore((s) => s.closeReader);
  const closeEditor = useRollStore((s) => s.closeEditor);

  const tier = useViewportTier();
  const [readHistory, setReadHistory] = useState<string[]>([]);
  const internalNavRef = useRef(false);

  const isEditMode = editor.open;
  const isReadMode = !isEditMode && Boolean(readerCardId);
  const isOpen = isEditMode || isReadMode;

  // Reset internal link back-stack when pane closes or switches card externally
  useEffect(() => {
    if (!isOpen) {
      setReadHistory([]);
      internalNavRef.current = false;
      return;
    }
    if (isReadMode) {
      if (internalNavRef.current) {
        internalNavRef.current = false;
      } else {
        setReadHistory([]);
      }
    }
  }, [isOpen, isReadMode, readerCardId]);

  const handleClose = useCallback(() => {
    setReadHistory([]);
    if (useRollStore.getState().editor.open) {
      closeEditor();
    }
    if (useRollStore.getState().readerCardId) {
      closeReader();
    }
  }, [closeEditor, closeReader]);

  const handleNavigateLinkedCard = useCallback(
    (peerCardId: string) => {
      if (readerCardId && peerCardId !== readerCardId) {
        internalNavRef.current = true;
        setReadHistory((prev) => [...prev.slice(-19), readerCardId]);
      }
      openReader(peerCardId);
    },
    [readerCardId, openReader]
  );

  const handleStepBack = useCallback(() => {
    setReadHistory((prev) => {
      if (prev.length === 0) return prev;
      const targetId = prev[prev.length - 1];
      internalNavRef.current = true;
      openReader(targetId);
      return prev.slice(0, -1);
    });
  }, [openReader]);

  const paneContent = isEditMode ? (
    <Suspense fallback={<PaneFallback />}>
      <CardDocumentEditView
        key={`edit-${editor.sessionId}-${editor.mode}-${editor.editingCardId ?? 'new'}`}
        mode={editor.mode}
        editingCard={editingCard}
        initialLinkCardId={editor.initialLinkCardId}
        initialCanvasPos={editor.initialCanvasPos}
        onClose={handleClose}
      />
    </Suspense>
  ) : isReadMode && readerCardId ? (
    <Suspense fallback={<PaneFallback />}>
      <CardDocumentReadView
        key={`read-${readerCardId}`}
        cardId={readerCardId}
        canStepBack={readHistory.length > 0}
        onStepBack={handleStepBack}
        onNavigateLinkedCard={handleNavigateLinkedCard}
        onClose={handleClose}
      />
    </Suspense>
  ) : null;

  // PC wide (>=1280px), or medium desktop (1024~1279px) when left sidebar is collapsed:
  // Symmetric docked right split-pane (pushes center stage cleanly, zero dark backdrop)
  const useDockedSplit = tier === 'wide' || (tier === 'medium' && sidebarCollapsed);

  if (useDockedSplit) {
    const dockedWidthClass =
      tier === 'wide' ? 'w-[clamp(460px,38vw,620px)]' : 'w-[clamp(440px,44vw,540px)]';
    return (
      <aside
        aria-label="卡片文档面板"
        className={`relative z-30 h-full shrink-0 overflow-hidden bg-[var(--bg-card)] transition-[width] duration-200 ease-out ${
          isOpen
            ? `${dockedWidthClass} border-l border-[var(--border-subtle)] shadow-[-10px_0_30px_rgba(0,0,0,0.06)]`
            : 'w-0 border-l-0'
        }`}
        data-testid="card-document-pane"
        data-pane-layout="docked"
        data-pane-open={isOpen ? 'true' : 'false'}
      >
        {isOpen && (
          <div className="mc-drawer-right-in h-full w-full">
            {paneContent}
          </div>
        )}
      </aside>
    );
  }

  if (!isOpen) return null;

  // Medium desktop (1024~1279px) with left sidebar open: floating right drawer without blocking left side
  if (tier === 'medium') {
    return (
      <aside
        aria-label="卡片文档面板"
        className="mc-drawer-right-in fixed inset-y-0 right-0 z-40 h-full w-[min(520px,48vw)] border-l border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl"
        data-testid="card-document-pane"
        data-pane-layout="overlay"
        data-pane-open="true"
      >
        {paneContent}
      </aside>
    );
  }

  // Mobile / Android (<1024px): full-screen right push slide-in
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="卡片文档面板"
      className="mc-drawer-right-in fixed inset-0 z-40 h-full w-full bg-[var(--bg-card)]"
      data-testid="card-document-pane"
      data-pane-layout="fullscreen"
      data-pane-open="true"
    >
      {paneContent}
    </div>
  );
};

export const CardDocumentPane = memo(CardDocumentPaneInner);
