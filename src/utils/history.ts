/**
 * Undo/redo stacks for the Studio's editable document.
 *
 * Pure on purpose: the app owns the present state, and this module only decides
 * where a change lands in the two stacks. That keeps the rules — folding a burst
 * of edits into one step, capping how far back the Studio remembers, and never
 * letting redo outlive the edit that invalidated it — unit testable without a
 * browser.
 */

export interface History<T> {
  /** States before the present one, oldest first. */
  past: T[];
  /** States undone from the present, next one first. */
  future: T[];
  /**
   * When the last change was recorded, used to fold a burst of edits into one
   * step. Zero means "sealed", so the next change always starts a fresh step.
   */
  lastChangeAt: number;
}

/** How many steps back the Studio remembers. */
export const MAX_HISTORY_STEPS = 100;

/**
 * Changes closer together than this share one undo step. A slider drag fires an
 * update every few milliseconds; without folding, one drag would cost dozens of
 * presses of Ctrl+Z to walk back.
 */
export const HISTORY_COALESCE_MS = 400;

export function createHistory<T>(): History<T> {
  return { past: [], future: [], lastChangeAt: 0 };
}

/**
 * Records that `present` was just replaced by `next`.
 *
 * The redo trail is dropped, because a new edit invalidates it — the states that
 * were undone no longer follow from what is on screen.
 */
export function recordChange<T>(
  history: History<T>,
  present: T,
  next: T,
  at: number,
  coalesceMs = HISTORY_COALESCE_MS
): History<T> {
  const foldsIntoPrevious = history.lastChangeAt > 0 && at - history.lastChangeAt <= coalesceMs;
  return {
    past: foldsIntoPrevious
      ? history.past
      : [...history.past, present].slice(-MAX_HISTORY_STEPS),
    future: [],
    lastChangeAt: at,
  };
}

export interface HistoryStep<T> {
  history: History<T>;
  /** The state to install, or null when there is nowhere to step. */
  state: T | null;
}

/** Steps back one edit. `state` is null when there is nothing to undo. */
export function undoHistory<T>(history: History<T>, present: T): HistoryStep<T> {
  if (history.past.length === 0) return { history, state: null };
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [present, ...history.future].slice(0, MAX_HISTORY_STEPS),
      lastChangeAt: 0,
    },
    state: history.past[history.past.length - 1],
  };
}

/** Steps forward again after an undo. `state` is null when there is nothing to redo. */
export function redoHistory<T>(history: History<T>, present: T): HistoryStep<T> {
  if (history.future.length === 0) return { history, state: null };
  return {
    history: {
      past: [...history.past, present].slice(-MAX_HISTORY_STEPS),
      future: history.future.slice(1),
      lastChangeAt: 0,
    },
    state: history.future[0],
  };
}

export function canUndo<T>(history: History<T>): boolean {
  return history.past.length > 0;
}

export function canRedo<T>(history: History<T>): boolean {
  return history.future.length > 0;
}

/**
 * What one history step holds: the timeline, the subtitles, and which asset the
 * subtitles were transcribed from. Kept as a single snapshot so an undo can
 * never restore text onto a video that is no longer there.
 *
 * The element types are left to the caller so this module stays free of the
 * studio's own types.
 */
export interface StudioSnapshot<C, S, O = never> {
  clips: C[];
  segments: S[];
  segmentsAssetId: string | null;
  /** Optional extra surface (image overlays); optional so older snapshots still fit. */
  overlays?: O[];
}

/**
 * Whether two snapshots hold the very same values — i.e. nothing actually
 * changed. The app uses this both to tell a real edit from a re-render and to
 * tell an undo (which writes a snapshot it already holds) from a new edit.
 */
export function isSameSnapshot<C, S, O = never>(
  a: StudioSnapshot<C, S, O>,
  b: StudioSnapshot<C, S, O>
): boolean {
  return (
    a.clips === b.clips &&
    a.segments === b.segments &&
    a.segmentsAssetId === b.segmentsAssetId &&
    a.overlays === b.overlays
  );
}
