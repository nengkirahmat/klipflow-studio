import React, { useMemo, useState } from 'react';
import { CloudUpload, Download, Film, Sliders } from 'lucide-react';
import type {
  AspectRatioMode,
  ExportResolution,
  ExportSettings,
  FitMode,
  ImageOverlay,
  MediaAsset,
  OriginalAudioMix,
  StudioSettings,
  TimelineClip,
  TranscriptSegment,
} from '../types/studio';
import { getResolutionSize, getTimelineDuration } from '../utils/timeline';
import { apiFetch, driveHeaders } from '../services/apiClient';
import { formatClock } from '../utils/timecode';

interface ExportViewProps {
  clips: TimelineClip[];
  assets: MediaAsset[];
  segments: TranscriptSegment[];
  /** Pictures on the G1 track, burnt in above the video and below the text. */
  overlays: ImageOverlay[];
  settings: StudioSettings;
  originalAudioMix: OriginalAudioMix;
  driveAccessToken: string | null;
  onOpenDrive: () => void;
  onUpdateExportSettings: (updater: (prev: ExportSettings) => ExportSettings) => void;
  onExportCompleted: (asset: MediaAsset) => void;
}

const RESOLUTIONS: Array<{ id: ExportResolution; label: string; desc: string }> = [
  { id: '720p', label: '720p HD', desc: 'Cepat & ringan' },
  { id: '1080p', label: '1080p Full HD', desc: 'Standar Reels / TikTok' },
  { id: '1440p', label: '1440p QHD', desc: 'Detail tajam' },
  { id: '2160p', label: '2160p 4K UHD', desc: 'Kualitas maksimal' },
];

