import type { MediaAsset, TranscriptSegment } from '../types/studio';
import type { TimeRange } from './timeline';

/**
 * Pure maths behind dragging things around the studio timeline.
 *
 * Two kinds of drag live here:
 *  - subtitle segments on the T1 track (move, trim an edge, drop to delete);
 *  - timeline clips on the V1 track, trimmed by their right edge to set the
 *    second an image or video stops showing.
 *
 * Everything is computed here so a drag's limits can be unit tested without a
 * browser.
 */

/** Shortest subtitle a drag may leave behind, so a segment never collapses to nothing. */
export const MIN_SUBTITLE_SECONDS = 0.3;

/** Shortest clip a drag may leave behind; matches what the trim commit enforces. */
export const MIN_CLIP_SECONDS = 1;

/** Drags land on this grid so the live readout stays readable (1/20 second). */
export const SUBTITLE_SNAP_SECONDS = 0.05;

export type SegmentEdge = 'start' | 'end';

export interface SegmentBounds {
  start: number;
  end: number;
}

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const round2 = (value: number): number => Number(value.toFixed(2));

const finite = (value: number, fallback = 0): number =>
  Number.isFinite(value) ? value : fallback;

/** Rounds a dragged second onto the snap grid. */
export function snapSeconds(value: number, step = SUBTITLE_SNAP_SECONDS): number {
  const safeStep = step > 0 ? step : SUBTITLE_SNAP_SECONDS;
  return round2(Math.round(finite(value) / safeStep) * safeStep);
}

// ---------------------------------------------------------------------------
// Subtitle segments (track T1)
// ---------------------------------------------------------------------------

/**
 * Drags a whole segment along the track: its length is preserved and it can
 * never be pulled before 0 (or past `maxSeconds` when the caller knows how long
 * the drawn timeline is).
 */
export function moveSegmentBounds(
  start: number,
  end: number,
  deltaSeconds: number,
  maxSeconds = Number.POSITIVE_INFINITY
): SegmentBounds {
  const safeStart = Math.max(0, finite(start));
  const safeEnd = Math.max(safeStart, finite(end, safeStart));
  const length = Math.max(MIN_SUBTITLE_SECONDS, safeEnd - safeStart);

  const moved = safeStart + finite(deltaSeconds);
  const upper = maxSeconds - length;

  // A segment that already reaches past the drawn timeline keeps its freedom —
  // clamping it would teleport it back, which is not what the drag asked for.
  const clamped =
    upper >= safeStart ? Math.min(Math.max(0, moved), Math.max(0, upper)) : Math.max(0, moved);

  const nextStart = snapSeconds(clamped);
  return { start: nextStart, end: snapSeconds(nextStart + length) };
}

/**
 * Drags one edge of a segment to the given second, keeping the other edge fixed
 * and the segment at least {@link MIN_SUBTITLE_SECONDS} long.
 */
export function resizeSegmentBounds(
  start: number,
  end: number,
  edge: SegmentEdge,
  time: number,
  maxSeconds = Number.POSITIVE_INFINITY
): SegmentBounds {
  const safeStart = Math.max(0, finite(start));
  const safeEnd = Math.max(safeStart, finite(end, safeStart));

  if (edge === 'start') {
    const limit = Math.max(0, safeEnd - MIN_SUBTITLE_SECONDS);
    return { start: snapSeconds(Math.min(Math.max(0, finite(time)), limit)), end: round2(safeEnd) };
  }

  const floor = safeStart + MIN_SUBTITLE_SECONDS;
  const ceiling = Math.max(floor, maxSeconds);
  return {
    start: round2(safeStart),
    end: snapSeconds(Math.min(Math.max(finite(time), floor), ceiling)),
  };
}

/** Applies dragged bounds to one segment, returning the same array when nothing changed. */
export function applySegmentBounds(
  segments: TranscriptSegment[],
  id: string,
  bounds: SegmentBounds
): TranscriptSegment[] {
  const index = segments.findIndex((seg) => seg.id === id);
  if (index === -1) return segments;

  const current = segments[index];
  const next = {
    start: round2(Math.max(0, finite(bounds.start))),
    end: round2(Math.max(0, finite(bounds.end))),
  };
  if (current.start === next.start && current.end === next.end) return segments;

  return segments.map((seg, i) => (i === index ? { ...seg, ...next } : seg));
}

/** Removes one segment, returning the same array when the id is not there. */
export function removeSegmentById(
  segments: TranscriptSegment[],
  id: string
): TranscriptSegment[] {
  const next = segments.filter((seg) => seg.id !== id);
  return next.length === segments.length ? segments : next;
}

/**
 * Drops the marked range out of the subtitles (ripple delete).
 *
 * Segments inside the range go away, one that only overlaps an edge is trimmed
 * to it, and everything after the range slides left by its length — the same
 * move the clips make, so text stays on the words it was transcribed from.
 */
export function removeRangeFromSegments(
  segments: TranscriptSegment[],
  range: TimeRange
): TranscriptSegment[] {
  return mapSegmentsAcrossRange(segments, range, 'remove');
}

/**
 * Keeps only the subtitles inside the marked range, slid back to 0 so they stay
 * on the clips they now sit under.
 */
export function keepOnlyRangeFromSegments(
  segments: TranscriptSegment[],
  range: TimeRange
): TranscriptSegment[] {
  return mapSegmentsAcrossRange(segments, range, 'keep');
}

