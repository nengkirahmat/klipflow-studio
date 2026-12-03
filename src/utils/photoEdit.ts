import type {
  CropTransform,
  FilterPreset,
  VisualFilterSettings,
} from '../types/studio';
import { FILTER_PRESETS, MAX_CROP_ZOOM, buildCssFilterString } from './timeline.ts';
import { recordChange, type History } from './history.ts';

/**
 * The manual half of the photo editor: every decision about what a photo edit
 * *is* lives here, as pure functions.
 *
 * The tab is deliberately two editors in one. AI edits replace the pixels
 * wholesale; manual edits are a recipe applied to the pixels on demand, so they
 * can be re-rendered at any resolution, undone, and saved without spending a
 * single AI token. Keeping the recipe in a plain serialisable object is what
 * makes undo/redo, the history list, and "save without AI" all fall out of the
 * same structure.
 *
 * Rendering lives in `photoRender.ts` (it needs a canvas); the arithmetic that
 * decides *what* to render — crop geometry, output size, rotation bounds — is
 * here so it can be unit-tested without a browser.
 */

/** Everything a manual edit can change about the pixels, apart from geometry. */
export interface PhotoAdjustments extends VisualFilterSettings {
  /** -1 (cool/blue) .. 1 (warm/orange). */
  warmth: number;
  /** -180 .. 180 degrees. */
  hue: number;
  /** 0 .. 1 */
  grayscale: number;
  /** 0 .. 1 film-like noise. */
  grain: number;
  /** 0 .. 1 unsharp-mask amount. */
  sharpen: number;
}

/** Which edge of the text block the anchor point sits on, and how lines align. */
export type PhotoTextAlign = 'kiri' | 'tengah' | 'kanan';

export const PHOTO_TEXT_ALIGNS: readonly PhotoTextAlign[] = ['kiri', 'tengah', 'kanan'];

/** Font families offered for overlays, mapped to stacks the browser can render. */
export interface PhotoFont {
  id: string;
  label: string;
  stack: string;
}

/**
 * The first three are the families this app already loads (see index.html), so
 * they render identically for everyone. The rest are system stacks: they exist
 * on the viewer's own machine, which is fine for an editor that draws locally.
 */
export const PHOTO_FONTS: PhotoFont[] = [
  { id: 'poppins', label: 'Poppins (Modern)', stack: '"Poppins", system-ui, sans-serif' },
  {
    id: 'jakarta',
    label: 'Plus Jakarta Sans',
    stack: '"Plus Jakarta Sans", system-ui, sans-serif',
  },
  { id: 'mono', label: 'JetBrains Mono', stack: '"JetBrains Mono", ui-monospace, monospace' },
  {
    id: 'sistem',
    label: 'Sans Sistem',
    stack: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  },
  { id: 'serif', label: 'Serif (Georgia)', stack: 'Georgia, "Times New Roman", serif' },
  { id: 'impact', label: 'Impact (Judul Tebal)', stack: 'Impact, "Arial Black", sans-serif' },
  { id: 'courier', label: 'Courier (Klasik)', stack: '"Courier New", Courier, monospace' },
];

export const PHOTO_FONT_WEIGHTS = [400, 600, 700, 800] as const;

export interface PhotoTextOverlay {
  value: string;
  /** Font size as a percentage of the output height, so it scales with resolution. */
  sizePct: number;
  color: string;
  align: PhotoTextAlign;
  /**
   * Where the block sits, as a fraction of the frame. The anchor is the block's
   * centre, or its left/right edge when `align` says so — which is what makes
   * dragging the text on the preview land exactly where the pointer is.
   */
  x: number;
  y: number;
  /** Id from `PHOTO_FONTS`; an unknown id falls back to the first entry. */
  fontId: string;
  weight: number;
  italic: boolean;
  /** Cover-style ALL CAPS. */
  uppercase: boolean;
  /** Multiplier on the font size. */
  lineHeight: number;
  /** Dark outline, so a light caption survives a bright photo. */
  outline: boolean;
  /** Draws a soft shadow so light text stays readable on a light photo. */
  shadow: boolean;
}

export const DEFAULT_PHOTO_TEXT: PhotoTextOverlay = {
  value: '',
  sizePct: 6,
  color: '#ffffff',
  align: 'tengah',
  x: 0.5,
  y: 0.88,
  fontId: 'poppins',
  weight: 700,
  italic: false,
  uppercase: false,
  lineHeight: 1.18,
  outline: false,
  shadow: true,
};

/** Resolves a stored font id to a usable stack, falling back rather than failing. */
export function fontStackFor(fontId: unknown): string {
  const found = PHOTO_FONTS.find((font) => font.id === fontId);
  return (found ?? PHOTO_FONTS[0]).stack;
}

/**
 * The CSS font shorthand a canvas context expects.
 *
 * Order matters here: `italic` and the weight must precede the size, and the
 * family must come last, or the whole string is ignored and the text silently
 * falls back to the default 10px sans-serif.
 */
