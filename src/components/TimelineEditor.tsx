import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  Captions,
  Copy,
  Crop,
  Eraser,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Layers,
  Music,
  Redo2,
  Scissors,
  Slice,
  Subtitles,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  ImageOverlay,
  MediaAsset,
  SubtitleConfig,
  TextFontFamily,
  TextStyleOverride,
  TimelineClip,
  TranscriptSegment,
} from '../types/studio';
import { formatClock, formatTimecode, parseTimeInput } from '../utils/timecode';
import { isUsableRange, normalizeTimeRange } from '../utils/timeline';
import type { TimeRange } from '../utils/timeline';
import {
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  TEXT_FONT_OPTIONS,
  resolveTextStyle,
} from '../utils/textStyle';
import {
  clipDurationFromDrag,
  isPointInsideRect,
  maxClipDuration,
  moveSegmentBounds,
  resizeSegmentBounds,
  segmentBoundsOf,
} from '../utils/timelineDrag';
import type { SegmentBounds } from '../utils/timelineDrag';

/** Which part of a subtitle segment the pointer grabbed. */
type SegmentDragMode = 'move' | 'trim-start' | 'trim-end';

/** How long a freshly added line of text is, until it is shortened or stretched. */
const DEFAULT_TEXT_SECONDS = 2;

interface SegmentDrag {
  id: string;
  mode: SegmentDragMode;
  pointerId: number;
  originX: number;
  originY: number;
  originStart: number;
  originEnd: number;
  start: number;
  end: number;
  moved: boolean;
  overTrash: boolean;
}

/** Dragging the right edge of a V1 clip to set the second it stops showing. */
interface ClipTrimDrag {
  clipId: string;
  name: string;
  pointerId: number;
  originX: number;
  timelineStart: number;
  originDuration: number;
  duration: number;
  maxDuration: number;
}

/**
 * Dragging the marked range: 'new' sweeps a fresh range out of a Shift+drag on
 * the ruler, while 'start'/'end' slide one of the two edges the band already has.
 */
interface RangeDrag {
  edge: 'start' | 'end' | 'new';
  pointerId: number;
  anchor: number;
  previous: TimeRange | null;
}

interface TimelineEditorProps {
  clips: TimelineClip[];
  assets: MediaAsset[];
  segments: TranscriptSegment[];
  /** Pictures on the G1 track, composited over the video. */
  overlays: ImageOverlay[];
  playhead: number;
  duration: number;
  selectedClipId: string | null;
  selectedForMergeIds: string[];
  selectedSegmentId: string | null;
  selectedOverlayId: string | null;
  /** The marked section the range actions act on, or null when nothing is marked. */
  cutRange: TimeRange | null;
  /** Undo/redo state for every timeline edit, shown as the toolbar's step buttons. */
  canUndoEdit: boolean;
  canRedoEdit: boolean;
  onSeek: (time: number) => void;
  onSelectClip: (clipId: string) => void;
  onToggleMergeSelect: (clipId: string) => void;
  onChangeCutRange: (range: TimeRange | null) => void;
  onUndoEdit: () => void;
  onRedoEdit: () => void;
  onSplitAtPlayhead: () => void;
  onSplitCutRange: () => void;
  onRemoveCutRange: () => void;
  onKeepCutRange: () => void;
  onMergeSelected: () => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onDropAssetToTrack: (assetId: string, track: 'video' | 'audio' | 'image') => void;
  onReorderTrackClip: (track: 'video' | 'audio', draggedId: string, targetIndex: number) => void;
  onTrimClipDuration: (clipId: string, newDuration: number) => void;
  /** Selects a picture on the G1 track (or clears it). */
  onSelectOverlay: (overlayId: string | null) => void;
  /** Moves/resizes/times one picture overlay. */
  onUpdateOverlay: (overlayId: string, patch: Partial<ImageOverlay>) => void;
  onDeleteOverlay: (overlayId: string) => void;
  /** Adds a hand-typed line at `start`; returns its id so it can be selected at once. */
  onAddTextSegment: (start: number, durationSeconds: number) => string;
  onUpdateSegmentText: (segmentId: string, text: string) => void;
  /** Selects a text line, so the same line is active here and on the preview. */
  onSelectSegment: (segmentId: string | null) => void;
  /** Per-line font, size, colour and position overrides. */
  onUpdateSegmentStyle: (segmentId: string, style: TextStyleOverride) => void;
  /** The project-wide vertical preset, used as the default text position. */
  subtitlePosition: SubtitleConfig['pos'];
  /** Whether the T1 track is shown on the canvas and burnt into the export. */
  subtitlesEnabled: boolean;
  onToggleSubtitles: () => void;
  onUpdateSegmentTime: (segmentId: string, bounds: SegmentBounds) => void;
  onDeleteSegment: (segmentId: string) => void;
}

