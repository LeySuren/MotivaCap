import { describe, expect, it } from 'vitest';
import {
  buildRoundQueue,
  createInitialPlayState,
  peekNextCardId,
  peekPrevCardId,
  stepNextCard,
  stepPrevCard,
  switchPlayMode,
  syncPlayState,
} from '@/core/shuffleEngine';

function createSeededRng(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('shuffleEngine', () => {
  it('visits every card exactly once per bag round and never repeats at round boundary', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const rng = createSeededRng(100);
    let state = createInitialPlayState('root', ids, 'shuffle', null, rng);

    const round1: string[] = [state.queue[state.cursor]];
    for (let i = 1; i < ids.length; i += 1) {
      state = stepNextCard(state, ids, rng);
      round1.push(state.queue[state.cursor]);
    }
    expect(new Set(round1).size).toBe(ids.length);

    // Cross into round 2 -> first card must differ from last card of round 1
    const lastOfRound1 = round1[round1.length - 1];
    state = stepNextCard(state, ids, rng);
    const firstOfRound2 = state.queue[state.cursor];
    expect(firstOfRound2).not.toBe(lastOfRound1);

    // Finish round 2 and verify full coverage again
    const round2: string[] = [firstOfRound2];
    for (let i = 1; i < ids.length; i += 1) {
      state = stepNextCard(state, ids, rng);
      round2.push(state.queue[state.cursor]);
    }
    expect(new Set(round2).size).toBe(ids.length);
  });

  it('supports sequential infinite loop forward and backward', () => {
    const ids = ['c1', 'c2', 'c3'];
    let state = createInitialPlayState('root', ids, 'sequential');
    expect(state.queue[state.cursor]).toBe('c1');

    state = stepNextCard(state, ids);
    expect(state.queue[state.cursor]).toBe('c2');
    state = stepNextCard(state, ids);
    expect(state.queue[state.cursor]).toBe('c3');
    // Wrap around
    state = stepNextCard(state, ids);
    expect(state.queue[state.cursor]).toBe('c1');

    // Go back across round boundary via history
    state = stepPrevCard(state, ids);
    expect(state.queue[state.cursor]).toBe('c3');
  });

  it('handles single-card and empty decks gracefully', () => {
    let empty = createInitialPlayState('root', [], 'shuffle');
    empty = stepNextCard(empty, []);
    expect(empty.queue).toEqual([]);

    let single = createInitialPlayState('root', ['only'], 'shuffle');
    single = stepNextCard(single, ['only']);
    expect(single.queue[single.cursor]).toBe('only');
    single = stepPrevCard(single, ['only']);
    expect(single.queue[single.cursor]).toBe('only');
  });

  it('syncs newly created and deleted cards without losing current card position', () => {
    const rng = createSeededRng(7);
    const initial = createInitialPlayState('root', ['a', 'b', 'c'], 'shuffle', 'b', rng);
    expect(initial.queue[initial.cursor]).toBe('b');

    // Add 'd', delete 'a'
    const synced = syncPlayState(initial, ['b', 'c', 'd'], rng);
    expect(synced.queue[synced.cursor]).toBe('b');
    expect(new Set(synced.queue)).toEqual(new Set(['b', 'c', 'd']));
  });

  it('switches play mode while keeping currently viewed card focused', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const rng = createSeededRng(13);
    const seq = createInitialPlayState('root', ids, 'sequential', 'c');
    expect(seq.queue[seq.cursor]).toBe('c');

    const shuffled = switchPlayMode(seq, ids, 'shuffle', rng);
    expect(shuffled.playMode).toBe('shuffle');
    expect(shuffled.queue[shuffled.cursor]).toBe('c');
    expect(buildRoundQueue(ids, 'shuffle', 'c', rng)[0]).not.toBe('c');
  });

  it('maintains seamless lookahead across 60 consecutive swipes with exact peekNext/peekPrev parity', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const rng = createSeededRng(99);
    let state = createInitialPlayState('root', ids, 'shuffle', null, rng);

    let prevId = state.queue[state.cursor];
    for (let step = 0; step < 60; step += 1) {
      const predictedNext = peekNextCardId(state, ids);
      expect(predictedNext).not.toBeNull();
      expect(predictedNext).not.toBe(prevId);

      state = stepNextCard(state, ids, rng);
      const actual = state.queue[state.cursor];
      expect(actual).toBe(predictedNext);
      expect(peekPrevCardId(state, ids)).toBe(prevId);
      // Queue memory stays bounded via prefix trimming
      expect(state.queue.length).toBeLessThan(80);
      prevId = actual;
    }
  });
});
