import React from 'react';
import { Cpu } from 'lucide-react';
import type { AiProfile } from '../types/studio';
import { resolveActiveProfileAndModel } from '../utils/aiConfig';

interface AiModelSelectorProps {
  profiles: AiProfile[];
  activeProfileId: string;
  activeModel: string;
  onChange: (profileId: string, model: string) => void;
  compact?: boolean;
  label?: string;
}

export const AiModelSelector: React.FC<AiModelSelectorProps> = ({
  profiles,
  activeProfileId,
  activeModel,
  onChange,
  compact = false,
  label = 'Model AI Aktif',
}) => {
  const enabledProfiles = profiles.filter((p) => p.enabled);
  const { profile: resolvedProfile, model: resolvedModel } = resolveActiveProfileAndModel(
    enabledProfiles,
    activeProfileId,
    activeModel
  );

  const modelChoices =
    resolvedProfile.availableModels.length > 0
      ? resolvedProfile.availableModels
      : [resolvedProfile.model];

  const handleProfileChange = (nextProfileId: string) => {
    const nextProfile =
      enabledProfiles.find((p) => p.id === nextProfileId) || enabledProfiles[0];
    if (!nextProfile) return;
    onChange(nextProfile.id, nextProfile.model || nextProfile.availableModels[0] || '');
  };

  if (compact) {
    return (
      <div className="flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2 py-1 dark:border-slate-700 dark:bg-slate-900">
        <Cpu className="h-3.5 w-3.5 shrink-0 text-[#0da898]" />
        <select
          aria-label="Pilih profil AI aktif"
          value={resolvedProfile.id}
          onChange={(e) => handleProfileChange(e.target.value)}
          className="max-w-[110px] truncate bg-transparent text-[11px] font-semibold text-slate-700 focus:outline-none dark:text-slate-200"
        >
          {enabledProfiles.map((p) => (
            <option key={p.id} value={p.id} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-white">
              {p.name}
            </option>
          ))}
        </select>
        <span className="text-slate-300 dark:text-slate-700">/</span>
        <select
          aria-label="Pilih model AI aktif"
          value={resolvedModel}
          onChange={(e) => onChange(resolvedProfile.id, e.target.value)}
          className="font-mono-num max-w-[130px] truncate bg-transparent text-[11px] font-medium text-[#0da898] focus:outline-none dark:text-[#2dd4bf]"
        >
          {modelChoices.map((m) => (
            <option key={m} value={m} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-white">
              {m}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#e4e7ee] bg-[#f8fafc] p-3 dark:border-slate-800 dark:bg-[#0f172a]">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
          <Cpu className="h-3.5 w-3.5 text-[#0da898]" />
          <span>{label}</span>
        </div>
        <span className="font-mono-num text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          {resolvedProfile.provider === 'gemini' ? 'Gemini SDK' : 'OpenAI-Compatible'}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <select
          aria-label="Pilih profil penyedia AI"
          value={resolvedProfile.id}
          onChange={(e) => handleProfileChange(e.target.value)}
          className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        >
          {enabledProfiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Pilih model untuk proses AI"
          value={resolvedModel}
          onChange={(e) => onChange(resolvedProfile.id, e.target.value)}
          className="font-mono-num w-full rounded-lg border border-[#e5e7eb] bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        >
          {modelChoices.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};
