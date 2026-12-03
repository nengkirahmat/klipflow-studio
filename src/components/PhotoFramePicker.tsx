import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Loader2 } from 'lucide-react';
import type { MediaAsset } from '../types/studio';
import { apiFetch, readJsonBody } from '../services/apiClient';

interface PhotoFramePickerProps {
  videoAssets: MediaAsset[];
  /** The grabbed still, already stored as an asset by the server. */
  onGrabbed: (asset: MediaAsset) => void;
  onError: (message: string) => void;
  onStatus: (message: string) => void;
  disabled?: boolean;
}

/**
 * Grabs a still from a video to use as a cover.
 *
 * The frame is previewed locally before anything is sent anywhere: the browser
 * can seek a video and paint it to a canvas for free, so the user sees exactly
 * what they are about to grab. Only the "Ambil Frame" click goes to the server,
 * which re-extracts the frame with FFmpeg at full resolution and stores it as an
 * asset — worth the round trip, because a video element paints at display size
 * and would produce a soft cover.
 */
export const PhotoFramePicker: React.FC<PhotoFramePickerProps> = ({
  videoAssets,
  onGrabbed,
  onError,
  onStatus,
  disabled,
}) => {
  const [videoId, setVideoId] = useState<string>(videoAssets[0]?.id || '');
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [ready, setReady] = useState(false);
  const [grabbing, setGrabbing] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const video = videoAssets.find((a) => a.id === videoId) || videoAssets[0] || null;

  useEffect(() => {
    if (videoAssets.length === 0) return;
    if (!videoAssets.some((a) => a.id === videoId)) {
      setVideoId(videoAssets[0].id);
      setTime(0);
      setReady(false);
    }
  }, [videoAssets, videoId]);

  /** Paints the frame the video element is currently parked on. */
  const drawPreview = useCallback(() => {
    const element = videoRef.current;
    const canvas = canvasRef.current;
    if (!element || !canvas || !element.videoWidth) return;
    const maxWidth = 520;
    const scale = Math.min(1, maxWidth / element.videoWidth);
    canvas.width = Math.max(1, Math.round(element.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(element.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(element, 0, 0, canvas.width, canvas.height);
  }, []);

  // Seeking on every slider tick would thrash the decoder; the browser
  // coalesces this well enough at 0.1s steps, and `seeked` paints when it lands.
  useEffect(() => {
    const element = videoRef.current;
    if (!element || !ready) return;
    const limit = Math.max(0, (element.duration || 0) - 0.05);
    const target = Math.min(Math.max(0, time), limit);
    if (Math.abs(element.currentTime - target) < 0.015) return;
    element.currentTime = target;
  }, [time, ready]);

  const handleGrab = async () => {
    if (!video) {
      onError('Belum ada video di Pustaka Media untuk diambil frame-nya.');
      return;
    }
    setGrabbing(true);
    try {
      const res = await apiFetch('/api/ai/image/frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaUrl: video.url, time }),
      });
      const data = await readJsonBody(res);
      if (!res.ok || !data?.asset) {
        throw new Error(data?.error || `Gagal mengambil frame (HTTP ${res.status}).`);
      }
      onGrabbed(data.asset as MediaAsset);
      onStatus(`Frame pada ${Number(data.time ?? time).toFixed(2)} dtk siap diedit.`);
    } catch (err: any) {
      onError(err?.message || 'Gagal mengambil frame dari video.');
    } finally {
      setGrabbing(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-dashed border-[#e4e7ee] p-2 dark:border-slate-700">
      <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
        <ImageIcon className="h-3.5 w-3.5" /> Cover dari Video
      </h4>

      {videoAssets.length === 0 ? (
        <p className="text-[11px] text-slate-500">Belum ada video di Pustaka Media.</p>
      ) : (
        <>
          <select
            value={videoId}
            onChange={(e) => {
              setVideoId(e.target.value);
              setTime(0);
              setReady(false);
            }}
            className="w-full rounded-lg border border-[#e4e7ee] bg-white px-2 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {videoAssets.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.name}
              </option>
            ))}
          </select>

          {/* The video element stays mounted but out of sight: it is the frame source. */}
          <video
            key={video?.id}
            ref={videoRef}
            src={video?.url}
            preload="auto"
            muted
            playsInline
            className="hidden"
            onLoadedMetadata={(e) => {
              const element = e.currentTarget;
              setDuration(Number(element.duration) || video?.duration || 0);
              setReady(true);
              element.currentTime = Math.min(time, Math.max(0, element.duration - 0.05));
            }}
            onSeeked={drawPreview}
            onLoadedData={drawPreview}
          />

          <div className="overflow-hidden rounded-lg border border-[#e4e7ee] bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#ffffff_0%_50%)] bg-[length:16px_16px] dark:border-slate-700">
            <canvas ref={canvasRef} className="block h-auto w-full" />
            {!ready && (
              <p className="px-2 py-6 text-center text-[11px] text-slate-500">
                Memuat pratinjau frame…
              </p>
            )}
          </div>

          <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
            <input
              type="range"
              min={0}
              max={Math.max(0.1, duration || video?.duration || 1)}
              step={0.1}
              value={time}
              onChange={(e) => setTime(Number(e.target.value))}
              className="flex-1 accent-[#11d6ce]"
            />
            <span className="w-14 shrink-0 tabular-nums">{time.toFixed(1)}s</span>
          </label>

          <button
            type="button"
            onClick={() => void handleGrab()}
            disabled={grabbing || disabled}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {grabbing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ImageIcon className="h-3.5 w-3.5" />
            )}
            Ambil Frame Ini (HD)
          </button>
          <p className="text-[10px] leading-relaxed text-slate-400">
            Pratinjau di atas berasal dari pemutar di browser. Tombol Ambil memakai FFmpeg di
            server agar hasilnya beresolusi penuh. Tidak memakai kuota AI.
          </p>
        </>
      )}
    </div>
  );
};
