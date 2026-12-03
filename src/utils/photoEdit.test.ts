import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PHOTO_EDIT,
  DEFAULT_PHOTO_TEXT,
  PHOTO_FONTS,
  PHOTO_PRESETS,
  buildCanvasFont,
  buildPhotoFilterString,
  clampAdjustments,
  computeOutputDimensions,
  createPhotoDoc,
  cropFromSourceRect,
  cropRectFromCrop,
  describePhotoEdit,
  fitBox,
  fontStackFor,
  hitTestCropRect,
  isSamePhotoEdit,
  legacyTextPosition,
  nextQuarterTurn,
  normalizePhotoState,
  photoAspectRatio,
  recordPhotoEdit,
  resizeCropRect,
  rotatedDimensions,
  scaleCropRect,
  snapTextAnchor,
  textBoxFromAnchor,
  textLinesOf,
} from './photoEdit.ts';
import type { CropTransform } from '../types/studio';
import { computeCropViewport } from './timeline.ts';
import {
  canRedo,
  canUndo,
  createHistory,
  redoHistory,
  undoHistory,
} from './history.ts';

const base = () => normalizePhotoState(DEFAULT_PHOTO_EDIT);
const withEdit = (partial: Parameters<typeof normalizePhotoState>[0]) =>
  normalizePhotoState({ ...DEFAULT_PHOTO_EDIT, ...partial });

test('photoEdit: defaults are a no-op recipe', () => {
  const state = base();
  assert.equal(buildPhotoFilterString(state.adjust), 'none');
  assert.deepEqual(describePhotoEdit(state), []);
  assert.equal(isSamePhotoEdit(state, DEFAULT_PHOTO_EDIT), true);
});

test('photoEdit: adjustment clamping keeps every control in range', () => {
  const adjust = clampAdjustments({
    brightness: 99,
    contrast: -5,
    saturate: 3,
    blur: -2,
    vignette: 4,
    warmth: -9,
    hue: 900,
    grayscale: 2,
    grain: -1,
    sharpen: 5,
    preset: 'tidak-ada' as any,
  });
  assert.equal(adjust.brightness, 1.5);
  assert.equal(adjust.contrast, 0.5);
  assert.equal(adjust.saturate, 2);
  assert.equal(adjust.blur, 0);
  assert.equal(adjust.vignette, 1);
  assert.equal(adjust.warmth, -1);
  assert.equal(adjust.hue, 180);
  assert.equal(adjust.grayscale, 1);
  assert.equal(adjust.grain, 0);
  assert.equal(adjust.sharpen, 1);
  // An unknown preset falls back instead of leaking a bogus id into FILTER_PRESETS lookups.
  assert.equal(adjust.preset, 'none');
});

test('photoEdit: filter string reuses the timeline terms and adds photo-only ones', () => {
  const shared = buildPhotoFilterString(
    clampAdjustments({ ...DEFAULT_PHOTO_EDIT.adjust, brightness: 1.2, sepia: 0.3 })
  );
  assert.match(shared, /brightness\(1\.20\)/);
  assert.match(shared, /sepia\(0\.30\)/);

  const photoOnly = buildPhotoFilterString(
    clampAdjustments({ ...DEFAULT_PHOTO_EDIT.adjust, hue: -30, grayscale: 0.5 })
  );
  assert.match(photoOnly, /hue-rotate\(-30deg\)/);
  assert.match(photoOnly, /grayscale\(0\.50\)/);

  // Warmth and vignette are painted, not CSS filters: they must not appear here.
  const painted = buildPhotoFilterString(clampAdjustments({ warmth: 0.5, vignette: 0.5 }));
  assert.equal(painted, 'none');
});

test('photoEdit: every preset is a valid, clamped adjustment set', () => {
  for (const entry of PHOTO_PRESETS) {
    assert.equal(typeof entry.label, 'string');
    assert.ok(entry.label.length > 0);
    assert.ok(entry.adjustments.brightness >= 0.5 && entry.adjustments.brightness <= 1.5);
    assert.ok(entry.adjustments.saturate >= 0 && entry.adjustments.saturate <= 2);
    assert.ok(entry.adjustments.warmth >= -1 && entry.adjustments.warmth <= 1);
  }
  // "Tanpa" must genuinely be the default look.
  const none = PHOTO_PRESETS.find((p) => p.id === 'none');
  assert.ok(none);
  assert.equal(isSamePhotoEdit({ ...base(), adjust: none!.adjustments }, base()), true);
});

