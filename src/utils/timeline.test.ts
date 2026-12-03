import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCssFilterString,
  buildFfmpegVideoFilters,
  computeCropFromCanvasDrag,
  computeCropViewport,
  DEFAULT_CROP,
  DEFAULT_FILTERS,
  FILTER_PRESETS,
  findActiveClipsAtTime,
  getResolutionSize,
  getTimelineDuration,
  isUsableRange,
  keepOnlyTimeRange,
  mergeAdjacentClips,
  normalizeTimeRange,
  removeTimeRange,
  reorderTrackClips,
  splitClipAtTime,
  splitClipsAtRange,
  trimClipBounds,
} from './timeline.ts';
import type { TimelineClip } from '../types/studio';

const sampleClips: TimelineClip[] = [
  {
    id: 'v1',
    assetId: 'demo_video',
    name: 'Klip Pembuka',
    track: 'video',
    timelineStart: 0,
    duration: 10,
    sourceIn: 0,
    sourceOut: 10,
    volume: 1,
    muted: false,
    transitionIn: 'none',
    transitionDuration: 0.5,
    crop: { ...DEFAULT_CROP },
    filters: { ...DEFAULT_FILTERS },
  },
  {
    id: 'a1',
    assetId: 'demo_bgm',
    name: 'Musik Latar Lo-Fi',
    track: 'audio',
    timelineStart: 0,
    duration: 10,
    sourceIn: 0,
    sourceOut: 10,
    volume: 0.35,
    muted: false,
    transitionIn: 'fade',
    transitionDuration: 0.5,
    crop: { ...DEFAULT_CROP },
    filters: { ...DEFAULT_FILTERS },
  },
];

test('splitClipAtTime divides clip cleanly and preserves source continuity', () => {
  const result = splitClipAtTime(sampleClips, 'v1', 4);
  const vClips = result.filter((c) => c.track === 'video');
  assert.equal(vClips.length, 2);
  assert.equal(vClips[0].duration, 4);
  assert.equal(vClips[0].sourceOut, 4);
  assert.equal(vClips[1].timelineStart, 4);
  assert.equal(vClips[1].sourceIn, 4);
  assert.equal(vClips[1].duration, 6);
  assert.equal(getTimelineDuration(result), 10);
});

test('trimClipBounds clamps within asset duration and updates duration', () => {
  const trimmed = trimClipBounds(sampleClips, 'v1', 2, 8.5, 15);
  const v1 = trimmed.find((c) => c.id === 'v1')!;
  assert.equal(v1.sourceIn, 2);
  assert.equal(v1.sourceOut, 8.5);
  assert.equal(v1.duration, 6.5);
});

test('reorderTrackClips and mergeAdjacentClips chain clips with transitions', () => {
  const split = splitClipAtTime(sampleClips, 'v1', 5);
  const vIds = split.filter((c) => c.track === 'video').map((c) => c.id);
  const reordered = reorderTrackClips(split, 'video', vIds[1], 0);
  const firstAfter = reordered.filter((c) => c.track === 'video')[0];
  assert.equal(firstAfter.id, vIds[1]);
  assert.equal(firstAfter.timelineStart, 0);

  const merged = mergeAdjacentClips(reordered, vIds);
  const mergedV = merged.filter((c) => c.track === 'video').sort((a, b) => a.timelineStart - b.timelineStart);
  assert.equal(mergedV[1].transitionIn, 'crossfade');
  assert.ok(mergedV[1].timelineStart < mergedV[0].timelineStart + mergedV[0].duration);
});

test('findActiveClipsAtTime reports transition overlap progress correctly', () => {
  const split = splitClipAtTime(sampleClips, 'v1', 5);
  const vIds = split.filter((c) => c.track === 'video').map((c) => c.id);
  const merged = mergeAdjacentClips(split, vIds);
  const frame = findActiveClipsAtTime(merged, 4.9);
  assert.ok(frame.videoClip);
  assert.ok(frame.outgoingClip);
  assert.ok(frame.transitionProgress > 0 && frame.transitionProgress <= 1);
  assert.equal(frame.audioClips.length, 1);
});

test('crop viewport, resolution sizing, CSS filters, and FFmpeg filters match specs', () => {
  const res4kPortrait = getResolutionSize('portrait', '2160p');
  assert.equal(res4kPortrait.width, 2160);
  assert.equal(res4kPortrait.height, 3840);

  const vp = computeCropViewport(1920, 1080, 1080, 1920, {
    aspect: 'portrait',
    mode: 'crop',
    fokus_x: 0.5,
    fokus_y: 0.5,
    zoom: 1.5,
  });
  assert.ok(vp.sw < 1920 && vp.sh < 1080);
  assert.ok(vp.sx > 0 && vp.sy > 0);

  const css = buildCssFilterString(FILTER_PRESETS.cinematic);
  assert.match(css, /contrast/);
  assert.match(css, /sepia/);

  const ff = buildFfmpegVideoFilters(FILTER_PRESETS.cinematic, { ...DEFAULT_CROP, aspect: 'portrait' }, 1080, 1920);
  assert.match(ff, /scale=1080:1920/);
  assert.match(ff, /eq=/);
  assert.match(ff, /vignette=/);
});

