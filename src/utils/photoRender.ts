import type { PhotoEditState, PhotoFormat } from './photoEdit.ts';
import {
  buildCanvasFont,
  buildPhotoFilterString,
  computeOutputDimensions,
  rotatedDimensions,
  textBoxFromAnchor,
  textLinesOf,
} from './photoEdit.ts';
import { computeCropViewport } from './timeline.ts';

/**
 * Canvas renderer for the photo editor.
 *
 * Browser-only (it needs a canvas), so the arithmetic it depends on lives in
 * `photoEdit.ts` and is tested there. Everything here is the painting itself:
 * orientation, crop, filters, text, and the four effects a CSS filter cannot
 * express (warmth, vignette, grain, sharpen).
 *
 * One renderer serves the preview, the crop-mode backdrop and the saved file.
 * The differences are `maxEdge` (preview only) and `fullFrame` (crop mode shows
 * the whole photo so the crop handles have something to move over). Because the
 * export goes through exactly the same code path, what the user sees is what
 * gets saved.
 */

export interface PhotoSource {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export interface RenderOptions {
  /** Caps the rendered size (preview). Output dimensions are unaffected. */
  maxEdge?: number;
  /**
   * Draws the entire oriented photo, ignoring the crop.
   *
   * Crop mode needs this: dragging handles over an already-cropped view would
   * give the user no way to widen the frame back out. The look effects that
   * depend on the final frame (vignette, grain, text) are skipped in this mode,
   * because they would be drawn against a frame that is not the real one.
   */
  fullFrame?: boolean;
}

/** A box in rendered-canvas pixels. */
export interface CanvasBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RenderedPhoto {
  width: number;
  height: number;
  /** Where the text block landed, so the preview can hit-test a drag on it. */
  textBox: CanvasBox | null;
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/**
 * Applies rotation and mirroring to produce the canvas the crop is measured in.
 *
 * The canvas is sized to the rotated bounding box, so straightening a photo
 * exposes corners; they are filled with white rather than left transparent,
 * because a transparent corner saved as JPEG turns black and looks like a bug.
 */
function buildOrientedSource(source: PhotoSource, state: PhotoEditState): HTMLCanvasElement {
  const bounds = rotatedDimensions(source.width, source.height, state.rotate90, state.fineRotate);
  const canvas = createCanvas(bounds.width, bounds.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((state.fineRotate * Math.PI) / 180);
  ctx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
  const quarter = ((Math.round(state.rotate90) % 4) + 4) % 4;
  ctx.rotate((quarter * Math.PI) / 2);

  // After an odd number of quarter turns the drawn box is the transposed one.
  const drawW = quarter % 2 === 0 ? source.width : source.height;
  const drawH = quarter % 2 === 0 ? source.height : source.width;
  ctx.drawImage(source.image, -drawW / 2, -drawH / 2, drawW, drawH);

  return canvas;
}

/**
 * Unsharp mask: centre 1+4a, edge neighbours -a.
 *
 * A real convolution, not a contrast bump — "pertajam" that only raises
 * contrast looks like a sharpening slider but destroys shadow detail instead of
 * restoring edges. `amount` is pre-scaled by the caller so 1.0 is strong but
 * does not produce halos.
 */
function applySharpen(canvas: HTMLCanvasElement, amount: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || amount <= 0) return;
  const { width, height } = canvas;
  if (width < 3 || height < 3) return;

  const image = ctx.getImageData(0, 0, width, height);
  const src = image.data;
  const out = ctx.createImageData(width, height);
  const dst = out.data;
  const a = Math.min(1.2, amount * 0.75);
  const centre = 1 + 4 * a;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        // Borders have no neighbours on one side: copy through untouched.
        dst[i] = src[i];
        dst[i + 1] = src[i + 1];
        dst[i + 2] = src[i + 2];
        dst[i + 3] = src[i + 3];
        continue;
      }
      const up = i - width * 4;
      const down = i + width * 4;
      const left = i - 4;
      const right = i + 4;
      for (let c = 0; c < 3; c++) {
        const value =
          centre * src[i + c] -
          a * (src[up + c] + src[down + c] + src[left + c] + src[right + c]);
        dst[i + c] = value < 0 ? 0 : value > 255 ? 255 : value;
      }
      dst[i + 3] = src[i + 3];
    }
  }
  ctx.putImageData(out, 0, 0);
}

/** Cached noise tile; regenerating it per render would flicker between frames. */
let noiseTile: HTMLCanvasElement | null = null;

