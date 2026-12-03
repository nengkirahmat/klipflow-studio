import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTimelineChunks,
  chunkSegments,
  isDeadChunk,
  isStaticVideo,
  selectFromCandidates,
  snapClipBounds,
  synthSegments,
  type MediaSignals,
  type Segment,
} from './momentsPipeline.ts';

const seg = (start: number, end: number, text: string): Segment => ({ start, end, text });
const signals = (over: Partial<MediaSignals> = {}): MediaSignals => ({
  duration: 600,
  audio_db: [],
  audio_peaks: [],
  scene_changes: [],
  scene_total: 0,
  ...over,
});

test('chunkSegments: splits on the window and folds a short tail into the previous chunk', () => {
  // 8-minute windows; the trailing 20s must not become its own paid prompt.
  const segs = [seg(0, 5, 'a'), seg(400, 405, 'b'), seg(490, 495, 'c')];
  const chunks = chunkSegments(segs, 8);
  assert.equal(chunks.length, 1, 'a 20s tail should be merged, not billed separately');
  assert.equal(chunks[0].length, 3);
});

test('chunkSegments: keeps genuinely long spans apart', () => {
  // The third span is long enough that the short-tail merge must not apply.
  const segs = [seg(0, 5, 'a'), seg(600, 605, 'b'), seg(1300, 1500, 'c')];
  const chunks = chunkSegments(segs, 8);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[1].length, 1, 'the middle chunk keeps only its own segment');
});

test('synthSegments: labels silent stretches with loudness and scene counts', () => {
  const out = synthSegments(0, 30, signals({ audio_db: [-40, -30, -20], scene_changes: [5, 25] }), 15);
  assert.equal(out.length, 2);
  assert.match(out[0].text, /^\(tanpa dialog -30dB, 1 adegan\)$/, 'averages the loudness of its slice');
  assert.match(out[1].text, /^\(tanpa dialog -, 1 adegan\)$/, 'reports "-" when it has no loudness data');
});

test('buildTimelineChunks: fills dialogue gaps so the model sees a whole timeline', () => {
  // A 30s silent hole between two spoken lines, wider than the 12s gap threshold.
  const segs = [seg(0, 10, 'pembuka'), seg(60, 70, 'penutup')];
  const { chunks } = buildTimelineChunks(segs, signals({ duration: 70 }), 8);
  const flat = chunks.flat();
  assert.ok(
    flat.some((s) => s.text.startsWith('(musik / tanpa dialog')),
    'the gap should be represented, not silently dropped'
  );
  assert.ok(flat.some((s) => s.text === 'pembuka'));
  assert.ok(flat.some((s) => s.text === 'penutup'));
});

test('buildTimelineChunks: flags a video with almost no speech', () => {
  const segs = [seg(0, 3, 'halo')];
  const { hasSpeech } = buildTimelineChunks(segs, signals({ duration: 400 }), 8);
  assert.equal(hasSpeech, false);
});

test('isDeadChunk: skips silent, eventless stretches only', () => {
  const silent = [seg(0, 15, '(tanpa dialog -70dB)')];
  assert.equal(isDeadChunk(silent, signals({ audio_db: [-70, -72, -68] })), true);

  // Loud stretch: worth analysing.
  assert.equal(isDeadChunk(silent, signals({ audio_db: [-20, -18, -22] })), false);
  // A scene change makes it interesting again.
  assert.equal(
    isDeadChunk(silent, signals({ audio_db: [-70, -70], scene_changes: [5] })),
    false
  );
  // Real dialogue is never dead.
  assert.equal(isDeadChunk([seg(0, 5, 'ada dialog')], signals({ audio_db: [-70] })), false);
});

test('isStaticVideo: a lyric-style video is detected so frames are not sent', () => {
  assert.equal(isStaticVideo(signals({ duration: 300, scene_total: 2 })), true);
  assert.equal(isStaticVideo(signals({ duration: 300, scene_total: 40 })), false);
  assert.equal(isStaticVideo(signals({ duration: 0, scene_total: 0 })), false);
});