function mapSegmentsAcrossRange(
  segments: TranscriptSegment[],
  range: TimeRange,
  mode: 'remove' | 'keep'
): TranscriptSegment[] {
  const start = Math.max(0, finite(range?.start));
  const end = Math.max(start, finite(range?.end, start));
  const span = end - start;
  if (span <= 0 || segments.length === 0) return segments;

  const next: TranscriptSegment[] = [];
  for (const seg of segments) {
    const segStart = Math.max(0, finite(seg.start));
    const segEnd = Math.max(segStart, finite(seg.end, segStart));

    if (mode === 'keep') {
      const from = Math.max(segStart, start);
      const to = Math.min(segEnd, end);
      if (to - from < MIN_SUBTITLE_SECONDS) continue;
      next.push({ ...seg, start: round2(from - start), end: round2(to - start) });
      continue;
    }

    if (segEnd <= start) {
      next.push(seg);
      continue;
    }
    if (segStart >= end) {
      next.push({ ...seg, start: round2(segStart - span), end: round2(segEnd - span) });
      continue;
    }
    // Overlaps the range: keep the head before it and/or the tail after it.
    if (start - segStart >= MIN_SUBTITLE_SECONDS) {
      next.push({ ...seg, start: round2(segStart), end: round2(start) });
    }
    if (segEnd - end >= MIN_SUBTITLE_SECONDS) {
      next.push({
        ...seg,
        // A caption spanning the whole cut becomes two segments after it.
        id: `${seg.id}__cut_${Math.random().toString(36).slice(2, 6)}`,
        start: round2(start),
        end: round2(segEnd - span),
      });
    }
  }

  return next;
}

/**
 * Where a hand-typed line should start.
 *
 * Normally exactly where it was asked for, but the T1 track shows one line at a
 * time, so text dropped on top of an existing line would never be seen. The new
 * line therefore steps past whatever already covers its window, and lands after
 * it instead.
 */
export function freeTextSlot(
  segments: TranscriptSegment[],
  wantedStart: number,
  durationSeconds: number
): SegmentBounds {
  const length = Math.max(MIN_SUBTITLE_SECONDS, finite(durationSeconds, MIN_SUBTITLE_SECONDS));
  let cursor = Math.max(0, finite(wantedStart));

  // Each pass can only push the cursor to a segment's end, so this settles.
  let moved = true;
  while (moved) {
    moved = false;
    for (const seg of segments) {
      const segStart = Math.max(0, finite(seg.start));
      const segEnd = Math.max(segStart, finite(seg.end, segStart));
      if (segStart < cursor + length && segEnd > cursor) {
        cursor = segEnd;
        moved = true;
      }
    }
  }

  return { start: round2(cursor), end: round2(cursor + length) };
}

/**
 * Merges lines from a brand-new transcript with the text already typed by hand.
 *
 * Used only where the whole track is replaced by a transcription result — a
 * re-transcribe, or a transcript restored from storage. Hand-typed lines belong
 * to no video and belong to no transcript, so they survive it.
 *
 * Edits of the array already on screen (retime, delete, retype) need no merging:
 * they are handed the array that holds those lines and give it back.
 */
export function keepManualLines(
  fresh: TranscriptSegment[],
  previous: TranscriptSegment[]
): TranscriptSegment[] {
  const manual = previous.filter((seg) => seg.source === 'manual');
  return manual.length > 0 ? [...fresh, ...manual] : fresh;
}

/** Hit test for the "drop here to delete" target while a segment is being dragged. */
export function isPointInsideRect(
  x: number,
  y: number,
  rect: RectLike | null | undefined
): boolean {
  if (!rect) return false;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/** Reads a segment's drag origin as safe bounds (missing seconds default to 0). */
export function segmentBoundsOf(segment: Pick<TranscriptSegment, 'start' | 'end'>): SegmentBounds {
  const start = Math.max(0, finite(segment?.start));
  return { start, end: Math.max(start, finite(segment?.end, start)) };
}

// ---------------------------------------------------------------------------
// Timeline clips (track V1)
// ---------------------------------------------------------------------------

/**
 * How long a clip may last. An image has no source footage to run out of, so it
 * can be stretched freely; a video is limited by what is left of its file after
 * the clip's in-point.
 */
export function maxClipDuration(
  clip: { sourceIn: number },
  asset: Pick<MediaAsset, 'kind' | 'duration'> | null | undefined
): number {
  if (!asset || asset.kind === 'image') return Number.POSITIVE_INFINITY;
  const assetDuration = Number.isFinite(asset.duration) ? asset.duration : 0;
  return Math.max(MIN_CLIP_SECONDS, assetDuration - Math.max(0, finite(clip?.sourceIn)));
}

/**
 * Duration produced by dragging a clip's right edge: the second it stops
 * showing, snapped to the grid and kept inside the source's remaining length.
 */
export function clipDurationFromDrag(
  originDuration: number,
  deltaSeconds: number,
  maxDuration = Number.POSITIVE_INFINITY,
  minSeconds = MIN_CLIP_SECONDS
): number {
  const floor = Math.max(0.5, minSeconds);
  const ceiling = Math.max(floor, maxDuration);
  const dragged = Math.max(0, finite(originDuration)) + finite(deltaSeconds);
  return snapSeconds(Math.min(Math.max(dragged, floor), ceiling));
}
