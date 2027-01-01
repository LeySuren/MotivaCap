let cardDocReadPromise: Promise<typeof import('@/components/document/CardDocumentReadView')> | null = null;
let cardDocEditPromise: Promise<typeof import('@/components/document/CardDocumentEditView')> | null = null;
let thinkingCanvasPromise: Promise<typeof import('@/components/canvas/ThinkingCanvas')> | null = null;

export function loadCardDocumentReadView() {
  if (!cardDocReadPromise) {
    cardDocReadPromise = import('@/components/document/CardDocumentReadView');
  }
  return cardDocReadPromise.then((m) => ({ default: m.CardDocumentReadView }));
}

export function loadCardDocumentEditView() {
  if (!cardDocEditPromise) {
    cardDocEditPromise = import('@/components/document/CardDocumentEditView');
  }
  return cardDocEditPromise.then((m) => ({ default: m.CardDocumentEditView }));
}

export function preloadCardEditor(): void {
  if (!cardDocEditPromise) {
    cardDocEditPromise = import('@/components/document/CardDocumentEditView');
    cardDocEditPromise.catch(() => {
      cardDocEditPromise = null;
    });
  }
}

export function loadThinkingCanvas() {
  if (!thinkingCanvasPromise) {
    thinkingCanvasPromise = import('@/components/canvas/ThinkingCanvas');
  }
  return thinkingCanvasPromise.then((m) => ({ default: m.ThinkingCanvas }));
}

export function preloadThinkingCanvas(): void {
  if (!thinkingCanvasPromise) {
    thinkingCanvasPromise = import('@/components/canvas/ThinkingCanvas');
    thinkingCanvasPromise.catch(() => {
      thinkingCanvasPromise = null;
    });
  }
}