test('photoEdit: a preset id survives a state round-trip', () => {
  // The regression this guards: validating preset ids against the timeline's
  // FILTER_PRESETS alone reset the photo-only presets to "none" on reload,
  // keeping their values but losing the highlighted chip.
  for (const entry of PHOTO_PRESETS) {
    const applied = withEdit({ adjust: { ...entry.adjustments, preset: entry.id as any } });
    const reloaded = normalizePhotoState(JSON.parse(JSON.stringify(applied)));
    assert.equal(reloaded.adjust.preset, entry.id, `preset ${entry.id} harus bertahan`);
    assert.equal(isSamePhotoEdit(reloaded, applied), true);
  }
});

test('photoEdit: rotation swaps the frame on odd quarter turns only', () => {
  assert.deepEqual(rotatedDimensions(400, 300, 0, 0), { width: 400, height: 300 });
  assert.deepEqual(rotatedDimensions(400, 300, 1, 0), { width: 300, height: 400 });
  assert.deepEqual(rotatedDimensions(400, 300, 2, 0), { width: 400, height: 300 });
  assert.deepEqual(rotatedDimensions(400, 300, 3, 0), { width: 300, height: 400 });
  // Negative and overshooting turns normalize instead of producing a negative size.
  assert.deepEqual(rotatedDimensions(400, 300, -1, 0), { width: 300, height: 400 });
  assert.deepEqual(rotatedDimensions(400, 300, 5, 0), { width: 300, height: 400 });
});

test('photoEdit: straightening grows the bounding box', () => {
  const straight = rotatedDimensions(400, 300, 0, 0);
  const tilted = rotatedDimensions(400, 300, 0, 30);
  assert.ok(tilted.width > straight.width);
  assert.ok(tilted.height > straight.height);
  // A 45° turn of a square gives the diagonal.
  const square = rotatedDimensions(100, 100, 0, 45);
  assert.equal(square.width, 142);
  assert.equal(square.height, 142);
  // Sub-degree noise must not resize the canvas.
  assert.deepEqual(rotatedDimensions(400, 300, 0, 0.001), { width: 400, height: 300 });
});

test('photoEdit: nextQuarterTurn wraps in both directions', () => {
  assert.equal(nextQuarterTurn(0, 1), 1);
  assert.equal(nextQuarterTurn(3, 1), 0);
  assert.equal(nextQuarterTurn(0, -1), 3);
  assert.equal(nextQuarterTurn(2, 2), 0);
});

test('photoEdit: fitBox fills the frame with the requested ratio', () => {
  const landscape = fitBox(4000, 3000, 16 / 9);
  // A 16:9 frame is limited by the source width, so the height shrinks.
  assert.equal(landscape.width, 4000);
  assert.ok(Math.abs(landscape.height - 2250) < 1);

  const square = fitBox(4000, 3000, 1);
  assert.equal(square.width, 3000);
  assert.equal(square.height, 3000);

  // Portrait inside a landscape source is limited by height.
  const portrait = fitBox(4000, 3000, 9 / 16);
  assert.equal(portrait.height, 3000);
  assert.ok(Math.abs(portrait.width - 1687.5) < 1);
});

test('photoEdit: aspect ratio follows the chosen frame or the source', () => {
  assert.equal(photoAspectRatio(withEdit({ ratio: '1:1' }), 4000, 3000), 1);
  assert.ok(Math.abs(photoAspectRatio(withEdit({ ratio: '16:9' }), 4000, 3000) - 16 / 9) < 0.001);
  assert.ok(Math.abs(photoAspectRatio(base(), 4000, 3000) - 4 / 3) < 0.001);
  assert.ok(Math.abs(photoAspectRatio(base(), 3000, 4000) - 0.75) < 0.001);
});

