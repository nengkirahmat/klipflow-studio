import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  KeyRound,
  LogIn,
  Plus,
  RefreshCw,
  Save,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AiProfile,
  AiProviderType,
  ApiKeyEnvVar,
  ServerLimitsConfig,
  UserAccount,
  UserRole,
} from '../types/studio';
import { apiFetch } from '../services/apiClient';
import {
  ALLOWED_API_KEY_ENV_VARS,
  ALLOWED_GEMINI_TEXT_MODELS,
  ROOT_ADMIN_EMAIL,
  sanitizeProfileId,
  validateExternalBaseUrl,
} from '../utils/aiConfig';

interface AdminViewProps {
  currentUser: UserAccount | null;
  isSignedIn: boolean;
  isAdmin: boolean;
  profiles: AiProfile[];
  serverLimits: ServerLimitsConfig;
  usersList: UserAccount[];
  loadingUsers: boolean;
  onSignInGoogle: () => Promise<void>;
  onRefreshUsers: () => Promise<void>;
  onSaveServerLimits: (limits: ServerLimitsConfig) => Promise<void>;
  onSaveAiProfile: (profile: Partial<AiProfile>) => Promise<void>;
  onDeleteAiProfile: (profileId: string) => Promise<void>;
  onUpdateUser: (
    target: UserAccount,
    patch: Partial<Pick<UserAccount, 'role' | 'isActive' | 'quotaTokensPerDay' | 'quotaAiJobsPerDay'>>
  ) => Promise<void>;
}

const EMPTY_DRAFT: Partial<AiProfile> & { modelsText: string } = {
  id: '',
  name: '',
  provider: 'openai_compatible',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  availableModels: ['gpt-4o-mini', 'gpt-4o'],
  modelsText: 'gpt-4o-mini, gpt-4o',
  apiKeyEnvVar: 'OPENAI_API_KEY',
  vision: true,
  audio: false,
  enabled: true,
};

