import type {
  AspectRatioMode,
  CropTransform,
  ExportResolution,
  FilterPreset,
  TimelineClip,
  VisualFilterSettings,
} from '../types/studio';

export const DEFAULT_FILTERS: VisualFilterSettings = {
  preset: 'none',
  brightness: 1,
  contrast: 1,
  saturate: 1,
  blur: 0,
  sepia: 0,
  vignette: 0,
};

export const FILTER_PRESETS: Record<FilterPreset, VisualFilterSettings> = {
  none: { ...DEFAULT_FILTERS },
  cinematic: {
    preset: 'cinematic',
    brightness: 0.96,
    contrast: 1.16,
    saturate: 0.88,
    blur: 0,
    sepia: 0.14,
    vignette: 0.45,
  },
  vivid: {
    preset: 'vivid',
    brightness: 1.05,
    contrast: 1.12,
    saturate: 1.38,
    blur: 0,
    sepia: 0,
    vignette: 0.1,
  },
  warm: {
    preset: 'warm',
    brightness: 1.03,
    contrast: 1.06,
    saturate: 1.12,
    blur: 0,
    sepia: 0.28,
    vignette: 0.2,
  },
  mono: {
    preset: 'mono',
    brightness: 1.0,
    contrast: 1.15,
    saturate: 0,
    blur: 0,
    sepia: 0,
    vignette: 0.3,
  },
  noir: {
    preset: 'noir',
    brightness: 0.9,
    contrast: 1.38,
    saturate: 0,
    blur: 0,
    sepia: 0,
    vignette: 0.65,
  },
  soft: {
    preset: 'soft',
    brightness: 1.08,
    contrast: 0.92,
    saturate: 0.95,
    blur: 0.6,
    sepia: 0.08,
    vignette: 0.15,
  },
};

export const DEFAULT_CROP: CropTransform = {
  aspect: 'landscape',
  mode: 'crop',
  fokus_x: 0.5,
  fokus_y: 0.5,
  zoom: 1.0,
};

export function getResolutionSize(
  aspect: AspectRatioMode,
  resolution: ExportResolution,
  origW = 1920,
  origH = 1080
): { width: number; height: number } {
  const shortSideMap: Record<ExportResolution, number> = {
    '720p': 720,
    '1080p': 1080,
    '1440p': 1440,
    '2160p': 2160,
  };
  const s = shortSideMap[resolution];

  if (aspect === 'portrait') {
    const h = Math.round((s * 16) / 9);
    return { width: s - (s % 2), height: h - (h % 2) };
  }
  if (aspect === 'square') {
    return { width: s - (s % 2), height: s - (s % 2) };
  }
  if (aspect === 'landscape') {
    const w = Math.round((s * 16) / 9);
    return { width: w - (w % 2), height: s - (s % 2) };
  }
  // original aspect ratio scaled to target short edge
  const safeW = Math.max(2, origW);
  const safeH = Math.max(2, origH);
  const scale = s / Math.min(safeW, safeH);
  const w = Math.max(2, Math.round(safeW * scale));
  const h = Math.max(2, Math.round(safeH * scale));
  return { width: w - (w % 2), height: h - (h % 2) };
}

export function getTimelineDuration(clips: TimelineClip[]): number {
  if (!clips.length) return 0;
  return Number(
    Math.max(...clips.map((c) => c.timelineStart + c.duration), 0).toFixed(2)
  );
}

export function packTrackSequential(
  clips: TimelineClip[],
  track: 'video' | 'audio'
): TimelineClip[] {
  const others = clips.filter((c) => c.track !== track);
  const trackClips = clips
    .filter((c) => c.track === track)
    .sort((a, b) => a.timelineStart - b.timelineStart);

  let cursor = 0;
  const packed = trackClips.map((c, idx) => {
    const overlap =
      idx > 0 && c.transitionIn !== 'none'
        ? Math.min(c.transitionDuration * 0.5, c.duration * 0.25, trackClips[idx - 1].duration * 0.25)
        : 0;
    const start = Math.max(0, Number((cursor - overlap).toFixed(2)));
    cursor = Number((start + c.duration).toFixed(2));
    return { ...c, timelineStart: start };
  });

  return [...others, ...packed];
}

