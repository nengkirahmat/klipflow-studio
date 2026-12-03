import React from 'react';
import {
  Cloud,
  LogIn,
  LogOut,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import type {
  AiProfile,
  StudioSettings,
  UsageLog,
  UserAccount,
  VideoCategory,
} from '../types/studio';
import { AiModelSelector } from './AiModelSelector';
import { normalizeUserUsageForToday } from '../utils/aiConfig';

interface SettingsViewProps {
  settings: StudioSettings;
  theme: 'light' | 'dark';
  userAccount: UserAccount | null;
  usageLogs: UsageLog[];
  aiProfiles: AiProfile[];
  activeAiProfileId: string;
  activeModel: string;
  driveUserEmail: string | null;
  onUpdateSettings: (updater: (prev: StudioSettings) => StudioSettings) => void;
  onChangeActiveAi: (profileId: string, model: string) => void;
  onSignInStudio: () => Promise<void>;
  onSignOutStudio: () => Promise<void>;
  onOpenAdminPanel: () => void;
  onToggleTheme: () => void;
  onOpenDrive: () => void;
  onSignOutDrive: () => Promise<void>;
  onResetDefaults: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  theme,
  userAccount,
  usageLogs,
  aiProfiles,
  activeAiProfileId,
  activeModel,
  driveUserEmail,
  onUpdateSettings,
  onChangeActiveAi,
  onSignInStudio,
  onSignOutStudio,
  onOpenAdminPanel,
  onToggleTheme,
  onOpenDrive,
  onSignOutDrive,
  onResetDefaults,
}) => {
  const usageToday = userAccount ? normalizeUserUsageForToday(userAccount) : null;

  return (
    <div className="mx-auto max-w-[1200px] p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e4e7ee] bg-white p-5 dark:border-[#1f2937] dark:bg-[#111827]">
        <div>
          <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Pengaturan Studio &amp; Pilihan Model AI
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Pilih model AI yang digunakan, pantau kuota harian akun Anda, serta atur preferensi studio dan Google Drive.
          </p>
        </div>
        <button
          type="button"
          onClick={onResetDefaults}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-3 py-2 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Kembalikan Default</span>
        </button>
      </div>

      {/* User Account, Quota & Active AI Model */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-3 dark:border-[#1f2937] dark:bg-[#111827]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-[#0da898]" />
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Akun Pengguna &amp; Kuota Harian
              </h2>
            </div>
            {userAccount?.role === 'admin' && (
              <button
                type="button"
                onClick={onOpenAdminPanel}
                className="inline-flex items-center gap-1 rounded-lg bg-[#e6faf9] px-2.5 py-1 text-[11px] font-bold text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Panel Admin</span>
              </button>
            )}
          </div>

          {userAccount ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-xl border border-[#e4e7ee] bg-[#f8fafc] px-3.5 py-3 dark:border-slate-800 dark:bg-[#0f172a]">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                    {userAccount.displayName}{' '}
                    <span className="font-mono-num text-[11px] uppercase text-[#0da898]">
                      ({userAccount.role})
                    </span>
                  </p>
                  <p className="truncate font-mono-num text-[11px] text-slate-500">
                    {userAccount.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onSignOutStudio}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-600 dark:border-red-900/50 dark:bg-slate-800 dark:text-red-400"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Keluar</span>
                </button>
              </div>

              {usageToday && (
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#e4e7ee] bg-[#f8fafc] p-3 text-xs dark:border-slate-800 dark:bg-[#0f172a]">
                  <div>
                    <p className="text-[11px] text-slate-500">Tugas AI Hari Ini</p>
                    <p className="font-mono-num mt-0.5 text-sm font-bold text-slate-900 dark:text-white">
                      {usageToday.aiJobsUsedToday} / {userAccount.quotaAiJobsPerDay}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Token Terpakai</p>
                    <p className="font-mono-num mt-0.5 text-sm font-bold text-slate-900 dark:text-white">
                      {usageToday.tokensUsedToday.toLocaleString('id-ID')} /{' '}
                      {userAccount.quotaTokensPerDay.toLocaleString('id-ID')}
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[#e4e7ee] bg-[#f8fafc] p-4 space-y-2.5 dark:border-slate-800 dark:bg-[#0f172a]">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Masuk dengan akun Google Anda untuk menyimpan pilihan model AI ke profil cloud, melihat kuota harian, dan menyinkronkan riwayat proses.
              </p>
              <button
                type="button"
                onClick={onSignInStudio}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-4 py-2 text-xs font-bold text-white"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Masuk dengan Google</span>
              </button>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-3 dark:border-[#1f2937] dark:bg-[#111827]">
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            Pemilihan Provider &amp; Model AI
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Pilih profil penyedia (Gemini atau endpoint OpenAI-compatible yang diaktifkan admin) dan model spesifik untuk transkripsi, perbaikan naskah, penerjemahan, dan momen viral.
          </p>
          <AiModelSelector
            profiles={aiProfiles}
            activeProfileId={activeAiProfileId}
            activeModel={activeModel}
            onChange={onChangeActiveAi}
          />
          {usageLogs.length > 0 && (
            <div className="pt-1">
              <p className="mb-1 text-[11px] font-semibold text-slate-500">
                Aktivitas AI Terbaru ({usageLogs.length})
              </p>
              <div className="studio-scroll max-h-24 overflow-y-auto space-y-1 text-[11px]">
                {usageLogs.slice(0, 5).map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between rounded-lg bg-[#f8fafc] px-2.5 py-1 dark:bg-[#0f172a]"
                  >
                    <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                      {log.action} · <span className="font-mono-num text-[#0da898]">{log.model}</span>
                    </span>
                    <span className="font-mono-num text-slate-400">
                      ~{log.tokensEstimated} tok
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* Theme & Workspace */}
        <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-3 dark:border-[#1f2937] dark:bg-[#111827]">
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            Tampilan &amp; Akun Drive
          </h2>
          <div className="flex items-center justify-between rounded-xl border border-[#e4e7ee] bg-[#f8fafc] px-3.5 py-3 dark:border-slate-800 dark:bg-[#0f172a]">
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Tema Studio
              </p>
              <p className="text-[11px] text-slate-500">
                Saat ini: {theme === 'dark' ? 'Mode Gelap' : 'Mode Terang'}
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{theme === 'dark' ? 'Ganti ke Terang' : 'Ganti ke Gelap'}</span>
            </button>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#e4e7ee] bg-[#f8fafc] px-3.5 py-3 dark:border-slate-800 dark:bg-[#0f172a]">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Google Drive
              </p>
              <p className="truncate text-[11px] text-slate-500">
                {driveUserEmail ? `Terhubung: ${driveUserEmail}` : 'Belum terhubung'}
              </p>
            </div>
            {driveUserEmail ? (
              <button
                type="button"
                onClick={onSignOutDrive}
                className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 dark:border-red-900/50 dark:bg-slate-800 dark:text-red-400"
              >
                Keluar
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenDrive}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-3 py-1.5 text-xs font-bold text-white"
              >
                <Cloud className="h-3.5 w-3.5" />
                <span>Hubungkan</span>
              </button>
            )}
          </div>
        </section>

        {/* Clip & AI Defaults */}
        <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-3 dark:border-[#1f2937] dark:bg-[#111827]">
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            Default Momen AI &amp; Audio
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">Jumlah Klip</span>
              <input
                type="number"
                min={1}
                max={10}
                value={settings.clipCount}
                onChange={(e) =>
                  onUpdateSettings((p) => ({
                    ...p,
                    clipCount: Math.max(1, Math.min(10, Number(e.target.value) || 5)),
                  }))
                }
                className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">Kategori Default</span>
              <select
                value={settings.category}
                onChange={(e) =>
                  onUpdateSettings((p) => ({ ...p, category: e.target.value as VideoCategory }))
                }
                className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value="auto">Otomatis</option>
                <option value="podcast">Podcast</option>
                <option value="edukasi">Edukasi</option>
                <option value="ceramah">Ceramah</option>
                <option value="opini">Opini</option>
                <option value="game">Gaming</option>
                <option value="musik">Musik</option>
                <option value="hiburan">Hiburan</option>
              </select>
            </label>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pt-1">
            <input
              type="checkbox"
              checked={settings.normalizeAudio}
              onChange={(e) =>
                onUpdateSettings((p) => ({ ...p, normalizeAudio: e.target.checked }))
              }
              className="h-4 w-4 accent-[#11d6ce]"
            />
            <span>Normalisasi loudness audio otomatis saat ekspor</span>
          </label>
        </section>

        {/* Transcript & Subtitle Defaults */}
        <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-3 dark:border-[#1f2937] dark:bg-[#111827]">
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            Default Transkrip &amp; Subtitle
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">Bahasa Transkrip</span>
              <select
                value={settings.transcribeLang}
                onChange={(e) =>
                  onUpdateSettings((p) => ({ ...p, transcribeLang: e.target.value }))
                }
                className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                <option value="id">Indonesia</option>
                <option value="en">Inggris</option>
                <option value="ms">Melayu</option>
                <option value="auto">Otomatis</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                Maks Karakter/Baris
              </span>
              <input
                type="number"
                min={20}
                max={80}
                value={settings.maxCharsPerLine}
                onChange={(e) =>
                  onUpdateSettings((p) => ({
                    ...p,
                    maxCharsPerLine: Math.max(20, Math.min(80, Number(e.target.value) || 42)),
                  }))
                }
                className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
          </div>
        </section>

        {/* Dubbing Defaults */}
        <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-3 dark:border-[#1f2937] dark:bg-[#111827]">
          <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            Default Sulih Suara (Gemini TTS)
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">Suara Default</span>
              <select
                value={settings.dub.voice}
                onChange={(e) =>
                  onUpdateSettings((p) => ({
                    ...p,
                    dub: { ...p.dub, voice: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                {['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr', 'Aoede'].map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">Gaya Bicara</span>
              <input
                type="text"
                value={settings.dub.style}
                onChange={(e) =>
                  onUpdateSettings((p) => ({
                    ...p,
                    dub: { ...p.dub, style: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
          </div>
        </section>
      </div>
    </div>
  );
};
