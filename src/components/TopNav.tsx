import React from 'react';
import {
  Download,
  Film,
  FileText,
  Image as ImageIcon,
  LogIn,
  Mic,
  Moon,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  UserCheck,
} from 'lucide-react';
import type { AiProfile, StudioTab, UserAccount } from '../types/studio';
import { AiModelSelector } from './AiModelSelector';

interface TopNavProps {
  activeTab: StudioTab;
  onSelectTab: (tab: StudioTab) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  userAccount: UserAccount | null;
  isAdmin: boolean;
  onSignInStudio: () => Promise<void>;
  aiProfiles: AiProfile[];
  activeAiProfileId: string;
  activeModel: string;
  onChangeActiveAi: (profileId: string, model: string) => void;
  driveUserEmail: string | null;
  onOpenDrive: () => void;
  onOpenLiveAssistant: () => void;
  onOpenExport: () => void;
}

const BASE_NAV_ITEMS: Array<{
  id: StudioTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'studio', label: 'Studio', icon: Film },
  { id: 'photo', label: 'Editor Foto', icon: ImageIcon },
  { id: 'transcript', label: 'Transkrip & MP3', icon: FileText },
  { id: 'moments', label: 'Momen AI', icon: Sparkles },
  { id: 'export', label: 'Ekspor', icon: Download },
  { id: 'settings', label: 'Pengaturan', icon: Settings },
];

export const TopNav: React.FC<TopNavProps> = ({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  userAccount,
  isAdmin,
  onSignInStudio,
  aiProfiles,
  activeAiProfileId,
  activeModel,
  onChangeActiveAi,
  driveUserEmail,
  onOpenDrive,
  onOpenLiveAssistant,
  onOpenExport,
}) => {
  const showAdminTab = !userAccount || isAdmin;
  const navItems = showAdminTab
    ? [...BASE_NAV_ITEMS, { id: 'admin' as StudioTab, label: 'Admin', icon: ShieldCheck }]
    : BASE_NAV_ITEMS;

  return (
    <header className="sticky top-0 z-30 border-b border-[#e4e7ee] bg-white/95 backdrop-blur-md dark:border-[#1f2937] dark:bg-[#0b1120]/95">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-2 px-4">
        {/* Zone 1: Brand */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] text-white shadow-sm">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M4 7h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" />
              <path d="m17 10 5-3v10l-5-3" />
            </svg>
          </div>
          <div className="hidden sm:block leading-tight">
            <span className="font-display text-sm font-bold tracking-tight text-[#0f172a] dark:text-slate-100">
              Klipflow
            </span>
            <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Studio Editor
            </span>
          </div>
        </div>

        {/* Zone 2: Primary Navigation */}
        <nav aria-label="Navigasi utama" className="flex items-center gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Model Selector + Account + Utility Controls + Primary CTA */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* The photo editor is fully manual, so it shows no model choice. */}
          {activeTab !== 'photo' && (
            <div className="hidden xl:block">
              <AiModelSelector
                compact
                profiles={aiProfiles}
                activeProfileId={activeAiProfileId}
                activeModel={activeModel}
                onChange={onChangeActiveAi}
              />
            </div>
          )}

          <button
            type="button"
            onClick={onOpenLiveAssistant}
            aria-label="Asisten Suara Gemini Live"
            title="Asisten Suara Live"
            className="hidden lg:inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-[#11d6ce]/50 hover:text-[#0da898] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <Mic className="h-3.5 w-3.5 text-[#0da898]" />
            <span>Suara AI</span>
          </button>

          <button
            type="button"
            onClick={onOpenDrive}
            aria-label="Google Drive"
            title={driveUserEmail ? `Drive: ${driveUserEmail}` : 'Hubungkan Google Drive'}
            className="hidden 2xl:inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-[#11d6ce]/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <span className={`h-2 w-2 rounded-full ${driveUserEmail ? 'bg-emerald-500' : 'bg-slate-400'}`} />
            <span className="max-w-[90px] truncate">{driveUserEmail ? 'Drive Aktif' : 'Drive'}</span>
          </button>

          {userAccount ? (
            <button
              type="button"
              onClick={() => onSelectTab('settings')}
              title={`${userAccount.displayName} (${userAccount.role})`}
              className="hidden sm:inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <UserCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span className="max-w-[95px] truncate">{userAccount.displayName}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignInStudio}
              className="hidden sm:inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <LogIn className="h-3.5 w-3.5 text-[#0da898]" />
              <span>Masuk</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
            className="grid h-8 w-8 place-items-center rounded-lg border border-[#e4e7ee] bg-[#f8fafc] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenExport}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-3 py-1.5 text-xs font-bold text-white shadow-[0_6px_16px_rgba(15,209,212,0.28)] transition-all hover:brightness-105"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Ekspor Video</span>
          </button>
        </div>
      </div>
    </header>
  );
};