export function splitClipAtTime(
  clips: TimelineClip[],
  clipId: string,
  splitTime: number
): TimelineClip[] {
  const target = clips.find((c) => c.id === clipId);
  if (!target) return clips;

  const minSlice = 0.5;
  const localOffset = splitTime - target.timelineStart;
  if (localOffset <= minSlice || target.duration - localOffset <= minSlice) {
    return clips;
  }

  const leftDur = Number(localOffset.toFixed(2));
  const rightDur = Number((target.duration - leftDur).toFixed(2));
  const splitSource = Number((target.sourceIn + leftDur).toFixed(2));

  const leftClip: TimelineClip = {
    ...target,
    duration: leftDur,
    sourceOut: splitSource,
  };

  const rightClip: TimelineClip = {
    ...target,
    id: `${target.id}_part_${Math.random().toString(36).slice(2, 6)}`,
    name: `${target.name} (2)`,
    timelineStart: Number((target.timelineStart + leftDur).toFixed(2)),
    duration: rightDur,
    sourceIn: splitSource,
    transitionIn: 'none',
  };

  const idx = clips.findIndex((c) => c.id === clipId);
  const next = [...clips];
  next.splice(idx, 1, leftClip, rightClip);
  return next;
}

export function trimClipBounds(
  clips: TimelineClip[],
  clipId: string,
  newSourceIn: number,
  newSourceOut: number,
  maxAssetDuration: number
): TimelineClip[] {
  return clips.map((c) => {
    if (c.id !== clipId) return c;
    const clampedIn = Math.max(0, Math.min(newSourceIn, maxAssetDuration - 0.5));
    const clampedOut = Math.max(clampedIn + 0.5, Math.min(newSourceOut, maxAssetDuration));
    const duration = Number((clampedOut - clampedIn).toFixed(2));
    return {
      ...c,
      sourceIn: Number(clampedIn.toFixed(2)),
      sourceOut: Number(clampedOut.toFixed(2)),
      duration,
    };
  });
}

/** A marked section of the timeline, in timeline seconds. */
export interface TimeRange {
  start: number;
  end: number;
}

/**
 * Shortest span a range edit acts on. Anything below this is treated as a stray
 * click rather than a marked section, so the range buttons stay disabled.
 */
export const MIN_RANGE_SECONDS = 0.2;

/**
 * Two seconds the user marked in either order, turned into a range that starts
 * before it ends and never runs past the end of the timeline. So marking "out"
 * before "in" (or dragging the band right-to-left) still yields a usable range.
 */
export function normalizeTimeRange(
  a: number,
  b: number,
  maxSeconds = Number.POSITIVE_INFINITY
): TimeRange {
  const safeA = Number.isFinite(a) ? Math.max(0, a) : 0;
  const safeB = Number.isFinite(b) ? Math.max(0, b) : 0;
  const start = Math.min(safeA, safeB);
  let end = Math.max(safeA, safeB);
  if (Number.isFinite(maxSeconds)) end = Math.min(end, Math.max(start, maxSeconds));
  return { start: Number(start.toFixed(2)), end: Number(end.toFixed(2)) };
}

/** Whether a marked range is long enough to cut on. */
export function isUsableRange(range: TimeRange | null | undefined): range is TimeRange {
  return !!range && range.end - range.start >= MIN_RANGE_SECONDS;
}

/**
 * Splits every clip whose body contains `time`, on both tracks, so a clip edge
 * sits exactly on that second afterwards.
 *
 * Unlike {@link splitClipAtTime}, which the "Potong" button points at one clip,
 * this is what makes a marked range land on clip boundaries: the range edges are
 * drawn on the ruler, not on a clip, so the clip underneath has to be cut first.
 */
export function splitAllClipsAtTime(clips: TimelineClip[], time: number): TimelineClip[] {
  const minSlice = 0.5;
  const straddling = clips.filter(
    (c) => time > c.timelineStart + minSlice && time < c.timelineStart + c.duration - minSlice
  );
  return straddling.reduce((acc, c) => splitClipAtTime(acc, c.id, time), clips);
}

/**
 * Cuts both edges of a range into the clips, but keeps every piece. The result
 * plays exactly like the original — it is the "bagi di rentang" action, useful
 * when the marked piece is what you want to move or restyle.
 */