test('photoEdit: output size honours fixed long edges and the 9:16 story case', () => {
  const story = withEdit({ ratio: '9:16', output: { size: 'fhd', format: 'jpeg', quality: 0.9 } });
  assert.deepEqual(computeOutputDimensions(story, 4000, 3000), { width: 1080, height: 1920 });

  const wide = withEdit({ ratio: '16:9', output: { size: 'fhd', format: 'jpeg', quality: 0.9 } });
  assert.deepEqual(computeOutputDimensions(wide, 4000, 3000), { width: 1920, height: 1080 });
});

test('photoEdit: "sesuai potongan" follows the crop and the zoom', () => {
  const source = withEdit({ output: { size: 'asli', format: 'png', quality: 1 } });
  // 4000x3000 with the source ratio: the whole photo, unsampled.
  assert.deepEqual(computeOutputDimensions(source, 4000, 3000), { width: 4000, height: 3000 });

  // A square frame from a 4000x3000 source samples 3000x3000.
  const square = withEdit({
    ratio: '1:1',
    output: { size: 'asli', format: 'png', quality: 1 },
  });
  assert.deepEqual(computeOutputDimensions(square, 4000, 3000), { width: 3000, height: 3000 });

  // Zooming 2x samples half of each edge.
  const zoomed = withEdit({
    ratio: '1:1',
    crop: { aspect: 'square', mode: 'crop', fokus_x: 0.5, fokus_y: 0.5, zoom: 2 },
    output: { size: 'asli', format: 'png', quality: 1 },
  });
  assert.deepEqual(computeOutputDimensions(zoomed, 4000, 3000), { width: 1500, height: 1500 });

  // A tiny source cannot blow past the canvas ceiling.
  assert.ok(computeOutputDimensions(square, 30000, 30000).width <= 8192);
});

test('photoEdit: the crop rectangle matches what the renderer samples', () => {
  // The overlay handles and the renderer must agree on the same rectangle, or
  // the preview lies about what the export will contain.
  const source = { w: 4000, h: 3000 };
  for (const aspect of [1, 16 / 9, 9 / 16, 4 / 5]) {
    for (const zoom of [1, 1.7, 3]) {
      for (const [fx, fy] of [
        [0.5, 0.5],
        [0, 1],
        [0.3, 0.8],
      ]) {
        const crop: CropTransform = {
          aspect: 'original',
          mode: 'crop',
          fokus_x: fx,
          fokus_y: fy,
          zoom,
        };
        const box = fitBox(source.w, source.h, aspect);
        const fromTimeline = computeCropViewport(source.w, source.h, box.width, box.height, crop);
        const rect = cropRectFromCrop(source.w, source.h, aspect, crop);
        assert.ok(Math.abs(rect.sx - fromTimeline.sx) < 0.05, `sx @${aspect}/${zoom}`);
        assert.ok(Math.abs(rect.sy - fromTimeline.sy) < 0.05, `sy @${aspect}/${zoom}`);
        assert.ok(Math.abs(rect.sw - fromTimeline.sw) < 0.05, `sw @${aspect}/${zoom}`);
        assert.ok(Math.abs(rect.sh - fromTimeline.sh) < 0.05, `sh @${aspect}/${zoom}`);
      }
    }
  }
});

test('photoEdit: rectangle → crop → rectangle round-trips', () => {
  // This is what makes the handles the source of truth: the stored zoom/focus
  // is derived from the rectangle, so the two must not drift apart.
  const bounds = { rotW: 4000, rotH: 3000, aspect: 4 / 5, minSize: 40 };
  const rect = { sx: 900, sy: 400, sw: 1600, sh: 2000 };
  const crop = cropFromSourceRect({ ...bounds, rect, aspectTransform: 'original' });
  const back = cropRectFromCrop(bounds.rotW, bounds.rotH, bounds.aspect, crop);
  for (const key of ['sx', 'sy', 'sw', 'sh'] as const) {
    assert.ok(Math.abs(back[key] - rect[key]) < 0.1, `${key}: ${back[key]} vs ${rect[key]}`);
  }
});

test('photoEdit: a corner drag pins the opposite corner', () => {
  const bounds = { rotW: 4000, rotH: 3000, aspect: 3 / 2, minSize: 100 };
  const rect = { sx: 1000, sy: 500, sw: 1800, sh: 1200 };
  const resized = resizeCropRect(rect, 'se', -400, -266.67, bounds);
  // The north-west corner is what the user is not touching: it must not move.
  assert.equal(resized.sx, rect.sx);
  assert.equal(resized.sy, rect.sy);
  assert.ok(resized.sw < rect.sw);
  assert.ok(Math.abs(resized.sw / resized.sh - 1.5) < 0.01);
});

