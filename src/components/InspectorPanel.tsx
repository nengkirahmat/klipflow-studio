import React, { useState } from 'react';
import {
  Crop,
  Mic,
  Sliders,
  Sparkles,
  Volume2,
  Wand2,
} from 'lucide-react';
import type {
  AiProfile,
  FilterPreset,
  MediaAsset,
  OriginalAudioMix,
  TimelineClip,
  TranscriptSegment,
  TransitionType,
} from '../types/studio';
import { FILTER_PRESETS } from '../utils/timeline';
import { apiFetch } from '../services/apiClient';
import { AiModelSelector } from './AiModelSelector';

interface InspectorPanelProps {
  selectedClip: TimelineClip | null;
  activeVideoAssetUrl: string | null;
  segments: TranscriptSegment[];
  originalAudioMix: OriginalAudioMix;
  aiProfiles: AiProfile[];
  activeAiConfig: {
    profile: AiProfile;
    model: string;
  };
  onChangeActiveAi: (profileId: string, model: string) => void;
  onAssertAiQuota: (estimatedTokens: number) => void;
  onRecordAiUsage: (action: string, estimatedTokens: number) => Promise<void>;
  onUpdateClip: (clipId: string, updater: (prev: TimelineClip) => TimelineClip) => void;
  onApplyFiltersToAll: (clipId: string) => void;
  onChangeOriginalAudioMix: (mix: OriginalAudioMix) => void;
  onAddTtsAssetToTimeline: (asset: MediaAsset) => void;
}

