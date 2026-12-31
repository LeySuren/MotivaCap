import type { DeckPlayState, PlayMode } from '@/types';

export type RngFn = () => number;

const MAX_HISTORY = 100;
const MAX_CONSUMED_PREFIX = 48;

/**
 * Standard Fisher-Yates shuffle returning a new array.
 */
export function fisherYatesShuffle<T>(items: readonly T[], rng: RngFn = Math.random): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Builds a fresh single round queue.
 * In shuffle mode, guarantees the first card of the new round differs from `avoidFirstId`
 * whenever there are at least 2 cards, preventing immediate repeats across round boundaries.
 */
export function buildRoundQueue(
  cardIds: readonly string[],
  playMode: PlayMode,
  avoidFirstId?: string | null,
  rng: RngFn = Math.random
): string[] {
  if (cardIds.length === 0) return [];
  if (playMode === 'sequential') {
    return [...cardIds];
  }
  const shuffled = fisherYatesShuffle(cardIds, rng);
  if (shuffled.length > 1 && avoidFirstId && shuffled[0] === avoidFirstId) {
    const swapIdx = 1 + Math.floor(rng() * (shuffled.length - 1));
    [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
  }
  return shuffled;
}

/**
 * Ensures the rolling queue ALWAYS has upcoming lookahead cards beyond the current round boundary
 * so swiping past the last card of a round is 100% seamless with zero boundary hitch.
 * Also trims old consumed items far behind the cursor so memory stays compact.
 */
export function ensureLookahead(
  state: DeckPlayState,
  activeCardIds: readonly string[],
  rng: RngFn = Math.random
): DeckPlayState {
  if (activeCardIds.length === 0) {
    return { ...state, queue: [], cursor: 0 };
  }
  if (activeCardIds.length === 1) {
    return { ...state, queue: [activeCardIds[0]], cursor: 0 };
  }

  let queue = state.queue;
  let cursor = Math.max(0, Math.min(state.cursor, Math.max(0, queue.length - 1)));

  if (queue.length === 0) {
    queue = buildRoundQueue(activeCardIds, state.playMode, null, rng);
    cursor = 0;
  }

  // Keep at least 2 upcoming cards ahead of cursor at all times (pre-generating next round early)
  const minAhead = Math.max(2, Math.min(activeCardIds.length, 4));
  let mutated = false;
  while (queue.length - 1 - cursor < minAhead) {
    const lastId = queue[queue.length - 1];
    const nextRound = buildRoundQueue(activeCardIds, state.playMode, lastId, rng);
    queue = mutated ? [...queue, ...nextRound] : [...queue, ...nextRound];
    mutated = true;
  }

  // Trim very old consumed prefix while keeping a comfortable buffer behind cursor for instant back-swipe
  if (cursor > MAX_CONSUMED_PREFIX) {
    const trimCount = cursor - 16;
    queue = queue.slice(trimCount);
    cursor -= trimCount;
    mutated = true;
  }

  if (!mutated && cursor === state.cursor) {
    return state;
  }

  return {
    ...state,
    queue,
    cursor,
  };
}

export function createInitialPlayState(
  deckKey: string,
  cardIds: readonly string[],
  playMode: PlayMode = 'shuffle',
  focusCardId?: string | null,
  rng: RngFn = Math.random
): DeckPlayState {
  const round = buildRoundQueue(cardIds, playMode, null, rng);
  let cursor = 0;

  if (focusCardId && round.length > 0) {
    const idx = round.indexOf(focusCardId);
    if (idx !== -1) {
      if (playMode === 'shuffle' && idx > 0) {
        round.splice(idx, 1);
        round.unshift(focusCardId);
        cursor = 0;
      } else {
        cursor = idx;
      }
    }
  }

  const base: DeckPlayState = {
    deckKey,
    playMode,
    queue: round,
    cursor,
    history: [],
    updatedAt: Date.now(),
  };

  return ensureLookahead(base, cardIds, rng);
}

/**
 * Synchronizes an existing play state when cards are added, deleted, or reordered,
 * preserving the currently viewed card whenever possible and topping up lookahead.
 */
export function syncPlayState(
  state: DeckPlayState,
  activeCardIds: readonly string[],
  rng: RngFn = Math.random
): DeckPlayState {
  if (activeCardIds.length === 0) {
    return {
      ...state,
      queue: [],
      cursor: 0,
      history: [],
      updatedAt: Date.now(),
    };
  }

  const activeSet = new Set(activeCardIds);
  const currentId = state.queue[state.cursor] ?? null;
  const cleanedHistory = state.history.filter((id) => activeSet.has(id));

  if (state.playMode === 'sequential') {
    const baseRound = [...activeCardIds];
    const nextCursor = currentId && activeSet.has(currentId) ? baseRound.indexOf(currentId) : 0;
    return ensureLookahead(
      {
        ...state,
        queue: baseRound,
        cursor: Math.max(0, nextCursor),
        history: cleanedHistory,
        updatedAt: Date.now(),
      },
      activeCardIds,
      rng
    );
  }

  // Shuffle mode: keep remaining valid queue items, drop removed cards, insert newly created cards smoothly
  const filteredQueue = state.queue.filter((id) => activeSet.has(id));
  if (filteredQueue.length === 0) {
    return createInitialPlayState(state.deckKey, activeCardIds, 'shuffle', null, rng);
  }

  let nextCursor = currentId ? filteredQueue.indexOf(currentId, Math.max(0, state.cursor - 2)) : 0;
  if (nextCursor === -1 && currentId) {
    nextCursor = filteredQueue.indexOf(currentId);
  }
  if (nextCursor === -1) {
    nextCursor = Math.min(state.cursor, filteredQueue.length - 1);
  }

  // Ensure any brand-new cards appear in the upcoming window
  const upcomingSlice = filteredQueue.slice(nextCursor);
  const inUpcoming = new Set(upcomingSlice);
  const missing = activeCardIds.filter((id) => !inUpcoming.has(id));

  if (missing.length > 0) {
    const shuffledMissing = fisherYatesShuffle(missing, rng);
    for (const id of shuffledMissing) {
      const minPos = Math.min(nextCursor + 1, filteredQueue.length);
      const maxPos = Math.min(filteredQueue.length, nextCursor + activeCardIds.length);
      const insertPos = minPos + Math.floor(rng() * (maxPos - minPos + 1));
      filteredQueue.splice(insertPos, 0, id);
    }
  }

  // Prevent adjacent duplicates if deletions brought two identical lookahead entries side-by-side
  const deduped: string[] = [];
  let adjustedCursor = nextCursor;
  for (let i = 0; i < filteredQueue.length; i += 1) {
    const id = filteredQueue[i];
    if (deduped.length > 0 && deduped[deduped.length - 1] === id) {
      if (i <= nextCursor) adjustedCursor -= 1;
      continue;
    }
    deduped.push(id);
  }

  return ensureLookahead(
    {
      ...state,
      queue: deduped,
      cursor: Math.max(0, Math.min(adjustedCursor, deduped.length - 1)),
      history: cleanedHistory,
      updatedAt: Date.now(),
    },
    activeCardIds,
    rng
  );
}

/**
 * O(1) peek of the exact next card ID so the UI can pre-render Slot +1 ahead of time.
 */
export function peekNextCardId(
  state: DeckPlayState | undefined,
  activeCardIds: readonly string[]
): string | null {
  if (activeCardIds.length === 0) return null;
  if (activeCardIds.length === 1) return activeCardIds[0];
  if (!state || state.queue.length === 0) return activeCardIds[1] ?? activeCardIds[0];

  const nextId = state.queue[state.cursor + 1];
  if (nextId && activeCardIds.includes(nextId)) {
    return nextId;
  }
  const currentId = state.queue[state.cursor];
  return activeCardIds.find((id) => id !== currentId) ?? activeCardIds[0];
}

/**
 * O(1) peek of the exact previous card ID so the UI can pre-render Slot -1 ahead of time.
 */
export function peekPrevCardId(
  state: DeckPlayState | undefined,
  activeCardIds: readonly string[]
): string | null {
  if (activeCardIds.length === 0) return null;
  if (activeCardIds.length === 1) return activeCardIds[0];
  if (!state || state.queue.length === 0) return activeCardIds[activeCardIds.length - 1];

  if (state.cursor > 0) {
    const prevInQueue = state.queue[state.cursor - 1];
    if (prevInQueue && activeCardIds.includes(prevInQueue)) {
      return prevInQueue;
    }
  }
  if (state.history.length > 0) {
    for (let i = state.history.length - 1; i >= 0; i -= 1) {
      if (activeCardIds.includes(state.history[i])) {
        return state.history[i];
      }
    }
  }
  const currentId = state.queue[state.cursor];
  for (let i = activeCardIds.length - 1; i >= 0; i -= 1) {
    if (activeCardIds[i] !== currentId) return activeCardIds[i];
  }
  return activeCardIds[0];
}

/**
 * Advances seamlessly to the next card in the pre-buffered infinite stream.
 */
export function stepNextCard(
  state: DeckPlayState,
  activeCardIds: readonly string[],
  rng: RngFn = Math.random
): DeckPlayState {
  if (activeCardIds.length === 0) {
    return { ...state, queue: [], cursor: 0, updatedAt: Date.now() };
  }

  const prepared = ensureLookahead(state, activeCardIds, rng);
  const currentId = prepared.queue[prepared.cursor];
  const nextHistory = currentId
    ? [...prepared.history.slice(-(MAX_HISTORY - 1)), currentId]
    : prepared.history;

  if (activeCardIds.length === 1) {
    return {
      ...prepared,
      queue: [activeCardIds[0]],
      cursor: 0,
      history: nextHistory,
      updatedAt: Date.now(),
    };
  }

  const advanced: DeckPlayState = {
    ...prepared,
    cursor: prepared.cursor + 1,
    history: nextHistory,
    updatedAt: Date.now(),
  };

  return ensureLookahead(advanced, activeCardIds, rng);
}

/**
 * Moves seamlessly back to the previous card.
 */
export function stepPrevCard(
  state: DeckPlayState,
  activeCardIds: readonly string[],
  rng: RngFn = Math.random
): DeckPlayState {
  if (activeCardIds.length <= 1) {
    return ensureLookahead(state, activeCardIds, rng);
  }

  const prepared = ensureLookahead(state, activeCardIds, rng);

  if (prepared.cursor > 0) {
    const nextHistory = prepared.history.length > 0 ? prepared.history.slice(0, -1) : [];
    return {
      ...prepared,
      cursor: prepared.cursor - 1,
      history: nextHistory,
      updatedAt: Date.now(),
    };
  }

  // At cursor 0: pop from history or wrap smoothly by prepending the target card
  const prevId = peekPrevCardId(prepared, activeCardIds);
  if (!prevId) return prepared;

  const nextHistory = prepared.history.length > 0 ? prepared.history.slice(0, -1) : [];
  return ensureLookahead(
    {
      ...prepared,
      queue: [prevId, ...prepared.queue],
      cursor: 0,
      history: nextHistory,
      updatedAt: Date.now(),
    },
    activeCardIds,
    rng
  );
}

export function jumpToCard(
  state: DeckPlayState,
  activeCardIds: readonly string[],
  targetCardId: string,
  rng: RngFn = Math.random
): DeckPlayState {
  const synced = syncPlayState(state, activeCardIds, rng);
  if (!activeCardIds.includes(targetCardId)) return synced;

  const currentId = synced.queue[synced.cursor];
  if (currentId === targetCardId) return synced;

  const nextHistory = currentId
    ? [...synced.history.slice(-(MAX_HISTORY - 1)), currentId]
    : synced.history;

  // Prefer finding target ahead of current cursor to keep stream smooth
  let idx = synced.queue.indexOf(targetCardId, synced.cursor);
  if (idx === -1) {
    idx = synced.queue.indexOf(targetCardId);
  }

  if (idx !== -1) {
    return ensureLookahead(
      {
        ...synced,
        cursor: idx,
        history: nextHistory,
        updatedAt: Date.now(),
      },
      activeCardIds,
      rng
    );
  }

  return createInitialPlayState(synced.deckKey, activeCardIds, synced.playMode, targetCardId, rng);
}

export function switchPlayMode(
  state: DeckPlayState,
  activeCardIds: readonly string[],
  newMode: PlayMode,
  rng: RngFn = Math.random
): DeckPlayState {
  if (state.playMode === newMode) {
    return syncPlayState(state, activeCardIds, rng);
  }
  const currentId = state.queue[state.cursor] ?? null;
  const fresh = createInitialPlayState(state.deckKey, activeCardIds, newMode, currentId, rng);
  return {
    ...fresh,
    history: state.history,
  };
}