test('photoEdit: an edge drag grows the other axis from the centre', () => {
  const bounds = { rotW: 1000, rotH: 1000, aspect: 1, minSize: 50 };
  const rect = { sx: 100, sy: 100, sw: 600, sh: 600 };
  const resized = resizeCropRect(rect, 'e', 200, 0, bounds);
  assert.equal(resized.sw, 800);
  assert.equal(resized.sh, 800);
  assert.equal(resized.sx, 100);
  // Grew evenly around the old vertical centre (400), not from the top edge.
  assert.equal(resized.sy, 0);
});

test('photoEdit: a drag cannot escape the photo, the ratio, or the minimum', () => {
  const bounds = { rotW: 1000, rotH: 1000, aspect: 1, minSize: 50 };
  const rect = { sx: 100, sy: 100, sw: 600, sh: 600 };

  const huge = resizeCropRect(rect, 'se', 5000, 5000, bounds);
  assert.ok(huge.sw <= 1000 && huge.sh <= 1000);
  assert.ok(huge.sx >= 0 && huge.sy >= 0);
  assert.ok(huge.sx + huge.sw <= 1000.001 && huge.sy + huge.sh <= 1000.001);

  const tiny = resizeCropRect(rect, 'se', -5000, -5000, bounds);
  assert.ok(tiny.sw >= 50 && tiny.sh >= 50, `terlalu kecil: ${tiny.sw}x${tiny.sh}`);
  assert.ok(Math.abs(tiny.sw / tiny.sh - 1) < 0.01);

  const escaped = resizeCropRect(rect, 'nw', -5000, -5000, bounds);
  assert.ok(escaped.sx >= 0 && escaped.sy >= 0);
});

test('photoEdit: moving the crop keeps its size and stops at the edge', () => {
  const bounds = { rotW: 1000, rotH: 1000, aspect: 1, minSize: 50 };
  const rect = { sx: 100, sy: 100, sw: 400, sh: 400 };
  const moved = resizeCropRect(rect, 'move', 5000, -5000, bounds);
  assert.deepEqual([moved.sw, moved.sh], [400, 400]);
  assert.equal(moved.sx, 600);
  assert.equal(moved.sy, 0);
});

test('photoEdit: wheel zoom keeps the point under the cursor in place', () => {
  const bounds = { rotW: 1000, rotH: 1000, aspect: 1, minSize: 50 };
  const rect = { sx: 0, sy: 0, sw: 1000, sh: 1000 };
  // Cursor a quarter of the way in; after zooming out by half it must still be.
  const zoomed = scaleCropRect(rect, 0.5, 250, 250, bounds);
  assert.equal(zoomed.sw, 500);
  assert.ok(Math.abs((250 - zoomed.sx) / zoomed.sw - 0.25) < 0.001);
  assert.ok(Math.abs((250 - zoomed.sy) / zoomed.sh - 0.25) < 0.001);
});

test('photoEdit: hit testing finds handles, the body, and nothing outside', () => {
  const rect = { sx: 100, sy: 100, sw: 600, sh: 400 };
  assert.equal(hitTestCropRect(rect, 100, 100, 12), 'nw');
  assert.equal(hitTestCropRect(rect, 700, 500, 12), 'se');
  assert.equal(hitTestCropRect(rect, 400, 100, 12), 'n');
  assert.equal(hitTestCropRect(rect, 700, 300, 12), 'e');
  assert.equal(hitTestCropRect(rect, 100, 300, 12), 'w');
  assert.equal(hitTestCropRect(rect, 400, 300, 12), 'move');
  assert.equal(hitTestCropRect(rect, 40, 300, 12), null);
  assert.equal(hitTestCropRect(rect, 900, 900, 12), null);
});