const TRANSITION_OPTIONS: Array<{ id: TransitionType; label: string }> = [
  { id: 'none', label: 'Tanpa Transisi' },
  { id: 'crossfade', label: 'Crossfade Halus' },
  { id: 'fade', label: 'Fade Hitam' },
  { id: 'slide-left', label: 'Geser Kiri' },
  { id: 'slide-right', label: 'Geser Kanan' },
  { id: 'wipe', label: 'Wipe Sapuan' },
  { id: 'zoom', label: 'Zoom Halus' },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  selectedClip,
  activeVideoAssetUrl,
  segments,
  originalAudioMix,
  aiProfiles,
  activeAiConfig,
  onChangeActiveAi,
  onAssertAiQuota,
  onRecordAiUsage,
  onUpdateClip,
  onApplyFiltersToAll,
  onChangeOriginalAudioMix,
  onAddTtsAssetToTimeline,
}) => {
  const [tab, setTab] = useState<'visual' | 'audio' | 'ai'>('visual');
  const [dubText, setDubText] = useState('');
  const [dubVoice, setDubVoice] = useState('Kore');
  const [dubStyle, setDubStyle] = useState('Jelas, hangat, dan enerjik');
  const [dubLoading, setDubLoading] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditResult, setAuditResult] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleGenerateTts = async () => {
    const text = dubText.trim() || segments.map((s) => s.text).join(' ');
    if (!text) {
      setErrorMsg('Isi teks sulih suara atau buat transkrip terlebih dahulu.');
      return;
    }
    setDubLoading(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/ai/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voice: dubVoice,
          style: dubStyle,
          profileId: activeAiConfig.profile.id,
          model: activeAiConfig.model,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal membuat audio TTS.');
      onAddTtsAssetToTimeline(data.asset);
      setDubText('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menghasilkan suara dubbing.');
    } finally {
      setDubLoading(false);
    }
  };

  const handleRunAudit = async () => {
    setAuditLoading(true);
    setErrorMsg('');
    try {
      onAssertAiQuota(1400);
      const res = await apiFetch('/api/ai/analyze-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaUrl: activeVideoAssetUrl,
          segments,
          profileId: activeAiConfig.profile.id,
          model: activeAiConfig.model,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menganalisis video.');
      await onRecordAiUsage('audit_video', 1400);
      setAuditResult(data.analysis || '');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menjalankan audit video AI.');
    } finally {
      setAuditLoading(false);
    }
  };

  return (
    <aside className="flex h-full min-h-0 flex-col border-l border-[#e4e7ee] bg-white dark:border-[#1f2937] dark:bg-[#111827]">
      {/* Inspector Tab Switcher */}
      <div className="grid grid-cols-3 border-b border-[#e4e7ee] bg-[#f8fafc] p-1.5 gap-1 dark:border-[#1f2937] dark:bg-[#0e1626]">
        {[
          { id: 'visual', label: 'Crop & Filter', icon: Sliders },
          { id: 'audio', label: 'Audio & Efek', icon: Volume2 },
          { id: 'ai', label: 'Audit AI', icon: Sparkles },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as any)}
              className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition-colors ${
                active
                  ? 'bg-white text-[#0da898] shadow-xs dark:bg-slate-800 dark:text-[#2dd4bf]'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              <Icon className="h-3 w-3 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="studio-scroll flex-1 overflow-y-auto p-3.5 space-y-4">
        {!selectedClip && tab !== 'ai' ? (
          <div className="rounded-xl border border-[#e4e7ee] bg-[#f8fafc] p-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0f172a]">
            Pilih salah satu klip video atau audio di timeline bawah untuk mengatur crop, filter visual, transisi, dan volume.
          </div>
        ) : (
          <>
            {tab === 'visual' && selectedClip && (
              <div className="space-y-4">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Klip Terpilih
                  </p>
                  <p className="truncate text-xs font-semibold text-slate-800 dark:text-white">
                    {selectedClip.name}
                  </p>
                </div>

                {/* Crop & Zoom Controls */}
                <div className="space-y-2.5 border-t border-[#e4e7ee] pt-3 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                      <Crop className="h-3.5 w-3.5 text-[#0da898]" />
                      <span>Bingkai, Crop &amp; Zoom</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateClip(selectedClip.id, (c) => ({
                          ...c,
                          crop: { ...c.crop, mode: 'crop', zoom: 1, fokus_x: 0.5, fokus_y: 0.5 },
                        }))
                      }
                      className="text-[11px] font-semibold text-[#0da898] hover:underline"
                    >
                      Reset Crop
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateClip(selectedClip.id, (c) => ({
                          ...c,
                          crop: { ...c.crop, mode: 'crop' },
                        }))
                      }
                      className={`rounded-lg border py-1.5 text-xs font-semibold ${
                        selectedClip.crop.mode === 'crop'
                          ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                          : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      Crop Penuh
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateClip(selectedClip.id, (c) => ({
                          ...c,
                          crop: { ...c.crop, mode: 'fit' },
                        }))
                      }
                      className={`rounded-lg border py-1.5 text-xs font-semibold ${
                        selectedClip.crop.mode === 'fit'
                          ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                          : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      Fit Blur Latar
                    </button>
                  </div>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                      <span>Zoom Pembesaran</span>
                      <span className="font-mono-num font-semibold">{selectedClip.crop.zoom.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={4}
                      step={0.05}
                      value={selectedClip.crop.zoom}
                      onChange={(e) =>
                        onUpdateClip(selectedClip.id, (c) => ({
                          ...c,
                          crop: { ...c.crop, zoom: Number(e.target.value) },
                        }))
                      }
                      className="w-full accent-[#11d6ce]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                      <span>Fokus Horizontal (X)</span>
                      <span className="font-mono-num">{Math.round(selectedClip.crop.fokus_x * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={selectedClip.crop.fokus_x}
                      onChange={(e) =>
                        onUpdateClip(selectedClip.id, (c) => ({
                          ...c,
                          crop: { ...c.crop, fokus_x: Number(e.target.value) },
                        }))
                      }
                      className="w-full accent-[#11d6ce]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                      <span>Fokus Vertikal (Y)</span>
                      <span className="font-mono-num">{Math.round(selectedClip.crop.fokus_y * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={selectedClip.crop.fokus_y}
                      onChange={(e) =>
                        onUpdateClip(selectedClip.id, (c) => ({
                          ...c,
                          crop: { ...c.crop, fokus_y: Number(e.target.value) },
                        }))
                      }
                      className="w-full accent-[#11d6ce]"
                    />
                  </label>
                </div>

                {/* Real-Time Visual Filters */}
                <div className="space-y-2.5 border-t border-[#e4e7ee] pt-3 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                      <Wand2 className="h-3.5 w-3.5 text-[#0da898]" />
                      <span>Filter Visual Real-Time</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onApplyFiltersToAll(selectedClip.id)}
                      className="text-[11px] font-semibold text-[#0da898] hover:underline"
                    >
                      Terapkan ke semua
                    </button>
                  </div>

                  <div className="grid grid-cols-4 gap-1">
                    {(Object.keys(FILTER_PRESETS) as FilterPreset[]).map((presetKey) => (
                      <button
                        key={presetKey}
                        type="button"
                        onClick={() =>
                          onUpdateClip(selectedClip.id, (c) => ({
                            ...c,
                            filters: { ...FILTER_PRESETS[presetKey] },
                          }))
                        }
                        className={`rounded-md border px-1.5 py-1 text-[10px] font-semibold capitalize ${
                          selectedClip.filters.preset === presetKey
                            ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                            : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {presetKey === 'none' ? 'Normal' : presetKey}
                      </button>
                    ))}
                  </div>

                  {[
                    { key: 'brightness', label: 'Kecerahan', min: 0.5, max: 1.5, step: 0.02 },
                    { key: 'contrast', label: 'Kontras', min: 0.5, max: 1.5, step: 0.02 },
                    { key: 'saturate', label: 'Saturasi', min: 0, max: 2, step: 0.05 },
                    { key: 'sepia', label: 'Kehangatan', min: 0, max: 1, step: 0.02 },
                    { key: 'blur', label: 'Blur Lensa', min: 0, max: 6, step: 0.2 },
                    { key: 'vignette', label: 'Vignette', min: 0, max: 1, step: 0.05 },
                  ].map((slider) => {
                    const val = selectedClip.filters[slider.key as keyof typeof selectedClip.filters] as number;
                    return (
                      <label key={slider.key} className="block space-y-0.5">
                        <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                          <span>{slider.label}</span>
                          <span className="font-mono-num">{val.toFixed(2)}</span>
                        </div>
                        <input
                          type="range"
                          min={slider.min}
                          max={slider.max}
                          step={slider.step}
                          value={val}
                          onChange={(e) =>
                            onUpdateClip(selectedClip.id, (c) => ({
                              ...c,
                              filters: {
                                ...c.filters,
                                [slider.key]: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full accent-[#11d6ce]"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {tab === 'audio' && selectedClip && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Transisi Masuk Klip
                  </h4>
                  <select
                    aria-label="Pilih tipe transisi klip"
                    value={selectedClip.transitionIn}
                    onChange={(e) =>
                      onUpdateClip(selectedClip.id, (c) => ({
                        ...c,
                        transitionIn: e.target.value as TransitionType,
                      }))
                    }
                    className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    {TRANSITION_OPTIONS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>

                  {selectedClip.transitionIn !== 'none' && (
                    <label className="block space-y-1 pt-1">
                      <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                        <span>Durasi Transisi</span>
                        <span className="font-mono-num">{selectedClip.transitionDuration.toFixed(1)} dtk</span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={2.0}
                        step={0.1}
                        value={selectedClip.transitionDuration}
                        onChange={(e) =>
                          onUpdateClip(selectedClip.id, (c) => ({
                            ...c,
                            transitionDuration: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-[#11d6ce]"
                      />
                    </label>
                  )}
                </div>

                <div className="space-y-2.5 border-t border-[#e4e7ee] pt-3 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      Volume Klip &amp; Mixing
                    </h4>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateClip(selectedClip.id, (c) => ({ ...c, muted: !c.muted }))
                      }
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        selectedClip.muted
                          ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {selectedClip.muted ? 'Dibisukan' : 'Bisukan'}
                    </button>
                  </div>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                      <span>Level Volume</span>
                      <span className="font-mono-num">{Math.round(selectedClip.volume * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={selectedClip.volume}
                      onChange={(e) =>
                        onUpdateClip(selectedClip.id, (c) => ({
                          ...c,
                          volume: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-[#11d6ce]"
                    />
                  </label>

                  <div>
                    <p className="mb-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Suara Asli Video Saat Ada Musik Latar
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'campur', label: 'Campur' },
                          { id: 'kecil', label: 'Kecil (15%)' },
                          { id: 'bisukan', label: 'Bisukan' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onChangeOriginalAudioMix(m.id)}
                          className={`rounded-md border py-1 text-[11px] font-semibold ${
                            originalAudioMix === m.id
                              ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                              : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Gemini TTS Voiceover / Dubbing */}
                <div className="space-y-2 border-t border-[#e4e7ee] pt-3 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                    <Mic className="h-3.5 w-3.5 text-[#0da898]" />
                    <span>Sulih Suara / Dubbing Gemini</span>
                  </div>
                  <textarea
                    rows={3}
                    value={dubText}
                    onChange={(e) => setDubText(e.target.value)}
                    placeholder="Tulis narasi dubbing atau kosongkan untuk menyuarakan transkrip aktif..."
                    className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] p-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      aria-label="Suara dubbing Gemini"
                      value={dubVoice}
                      onChange={(e) => setDubVoice(e.target.value)}
                      className="rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      {['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr', 'Aoede'].map((v) => (
                        <option key={v} value={v}>
                          Suara {v}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={dubStyle}
                      onChange={(e) => setDubStyle(e.target.value)}
                      placeholder="Gaya bicara"
                      aria-label="Gaya bicara dubbing"
                      className="rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={dubLoading}
                    onClick={handleGenerateTts}
                    className="w-full rounded-lg bg-[#0f172a] py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-[#11d6ce] dark:text-slate-950"
                  >
                    {dubLoading ? 'Menghasilkan Suara...' : 'Buat Dubbing & Tambah ke Trek'}
                  </button>
                </div>
              </div>
            )}

            {tab === 'ai' && (
              <div className="space-y-3">
                <AiModelSelector
                  profiles={aiProfiles}
                  activeProfileId={activeAiConfig.profile.id}
                  activeModel={activeAiConfig.model}
                  onChange={onChangeActiveAi}
                  label="Model Audit AI"
                />
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Model terpilih akan memeriksa frame visual (bila mendukung vision) dan transkrip video untuk memberi saran hook, pencahayaan, dan ritme potongan.
                </p>
                <button
                  type="button"
                  disabled={auditLoading}
                  onClick={handleRunAudit}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] py-2 text-xs font-bold text-white shadow-xs hover:brightness-105 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{auditLoading ? 'Menganalisis Video...' : 'Jalankan Audit Kreatif AI'}</span>
                </button>
                {auditResult && (
                  <div className="rounded-xl border border-[#e4e7ee] bg-[#f8fafc] p-3 text-xs leading-relaxed whitespace-pre-wrap text-slate-700 dark:border-slate-800 dark:bg-[#0f172a] dark:text-slate-200">
                    {auditResult}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {errorMsg && (
          <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
            {errorMsg}
          </p>
        )}
      </div>
    </aside>
  );
};
