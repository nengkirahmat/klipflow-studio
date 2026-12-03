import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMomentPreviewCrop,
  clampMomentPreviewRange,
  computeMomentPreviewFrame,
  hasMomentPreviewReachedEnd,
  MIN_MOMENT_PREVIEW_SECONDS,
  momentPreviewProgress,
  resolveMomentPreviewAspect,
} from './momentPreview.ts';

test('buildMomentPreviewCrop mirrors the 9:16 framing used when loading a moment into the timeline', () => {
  const crop = buildMomentPreviewCrop({ fokus_x: 0.25, crop: 'kiri' });
  assert.equal(crop.aspect, 'portrait');
  assert.equal(crop.mode, 'crop');
  assert.equal(crop.zoom, 1);
  assert.equal(crop.fokus_x, 0.25);
  assert.equal(crop.fokus_y, 0.5);
});

test('buildMomentPreviewCrop falls back to the directional label when fokus_x is missing', () => {
  assert.equal(buildMomentPreviewCrop({ crop: 'kiri' } as any).fokus_x, 0.2);
  assert.equal(buildMomentPreviewCrop({ crop: 'tengah' } as any).fokus_x, 0.5);
  assert.equal(buildMomentPreviewCrop({ crop: 'kanan' } as any).fokus_x, 0.8);
  assert.equal(buildMomentPreviewCrop(null).fokus_x, 0.5);
});

test('buildMomentPreviewCrop clamps an out-of-range fokus_x', () => {
  assert.equal(buildMomentPreviewCrop({ fokus_x: 1.4, crop: 'kanan' } as any).fokus_x, 1);
  assert.equal(buildMomentPreviewCrop({ fokus_x: -0.3, crop: 'kiri' } as any).fokus_x, 0);
});

test('clampMomentPreviewRange keeps a normal moment untouched', () => {
  assert.deepEqual(clampMomentPreviewRange(10, 20, 60), { start: 10, end: 20 });
});

test('clampMomentPreviewRange pulls a moment back inside the media duration', () => {
  assert.deepEqual(clampMomentPreviewRange(70, 90, 60), { start: 59.6, end: 60 });
  assert.deepEqual(clampMomentPreviewRange(-5, 3, 60), { start: 0, end: 3 });
});

test('clampMomentPreviewRange works when the media duration is unknown', () => {
  assert.deepEqual(clampMomentPreviewRange(12, 24, 0), { start: 12, end: 24 });
  assert.deepEqual(clampMomentPreviewRange(12, 24, Number.NaN), { start: 12, end: 24 });
});

test('clampMomentPreviewRange repairs an inverted or missing range', () => {
  assert.deepEqual(clampMomentPreviewRange(20, 10, 60), {
    start: 20,
    end: 20 + MIN_MOMENT_PREVIEW_SECONDS,
  });
  assert.deepEqual(clampMomentPreviewRange(Number.NaN, Number.NaN, 60), {
    start: 0,
    end: MIN_MOMENT_PREVIEW_SECONDS,
  });
});

test('resolveMomentPreviewAspect uses 9:16 for portrait and the source shape otherwise', () => {
  assert.deepEqual(resolveMomentPreviewAspect('portrait', 1920, 1080), { w: 9, h: 16 });
  assert.deepEqual(resolveMomentPreviewAspect('original', 1920, 1080), { w: 1920, h: 1080 });
  assert.deepEqual(resolveMomentPreviewAspect('original', 0, 0), { w: 16, h: 9 });
});

test('computeMomentPreviewFrame crops a landscape source into a centred 9:16 window', () => {
  const crop = buildMomentPreviewCrop({ fokus_x: 0.5, crop: 'tengah' });
  const frame = computeMomentPreviewFrame(1920, 1080, 'portrait', crop);
  // 1080 * 9/16 = 607.5px wide window out of a 1920px source.
  assert.equal(frame.widthPercent, 316.05);
  assert.equal(frame.heightPercent, 100);
  assert.equal(frame.leftPercent, -108.02);
  assert.equal(frame.topPercent, 0);

  // The window maps back to ~607.5px of source, sitting fully inside [0, 1920].
  const windowWidth = (1920 * 100) / frame.widthPercent;
  const windowLeft = (-frame.leftPercent / 100) * windowWidth;
  assert.equal(Number(windowWidth.toFixed(2)), 607.5);
  assert.ok(windowLeft >= 0);
  assert.ok(windowLeft + windowWidth <= 1920);
});

test('computeMomentPreviewFrame moves the window with the focus point', () => {
  const left = computeMomentPreviewFrame(1920, 1080, 'portrait', buildMomentPreviewCrop({ fokus_x: 0, crop: 'kiri' }));
  const right = computeMomentPreviewFrame(1920, 1080, 'portrait', buildMomentPreviewCrop({ fokus_x: 1, crop: 'kanan' }));
  assert.equal(left.leftPercent, 0);
  assert.equal(right.leftPercent, -216.05);
});

test('computeMomentPreviewFrame shows the whole frame for a source that is already 9:16', () => {
  const crop = buildMomentPreviewCrop({ fokus_x: 0.2, crop: 'kiri' });
  const frame = computeMomentPreviewFrame(1080, 1920, 'portrait', crop);
  assert.deepEqual(frame, { widthPercent: 100, heightPercent: 100, leftPercent: 0, topPercent: 0 });
});

test('computeMomentPreviewFrame shows the whole frame in original mode', () => {
  const crop = buildMomentPreviewCrop({ fokus_x: 1, crop: 'kanan' });
  const frame = computeMomentPreviewFrame(1920, 1080, 'original', crop);
  assert.deepEqual(frame, { widthPercent: 100, heightPercent: 100, leftPercent: 0, topPercent: 0 });
});

test('computeMomentPreviewFrame falls back to a full frame before metadata is known', () => {
  const crop = buildMomentPreviewCrop({ fokus_x: 0.5, crop: 'tengah' });
  assert.deepEqual(computeMomentPreviewFrame(0, 0, 'portrait', crop), {
    widthPercent: 100,
    heightPercent: 100,
    leftPercent: 0,
    topPercent: 0,
  });
});

test('momentPreviewProgress reports travel through the moment only', () => {
  const range = { start: 10, end: 20 };
  assert.equal(momentPreviewProgress(15, range), 0.5);
  assert.equal(momentPreviewProgress(5, range), 0);
  assert.equal(momentPreviewProgress(40, range), 1);
});

test('hasMomentPreviewReachedEnd stops at the end of the moment, not the end of the file', () => {
  const range = { start: 10, end: 20 };
  assert.equal(hasMomentPreviewReachedEnd(19.8, range), false);
  assert.equal(hasMomentPreviewReachedEnd(19.99, range), true);
  assert.equal(hasMomentPreviewReachedEnd(20, range), true);
});