export const ExportView: React.FC<ExportViewProps> = ({
  clips,
  assets,
  segments,
  overlays,
  settings,
  originalAudioMix,
  driveAccessToken,
  onOpenDrive,
  onUpdateExportSettings,
  onExportCompleted,
}) => {
  const exp = settings.exportDefaults;
  const [exporting, setExporting] = useState(false);
  const [uploadingDrive, setUploadingDrive] = useState(false);
  const [resultAsset, setResultAsset] = useState<MediaAsset | null>(null);
  const [driveLink, setDriveLink] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const videoClips = useMemo(
    () => clips.filter((c) => c.track === 'video').sort((a, b) => a.timelineStart - b.timelineStart),
    [clips]
  );
  const audioClips = useMemo(
    () => clips.filter((c) => c.track === 'audio').sort((a, b) => a.timelineStart - b.timelineStart),
    [clips]
  );
  const renderedHistory = useMemo(
    () => assets.filter((a) => a.source === 'rendered' && a.kind === 'video'),
    [assets]
  );
  const duration = useMemo(
    () =>
      Math.max(
        0,
        getTimelineDuration(clips),
        ...overlays.map((overlay) => overlay.timelineStart + overlay.duration)
      ),
    [clips, overlays]
  );
  const pixelSize = useMemo(
    () => getResolutionSize(exp.aspect, exp.resolution),
    [exp.aspect, exp.resolution]
  );

  const crfLabel =
    exp.crf <= 17
      ? 'Kualitas Master (Ukuran Besar)'
      : exp.crf <= 21
        ? 'Seimbang & Kompresi Efisien'
        : 'Hemat Ukuran File';

  const handleRunExport = async () => {
    if (videoClips.length === 0) {
      setErrorMsg('Timeline video masih kosong. Tambahkan minimal satu klip video terlebih dahulu.');
      return;
    }
    setExporting(true);
    setErrorMsg('');
    setDriveLink(null);
    try {
      const assetMap: Record<string, MediaAsset> = {};
      assets.forEach((a) => {
        assetMap[a.id] = a;
      });
      const res = await apiFetch('/api/export/timeline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoClips,
          audioClips,
          segments,
          imageOverlays: overlays,
          assetMap,
          exportSettings: exp,
          originalAudioMix,
          useTranslation: settings.subtitle.useTranslation,
          subtitleConfig: settings.subtitle,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mengekspor timeline.');
      setResultAsset(data.asset);
      onExportCompleted(data.asset);

      if (exp.uploadToDrive && driveAccessToken && data.asset?.url) {
        await handleUploadDrive(data.asset);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Proses ekspor FFmpeg gagal.');
    } finally {
      setExporting(false);
    }
  };

  const handleUploadDrive = async (targetAsset?: MediaAsset) => {
    const asset = targetAsset || resultAsset;
    if (!asset) return;
    if (!driveAccessToken) {
      onOpenDrive();
      return;
    }
    setUploadingDrive(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/drive/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...driveHeaders(driveAccessToken),
        },
        body: JSON.stringify({
          mediaUrl: asset.url,
          name: asset.name,
          mimeType: 'video/mp4',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mengunggah ke Google Drive.');
      setDriveLink(data?.file?.webViewLink || 'Tersimpan di Google Drive Anda');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengunggah video ke Google Drive.');
    } finally {
      setUploadingDrive(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Export Parameters */}
        <section className="lg:col-span-7 rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-5 dark:border-[#1f2937] dark:bg-[#111827]">
          <div>
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Ekspor Resolusi Tinggi &amp; Kompresi Efisien
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Render seluruh trek timeline termasuk crop, filter warna, transisi antar klip, musik latar, dan subtitle menjadi MP4 H.264.
            </p>
          </div>

          {/* Summary line */}
          <div className="rounded-xl border border-[#e4e7ee] bg-[#f8fafc] px-4 py-3 font-mono-num text-xs text-slate-700 dark:border-slate-800 dark:bg-[#0f172a] dark:text-slate-200">
            {videoClips.length} klip video · {audioClips.length} trek audio · {overlays.length} gambar · {segments.length} segmen subtitle · Durasi {formatClock(duration)} · Output {pixelSize.width}x{pixelSize.height}
          </div>

          {/* Resolution Cards */}
          <div>
            <label className="mb-2 block text-xs font-bold text-slate-800 dark:text-slate-100">
              Resolusi Output
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onUpdateExportSettings((p) => ({ ...p, resolution: r.id }))}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    exp.resolution === r.id
                      ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                      : 'border-[#e4e7ee] bg-white text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                >
                  <p className="font-display text-xs font-bold">{r.label}</p>
                  <p className="mt-0.5 text-[11px] opacity-75">{r.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Aspect, Fit & FPS */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Rasio Aspek
              </label>
              <select
                aria-label="Rasio aspek ekspor"
                value={exp.aspect}
                onChange={(e) =>
                  onUpdateExportSettings((p) => ({
                    ...p,
                    aspect: e.target.value as AspectRatioMode,
                  }))
                }
                className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value="portrait">9:16 Vertikal</option>
                <option value="landscape">16:9 Lanskap</option>
                <option value="square">1:1 Persegi</option>
                <option value="original">Rasio Asli</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Mode Bingkai
              </label>
              <select
                aria-label="Mode framing ekspor"
                value={exp.mode}
                onChange={(e) =>
                  onUpdateExportSettings((p) => ({ ...p, mode: e.target.value as FitMode }))
                }
                className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value="crop">Crop Penuh (Isi Layar)</option>
                <option value="fit">Fit + Latar Blur</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Frame Rate (FPS)
              </label>
              <select
                aria-label="Frame rate ekspor"
                value={exp.fps}
                onChange={(e) =>
                  onUpdateExportSettings((p) => ({ ...p, fps: Number(e.target.value) as 24 | 30 | 60 }))
                }
                className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value={24}>24 fps (Sinematik)</option>
                <option value={30}>30 fps (Standar)</option>
                <option value={60}>60 fps (Sangat Halus)</option>
              </select>
            </div>
          </div>

          {/* Compression & Bitrate */}
          <div className="rounded-xl border border-[#e4e7ee] bg-[#fbfcfe] p-4 space-y-3 dark:border-slate-800 dark:bg-[#0f172a]">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
              <Sliders className="h-3.5 w-3.5 text-[#0da898]" />
              <span>Kompresi H.264 &amp; Kualitas Audio</span>
            </div>

            <label className="block space-y-1">
              <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300">
                <span>Tingkat Kompresi CRF ({exp.crf})</span>
                <span className="font-semibold text-[#0da898]">{crfLabel}</span>
              </div>
              <input
                type="range"
                min={14}
                max={28}
                step={1}
                aria-label="Nilai kompresi CRF"
                value={exp.crf}
                onChange={(e) =>
                  onUpdateExportSettings((p) => ({ ...p, crf: Number(e.target.value) }))
                }
                className="w-full accent-[#11d6ce]"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-500">
                  Preset Efisiensi Encoder
                </label>
                <select
                  aria-label="Preset encoder FFmpeg"
                  value={exp.preset}
                  onChange={(e) =>
                    onUpdateExportSettings((p) => ({
                      ...p,
                      preset: e.target.value as ExportSettings['preset'],
                    }))
                  }
                  className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="ultrafast">Ultrafast (Render Tercepat)</option>
                  <option value="fast">Fast (Rekomendasi Studio)</option>
                  <option value="medium">Medium (Kompresi Optimal)</option>
                  <option value="slow">Slow (Ukuran Paling Efisien)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-500">
                  Bitrate Audio AAC
                </label>
                <select
                  aria-label="Bitrate audio ekspor"
                  value={exp.audioBitrate}
                  onChange={(e) =>
                    onUpdateExportSettings((p) => ({
                      ...p,
                      audioBitrate: e.target.value as ExportSettings['audioBitrate'],
                    }))
                  }
                  className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="96k">96 kbps</option>
                  <option value="128k">128 kbps (Standar)</option>
                  <option value="192k">192 kbps (Jernih)</option>
                  <option value="256k">256 kbps (Musik &amp; Podcast)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={exp.includeSubtitles}
                onChange={(e) =>
                  onUpdateExportSettings((p) => ({ ...p, includeSubtitles: e.target.checked }))
                }
                className="h-4 w-4 accent-[#11d6ce]"
              />
              <span>Tanamkan subtitle ke video (burn-in)</span>
            </label>

            <button
              type="button"
              disabled={exporting || videoClips.length === 0}
              onClick={handleRunExport}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-5 py-2.5 text-xs font-bold text-white shadow-[0_6px_16px_rgba(15,209,212,0.28)] hover:brightness-105 disabled:opacity-50"
            >
              <Film className="h-4 w-4" />
              <span>{exporting ? 'Merender Video MP4...' : 'Mulai Ekspor MP4'}</span>
            </button>
          </div>

          {errorMsg && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
              {errorMsg}
            </p>
          )}
        </section>

        {/* Export Output & History */}
        <section className="lg:col-span-5 rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-4 dark:border-[#1f2937] dark:bg-[#111827]">
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            Hasil Render &amp; Distribusi
          </h2>

          {resultAsset ? (
            <div className="space-y-3 rounded-xl border border-[#e4e7ee] bg-[#f8fafc] p-3.5 dark:border-slate-800 dark:bg-[#0f172a]">
              <video
                src={resultAsset.url}
                controls
                data-testid="exported-video-player"
                className="max-h-64 w-full rounded-lg bg-black"
              />
              <div className="flex items-center justify-between text-xs">
                <span className="truncate font-semibold text-slate-800 dark:text-white">
                  {resultAsset.name}
                </span>
                <span className="font-mono-num shrink-0 text-[11px] text-slate-400">
                  {resultAsset.renderSummary}
                  {resultAsset.sizeBytes
                    ? ` · ${(resultAsset.sizeBytes / (1024 * 1024)).toFixed(2)} MB`
                    : ''}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <a
                  href={resultAsset.url}
                  download={resultAsset.name}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] py-2 text-xs font-bold text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Unduh Video MP4</span>
                </a>
                <button
                  type="button"
                  disabled={uploadingDrive}
                  onClick={() => handleUploadDrive()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-white py-2 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <CloudUpload className="h-3.5 w-3.5 text-[#0da898]" />
                  <span>{uploadingDrive ? 'Mengunggah...' : 'Simpan ke Drive'}</span>
                </button>
              </div>
              {driveLink && (
                <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  Tersimpan di Google Drive: {driveLink}
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500 dark:border-slate-700">
              Klik &quot;Mulai Ekspor MP4&quot; untuk merender proyek timeline Anda menjadi file MP4 resolusi tinggi.
            </div>
          )}

          {renderedHistory.length > 0 && (
            <div className="border-t border-[#e4e7ee] pt-3 dark:border-slate-800">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Riwayat Hasil Render
              </p>
              <div className="studio-scroll max-h-48 overflow-y-auto space-y-1.5">
                {renderedHistory.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#e4e7ee] px-3 py-2 text-xs dark:border-slate-800"
                  >
                    <button
                      type="button"
                      onClick={() => setResultAsset(item)}
                      className="min-w-0 truncate text-left font-medium text-slate-700 hover:text-[#0da898] dark:text-slate-200"
                    >
                      {item.name}
                    </button>
                    <a
                      href={item.url}
                      download={item.name}
                      className="shrink-0 font-semibold text-[#0da898] hover:underline"
                    >
                      Unduh
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
