import type { StateCreator, StoreMutatorIdentifier } from 'zustand';

export const HISTORY_LIMIT = 50;

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  /** Forget all history (new project). */
  clearHistory: () => void;
}

type History = <
  T extends HistoryState,
  Mps extends [StoreMutatorIdentifier, unknown][] = [],
  Mcs extends [StoreMutatorIdentifier, unknown][] = [],
>(
  keys: readonly (keyof T)[],
  initializer: StateCreator<T, Mps, Mcs>,
) => StateCreator<T, Mps, Mcs>;

type Snapshot = Record<string, unknown>;

/**
 * Undo/redo for a fixed set of top-level keys. Any `set` that changes one of `keys` (by reference)
 * pushes the previous values onto the undo stack (capped at HISTORY_LIMIT) and clears redo.
 * Callers commit only finished edits (gesture end, panel tap), so each entry is one user action.
 */
export const history: History = (keys, initializer) => (set, get, api) => {
  const past: Snapshot[] = [];
  let future: Snapshot[] = [];
  let silent = false;

  const pick = (s: object): Snapshot => {
    const out: Snapshot = {};
    for (const k of keys)
      out[k as string] = (s as Record<string, unknown>)[k as string];
    return out;
  };
  const changed = (a: Snapshot, b: Snapshot) =>
    keys.some(k => a[k as string] !== b[k as string]);
  const flags = () => ({
    canUndo: past.length > 0,
    canRedo: future.length > 0,
  });

  const tracked: typeof set = ((partial: unknown, replace?: boolean) => {
    const before = pick(get());
    (set as (p: unknown, r?: boolean) => void)(partial, replace);
    if (silent) return;
    if (changed(before, pick(get()))) {
      past.push(before);
      if (past.length > HISTORY_LIMIT) past.shift();
      future = [];
      (set as (p: unknown) => void)(flags());
    }
  }) as typeof set;

  const restore = (snap: Snapshot) => {
    silent = true;
    try {
      (set as (p: unknown) => void)({ ...snap, ...flags() });
    } finally {
      silent = false;
    }
  };

  const state = initializer(tracked, get, api);
  return {
    ...state,
    canUndo: false,
    canRedo: false,
    undo: () => {
      const prev = past.pop();
      if (!prev) return;
      future.push(pick(get()));
      restore(prev);
    },
    redo: () => {
      const next = future.pop();
      if (!next) return;
      past.push(pick(get()));
      restore(next);
    },
    clearHistory: () => {
      past.length = 0;
      future = [];
      silent = true;
      try {
        (set as (p: unknown) => void)(flags());
      } finally {
        silent = false;
      }
    },
  };
};
