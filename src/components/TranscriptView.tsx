import React, { useMemo, useState } from 'react';
import {
  Download,
  Languages,
  Play,
  Plus,
  Sparkles,
  Subtitles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type {
  AiProfile,
  MediaAsset,
  StudioSettings,
  SubtitleConfig,
  TranscriptSegment,
} from '../types/studio';
import { keepManualLines } from '../utils/timelineDrag';
import {
  formatTimecode,
  segmentsToSrt,
  segmentsToVtt,
  TRANSLATE_LANGS,
} from '../utils/timecode';
import { apiFetch } from '../services/apiClient';
import { AiModelSelector } from './AiModelSelector';

interface TranscriptViewProps {
  assets: MediaAsset[];
  segments: TranscriptSegment[];
  settings: StudioSettings;
  playhead: number;
  aiProfiles: AiProfile[];
  activeAiConfig: {
    profile: AiProfile;
    model: string;
  };
  onChangeActiveAi: (profileId: string, model: string) => void;
  onAssertAiQuota: (estimatedTokens: number) => void;
  onRecordAiUsage: (action: string, estimatedTokens: number) => Promise<void>;
  /**
   * `sourceAssetId` records which library asset this transcript belongs to, so
   * the studio can clear the subtitles when that video leaves the timeline.
   * Edits to an existing transcript omit it and keep the current owner.
   */
  onChangeSegments: (next: TranscriptSegment[], sourceAssetId?: string | null) => void;
  onUpdateSubtitleConfig: (updater: (prev: SubtitleConfig) => SubtitleConfig) => void;
  onUpdateSettings: (updater: (prev: StudioSettings) => StudioSettings) => void;
  onSeekAndPreview: (time: number) => void;
}

const HIGHLIGHT_COLORS = ['#11d6ce', '#facc15', '#fb7185', '#a855f7', '#ffffff'];

export const TranscriptView: React.FC<TranscriptViewProps> = ({
  assets,
  segments,
  settings,
  playhead,
  aiProfiles,
  activeAiConfig,
  onChangeActiveAi,
  onAssertAiQuota,
  onRecordAiUsage,
  onChangeSegments,
  onUpdateSubtitleConfig,
  onUpdateSettings,
  onSeekAndPreview,
}) => {
  const mediaCandidates = useMemo(
    () => assets.filter((a) => a.kind === 'video' || a.kind === 'audio'),
    [assets]
  );
  const audioAssets = useMemo(() => assets.filter((a) => a.kind === 'audio'), [assets]);

  const [sourceAssetId, setSourceAssetId] = useState<string>(mediaCandidates[0]?.id || '');
  const [contextHint, setContextHint] = useState('');
  const [transcribing, setTranscribing] = useState(false);
  const [improving, setImproving] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [targetLang, setTargetLang] = useState(settings.translateLang || 'en');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const selectedSourceAsset =
    mediaCandidates.find((a) => a.id === sourceAssetId) || mediaCandidates[0] || null;

  // The server resolves the endpoint and the API key from the stored profile;
  // the client may only name which profile and model it wants.
  const buildAiPayload = () => ({
    profileId: activeAiConfig.profile.id,
    model: activeAiConfig.model,
  });

  const handleTranscribe = async () => {
    if (!selectedSourceAsset) {
      setErrorMsg('Pilih sumber video atau MP3 terlebih dahulu.');
      return;
    }
    setTranscribing(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      onAssertAiQuota(1800);
      const res = await apiFetch('/api/ai/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaUrl: selectedSourceAsset.url,
          // Lets the server store the transcript against this asset, so moment
          // search still has material after a reload or sign-out.
          assetId: selectedSourceAsset.id,
          language: settings.transcribeLang,
          ...buildAiPayload(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mentranskrip media.');
      if (Array.isArray(data.segments) && data.segments.length > 0) {
        // A transcription result replaces the spoken lines, but not the text the
        // user typed by hand on the T1 track — see keepManualLines.
        onChangeSegments(keepManualLines(data.segments, segments), selectedSourceAsset.id);
        await onRecordAiUsage('transkrip', 1800);
        setStatusMsg(`Transkrip selesai (${activeAiConfig.model}): ${data.segments.length} segmen berhasil dibuat.`);
      } else {
        setErrorMsg('Tidak ada segmen ucapan yang terdeteksi.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menjalankan transkrip AI.');
    } finally {
      setTranscribing(false);
    }
  };

  const handleImprove = async () => {
    if (segments.length === 0) {
      setErrorMsg('Belum ada segmen transkrip untuk diperbaiki.');
      return;
    }
    setImproving(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      onAssertAiQuota(1200);
      const res = await apiFetch('/api/ai/improve-transcript', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          segments,
          contextHint,
          ...buildAiPayload(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memperbaiki transkrip.');
      if (Array.isArray(data.segments)) {
        onChangeSegments(data.segments);
        await onRecordAiUsage('perbaiki_transkrip', 1200);
        setStatusMsg(`Ejaan, tanda baca, dan kalimat disempurnakan dengan ${activeAiConfig.model}.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyempurnakan transkrip.');
    } finally {
      setImproving(false);
    }
  };

  const handleTranslate = async () => {
    if (segments.length === 0) {
      setErrorMsg('Belum ada segmen transkrip untuk diterjemahkan.');
      return;
    }
    setTranslating(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      onAssertAiQuota(1000);
      const res = await apiFetch('/api/ai/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          segments,
          targetLang,
          maxChars: settings.maxCharsPerLine,
          ...buildAiPayload(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menerjemahkan subtitle.');
      if (Array.isArray(data.segments)) {
        onChangeSegments(data.segments);
        onUpdateSettings((prev) => ({
          ...prev,
          translateLang: targetLang,
          subtitle: { ...prev.subtitle, useTranslation: true },
        }));
        await onRecordAiUsage('terjemah_subtitle', 1000);
        setStatusMsg(`Terjemahan ke bahasa ${TRANSLATE_LANGS[targetLang] || targetLang} selesai (${activeAiConfig.model}).`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menerjemahkan subtitle.');
    } finally {
      setTranslating(false);
    }
  };

  const handleDownloadSubtitle = (ext: 'srt' | 'vtt') => {
    const content =
      ext === 'srt'
        ? segmentsToSrt(segments, settings.subtitle.useTranslation)
        : segmentsToVtt(segments, settings.subtitle.useTranslation);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `subtitle_klip_ai.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleUpdateSeg = (id: string, patch: Partial<TranscriptSegment>) => {
    onChangeSegments(
      segments.map((seg) => (seg.id === id ? { ...seg, ...patch, words: undefined } : seg)),
      selectedSourceAsset?.id ?? null
    );
  };

  const handleAddSegment = () => {
    const lastEnd = segments.length > 0 ? segments[segments.length - 1].end : 0;
    const newSeg: TranscriptSegment = {
      id: `seg_${Date.now()}`,
      start: Number((lastEnd + 0.2).toFixed(2)),
      end: Number((lastEnd + 3.2).toFixed(2)),
      text: 'Ketik teks subtitle baru di sini...',
      // Typed by hand, so it is not tied to any video: removing the source video
      // from the timeline must not take this line with it.
      source: 'manual',
    };
    onChangeSegments([...segments, newSeg], selectedSourceAsset?.id ?? null);
  };

  const handleDeleteSegment = (id: string) => {
    onChangeSegments(
      segments.filter((s) => s.id !== id),
      selectedSourceAsset?.id ?? null
    );
  };

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 space-y-5">
      {/* Header & AI Controls */}
      <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 dark:border-[#1f2937] dark:bg-[#111827]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Transkrip Audio/Video
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Transkrip otomatis dengan Gemini, perbaiki ejaan &amp; tanda baca, edit segmen waktu, lalu
              terjemahkan atau ekspor sebagai subtitle. Subtitle mengalir ke timeline Studio dan ikut
              saat video diekspor.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleDownloadSubtitle('srt')}
              disabled={segments.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Unduh .SRT</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadSubtitle('vtt')}
              disabled={segments.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Unduh .VTT</span>
            </button>
          </div>
        </div>

        <div className="mt-4">
          <AiModelSelector
            profiles={aiProfiles}
            activeProfileId={activeAiConfig.profile.id}
            activeModel={activeAiConfig.model}
            onChange={onChangeActiveAi}
            label="Pilih Model AI untuk Transkrip &amp; Terjemahan"
          />
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-4 space-y-1.5">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Sumber Video atau Audio MP3
            </label>
            <select
              aria-label="Sumber media untuk transkrip"
              value={selectedSourceAsset?.id || ''}
              onChange={(e) => setSourceAssetId(e.target.value)}
              className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              {mediaCandidates.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.kind.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2 space-y-1.5">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Bahasa Asli
            </label>
            <select
              aria-label="Bahasa asli transkrip"
              value={settings.transcribeLang}
              onChange={(e) =>
                onUpdateSettings((prev) => ({ ...prev, transcribeLang: e.target.value }))
              }
              className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="id">Indonesia</option>
              <option value="en">Inggris</option>
              <option value="ms">Melayu</option>
              <option value="auto">Deteksi Otomatis</option>
            </select>
          </div>

          <div className="lg:col-span-3 space-y-1.5">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Petunjuk Konteks Istilah (Opsional)
            </label>
            <input
              type="text"
              value={contextHint}
              onChange={(e) => setContextHint(e.target.value)}
              placeholder="Misal: podcast bisnis, istilah AI..."
              className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>

          <div className="lg:col-span-3 flex items-end gap-2">
            <button
              type="button"
              disabled={transcribing || !selectedSourceAsset}
              onClick={handleTranscribe}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-3 py-2 text-xs font-bold text-white shadow-xs hover:brightness-105 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{transcribing ? 'Mentranskrip...' : 'Transkrip AI'}</span>
            </button>
            <button
              type="button"
              disabled={improving || segments.length === 0}
              onClick={handleImprove}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#11d6ce] bg-[#e6faf9] px-3 py-2 text-xs font-semibold text-[#0da898] hover:bg-[#11d6ce] hover:text-white disabled:opacity-50 dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>{improving ? 'Memperbaiki...' : 'Perbaiki Otomatis'}</span>
            </button>
          </div>
        </div>

        {/* Translation Row */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#e4e7ee] pt-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <Languages className="h-4 w-4 text-[#0da898]" />
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Terjemahkan Subtitle:
            </span>
            <select
              aria-label="Bahasa terjemahan subtitle"
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              className="rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              {Object.entries(TRANSLATE_LANGS).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={translating || segments.length === 0}
              onClick={handleTranslate}
              className="rounded-lg bg-[#0f172a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-[#11d6ce] dark:text-slate-950"
            >
              {translating ? 'Menerjemahkan...' : 'Terjemahkan'}
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={settings.subtitle.useTranslation}
              onChange={(e) =>
                onUpdateSubtitleConfig((s) => ({ ...s, useTranslation: e.target.checked }))
              }
              className="h-4 w-4 accent-[#11d6ce]"
            />
            <span>Tampilkan teks terjemahan di pratinjau &amp; ekspor</span>
          </label>
        </div>

        {statusMsg && (
          <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300">
            {statusMsg}
          </p>
        )}
        {errorMsg && (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
            {errorMsg}
          </p>
        )}
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Editable Segment Timeline */}
        <section className="xl:col-span-7 rounded-2xl border border-[#e4e7ee] bg-white p-5 dark:border-[#1f2937] dark:bg-[#111827]">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#e4e7ee] dark:border-slate-800">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Editor Segmen Transkrip
              </h2>
              <p className="font-mono-num text-[11px] text-slate-400">
                {segments.length} segmen · Klik ikon putar untuk pratinjau pada kanvas studio
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddSegment}
              className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] hover:text-[#0da898] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Tambah Segmen</span>
            </button>
          </div>

          <div className="studio-scroll mt-3 max-h-[480px] overflow-y-auto space-y-2.5 pr-1">
            {segments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500 dark:border-slate-700">
                Belum ada segmen transkrip. Klik &quot;Transkrip Gemini&quot; atau tambahkan segmen manual.
              </div>
            ) : (
              segments.map((seg, idx) => {
                const isActive = playhead >= seg.start && playhead <= seg.end;
                return (
                  <div
                    key={seg.id}
                    className={`rounded-xl border p-3 transition-colors ${
                      isActive
                        ? 'border-[#11d6ce] bg-[#e6faf9]/40 dark:bg-[#11d6ce]/10'
                        : 'border-[#e4e7ee] bg-[#fbfcfe] dark:border-slate-800 dark:bg-[#0f172a]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num text-[11px] font-bold text-slate-400">
                          #{idx + 1}
                        </span>
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          aria-label={`Waktu mulai segmen ${idx + 1}`}
                          value={seg.start}
                          onChange={(e) =>
                            handleUpdateSeg(seg.id, {
                              start: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="font-mono-num w-20 rounded-md border border-[#e5e7eb] bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                        <span className="text-xs text-slate-400">&rarr;</span>
                        <input
                          type="number"
                          step={0.1}
                          min={0.5}
                          aria-label={`Waktu selesai segmen ${idx + 1}`}
                          value={seg.end}
                          onChange={(e) =>
                            handleUpdateSeg(seg.id, {
                              end: Math.max(seg.start + 0.3, Number(e.target.value) || seg.start + 1),
                            })
                          }
                          className="font-mono-num w-20 rounded-md border border-[#e5e7eb] bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                        <span className="font-mono-num hidden sm:inline text-[11px] text-slate-400">
                          {formatTimecode(seg.start)} – {formatTimecode(seg.end)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onSeekAndPreview(seg.start + 0.05)}
                          title="Pratinjau di Studio"
                          aria-label={`Putar segmen ${idx + 1} di kanvas`}
                          className="grid h-7 w-7 place-items-center rounded-md border border-[#e4e7ee] bg-white text-[#0da898] hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-800"
                        >
                          <Play className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSegment(seg.id)}
                          aria-label={`Hapus segmen ${idx + 1}`}
                          className="grid h-7 w-7 place-items-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <textarea
                      rows={2}
                      aria-label={`Teks segmen ${idx + 1}`}
                      value={seg.text}
                      onChange={(e) => handleUpdateSeg(seg.id, { text: e.target.value })}
                      className="mt-2 w-full rounded-lg border border-[#e5e7eb] bg-white p-2 text-xs text-slate-800 focus:border-[#11d6ce] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />

                    {seg.translatedText !== undefined && (
                      <input
                        type="text"
                        aria-label={`Terjemahan segmen ${idx + 1}`}
                        value={seg.translatedText}
                        onChange={(e) => handleUpdateSeg(seg.id, { translatedText: e.target.value })}
                        placeholder="Teks terjemahan..."
                        className="mt-1.5 w-full rounded-lg border border-[#11d6ce]/40 bg-[#e6faf9]/30 px-2.5 py-1.5 text-xs text-slate-700 dark:bg-[#11d6ce]/10 dark:text-teal-100"
                      />
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right Column: Subtitle Styling */}
        <div className="xl:col-span-5 space-y-5">
          {/* Subtitle Styling */}
          <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-3 dark:border-[#1f2937] dark:bg-[#111827]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Subtitles className="h-4 w-4 text-[#0da898]" />
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Gaya Tampilan Subtitle
                </h2>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={settings.subtitle.enabled}
                  onChange={(e) =>
                    onUpdateSubtitleConfig((s) => ({ ...s, enabled: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#11d6ce]"
                />
                <span>Aktif</span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="mb-1 text-[11px] font-semibold text-slate-500">Gaya Kata</p>
                <div className="grid grid-cols-2 gap-1">
                  {(['dinamis', 'kalimat'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => onUpdateSubtitleConfig((s) => ({ ...s, style: st }))}
                      className={`rounded-lg border py-1.5 text-xs font-semibold capitalize ${
                        settings.subtitle.style === st
                          ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                          : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1 text-[11px] font-semibold text-slate-500">Posisi Layar</p>
                <div className="grid grid-cols-3 gap-1">
                  {(['atas', 'tengah', 'bawah'] as const).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => onUpdateSubtitleConfig((s) => ({ ...s, pos }))}
                      className={`rounded-lg border py-1.5 text-xs font-semibold capitalize ${
                        settings.subtitle.pos === pos
                          ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                          : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {pos}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] font-semibold text-slate-500">Warna Sorotan Kata</span>
              <div className="flex items-center gap-1.5">
                {HIGHLIGHT_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Pilih warna sorotan ${hex}`}
                    onClick={() =>
                      onUpdateSubtitleConfig((s) => ({ ...s, highlightColor: hex }))
                    }
                    style={{ backgroundColor: hex }}
                    className={`h-5 w-5 rounded-full border ${
                      settings.subtitle.highlightColor === hex
                        ? 'ring-2 ring-[#0da898] ring-offset-2'
                        : 'border-slate-300'
                    }`}
                  />
                ))}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
