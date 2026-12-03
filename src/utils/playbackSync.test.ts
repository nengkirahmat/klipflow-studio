import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMediaSyncAction, resolveMasterClockTime } from './playbackSync.ts';
import { DEFAULT_CROP, DEFAULT_FILTERS } from './timeline.ts';
import type { TimelineClip } from '../types/studio';

const SAMPLE_CLIP: TimelineClip = {
  id: 'c1',
  assetId: 'a1',
  name: 'Clip 1',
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
};

test('computeMediaSyncAction never seeks while element is already seeking', () => {
  const res = computeMediaSyncAction({
    isPlaying: true,
    isSeeking: true,
    readyState: 4,
    currentMediaTime: 0,
    targetMediaTime: 5,
    mediaDuration: 16,
    lastHardSeekAtMs: 0,
    nowMs: 2000,
  });
  assert.equal(res.action, 'none');
});

test('computeMediaSyncAction uses gentle playbackRate instead of hard-seek for < 1s drift during playback', () => {
  const res = computeMediaSyncAction({
    isPlaying: true,
    isSeeking: false,
    readyState: 4,
    currentMediaTime: 3.0,
    targetMediaTime: 3.38,
    mediaDuration: 16,
    lastHardSeekAtMs: 0,
    nowMs: 5000,
  });
  assert.equal(res.action, 'rate');
  assert.ok(res.playbackRate > 1.0 && res.playbackRate <= 1.06);
});

test('computeMediaSyncAction enforces hard-seek cooldown to prevent 1-second stutter loops', () => {
  const blocked = computeMediaSyncAction({
    isPlaying: true,
    isSeeking: false,
    readyState: 4,
    currentMediaTime: 1.0,
    targetMediaTime: 3.5,
    mediaDuration: 16,
    lastHardSeekAtMs: 2000,
    nowMs: 2500,
  });
  assert.equal(blocked.action, 'none');

  const allowed = computeMediaSyncAction({
    isPlaying: true,
    isSeeking: false,
    readyState: 4,
    currentMediaTime: 1.0,
    targetMediaTime: 3.5,
    mediaDuration: 16,
    lastHardSeekAtMs: 2000,
    nowMs: 3000,
  });
  assert.equal(allowed.action, 'seek');
  assert.equal(allowed.seekTo, 3.5);
});

test('computeMediaSyncAction seeks accurately when paused', () => {
  const res = computeMediaSyncAction({
    isPlaying: false,
    isSeeking: false,
    readyState: 2,
    currentMediaTime: 1.0,
    targetMediaTime: 4.2,
    mediaDuration: 16,
    lastHardSeekAtMs: 0,
    nowMs: 1000,
  });
  assert.equal(res.action, 'seek');
  assert.equal(res.seekTo, 4.2);
});

test('resolveMasterClockTime locks to playing video clock and falls back cleanly on wall clock', () => {
  const locked = resolveMasterClockTime({
    playing: true,
    activeVideoClip: SAMPLE_CLIP,
    hasTransitionOverlap: false,
    activeVideoCurrentTime: 2.51,
    activeVideoReadyState: 4,
    activeVideoPaused: false,
    activeVideoSeeking: false,
    activeVideoEnded: false,
    prevTimelineTime: 2.49,
    elapsedWallSec: 0.016,
    maxDuration: 16,
  });
  assert.equal(locked.reachedEnd, false);
  assert.equal(locked.nextTime, 2.51);

  const wallFallback = resolveMasterClockTime({
    playing: true,
    activeVideoClip: null,
    hasTransitionOverlap: false,
    activeVideoCurrentTime: 0,
    activeVideoReadyState: 0,
    activeVideoPaused: true,
    activeVideoSeeking: false,
    activeVideoEnded: false,
    prevTimelineTime: 4.0,
    elapsedWallSec: 0.004,
    maxDuration: 16,
  });
  assert.equal(wallFallback.reachedEnd, false);
  assert.equal(wallFallback.nextTime, 4.004);
});