test('photoEdit: the text box follows the block edge the user chose', () => {
  // Centred: the anchor is the middle of the block.
  assert.deepEqual(textBoxFromAnchor(500, 1000, 'tengah', 200, 80), {
    x: 400,
    y: 960,
    width: 200,
    height: 80,
  });
  // Left-aligned: the anchor is the left edge, so dragging puts the text's
  // left edge under the finger.
  assert.equal(textBoxFromAnchor(500, 1000, 'kiri', 200, 80).x, 500);
  assert.equal(textBoxFromAnchor(500, 1000, 'kanan', 200, 80).x, 300);
});

test('photoEdit: dragging the text snaps to the centre and the thirds', () => {
  const snapped = snapTextAnchor(0.505, 0.665, 0.015);
  assert.equal(snapped.x, 0.5);
  assert.ok(Math.abs((snapped.guideY ?? 0) - 2 / 3) < 1e-9);

  const free = snapTextAnchor(0.42, 0.77, 0.015);
  assert.equal(free.x, 0.42);
  assert.equal(free.guideX, null);
  assert.equal(free.guideY, null);

  // The guides are what the preview draws, so they must accompany the snap.
  const centreY = snapTextAnchor(0.42, 0.5, 0.015);
  assert.equal(centreY.guideY, 0.5);
});

test('photoEdit: the canvas font string is valid CSS order', () => {
  // Style and weight must precede the size, and the family must come last, or
  // the canvas silently ignores the whole string.
  const bold = buildCanvasFont(
    { ...DEFAULT_PHOTO_TEXT, weight: 800, italic: true, fontId: 'serif' },
    72
  );
  assert.equal(bold, 'italic 800 72px Georgia, "Times New Roman", serif');

  const fallback = buildCanvasFont(
    { ...DEFAULT_PHOTO_TEXT, weight: 123 as any, fontId: 'tidak-ada' },
    40
  );
  assert.match(fallback, /^700 40px /);
  assert.equal(fontStackFor('tidak-ada'), PHOTO_FONTS[0].stack);
  assert.equal(fontStackFor('mono'), '"JetBrains Mono", ui-monospace, monospace');
});

test('photoEdit: uppercase and blank lines are styled without touching the input', () => {
  const text = { ...DEFAULT_PHOTO_TEXT, value: 'judul besar\n\nbaris dua', uppercase: true };
  assert.deepEqual(textLinesOf(text), ['JUDUL BESAR', 'BARIS DUA']);
  // The stored value is what the user typed, so toggling the style off restores it.
  assert.equal(text.value, 'judul besar\n\nbaris dua');
  assert.deepEqual(textLinesOf({ ...text, value: '   ' }), []);
});

test('photoEdit: a draft saved with the old nine-way anchor opens where it was', () => {
  assert.deepEqual(legacyTextPosition('kanan-bawah'), { x: 0.96, y: 0.96, align: 'kanan' });
  assert.deepEqual(legacyTextPosition('tengah'), { x: 0.5, y: 0.5, align: 'tengah' });
  assert.deepEqual(legacyTextPosition('kiri-atas'), { x: 0.04, y: 0.04, align: 'kiri' });
  assert.equal(legacyTextPosition('aneh'), null);
  assert.equal(legacyTextPosition(undefined), null);

  const migrated = normalizePhotoState({ text: { anchor: 'kiri-atas', value: 'Halo' } as any });
  assert.equal(migrated.text.x, 0.04);
  assert.equal(migrated.text.y, 0.04);
  assert.equal(migrated.text.align, 'kiri');
  assert.equal(migrated.text.value, 'Halo');
});

test('photoEdit: state normalization repairs junk without throwing', () => {
  const repaired = normalizePhotoState({
    rotate90: 9,
    fineRotate: 999,
    ratio: '7:5' as any,
    crop: { zoom: 99, fokus_x: -4, fokus_y: 12, aspect: 'square', mode: 'crop' },
    text: {
      value: 'x'.repeat(500),
      sizePct: 99,
      color: 'merah',
      align: 'tengah-xyz' as any,
      x: 5,
      y: -2,
      lineHeight: 99,
    },
    output: { size: '16k' as any, format: 'gif' as any, quality: 5 },
  });
  assert.equal(repaired.rotate90, 1);
  assert.equal(repaired.fineRotate, 45);
  assert.equal(repaired.ratio, 'asli');
  assert.equal(repaired.crop.zoom, 4);
  assert.equal(repaired.crop.fokus_x, 0);
  assert.equal(repaired.crop.fokus_y, 1);
  assert.equal(repaired.text.value.length, 200);
  assert.equal(repaired.text.sizePct, 30);
  assert.equal(repaired.text.x, 1);
  assert.equal(repaired.text.y, 0);
  assert.equal(repaired.text.lineHeight, 2);
  assert.equal(repaired.text.color, '#ffffff');
  assert.equal(repaired.text.align, 'tengah');
  assert.equal(repaired.text.fontId, 'poppins');
  assert.equal(repaired.text.weight, 700);
  assert.equal(repaired.text.outline, false);
  assert.equal(repaired.output.size, 'fhd');
  assert.equal(repaired.output.format, 'jpeg');
  assert.equal(repaired.output.quality, 1);
  assert.equal(normalizePhotoState(null).ratio, 'asli');
});

