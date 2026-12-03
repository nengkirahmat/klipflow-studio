import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySegmentBounds,
  clipDurationFromDrag,
  freeTextSlot,
  isPointInsideRect,
  keepManualLines,
  keepOnlyRangeFromSegments,
  maxClipDuration,
  MIN_CLIP_SECONDS,
  MIN_SUBTITLE_SECONDS,
  moveSegmentBounds,
  removeRangeFromSegments,
  removeSegmentById,
  resizeSegmentBounds,
  segmentBoundsOf,
  snapSeconds,
} from './timelineDrag.ts';
import type { TranscriptSegment } from '../types/studio';

const seg = (id: string, start: number, end: number, text = 'teks'): TranscriptSegment => ({
  id,
  start,
  end,
  text,
});

test('snapSeconds lands drags on the 1/20s grid', () => {
  assert.equal(snapSeconds(1.234), 1.25);
  assert.equal(snapSeconds(1.224), 1.2);
  assert.equal(snapSeconds(0), 0);
  assert.equal(snapSeconds(Number.NaN), 0);
});

test('moveSegmentBounds shifts a segment and keeps its length', () => {
  assert.deepEqual(moveSegmentBounds(10, 14, 2.5), { start: 12.5, end: 16.5 });
  assert.deepEqual(moveSegmentBounds(10, 14, -2.53), { start: 7.45, end: 11.45 });
});

test('moveSegmentBounds never drags a segment before zero', () => {
  const moved = moveSegmentBounds(1, 5, -10);
  assert.deepEqual(moved, { start: 0, end: 4 });
});

test('moveSegmentBounds stays inside the drawn timeline', () => {
  // 4s long inside a 30s timeline: it can be dragged up to 26s.
  assert.deepEqual(moveSegmentBounds(10, 14, 100, 30), { start: 26, end: 30 });
});

test('moveSegmentBounds leaves an already-out-of-range segment where it is', () => {
  // 40s–46s sits past a 30s timeline; dragging left by 1s must not teleport it.
  assert.deepEqual(moveSegmentBounds(40, 46, -1, 30), { start: 39, end: 45 });
});

test('moveSegmentBounds respects a minimum length for collapsed segments', () => {
  const moved = moveSegmentBounds(5, 5, 1);
  assert.equal(Number((moved.end - moved.start).toFixed(2)), MIN_SUBTITLE_SECONDS);
});

test('resizeSegmentBounds drags the start edge without moving the end', () => {
  assert.deepEqual(resizeSegmentBounds(10, 14, 'start', 12.03), { start: 12.05, end: 14 });
});

test('resizeSegmentBounds drags the end edge without moving the start', () => {
  assert.deepEqual(resizeSegmentBounds(10, 14, 'end', 18.26), { start: 10, end: 18.25 });
});

test('resizeSegmentBounds keeps the segment at least the minimum length', () => {
  assert.deepEqual(resizeSegmentBounds(10, 14, 'start', 20), { start: 13.7, end: 14 });
  assert.deepEqual(resizeSegmentBounds(10, 14, 'end', 5), { start: 10, end: 10.3 });
});

test('resizeSegmentBounds clamps the end to the drawn timeline', () => {
  assert.deepEqual(resizeSegmentBounds(10, 14, 'end', 99, 20), { start: 10, end: 20 });
});

test('applySegmentBounds updates one segment and leaves the rest alone', () => {
  const segments = [seg('a', 0, 2), seg('b', 2, 4)];
  const next = applySegmentBounds(segments, 'b', { start: 3, end: 6.5 });
  assert.deepEqual(next, [seg('a', 0, 2), seg('b', 3, 6.5)]);
  assert.equal(next[0], segments[0]);
});

test('applySegmentBounds returns the same array when nothing moved', () => {
  const segments = [seg('a', 1, 2)];
  assert.equal(applySegmentBounds(segments, 'a', { start: 1, end: 2 }), segments);
  assert.equal(applySegmentBounds(segments, 'missing', { start: 5, end: 6 }), segments);
});

test('removeSegmentById deletes only the dragged segment', () => {
  const segments = [seg('a', 0, 2), seg('b', 2, 4)];
  assert.deepEqual(removeSegmentById(segments, 'a'), [seg('b', 2, 4)]);
  assert.equal(removeSegmentById(segments, 'missing'), segments);
});

test('isPointInsideRect powers the drop-to-delete target', () => {
  const rect = { left: 100, top: 20, right: 200, bottom: 50 };
  assert.equal(isPointInsideRect(150, 30, rect), true);
  assert.equal(isPointInsideRect(100, 20, rect), true);
  assert.equal(isPointInsideRect(99, 30, rect), false);
  assert.equal(isPointInsideRect(150, 51, rect), false);
  assert.equal(isPointInsideRect(150, 30, null), false);
});

test('segmentBoundsOf tolerates missing or inverted seconds', () => {
  assert.deepEqual(segmentBoundsOf({ start: 3, end: 5 }), { start: 3, end: 5 });
  assert.deepEqual(segmentBoundsOf({ start: 5, end: 3 }), { start: 5, end: 5 });
  assert.deepEqual(segmentBoundsOf({ start: -2, end: 1 }), { start: 0, end: 1 });
  assert.deepEqual(segmentBoundsOf({} as any), { start: 0, end: 0 });
});