export function buildCanvasFont(text: PhotoTextOverlay, sizePx: number): string {
  const style = text.italic ? 'italic ' : '';
  const weight = PHOTO_FONT_WEIGHTS.includes(text.weight as (typeof PHOTO_FONT_WEIGHTS)[number])
    ? text.weight
    : DEFAULT_PHOTO_TEXT.weight;
  return `${style}${weight} ${Math.max(1, sizePx)}px ${fontStackFor(text.fontId)}`;
}

/** Applies the uppercase style without touching what the user typed. */
export function textLinesOf(text: PhotoTextOverlay): string[] {
  const raw = text.value.replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  return (text.uppercase ? lines.map((line) => line.toUpperCase()) : lines).filter(
    (line) => line.trim().length > 0
  );
}

/**
 * Maps the old nine-way anchor (`kanan-bawah`) onto a free position.
 *
 * Kept so a draft saved before dragging existed still opens where the user put
 * it, instead of snapping every caption to the default corner.
 */
export function legacyTextPosition(
  anchor: unknown
): { x: number; y: number; align: PhotoTextAlign } | null {
  if (typeof anchor !== 'string') return null;
  const [horizontal, vertical] = anchor.split('-');
  if (!['kiri', 'tengah', 'kanan'].includes(horizontal)) return null;
  if (vertical && !['atas', 'tengah', 'bawah'].includes(vertical)) return null;

  const inset = 1 - 0.04;
  // Rounded, so `1 - 0.96` does not leave 0.040000000000000036 in stored state.
  const axis = (value: string | undefined): number =>
    Number(
      (value === 'kiri' || value === 'atas'
        ? 1 - inset
        : value === 'kanan' || value === 'bawah'
          ? inset
          : 0.5
      ).toFixed(4)
    );
  return {
    x: axis(horizontal),
    y: axis(vertical ?? 'tengah'),
    align: horizontal === 'kiri' ? 'kiri' : horizontal === 'kanan' ? 'kanan' : 'tengah',
  };
}

/** The block's box in canvas pixels, given its measured size and its anchor. */
export function textBoxFromAnchor(
  anchorX: number,
  anchorY: number,
  align: PhotoTextAlign,
  blockWidth: number,
  blockHeight: number
): { x: number; y: number; width: number; height: number } {
  const left =
    align === 'kiri'
      ? anchorX
      : align === 'kanan'
        ? anchorX - blockWidth
        : anchorX - blockWidth / 2;
  return { x: left, y: anchorY - blockHeight / 2, width: blockWidth, height: blockHeight };
}

/**
 * Pulls a dragged text block onto the centre or the thirds when it gets close.
 *
 * Free dragging alone leaves captions a few pixels off centre, which reads as
 * sloppy rather than casual. The returned guides are drawn while the snap is
 * active, so the user sees *why* the text stopped moving.
 */
export function snapTextAnchor(
  x: number,
  y: number,
  threshold = 0.015
): { x: number; y: number; guideX: number | null; guideY: number | null } {
  const candidates = [0.5, 1 / 3, 2 / 3];
  let bestX: number | null = null;
  let bestY: number | null = null;
  let dx = threshold;
  let dy = threshold;

  for (const candidate of candidates) {
    const gapX = Math.abs(x - candidate);
    if (gapX < dx) {
      dx = gapX;
      bestX = candidate;
    }
    const gapY = Math.abs(y - candidate);
    if (gapY < dy) {
      dy = gapY;
      bestY = candidate;
    }
  }

  return {
    x: bestX ?? x,
    y: bestY ?? y,
    guideX: bestX,
    guideY: bestY,
  };
}

/** Crop ratios offered for photos. Wider than the timeline's three, on purpose. */
export type PhotoCropRatio = 'asli' | '1:1' | '4:5' | '3:4' | '2:3' | '9:16' | '16:9' | '3:2' | '21:9';

export const PHOTO_CROP_RATIOS: Array<{ id: PhotoCropRatio; label: string; ratio: number | null }> = [
  { id: 'asli', label: 'Asli', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '2:3', label: '2:3', ratio: 2 / 3 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '21:9', label: '21:9', ratio: 21 / 9 },
];

export type PhotoOutputSize = 'asli' | 'hd' | 'fhd' | '2k' | '4k';
export type PhotoFormat = 'png' | 'jpeg';

export const PHOTO_OUTPUT_SIZES: Array<{ id: PhotoOutputSize; label: string; longEdge: number }> = [
  { id: 'asli', label: 'Sesuai potongan', longEdge: 0 },
  { id: 'hd', label: 'HD 720', longEdge: 1280 },
  { id: 'fhd', label: 'Full HD 1080', longEdge: 1920 },
  { id: '2k', label: '2K', longEdge: 2560 },
  { id: '4k', label: '4K', longEdge: 3840 },
];