function getNoiseTile(): HTMLCanvasElement {
  if (noiseTile) return noiseTile;
  const tile = createCanvas(128, 128);
  const ctx = tile.getContext('2d');
  if (ctx) {
    const image = ctx.createImageData(tile.width, tile.height);
    for (let i = 0; i < image.data.length; i += 4) {
      const value = 128 + (Math.random() * 2 - 1) * 110;
      image.data[i] = value;
      image.data[i + 1] = value;
      image.data[i + 2] = value;
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }
  noiseTile = tile;
  return tile;
}

function paintGrain(ctx: CanvasRenderingContext2D, width: number, height: number, amount: number): void {
  if (amount <= 0.01) return;
  const tile = getNoiseTile();
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = Math.min(0.6, amount * 0.5);
  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern) {
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
}

function paintWarmth(ctx: CanvasRenderingContext2D, width: number, height: number, warmth: number): void {
  if (Math.abs(warmth) <= 0.01) return;
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = Math.min(0.5, Math.abs(warmth) * 0.45);
  ctx.fillStyle = warmth > 0 ? '#ff9a3c' : '#3ca0ff';
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

/**
 * Paints the text block and reports where it landed.
 *
 * The block is measured first (`measureText` on the widest line), because the
 * anchor describes an edge of the block rather than a baseline: without the
 * measurement, dragging the text would move it by a mystery offset and the
 * preview's hit box would not match what is on screen.
 */
function paintText(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: PhotoEditState
): CanvasBox | null {
  const lines = textLinesOf(state.text);
  if (lines.length === 0) return null;

  const size = Math.max(8, (height * state.text.sizePct) / 100);
  const lineHeight = size * state.text.lineHeight;
  const anchorX = Math.min(width, Math.max(0, state.text.x * width));
  const anchorY = Math.min(height, Math.max(0, state.text.y * height));

  ctx.save();
  ctx.font = buildCanvasFont(state.text, size);
  ctx.textAlign =
    state.text.align === 'kiri' ? 'left' : state.text.align === 'kanan' ? 'right' : 'center';
  ctx.textBaseline = 'middle';

  const widest = lines.reduce((max, line) => Math.max(max, ctx.measureText(line).width), 0);
  const box = textBoxFromAnchor(
    anchorX,
    anchorY,
    state.text.align,
    Math.min(widest, width * 0.92),
    lineHeight * lines.length
  );

  ctx.fillStyle = state.text.color;
  if (state.text.outline) {
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = Math.max(1, size * 0.09);
    ctx.lineJoin = 'round';
  }
  if (state.text.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = size * 0.3;
    ctx.shadowOffsetY = size * 0.06;
  }

  lines.forEach((line, index) => {
    const y = box.y + lineHeight * (index + 0.5);
    if (state.text.outline) ctx.strokeText(line, anchorX, y, width * 0.92);
    ctx.fillText(line, anchorX, y, width * 0.92);
  });
  ctx.restore();

  return box;
}

/**
 * Paints `state` onto `canvas`.
 *
 * The pipeline order matters and mirrors every other editor: orient, crop,
 * filter, then paint the overlays. Vignette after crop means the darkening
 * hugs the final frame rather than the original edges; grain last means it is
 * not itself blurred by the filter pass.
 */
export function renderPhoto(
  canvas: HTMLCanvasElement,
  source: PhotoSource,
  state: PhotoEditState,
  options: RenderOptions = {}
): RenderedPhoto {
  const oriented = buildOrientedSource(source, state);

  // In crop mode the canvas *is* the photo, so the overlay's source-to-screen
  // mapping is a single scale factor.
  const full = options.fullFrame
    ? { width: oriented.width, height: oriented.height }
    : computeOutputDimensions(state, oriented.width, oriented.height);

  let width = Math.max(1, Math.round(full.width));
  let height = Math.max(1, Math.round(full.height));
  if (options.maxEdge && Math.max(width, height) > options.maxEdge) {
    const scale = options.maxEdge / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { width, height, textBox: null };

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.filter = buildPhotoFilterString(state.adjust);
  if (options.fullFrame) {
    ctx.drawImage(oriented, 0, 0, width, height);
  } else {
    // The frame ratio is decided by `ratio`, not by crop.aspect: the photo
    // editor offers shapes (4:5, 2:3, 21:9) the timeline's crop type cannot name.
    const viewport = computeCropViewport(oriented.width, oriented.height, width, height, {
      ...state.crop,
      mode: 'crop',
    });
    ctx.drawImage(oriented, viewport.sx, viewport.sy, viewport.sw, viewport.sh, 0, 0, width, height);
  }
  ctx.restore();

  if (options.fullFrame) {
    // Frame-dependent effects are deliberately absent: see `fullFrame`.
    return { width, height, textBox: null };
  }

  // Order: sharpening restores edges first, then the look, then the texture.
  applySharpen(canvas, state.adjust.sharpen);
  paintWarmth(ctx, width, height, state.adjust.warmth);

  if (state.adjust.vignette > 0.02) {
    const gradient = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.25,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72
    );
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, `rgba(0,0,0,${(state.adjust.vignette * 0.78).toFixed(2)})`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }

  paintGrain(ctx, width, height, state.adjust.grain);
  const textBox = paintText(ctx, width, height, state);

  return { width, height, textBox };
}

/** Encodes a rendered canvas, for both saving and downloading. */
export function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: PhotoFormat,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => resolve(blob),
      format === 'png' ? 'image/png' : 'image/jpeg',
      format === 'png' ? undefined : quality
    );
  });
}

/**
 * Loads an image element for a rendered URL.
 *
 * `crossOrigin` is deliberately unset: the media routes are same-origin, and
 * requesting CORS would only add a round trip. A cross-origin image would taint
 * the canvas and break saving — which is the visible symptom if this ever stops
 * being true.
 */
export function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Gagal memuat foto untuk diedit.'));
    image.src = url;
  });
}