test('snapClipBounds: does not start in the middle of a sentence', () => {
  const segs = [seg(0, 10, 'Kalimat pertama.'), seg(10.5, 20, 'Kalimat kedua.')];
  const clip = { start: 5, end: 20, score: 8 };
  snapClipBounds(clip, segs, 5, 60, 20);
  assert.ok(clip.start <= 5, 'a start 5s into a sentence should be pulled back');
  assert.equal(clip.start, 0, 'it should land on the previous sentence boundary');
});

test('snapClipBounds: waits for the speaker to finish rather than cutting mid-sentence', () => {
  const segs = [seg(0, 10, 'Satu.'), seg(10, 30, 'Dua masih berjalan.')];
  const clip = { start: 0, end: 20, score: 8 };
  snapClipBounds(clip, segs, 5, 60, 60);
  assert.ok(clip.end >= 30, 'the tail should extend to the end of the sentence');
});

test('snapClipBounds: never exceeds maxSeconds', () => {
  const segs = [seg(0, 100, 'Kalimat sangat panjang.')];
  const clip = { start: 0, end: 90, score: 8 };
  snapClipBounds(clip, segs, 5, 30, 200);
  assert.ok(clip.end - clip.start <= 30.3, `got ${clip.end - clip.start}s`);
});

test('selectFromCandidates: relaxes the score floor instead of returning nothing', () => {
  // Every candidate sits one point under the threshold: klipai keeps them.
  const picks = selectFromCandidates(
    [{ start: 0, end: 20, score: 5 }, { start: 30, end: 50, score: 5 }],
    { count: 5, minSeconds: 10, maxSeconds: 60, minScore: 6, videoEnd: 60, segments: [] }
  );
  assert.equal(picks.length, 2, 'a strict threshold must not empty the list');
});

test('selectFromCandidates: still drops candidates below the relaxed floor', () => {
  const picks = selectFromCandidates(
    [{ start: 0, end: 20, score: 3 }],
    { count: 5, minSeconds: 10, maxSeconds: 60, minScore: 6, videoEnd: 60, segments: [] }
  );
  assert.equal(picks.length, 0);
});

test('selectFromCandidates: rejects clips that are too short or far too long', () => {
  const picks = selectFromCandidates(
    [
      { start: 0, end: 2, score: 9 },      // 2s < 60% of the 10s minimum
      { start: 20, end: 200, score: 9 },   // 180s > 150% of the 60s maximum
      { start: 250, end: 275, score: 9 },  // fits
    ],
    { count: 5, minSeconds: 10, maxSeconds: 60, minScore: 6, videoEnd: 300, segments: [] }
  );
  assert.deepEqual(picks.map((p) => p.score), [9]);
  assert.equal(picks.length, 1);
});

test('selectFromCandidates: rejects overlapping clips and orders by start time', () => {
  const picks = selectFromCandidates(
    [
      { start: 40, end: 60, score: 9 },
      { start: 0, end: 30, score: 8 },
      { start: 20, end: 45, score: 7 }, // overlaps both neighbours
    ],
    { count: 5, minSeconds: 10, maxSeconds: 60, minScore: 6, videoEnd: 120, segments: [] }
  );
  assert.equal(picks.length, 2);
  assert.deepEqual(picks.map((p) => p.start), [0, 40], 'output should read left to right');
});

test('selectFromCandidates: honours the requested count', () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ start: i * 70, end: i * 70 + 30, score: 9 }));
  const picks = selectFromCandidates(many, {
    count: 3, minSeconds: 10, maxSeconds: 60, minScore: 6, videoEnd: 1000, segments: [],
  });
  assert.equal(picks.length, 3);
});

test('selectFromCandidates: applies a default crop when the model omitted one', () => {
  const picks = selectFromCandidates([{ start: 0, end: 30, score: 8 }], {
    count: 1, minSeconds: 10, maxSeconds: 60, minScore: 6, videoEnd: 60, segments: [],
  });
  assert.equal(picks[0].crop, 'tengah');
});