test('removeRangeFromSegments drops the cut captions and slides the rest left', () => {
  const segments = [
    seg('s1', 0, 2, 'awal'),
    seg('s2', 3, 5, 'dibuang'),
    seg('s3', 6, 8, 'sisa'),
    seg('s4', 8, 12, 'menempel'),
  ];
  const next = removeRangeFromSegments(segments, { start: 3, end: 7 });

  assert.deepEqual(
    next.map((s) => [s.start, s.end]),
    [
      [0, 2],
      [3, 4],
      [4, 8],
    ]
  );
  // The caption that straddled the outgoing edge was trimmed to it, so the
  // words that survive stay on the seconds they were transcribed from.
  assert.match(next[1].id, /^s3__cut_/);
  assert.deepEqual(next.map((s) => s.text), ['awal', 'sisa', 'menempel']);
});

test('removeRangeFromSegments splits a caption that spans the whole cut', () => {
  const next = removeRangeFromSegments([seg('long', 0, 10, 'satu kalimat')], { start: 3, end: 6 });

  assert.equal(next.length, 2);
  assert.deepEqual(
    next.map((s) => [s.start, s.end]),
    [
      [0, 3],
      [3, 7],
    ]
  );
  // Both halves keep the words; only the cut out middle is gone.
  assert.deepEqual(next.map((s) => s.text), ['satu kalimat', 'satu kalimat']);
});

test('keepOnlyRangeFromSegments keeps only the marked captions at zero', () => {
  const segments = [
    seg('s1', 0, 2),
    seg('s2', 3, 5),
    seg('s3', 6, 8),
    seg('s4', 8, 12),
  ];
  const next = keepOnlyRangeFromSegments(segments, { start: 3, end: 7 });

  assert.deepEqual(
    next.map((s) => [s.start, s.end]),
    [
      [0, 2],
      [3, 4],
    ]
  );
});

test('range edits leave the subtitles alone when the range is empty', () => {
  const segments = [seg('s1', 0, 2)];
  assert.equal(removeRangeFromSegments(segments, { start: 4, end: 4 }), segments);
  assert.equal(keepOnlyRangeFromSegments(segments, { start: 4, end: 4 }), segments);
});

test('freeTextSlot drops a hand-typed line where it was asked for', () => {
  assert.deepEqual(freeTextSlot([], 5, 2), { start: 5, end: 7 });
  assert.deepEqual(freeTextSlot([seg('s1', 0, 2), seg('s2', 8, 10)], 3, 2), { start: 3, end: 5 });
  // A line that ends exactly where the new one starts is not in the way.
  assert.deepEqual(freeTextSlot([seg('s1', 0, 2)], 2, 1), { start: 2, end: 3 });
});

test('freeTextSlot steps past the lines already covering that window', () => {
  // The T1 track shows one line at a time, so text dropped on top of an
  // existing line would never be seen.
  assert.deepEqual(freeTextSlot([seg('s1', 0, 4)], 1, 2), { start: 4, end: 6 });
  // …and keeps stepping until it clears a run of them.
  const backToBack = [seg('s1', 0, 2), seg('s2', 2, 4), seg('s3', 4, 6)];
  assert.deepEqual(freeTextSlot(backToBack, 0, 2), { start: 6, end: 8 });
});

test('freeTextSlot clamps a stray start and keeps a usable length', () => {
  assert.deepEqual(freeTextSlot([], -3, 2), { start: 0, end: 2 });
  assert.deepEqual(freeTextSlot([], 1, 0), { start: 1, end: 1.3 });
});

test('keepManualLines carries hand-typed lines across a re-transcribe', () => {
  const previous = [
    seg('t1', 0, 2, 'halo'),
    { ...seg('m1', 3, 5, 'Judul saya'), source: 'manual' as const },
  ];
  const fresh = [seg('t1b', 0, 2, 'halo (baru)')];

  assert.deepEqual(
    keepManualLines(fresh, previous).map((s) => [s.id, s.text]),
    [
      ['t1b', 'halo (baru)'],
      ['m1', 'Judul saya'],
    ]
  );
});

test('keepManualLines leaves a pure transcript exactly as reported', () => {
  const fresh = [seg('t1', 0, 2), seg('t2', 2, 4)];
  assert.equal(keepManualLines(fresh, [seg('old', 0, 1)]), fresh);
});

test('maxClipDuration lets an image be shown as long as the editor wants', () => {
  assert.equal(maxClipDuration({ sourceIn: 0 }, { kind: 'image', duration: 5 }), Infinity);
  assert.equal(maxClipDuration({ sourceIn: 0 }, null), Infinity);
});

test('maxClipDuration stops a video where its file ends', () => {
  assert.equal(maxClipDuration({ sourceIn: 2 }, { kind: 'video', duration: 10 }), 8);
  // An in-point already past the end still leaves a usable minimum.
  assert.equal(maxClipDuration({ sourceIn: 30 }, { kind: 'video', duration: 10 }), MIN_CLIP_SECONDS);
  assert.equal(maxClipDuration({ sourceIn: 0 }, { kind: 'video', duration: 0 }), MIN_CLIP_SECONDS);
});

test('clipDurationFromDrag reads the right edge as the second the clip stops showing', () => {
  assert.equal(clipDurationFromDrag(5, 3), 8);
  assert.equal(clipDurationFromDrag(5, 0.03), 5.05);
  assert.equal(clipDurationFromDrag(5, -2.5), 2.5);
});

test('clipDurationFromDrag clamps to the source length and a usable minimum', () => {
  assert.equal(clipDurationFromDrag(5, 100, 8), 8);
  assert.equal(clipDurationFromDrag(5, -100), MIN_CLIP_SECONDS);
  assert.equal(clipDurationFromDrag(5, -100, 8, 2), 2);
  // A limit below the floor must not produce a shorter clip than the floor.
  assert.equal(clipDurationFromDrag(5, 0, 0.2), MIN_CLIP_SECONDS);
});