export const AdminView: React.FC<AdminViewProps> = ({
  currentUser,
  isSignedIn,
  isAdmin,
  profiles,
  serverLimits,
  usersList,
  loadingUsers,
  onSignInGoogle,
  onRefreshUsers,
  onSaveServerLimits,
  onSaveAiProfile,
  onDeleteAiProfile,
  onUpdateUser,
}) => {
  const [limitsDraft, setLimitsDraft] = useState<ServerLimitsConfig>(serverLimits);
  const [savingLimits, setSavingLimits] = useState(false);

  const [profileDraft, setProfileDraft] = useState<Partial<AiProfile> & { modelsText: string }>(
    EMPTY_DRAFT
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);

  // Booleans for each secret, plus the parsed count of ALLOWED_AI_BASE_URLS
  // (and, for an admin, the entries themselves).
  const [envStatus, setEnvStatus] = useState<Record<string, boolean | number | string[]>>({});
  const [userSearch, setUserSearch] = useState('');
  const [editingQuotaUid, setEditingQuotaUid] = useState<string | null>(null);
  const [quotaTokensInput, setQuotaTokensInput] = useState<number>(250000);
  const [quotaJobsInput, setQuotaJobsInput] = useState<number>(40);

  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setLimitsDraft(serverLimits);
  }, [serverLimits]);

  useEffect(() => {
    apiFetch('/api/ai/env-status')
      .then((r) => r.json())
      .then((d) => setEnvStatus(d || {}))
      .catch(() => {});
  }, []);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return usersList;
    return usersList.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
    );
  }, [usersList, userSearch]);

  const handleLoadProfileIntoEditor = (p: AiProfile) => {
    setProfileDraft({
      ...p,
      modelsText: (p.availableModels || [p.model]).join(', '),
    });
    setErrorMsg('');
    setStatusMsg('');
  };

  const handleFetchRemoteModels = async () => {
    setErrorMsg('');
    setStatusMsg('');
    if (profileDraft.provider === 'openai_compatible') {
      const check = validateExternalBaseUrl(profileDraft.baseUrl || '');
      if (!check.valid) {
        setErrorMsg(check.error || 'Base URL tidak valid.');
        return;
      }
    }
    setLoadingModels(true);
    try {
      const res = await apiFetch('/api/ai/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: profileDraft.id,
          provider: profileDraft.provider,
          baseUrl: profileDraft.baseUrl,
          apiKeyEnvVar: profileDraft.apiKeyEnvVar,
          model: profileDraft.model,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memuat daftar model.');
      const fetched: string[] = Array.isArray(data.models) ? data.models : [];
      if (fetched.length === 0) {
        setErrorMsg('Endpoint tidak mengembalikan daftar model.');
        return;
      }
      setProfileDraft((prev) => ({
        ...prev,
        model: fetched.includes(prev.model || '') ? prev.model : fetched[0],
        availableModels: fetched,
        modelsText: fetched.join(', '),
      }));
      setStatusMsg(`Berhasil memuat ${fetched.length} model dari ${profileDraft.provider === 'gemini' ? 'Gemini' : 'endpoint OpenAI-compatible'}.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memuat daftar model.');
    } finally {
      setLoadingModels(false);
    }
  };

  const handleSaveProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    if (!isAdmin) {
      setErrorMsg(`Masuk terlebih dahulu sebagai Admin (${ROOT_ADMIN_EMAIL}) untuk menyimpan ke Firestore.`);
      return;
    }

    if (profileDraft.provider === 'openai_compatible') {
      const check = validateExternalBaseUrl(profileDraft.baseUrl || '');
      if (!check.valid) {
        setErrorMsg(check.error || 'Base URL endpoint OpenAI-compatible tidak valid.');
        return;
      }
    }

    const modelsList = (profileDraft.modelsText || '')
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const primaryModel = (profileDraft.model || '').trim() || modelsList[0] || 'gpt-4o-mini';

    setSavingProfile(true);
    try {
      await onSaveAiProfile({
        ...profileDraft,
        id: sanitizeProfileId(profileDraft.id || profileDraft.name || 'profile'),
        model: primaryModel,
        availableModels: Array.from(new Set([primaryModel, ...modelsList])).slice(0, 30),
      });
      setStatusMsg(`Profil AI "${profileDraft.name || primaryModel}" berhasil disimpan.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan profil AI.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveLimitsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    if (!isAdmin) {
      setErrorMsg(`Masuk terlebih dahulu sebagai Admin (${ROOT_ADMIN_EMAIL}) untuk memperbarui batas server.`);
      return;
    }
    setSavingLimits(true);
    try {
      await onSaveServerLimits(limitsDraft);
      setStatusMsg('Batas operasional server & kuota default berhasil disimpan.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan batas server.');
    } finally {
      setSavingLimits(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 space-y-5">
      {/* Header */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#e4e7ee] bg-white p-5 dark:border-[#1f2937] dark:bg-[#111827]">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#0da898]" />
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Panel Admin, Pengguna &amp; Konfigurasi Model AI
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Kelola profil Gemini &amp; endpoint OpenAI-compatible, status secret server, kuota harian, dan hak akses pengguna.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isSignedIn ? (
            <button
              type="button"
              onClick={onSignInGoogle}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-4 py-2 text-xs font-bold text-white shadow-xs hover:brightness-105"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Masuk Google Admin</span>
            </button>
          ) : (
            <div className="rounded-xl border border-[#e4e7ee] bg-[#f8fafc] px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {currentUser?.email}
              </span>
              <span className="ml-2 font-mono-num text-[11px] font-bold uppercase text-[#0da898]">
                {isAdmin ? 'ADMIN' : 'USER'}
              </span>
            </div>
          )}
        </div>
      </section>

      {!isAdmin && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200">
          Mode pratinjau: masuk dengan akun Google admin (<strong>{ROOT_ADMIN_EMAIL}</strong> atau akun berhak admin) untuk menyimpan perubahan profil AI, batas kuota, dan manajemen pengguna ke Firestore.
        </div>
      )}

      {statusMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Top Grid: Server Secrets Status + Server Limits */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Server Key Environment Status (No Raw Input Fields) */}
        <section className="lg:col-span-5 rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-3 dark:border-[#1f2937] dark:bg-[#111827]">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#0da898]" />
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Status Kunci API Server (Secrets)
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Demi keamanan, kunci API asli tidak pernah disimpan atau diinput di browser. Atur nilai{' '}
            <code className="font-mono-num text-[11px] text-slate-700 dark:text-slate-200">GEMINI_API_KEY</code>,{' '}
            <code className="font-mono-num text-[11px] text-slate-700 dark:text-slate-200">OPENAI_API_KEY</code>, atau{' '}
            <code className="font-mono-num text-[11px] text-slate-700 dark:text-slate-200">CUSTOM_AI_API_KEY</code>{' '}
            melalui panel <strong>Secrets</strong> server.
          </p>

          <div className="space-y-2 pt-1">
            {(['GEMINI_API_KEY', 'OPENAI_API_KEY', 'CUSTOM_AI_API_KEY'] as const).map((envName) => {
              const active = Boolean(envStatus[envName]);
              return (
                <div
                  key={envName}
                  className="flex items-center justify-between rounded-xl border border-[#e4e7ee] bg-[#f8fafc] px-3 py-2 dark:border-slate-800 dark:bg-[#0f172a]"
                >
                  <span className="font-mono-num text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {envName}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                      active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{active ? 'Terpasang di Server' : 'Belum Diisi'}</span>
                  </span>
                </div>
              );
            })}

            {/*
              The allowlist gets its own row because "I already set it" and "the
              running server has it" are different things: env values are read
              once at start-up, so a count of 0 here means the process predates
              the edit and needs a restart.
            */}
            <div className="rounded-xl border border-[#e4e7ee] bg-[#f8fafc] px-3 py-2 dark:border-slate-800 dark:bg-[#0f172a]">
              <div className="flex items-center justify-between">
                <span className="font-mono-num text-xs font-semibold text-slate-700 dark:text-slate-200">
                  ALLOWED_AI_BASE_URLS
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                    Number(envStatus.ALLOWED_AI_BASE_URLS) > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    {Number(envStatus.ALLOWED_AI_BASE_URLS) > 0
                      ? `${envStatus.ALLOWED_AI_BASE_URLS} entri dibaca server`
                      : 'Server membaca 0 entri'}
                  </span>
                </span>
              </div>
              {Array.isArray(envStatus.allowedAiBaseUrls) && (
                <ul className="mt-1 space-y-0.5">
                  {(envStatus.allowedAiBaseUrls as string[]).map((url) => (
                    <li
                      key={url}
                      className="truncate font-mono-num text-[10px] text-slate-500 dark:text-slate-400"
                    >
                      {url}
                    </li>
                  ))}
                </ul>
              )}
              {Number(envStatus.ALLOWED_AI_BASE_URLS) === 0 && (
                <p className="mt-1 text-[10px] leading-relaxed text-amber-700 dark:text-amber-400">
                  Variabel env dibaca sekali saat server start. Bila Anda baru mengisinya di{' '}
                  <code className="font-mono-num">.env</code>, jalankan ulang server lalu muat ulang
                  halaman ini.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Server Operational Limits & Default Quotas */}
        <section className="lg:col-span-7 rounded-2xl border border-[#e4e7ee] bg-white p-5 dark:border-[#1f2937] dark:bg-[#111827]">
          <form onSubmit={handleSaveLimitsSubmit} className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-[#0da898]" />
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Batas Server &amp; Kuota Bawaan Pengguna
                </h2>
              </div>
              <button
                type="submit"
                disabled={savingLimits || !isAdmin}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f172a] px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-[#11d6ce] dark:text-slate-950"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingLimits ? 'Menyimpan...' : 'Simpan Batas'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Worker Paralel Maks</span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={limitsDraft.maxWorkers}
                  onChange={(e) =>
                    setLimitsDraft((p) => ({ ...p, maxWorkers: Number(e.target.value) || 2 }))
                  }
                  className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Job Aktif / User</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={limitsDraft.maxJobsPerUser}
                  onChange={(e) =>
                    setLimitsDraft((p) => ({ ...p, maxJobsPerUser: Number(e.target.value) || 3 }))
                  }
                  className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Profil AI Bawaan</span>
                <select
                  value={limitsDraft.defaultProfileId}
                  onChange={(e) =>
                    setLimitsDraft((p) => ({ ...p, defaultProfileId: e.target.value }))
                  }
                  className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Kuota Token / Hari</span>
                <input
                  type="number"
                  min={1000}
                  max={10000000}
                  step={5000}
                  value={limitsDraft.defaultTokensPerDay}
                  onChange={(e) =>
                    setLimitsDraft((p) => ({
                      ...p,
                      defaultTokensPerDay: Number(e.target.value) || 250000,
                    }))
                  }
                  className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Kuota Proses AI / Hari</span>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={limitsDraft.defaultAiJobsPerDay}
                  onChange={(e) =>
                    setLimitsDraft((p) => ({
                      ...p,
                      defaultAiJobsPerDay: Number(e.target.value) || 40,
                    }))
                  }
                  className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </label>

              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={limitsDraft.allowLinkDownload}
                    onChange={(e) =>
                      setLimitsDraft((p) => ({ ...p, allowLinkDownload: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#11d6ce]"
                  />
                  <span>Izinkan Impor Tautan Drive</span>
                </label>
              </div>
            </div>
          </form>
        </section>
      </div>

      {/* AI Profiles & OpenAI-Compatible Endpoint Configuration */}
      <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-4 dark:border-[#1f2937] dark:bg-[#111827]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e4e7ee] pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#0da898]" />
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Profil Penyedia &amp; Model AI (Gemini &amp; OpenAI-Compatible)
              </h2>
              <p className="text-[11px] text-slate-500">
                Tambahkan endpoint Gemini atau OpenAI-compatible (OpenAI, OpenRouter, Groq, DeepSeek, dll) agar dapat dipilih oleh pengguna.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setProfileDraft({ ...EMPTY_DRAFT, id: `custom_${Date.now().toString(36)}` })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Buat Profil Baru</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Existing Profiles List */}
          <div className="lg:col-span-5 space-y-2.5">
            {profiles.map((p) => (
              <div
                key={p.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-[#e4e7ee] bg-[#fbfcfe] p-3.5 dark:border-slate-800 dark:bg-[#0f172a]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                      {p.name}
                    </span>
                    <span
                      className={`font-mono-num text-[10px] font-bold uppercase ${
                        p.enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {p.enabled ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </div>
                  <p className="font-mono-num mt-0.5 truncate text-[11px] text-[#0da898]">
                    {p.provider === 'gemini' ? 'Gemini SDK' : p.baseUrl} · {p.model}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Secret: <span className="font-mono-num">{p.apiKeyEnvVar}</span> ·{' '}
                    {p.availableModels.length} model
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleLoadProfileIntoEditor(p)}
                    className="rounded-lg border border-[#e4e7ee] bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Ubah
                  </button>
                  {p.id !== 'gemini-default' && isAdmin && (
                    <button
                      type="button"
                      aria-label={`Hapus profil ${p.name}`}
                      onClick={() => onDeleteAiProfile(p.id)}
                      className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Profile Editor Form */}
          <form
            onSubmit={handleSaveProfileSubmit}
            className="lg:col-span-7 rounded-xl border border-[#e4e7ee] bg-[#f8fafc] p-4 space-y-3 dark:border-slate-800 dark:bg-[#0f172a]"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">ID Profil</span>
                <input
                  type="text"
                  required
                  value={profileDraft.id || ''}
                  onChange={(e) => setProfileDraft((p) => ({ ...p, id: e.target.value }))}
                  placeholder="misal: openai-groq"
                  className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Nama Tampilan Profil</span>
                <input
                  type="text"
                  required
                  value={profileDraft.name || ''}
                  onChange={(e) => setProfileDraft((p) => ({ ...p, name: e.target.value }))}
                  placeholder="misal: Groq Llama / OpenAI"
                  className="w-full rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Jenis Provider</span>
                <select
                  aria-label="Jenis provider AI"
                  value={profileDraft.provider || 'openai_compatible'}
                  onChange={(e) => {
                    const nextProv = e.target.value as AiProviderType;
                    setProfileDraft((p) => ({
                      ...p,
                      provider: nextProv,
                      baseUrl: nextProv === 'gemini' ? '' : p.baseUrl || 'https://api.openai.com/v1',
                      apiKeyEnvVar: nextProv === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY',
                      model: nextProv === 'gemini' ? 'gemini-4-hydrogen' : p.model || 'gpt-4o-mini',
                      modelsText:
                        nextProv === 'gemini'
                          ? ALLOWED_GEMINI_TEXT_MODELS.join(', ')
                          : p.modelsText,
                    }));
                  }}
                  className="w-full rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="gemini">Gemini (Google GenAI SDK)</option>
                  <option value="openai_compatible">OpenAI-Compatible Endpoint (/v1)</option>
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Referensi Secret Server</span>
                <select
                  aria-label="Referensi secret API key server"
                  value={profileDraft.apiKeyEnvVar || 'OPENAI_API_KEY'}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, apiKeyEnvVar: e.target.value as ApiKeyEnvVar }))
                  }
                  className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  {ALLOWED_API_KEY_ENV_VARS.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {profileDraft.provider === 'openai_compatible' && (
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  Base URL Endpoint (Wajib HTTPS)
                </span>
                <input
                  type="url"
                  required
                  value={profileDraft.baseUrl || ''}
                  onChange={(e) => setProfileDraft((p) => ({ ...p, baseUrl: e.target.value }))}
                  placeholder="https://api.openai.com/v1"
                  className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </label>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-600 dark:text-slate-300">Model Utama</span>
                <input
                  type="text"
                  required
                  value={profileDraft.model || ''}
                  onChange={(e) => setProfileDraft((p) => ({ ...p, model: e.target.value }))}
                  placeholder="gpt-4o-mini / gemini-4-hydrogen"
                  className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </label>

              <div className="flex items-end">
                <button
                  type="button"
                  disabled={loadingModels}
                  onClick={handleFetchRemoteModels}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#11d6ce] bg-[#e6faf9] px-3 py-2 text-xs font-semibold text-[#0da898] hover:bg-[#11d6ce] hover:text-white disabled:opacity-50 dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingModels ? 'animate-spin' : ''}`} />
                  <span>{loadingModels ? 'Memuat Model...' : 'Muat Daftar Model'}</span>
                </button>
              </div>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                Daftar Model yang Bisa Dipilih User (pisahkan dengan koma)
              </span>
              <textarea
                rows={2}
                value={profileDraft.modelsText}
                onChange={(e) => setProfileDraft((p) => ({ ...p, modelsText: e.target.value }))}
                placeholder="gpt-4o-mini, gpt-4o, gpt-4.1-mini"
                className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-200">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(profileDraft.vision)}
                    onChange={(e) => setProfileDraft((p) => ({ ...p, vision: e.target.checked }))}
                    className="h-4 w-4 accent-[#11d6ce]"
                  />
                  <span>Vision</span>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(profileDraft.audio)}
                    onChange={(e) => setProfileDraft((p) => ({ ...p, audio: e.target.checked }))}
                    className="h-4 w-4 accent-[#11d6ce]"
                  />
                  <span>Audio</span>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(profileDraft.enabled ?? true)}
                    onChange={(e) => setProfileDraft((p) => ({ ...p, enabled: e.target.checked }))}
                    className="h-4 w-4 accent-[#11d6ce]"
                  />
                  <span>Aktifkan untuk User</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={savingProfile || !isAdmin}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-4 py-2 text-xs font-bold text-white shadow-xs hover:brightness-105 disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingProfile ? 'Menyimpan...' : 'Simpan Profil AI'}</span>
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* User Management & Quotas */}
      <section className="rounded-2xl border border-[#e4e7ee] bg-white p-5 space-y-4 dark:border-[#1f2937] dark:bg-[#111827]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#0da898]" />
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Manajemen Pengguna, Role &amp; Kuota Harian
              </h2>
              <p className="text-[11px] text-slate-500">
                Kelola status aktif pengguna, hak akses admin/user, model aktif, serta batas kuota harian.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Cari email atau nama..."
                className="rounded-lg border border-[#e5e7eb] bg-[#f8fafc] py-1.5 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={onRefreshUsers}
                disabled={loadingUsers}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
                <span>Muat Ulang</span>
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-[#e4e7ee] dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#f8fafc] text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:bg-[#0f172a] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Pengguna</th>
                <th className="px-4 py-3">Peran</th>
                <th className="px-4 py-3">Model Pilihan</th>
                <th className="px-4 py-3">Pemakaian Hari Ini</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e4e7ee] dark:divide-slate-800">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                    {isAdmin
                      ? 'Belum ada pengguna terdaftar selain akun saat ini.'
                      : 'Masuk sebagai Admin untuk melihat daftar pengguna terdaftar.'}
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isRoot = u.email.toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase();
                  const isEditingQuota = editingQuotaUid === u.uid;
                  return (
                    <tr key={u.uid} className="hover:bg-[#f8fafc]/60 dark:hover:bg-slate-900/40">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {u.displayName}
                        </div>
                        <div className="font-mono-num text-[11px] text-slate-500">{u.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Peran untuk ${u.email}`}
                          disabled={isRoot || !isAdmin}
                          value={u.role}
                          onChange={(e) =>
                            onUpdateUser(u, { role: e.target.value as UserRole })
                          }
                          className="rounded-md border border-[#e5e7eb] bg-white px-2 py-1 text-xs font-semibold disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        >
                          <option value="user">User</option>
                          <option value="admin">Admin</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 font-mono-num text-[11px] text-slate-600 dark:text-slate-300">
                        {u.activeAiProfileId} / {u.activeModel}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-[11px]">
                        {isEditingQuota ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              value={quotaJobsInput}
                              onChange={(e) => setQuotaJobsInput(Number(e.target.value) || 40)}
                              className="w-14 rounded border px-1.5 py-0.5 text-xs dark:bg-slate-900"
                              title="Kuota proses AI per hari"
                            />
                            <input
                              type="number"
                              value={quotaTokensInput}
                              onChange={(e) => setQuotaTokensInput(Number(e.target.value) || 250000)}
                              className="w-24 rounded border px-1.5 py-0.5 text-xs dark:bg-slate-900"
                              title="Kuota token per hari"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                await onUpdateUser(u, {
                                  quotaAiJobsPerDay: quotaJobsInput,
                                  quotaTokensPerDay: quotaTokensInput,
                                });
                                setEditingQuotaUid(null);
                              }}
                              className="rounded bg-[#11d6ce] px-2 py-0.5 text-[11px] font-bold text-slate-950"
                            >
                              OK
                            </button>
                          </div>
                        ) : (
                          <div>
                            <div>
                              {u.aiJobsUsedToday}/{u.quotaAiJobsPerDay} tugas
                            </div>
                            <div className="text-slate-400">
                              {u.tokensUsedToday.toLocaleString('id-ID')}/
                              {u.quotaTokensPerDay.toLocaleString('id-ID')} token
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-[11px] font-bold ${
                            u.isActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'
                          }`}
                        >
                          {u.isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-1.5">
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingQuotaUid(u.uid);
                                setQuotaJobsInput(u.quotaAiJobsPerDay);
                                setQuotaTokensInput(u.quotaTokensPerDay);
                              }}
                              className="rounded-md border border-[#e4e7ee] bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              Atur Kuota
                            </button>
                            {!isRoot && (
                              <button
                                type="button"
                                onClick={() => onUpdateUser(u, { isActive: !u.isActive })}
                                className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                                  u.isActive
                                    ? 'bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-300'
                                    : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300'
                                }`}
                              >
                                {u.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
