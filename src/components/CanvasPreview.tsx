import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Subtitles,
} from 'lucide-react';
import type {
  AspectRatioMode,
  CropTransform,
  ImageOverlay,
  MediaAsset,
  OriginalAudioMix,
  SubtitleConfig,
  TextStyleOverride,
  TimelineClip,
  TranscriptSegment,
} from '../types/studio';
import { formatTimecode, getActiveSubtitleState } from '../utils/timecode';
import { computeMediaSyncAction, resolveMasterClockTime } from '../utils/playbackSync';
import { resolveTextStyle } from '../utils/textStyle';
import {
  buildCssFilterString,
  computeCropFromCanvasDrag,
  computeCropViewport,
  findActiveClipsAtTime,
  getResolutionSize,
  MAX_CROP_ZOOM,
} from '../utils/timeline';

interface CanvasPreviewProps {
  clips: TimelineClip[];
  assets: MediaAsset[];
  segments: TranscriptSegment[];
  playhead: number;
  livePlayheadRef: React.MutableRefObject<number>;
  seekVersion: number;
  duration: number;
  playing: boolean;
  aspect: AspectRatioMode;
  subtitleConfig: SubtitleConfig;
  originalAudioMix: OriginalAudioMix;
  selectedClipId: string | null;
  selectedSegmentId: string | null;
  overlays: ImageOverlay[];
  selectedOverlayId: string | null;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onSyncPlayheadUi: (time: number) => void;
  onPlaybackEnded: () => void;
  onChangeAspect: (aspect: AspectRatioMode) => void;
  onToggleSubtitles: () => void;
  onSelectClip: (clipId: string) => void;
  onUpdateClipCrop: (clipId: string, crop: CropTransform) => void;
  onSelectSegment: (segmentId: string | null) => void;
  onUpdateSegmentStyle: (segmentId: string, style: TextStyleOverride) => void;
  onSelectOverlay: (overlayId: string | null) => void;
  onUpdateOverlay: (overlayId: string, patch: Partial<ImageOverlay>) => void;
}

