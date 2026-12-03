import React, { useMemo, useState } from 'react';
import { Check, Copy, Layers, PlayCircle, PlusCircle, Sparkles } from 'lucide-react';
import type {
  AiProfile,
  MediaAsset,
  StudioSettings,
  TranscriptSegment,
  VideoCategory,
  ViralMoment,
} from '../types/studio';
import { formatTimecode, snapClipBounds } from '../utils/timecode';
import { apiFetch } from '../services/apiClient';
import { AiModelSelector } from './AiModelSelector';
import { MomentPreviewModal } from './MomentPreviewModal';

interface MomentsViewProps {
  assets: MediaAsset[];
  segments: TranscriptSegment[];
  moments: ViralMoment[];
  settings: StudioSettings;
  aiProfiles: AiProfile[];
  activeAiConfig: {
    profile: AiProfile;
    model: string;
  };
  onChangeActiveAi: (profileId: string, model: string) => void;
  onAssertAiQuota: (estimatedTokens: number) => void;
  onRecordAiUsage: (action: string, estimatedTokens: number) => Promise<void>;
  onChangeMoments: (next: ViralMoment[]) => void;
  onChangeSegments: (next: TranscriptSegment[], sourceAssetId?: string | null) => void;
  onUpdateSettings: (updater: (prev: StudioSettings) => StudioSettings) => void;
  onLoadMomentToTimeline: (moment: ViralMoment, sourceAsset: MediaAsset) => void;
  onMergeMomentsToTimeline: (moments: ViralMoment[], sourceAsset: MediaAsset) => void;
}

const CATEGORIES: Array<{ id: VideoCategory; label: string }> = [
  { id: 'auto', label: 'Otomatis' },
  { id: 'podcast', label: 'Podcast & Talkshow' },
  { id: 'edukasi', label: 'Edukasi & Tutorial' },
  { id: 'ceramah', label: 'Ceramah & Kajian' },
  { id: 'opini', label: 'Opini & Komentar' },
  { id: 'game', label: 'Gaming & Reaksi' },
  { id: 'musik', label: 'Musik & Live' },
  { id: 'hiburan', label: 'Hiburan & Komedi' },
];

