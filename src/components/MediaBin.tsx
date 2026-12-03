import React, { useMemo, useRef, useState } from 'react';
import {
  Cloud,
  Film,
  Image as ImageIcon,
  Music,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { MediaAsset, MediaKind } from '../types/studio';
import { formatClock } from '../utils/timecode';

interface MediaBinProps {
  assets: MediaAsset[];
  uploading: boolean;
  onUploadFiles: (files: FileList | File[]) => Promise<void>;
  onAddToTimeline: (asset: MediaAsset) => void;
  onDeleteAsset: (assetId: string) => void;
  onOpenDrive: () => void;
}

export const MediaBin: React.FC<MediaBinProps> = ({
  assets,
  uploading,
  onUploadFiles,
  onAddToTimeline,
  onDeleteAsset,
  onOpenDrive,
}) => {
  const [search, setSearch] = useState('');
  const [filterKind, setFilterKind] = useState<'all' | MediaKind | 'rendered'>('all');
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (filterKind === 'rendered' && a.source !== 'rendered') return false;
      if (filterKind !== 'all' && filterKind !== 'rendered' && a.kind !== filterKind) return false;
      if (q && !a.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [assets, filterKind, search]);

  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await onUploadFiles(e.dataTransfer.files);
    }
  };

  return (
    <aside className="flex h-full min-h-0 flex-col border-r border-[#e4e7ee] bg-white dark:border-[#1f2937] dark:bg-[#111827]">
      <div className="border-b border-[#e4e7ee] p-3 dark:border-[#1f2937]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Pustaka Aset Media
          </h2>
          <button
            type="button"
            onClick={onOpenDrive}
            className="inline-flex items-center gap-1 rounded-md border border-[#e4e7ee] px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-[#11d6ce] hover:text-[#0da898] dark:border-slate-700 dark:text-slate-300"
          >
            <Cloud className="h-3 w-3" />
            <span>Drive</span>
          </button>
        </div>

        {/* Drag and Drop Upload Area */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDropFiles}
          className={`mt-2.5 rounded-xl border border-dashed p-3 text-center transition-colors ${
            isDragOver
              ? 'border-[#11d6ce] bg-[#e6faf9]/60 dark:bg-[#11d6ce]/10'
              : 'border-slate-300 bg-[#f8fafc] dark:border-slate-700 dark:bg-[#0f172a]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="video/*,audio/*,image/*"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex w-full flex-col items-center gap-1 text-xs text-slate-600 hover:text-[#0da898] dark:text-slate-300"
          >
            <Upload className="h-4 w-4 text-[#0da898]" />
            <span className="font-semibold">
              {uploading ? 'Mengunggah media...' : 'Seret & Lepas atau Pilih File'}
            </span>
            <span className="text-[11px] text-slate-400">MP4, WebM, MP3, WAV, JPG, PNG</span>
          </button>
        </div>

        {/* Search & Filter */}
        <div className="mt-2.5 relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari video, musik, atau hasil..."
            aria-label="Cari aset media"
            className="w-full rounded-lg border border-[#e5e7eb] bg-[#f8fafc] py-1.5 pl-8 pr-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#11d6ce] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="mt-2 flex gap-1 overflow-x-auto pb-0.5 text-[11px]">
          {[
            { id: 'all', label: 'Semua' },
            { id: 'video', label: 'Video' },
            { id: 'audio', label: 'Audio' },
            { id: 'image', label: 'Gambar' },
            { id: 'rendered', label: 'Hasil' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterKind(tab.id as any)}
              className={`whitespace-nowrap rounded-md px-2 py-1 font-medium transition-colors ${
                filterKind === tab.id
                  ? 'bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]'
                  : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Asset List (Draggable to Timeline) */}
      <div className="studio-scroll flex-1 overflow-y-auto p-2.5 space-y-2" data-testid="media-bin-list">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-[#e4e7ee] bg-[#f8fafc] p-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            Tidak ada aset yang cocok. Unggah file atau ubah filter pencarian.
          </div>
        ) : (
          filtered.map((asset) => {
            const Icon =
              asset.kind === 'video' ? Film : asset.kind === 'audio' ? Music : ImageIcon;
            return (
              <div
                key={asset.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-klip-asset', JSON.stringify({ assetId: asset.id }));
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                className="group flex items-center justify-between gap-2 rounded-xl border border-[#e4e7ee] bg-[#fbfcfe] p-2.5 transition-colors hover:border-[#11d6ce]/60 dark:border-slate-800 dark:bg-[#0f172a]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {asset.name}
                    </p>
                    <p className="font-mono-num truncate text-[11px] text-slate-400">
                      {formatClock(asset.duration)} · {asset.kind === 'video' ? 'Video' : asset.kind === 'audio' ? 'Audio' : 'Gambar'}
                      {asset.renderSummary ? ` · ${asset.renderSummary}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onAddToTimeline(asset)}
                    aria-label={
                      asset.kind === 'image'
                        ? `Tambahkan ${asset.name} sebagai lapisan gambar di trek G1`
                        : `Tambahkan ${asset.name} ke timeline`
                    }
                    title={
                      asset.kind === 'image'
                        ? 'Tambahkan sebagai gambar di trek G1 (bisa digeser & diatur ukurannya di pratinjau). Seret ke V1 untuk memakai gambar sebagai latar.'
                        : 'Tambahkan ke timeline (atau seret ke trek)'
                    }
                    className="grid h-7 w-7 place-items-center rounded-md border border-[#e4e7ee] bg-white text-slate-700 hover:border-[#11d6ce] hover:text-[#0da898] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  {asset.source !== 'demo' && (
                    <button
                      type="button"
                      onClick={() => onDeleteAsset(asset.id)}
                      aria-label={`Hapus ${asset.name}`}
                      className="grid h-7 w-7 place-items-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