test('photoEdit: describePhotoEdit names only what changed', () => {
  const labels = describePhotoEdit(
    withEdit({
      rotate90: 1,
      flipH: true,
      ratio: '1:1',
      adjust: { ...DEFAULT_PHOTO_EDIT.adjust, brightness: 1.2, preset: 'noir' },
      text: { ...DEFAULT_PHOTO_EDIT.text, value: 'Judul' },
    })
  );
  assert.ok(labels.includes('Rotasi 90°'));
  assert.ok(labels.includes('Cermin horizontal'));
  assert.ok(labels.includes('Crop 1:1'));
  assert.ok(labels.includes('Preset Noir'));
  assert.ok(labels.includes('Kecerahan +0.20'));
  assert.ok(labels.includes('Teks overlay'));
  assert.ok(!labels.includes('Zoom 1.00x'));
});

test('photoEdit: undo/redo walks manual edits through the shared history', () => {
  const docA = createPhotoDoc('asset-1');
  const docB = createPhotoDoc('asset-1', withEdit({ rotate90: 1 }));
  let history = createHistory<typeof docA>();

  // A slider drag (coalescing) then a discrete action (sealed).
  history = recordPhotoEdit(history, docA, docB, 1000);
  assert.equal(canUndo(history), true);

  const undo1 = undoHistory(history, docB);
  assert.deepEqual(undo1.state, docA);
  history = undo1.history;
  assert.equal(canRedo(history), true);

  const redo1 = redoHistory(history, docA);
  assert.deepEqual(redo1.state, docB);
});

test('photoEdit: a burst of slider ticks collapses into one undo step', () => {
  const doc0 = createPhotoDoc('asset-1');
  const doc1 = createPhotoDoc('asset-1', withEdit({ fineRotate: 5 }));
  const doc2 = createPhotoDoc('asset-1', withEdit({ fineRotate: 10 }));
  let history = createHistory<typeof doc0>();
  history = recordPhotoEdit(history, doc0, doc1, 1000);
  history = recordPhotoEdit(history, doc1, doc2, 1100);
  // One step back returns to before the whole drag.
  assert.equal(history.past.length, 1);
  const undone = undoHistory(history, doc2);
  assert.deepEqual(undone.state, doc0);
});

test('photoEdit: two discrete actions stay two undo steps', () => {
  const doc0 = createPhotoDoc('asset-1');
  const doc1 = createPhotoDoc('asset-1', withEdit({ rotate90: 1 }));
  const doc2 = createPhotoDoc('asset-1', withEdit({ rotate90: 2 }));
  let history = createHistory<typeof doc0>();
  history = recordPhotoEdit(history, doc0, doc1, 1000, 0);
  history = recordPhotoEdit(history, doc1, doc2, 1005, 0);
  assert.equal(history.past.length, 2);
  const undone = undoHistory(history, doc2);
  assert.deepEqual(undone.state, doc1);
});

test('photoEdit: an AI result is another step in the same stack', () => {
  const before = createPhotoDoc('asset-1', withEdit({ rotate90: 1 }));
  // The AI produced a new asset; the recipe resets to nothing.
  const after = createPhotoDoc('asset-2');
  let history = createHistory<typeof before>();
  history = recordPhotoEdit(history, before, after, 2000, 0);
  const undone = undoHistory(history, after);
  assert.deepEqual(undone.state, before);
  assert.equal(undone.state?.sourceAssetId, 'asset-1');
});