export function splitClipsAtRange(clips: TimelineClip[], range: TimeRange): TimelineClip[] {
  if (!isUsableRange(range)) return clips;
  const { start, end } = normalizeTimeRange(range.start, range.end);
  return splitAllClipsAtTime(splitAllClipsAtTime(clips, start), end);
}

/**
 * Cuts the range out of the timeline (ripple delete).
 *
 * Both edges are cut into the clips, the pieces between them are dropped, and
 * everything after the range slides left by the range's length, so the video
 * closes up instead of leaving a hole. A clip the range only partly covers keeps
 * the part outside it, with `sourceIn`/`sourceOut` moved by the same amount so
 * the frames that survive still line up with the audio.
 */
export function removeTimeRange(clips: TimelineClip[], range: TimeRange): TimelineClip[] {
  if (!isUsableRange(range)) return clips;
  const { start, end } = normalizeTimeRange(range.start, range.end);
  const span = Number((end - start).toFixed(2));
  const epsilon = 0.001;
  const kept: TimelineClip[] = [];

  for (const clip of splitClipsAtRange(clips, { start, end })) {
    const clipStart = Number(clip.timelineStart.toFixed(2));
    const clipEnd = Number((clip.timelineStart + clip.duration).toFixed(2));

    if (clipEnd <= start + epsilon) {
      kept.push(clip);
      continue;
    }
    if (clipStart >= end - epsilon) {
      kept.push({ ...clip, timelineStart: Number((clipStart - span).toFixed(2)) });
      continue;
    }
    // Inside the range: only the head that plays before `start` survives.
    const head = Number((start - clipStart).toFixed(2));
    if (head >= MIN_RANGE_SECONDS) {
      kept.push({
        ...clip,
        duration: head,
        sourceOut: Number((clip.sourceIn + head).toFixed(2)),
      });
    }
  }

  return kept;
}

/**
 * Keeps only what plays inside the range and drops the rest, sliding the kept
 * piece back to 0 — "sisakan rentang". The first clip keeps no transition,
 * since nothing plays before it any more.
 */
export function keepOnlyTimeRange(clips: TimelineClip[], range: TimeRange): TimelineClip[] {
  if (!isUsableRange(range)) return clips;
  const { start, end } = normalizeTimeRange(range.start, range.end);
  const epsilon = 0.001;
  const kept: TimelineClip[] = [];

  for (const clip of splitClipsAtRange(clips, { start, end })) {
    const clipStart = Number(clip.timelineStart.toFixed(2));
    const clipEnd = Number((clip.timelineStart + clip.duration).toFixed(2));
    if (clipEnd <= start + epsilon || clipStart >= end - epsilon) continue;

    const from = Math.max(clipStart, start);
    const to = Math.min(clipEnd, end);
    const duration = Number((to - from).toFixed(2));
    const sourceIn = Number((clip.sourceIn + (from - clipStart)).toFixed(2));
    const timelineStart = Number((from - start).toFixed(2));

    kept.push({
      ...clip,
      timelineStart,
      duration,
      sourceIn,
      sourceOut: Number((sourceIn + duration).toFixed(2)),
      transitionIn: timelineStart <= epsilon ? 'none' : clip.transitionIn,
    });
  }

  return kept;
}

export function reorderTrackClips(
  clips: TimelineClip[],
  track: 'video' | 'audio',
  draggedId: string,
  targetIndex: number
): TimelineClip[] {
  const others = clips.filter((c) => c.track !== track);
  const trackClips = clips
    .filter((c) => c.track === track)
    .sort((a, b) => a.timelineStart - b.timelineStart);

  const fromIndex = trackClips.findIndex((c) => c.id === draggedId);
  if (fromIndex === -1) return clips;

  const clampedTarget = Math.max(0, Math.min(targetIndex, trackClips.length - 1));
  const [moved] = trackClips.splice(fromIndex, 1);
  trackClips.splice(clampedTarget, 0, moved);

  let cursor = 0;
  const repacked = trackClips.map((c) => {
    const updated = { ...c, timelineStart: Number(cursor.toFixed(2)) };
    cursor += c.duration;
    return updated;
  });

  return [...others, ...repacked];
}

