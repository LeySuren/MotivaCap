let cardEditorPromise: Promise<typeof import('@/components/editor/CardEditorModal')> | null = null;
let thinkingCanvasPromise: Promise<typeof import('@/components/canvas/ThinkingCanvas')> | null = null;

export function loadCardEditorModal() {
  if (!cardEditorPromise) {
    cardEditorPromise = import('@/components/editor/CardEditorModal');
  }
  return cardEditorPromise.then((m) => ({ default: m.CardEditorModal }));
}

export function preloadCardEditor(): void {
  if (!cardEditorPromise) {
    cardEditorPromise = import('@/components/editor/CardEditorModal');
    cardEditorPromise.catch(() => {
      cardEditorPromise = null;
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
