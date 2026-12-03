import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Repeat, RotateCcw, X } from 'lucide-react';
import type { MediaAsset, ViralMoment } from '../types/studio';
import { formatTimecode } from '../utils/timecode';
import {
  buildMomentPreviewCrop,
  clampMomentPreviewRange,
  computeMomentPreviewFrame,
  hasMomentPreviewReachedEnd,
  momentPreviewProgress,
  resolveMomentPreviewAspect,
} from '../utils/momentPreview';
import type { MomentPreviewPreset } from '../utils/momentPreview';

interface MomentPreviewModalProps {
  moment: ViralMoment | null;
  sourceAsset: MediaAsset | null;
  onClose: () => void;
}

/**
 * Plays a chosen `Momen AI` result straight from the source video, so a moment
 * can be judged before it is loaded into the timeline. Playback is confined to
 * the moment's own start/end and framed with the same 9:16 focus crop the clip
 * gets on the timeline.
 */
export const MomentPreviewModal: React.FC<MomentPreviewModalProps> = ({
  moment,
  sourceAsset,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [preset, setPreset] = useState<MomentPreviewPreset>('portrait');
  const [srcSize, setSrcSize] = useState({ w: 0, h: 0 });
  const [errorMsg, setErrorMsg] = useState('');

  const openKey = moment && sourceAsset ? `${moment.id}:${sourceAsset.id}` : null;
  const sourceAssetId = sourceAsset?.id ?? null;
  const lastAssetIdRef = useRef<string | null>(null);
  const range = useMemo(
    () =>
      clampMomentPreviewRange(
        moment?.start ?? 0,
        moment?.end ?? 0,
        sourceAsset?.duration ?? 0
      ),
    [moment?.start, moment?.end, sourceAsset?.duration]
  );

  // Refs keep the 60fps transport loop free of re-renders and stale closures.
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const loopRef = useRef(loop);
  loopRef.current = loop;

  const crop = useMemo(() => buildMomentPreviewCrop(moment), [moment]);
  const aspect = useMemo(
    () => resolveMomentPreviewAspect(preset, srcSize.w, srcSize.h),
    [preset, srcSize.w, srcSize.h]
  );
  const frame = useMemo(
    () => computeMomentPreviewFrame(srcSize.w, srcSize.h, preset, crop),
    [srcSize.w, srcSize.h, preset, crop]
  );

  const paintTransport = useCallback((time: number) => {
    const progress = momentPreviewProgress(time, rangeRef.current);
    if (progressRef.current) {
      progressRef.current.style.width = `${(progress * 100).toFixed(2)}%`;
    }
    if (timecodeRef.current) {
      timecodeRef.current.textContent = formatTimecode(time);
    }
  }, []);

  const seekTo = useCallback(
    (time: number) => {
      const video = videoRef.current;
      if (!video) return;
      try {
        video.currentTime = time;
      } catch {
        // Metadata is not available yet; the browser ignores the seek.
      }
      paintTransport(time);
    },
    [paintTransport]
  );

  const playFrom = useCallback(
    (time: number) => {
      const video = videoRef.current;
      if (!video) return;
      const begin = () => {
        const el = videoRef.current;
        if (!el) return;
        seekTo(time);
        el.play()
          .then(() => setPlaying(true))
          .catch(() => setPlaying(false));
      };
      if (video.readyState >= 1) begin();
      else video.addEventListener('loadedmetadata', begin, { once: true });
    },
    [seekTo]
  );

  // Open (and close) the player: jump to the moment's first frame and start it.
  useEffect(() => {
    if (!openKey) return;
    setPreset('portrait');
    setErrorMsg('');
    // The <video> element is reused across moments of the same source, so its
    // decoded size only has to be re-read when the source itself changes.
    if (lastAssetIdRef.current !== sourceAssetId) {
      lastAssetIdRef.current = sourceAssetId;
      const el = videoRef.current;
      const decoded = el && el.readyState >= 1 ? { w: el.videoWidth, h: el.videoHeight } : null;
      setSrcSize(decoded && decoded.w > 0 ? decoded : { w: 0, h: 0 });
    }
    playFrom(rangeRef.current.start);

    return () => {
      const el = videoRef.current;
      if (el) el.pause();
    };
  }, [openKey, sourceAssetId, playFrom]);

  // Escape closes, and focus moves into the dialog for keyboard users.
  useEffect(() => {
    if (!openKey) return;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openKey, onClose]);

  // Transport loop: clamp playback to the moment and refresh the scrub bar.
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    const tick = () => {
      const video = videoRef.current;
      if (video) {
        paintTransport(video.currentTime);
        if (hasMomentPreviewReachedEnd(video.currentTime, rangeRef.current)) {
          if (loopRef.current) {
            seekTo(rangeRef.current.start);
            video.play().catch(() => {});
          } else {
            video.pause();
            setPlaying(false);
            return;
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, paintTransport, seekTo]);

  if (!moment || !sourceAsset || !openKey) return null;

  const duration = Math.max(0.1, range.end - range.start);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (playing) {
      video.pause();
      setPlaying(false);
      return;
    }
    const { start, end } = rangeRef.current;
    if (video.currentTime < start - 0.05 || video.currentTime >= end - 0.06) {
      seekTo(start);
    }
    video
      .play()
      .then(() => setPlaying(true))
      .catch(() => setPlaying(false));
  };

  const handleScrub = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = Math.max(
      0,
      Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width))
    );
    seekTo(range.start + fraction * duration);
  };

  const handleEnded = () => {
    const video = videoRef.current;
    if (!video) return;
    if (loopRef.current) {
      seekTo(rangeRef.current.start);
      video.play().catch(() => setPlaying(false));
      return;
    }
    setPlaying(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau momen ${moment.title}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#e4e7ee] bg-white shadow-2xl dark:border-slate-800 dark:bg-[#111827]">
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#e4e7ee] p-4 dark:border-slate-800">
          <div className="min-w-0">
            <p className="font-mono-num text-[11px] font-semibold text-[#0da898] dark:text-[#2dd4bf]">
              Pratinjau Momen · Skor {moment.score.toFixed(1)}/10 ·{' '}
              {formatTimecode(range.start)} – {formatTimecode(range.end)} ({duration.toFixed(1)}{' '}
              dtk)
            </p>
            <h3 className="mt-1 truncate font-display text-sm font-bold text-slate-900 dark:text-white">
              {moment.title}
            </h3>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {sourceAsset.name} · Crop fokus {moment.crop}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau momen"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Player stage */}
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#090d16] p-3">
          <div
            className="relative overflow-hidden rounded-xl bg-black"
            style={{
              aspectRatio: `${aspect.w} / ${aspect.h}`,
              width: `min(100%, calc(min(44vh, 440px) * ${aspect.w / aspect.h}))`,
            }}
          >
            <video
              ref={videoRef}
              src={sourceAsset.url}
              playsInline
              preload="metadata"
              data-testid="moment-preview-video"
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                setSrcSize({ w: el.videoWidth, h: el.videoHeight });
                seekTo(rangeRef.current.start);
              }}
              onEnded={handleEnded}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onError={() =>
                setErrorMsg('Video sumber tidak dapat dimuat untuk pratinjau momen ini.')
              }
              className="absolute max-w-none"
              style={{
                width: `${frame.widthPercent}%`,
                height: `${frame.heightPercent}%`,
                left: `${frame.leftPercent}%`,
                top: `${frame.topPercent}%`,
              }}
            />
          </div>
        </div>

        {/* Transport */}
        <div className="shrink-0 border-t border-[#e4e7ee] bg-white px-4 py-3 dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Jeda pratinjau momen' : 'Putar pratinjau momen'}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-3 text-xs font-bold text-white shadow-xs hover:brightness-105"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{playing ? 'Jeda' : 'Putar'}</span>
            </button>

            <button
              type="button"
              onClick={() => playFrom(rangeRef.current.start)}
              aria-label="Ulangi dari awal momen"
              title="Putar ulang dari awal momen"
              className="grid h-8 w-8 place-items-center rounded-lg border border-[#e4e7ee] bg-[#f8fafc] text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            <div
              onClick={handleScrub}
              title="Klik untuk melompat ke posisi lain di dalam momen"
              className="relative h-2 flex-1 cursor-pointer rounded-full bg-slate-200 dark:bg-slate-700"
            >
              <div
                ref={progressRef}
                className="h-full w-0 rounded-full bg-gradient-to-r from-[#11d6ce] to-[#04c8f6]"
              />
            </div>

            <span className="font-mono-num whitespace-nowrap text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              <span ref={timecodeRef}>{formatTimecode(range.start)}</span>
              <span className="font-normal text-slate-400"> / {formatTimecode(range.end)}</span>
            </span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <div className="flex rounded-lg border border-[#e4e7ee] bg-[#f8fafc] p-0.5 dark:border-slate-700 dark:bg-slate-900">
                {(
                  [
                    { id: 'portrait', label: '9:16' },
                    { id: 'original', label: 'Asli' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPreset(opt.id)}
                    aria-label={`Tampilkan pratinjau ${opt.label}`}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                      preset === opt.id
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
                onClick={() => setLoop((v) => !v)}
                aria-pressed={loop}
                aria-label="Putar momen berulang"
                className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold ${
                  loop
                    ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                    : 'border-[#e4e7ee] bg-[#f8fafc] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                <Repeat className="h-3 w-3" />
                <span>Ulangi</span>
              </button>
            </div>

            <span className="text-[11px] text-slate-400">
              Waktu ditampilkan mengikuti video sumber
            </span>
          </div>
        </div>

        {/* Why the AI picked it */}
        {(moment.hook || moment.alasan || moment.caption) && (
          <div className="studio-scroll max-h-24 shrink-0 space-y-2 overflow-y-auto border-t border-[#e4e7ee] bg-[#f8fafc] p-4 text-xs dark:border-slate-800 dark:bg-[#0f172a]">
            {moment.hook && (
              <p className="font-semibold text-slate-700 dark:text-slate-200">
                Hook: &ldquo;{moment.hook}&rdquo;
              </p>
            )}
            {moment.alasan && (
              <p className="leading-relaxed text-slate-500 dark:text-slate-400">{moment.alasan}</p>
            )}
            {moment.caption && (
              <p className="rounded-xl border border-[#e4e7ee] bg-white p-3 text-slate-600 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-300">
                {moment.caption}
              </p>
            )}
          </div>
        )}

        {errorMsg && (
          <p className="shrink-0 border-t border-red-200 bg-red-50 px-4 py-2 text-[11px] text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
            {errorMsg}
          </p>
        )}
      </div>
    </div>
  );
};