export const CanvasPreview: React.FC<CanvasPreviewProps> = ({
  clips,
  assets,
  segments,
  playhead,
  livePlayheadRef,
  seekVersion,
  duration,
  playing,
  aspect,
  subtitleConfig,
  originalAudioMix,
  selectedClipId,
  selectedSegmentId,
  overlays,
  selectedOverlayId,
  onTogglePlay,
  onSeek,
  onSyncPlayheadUi,
  onPlaybackEnded,
  onChangeAspect,
  onToggleSubtitles,
  onSelectClip,
  onUpdateClipCrop,
  onSelectSegment,
  onUpdateSegmentStyle,
  onSelectOverlay,
  onUpdateOverlay,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const videoElementsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const imageElementsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const lastHardSeekAtRef = useRef<Map<string, number>>(new Map());
  const lastPlayAttemptAtRef = useRef<Map<string, number>>(new Map());
  const playingRef = useRef(playing);
  playingRef.current = playing;

  const [cropGuideActive, setCropGuideActive] = useState(true);
  const [mediaTick, setMediaTick] = useState(0);
  /** True while the pointer is over a visible line of text, for the move cursor. */
  const [overText, setOverText] = useState(false);
  const dragSelectionRef = useRef<{
    clipId: string;
    srcW: number;
    srcH: number;
    currentCrop: CropTransform;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  /** Where the active line of text was drawn, in canvas pixels — the drag target. */
  const textBoxRef = useRef<{
    x: number;
    y: number;
    width: number;
    height: number;
    segmentId: string;
  } | null>(null);
  /**
   * The text move gesture in flight.
   *
   * The origin is the resolved anchor at pointer-down, so every move is derived
   * from that snapshot instead of accumulating rounding drift.
   */
  const textDragRef = useRef<{
    segmentId: string;
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  /** Where each active picture was drawn, in canvas pixels, for hit testing. */
  const overlayBoxesRef = useRef<
    Map<string, { x: number; y: number; width: number; height: number }>
  >(new Map());
  const [overOverlay, setOverOverlay] = useState<'move' | 'resize' | null>(null);
  /**
   * The picture gesture in flight: either moving the frame or dragging its
   * bottom-right handle to scale around the centre.
   */
  const overlayDragRef = useRef<{
    overlayId: string;
    pointerId: number;
    mode: 'move' | 'resize';
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    originWidth: number;
    centerX: number;
    centerY: number;
    startDistance: number;
  } | null>(null);

  const assetMap = useMemo(() => {
    const map = new Map<string, MediaAsset>();
    assets.forEach((a) => map.set(a.id, a));
    return map;
  }, [assets]);

  const canvasDim = useMemo(() => {
    const base = getResolutionSize(aspect, '720p');
    const maxDim = 640;
    const scale = maxDim / Math.max(base.width, base.height);
    return {
      width: Math.round(base.width * scale),
      height: Math.round(base.height * scale),
    };
  }, [aspect]);

  // Keep latest reactive props in refs so the 60fps RAF playback loop never triggers React re-renders
  const stateRef = useRef({
    clips,
    assetMap,
    segments,
    overlays,
    duration,
    aspect,
    subtitleConfig,
    originalAudioMix,
    cropGuideActive,
    selectedSegmentId,
    selectedOverlayId,
    onSyncPlayheadUi,
    onPlaybackEnded,
  });
  stateRef.current = {
    clips,
    assetMap,
    segments,
    overlays,
    duration,
    aspect,
    subtitleConfig,
    originalAudioMix,
    cropGuideActive,
    selectedSegmentId,
    selectedOverlayId,
    onSyncPlayheadUi,
    onPlaybackEnded,
  };

  // Keep hidden HTML media elements synced with project assets
  useEffect(() => {
    const neededVideoAssets = new Set(
      assets.filter((a) => a.kind === 'video').map((a) => a.id)
    );
    const neededImageAssets = new Set(
      assets.filter((a) => a.kind === 'image').map((a) => a.id)
    );
    const neededAudioAssets = new Set(
      assets.filter((a) => a.kind === 'audio').map((a) => a.id)
    );

    for (const a of assets) {
      if (a.kind === 'video' && !videoElementsRef.current.has(a.id)) {
        const v = document.createElement('video');
        v.src = a.url;
        v.preload = 'auto';
        v.crossOrigin = 'anonymous';
        v.playsInline = true;
        v.muted = true; // Volume controlled cleanly per active frame
        const triggerIdleDraw = () => {
          if (!playingRef.current) setMediaTick((n) => n + 1);
        };
        v.addEventListener('loadeddata', triggerIdleDraw);
        v.addEventListener('seeked', triggerIdleDraw);
        v.addEventListener('canplay', triggerIdleDraw);
        v.load();
        videoElementsRef.current.set(a.id, v);
      } else if (a.kind === 'image' && !imageElementsRef.current.has(a.id)) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (!playingRef.current) setMediaTick((n) => n + 1);
        };
        img.src = a.url;
        imageElementsRef.current.set(a.id, img);
      } else if (a.kind === 'audio' && !audioElementsRef.current.has(a.id)) {
        const aud = document.createElement('audio');
        aud.src = a.url;
        aud.preload = 'auto';
        aud.crossOrigin = 'anonymous';
        aud.load();
        audioElementsRef.current.set(a.id, aud);
      }
    }

    for (const [id, el] of videoElementsRef.current.entries()) {
      if (!neededVideoAssets.has(id)) {
        el.pause();
        el.removeAttribute('src');
        el.load();
        videoElementsRef.current.delete(id);
      }
    }
    for (const [id] of imageElementsRef.current.entries()) {
      if (!neededImageAssets.has(id)) imageElementsRef.current.delete(id);
    }
    for (const [id, el] of audioElementsRef.current.entries()) {
      if (!neededAudioAssets.has(id)) {
        el.pause();
        el.removeAttribute('src');
        el.load();
        audioElementsRef.current.delete(id);
      }
    }
  }, [assets]);

  // Allow immediate seek on explicit user scrub/jump
  useEffect(() => {
    lastHardSeekAtRef.current.clear();
  }, [seekVersion]);

  // Pause audio/video elements and reset playbackRate when stopped
  useEffect(() => {
    if (!playing) {
      videoElementsRef.current.forEach((v) => {
        if (!v.paused) v.pause();
        if (v.playbackRate !== 1) v.playbackRate = 1;
      });
      audioElementsRef.current.forEach((a) => {
        if (!a.paused) a.pause();
        if (a.playbackRate !== 1) a.playbackRate = 1;
      });
    }
  }, [playing]);

  // Cleanup all media elements on unmount
  useEffect(() => {
    return () => {
      videoElementsRef.current.forEach((v) => v.pause());
      audioElementsRef.current.forEach((a) => a.pause());
    };
  }, []);

  const syncAndDrawAtTime = useCallback((currentPlayhead: number, isPlayingNow: boolean, nowMs: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const {
      clips: curClips,
      assetMap: curAssetMap,
      segments: curSegments,
      overlays: curOverlays,
      aspect: curAspect,
      subtitleConfig: curSubCfg,
      originalAudioMix: curOrigMix,
      cropGuideActive: curCropGuide,
      selectedSegmentId: curSelectedSegmentId,
      selectedOverlayId: curSelectedOverlayId,
    } = stateRef.current;

    const w = canvas.width;
    const h = canvas.height;
    const frame = findActiveClipsAtTime(curClips, currentPlayhead);
    const active = frame.videoClip;
    const outgoing = frame.outgoingClip;

    // Determine which video assets are active right now so inactive ones pause cleanly
    const activeVideoAssetIds = new Set<string>();
    if (active) activeVideoAssetIds.add(active.assetId);
    if (outgoing && frame.transitionProgress < 1) activeVideoAssetIds.add(outgoing.assetId);

    videoElementsRef.current.forEach((vEl, assetId) => {
      if (!activeVideoAssetIds.has(assetId)) {
        if (!vEl.paused) vEl.pause();
        if (vEl.playbackRate !== 1) vEl.playbackRate = 1;
      }
    });

    // Sync audio tracks volume, playbackRate & non-stuttering seek
    const activeAudioClipIds = new Set(frame.audioClips.map((c) => c.assetId));
    audioElementsRef.current.forEach((aud, assetId) => {
      const clip = frame.audioClips.find((c) => c.assetId === assetId);
      const key = `audio:${assetId}`;
      if (isPlayingNow && clip && !clip.muted) {
        const desiredTime = Math.max(0, clip.sourceIn + (currentPlayhead - clip.timelineStart));
        const sync = computeMediaSyncAction({
          isPlaying: true,
          isSeeking: aud.seeking,
          readyState: aud.readyState,
          currentMediaTime: aud.currentTime || 0,
          targetMediaTime: desiredTime,
          mediaDuration: Number.isFinite(aud.duration) ? aud.duration : 0,
          lastHardSeekAtMs: lastHardSeekAtRef.current.get(key) || 0,
          nowMs,
        });
        if (sync.action === 'seek' && sync.seekTo !== undefined) {
          lastHardSeekAtRef.current.set(key, nowMs);
          try {
            aud.currentTime = sync.seekTo;
          } catch {
            // ignore seek before metadata
          }
        }
        if (Math.abs(aud.playbackRate - sync.playbackRate) > 0.005) {
          aud.playbackRate = sync.playbackRate;
        }
        aud.volume = Math.max(0, Math.min(1, clip.volume));
        if (aud.paused && !aud.seeking) {
          const lastAttempt = lastPlayAttemptAtRef.current.get(key) || 0;
          if (nowMs - lastAttempt > 250) {
            lastPlayAttemptAtRef.current.set(key, nowMs);
            aud.play().catch(() => {});
          }
        }
      } else {
        if (!aud.paused) aud.pause();
        if (aud.playbackRate !== 1) aud.playbackRate = 1;
      }
      if (!activeAudioClipIds.has(assetId) && !aud.paused) {
        aud.pause();
      }
    });

    // Clear frame
    ctx.save();
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, w, h);

    const drawClipVisual = (
      clip: TimelineClip,
      alpha: number,
      offsetX = 0,
      scaleMul = 1,
      clipWidthFraction = 1
    ) => {
      const asset = curAssetMap.get(clip.assetId);
      if (!asset) return;

      const localTime = Math.max(0, clip.sourceIn + (currentPlayhead - clip.timelineStart));
      let mediaSource: CanvasImageSource | null = null;
      let srcW = 1280;
      let srcH = 720;

      if (asset.kind === 'video') {
        const vEl = videoElementsRef.current.get(asset.id);
        if (vEl) {
          const key = `video:${asset.id}`;
          const sync = computeMediaSyncAction({
            isPlaying: isPlayingNow,
            isSeeking: vEl.seeking,
            readyState: vEl.readyState,
            currentMediaTime: vEl.currentTime || 0,
            targetMediaTime: localTime,
            mediaDuration: Number.isFinite(vEl.duration) ? vEl.duration : 0,
            lastHardSeekAtMs: lastHardSeekAtRef.current.get(key) || 0,
            nowMs,
          });
          if (sync.action === 'seek' && sync.seekTo !== undefined) {
            lastHardSeekAtRef.current.set(key, nowMs);
            try {
              vEl.currentTime = sync.seekTo;
            } catch {
              // Ignore seek before metadata
            }
          }
          if (isPlayingNow && Math.abs(vEl.playbackRate - sync.playbackRate) > 0.005) {
            vEl.playbackRate = sync.playbackRate;
          }

          const origMul =
            frame.audioClips.length > 0
              ? curOrigMix === 'bisukan'
                ? 0
                : curOrigMix === 'kecil'
                  ? 0.15
                  : 0.65
              : 1.0;
          const vol = clip.muted ? 0 : Math.max(0, Math.min(1, clip.volume * origMul));
          vEl.muted = vol === 0;
          vEl.volume = vol;

          if (isPlayingNow && vEl.paused && !vEl.seeking) {
            const lastAttempt = lastPlayAttemptAtRef.current.get(key) || 0;
            if (nowMs - lastAttempt > 250) {
              lastPlayAttemptAtRef.current.set(key, nowMs);
              vEl.play().catch(() => {});
            }
          }
          if (vEl.readyState >= 2 && vEl.videoWidth > 0) {
            mediaSource = vEl;
            srcW = vEl.videoWidth;
            srcH = vEl.videoHeight;
          }
        }
      } else if (asset.kind === 'image') {
        const imgEl = imageElementsRef.current.get(asset.id);
        if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
          mediaSource = imgEl;
          srcW = imgEl.naturalWidth;
          srcH = imgEl.naturalHeight;
        }
      }

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      if (clipWidthFraction < 1) {
        ctx.beginPath();
        ctx.rect(0, 0, w * clipWidthFraction, h);
        ctx.clip();
      }
      ctx.translate(offsetX + w / 2, h / 2);
      ctx.scale(scaleMul, scaleMul);
      ctx.translate(-w / 2, -h / 2);

      const effectiveCrop: CropTransform = { ...clip.crop, aspect: curAspect };
      ctx.filter = buildCssFilterString(clip.filters);

      if (mediaSource) {
        if (effectiveCrop.aspect === 'original' && (effectiveCrop.zoom || 1) <= 1.001) {
          const scale = Math.min(w / srcW, h / srcH);
          const dw = srcW * scale;
          const dh = srcH * scale;
          ctx.drawImage(mediaSource, (w - dw) / 2, (h - dh) / 2, dw, dh);
        } else if (effectiveCrop.mode === 'fit') {
          ctx.save();
          ctx.filter = `${buildCssFilterString(clip.filters) === 'none' ? '' : buildCssFilterString(clip.filters)} blur(14px) brightness(0.75)`.trim();
          const bgRect = computeCropViewport(srcW, srcH, w, h, {
            ...effectiveCrop,
            mode: 'crop',
            zoom: 1,
          });
          ctx.drawImage(mediaSource, bgRect.sx, bgRect.sy, bgRect.sw, bgRect.sh, 0, 0, w, h);
          ctx.restore();

          const scale = Math.min(w / srcW, h / srcH);
          const dw = srcW * scale;
          const dh = srcH * scale;
          ctx.drawImage(mediaSource, (w - dw) / 2, (h - dh) / 2, dw, dh);
        } else {
          const vp = computeCropViewport(srcW, srcH, w, h, effectiveCrop);
          ctx.drawImage(mediaSource, vp.sx, vp.sy, vp.sw, vp.sh, 0, 0, w, h);
        }
      } else {
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, '#0f172a');
        grad.addColorStop(0.55, '#134e4a');
        grad.addColorStop(1, '#0c4a6e');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        ctx.filter = 'none';
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.font = '600 18px Poppins, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(clip.name, w / 2, h / 2 - 8);
        ctx.fillStyle = 'rgba(17,214,206,0.9)';
        ctx.font = '500 13px JetBrains Mono, monospace';
        ctx.fillText(formatTimecode(currentPlayhead), w / 2, h / 2 + 18);
      }

      if (clip.filters.vignette > 0.02) {
        ctx.filter = 'none';
        const rad = ctx.createRadialGradient(
          w / 2,
          h / 2,
          Math.min(w, h) * 0.25,
          w / 2,
          h / 2,
          Math.max(w, h) * 0.72
        );
        rad.addColorStop(0, 'rgba(0,0,0,0)');
        rad.addColorStop(1, `rgba(0,0,0,${(clip.filters.vignette * 0.78).toFixed(2)})`);
        ctx.fillStyle = rad;
        ctx.fillRect(0, 0, w, h);
      }

      ctx.restore();
    };

    if (active) {
      const p = frame.transitionProgress;
      if (outgoing && p < 1) {
        drawClipVisual(outgoing, 1);
      }

      const tType = active.transitionIn;
      if (p < 1 && tType !== 'none') {
        if (tType === 'fade' || tType === 'crossfade') {
          drawClipVisual(active, p);
        } else if (tType === 'slide-left') {
          drawClipVisual(active, 1, w * (1 - p));
        } else if (tType === 'slide-right') {
          drawClipVisual(active, 1, -w * (1 - p));
        } else if (tType === 'wipe') {
          drawClipVisual(active, 1, 0, 1, p);
        } else if (tType === 'zoom') {
          drawClipVisual(active, p, 0, 0.75 + 0.25 * p);
        } else {
          drawClipVisual(active, 1);
        }
      } else {
        drawClipVisual(active, 1);
      }
    } else {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 14px Plus Jakarta Sans, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Tidak ada klip pada posisi playhead', w / 2, h / 2);
    }

    // Pictures on the G1 track sit above the video but below the text.
    overlayBoxesRef.current.clear();
    for (const overlay of curOverlays) {
      if (
        currentPlayhead < overlay.timelineStart ||
        currentPlayhead > overlay.timelineStart + overlay.duration
      ) {
        continue;
      }
      const image = imageElementsRef.current.get(overlay.assetId);
      if (!image || !image.complete || !image.naturalWidth) continue;
      const boxW = Math.max(8, Math.min(w * 2, overlay.width * w));
      const boxH = boxW * (image.naturalHeight / Math.max(1, image.naturalWidth));
      const cx = overlay.x * w;
      const cy = overlay.y * h;
      ctx.save();
      ctx.drawImage(image, cx - boxW / 2, cy - boxH / 2, boxW, boxH);
      ctx.restore();
      overlayBoxesRef.current.set(overlay.id, {
        x: cx - boxW / 2,
        y: cy - boxH / 2,
        width: boxW,
        height: boxH,
      });
    }

    // Selection frame + the bottom-right scale handle, in preview pixels.
    const selectedOverlayBox = curSelectedOverlayId
      ? overlayBoxesRef.current.get(curSelectedOverlayId)
      : null;
    if (selectedOverlayBox) {
      ctx.save();
      ctx.strokeStyle = 'rgba(17, 214, 206, 0.95)';
      ctx.lineWidth = Math.max(1.5, w * 0.0025);
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(
        selectedOverlayBox.x,
        selectedOverlayBox.y,
        selectedOverlayBox.width,
        selectedOverlayBox.height
      );
      ctx.setLineDash([]);
      const handle = Math.max(10, Math.min(w, h) * 0.022);
      const handleX = selectedOverlayBox.x + selectedOverlayBox.width - handle / 2;
      const handleY = selectedOverlayBox.y + selectedOverlayBox.height - handle / 2;
      ctx.fillStyle = '#11d6ce';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.fillRect(handleX, handleY, handle, handle);
      ctx.strokeRect(handleX, handleY, handle, handle);
      ctx.restore();
    }

    // Draw the active line of text (subtitles and hand-typed text alike), using
    // that line's own font, size, colour and position when it has any.
    const activeSegment =
      curSegments.find((seg) => currentPlayhead >= seg.start && currentPlayhead <= seg.end) || null;
    if (curSubCfg.enabled && activeSegment) {
      const sub = getActiveSubtitleState(
        [activeSegment],
        currentPlayhead,
        curSubCfg.style,
        curSubCfg.useTranslation
      );
      if (sub && sub.words.length > 0) {
        const look = resolveTextStyle(activeSegment.style, curSubCfg.pos);
        ctx.save();
        ctx.filter = 'none';
        const fontSize = Math.max(10, Math.round(look.size * Math.min(w, h)));
        ctx.font = `${look.italic ? 'italic ' : ''}${
          look.bold ? 800 : 500
        } ${fontSize}px ${look.fontCss}`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';

        const centerX = look.x * w;
        const yPos = look.y * h;

        const spaceWidth = ctx.measureText(' ').width;
        const wordMetrics = sub.words.map((wd) => ({
          word: wd.word,
          width: ctx.measureText(wd.word).width,
        }));
        const totalWidth =
          wordMetrics.reduce((acc, m) => acc + m.width, 0) +
          Math.max(0, wordMetrics.length - 1) * spaceWidth;

        const padX = Math.max(8, Math.round(fontSize * 0.32));
        const padY = Math.max(3, Math.round(fontSize * 0.2));
        const boxLeft = centerX - totalWidth / 2 - padX;
        const boxTop = yPos - fontSize / 2 - padY;
        const boxWidth = totalWidth + padX * 2;
        const boxHeight = fontSize + padY * 2;

        if (look.background) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.68)';
          ctx.beginPath();
          ctx.roundRect(boxLeft, boxTop, boxWidth, boxHeight, Math.max(4, fontSize * 0.22));
          ctx.fill();
        }

        let cursorX = centerX - totalWidth / 2;
        wordMetrics.forEach((m, idx) => {
          const isHighlight = curSubCfg.style === 'dinamis' && idx === sub.activeWordIndex;
          ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.08));
          ctx.strokeStyle = 'rgba(0,0,0,0.85)';
          ctx.strokeText(m.word, cursorX, yPos);
          ctx.fillStyle = isHighlight ? curSubCfg.highlightColor : look.color;
          ctx.fillText(m.word, cursorX, yPos);
          cursorX += m.width + spaceWidth;
        });
        ctx.restore();

        // A dashed amber frame marks the line the user is editing, so it is
        // obvious that the text on the preview can be dragged.
        if (curSelectedSegmentId === activeSegment.id) {
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.95)';
          ctx.lineWidth = Math.max(1.5, fontSize * 0.035);
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(boxLeft - 3, boxTop - 3, boxWidth + 6, boxHeight + 6);
          ctx.restore();
        }

        textBoxRef.current = {
          x: boxLeft,
          y: boxTop,
          width: boxWidth,
          height: boxHeight,
          segmentId: activeSegment.id,
        };
      } else {
        textBoxRef.current = null;
      }
    } else {
      textBoxRef.current = null;
    }

    // Draw interactive drag-crop selection box or focal crosshair if crop guide enabled
    const dragBox = dragSelectionRef.current;
    if (dragBox && (Math.abs(dragBox.x2 - dragBox.x1) >= 0.02 || Math.abs(dragBox.y2 - dragBox.y1) >= 0.02)) {
      const rx = Math.min(dragBox.x1, dragBox.x2) * w;
      const ry = Math.min(dragBox.y1, dragBox.y2) * h;
      const rw = Math.max(8, Math.abs(dragBox.x2 - dragBox.x1) * w);
      const rh = Math.max(8, Math.abs(dragBox.y2 - dragBox.y1) * h);
      const boxFrac = Math.max(Math.abs(dragBox.x2 - dragBox.x1), Math.abs(dragBox.y2 - dragBox.y1));
      const estZoom = Math.max(
        1,
        Math.min(MAX_CROP_ZOOM, (dragBox.currentCrop.zoom || 1) / Math.max(0.18, boxFrac))
      );

      ctx.save();
      ctx.fillStyle = 'rgba(2, 6, 23, 0.56)';
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.rect(rx, ry, rw, rh);
      ctx.fill('evenodd');

      ctx.strokeStyle = '#11d6ce';
      ctx.lineWidth = 2;
      ctx.strokeRect(rx, ry, rw, rh);

      // Corner brackets
      const bLen = Math.min(14, rw * 0.25, rh * 0.25);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(rx, ry + bLen); ctx.lineTo(rx, ry); ctx.lineTo(rx + bLen, ry);
      ctx.moveTo(rx + rw - bLen, ry); ctx.lineTo(rx + rw, ry); ctx.lineTo(rx + rw, ry + bLen);
      ctx.moveTo(rx, ry + rh - bLen); ctx.lineTo(rx, ry + rh); ctx.lineTo(rx + bLen, ry + rh);
      ctx.moveTo(rx + rw - bLen, ry + rh); ctx.lineTo(rx + rw, ry + rh); ctx.lineTo(rx + rw, ry + rh - bLen);
      ctx.stroke();

      // Live zoom badge
      const label = `Crop ${estZoom.toFixed(2)}x`;
      ctx.font = '700 11px JetBrains Mono, monospace';
      const tw = ctx.measureText(label).width + 12;
      const labelY = ry > 24 ? ry - 22 : ry + 6;
      ctx.fillStyle = '#11d6ce';
      ctx.beginPath();
      ctx.roundRect(rx, labelY, tw, 18, 4);
      ctx.fill();
      ctx.fillStyle = '#06202a';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, rx + 6, labelY + 9);
      ctx.restore();
    } else if (curCropGuide && active && active.crop.mode === 'crop') {
      const fx = active.crop.fokus_x * w;
      const fy = active.crop.fokus_y * h;
      ctx.save();
      ctx.strokeStyle = 'rgba(17, 214, 206, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(fx, fy, 10, 0, Math.PI * 2);
      ctx.moveTo(fx - 15, fy);
      ctx.lineTo(fx + 15, fy);
      ctx.moveTo(fx, fy - 15);
      ctx.lineTo(fx, fy + 15);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }, []);

  // Draw on static edits/scrubs while paused
  useEffect(() => {
    if (playing) return;
    syncAndDrawAtTime(livePlayheadRef.current, false, performance.now());
  }, [
    playing,
    playhead,
    seekVersion,
    clips,
    assetMap,
    segments,
    overlays,
    aspect,
    subtitleConfig,
    originalAudioMix,
    cropGuideActive,
    canvasDim,
    mediaTick,
    selectedSegmentId,
    selectedOverlayId,
    livePlayheadRef,
    syncAndDrawAtTime,
  ]);

  // Smooth 60fps Canvas & Master Clock loop during active playback without 60Hz App re-renders
  useEffect(() => {
    if (!playing) return;

    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSyncTs = 0;

    // Prime initial media frame before loop ticks
    syncAndDrawAtTime(livePlayheadRef.current, true, lastTs);

    const tick = (now: number) => {
      if (!playingRef.current) return;
      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      const cur = stateRef.current;
      const frame = findActiveClipsAtTime(cur.clips, livePlayheadRef.current);
      const activeClip = frame.videoClip;
      const activeAsset = activeClip ? cur.assetMap.get(activeClip.assetId) : undefined;
      const activeVideoEl =
        activeAsset?.kind === 'video'
          ? videoElementsRef.current.get(activeAsset.id)
          : undefined;

      const clock = resolveMasterClockTime({
        playing: true,
        activeVideoClip: activeAsset?.kind === 'video' ? activeClip : null,
        hasTransitionOverlap: Boolean(frame.outgoingClip && frame.transitionProgress < 1),
        activeVideoCurrentTime: activeVideoEl?.currentTime || 0,
        activeVideoReadyState: activeVideoEl?.readyState || 0,
        activeVideoPaused: activeVideoEl?.paused ?? true,
        activeVideoSeeking: activeVideoEl?.seeking ?? false,
        activeVideoEnded: activeVideoEl?.ended ?? false,
        prevTimelineTime: livePlayheadRef.current,
        elapsedWallSec: dt,
        maxDuration: cur.duration,
      });

      if (clock.reachedEnd) {
        videoElementsRef.current.forEach((v) => v.pause());
        audioElementsRef.current.forEach((a) => a.pause());
        cur.onPlaybackEnded();
        return;
      }

      livePlayheadRef.current = clock.nextTime;
      syncAndDrawAtTime(clock.nextTime, true, now);

      if (timecodeRef.current) {
        timecodeRef.current.textContent = formatTimecode(clock.nextTime);
      }

      // Sync React UI (Timeline needle) at ~15fps so main thread never bottlenecks media playback
      if (now - lastUiSyncTs >= 65) {
        lastUiSyncTs = now;
        cur.onSyncPlayheadUi(Number(clock.nextTime.toFixed(2)));
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, livePlayheadRef, syncAndDrawAtTime]);

  const getNormalizedCanvasPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { nx: 0.5, ny: 0.5 };
    const rect = canvas.getBoundingClientRect();
    return {
      nx: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
      ny: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  /** Pointer position in canvas backing-store pixels, where text boxes are measured. */
  const getCanvasPixelPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  /** The drawn text box under the pointer, padded so a small line is still grabbable. */
  const textBoxAt = (point: { x: number; y: number }) => {
    const box = textBoxRef.current;
    if (!box) return null;
    const pad = 8;
    const inside =
      point.x >= box.x - pad &&
      point.x <= box.x + box.width + pad &&
      point.y >= box.y - pad &&
      point.y <= box.y + box.height + pad;
    return inside ? box : null;
  };

  /** Topmost picture under the pointer (last drawn wins). */
  const overlayBoxAt = (point: { x: number; y: number }) => {
    const entries = Array.from(overlayBoxesRef.current.entries());
    for (let i = entries.length - 1; i >= 0; i--) {
      const [id, box] = entries[i];
      if (
        point.x >= box.x &&
        point.x <= box.x + box.width &&
        point.y >= box.y &&
        point.y <= box.y + box.height
      ) {
        return { id, box };
      }
    }
    return null;
  };

  const overlayResizeHandleAt = (point: { x: number; y: number }) => {
    const canvas = canvasRef.current;
    if (!canvas || !selectedOverlayId) return null;
    const box = overlayBoxesRef.current.get(selectedOverlayId);
    if (!box) return null;
    const radius = Math.max(12, Math.min(canvas.width, canvas.height) * 0.035);
    const dx = point.x - (box.x + box.width);
    const dy = point.y - (box.y + box.height);
    return Math.hypot(dx, dy) <= radius ? { overlayId: selectedOverlayId, box } : null;
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const point = getCanvasPixelPos(e);

    // Text first: grabbing a visible line moves that line, not the crop.
    const hitText = textBoxAt(point);
    if (hitText) {
      const segment = segments.find((seg) => seg.id === hitText.segmentId);
      if (segment) {
        const look = resolveTextStyle(segment.style, subtitleConfig.pos);
        textDragRef.current = {
          segmentId: segment.id,
          pointerId: e.pointerId,
          startX: point.x,
          startY: point.y,
          originX: look.x,
          originY: look.y,
        };
        onSelectSegment(segment.id);
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // ignore synthetic pointer events without an active pointerId
        }
        return;
      }
    }

    // Then pictures: the selected one's scale corner, or any picture's body.
    const resizeHit = overlayResizeHandleAt(point);
    const overlayHit = resizeHit
      ? { id: resizeHit.overlayId, box: resizeHit.box }
      : overlayBoxAt(point);
    if (overlayHit) {
      const overlay = overlays.find((item) => item.id === overlayHit.id);
      if (overlay) {
        const box = overlayHit.box;
        const centerX = box.x + box.width / 2;
        const centerY = box.y + box.height / 2;
        overlayDragRef.current = {
          overlayId: overlay.id,
          pointerId: e.pointerId,
          mode: resizeHit ? 'resize' : 'move',
          startX: point.x,
          startY: point.y,
          originX: overlay.x,
          originY: overlay.y,
          originWidth: overlay.width,
          centerX,
          centerY,
          startDistance: Math.max(1, Math.hypot(point.x - centerX, point.y - centerY)),
        };
        onSelectOverlay(overlay.id);
        setOverOverlay(resizeHit ? 'resize' : 'move');
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // ignore synthetic pointer events without an active pointerId
        }
        return;
      }
    }

    if (!cropGuideActive) return;
    const frame = findActiveClipsAtTime(clips, livePlayheadRef.current);
    const selectedVideo = clips.find((c) => c.id === selectedClipId && c.track === 'video') || null;
    const targetClip = frame.videoClip || selectedVideo;
    if (!targetClip) return;

    const asset = assetMap.get(targetClip.assetId);
    const vEl = asset?.kind === 'video' ? videoElementsRef.current.get(asset.id) : undefined;
    const imgEl = asset?.kind === 'image' ? imageElementsRef.current.get(asset.id) : undefined;
    const srcW = vEl?.videoWidth || imgEl?.naturalWidth || asset?.width || 1280;
    const srcH = vEl?.videoHeight || imgEl?.naturalHeight || asset?.height || 720;

    const { nx, ny } = getNormalizedCanvasPos(e);
    dragSelectionRef.current = {
      clipId: targetClip.id,
      srcW,
      srcH,
      currentCrop: { ...targetClip.crop, aspect },
      x1: nx,
      y1: ny,
      x2: nx,
      y2: ny,
    };
    onSelectClip(targetClip.id);
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events without active pointerId
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const textDrag = textDragRef.current;
    if (textDrag) {
      if (!canvas) return;
      const point = getCanvasPixelPos(e);
      const x = Math.min(0.98, Math.max(0.02, textDrag.originX + (point.x - textDrag.startX) / Math.max(1, canvas.width)));
      const y = Math.min(0.98, Math.max(0.02, textDrag.originY + (point.y - textDrag.startY) / Math.max(1, canvas.height)));
      onUpdateSegmentStyle(textDrag.segmentId, { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) });
      return;
    }

    const overlayDrag = overlayDragRef.current;
    if (overlayDrag) {
      if (!canvas) return;
      const point = getCanvasPixelPos(e);
      if (overlayDrag.mode === 'move') {
        const x = Math.min(0.98, Math.max(0.02, overlayDrag.originX + (point.x - overlayDrag.startX) / Math.max(1, canvas.width)));
        const y = Math.min(0.98, Math.max(0.02, overlayDrag.originY + (point.y - overlayDrag.startY) / Math.max(1, canvas.height)));
        onUpdateOverlay(overlayDrag.overlayId, { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) });
      } else {
        const distance = Math.hypot(point.x - overlayDrag.centerX, point.y - overlayDrag.centerY);
        const width = Math.min(
          1.5,
          Math.max(0.05, overlayDrag.originWidth * (distance / overlayDrag.startDistance))
        );
        onUpdateOverlay(overlayDrag.overlayId, { width: Number(width.toFixed(3)) });
      }
      return;
    }

    if (!dragSelectionRef.current) {
      const point = getCanvasPixelPos(e);
      if (overlayResizeHandleAt(point)) {
        setOverOverlay('resize');
        setOverText(false);
        return;
      }
      const isOverText = Boolean(textBoxAt(point));
      setOverText(isOverText);
      setOverOverlay(isOverText ? null : overlayBoxAt(point) ? 'move' : null);
      return;
    }
    const { nx, ny } = getNormalizedCanvasPos(e);
    dragSelectionRef.current.x2 = nx;
    dragSelectionRef.current.y2 = ny;
    if (!playingRef.current) {
      syncAndDrawAtTime(livePlayheadRef.current, false, performance.now());
    }
  };

  const finalizeCanvasDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;

    if (textDragRef.current) {
      textDragRef.current = null;
      try {
        if (canvas?.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      return;
    }

    if (overlayDragRef.current) {
      overlayDragRef.current = null;
      try {
        if (canvas?.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      return;
    }

    const drag = dragSelectionRef.current;
    if (!drag) return;
    const { nx, ny } = getNormalizedCanvasPos(e);
    dragSelectionRef.current = null;

    if (canvas) {
      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }

    const nextCrop = computeCropFromCanvasDrag({
      srcW: drag.srcW,
      srcH: drag.srcH,
      canvasW: canvas?.width || canvasDim.width,
      canvasH: canvas?.height || canvasDim.height,
      currentCrop: drag.currentCrop,
      x1Norm: drag.x1,
      y1Norm: drag.y1,
      x2Norm: nx,
      y2Norm: ny,
    });
    onUpdateClipCrop(drag.clipId, nextCrop);
    if (!playingRef.current) {
      syncAndDrawAtTime(livePlayheadRef.current, false, performance.now());
    }
  };

  return (
    <section className="flex h-full min-h-0 flex-col bg-[#f1f3f8] dark:bg-[#0b1120]">
      {/* Canvas Stage */}
      <div className="relative flex flex-1 min-h-0 items-center justify-center p-4 overflow-hidden">
        <div className="relative flex max-h-full max-w-full items-center justify-center rounded-xl border border-[#e4e7ee] bg-[#090d16] shadow-lg overflow-hidden dark:border-slate-800">
          <canvas
            ref={canvasRef}
            data-testid="studio-canvas"
            width={canvasDim.width}
            height={canvasDim.height}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={finalizeCanvasDrag}
            onPointerCancel={finalizeCanvasDrag}
            title={
              overOverlay === 'resize'
                ? 'Tarik sudut untuk mengubah ukuran gambar'
                : overText || overOverlay === 'move'
                  ? 'Seret untuk memindahkan teks/gambar di video'
                  : cropGuideActive
                    ? 'Seret kotak pada video untuk crop & zoom area, atau klik untuk menggeser titik fokus'
                    : undefined
            }
            className={`max-h-[39vh] max-w-full object-contain touch-none ${
              overOverlay === 'resize'
                ? 'cursor-nwse-resize'
                : overText || overOverlay === 'move'
                  ? 'cursor-move'
                  : cropGuideActive
                    ? 'cursor-crosshair'
                    : 'cursor-default'
            }`}
          />
        </div>
      </div>

      {/* Transport & Aspect Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e4e7ee] bg-white px-4 py-2.5 dark:border-[#1f2937] dark:bg-[#111827]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSeek(Math.max(0, livePlayheadRef.current - 1))}
            aria-label="Mundur 1 detik"
            className="grid h-8 w-8 place-items-center rounded-lg border border-[#e4e7ee] bg-[#f8fafc] text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={playing ? 'Jeda pratinjau' : 'Putar pratinjau'}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-3.5 text-xs font-bold text-white shadow-xs hover:brightness-105"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{playing ? 'Jeda' : 'Putar'}</span>
          </button>

          <button
            type="button"
            onClick={() => onSeek(Math.min(duration, livePlayheadRef.current + 1))}
            aria-label="Maju 1 detik"
            className="grid h-8 w-8 place-items-center rounded-lg border border-[#e4e7ee] bg-[#f8fafc] text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>

          <span className="font-mono-num ml-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <span ref={timecodeRef} data-testid="studio-timecode">
              {formatTimecode(playhead)}
            </span>{' '}
            <span className="font-normal text-slate-400">/ {formatTimecode(duration)}</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Quick Aspect Selector */}
          <div className="flex rounded-lg border border-[#e4e7ee] bg-[#f8fafc] p-0.5 dark:border-slate-700 dark:bg-slate-900">
            {(
              [
                { id: 'portrait', label: '9:16' },
                { id: 'landscape', label: '16:9' },
                { id: 'square', label: '1:1' },
                { id: 'original', label: 'Asli' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeAspect(opt.id)}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  aspect === opt.id
                    ? 'bg-white text-[#0da898] shadow-xs dark:bg-slate-800 dark:text-[#2dd4bf]'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setCropGuideActive((v) => !v)}
            aria-label="Panduan titik fokus crop"
            title="Klik/seret pada kanvas untuk menggeser fokus crop"
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold ${
              cropGuideActive
                ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                : 'border-[#e4e7ee] bg-[#f8fafc] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Fokus</span>
          </button>

          <button
            type="button"
            onClick={onToggleSubtitles}
            aria-label="Aktifkan atau sembunyikan subtitle"
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold ${
              subtitleConfig.enabled
                ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                : 'border-[#e4e7ee] bg-[#f8fafc] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <Subtitles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Subtitle</span>
          </button>
        </div>
      </div>
    </section>
  );
};