test('normalizeTimeRange orders the marked edges and clamps to the timeline', () => {
  assert.deepEqual(normalizeTimeRange(8, 3), { start: 3, end: 8 });
  assert.deepEqual(normalizeTimeRange(-4, 5), { start: 0, end: 5 });
  assert.deepEqual(normalizeTimeRange(4, 40, 12), { start: 4, end: 12 });

  // A single Shift+click marks the same second twice; that is not a cut yet.
  assert.equal(isUsableRange({ start: 4, end: 4.1 }), false);
  assert.equal(isUsableRange({ start: 4, end: 6 }), true);
  assert.equal(isUsableRange(null), false);
});

test('splitClipsAtRange cuts both edges on every track and keeps every piece', () => {
  const result = splitClipsAtRange(sampleClips, { start: 3, end: 7 });
  const video = result
    .filter((c) => c.track === 'video')
    .sort((a, b) => a.timelineStart - b.timelineStart);
  assert.deepEqual(
    video.map((c) => [c.timelineStart, c.duration, c.sourceIn]),
    [
      [0, 3, 0],
      [3, 4, 3],
      [7, 3, 7],
    ]
  );
  assert.equal(result.filter((c) => c.track === 'audio').length, 3);
  assert.equal(getTimelineDuration(result), 10);
});

test('splitClipsAtRange ignores a range too short to be a marked section', () => {
  const untouched = splitClipsAtRange(sampleClips, { start: 0, end: 0.1 });
  assert.equal(untouched, sampleClips);
});

test('removeTimeRange keeps the head of a clip the range only partly covers', () => {
  const next = removeTimeRange(sampleClips, { start: 4, end: 6 });
  const video = next
    .filter((c) => c.track === 'video')
    .sort((a, b) => a.timelineStart - b.timelineStart);

  // 4s..6s is gone and the tail slid back: the source jumps from 4s to 6s, so
  // the frames on either side of the cut still line up with the audio.
  assert.deepEqual(
    video.map((c) => [c.timelineStart, c.duration, c.sourceIn, c.sourceOut]),
    [
      [0, 4, 0, 4],
      [4, 4, 6, 10],
    ]
  );
  const audio = next.filter((c) => c.track === 'audio');
  assert.deepEqual(
    audio.map((c) => [c.timelineStart, c.duration]),
    [
      [0, 4],
      [4, 4],
    ]
  );
  assert.equal(getTimelineDuration(next), 8);
});

test('removeTimeRange drops the marked clips and closes the gap', () => {
  const video: TimelineClip[] = [
    { ...sampleClips[0], timelineStart: 0, duration: 4, sourceIn: 0, sourceOut: 4 },
    { ...sampleClips[0], id: 'v2', name: 'Kedua', timelineStart: 4, duration: 6, sourceIn: 0, sourceOut: 6 },
  ];
  const next = removeTimeRange(video, { start: 2, end: 5 });
  const kept = next.filter((c) => c.track === 'video').sort((a, b) => a.timelineStart - b.timelineStart);

  assert.deepEqual(
    kept.map((c) => [c.timelineStart, c.duration, c.sourceIn, c.sourceOut]),
    [
      [0, 2, 0, 2],
      [2, 5, 1, 6],
    ]
  );
  assert.equal(getTimelineDuration(next), 7);
});

test('keepOnlyTimeRange keeps the marked part and slides it back to zero', () => {
  const faded: TimelineClip[] = [
    { ...sampleClips[0], transitionIn: 'crossfade', transitionDuration: 0.8 },
    { ...sampleClips[1] },
  ];
  const next = keepOnlyTimeRange(faded, { start: 3, end: 7 });
  const video = next.filter((c) => c.track === 'video');

  assert.deepEqual(
    video.map((c) => [c.timelineStart, c.duration, c.sourceIn, c.sourceOut]),
    [[0, 4, 3, 7]]
  );
  // Nothing plays before the kept piece any more, so it cannot cross-fade in.
  assert.equal(video[0].transitionIn, 'none');
  assert.deepEqual(
    next.filter((c) => c.track === 'audio').map((c) => [c.timelineStart, c.duration]),
    [[0, 4]]
  );
  assert.equal(getTimelineDuration(next), 4);
});

test('computeCropFromCanvasDrag zooms and centers accurately on dragged preview region', () => {
  const cropped = computeCropFromCanvasDrag({
    srcW: 1280,
    srcH: 720,
    canvasW: 640,
    canvasH: 360,
    currentCrop: { aspect: 'landscape', mode: 'crop', fokus_x: 0.5, fokus_y: 0.5, zoom: 1 },
    x1Norm: 0.5,
    y1Norm: 0.5,
    x2Norm: 1.0,
    y2Norm: 1.0,
  });
  assert.equal(cropped.mode, 'crop');
  assert.equal(cropped.zoom, 2);
  assert.equal(cropped.fokus_x, 1);
  assert.equal(cropped.fokus_y, 1);

  const clicked = computeCropFromCanvasDrag({
    srcW: 1280,
    srcH: 720,
    canvasW: 360,
    canvasH: 640,
    currentCrop: { aspect: 'portrait', mode: 'crop', fokus_x: 0.5, fokus_y: 0.5, zoom: 1 },
    x1Norm: 0.2,
    y1Norm: 0.3,
    x2Norm: 0.22,
    y2Norm: 0.32,
  });
  assert.equal(clicked.zoom, 1);
  assert.equal(clicked.fokus_x, 0.21);
  assert.equal(clicked.fokus_y, 0.31);
});