export function mergeAdjacentClips(
  clips: TimelineClip[],
  selectedIds: string[]
): TimelineClip[] {
  if (selectedIds.length < 2) return clips;
  const idSet = new Set(selectedIds);
  const videoTracks = clips
    .filter((c) => c.track === 'video' && idSet.has(c.id))
    .sort((a, b) => a.timelineStart - b.timelineStart);
  if (videoTracks.length < 2) return clips;

  const others = clips.filter((c) => !(c.track === 'video' && idSet.has(c.id)));
  // Pack selected clips cleanly back-to-back with crossfade transition where none existed
  let cursor = videoTracks[0].timelineStart;
  const chained = videoTracks.map((clip, i) => {
    const nextTransition = i > 0 && clip.transitionIn === 'none' ? 'crossfade' : clip.transitionIn;
    const transitionDuration = i > 0 ? Math.max(0.4, clip.transitionDuration || 0.5) : clip.transitionDuration;
    const overlap = i > 0 ? Math.min(transitionDuration * 0.5, clip.duration * 0.2) : 0;
    const start = Math.max(0, Number((cursor - overlap).toFixed(2)));
    cursor = start + clip.duration;
    return {
      ...clip,
      timelineStart: start,
      transitionIn: nextTransition,
      transitionDuration,
    };
  });

  return [...others, ...chained];
}

export interface ActiveTimelineFrame {
  videoClip: TimelineClip | null;
  outgoingClip: TimelineClip | null;
  transitionProgress: number; // 0..1 (1 = fully transitioned in)
  audioClips: TimelineClip[];
}

export function findActiveClipsAtTime(
  clips: TimelineClip[],
  time: number
): ActiveTimelineFrame {
  const videoClips = clips
    .filter((c) => c.track === 'video')
    .sort((a, b) => a.timelineStart - b.timelineStart);

  const audioClips = clips.filter(
    (c) => c.track === 'audio' && !c.muted && time >= c.timelineStart && time <= c.timelineStart + c.duration
  );

  // If two clips overlap (crossfade/slide/etc.), the later clip is incoming
  const matching = videoClips.filter(
    (c) => time >= c.timelineStart && time <= c.timelineStart + c.duration
  );

  if (matching.length === 0) {
    return { videoClip: null, outgoingClip: null, transitionProgress: 1, audioClips };
  }

  if (matching.length >= 2) {
    const outgoing = matching[matching.length - 2];
    const incoming = matching[matching.length - 1];
    const tDur = Math.max(0.2, incoming.transitionDuration || 0.5);
    const elapsed = time - incoming.timelineStart;
    const progress = Math.max(0, Math.min(1, elapsed / tDur));
    return {
      videoClip: incoming,
      outgoingClip: outgoing,
      transitionProgress: progress,
      audioClips,
    };
  }

  const active = matching[0];
  let progress = 1;
  if (active.transitionIn !== 'none') {
    const tDur = Math.max(0.2, active.transitionDuration || 0.5);
    const elapsed = time - active.timelineStart;
    if (elapsed < tDur) {
      progress = Math.max(0, Math.min(1, elapsed / tDur));
    }
  }

  return {
    videoClip: active,
    outgoingClip: null,
    transitionProgress: progress,
    audioClips,
  };
}

