import type { CropTransform, ViralMoment } from '../types/studio';
import { computeCropViewport, DEFAULT_CROP } from './timeline.ts';

/**
 * Helps `Momen AI` show each found moment straight away, without forcing the
 * user to load it into the timeline first. All maths here is pure so the frame
 * that the preview player draws can be unit tested without a browser.
 */

export type MomentPreviewPreset = 'portrait' | 'original';

export interface MomentPreviewRange {
  start: number;
  end: number;
}

/** CSS lengths (in percent of the preview frame) for the <video> element. */
export interface MomentPreviewFrameStyle {
  widthPercent: number;
  heightPercent: number;
  leftPercent: number;
  topPercent: number;
}

/** A moment shorter than this is unplayable as a clip, so ranges are padded to it. */
export const MIN_MOMENT_PREVIEW_SECONDS = 0.4;

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

const round2 = (value: number): number => Number(value.toFixed(2));

/** Fallback horizontal focus when the model returned a directional crop label only. */
function focusFromLabel(label: ViralMoment['crop']): number {
  if (label === 'kiri') return 0.2;
  if (label === 'kanan') return 0.8;
  return 0.5;
}

/**
 * The crop the moment implies: the same vertical 9:16 framing that
 * "Muat ke Timeline Studio" applies, so the preview matches the exported clip.
 */
export function buildMomentPreviewCrop(
  moment: Pick<ViralMoment, 'fokus_x' | 'crop'> | null | undefined
): CropTransform {
  const rawFocus = moment?.fokus_x;
  const focus =
    typeof rawFocus === 'number' && Number.isFinite(rawFocus)
      ? clamp01(rawFocus)
      : focusFromLabel(moment?.crop ?? 'tengah');

  return {
    ...DEFAULT_CROP,
    aspect: 'portrait',
    mode: 'crop',
    zoom: 1,
    fokus_x: focus,
    fokus_y: 0.5,
  };
}

/**
 * Keeps a moment's `start`/`end` inside the source video. The server already
 * snaps moments to the media duration, but a stale moment or an unknown
 * duration must never make the preview seek past the end of the file.
 */
export function clampMomentPreviewRange(
  start: number,
  end: number,
  mediaDuration: number
): MomentPreviewRange {
  const hasDuration = Number.isFinite(mediaDuration) && mediaDuration > 0;
  const limit = hasDuration ? mediaDuration : Number.POSITIVE_INFINITY;

  const rawStart = Number.isFinite(start) ? Math.max(0, start) : 0;
  const rawEnd = Number.isFinite(end) ? end : rawStart + MIN_MOMENT_PREVIEW_SECONDS;

  const safeStart = hasDuration
    ? Math.min(rawStart, Math.max(0, limit - MIN_MOMENT_PREVIEW_SECONDS))
    : rawStart;

  const safeEnd = Math.min(Math.max(rawEnd, safeStart + MIN_MOMENT_PREVIEW_SECONDS), limit);

  return { start: round2(safeStart), end: round2(safeEnd) };
}

/** Frame aspect: 9:16 like the exported short, or the source's own shape. */
export function resolveMomentPreviewAspect(
  preset: MomentPreviewPreset,
  srcW: number,
  srcH: number
): { w: number; h: number } {
  if (preset === 'portrait') return { w: 9, h: 16 };
  const w = Number.isFinite(srcW) && srcW > 0 ? srcW : 16;
  const h = Number.isFinite(srcH) && srcH > 0 ? srcH : 9;
  return { w, h };
}

/**
 * Positions the full-size <video> inside the preview frame so that only the
 * cropped region is visible — the DOM equivalent of the canvas crop used by the
 * studio preview and the FFmpeg crop used on export.
 */
export function computeMomentPreviewFrame(
  srcW: number,
  srcH: number,
  preset: MomentPreviewPreset,
  crop: CropTransform
): MomentPreviewFrameStyle {
  if (!(srcW > 0) || !(srcH > 0)) {
    return { widthPercent: 100, heightPercent: 100, leftPercent: 0, topPercent: 0 };
  }

  const aspect = resolveMomentPreviewAspect(preset, srcW, srcH);
  const viewport = computeCropViewport(srcW, srcH, aspect.w, aspect.h, crop);
  const sw = Math.max(1, viewport.sw);
  const sh = Math.max(1, viewport.sh);

  return {
    widthPercent: round2((srcW / sw) * 100),
    heightPercent: round2((srcH / sh) * 100),
    leftPercent: round2(-(viewport.sx / sw) * 100),
    topPercent: round2(-(viewport.sy / sh) * 100),
  };
}

/** How far the playhead has travelled through the moment (0..1). */
export function momentPreviewProgress(
  currentTime: number,
  range: MomentPreviewRange
): number {
  const span = Math.max(0.001, range.end - range.start);
  return clamp01((currentTime - range.start) / span);
}

/** True once playback has reached the end of the moment. */
export function hasMomentPreviewReachedEnd(
  currentTime: number,
  range: MomentPreviewRange,
  tolerance = 0.06
): boolean {
  return currentTime >= range.end - tolerance;
}