export const MomentsView: React.FC<MomentsViewProps> = ({
  assets,
  segments,
  moments,
  settings,
  aiProfiles,
  activeAiConfig,
  onChangeActiveAi,
  onAssertAiQuota,
  onRecordAiUsage,
  onChangeMoments,
  onChangeSegments,
  onUpdateSettings,
  onLoadMomentToTimeline,
  onMergeMomentsToTimeline,
}) => {
  const videoAssets = useMemo(() => assets.filter((a) => a.kind === 'video'), [assets]);
  const [sourceId, setSourceId] = useState<string>(videoAssets[0]?.id || '');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewMoment, setPreviewMoment] = useState<ViralMoment | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const activeSource = videoAssets.find((v) => v.id === sourceId) || videoAssets[0] || null;

  const filteredMoments = useMemo(
    () =>
      [...moments]
        .filter((m) => m.score >= settings.minScore)
        .sort((a, b) => b.score - a.score),
    [moments, settings.minScore]
  );

  const handleFindMoments = async () => {
    if (!activeSource) {
      setErrorMsg('Tambahkan minimal 1 file video di Pustaka Media terlebih dahulu.');
      return;
    }

    // Moment search is driven by the transcript. Without one the model is handed
    // an empty timeline, answers with an empty array, and the page looks like it
    // silently found nothing — so load any saved transcript first, then say so
    // plainly if there still is none.
    let workingSegments = segments;
    if (workingSegments.length === 0) {
      setAnalyzing(true);
      try {
        const saved = await apiFetch(`/api/assets/${encodeURIComponent(activeSource.id)}/transcript`);
        if (saved.ok) {
          const payload = await saved.json();
          const restored: TranscriptSegment[] = Array.isArray(payload?.segments) ? payload.segments : [];
          if (restored.length > 0) {
            workingSegments = restored;
            onChangeSegments(restored, activeSource.id);
          }
        }
      } catch {
        // Fall through to the guard below.
      } finally {
        setAnalyzing(false);
      }
    }

    if (workingSegments.length === 0) {
      setErrorMsg(
        `Belum ada transkrip untuk "${activeSource.name}". Buka tab Transkrip dan jalankan Transkrip AI dulu — pencarian momen bekerja dari transkrip, persis seperti aplikasi lama memakai hasil Whisper.`
      );
      return;
    }

    setAnalyzing(true);
    setErrorMsg('');
    try {
      onAssertAiQuota(1500);
      const res = await apiFetch('/api/ai/moments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          segments: workingSegments,
          // The server needs the media itself to analyse signals and, when there
          // is no transcript yet, to produce one automatically.
          mediaUrl: activeSource.url,
          assetId: activeSource.id,
          duration: activeSource.duration || 16,
          count: settings.clipCount,
          minSeconds: settings.minSeconds,
          maxSeconds: settings.maxSeconds,
          minScore: settings.minScore,
          category: settings.category,
          // Title lets the server recognise game/music videos when the category
          // is left on "auto".
          title: activeSource.name,
          customInstruction: settings.customInstruction,
          profileId: activeAiConfig.profile.id,
          model: activeAiConfig.model,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mencari momen AI.');
      const snapped: ViralMoment[] = (data.moments || []).map((m: ViralMoment) => {
        const bounds = snapClipBounds(
          { start: m.start, end: m.end },
          segments,
          Math.min(settings.minSeconds, activeSource.duration || 16),
          settings.maxSeconds,
          activeSource.duration || 60
        );
        return { ...m, start: bounds.start, end: bounds.end };
      });
      onChangeMoments(snapped);
      await onRecordAiUsage('momen_viral', 1500);
      setSelectedIds([]);
      // The previous results are gone, so any open preview would point at a stale moment.
      setPreviewMoment(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menganalisis momen viral.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleCopyCaption = async (mom: ViralMoment) => {
    try {
      await navigator.clipboard.writeText(`${mom.title}\n\n${mom.caption}`);
      setCopiedId(mom.id);
      setTimeout(() => setCopiedId((cur) => (cur === mom.id ? null : cur)), 1800);
    } catch {
      // Clipboard fallback silently ignored
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 space-y-5">
      {/* AI Moment Finder Controls */}
      <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 dark:border-[#1f2937] dark:bg-[#111827]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Seleksi Momen Viral AI
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Temukan segmen klip pendek paling potensial dari transkrip, lengkap dengan skor hook, fokus crop, dan caption siap unggah.
            </p>
          </div>
          {selectedIds.length >= 2 && activeSource && (
            <button
              type="button"
              onClick={() => {
                const chosen = filteredMoments.filter((m) => selectedIds.includes(m.id));
                onMergeMomentsToTimeline(chosen, activeSource);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f172a] px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 dark:bg-[#11d6ce] dark:text-slate-950"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Gabung {selectedIds.length} Momen ke Timeline</span>
            </button>
          )}
        </div>

        <div className="mt-4">
          <AiModelSelector
            profiles={aiProfiles}
            activeProfileId={activeAiConfig.profile.id}
            activeModel={activeAiConfig.model}
            onChange={onChangeActiveAi}
            label="Pilih Model AI untuk Analisis Momen"
          />
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2 space-y-1">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Video Sumber
            </label>
            <select
              aria-label="Pilih video sumber momen AI"
              value={activeSource?.id || ''}
              onChange={(e) => {
                // Moments are timestamped against the source they were found in,
                // so a different video must not keep the old preview open.
                setPreviewMoment(null);
                setSourceId(e.target.value);
              }}
              className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              {videoAssets.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Kategori Konten
            </label>
            <select
              aria-label="Kategori konten video"
              value={settings.category}
              onChange={(e) =>
                onUpdateSettings((p) => ({ ...p, category: e.target.value as VideoCategory }))
              }
              className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Jumlah Klip
            </label>
            <input
              type="number"
              min={1}
              max={10}
              aria-label="Jumlah klip AI"
              value={settings.clipCount}
              onChange={(e) =>
                onUpdateSettings((p) => ({
                  ...p,
                  clipCount: Math.max(1, Math.min(10, Number(e.target.value) || 4)),
                }))
              }
              className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Skor Minimal ({settings.minScore})
            </label>
            <input
              type="range"
              min={1}
              max={9.5}
              step={0.5}
              aria-label="Skor minimal momen"
              value={settings.minScore}
              onChange={(e) =>
                onUpdateSettings((p) => ({ ...p, minScore: Number(e.target.value) }))
              }
              className="mt-2 w-full accent-[#11d6ce]"
            />
          </div>

          <div className="flex items-end">
            <button
              type="button"
              disabled={analyzing || !activeSource}
              onClick={handleFindMoments}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-3 py-2 text-xs font-bold text-white shadow-xs hover:brightness-105 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{analyzing ? 'Mencari Momen...' : 'Temukan Momen AI'}</span>
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex items-center gap-2">
            <label className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
              Durasi Min (dtk):
            </label>
            <input
              type="number"
              min={3}
              max={60}
              value={settings.minSeconds}
              onChange={(e) =>
                onUpdateSettings((p) => ({ ...p, minSeconds: Number(e.target.value) || 10 }))
              }
              className="font-mono-num w-20 rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <label className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
              Maks (dtk):
            </label>
            <input
              type="number"
              min={10}
              max={180}
              value={settings.maxSeconds}
              onChange={(e) =>
                onUpdateSettings((p) => ({ ...p, maxSeconds: Number(e.target.value) || 60 }))
              }
              className="font-mono-num w-20 rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>

          <input
            type="text"
            value={settings.customInstruction}
            onChange={(e) =>
              onUpdateSettings((p) => ({ ...p, customInstruction: e.target.value }))
            }
            placeholder="Instruksi khusus AI (opsional): fokus ke kutipan lucu atau insight teknis..."
            className="sm:col-span-2 rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
        </div>

        {errorMsg && (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
            {errorMsg}
          </p>
        )}
      </section>

      {/* Ranked Moments List */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {filteredMoments.length === 0 ? (
          <div className="lg:col-span-2 rounded-2xl border border-[#e4e7ee] bg-white p-10 text-center text-xs text-slate-500 dark:border-[#1f2937] dark:bg-[#111827]">
            Belum ada momen dengan skor &ge; {settings.minScore}. Turunkan skor minimal atau jalankan &quot;Temukan Momen AI&quot;.
          </div>
        ) : (
          filteredMoments.map((mom) => {
            const dur = Math.max(0.5, mom.end - mom.start);
            const checked = selectedIds.includes(mom.id);
            return (
              <article
                key={mom.id}
                className="flex flex-col justify-between rounded-2xl border border-[#e4e7ee] bg-white p-5 transition-colors hover:border-[#11d6ce]/60 dark:border-[#1f2937] dark:bg-[#111827]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono-num text-[11px] font-semibold text-[#0da898] dark:text-[#2dd4bf]">
                        Skor {mom.score.toFixed(1)}/10 · {formatTimecode(mom.start)} – {formatTimecode(mom.end)} ({dur.toFixed(1)} dtk) · {mom.tipe} · Crop {mom.crop}
                      </p>
                      <h3 className="mt-1 font-display text-base font-bold text-slate-900 dark:text-white">
                        {mom.title}
                      </h3>
                    </div>

                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 shrink-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(mom.id)}
                        className="h-4 w-4 accent-[#11d6ce]"
                      />
                      <span>Pilih</span>
                    </label>
                  </div>

                  {mom.hook && (
                    <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Hook: &ldquo;{mom.hook}&rdquo;
                    </p>
                  )}
                  <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    {mom.alasan}
                  </p>

                  {mom.caption && (
                    <div className="mt-3 rounded-xl border border-[#e4e7ee] bg-[#f8fafc] p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-[#0f172a] dark:text-slate-300">
                      {mom.caption}
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#e4e7ee] pt-3 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={!activeSource}
                    onClick={() => setPreviewMoment(mom)}
                    aria-label={`Pratinjau momen ${mom.title}`}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#11d6ce] bg-[#e6faf9] px-3 py-2 text-xs font-bold text-[#0da898] hover:brightness-105 disabled:opacity-50 dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]"
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                    <span>Pratinjau</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeSource}
                    onClick={() => activeSource && onLoadMomentToTimeline(mom, activeSource)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-3 py-2 text-xs font-bold text-white shadow-xs hover:brightness-105 disabled:opacity-50"
                  >
                    <PlusCircle className="h-3.5 w-3.5" />
                    <span>Muat ke Timeline Studio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopyCaption(mom)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-3 py-2 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {copiedId === mom.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Salin Caption</span>
                      </>
                    )}
                  </button>
                </div>
              </article>
            );
          })
        )}
      </div>

      <MomentPreviewModal
        moment={previewMoment}
        sourceAsset={activeSource}
        onClose={() => setPreviewMoment(null)}
      />
    </div>
  );
};