/** Beyond this a canvas allocation fails or the tab stalls; also caps upscaling. */
export const MAX_PHOTO_EDGE = 8192;

export interface PhotoEditState {
  /** Quarter turns, 0..3. */
  rotate90: number;
  /** Straightening angle in degrees, -45..45. */
  fineRotate: number;
  flipH: boolean;
  flipV: boolean;
  ratio: PhotoCropRatio;
  /**
   * Focus and zoom within the `ratio` frame. `aspect` is carried for shape
   * compatibility with the timeline's crop type; the frame ratio comes from
   * `ratio` above, which supports more shapes than `AspectRatioMode` does.
   */
  crop: CropTransform;
  adjust: PhotoAdjustments;
  text: PhotoTextOverlay;
  output: { size: PhotoOutputSize; format: PhotoFormat; quality: number };
}

export const DEFAULT_PHOTO_ADJUSTMENTS: PhotoAdjustments = {
  preset: 'none',
  brightness: 1,
  contrast: 1,
  saturate: 1,
  blur: 0,
  sepia: 0,
  vignette: 0,
  warmth: 0,
  hue: 0,
  grayscale: 0,
  grain: 0,
  sharpen: 0,
};

export const DEFAULT_PHOTO_CROP: CropTransform = {
  aspect: 'original',
  mode: 'crop',
  fokus_x: 0.5,
  fokus_y: 0.5,
  zoom: 1,
};

export const DEFAULT_PHOTO_EDIT: PhotoEditState = {
  rotate90: 0,
  fineRotate: 0,
  flipH: false,
  flipV: false,
  ratio: 'asli',
  crop: { ...DEFAULT_PHOTO_CROP },
  adjust: { ...DEFAULT_PHOTO_ADJUSTMENTS },
  text: { ...DEFAULT_PHOTO_TEXT },
  output: { size: 'fhd', format: 'jpeg', quality: 0.92 },
};

/**
 * Every preset id this module accepts.
 *
 * Declared before `clampAdjustments` uses it, and separate from the preset list
 * itself, because that list is *built* by calling `clampAdjustments` — reading
 * it from inside would hit the temporal dead zone during module initialisation.
 * Validation has to cover the photo-only presets too, not just the timeline's:
 * checking `FILTER_PRESETS` alone silently reset `cool`/`pop`/`faded`/`dramatic`
 * back to "none" on every reload, losing the highlighted chip while keeping the
 * values, which made the UI contradict the photo.
 */
const PHOTO_PRESET_IDS = [
  'none',
  'cinematic',
  'vivid',
  'warm',
  'mono',
  'noir',
  'soft',
  'cool',
  'pop',
  'faded',
  'dramatic',
] as const;