export const TimelineEditor: React.FC<TimelineEditorProps> = ({
  clips,
  assets,
  segments,
  overlays,
  playhead,
  duration,
  selectedClipId,
  selectedForMergeIds,
  selectedSegmentId,
  selectedOverlayId,
  cutRange,
  canUndoEdit,
  canRedoEdit,
  onSeek,
  onSelectClip,
  onToggleMergeSelect,
  onChangeCutRange,
  onUndoEdit,
  onRedoEdit,
  onSplitAtPlayhead,
  onSplitCutRange,
  onRemoveCutRange,
  onKeepCutRange,
  onMergeSelected,
  onDuplicateSelected,
  onDeleteSelected,
  onDropAssetToTrack,
  onReorderTrackClip,
  onTrimClipDuration,
  onSelectOverlay,
  onUpdateOverlay,
  onDeleteOverlay,
  onAddTextSegment,
  onUpdateSegmentText,
  onSelectSegment,
  onUpdateSegmentStyle,
  subtitlePosition,
  subtitlesEnabled,
  onToggleSubtitles,
  onUpdateSegmentTime,
  onDeleteSegment,
}) => {
  const [pxPerSec, setPxPerSec] = useState(44);
  const [dragHoverTrack, setDragHoverTrack] = useState<'video' | 'audio' | 'image' | null>(null);
  const [segDrag, setSegDrag] = useState<SegmentDrag | null>(null);
  const [overlayDrag, setOverlayDrag] = useState<SegmentDrag | null>(null);
  const [clipDrag, setClipDrag] = useState<ClipTrimDrag | null>(null);
  const [rangeDrag, setRangeDrag] = useState<RangeDrag | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const trashRef = useRef<HTMLSpanElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  /** Set when a line was just created, so its text field takes the cursor. */
  const focusTextIdRef = useRef<string | null>(null);
  const segDragRef = useRef<SegmentDrag | null>(null);
  const overlayDragRef = useRef<SegmentDrag | null>(null);
  const clipDragRef = useRef<ClipTrimDrag | null>(null);
  const rangeDragRef = useRef<RangeDrag | null>(null);
  // Set while a trim handle owns the pointer, so the clip does not also start
  // an HTML5 reorder drag from the same gesture.
  const suppressClipDragRef = useRef(false);
  const isScrubbingRef = useRef(false);

  const videoClips = useMemo(
    () => clips.filter((c) => c.track === 'video').sort((a, b) => a.timelineStart - b.timelineStart),
    [clips]
  );
  const audioClips = useMemo(
    () => clips.filter((c) => c.track === 'audio').sort((a, b) => a.timelineStart - b.timelineStart),
    [clips]
  );

  const trackSpanSec = Math.max(duration + 6, 24);
  const timelineWidthPx = Math.max(760, Math.round(trackSpanSec * pxPerSec));

  const ticks = useMemo(() => {
    const step = pxPerSec >= 60 ? 1 : pxPerSec >= 35 ? 2 : 5;
    const arr: number[] = [];
    for (let t = 0; t <= trackSpanSec; t += step) arr.push(t);
    return arr;
  }, [trackSpanSec, pxPerSec]);

  /** The second a pointer sits at, read against the ruler so it matches the ticks. */
  const timeFromClientX = (clientX: number): number => {
    const el = rulerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left);
    return Number(Math.min(trackSpanSec, x / pxPerSec).toFixed(2));
  };

  const seekFromRulerEvent = (clientX: number) => {
    onSeek(timeFromClientX(clientX));
  };

  /**
   * Marking a range.
   *
   * "Tandai Masuk/keluar" pins one edge to the playhead; the range can also be
   * swept in one gesture by Shift+dragging across the ruler. The band drawn on
   * the ruler is then dragged by its edges to fine-tune the two seconds, and the
   * exact numbers can be typed in the range bar.
   */
  const markRangeEdge = useCallback(
    (edge: 'start' | 'end') => {
      const time = Number(playhead.toFixed(2));
      if (edge === 'start') {
        // Marking "in" past a previously marked "out" collapses the range, so
        // the stale out point cannot swallow the new selection.
        const end = cutRange && cutRange.end > time ? cutRange.end : time;
        onChangeCutRange(normalizeTimeRange(time, end, trackSpanSec));
        return;
      }
      const start = cutRange && cutRange.start < time ? cutRange.start : time;
      onChangeCutRange(normalizeTimeRange(start, time, trackSpanSec));
    },
    [playhead, cutRange, onChangeCutRange, trackSpanSec]
  );

  const beginRangeDrag = (
    event: React.PointerEvent<HTMLElement>,
    edge: RangeDrag['edge'],
    anchor: number
  ) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic pointers without an active pointerId
    }
    const drag: RangeDrag = { edge, pointerId: event.pointerId, anchor, previous: cutRange };
    rangeDragRef.current = drag;
    setRangeDrag(drag);
    if (edge === 'new') onChangeCutRange(normalizeTimeRange(anchor, anchor, trackSpanSec));
  };

  const handleRangeDragMove = (event: React.PointerEvent<HTMLElement>) => {
    const drag = rangeDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const time = timeFromClientX(event.clientX);

    if (drag.edge === 'new') {
      onChangeCutRange(normalizeTimeRange(drag.anchor, time, trackSpanSec));
      return;
    }
    if (!cutRange) return;
    onChangeCutRange(
      resizeSegmentBounds(cutRange.start, cutRange.end, drag.edge, time, trackSpanSec)
    );
  };

  const finishRangeDrag = (event: React.PointerEvent<HTMLElement>) => {
    const drag = rangeDragRef.current;
    rangeDragRef.current = null;
    setRangeDrag(null);
    if (!drag || drag.pointerId !== event.pointerId) return;
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore
    }
    if (drag.edge !== 'new') return;
    // A Shift+click without travel is not a selection: keep what was marked.
    if (isUsableRange(cutRange)) return;
    onChangeCutRange(isUsableRange(drag.previous) ? drag.previous : null);
  };

  // I / O mark the two edges at the playhead, Esc drops the marked range.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'i') {
        event.preventDefault();
        markRangeEdge('start');
      } else if (key === 'o') {
        event.preventDefault();
        markRangeEdge('end');
      } else if (key === 'escape' && cutRange) {
        event.preventDefault();
        onChangeCutRange(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cutRange, markRangeEdge, onChangeCutRange]);

  /**
   * Text on the T1 track.
   *
   * Adding a line needs no transcript: it is created empty at the playhead and
   * selected, with the cursor already in the text field, so the flow is
   * "Tambah Teks → type". The bar below the toolbar is the editor for whichever
   * line is selected — its words, its exact seconds, and whether the track is
   * actually visible.
   */
  const handleAddText = () => {
    const start = Number(Math.max(0, playhead).toFixed(2));
    const id = onAddTextSegment(start, DEFAULT_TEXT_SECONDS);
    onSelectSegment(id);
    focusTextIdRef.current = id;
  };

  const selectedSegment = useMemo(
    () => segments.find((seg) => seg.id === selectedSegmentId) || null,
    [segments, selectedSegmentId]
  );
  const selectedSegmentBounds = selectedSegment ? segmentBoundsOf(selectedSegment) : null;
  /** The line's concrete look: its overrides merged with the project defaults. */
  const selectedLook = useMemo(
    () => resolveTextStyle(selectedSegment?.style, subtitlePosition),
    [selectedSegment?.style, subtitlePosition]
  );

  /** The picture selected on G1, whose time/size editor sits below the toolbar. */
  const selectedOverlay = useMemo(
    () => overlays.find((overlay) => overlay.id === selectedOverlayId) || null,
    [overlays, selectedOverlayId]
  );
  const selectedOverlayBounds = selectedOverlay
    ? {
        start: selectedOverlay.timelineStart,
        end: selectedOverlay.timelineStart + selectedOverlay.duration,
      }
    : null;

  useEffect(() => {
    if (!selectedSegment || focusTextIdRef.current !== selectedSegment.id) return;
    focusTextIdRef.current = null;
    textInputRef.current?.focus();
    textInputRef.current?.select();
  }, [selectedSegment]);

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.shiftKey) {
      beginRangeDrag(e, 'new', timeFromClientX(e.clientX));
      return;
    }
    isScrubbingRef.current = true;
    try {
      rulerRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    seekFromRulerEvent(e.clientX);
  };

  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (rangeDragRef.current) {
      handleRangeDragMove(e);
      return;
    }
    if (!isScrubbingRef.current) return;
    seekFromRulerEvent(e.clientX);
  };

  const handleRulerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (rangeDragRef.current) {
      finishRangeDrag(e);
      return;
    }
    isScrubbingRef.current = false;
    try {
      if (rulerRef.current?.hasPointerCapture(e.pointerId)) {
        rulerRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  const handleTrackDrop = (e: React.DragEvent, targetTrack: 'video' | 'audio' | 'image') => {
    e.preventDefault();
    setDragHoverTrack(null);
    const assetPayload = e.dataTransfer.getData('application/x-klip-asset');
    if (assetPayload) {
      try {
        const { assetId } = JSON.parse(assetPayload);
        const asset = assets.find((a) => a.id === assetId);
        if (asset) {
          const resolvedTrack = asset.kind === 'audio' ? 'audio' : targetTrack;
          // Only pictures belong on the G1 track; a video dropped there is
          // ignored so it cannot become an invisible overlay.
          if (resolvedTrack === 'image' && asset.kind !== 'image') return;
          onDropAssetToTrack(asset.id, resolvedTrack);
        }
      } catch {
        // Ignore invalid payload
      }
      return;
    }
    const clipPayload = e.dataTransfer.getData('application/x-klip-clip');
    if (clipPayload) {
      try {
        const { clipId, track } = JSON.parse(clipPayload);
        if (track === targetTrack && track !== 'image') {
          const list = track === 'video' ? videoClips : audioClips;
          onReorderTrackClip(track, clipId, list.length - 1);
        }
      } catch {
        // Ignore
      }
    }
  };

  /**
   * Subtitle segments are edited entirely by dragging: the body moves the
   * segment, the left/right edge sets the start/end second, and releasing the
   * body over the "hapus" target deletes it. The preview lives here so the
   * timeline re-renders during the drag while the project state is only written
   * once, on release.
   */
  const previewSegmentBounds = (drag: SegmentDrag, dxPx: number): SegmentBounds => {
    if (drag.mode === 'move') {
      return moveSegmentBounds(drag.originStart, drag.originEnd, dxPx / pxPerSec, trackSpanSec);
    }
    const edge = drag.mode === 'trim-start' ? 'start' : 'end';
    const originTime = edge === 'start' ? drag.originStart : drag.originEnd;
    return resizeSegmentBounds(
      drag.originStart,
      drag.originEnd,
      edge,
      originTime + dxPx / pxPerSec,
      trackSpanSec
    );
  };

  const beginSegmentDrag = (
    event: React.PointerEvent<HTMLElement>,
    segment: TranscriptSegment,
    mode: SegmentDragMode
  ) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic pointers without an active pointerId
    }

    const bounds = segmentBoundsOf(segment);
    const drag: SegmentDrag = {
      id: segment.id,
      mode,
      pointerId: event.pointerId,
      originX: event.clientX,
      originY: event.clientY,
      originStart: bounds.start,
      originEnd: bounds.end,
      start: bounds.start,
      end: bounds.end,
      moved: false,
      overTrash: false,
    };
    segDragRef.current = drag;
    setSegDrag(drag);
    onSelectSegment(segment.id);
  };

  const handleSegmentDragMove = (event: React.PointerEvent<HTMLElement>) => {
    const drag = segDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();

    const dx = event.clientX - drag.originX;
    const dy = event.clientY - drag.originY;
    // A few pixels of travel is still a click on the segment, not a drag.
    const moved = drag.moved || Math.hypot(dx, dy) >= 3;

    let next: SegmentDrag = { ...drag, moved, overTrash: false };
    if (moved) {
      const bounds = previewSegmentBounds(drag, dx);
      const overTrash =
        drag.mode === 'move' &&
        isPointInsideRect(
          event.clientX,
          event.clientY,
          trashRef.current?.getBoundingClientRect() ?? null
        );
      next = { ...next, start: bounds.start, end: bounds.end, overTrash };
    }

    segDragRef.current = next;
    setSegDrag(next);
  };

  const finishSegmentDrag = (event: React.PointerEvent<HTMLElement>) => {
    const drag = segDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    segDragRef.current = null;
    setSegDrag(null);
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore
    }

    if (!drag.moved) {
      onSeek(drag.originStart + 0.05);
      return;
    }
    if (drag.overTrash) {
      if (selectedSegmentId === drag.id) onSelectSegment(null);
      onDeleteSegment(drag.id);
      return;
    }
    onUpdateSegmentTime(drag.id, { start: drag.start, end: drag.end });
  };

  const cancelSegmentDrag = () => {
    segDragRef.current = null;
    setSegDrag(null);
  };

  /**
   * Pictures on G1 use the same gesture grammar as text: body moves the whole
   * window, edges set when it appears/disappears, and dropping the body on
   * "Hapus" removes it. The picture stays selected so the preview can then be
   * dragged to place it.
   */
  const beginOverlayDrag = (
    event: React.PointerEvent<HTMLElement>,
    overlay: ImageOverlay,
    mode: SegmentDragMode
  ) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic pointers without an active pointerId
    }

    const start = overlay.timelineStart;
    const end = overlay.timelineStart + overlay.duration;
    const drag: SegmentDrag = {
      id: overlay.id,
      mode,
      pointerId: event.pointerId,
      originX: event.clientX,
      originY: event.clientY,
      originStart: start,
      originEnd: end,
      start,
      end,
      moved: false,
      overTrash: false,
    };
    overlayDragRef.current = drag;
    setOverlayDrag(drag);
    onSelectOverlay(overlay.id);
  };

  const handleOverlayDragMove = (event: React.PointerEvent<HTMLElement>) => {
    const drag = overlayDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();

    const dx = event.clientX - drag.originX;
    const dy = event.clientY - drag.originY;
    const moved = drag.moved || Math.hypot(dx, dy) >= 3;

    let next: SegmentDrag = { ...drag, moved, overTrash: false };
    if (moved) {
      const bounds = previewSegmentBounds(drag, dx);
      const overTrash =
        drag.mode === 'move' &&
        isPointInsideRect(
          event.clientX,
          event.clientY,
          trashRef.current?.getBoundingClientRect() ?? null
        );
      next = { ...next, start: bounds.start, end: bounds.end, overTrash };
    }

    overlayDragRef.current = next;
    setOverlayDrag(next);
  };

  const finishOverlayDrag = (event: React.PointerEvent<HTMLElement>) => {
    const drag = overlayDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    overlayDragRef.current = null;
    setOverlayDrag(null);
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore
    }

    if (!drag.moved) {
      onSeek(drag.originStart + 0.05);
      return;
    }
    if (drag.overTrash) {
      if (selectedOverlayId === drag.id) onSelectOverlay(null);
      onDeleteOverlay(drag.id);
      return;
    }
    onUpdateOverlay(drag.id, {
      timelineStart: drag.start,
      duration: Number((drag.end - drag.start).toFixed(2)),
    });
  };

  const cancelOverlayDrag = () => {
    overlayDragRef.current = null;
    setOverlayDrag(null);
  };

  /**
   * Dragging a clip's right edge sets how many seconds it is shown — the
   * gesture the "-1s" button only approximated one second at a time. Images can
   * be stretched freely; a video stops where its file ends.
   */
  const beginClipTrim = (event: React.PointerEvent<HTMLElement>, clip: TimelineClip) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClipDragRef.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic pointers without an active pointerId
    }

    const asset = assets.find((a) => a.id === clip.assetId);
    const drag: ClipTrimDrag = {
      clipId: clip.id,
      name: clip.name,
      pointerId: event.pointerId,
      originX: event.clientX,
      timelineStart: clip.timelineStart,
      originDuration: clip.duration,
      duration: clip.duration,
      maxDuration: maxClipDuration(clip, asset),
    };
    clipDragRef.current = drag;
    setClipDrag(drag);
    onSelectClip(clip.id);
  };

  const handleClipTrimMove = (event: React.PointerEvent<HTMLElement>) => {
    const drag = clipDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const duration = clipDurationFromDrag(
      drag.originDuration,
      (event.clientX - drag.originX) / pxPerSec,
      drag.maxDuration
    );
    const next = { ...drag, duration };
    clipDragRef.current = next;
    setClipDrag(next);
  };

  const finishClipTrim = (event: React.PointerEvent<HTMLElement>) => {
    const drag = clipDragRef.current;
    clipDragRef.current = null;
    setClipDrag(null);
    suppressClipDragRef.current = false;
    if (!drag || drag.pointerId !== event.pointerId) return;
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore
    }
    if (drag.duration !== drag.originDuration) {
      onTrimClipDuration(drag.clipId, drag.duration);
    }
  };

  const canCutRange = isUsableRange(cutRange);
  const rangeLeftPx = cutRange ? Math.max(0, cutRange.start) * pxPerSec : 0;
  const rangeWidthPx = cutRange
    ? Math.max(2, (cutRange.end - cutRange.start) * pxPerSec)
    : 0;
  const rangeActionClass =
    'inline-flex items-center gap-1 rounded-lg border border-[#0da898]/40 bg-white px-2.5 py-1 text-xs font-semibold text-[#0d7f74] hover:border-[#0da898] hover:bg-[#e6faf9] disabled:opacity-40 dark:border-[#11d6ce]/40 dark:bg-slate-800 dark:text-[#2dd4bf] dark:hover:bg-slate-700';
  /** The text/picture body drag currently in flight, if any, for the trash target. */
  const moveDrag =
    segDrag?.mode === 'move' ? segDrag : overlayDrag?.mode === 'move' ? overlayDrag : null;

  return (
    <section
      aria-label="Editor Timeline Multi-Trek"
      className="relative flex h-64 shrink-0 flex-col border-t border-[#e4e7ee] bg-white dark:border-[#1f2937] dark:bg-[#111827]"
    >
      {/* Timeline Action Toolbar */}
      <div className="border-b border-[#e4e7ee] bg-[#f8fafc] dark:border-[#1f2937] dark:bg-[#0e1626]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center rounded-lg border border-[#e4e7ee] bg-white dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={onUndoEdit}
                disabled={!canUndoEdit}
                data-testid="timeline-undo"
                aria-label="Batalkan pengeditan terakhir"
                title="Batalkan pengeditan terakhir (Ctrl+Z)"
                className="inline-flex items-center gap-1 rounded-l-lg px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-[#e6faf9] hover:text-[#0da898] disabled:opacity-35 dark:text-slate-200"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Undo</span>
              </button>
              <span aria-hidden="true" className="h-5 w-px bg-[#e4e7ee] dark:bg-slate-700" />
              <button
                type="button"
                onClick={onRedoEdit}
                disabled={!canRedoEdit}
                data-testid="timeline-redo"
                aria-label="Ulangi pengeditan yang dibatalkan"
                title="Ulangi pengeditan yang dibatalkan (Ctrl+Shift+Z)"
                className="inline-flex items-center gap-1 rounded-r-lg px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-[#e6faf9] hover:text-[#0da898] disabled:opacity-35 dark:text-slate-200"
              >
                <Redo2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Redo</span>
              </button>
            </div>

            <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-[#e4e7ee] dark:bg-slate-700" />

            <button
              type="button"
              onClick={onSplitAtPlayhead}
              title="Potong klip terpilih pada posisi playhead (potong satu titik)"
              className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] hover:text-[#0da898] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Scissors className="h-3.5 w-3.5" />
              <span>Potong</span>
            </button>

            <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-[#e4e7ee] dark:bg-slate-700" />

            <button
              type="button"
              onClick={() => markRangeEdge('start')}
              data-testid="mark-range-start"
              title="Tandai detik masuk rentang di posisi playhead (tombol I)"
              className={rangeActionClass}
            >
              <BetweenHorizontalStart className="h-3.5 w-3.5" />
              <span>Tandai Masuk</span>
            </button>

            <button
              type="button"
              onClick={() => markRangeEdge('end')}
              data-testid="mark-range-end"
              title="Tandai detik keluar rentang di posisi playhead (tombol O)"
              className={rangeActionClass}
            >
              <BetweenHorizontalEnd className="h-3.5 w-3.5" />
              <span>Tandai Keluar</span>
            </button>

            {cutRange && (
              <button
                type="button"
                onClick={() => onChangeCutRange(null)}
                aria-label="Hapus tanda rentang"
                title="Hapus tanda rentang (Esc)"
                className="grid h-6 w-6 place-items-center rounded-lg border border-[#e4e7ee] bg-white text-slate-500 hover:border-red-400 hover:text-red-500 dark:border-slate-700 dark:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-[#e4e7ee] dark:bg-slate-700" />

            <button
              type="button"
              onClick={handleAddText}
              data-testid="add-text-segment"
              title="Tambah teks di posisi playhead pada trek Teks T1 — tanpa perlu transkrip"
              className="inline-flex items-center gap-1 rounded-lg border border-[#f59e0b]/50 bg-white px-2.5 py-1 text-xs font-semibold text-amber-700 hover:border-amber-500 hover:bg-amber-50 dark:border-amber-700/60 dark:bg-slate-800 dark:text-amber-300"
            >
              <Type className="h-3.5 w-3.5" />
              <span>Tambah Teks</span>
            </button>

            <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-[#e4e7ee] dark:bg-slate-700" />

            <button
              type="button"
              onClick={onMergeSelected}
              disabled={videoClips.length < 2}
              title="Gabung klip yang dipilih (atau semua klip video) dengan transisi"
              className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] hover:text-[#0da898] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>
                Gabung{selectedForMergeIds.length >= 2 ? ` (${selectedForMergeIds.length})` : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={onDuplicateSelected}
              disabled={!selectedClipId}
              aria-label="Duplikat klip terpilih"
              className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Copy className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Duplikat</span>
            </button>

            <button
              type="button"
              onClick={onDeleteSelected}
              disabled={!selectedClipId}
              aria-label="Hapus klip terpilih"
              className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-white px-2.5 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Hapus</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <span className="hidden lg:inline">
              Geser di mistar = pindah playhead · Shift+geser = tandai rentang · I/O tandai masuk/keluar
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPxPerSec((z) => Math.max(20, z - 8))}
                aria-label="Perkecil zoom timeline"
                className="grid h-6 w-6 place-items-center rounded border border-[#e4e7ee] bg-white dark:border-slate-700 dark:bg-slate-800"
              >
                <ZoomOut className="h-3 w-3" />
              </button>
              <span className="font-mono-num w-10 text-center">{pxPerSec}px</span>
              <button
                type="button"
                onClick={() => setPxPerSec((z) => Math.min(90, z + 8))}
                aria-label="Perbesar zoom timeline"
                className="grid h-6 w-6 place-items-center rounded border border-[#e4e7ee] bg-white dark:border-slate-700 dark:bg-slate-800"
              >
                <ZoomIn className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Range bar — the marked section, its exact seconds, and the cuts on it */}
        {cutRange && (
          <div
            data-testid="range-bar"
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[#e4e7ee] bg-[#f0fdfa] px-3 py-1.5 dark:border-[#1f2937] dark:bg-[#062a2a]"
          >
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#0da898] dark:text-[#2dd4bf]">
              <BetweenHorizontalStart className="h-3.5 w-3.5" />
              Rentang
            </span>

            <RangeTimeField
              label="Masuk"
              testId="range-start-input"
              seconds={cutRange.start}
              onCommit={(seconds) =>
                onChangeCutRange(normalizeTimeRange(seconds, cutRange.end, trackSpanSec))
              }
            />
            <span aria-hidden="true" className="text-slate-400">
              →
            </span>
            <RangeTimeField
              label="Keluar"
              testId="range-end-input"
              seconds={cutRange.end}
              onCommit={(seconds) =>
                onChangeCutRange(normalizeTimeRange(cutRange.start, seconds, trackSpanSec))
              }
            />
            <span className="font-mono-num text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {(cutRange.end - cutRange.start).toFixed(2)} dtk
            </span>

            {!canCutRange && (
              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                Tandai dua tepi yang berbeda dulu agar tombol potong aktif.
              </span>
            )}

            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onSplitCutRange}
                disabled={!canCutRange}
                data-testid="range-split"
                title="Bagi klip tepat di kedua tepi rentang tanpa membuang apa pun"
                className={rangeActionClass}
              >
                <Slice className="h-3.5 w-3.5" />
                <span>Bagi di Rentang</span>
              </button>
              <button
                type="button"
                onClick={onRemoveCutRange}
                disabled={!canCutRange}
                data-testid="range-remove"
                title="Buang bagian di dalam rentang, lalu rapatkan sisa video"
                className={rangeActionClass}
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>Buang Rentang</span>
              </button>
              <button
                type="button"
                onClick={onKeepCutRange}
                disabled={!canCutRange}
                data-testid="range-keep"
                title="Sisakan hanya bagian di dalam rentang, dimulai dari detik 0"
                className={rangeActionClass}
              >
                <Crop className="h-3.5 w-3.5" />
                <span>Sisakan Rentang</span>
              </button>
            </div>
          </div>
        )}

        {/* Text bar — the editor for whichever T1 line is selected */}
        {selectedSegment && selectedSegmentBounds && (
          <div
            data-testid="text-bar"
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[#e4e7ee] bg-[#fffbeb] px-3 py-1.5 dark:border-[#1f2937] dark:bg-[#2a2410]"
          >
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              <Type className="h-3.5 w-3.5" />
              {selectedSegment.source === 'manual' ? 'Teks' : 'Subtitle'}
            </span>

            <input
              ref={textInputRef}
              data-testid="segment-text-input"
              value={selectedSegment.text}
              onChange={(e) => onUpdateSegmentText(selectedSegment.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  onSelectSegment(null);
                  e.currentTarget.blur();
                }
              }}
              placeholder="Tulis teks yang tampil di video…"
              aria-label="Isi teks segmen"
              spellCheck={false}
              className="min-w-[220px] flex-1 rounded-lg border border-[#e4e7ee] bg-white px-2 py-0.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#f59e0b] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />

            {/* Look of this line only — missing fields fall back to the global style. */}
            <label
              className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
              title="Jenis font untuk baris teks ini"
            >
              <span>Font</span>
              <select
                aria-label="Jenis font teks"
                value={selectedLook.fontFamily}
                onChange={(e) =>
                  onUpdateSegmentStyle(selectedSegment.id, {
                    fontFamily: e.target.value as TextFontFamily,
                  })
                }
                className="max-w-[132px] bg-transparent text-[11px] font-semibold text-slate-700 outline-none dark:text-slate-100"
              >
                {TEXT_FONT_OPTIONS.map((font) => (
                  <option key={font.id} value={font.id}>
                    {font.label}
                  </option>
                ))}
              </select>
            </label>

            <label
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
              title="Ukuran font, dalam persen dari sisi pendek video"
            >
              <span>Ukuran</span>
              <input
                type="range"
                aria-label="Ukuran font teks"
                min={MIN_TEXT_SIZE * 100}
                max={MAX_TEXT_SIZE * 100}
                step={0.5}
                value={Number((selectedLook.size * 100).toFixed(1))}
                onChange={(e) =>
                  onUpdateSegmentStyle(selectedSegment.id, { size: Number(e.target.value) / 100 })
                }
                className="w-20 accent-[#f59e0b]"
              />
              <span className="font-mono-num w-7 text-right text-[10px] text-slate-600 dark:text-slate-300">
                {Math.round(selectedLook.size * 100)}%
              </span>
            </label>

            <label
              className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
              title="Warna font untuk baris teks ini"
            >
              <span>Warna</span>
              <input
                type="color"
                aria-label="Warna font teks"
                value={selectedLook.color}
                onChange={(e) => onUpdateSegmentStyle(selectedSegment.id, { color: e.target.value })}
                className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
              />
            </label>

            <div className="inline-flex overflow-hidden rounded-lg border border-[#e4e7ee] dark:border-slate-700">
              <button
                type="button"
                aria-pressed={selectedLook.bold}
                onClick={() =>
                  onUpdateSegmentStyle(selectedSegment.id, { bold: !selectedLook.bold })
                }
                title="Huruf tebal"
                className={`px-2 py-0.5 text-[11px] font-black ${
                  selectedLook.bold
                    ? 'bg-amber-200 text-amber-900 dark:bg-amber-900/70 dark:text-amber-100'
                    : 'bg-white text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                B
              </button>
              <button
                type="button"
                aria-pressed={selectedLook.italic}
                onClick={() =>
                  onUpdateSegmentStyle(selectedSegment.id, { italic: !selectedLook.italic })
                }
                title="Huruf miring"
                className={`border-l border-[#e4e7ee] px-2 py-0.5 text-[11px] font-semibold italic dark:border-slate-700 ${
                  selectedLook.italic
                    ? 'bg-amber-200 text-amber-900 dark:bg-amber-900/70 dark:text-amber-100'
                    : 'bg-white text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                I
              </button>
            </div>

            <button
              type="button"
              aria-pressed={selectedLook.background}
              onClick={() =>
                onUpdateSegmentStyle(selectedSegment.id, { background: !selectedLook.background })
              }
              title="Tampilkan kotak latar di belakang teks"
              className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${
                selectedLook.background
                  ? 'border-amber-400 bg-amber-100 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200'
                  : 'border-[#e4e7ee] bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              Latar
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateSegmentStyle(selectedSegment.id, { x: undefined, y: undefined })
              }
              title="Kembalikan teks ke posisi default. Posisi juga bisa diubah dengan menyeret teks di pratinjau."
              className="rounded-lg border border-[#e4e7ee] bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500 hover:border-amber-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
            >
              Reset Posisi
            </button>

            <RangeTimeField
              label="Masuk"
              testId="segment-start-input"
              seconds={selectedSegmentBounds.start}
              onCommit={(seconds) =>
                onUpdateSegmentTime(
                  selectedSegment.id,
                  resizeSegmentBounds(
                    selectedSegmentBounds.start,
                    selectedSegmentBounds.end,
                    'start',
                    seconds,
                    trackSpanSec
                  )
                )
              }
            />
            <span aria-hidden="true" className="text-slate-400">
              →
            </span>
            <RangeTimeField
              label="Keluar"
              testId="segment-end-input"
              seconds={selectedSegmentBounds.end}
              onCommit={(seconds) =>
                onUpdateSegmentTime(
                  selectedSegment.id,
                  resizeSegmentBounds(
                    selectedSegmentBounds.start,
                    selectedSegmentBounds.end,
                    'end',
                    seconds,
                    trackSpanSec
                  )
                )
              }
            />
            <span className="font-mono-num text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {(selectedSegmentBounds.end - selectedSegmentBounds.start).toFixed(2)} dtk
            </span>

            {!subtitlesEnabled && (
              <button
                type="button"
                onClick={onToggleSubtitles}
                data-testid="segment-enable-subtitles"
                title="Trek teks T1 sedang disembunyikan di kanvas pratinjau. Aktifkan agar teks terlihat. (Untuk ikut terbakar saat ekspor, centang 'Tanamkan subtitle' di tab Ekspor.)"
                className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 hover:border-amber-500 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
              >
                <EyeOff className="h-3.5 w-3.5" />
                <span>Trek teks disembunyikan di kanvas — Aktifkan</span>
              </button>
            )}

            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onSelectSegment(null);
                  onDeleteSegment(selectedSegment.id);
                }}
                data-testid="segment-delete"
                title="Hapus segmen teks ini"
                className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-white px-2 py-0.5 text-[11px] font-semibold text-red-600 hover:border-red-400 hover:bg-red-50 dark:border-slate-700 dark:bg-slate-800 dark:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Hapus</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectSegment(null)}
                aria-label="Tutup editor teks"
                title="Tutup editor (Esc)"
                className="grid h-6 w-6 place-items-center rounded-lg border border-[#e4e7ee] bg-white text-slate-500 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Picture bar — exact time window, size and position for the G1 picture */}
        {selectedOverlay && selectedOverlayBounds && (
          <div
            data-testid="overlay-bar"
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[#e4e7ee] bg-rose-50 px-3 py-1.5 dark:border-[#1f2937] dark:bg-rose-950/30"
          >
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-300">
              <ImageIcon className="h-3.5 w-3.5" />
              Gambar
            </span>
            <span
              className="max-w-[160px] truncate text-[11px] font-semibold text-slate-700 dark:text-slate-200"
              title={selectedOverlay.name}
            >
              {selectedOverlay.name}
            </span>

            <label
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
              title="Ukuran gambar, dalam persen dari lebar video"
            >
              <span>Ukuran</span>
              <input
                type="range"
                aria-label="Ukuran gambar"
                min={5}
                max={150}
                step={1}
                value={Math.round(selectedOverlay.width * 100)}
                onChange={(e) =>
                  onUpdateOverlay(selectedOverlay.id, { width: Number(e.target.value) / 100 })
                }
                className="w-24 accent-rose-500"
              />
              <span className="font-mono-num w-8 text-right text-[10px] text-slate-600 dark:text-slate-300">
                {Math.round(selectedOverlay.width * 100)}%
              </span>
            </label>

            <button
              type="button"
              onClick={() => onUpdateOverlay(selectedOverlay.id, { x: 0.5, y: 0.5 })}
              title="Kembalikan gambar ke tengah. Posisi dan ukuran juga bisa diubah dengan menyeret gambar di pratinjau."
              className="rounded-lg border border-[#e4e7ee] bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500 hover:border-rose-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
            >
              Reset Posisi
            </button>

            <RangeTimeField
              label="Masuk"
              testId="overlay-start-input"
              seconds={selectedOverlayBounds.start}
              onCommit={(seconds) => {
                const bounds = resizeSegmentBounds(
                  selectedOverlayBounds.start,
                  selectedOverlayBounds.end,
                  'start',
                  seconds,
                  trackSpanSec
                );
                onUpdateOverlay(selectedOverlay.id, {
                  timelineStart: bounds.start,
                  duration: Number((bounds.end - bounds.start).toFixed(2)),
                });
              }}
            />
            <span aria-hidden="true" className="text-slate-400">
              →
            </span>
            <RangeTimeField
              label="Keluar"
              testId="overlay-end-input"
              seconds={selectedOverlayBounds.end}
              onCommit={(seconds) => {
                const bounds = resizeSegmentBounds(
                  selectedOverlayBounds.start,
                  selectedOverlayBounds.end,
                  'end',
                  seconds,
                  trackSpanSec
                );
                onUpdateOverlay(selectedOverlay.id, {
                  timelineStart: bounds.start,
                  duration: Number((bounds.end - bounds.start).toFixed(2)),
                });
              }}
            />
            <span className="font-mono-num text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {(selectedOverlayBounds.end - selectedOverlayBounds.start).toFixed(2)} dtk
            </span>

            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onSelectOverlay(null);
                  onDeleteOverlay(selectedOverlay.id);
                }}
                data-testid="overlay-delete"
                title="Hapus gambar ini dari timeline"
                className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-white px-2 py-0.5 text-[11px] font-semibold text-red-600 hover:border-red-400 hover:bg-red-50 dark:border-slate-700 dark:bg-slate-800 dark:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Hapus</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectOverlay(null)}
                aria-label="Tutup editor gambar"
                title="Tutup editor gambar"
                className="grid h-6 w-6 place-items-center rounded-lg border border-[#e4e7ee] bg-white text-slate-500 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Drag readout + drop-to-delete target */}
      {(segDrag || overlayDrag || clipDrag) && (
        <div className="pointer-events-none absolute right-3 top-2 z-40 flex items-center gap-2">
          <span
            data-testid="segment-drag-readout"
            className="font-mono-num rounded-lg border border-[#e4e7ee] bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 shadow-lg dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-100"
          >
            {segDrag
              ? `${formatTimecode(segDrag.start)} → ${formatTimecode(segDrag.end)} · ${(segDrag.end - segDrag.start).toFixed(2)} dtk`
              : overlayDrag
                ? `${formatTimecode(overlayDrag.start)} → ${formatTimecode(overlayDrag.end)} · ${(overlayDrag.end - overlayDrag.start).toFixed(2)} dtk`
                : `${clipDrag!.name}: ${formatTimecode(clipDrag!.timelineStart)} → ${formatTimecode(clipDrag!.timelineStart + clipDrag!.duration)} · ${clipDrag!.duration.toFixed(2)} dtk`}
          </span>
          {moveDrag && (
            <span
              ref={trashRef}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-bold shadow-lg ${
                moveDrag.overTrash
                  ? 'border-red-500 bg-red-500 text-white'
                  : 'border-red-300 bg-red-50 text-red-600 dark:border-red-800 dark:bg-red-950/70 dark:text-red-300'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{moveDrag.overTrash ? 'Lepas untuk hapus' : 'Tarik ke sini untuk hapus'}</span>
            </span>
          )}
        </div>
      )}

      {/* Scrollable Multi-Track Area */}
      <div className="studio-scroll relative flex-1 overflow-auto">
        <div className="flex min-w-full" style={{ width: timelineWidthPx + 112 }}>
          {/* Sticky Track Headers */}
          <div className="sticky left-0 z-20 w-28 shrink-0 border-r border-[#e4e7ee] bg-[#f8fafc] dark:border-[#1f2937] dark:bg-[#0e1626]">
            <div className="h-7 border-b border-[#e4e7ee] px-2.5 flex items-center text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:border-[#1f2937]">
              Waktu
            </div>
            <div className="flex h-14 items-center gap-1.5 border-b border-[#e4e7ee] px-2.5 text-xs font-semibold text-slate-700 dark:border-[#1f2937] dark:text-slate-200">
              <Film className="h-3.5 w-3.5 text-[#0da898]" />
              <span>Video V1</span>
            </div>
            <div className="flex h-12 items-center gap-1.5 border-b border-[#e4e7ee] px-2.5 text-xs font-semibold text-slate-700 dark:border-[#1f2937] dark:text-slate-200">
              <Music className="h-3.5 w-3.5 text-[#5b5bd6]" />
              <span>Musik A1</span>
            </div>
            <div className="flex h-11 items-center gap-1.5 border-b border-[#e4e7ee] px-2.5 text-xs font-semibold text-slate-700 dark:border-[#1f2937] dark:text-slate-200">
              <ImageIcon className="h-3.5 w-3.5 text-rose-500" />
              <span>Gambar G1</span>
            </div>
            <div className="flex h-9 items-center gap-1.5 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Subtitles className="h-3.5 w-3.5 text-amber-500" />
              <span>Teks T1</span>
            </div>
          </div>

          {/* Tracks & Playhead Canvas */}
          <div className="relative flex-1" style={{ width: timelineWidthPx }}>
            {/* Playhead Needle */}
            <div
              style={{ left: playhead * pxPerSec }}
              className="pointer-events-none absolute top-0 bottom-0 z-30 w-0.5 bg-[#04c8f6]"
            >
              <div className="-ml-1.5 h-3 w-3.5 rounded-b-sm bg-[#04c8f6]" />
            </div>

            {/* Time Ruler */}
            <div
              ref={rulerRef}
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerUp}
              onPointerCancel={handleRulerPointerUp}
              className="relative h-7 cursor-pointer border-b border-[#e4e7ee] bg-[#fbfcfe] select-none touch-none dark:border-[#1f2937] dark:bg-[#0f172a]"
            >
              {ticks.map((t) => (
                <div
                  key={t}
                  style={{ left: t * pxPerSec }}
                  className="absolute top-0 bottom-0 border-l border-slate-200 pl-1 text-[10px] font-mono-num text-slate-400 dark:border-slate-800"
                >
                  {formatClock(t)}
                </div>
              ))}

              {/* Marked range: Shift+drag anywhere on the ruler, or I/O at the playhead */}
              {cutRange && (
                <div
                  data-testid="range-band"
                  style={{ left: rangeLeftPx, width: rangeWidthPx }}
                  className={`absolute inset-y-0 z-10 border-x-2 border-[#0da898] ${
                    rangeDrag ? 'bg-[#11d6ce]/40' : 'bg-[#11d6ce]/25'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    data-testid="range-handle-start"
                    title="Geser tepi masuk rentang"
                    onPointerDown={(e) => beginRangeDrag(e, 'start', cutRange.start)}
                    className="absolute -left-1 top-0 bottom-0 z-10 w-2.5 cursor-ew-resize rounded-sm hover:bg-[#0da898]/50"
                  />
                  <span
                    aria-hidden="true"
                    data-testid="range-handle-end"
                    title="Geser tepi keluar rentang"
                    onPointerDown={(e) => beginRangeDrag(e, 'end', cutRange.end)}
                    className="absolute -right-1 top-0 bottom-0 z-10 w-2.5 cursor-ew-resize rounded-sm hover:bg-[#0da898]/50"
                  />
                </div>
              )}
            </div>

            {/* The marked seconds, shaded over every track so the cut is obvious */}
            {cutRange && (
              <div
                aria-hidden="true"
                data-testid="range-shade"
                style={{ left: rangeLeftPx, width: rangeWidthPx }}
                className="pointer-events-none absolute bottom-0 top-7 z-20 border-x border-[#11d6ce]/70 bg-[#11d6ce]/15"
              />
            )}

            {/* Video Track V1 */}
            <div
              data-testid="timeline-track-video"
              onDragOver={(e) => {
                e.preventDefault();
                setDragHoverTrack('video');
              }}
              onDragLeave={() => setDragHoverTrack(null)}
              onDrop={(e) => handleTrackDrop(e, 'video')}
              className={`relative h-14 border-b border-[#e4e7ee] dark:border-[#1f2937] ${
                dragHoverTrack === 'video' ? 'bg-[#e6faf9]/50 dark:bg-[#11d6ce]/10' : ''
              }`}
            >
              {videoClips.map((clip, idx) => {
                const isSelected = clip.id === selectedClipId;
                const isMergeChecked = selectedForMergeIds.includes(clip.id);
                const activeTrim = clipDrag?.clipId === clip.id ? clipDrag : null;
                const shownDuration = activeTrim ? activeTrim.duration : clip.duration;
                const leftPx = clip.timelineStart * pxPerSec;
                const widthPx = Math.max(46, shownDuration * pxPerSec);
                return (
                  <div
                    key={clip.id}
                    draggable
                    onDragStart={(e) => {
                      // A trim gesture must not turn into a reorder drag.
                      if (suppressClipDragRef.current) {
                        e.preventDefault();
                        return;
                      }
                      e.dataTransfer.setData(
                        'application/x-klip-clip',
                        JSON.stringify({ clipId: clip.id, track: 'video' })
                      );
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.stopPropagation();
                      const raw = e.dataTransfer.getData('application/x-klip-clip');
                      if (raw) {
                        const { clipId, track } = JSON.parse(raw);
                        if (track === 'video' && clipId !== clip.id) {
                          onReorderTrackClip('video', clipId, idx);
                        }
                      }
                    }}
                    style={{ left: leftPx, width: widthPx }}
                    className={`group absolute top-1.5 bottom-1.5 flex flex-col justify-between overflow-hidden rounded-lg border px-2 py-1 text-left transition-colors ${
                      isSelected
                        ? 'border-[#04c8f6] bg-[#e6faf9] ring-2 ring-[#11d6ce]/40 dark:bg-[#11d6ce]/20'
                        : isMergeChecked
                          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50'
                          : 'border-teal-300/70 bg-teal-50/90 hover:border-[#11d6ce] dark:border-teal-800 dark:bg-teal-950/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        if (e.shiftKey) onToggleMergeSelect(clip.id);
                        else onSelectClip(clip.id);
                      }}
                      aria-label={`Klip video ${clip.name}`}
                      className="flex items-center justify-between gap-1 text-left w-full focus:outline-none"
                    >
                      <span className="truncate text-[11px] font-semibold text-slate-900 dark:text-white">
                        {clip.name}
                      </span>
                      {clip.transitionIn !== 'none' && (
                        <span className="shrink-0 text-[9px] font-bold uppercase text-[#0da898] dark:text-[#2dd4bf]">
                          {clip.transitionIn}
                        </span>
                      )}
                    </button>
                    <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-500 dark:text-slate-300">
                      <span>{shownDuration.toFixed(1)}s</span>
                      <button
                        type="button"
                        title="Kurangi durasi 1 detik"
                        aria-label={`Kurangi durasi ${clip.name} 1 detik`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onTrimClipDuration(clip.id, Math.max(1, clip.duration - 1));
                        }}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 rounded px-1 hover:bg-white/70 dark:hover:bg-slate-800"
                      >
                        -1s
                      </button>
                    </div>
                    <span
                      aria-hidden="true"
                      data-testid={`clip-trim-handle-${clip.id}`}
                      title="Geser untuk mengatur sampai detik berapa klip ini tampil"
                      onPointerDown={(e) => beginClipTrim(e, clip)}
                      onPointerMove={handleClipTrimMove}
                      onPointerUp={finishClipTrim}
                      onPointerCancel={finishClipTrim}
                      className="absolute right-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-transparent hover:bg-[#11d6ce]/60"
                    />
                  </div>
                );
              })}
            </div>

            {/* Audio / Music Track A1 */}
            <div
              data-testid="timeline-track-audio"
              onDragOver={(e) => {
                e.preventDefault();
                setDragHoverTrack('audio');
              }}
              onDragLeave={() => setDragHoverTrack(null)}
              onDrop={(e) => handleTrackDrop(e, 'audio')}
              className={`relative h-12 border-b border-[#e4e7ee] dark:border-[#1f2937] ${
                dragHoverTrack === 'audio' ? 'bg-indigo-50/60 dark:bg-indigo-950/30' : ''
              }`}
            >
              {audioClips.map((clip, idx) => {
                const isSelected = clip.id === selectedClipId;
                const leftPx = clip.timelineStart * pxPerSec;
                const widthPx = Math.max(46, clip.duration * pxPerSec);
                return (
                  <button
                    key={clip.id}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(
                        'application/x-klip-clip',
                        JSON.stringify({ clipId: clip.id, track: 'audio' })
                      );
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.stopPropagation();
                      const raw = e.dataTransfer.getData('application/x-klip-clip');
                      if (raw) {
                        const { clipId, track } = JSON.parse(raw);
                        if (track === 'audio' && clipId !== clip.id) {
                          onReorderTrackClip('audio', clipId, idx);
                        }
                      }
                    }}
                    onClick={() => onSelectClip(clip.id)}
                    style={{ left: leftPx, width: widthPx }}
                    aria-label={`Klip audio ${clip.name}`}
                    className={`absolute top-1.5 bottom-1.5 flex items-center justify-between gap-2 overflow-hidden rounded-lg border px-2 text-left transition-colors ${
                      isSelected
                        ? 'border-[#5b5bd6] bg-indigo-100 ring-2 ring-indigo-400/40 dark:bg-indigo-950/70'
                        : 'border-indigo-300/70 bg-indigo-50/90 hover:border-indigo-500 dark:border-indigo-800 dark:bg-indigo-950/40'
                    }`}
                  >
                    <span className="truncate text-[11px] font-semibold text-indigo-950 dark:text-indigo-100">
                      {clip.name}
                    </span>
                    <span className="font-mono-num shrink-0 text-[10px] text-indigo-600 dark:text-indigo-300">
                      {clip.muted ? 'MUTE' : `${Math.round(clip.volume * 100)}%`}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Picture overlay track G1 — pictures sit over the video */}
            <div
              data-testid="timeline-track-image"
              onDragOver={(e) => {
                e.preventDefault();
                setDragHoverTrack('image');
              }}
              onDragLeave={() => setDragHoverTrack(null)}
              onDrop={(e) => handleTrackDrop(e, 'image')}
              className={`relative h-11 border-b border-[#e4e7ee] bg-[#fbfcfe] dark:border-[#1f2937] dark:bg-[#0f172a] ${
                dragHoverTrack === 'image' ? 'bg-rose-50/70 dark:bg-rose-950/30' : ''
              }`}
            >
              {overlays.length === 0 && (
                <p className="flex h-full items-center px-3 text-[10px] text-slate-400">
                  Belum ada gambar. Tarik gambar dari Media ke sini, atau klik{' '}
                  <span className="mx-0.5 font-semibold">+</span> pada gambar. Gambar tampil sebagai
                  lapisan di atas video — atur ukuran &amp; posisinya dengan menyeret di pratinjau.
                </p>
              )}
              {overlays.map((overlay) => {
                const activeDrag = overlayDrag?.id === overlay.id ? overlayDrag : null;
                const start = activeDrag ? activeDrag.start : overlay.timelineStart;
                const end = activeDrag ? activeDrag.end : overlay.timelineStart + overlay.duration;
                const leftPx = start * pxPerSec;
                const widthPx = Math.max(34, (end - start) * pxPerSec);
                const isSelected = overlay.id === selectedOverlayId;
                const asset = assets.find((a) => a.id === overlay.assetId);
                const rangeLabel = `${formatTimecode(start)} – ${formatTimecode(end)}`;
                return (
                  <div
                    key={overlay.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Gambar ${overlay.name}: ${rangeLabel}`}
                    title={`${rangeLabel}\nGeser isi untuk memindah waktunya · geser tepi kiri/kanan untuk mengubah mulai/selesai · lepas ke "Hapus" untuk membuang.\nUkuran dan posisi diatur dengan menyeret gambar di pratinjau.`}
                    onPointerDown={(e) => beginOverlayDrag(e, overlay, 'move')}
                    onPointerMove={handleOverlayDragMove}
                    onPointerUp={finishOverlayDrag}
                    onPointerCancel={cancelOverlayDrag}
                    onKeyDown={(e) => {
                      if (e.key === 'Delete' || e.key === 'Backspace') {
                        e.preventDefault();
                        onSelectOverlay(null);
                        onDeleteOverlay(overlay.id);
                      }
                    }}
                    style={{ left: leftPx, width: widthPx }}
                    className={`group absolute top-1 bottom-1 select-none touch-none overflow-hidden rounded border px-1.5 text-left text-[10px] font-medium transition-colors ${
                      activeDrag
                        ? 'z-20 cursor-grabbing border-rose-500 bg-rose-100 shadow-lg ring-2 ring-rose-400/50 dark:bg-rose-900/60 dark:text-rose-50'
                        : isSelected
                          ? 'cursor-grab border-rose-500 bg-rose-100 text-rose-950 ring-2 ring-rose-400/40 dark:bg-rose-950/70 dark:text-rose-100'
                          : 'cursor-grab border-rose-300/80 bg-rose-50 text-rose-950 hover:border-rose-500 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-100'
                    }`}
                  >
                    {asset?.url && (
                      <img
                        src={asset.url}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25"
                      />
                    )}
                    <span
                      aria-hidden="true"
                      onPointerDown={(e) => beginOverlayDrag(e, overlay, 'trim-start')}
                      className="absolute left-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-transparent hover:bg-rose-400/60"
                    />
                    <span
                      aria-hidden="true"
                      onPointerDown={(e) => beginOverlayDrag(e, overlay, 'trim-end')}
                      className="absolute right-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-transparent hover:bg-rose-400/60"
                    />
                    <span className="relative z-10 flex items-center gap-1 truncate">
                      <ImageIcon className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        {activeDrag ? (
                          <span className="font-mono-num font-bold">{rangeLabel}</span>
                        ) : (
                          overlay.name
                        )}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Subtitle Track T1 — segments are dragged to set their second */}
            <div className="relative h-9 bg-[#fbfcfe] dark:bg-[#0f172a]">
              {segments.length === 0 && (
                <p className="flex h-full items-center px-3 text-[10px] text-slate-400">
                  Belum ada teks. Klik <span className="font-semibold">Tambah Teks</span> di toolbar
                  untuk menulis teks langsung di sini (tanpa transkrip), atau jalankan Transkrip AI
                  di tab Transkrip &amp; MP3.
                </p>
              )}
              {segments.map((seg) => {
                const activeDrag = segDrag?.id === seg.id ? segDrag : null;
                const bounds = activeDrag
                  ? { start: activeDrag.start, end: activeDrag.end }
                  : segmentBoundsOf(seg);
                const leftPx = bounds.start * pxPerSec;
                const widthPx = Math.max(28, (bounds.end - bounds.start) * pxPerSec);
                const isSelected = seg.id === selectedSegmentId;
                const label = (seg.translatedText || seg.text).trim();
                // A line added from the timeline starts empty; it says so rather
                // than carrying wording that could slip into the export.
                const isEmpty = label.length === 0;
                const rangeLabel = `${formatTimecode(bounds.start)} – ${formatTimecode(bounds.end)}`;
                return (
                  <div
                    key={seg.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Segmen teks ${rangeLabel}: ${isEmpty ? 'belum ada teks' : label}`}
                    title={`${rangeLabel}\n${
                      isEmpty ? 'Belum ada teks — tulis di bilah Teks di atas.\n' : ''
                    }Geser isi segmen untuk memindah detiknya · geser tepi kiri/kanan untuk mengubah mulai/selesai · lepas ke tombol "Hapus" untuk membuang · tekan Delete saat terpilih`}
                    onPointerDown={(e) => beginSegmentDrag(e, seg, 'move')}
                    onPointerMove={handleSegmentDragMove}
                    onPointerUp={finishSegmentDrag}
                    onPointerCancel={cancelSegmentDrag}
                    onKeyDown={(e) => {
                      if (e.key === 'Delete' || e.key === 'Backspace') {
                        e.preventDefault();
                        onSelectSegment(null);
                        onDeleteSegment(seg.id);
                      }
                    }}
                    style={{ left: leftPx, width: widthPx }}
                    className={`group absolute top-1.5 bottom-1.5 select-none touch-none overflow-hidden rounded border px-1.5 text-left text-[10px] font-medium transition-colors ${
                      activeDrag
                        ? 'z-20 cursor-grabbing border-[#f59e0b] bg-amber-100 shadow-lg ring-2 ring-amber-400/50 dark:bg-amber-900/60 dark:text-amber-50'
                        : isSelected
                          ? 'cursor-grab border-amber-500 bg-amber-100 text-amber-950 ring-2 ring-amber-400/40 dark:bg-amber-950/70 dark:text-amber-100'
                          : isEmpty
                            ? 'cursor-grab border-dashed border-amber-400 bg-amber-50/60 text-amber-700/80 hover:border-amber-500 dark:border-amber-600 dark:bg-amber-950/30 dark:text-amber-300/80'
                            : 'cursor-grab border-amber-300/80 bg-amber-50 text-amber-950 hover:border-amber-500 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-100'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      onPointerDown={(e) => beginSegmentDrag(e, seg, 'trim-start')}
                      className="absolute left-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-transparent hover:bg-amber-400/60"
                    />
                    <span
                      aria-hidden="true"
                      onPointerDown={(e) => beginSegmentDrag(e, seg, 'trim-end')}
                      className="absolute right-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-transparent hover:bg-amber-400/60"
                    />
                    <span className="block truncate">
                      {activeDrag ? (
                        <span className="font-mono-num font-bold">{rangeLabel}</span>
                      ) : isEmpty ? (
                        <span className="italic">Tulis teks…</span>
                      ) : (
                        label
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

interface RangeTimeFieldProps {
  label: string;
  testId: string;
  seconds: number;
  onCommit: (seconds: number) => void;
}

/**
 * One edge of the marked range, typed as a timecode ("00:12.50" or plain
 * seconds). The text is kept as a local draft while the field has focus, so
 * half-typed values are not reformatted from under the cursor; it lands in the
 * project on blur or Enter, and Escape abandons the edit.
 */
const RangeTimeField: React.FC<RangeTimeFieldProps> = ({ label, testId, seconds, onCommit }) => {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-white px-2 py-0.5 dark:border-slate-700 dark:bg-slate-800">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
        {label}
      </span>
      <input
        data-testid={testId}
        aria-label={`Detik ${label.toLowerCase()}`}
        value={draft ?? formatTimecode(seconds)}
        inputMode="decimal"
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => {
          setDraft(formatTimecode(seconds));
          e.currentTarget.select();
        }}
        onBlur={() => {
          if (draft !== null) onCommit(parseTimeInput(draft));
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
        className="font-mono-num w-[70px] bg-transparent text-[11px] font-semibold text-slate-800 outline-none dark:text-slate-100"
      />
    </label>
  );
};
