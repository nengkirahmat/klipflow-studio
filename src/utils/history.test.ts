import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_COALESCE_MS,
  MAX_HISTORY_STEPS,
  canRedo,
  canUndo,
  createHistory,
  isSameSnapshot,
  recordChange,
  redoHistory,
  undoHistory,
} from './history.ts';
import type { History, StudioSnapshot } from './history.ts';

type TestSnapshot = StudioSnapshot<string, string>;

const snap = (label: string): TestSnapshot => ({
  clips: [label],
  segments: [label],
  segmentsAssetId: label,
});

const fresh = (): History<TestSnapshot> => createHistory<TestSnapshot>();

/** Walks one edit forward, as the app's effect does. */
function edit(history: History<TestSnapshot>, present: string, next: string, at: number) {
  return recordChange(history, snap(present), snap(next), at);
}

test('a fresh history has nowhere to step', () => {
  const history = fresh();
  assert.equal(canUndo(history), false);
  assert.equal(canRedo(history), false);
  assert.equal(undoHistory(history, snap('a')).state, null);
  assert.equal(redoHistory(history, snap('a')).state, null);
});

test('undo walks back through edits and redo walks forward again', () => {
  let history = fresh();
  history = edit(history, 'a', 'b', 1_000);
  history = edit(history, 'b', 'c', 5_000);

  const back = undoHistory(history, snap('c'));
  assert.equal(back.state?.clips[0], 'b');
  const backAgain = undoHistory(back.history, back.state!);
  assert.equal(backAgain.state?.clips[0], 'a');
  assert.equal(canUndo(backAgain.history), false);

  const forward = redoHistory(backAgain.history, backAgain.state!);
  assert.equal(forward.state?.clips[0], 'b');
  const forwardAgain = redoHistory(forward.history, forward.state!);
  assert.equal(forwardAgain.state?.clips[0], 'c');
  assert.equal(canRedo(forwardAgain.history), false);
});

test('a new edit after an undo drops the redo trail', () => {
  let history = fresh();
  history = edit(history, 'a', 'b', 1_000);
  history = edit(history, 'b', 'c', 5_000);

  const back = undoHistory(history, snap('c'));
  assert.equal(canRedo(back.history), true);

  const branched = recordChange(back.history, back.state!, snap('d'), 9_000);
  assert.equal(canRedo(branched), false);
  assert.equal(undoHistory(branched, snap('d')).state?.clips[0], 'b');
});

test('a burst of edits within the coalesce window is one undo step', () => {
  // Dragging a slider: many updates, each a few milliseconds apart.
  let history = fresh();
  history = edit(history, 'a', 'b', 1_000);
  history = edit(history, 'b', 'c', 1_100);
  history = edit(history, 'c', 'd', 1_200);
  history = edit(history, 'd', 'e', 1_300);

  assert.equal(history.past.length, 1);
  const back = undoHistory(history, snap('e'));
  assert.equal(back.state?.clips[0], 'a');
  assert.equal(canUndo(back.history), false);
});

test('edits further apart than the window are separate steps', () => {
  let history = fresh();
  history = edit(history, 'a', 'b', 1_000);
  history = edit(history, 'b', 'c', 1_000 + HISTORY_COALESCE_MS + 1);

  assert.equal(history.past.length, 2);
});

test('undo seals the burst so the next edit starts a fresh step', () => {
  let history = fresh();
  history = edit(history, 'a', 'b', 1_000);
  // Undo, then a quick edit that would otherwise fold into the burst above.
  const back = undoHistory(history, snap('b'));
  assert.equal(back.history.lastChangeAt, 0);

  const after = recordChange(back.history, back.state!, snap('c'), 1_050);
  assert.equal(after.past.length, 1);
  assert.equal(undoHistory(after, snap('c')).state?.clips[0], 'a');
});

test('the stacks stop growing at the remembered limit', () => {
  let history = fresh();
  for (let i = 0; i < MAX_HISTORY_STEPS + 25; i += 1) {
    history = edit(history, `s${i}`, `s${i + 1}`, 10_000 * (i + 1));
  }
  assert.equal(history.past.length, MAX_HISTORY_STEPS);
  // The oldest states fell off; the most recent ones are still reachable.
  assert.equal(undoHistory(history, snap('last')).state?.clips[0], `s${MAX_HISTORY_STEPS + 24}`);
});

test('isSameSnapshot spots a re-render that changed nothing', () => {
  const a = { clips: [1], segments: [2], segmentsAssetId: 'x' };
  assert.equal(isSameSnapshot(a, { ...a }), true);
  assert.equal(isSameSnapshot(a, { ...a, clips: [1] }), false);
  assert.equal(isSameSnapshot(a, { ...a, segmentsAssetId: null }), false);
});

test('isSameSnapshot covers the optional image-overlay surface', () => {
  const a: StudioSnapshot<string, string, string> = {
    clips: ['v'],
    segments: ['s'],
    segmentsAssetId: 'x',
    overlays: ['picture-1'],
  };
  assert.equal(isSameSnapshot(a, { ...a }), true);
  // A different array (even with equal contents) is a real edit.
  assert.equal(isSameSnapshot(a, { ...a, overlays: ['picture-1'] }), false);
  assert.equal(isSameSnapshot(a, { ...a, overlays: [] }), false);
  assert.equal(isSameSnapshot(a, { ...a, overlays: undefined }), false);
});