/** Clamps every adjustment into the range its control offers. */
export function clampAdjustments(raw: Partial<PhotoAdjustments> | undefined): PhotoAdjustments {
  const base = DEFAULT_PHOTO_ADJUSTMENTS;
  const num = (value: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const preset =
    typeof raw?.preset === 'string' && (PHOTO_PRESET_IDS as readonly string[]).includes(raw.preset)
      ? (raw.preset as FilterPreset)
      : base.preset;

  return {
    preset,
    brightness: num(raw?.brightness, base.brightness, 0.5, 1.5),
    contrast: num(raw?.contrast, base.contrast, 0.5, 1.5),
    saturate: num(raw?.saturate, base.saturate, 0, 2),
    blur: num(raw?.blur, base.blur, 0, 10),
    sepia: num(raw?.sepia, base.sepia, 0, 1),
    vignette: num(raw?.vignette, base.vignette, 0, 1),
    warmth: num(raw?.warmth, base.warmth, -1, 1),
    hue: num(raw?.hue, base.hue, -180, 180),
    grayscale: num(raw?.grayscale, base.grayscale, 0, 1),
    grain: num(raw?.grain, base.grain, 0, 1),
    sharpen: num(raw?.sharpen, base.sharpen, 0, 1),
  };
}

export function clampCrop(raw: Partial<CropTransform> | undefined): CropTransform {
  const num = (value: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  return {
    aspect: raw?.aspect ?? DEFAULT_PHOTO_CROP.aspect,
    mode: 'crop',
    fokus_x: num(raw?.fokus_x, 0.5, 0, 1),
    fokus_y: num(raw?.fokus_y, 0.5, 0, 1),
    zoom: num(raw?.zoom, 1, 1, MAX_CROP_ZOOM),
  };
}

/**
 * Repairs a state loaded from storage or built by an older version.
 *
 * The parameter is deliberately a *deep* partial: this is the boundary where
 * untrusted, possibly stale JSON enters, so every nested object may be missing
 * fields or hold wrong types, and the job is to produce something usable rather
 * than to reject it.
 */
export function normalizePhotoState(
  raw:
    | (Partial<Omit<PhotoEditState, 'crop' | 'adjust' | 'text' | 'output'>> & {
        crop?: Partial<CropTransform>;
        adjust?: Partial<PhotoAdjustments>;
        text?: Partial<PhotoTextOverlay>;
        output?: Partial<PhotoEditState['output']>;
      })
    | null
    | undefined
): PhotoEditState {
  const ratioIds = PHOTO_CROP_RATIOS.map((r) => r.id);
  const sizeIds = PHOTO_OUTPUT_SIZES.map((s) => s.id);
  const text = raw?.text ?? DEFAULT_PHOTO_TEXT;
  // Older drafts stored a nine-way `anchor` instead of a free position; it is
  // mapped rather than dropped so an in-progress edit keeps its layout.
  const legacy = legacyTextPosition((text as { anchor?: unknown })?.anchor);
  const num01 = (value: unknown, fallback: number): number => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
  };

  const quarter = Math.round(Number(raw?.rotate90));
  return {
    rotate90: Number.isFinite(quarter) ? ((quarter % 4) + 4) % 4 : 0,
    fineRotate: Math.min(45, Math.max(-45, Number(raw?.fineRotate) || 0)),
    flipH: Boolean(raw?.flipH),
    flipV: Boolean(raw?.flipV),
    ratio: ratioIds.includes(raw?.ratio as PhotoCropRatio)
      ? (raw!.ratio as PhotoCropRatio)
      : 'asli',
    crop: clampCrop(raw?.crop),
    adjust: clampAdjustments(raw?.adjust),
    text: {
      value: String(text?.value ?? '').slice(0, 200),
      sizePct: Math.min(30, Math.max(2, Number(text?.sizePct) || DEFAULT_PHOTO_TEXT.sizePct)),
      color: /^#[0-9a-fA-F]{6}$/.test(String(text?.color))
        ? String(text.color)
        : DEFAULT_PHOTO_TEXT.color,
      align: (PHOTO_TEXT_ALIGNS as readonly string[]).includes(String(text?.align))
        ? (text.align as PhotoTextAlign)
        : legacy?.align ?? DEFAULT_PHOTO_TEXT.align,
      x: num01(text?.x, legacy?.x ?? DEFAULT_PHOTO_TEXT.x),
      y: num01(text?.y, legacy?.y ?? DEFAULT_PHOTO_TEXT.y),
      fontId: PHOTO_FONTS.some((font) => font.id === text?.fontId)
        ? String(text.fontId)
        : DEFAULT_PHOTO_TEXT.fontId,
      weight: PHOTO_FONT_WEIGHTS.includes(text?.weight as (typeof PHOTO_FONT_WEIGHTS)[number])
        ? Number(text.weight)
        : DEFAULT_PHOTO_TEXT.weight,
      italic: Boolean(text?.italic),
      uppercase: Boolean(text?.uppercase),
      lineHeight: Math.min(2, Math.max(0.9, Number(text?.lineHeight) || DEFAULT_PHOTO_TEXT.lineHeight)),
      outline: Boolean(text?.outline),
      shadow: text?.shadow !== false,
    },
    output: {
      size: sizeIds.includes(raw?.output?.size as PhotoOutputSize)
        ? (raw!.output!.size as PhotoOutputSize)
        : DEFAULT_PHOTO_EDIT.output.size,
      format: raw?.output?.format === 'png' ? 'png' : 'jpeg',
      quality: Math.min(1, Math.max(0.4, Number(raw?.output?.quality) || 0.92)),
    },
  };
}

export interface PhotoPreset {
  id: string;
  label: string;
  adjustments: PhotoAdjustments;
}

/** Builds a preset from a partial adjustment set, filling the rest with defaults. */
function preset(id: string, label: string, partial: Partial<PhotoAdjustments>): PhotoPreset {
  return { id, label, adjustments: clampAdjustments({ ...partial, preset: 'none' }) };
}

const timelinePreset = (id: FilterPreset): PhotoAdjustments =>
  clampAdjustments({ ...FILTER_PRESETS[id], preset: 'none' });

/**
 * Ready-made looks. The first seven are the timeline's own presets, so a photo
 * and a video clip styled with "Sinematik" match each other; the rest are
 * photo-only because they lean on adjustments the video path does not have.
 */
export const PHOTO_PRESETS: PhotoPreset[] = [
  preset('none', 'Tanpa', {}),
  { id: 'cinematic', label: 'Sinematik', adjustments: timelinePreset('cinematic') },
  { id: 'vivid', label: 'Cerah Hidup', adjustments: timelinePreset('vivid') },
  { id: 'warm', label: 'Hangat', adjustments: timelinePreset('warm') },
  { id: 'mono', label: 'Hitam Putih', adjustments: timelinePreset('mono') },
  { id: 'noir', label: 'Noir', adjustments: timelinePreset('noir') },
  { id: 'soft', label: 'Lembut', adjustments: timelinePreset('soft') },
  preset('cool', 'Dingin', { warmth: -0.4, hue: -10, saturate: 1.05, brightness: 1.02, contrast: 1.05 }),
  preset('pop', 'Tajam (HD)', { contrast: 1.14, saturate: 1.18, sharpen: 0.4, brightness: 1.02 }),
  preset('faded', 'Pudar', { contrast: 0.88, saturate: 0.82, brightness: 1.06, sepia: 0.12, grain: 0.12 }),
  preset('dramatic', 'Dramatis', { contrast: 1.3, saturate: 0.95, vignette: 0.6, sharpen: 0.25 }),
];

/**
 * The CSS filter string a canvas applies for these adjustments.
 *
 * Composed on top of the timeline's builder rather than written afresh: the
 * shared terms (brightness/contrast/saturate/blur/sepia) must produce exactly
 * the same look in a photo as in a video clip. Warmth, grain, vignette and
 * sharpen are not CSS filters at all — they are painted by the renderer — so
 * they are absent here on purpose.
 */
export function buildPhotoFilterString(adjust: PhotoAdjustments): string {
  const base = buildCssFilterString(adjust);
  const extra: string[] = [];
  if (Math.abs(adjust.hue) > 0.5) extra.push(`hue-rotate(${adjust.hue.toFixed(0)}deg)`);
  if (adjust.grayscale > 0.01) extra.push(`grayscale(${adjust.grayscale.toFixed(2)})`);
  const parts = [base === 'none' ? '' : base, ...extra].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

/** The frame ratio a state asks for, given the (already rotated) source size. */
export function photoAspectRatio(state: PhotoEditState, rotW: number, rotH: number): number {
  const entry = PHOTO_CROP_RATIOS.find((r) => r.id === state.ratio);
  if (entry?.ratio) return entry.ratio;
  return Math.max(1, rotW) / Math.max(1, rotH);
}

/** Largest box with `aspect` that fits inside `srcW x srcH`, centered. */
export function fitBox(
  srcW: number,
  srcH: number,
  aspect: number
): { width: number; height: number } {
  const safeW = Math.max(2, srcW);
  const safeH = Math.max(2, srcH);
  const safeAspect = Math.max(0.01, aspect);
  const targetAspect = safeW / safeH;
  if (targetAspect > safeAspect) {
    return { width: safeH * safeAspect, height: safeH };
  }
  return { width: safeW, height: safeW / safeAspect };
}

/**
 * Size of the source after quarter turns and straightening.
 *
 * A straightening angle rotates the rectangle inside a larger one, so the
 * bounding box grows — and that box is what subsequent crop coordinates are
 * relative to. Getting this wrong shifts the crop by a few pixels per degree.
 */
export function rotatedDimensions(
  srcW: number,
  srcH: number,
  rotate90: number,
  fineRotate: number
): { width: number; height: number } {
  const quarter = ((Math.round(rotate90) % 4) + 4) % 4;
  const swapped = quarter % 2 === 1;
  const baseW = Math.max(2, swapped ? srcH : srcW);
  const baseH = Math.max(2, swapped ? srcW : srcH);

  const angle = Math.abs(Number(fineRotate) || 0);
  if (angle < 0.01) {
    return { width: baseW, height: baseH };
  }
  const rad = (angle * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return {
    width: Math.ceil(baseW * cos + baseH * sin),
    height: Math.ceil(baseW * sin + baseH * cos),
  };
}

/**
 * Output pixel size for a state.
 *
 * "Sesuai potongan" means the pixels actually sampled from the source, which is
 * the only size that neither invents nor throws away detail; the fixed sizes
 * scale the frame's long edge, so a 9:16 story export lands on 1080x1920
 * regardless of what the camera produced.
 */
export function computeOutputDimensions(
  state: PhotoEditState,
  rotW: number,
  rotH: number
): { width: number; height: number } {
  const aspect = photoAspectRatio(state, rotW, rotH);
  const zoom = Math.min(MAX_CROP_ZOOM, Math.max(1, state.crop.zoom || 1));
  const entry = PHOTO_OUTPUT_SIZES.find((s) => s.id === state.output.size);

  if (!entry || entry.longEdge === 0) {
    const box = fitBox(rotW, rotH, aspect);
    const width = Math.round(box.width / zoom);
    const height = Math.round(box.height / zoom);
    return {
      width: Math.min(MAX_PHOTO_EDGE, Math.max(16, width)),
      height: Math.min(MAX_PHOTO_EDGE, Math.max(16, height)),
    };
  }

  const long = entry.longEdge;
  const width = aspect >= 1 ? long : Math.round(long * aspect);
  const height = aspect >= 1 ? Math.round(long / aspect) : long;
  return {
    width: Math.min(MAX_PHOTO_EDGE, Math.max(16, width)),
    height: Math.min(MAX_PHOTO_EDGE, Math.max(16, height)),
  };
}

export function nextQuarterTurn(current: number, delta: number): number {
  return (((Math.round(current) + delta) % 4) + 4) % 4;
}

export function isDefaultPhotoEdit(state: PhotoEditState): boolean {
  return isSamePhotoEdit(state, DEFAULT_PHOTO_EDIT);
}

/** Structural comparison, used to skip a redundant undo step and to diff a state. */
export function isSamePhotoEdit(a: PhotoEditState, b: PhotoEditState): boolean {
  return (
    a.rotate90 === b.rotate90 &&
    a.fineRotate === b.fineRotate &&
    a.flipH === b.flipH &&
    a.flipV === b.flipV &&
    a.ratio === b.ratio &&
    a.crop.fokus_x === b.crop.fokus_x &&
    a.crop.fokus_y === b.crop.fokus_y &&
    a.crop.zoom === b.crop.zoom &&
    a.output.size === b.output.size &&
    a.output.format === b.output.format &&
    a.output.quality === b.output.quality &&
    a.text.value === b.text.value &&
    a.text.sizePct === b.text.sizePct &&
    a.text.color === b.text.color &&
    a.text.align === b.text.align &&
    a.text.x === b.text.x &&
    a.text.y === b.text.y &&
    a.text.fontId === b.text.fontId &&
    a.text.weight === b.text.weight &&
    a.text.italic === b.text.italic &&
    a.text.uppercase === b.text.uppercase &&
    a.text.lineHeight === b.text.lineHeight &&
    a.text.outline === b.text.outline &&
    a.text.shadow === b.text.shadow &&
    ADJUSTMENT_KEYS.every((key) => a.adjust[key] === b.adjust[key])
  );
}

const ADJUSTMENT_KEYS: Array<keyof PhotoAdjustments> = [
  'preset',
  'brightness',
  'contrast',
  'saturate',
  'blur',
  'sepia',
  'vignette',
  'warmth',
  'hue',
  'grayscale',
  'grain',
  'sharpen',
];

/**
 * One undoable step of the photo editor.
 *
 * The source asset id is part of the snapshot so that an AI edit — which swaps
 * the photo wholesale — sits in the same undo stack as a brightness tweak.
 * Without it, undoing after an AI result would leave the user staring at the
 * new photo with the old adjustments applied to it.
 */
export interface PhotoDoc {
  sourceAssetId: string;
  edit: PhotoEditState;
}

export function createPhotoDoc(sourceAssetId: string, edit?: PhotoEditState): PhotoDoc {
  return { sourceAssetId, edit: edit ? normalizePhotoState(edit) : { ...DEFAULT_PHOTO_EDIT } };
}

export function isSamePhotoDoc(a: PhotoDoc, b: PhotoDoc): boolean {
  return a.sourceAssetId === b.sourceAssetId && isSamePhotoEdit(a.edit, b.edit);
}

/**
 * Records a manual edit.
 *
 * A slider drag emits dozens of states per second; `coalesceMs` folds them into
 * a single undo step. Discrete actions (rotate, flip, preset, ratio) pass 0 and
 * are then *sealed* — the next edit always starts a new step — so pressing
 * rotate twice cannot be undone in one go.
 */
export function recordPhotoEdit(
  history: History<PhotoDoc>,
  present: PhotoDoc,
  next: PhotoDoc,
  at: number,
  coalesceMs?: number
): History<PhotoDoc> {
  const recorded = recordChange(history, present, next, at, coalesceMs);
  return coalesceMs === 0 ? { ...recorded, lastChangeAt: 0 } : recorded;
}

/** Short labels for the history list; only what actually changed is named. */
export function describePhotoEdit(state: PhotoEditState): string[] {
  const labels: string[] = [];
  if (state.rotate90 !== 0) labels.push(`Rotasi ${state.rotate90 * 90}°`);
  if (Math.abs(state.fineRotate) > 0.01) labels.push(`Putar ${state.fineRotate.toFixed(1)}°`);
  if (state.flipH) labels.push('Cermin horizontal');
  if (state.flipV) labels.push('Cermin vertikal');
  if (state.ratio !== 'asli') labels.push(`Crop ${state.ratio}`);
  if (state.crop.zoom > 1.001) labels.push(`Zoom ${state.crop.zoom.toFixed(2)}x`);

  const presetEntry = PHOTO_PRESETS.find((p) => p.id === state.adjust.preset);
  if (presetEntry && state.adjust.preset !== 'none') labels.push(`Preset ${presetEntry.label}`);

  const delta = (value: number, base: number, unit = ''): string | null =>
    Math.abs(value - base) > 0.01 ? `${value > base ? '+' : ''}${(value - base).toFixed(2)}${unit}` : null;
  const brightness = delta(state.adjust.brightness, 1);
  if (brightness) labels.push(`Kecerahan ${brightness}`);
  const contrast = delta(state.adjust.contrast, 1);
  if (contrast) labels.push(`Kontras ${contrast}`);
  const saturate = delta(state.adjust.saturate, 1);
  if (saturate) labels.push(`Saturasi ${saturate}`);
  if (Math.abs(state.adjust.warmth) > 0.01) labels.push(`Suhu ${state.adjust.warmth.toFixed(2)}`);
  if (state.adjust.blur > 0.05) labels.push(`Blur ${state.adjust.blur.toFixed(1)}px`);
  if (state.adjust.vignette > 0.01) labels.push(`Vignette ${state.adjust.vignette.toFixed(2)}`);
  if (state.adjust.grain > 0.01) labels.push(`Grain ${state.adjust.grain.toFixed(2)}`);
  if (state.adjust.sharpen > 0.01) labels.push(`Pertajam ${state.adjust.sharpen.toFixed(2)}`);
  if (state.text.value.trim()) labels.push('Teks overlay');

  return labels;
}

/**
 * The crop rectangle in *oriented source* pixels.
 *
 * This is the single representation the crop UI works in: the on-canvas handles
 * read it, dragging rewrites it, and only the conversion back to the stored
 * `CropTransform` (zoom + focus) happens elsewhere. It intentionally mirrors
 * `computeCropViewport` from the timeline — a test asserts the two agree, since
 * a drift between them would make the preview disagree with the export.
 */
export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/** Which part of the crop rectangle a pointer grabbed. */
export type CropHandle = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const CROP_HANDLES: readonly CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export interface CropRectBounds {
  rotW: number;
  rotH: number;
  aspect: number;
  /** Smallest allowed edge, in source pixels. */
  minSize: number;
}

const clampNum = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Where the crop sits in the oriented source, derived from zoom + focus. */
export function cropRectFromCrop(
  rotW: number,
  rotH: number,
  aspect: number,
  crop: CropTransform
): CropRect {
  const safeW = Math.max(2, rotW);
  const safeH = Math.max(2, rotH);
  const zoom = clampNum(Number(crop.zoom) || 1, 1, MAX_CROP_ZOOM);
  const fx = clampNum(Number(crop.fokus_x ?? 0.5), 0, 1);
  const fy = clampNum(Number(crop.fokus_y ?? 0.5), 0, 1);
  const box = fitBox(safeW, safeH, aspect);
  const sw = box.width / zoom;
  const sh = box.height / zoom;
  return { sx: (safeW - sw) * fx, sy: (safeH - sh) * fy, sw, sh };
}

/**
 * Converts an edited rectangle back into zoom + focus.
 *
 * The inverse of `cropRectFromCrop`, and the round trip is exact for any
 * rectangle the editor can produce — which is what lets the handles be the
 * source of truth and the stored crop stay a derived value.
 */
export function cropFromSourceRect(params: {
  rotW: number;
  rotH: number;
  aspect: number;
  rect: CropRect;
  aspectTransform: CropTransform['aspect'];
}): CropTransform {
  const safeW = Math.max(2, params.rotW);
  const safeH = Math.max(2, params.rotH);
  const sw = clampNum(params.rect.sw, 2, safeW);
  const sh = clampNum(params.rect.sh, 2, safeH);
  const sx = clampNum(params.rect.sx, 0, safeW - sw);
  const sy = clampNum(params.rect.sy, 0, safeH - sh);
  const box = fitBox(safeW, safeH, params.aspect);

  const spanX = safeW - sw;
  const spanY = safeH - sh;
  return {
    aspect: params.aspectTransform,
    mode: 'crop',
    zoom: Number(clampNum(box.width / sw, 1, MAX_CROP_ZOOM).toFixed(4)),
    fokus_x: Number((spanX > 0.5 ? sx / spanX : 0.5).toFixed(4)),
    fokus_y: Number((spanY > 0.5 ? sy / spanY : 0.5).toFixed(4)),
  };
}

/** Forces a rectangle to the frame ratio and inside the image. */
export function clampCropRect(rect: CropRect, bounds: CropRectBounds): CropRect {
  const W = Math.max(2, bounds.rotW);
  const H = Math.max(2, bounds.rotH);
  const aspect = Math.max(0.01, bounds.aspect);
  const minSize = Math.max(8, bounds.minSize);

  let width = clampNum(rect.sw, minSize, W);
  let height = width / aspect;
  if (height > H) {
    height = H;
    width = height * aspect;
  }
  if (width > W) {
    width = W;
    height = width / aspect;
  }
  if (height < minSize && minSize * aspect <= W) {
    height = minSize;
    width = height * aspect;
  }
  if (width < minSize && minSize / aspect <= H) {
    width = minSize;
    height = width / aspect;
  }

  const sx = clampNum(rect.sx, 0, Math.max(0, W - width));
  const sy = clampNum(rect.sy, 0, Math.max(0, H - height));
  return { sx, sy, sw: width, sh: height };
}

/**
 * Applies a handle drag.
 *
 * Corners resize from the opposite corner, so the anchored side does not creep
 * — the first thing anyone checks. Edges resize from the centre of the
 * perpendicular axis, so the frame grows evenly above and below, which is what
 * every mainstream editor does. `dx`/`dy` are in source pixels.
 */
export function resizeCropRect(
  rect: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  bounds: CropRectBounds
): CropRect {
  const W = Math.max(2, bounds.rotW);
  const H = Math.max(2, bounds.rotH);
  const aspect = Math.max(0.01, bounds.aspect);
  const minSize = Math.max(8, bounds.minSize);

  if (handle === 'move') {
    return {
      sx: clampNum(rect.sx + dx, 0, Math.max(0, W - rect.sw)),
      sy: clampNum(rect.sy + dy, 0, Math.max(0, H - rect.sh)),
      sw: rect.sw,
      sh: rect.sh,
    };
  }

  const left = handle.includes('w');
  const right = handle.includes('e');
  const top = handle.includes('n');
  const bottom = handle.includes('s');

  let l = rect.sx;
  let t = rect.sy;
  let r = rect.sx + rect.sw;
  let b = rect.sy + rect.sh;
  const centreX = (l + r) / 2;
  const centreY = (t + b) / 2;

  if (left) l = Math.min(l + dx, r - minSize);
  if (right) r = Math.max(r + dx, l + minSize);
  if (top) t = Math.min(t + dy, b - minSize);
  if (bottom) b = Math.max(b + dy, t + minSize);

  let width = r - l;
  let height = b - t;

  if ((left || right) && (top || bottom)) {
    // Corner: prefer the axis the pointer moved further along, then re-anchor
    // the dragged corner so the opposite one stays exactly put.
    if (Math.abs(width / aspect - height) <= Math.abs(height * aspect - width)) {
      height = width / aspect;
    } else {
      width = height * aspect;
    }
    if (left) l = r - width;
    else r = l + width;
    if (top) t = b - height;
    else b = t + height;
  } else if (left || right) {
    height = width / aspect;
    t = centreY - height / 2;
    b = centreY + height / 2;
  } else {
    width = height * aspect;
    l = centreX - width / 2;
    r = centreX + width / 2;
  }

  return clampCropRect({ sx: l, sy: t, sw: width, sh: height }, bounds);
}

/** Wheel zoom around a point, which keeps whatever is under the cursor in place. */
export function scaleCropRect(
  rect: CropRect,
  factor: number,
  anchorX: number,
  anchorY: number,
  bounds: CropRectBounds
): CropRect {
  const W = Math.max(2, bounds.rotW);
  const H = Math.max(2, bounds.rotH);
  const aspect = Math.max(0.01, bounds.aspect);
  const relX = rect.sw > 0 ? (anchorX - rect.sx) / rect.sw : 0.5;
  const relY = rect.sh > 0 ? (anchorY - rect.sy) / rect.sh : 0.5;

  let width = clampNum(rect.sw * factor, Math.max(8, bounds.minSize), W);
  let height = width / aspect;
  if (height > H) {
    height = H;
    width = height * aspect;
  }

  return clampCropRect(
    { sx: anchorX - relX * width, sy: anchorY - relY * height, sw: width, sh: height },
    bounds
  );
}

/** Which handle (or the body) is under a point, in source pixels. */
export function hitTestCropRect(
  rect: CropRect,
  px: number,
  py: number,
  tolerance: number
): CropHandle | null {
  const near = (value: number, target: number) => Math.abs(value - target) <= tolerance;
  const l = rect.sx;
  const t = rect.sy;
  const r = rect.sx + rect.sw;
  const b = rect.sy + rect.sh;
  const insideX = px >= l - tolerance && px <= r + tolerance;
  const insideY = py >= t - tolerance && py <= b + tolerance;
  if (!insideX || !insideY) return null;

  const onLeft = near(px, l);
  const onRight = near(px, r);
  const onTop = near(py, t);
  const onBottom = near(py, b);

  if (onLeft && onTop) return 'nw';
  if (onRight && onTop) return 'ne';
  if (onLeft && onBottom) return 'sw';
  if (onRight && onBottom) return 'se';
  if (onTop) return 'n';
  if (onBottom) return 's';
  if (onLeft) return 'w';
  if (onRight) return 'e';
  return 'move';
}


export function photoExtensionFor(format: PhotoFormat): string {
  return format === 'png' ? '.png' : '.jpg';
}

export function photoMimeFor(format: PhotoFormat): string {
  return format === 'png' ? 'image/png' : 'image/jpeg';
}

export function buildPhotoSaveName(format: PhotoFormat, at: Date = new Date()): string {
  const stamp = [
    at.getFullYear(),
    String(at.getMonth() + 1).padStart(2, '0'),
    String(at.getDate()).padStart(2, '0'),
  ].join('');
  const time = [
    String(at.getHours()).padStart(2, '0'),
    String(at.getMinutes()).padStart(2, '0'),
    String(at.getSeconds()).padStart(2, '0'),
  ].join('');
  return `foto-edit-${stamp}-${time}${photoExtensionFor(format)}`;
}