export function buildCssFilterString(f: VisualFilterSettings): string {
  const parts: string[] = [];
  if (Math.abs(f.brightness - 1) > 0.01) parts.push(`brightness(${f.brightness.toFixed(2)})`);
  if (Math.abs(f.contrast - 1) > 0.01) parts.push(`contrast(${f.contrast.toFixed(2)})`);
  if (Math.abs(f.saturate - 1) > 0.01) parts.push(`saturate(${f.saturate.toFixed(2)})`);
  if (f.blur > 0.05) parts.push(`blur(${f.blur.toFixed(1)}px)`);
  if (f.sepia > 0.01) parts.push(`sepia(${f.sepia.toFixed(2)})`);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export interface CropViewportRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export const MAX_CROP_ZOOM = 4;

export function computeCropViewport(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  crop: CropTransform
): CropViewportRect {
  const safeSrcW = Math.max(2, srcW);
  const safeSrcH = Math.max(2, srcH);
  const zoom = Math.max(1, Math.min(MAX_CROP_ZOOM, crop.zoom || 1));
  const fx = Math.max(0, Math.min(1, crop.fokus_x ?? 0.5));
  const fy = Math.max(0, Math.min(1, crop.fokus_y ?? 0.5));

  const targetAspect = dstW / Math.max(1, dstH);
  const srcAspect = safeSrcW / safeSrcH;

  let baseW = safeSrcW;
  let baseH = safeSrcH;
  if (srcAspect > targetAspect) {
    baseH = safeSrcH;
    baseW = safeSrcH * targetAspect;
  } else {
    baseW = safeSrcW;
    baseH = safeSrcW / targetAspect;
  }

  const sw = baseW / zoom;
  const sh = baseH / zoom;
  const sx = (safeSrcW - sw) * fx;
  const sy = (safeSrcH - sh) * fy;

  return {
    sx: Number(sx.toFixed(2)),
    sy: Number(sy.toFixed(2)),
    sw: Number(sw.toFixed(2)),
    sh: Number(sh.toFixed(2)),
  };
}

export interface CanvasDragCropParams {
  srcW: number;
  srcH: number;
  canvasW: number;
  canvasH: number;
  currentCrop: CropTransform;
  x1Norm: number;
  y1Norm: number;
  x2Norm: number;
  y2Norm: number;
}

/**
 * Converts a user pointer drag (or click) on the preview canvas into exact
 * CropTransform values (mode, zoom, fokus_x, fokus_y).
 * - Dragging a box (>= 4% of canvas width or height) crops & zooms into that region.
 * - A single click (< 4%) shifts the focal point (fokus_x, fokus_y) to that location.
 */
export function computeCropFromCanvasDrag(params: CanvasDragCropParams): CropTransform {
  const { srcW, srcH, canvasW, canvasH, currentCrop } = params;
  const safeSrcW = Math.max(2, srcW);
  const safeSrcH = Math.max(2, srcH);
  const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

  const nx1 = clamp01(Math.min(params.x1Norm, params.x2Norm));
  const nx2 = clamp01(Math.max(params.x1Norm, params.x2Norm));
  const ny1 = clamp01(Math.min(params.y1Norm, params.y2Norm));
  const ny2 = clamp01(Math.max(params.y1Norm, params.y2Norm));

  const selW = nx2 - nx1;
  const selH = ny2 - ny1;
  const cx = (nx1 + nx2) / 2;
  const cy = (ny1 + ny2) / 2;

  const isBoxDrag = selW >= 0.04 || selH >= 0.04;
  if (!isBoxDrag) {
    return {
      ...currentCrop,
      fokus_x: Number(cx.toFixed(2)),
      fokus_y: Number(cy.toFixed(2)),
    };
  }

  // Determine the currently displayed source rect on the canvas
  let curVp: CropViewportRect;
  if (currentCrop.mode === 'fit') {
    curVp = { sx: 0, sy: 0, sw: safeSrcW, sh: safeSrcH };
  } else {
    curVp = computeCropViewport(safeSrcW, safeSrcH, canvasW, canvasH, currentCrop);
  }

  // Map normalized canvas drag center onto source coordinates
  let mappedCx = cx;
  let mappedCy = cy;
  let boxFrac = Math.max(selW, selH);

  if (currentCrop.mode === 'fit') {
    const scale = Math.min(canvasW / safeSrcW, canvasH / safeSrcH);
    const dw = (safeSrcW * scale) / canvasW;
    const dh = (safeSrcH * scale) / canvasH;
    const ox = (1 - dw) / 2;
    const oy = (1 - dh) / 2;
    mappedCx = clamp01((cx - ox) / Math.max(0.05, dw));
    mappedCy = clamp01((cy - oy) / Math.max(0.05, dh));
    boxFrac = Math.max(selW / Math.max(0.05, dw), selH / Math.max(0.05, dh));
  }

  const targetSrcX = curVp.sx + mappedCx * curVp.sw;
  const targetSrcY = curVp.sy + mappedCy * curVp.sh;

  const curZoom = currentCrop.mode === 'fit' ? 1 : Math.max(1, currentCrop.zoom || 1);
  const nextZoom = Number(
    Math.max(1, Math.min(MAX_CROP_ZOOM, curZoom / Math.max(0.18, boxFrac))).toFixed(2)
  );

  // Base unzoomed viewport for target aspect
  const targetAspect = canvasW / Math.max(1, canvasH);
  const srcAspect = safeSrcW / safeSrcH;
  const baseW = srcAspect > targetAspect ? safeSrcH * targetAspect : safeSrcW;
  const baseH = srcAspect > targetAspect ? safeSrcH : safeSrcW / targetAspect;

  const nextSw = baseW / nextZoom;
  const nextSh = baseH / nextZoom;

  const slackX = safeSrcW - nextSw;
  const slackY = safeSrcH - nextSh;

  const nextFx = slackX > 1 ? clamp01((targetSrcX - nextSw / 2) / slackX) : 0.5;
  const nextFy = slackY > 1 ? clamp01((targetSrcY - nextSh / 2) / slackY) : 0.5;

  return {
    ...currentCrop,
    mode: 'crop',
    zoom: nextZoom,
    fokus_x: Number(nextFx.toFixed(2)),
    fokus_y: Number(nextFy.toFixed(2)),
  };
}

export function buildFfmpegVideoFilters(
  filters: VisualFilterSettings,
  crop: CropTransform,
  tw: number,
  th: number
): string {
  const chains: string[] = [];

  if (crop.aspect === 'original' && (crop.zoom || 1) <= 1.001) {
    chains.push(`scale=${tw}:${th}:force_original_aspect_ratio=decrease,pad=${tw}:${th}:(ow-iw)/2:(oh-ih)/2:black`);
  } else if (crop.mode === 'fit') {
    chains.push(
      `split[a][b];` +
      `[a]scale=${tw}:${th}:force_original_aspect_ratio=increase,crop=${tw}:${th}:(iw-${tw})/2:(ih-${th})/2,boxblur=28:6,eq=brightness=-0.12[bg];` +
      `[b]scale=${tw}:${th}:force_original_aspect_ratio=decrease[fg];` +
      `[bg][fg]overlay=(W-w)/2:(H-h)/2`
    );
  } else {
    const k = Math.max(1, Math.min(MAX_CROP_ZOOM, crop.zoom || 1));
    const fx = Math.max(0, Math.min(1, crop.fokus_x ?? 0.5));
    const fy = Math.max(0, Math.min(1, crop.fokus_y ?? 0.5));
    if (k > 1.001) {
      const cw = Math.max(2, Math.floor(tw / k / 2) * 2);
      const ch = Math.max(2, Math.floor(Math.round((cw * th) / tw) / 2) * 2);
      chains.push(
        `scale=${tw}:${th}:force_original_aspect_ratio=increase,` +
        `crop=${cw}:${ch}:(iw-${cw})*${fx.toFixed(4)}:(ih-${ch})*${fy.toFixed(4)},` +
        `scale=${tw}:${th}`
      );
    } else {
      chains.push(
        `scale=${tw}:${th}:force_original_aspect_ratio=increase,` +
        `crop=${tw}:${th}:(iw-${tw})*${fx.toFixed(4)}:(ih-${th})*${fy.toFixed(4)}`
      );
    }
  }

  // Real-time visual filter parity in FFmpeg
  const eqParts: string[] = [];
  if (Math.abs(filters.brightness - 1) > 0.01) {
    eqParts.push(`brightness=${(filters.brightness - 1).toFixed(2)}`);
  }
  if (Math.abs(filters.contrast - 1) > 0.01) {
    eqParts.push(`contrast=${filters.contrast.toFixed(2)}`);
  }
  if (Math.abs(filters.saturate - 1) > 0.01) {
    eqParts.push(`saturation=${filters.saturate.toFixed(2)}`);
  }
  if (eqParts.length > 0) chains.push(`eq=${eqParts.join(':')}`);
  if (filters.blur > 0.1) chains.push(`gblur=sigma=${(filters.blur * 1.2).toFixed(2)}`);
  if (filters.sepia > 0.02) {
    const s = Math.min(1, filters.sepia);
    chains.push(
      `colorchannelmixer=${(1 - 0.607 * s).toFixed(3)}:${(0.769 * s).toFixed(3)}:${(0.189 * s).toFixed(3)}:0:` +
      `${(0.349 * s).toFixed(3)}:${(1 - 0.314 * s).toFixed(3)}:${(0.168 * s).toFixed(3)}:0:` +
      `${(0.272 * s).toFixed(3)}:${(0.534 * s).toFixed(3)}:${(1 - 0.869 * s).toFixed(3)}`
    );
  }
  if (filters.vignette > 0.02) {
    const angle = (Math.PI / 5) * (0.5 + filters.vignette);
    chains.push(`vignette=angle=${angle.toFixed(3)}`);
  }

  return chains.join(',');
}
