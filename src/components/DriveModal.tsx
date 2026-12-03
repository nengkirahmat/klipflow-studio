import React, { useEffect, useState } from 'react';
import { Cloud, Download, LogOut, RefreshCw, X } from 'lucide-react';
import type { DriveFileItem, MediaAsset } from '../types/studio';
import { apiFetch, driveHeaders } from '../services/apiClient';

interface DriveModalProps {
  isOpen: boolean;
  onClose: () => void;
  driveUserEmail: string | null;
  accessToken: string | null;
  onSignIn: () => Promise<string | null>;
  onSignOut: () => Promise<void>;
  onImportedAsset: (asset: MediaAsset) => void;
}

export const DriveModal: React.FC<DriveModalProps> = ({
  isOpen,
  onClose,
  driveUserEmail,
  accessToken,
  onSignIn,
  onSignOut,
  onImportedAsset,
}) => {
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const loadFiles = async (tokenToUse?: string | null) => {
    const tok = tokenToUse || accessToken;
    if (!tok) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/drive/files', {
        headers: { ...driveHeaders(tok) },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memuat file Google Drive.');
      setFiles(data.files || []);
    } catch (err: any) {
      setError(err?.message || 'Gagal membaca Google Drive.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && accessToken) {
      loadFiles(accessToken);
    }
  }, [isOpen, accessToken]);

  if (!isOpen) return null;

  const handleConnect = async () => {
    setError('');
    try {
      const tok = await onSignIn();
      if (tok) await loadFiles(tok);
    } catch (err: any) {
      setError(err?.message || 'Gagal masuk ke akun Google.');
    }
  };

  const handleImport = async (file: DriveFileItem) => {
    if (!accessToken) return;
    setImportingId(file.id);
    setError('');
    try {
      const res = await apiFetch('/api/drive/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...driveHeaders(accessToken),
        },
        body: JSON.stringify({ fileId: file.id, name: file.name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mengimpor file.');
      onImportedAsset(data.asset);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Gagal mengimpor file dari Google Drive.');
    } finally {
      setImportingId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Integrasi Google Drive"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-[#e4e7ee] bg-white shadow-2xl dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-center justify-between border-b border-[#e4e7ee] px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Cloud className="h-5 w-5 text-[#0da898]" />
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Pustaka Google Drive
              </h3>
              <p className="text-xs text-slate-500">
                Impor video, musik MP3, atau gambar langsung ke timeline studio.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog Google Drive"
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!accessToken ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-[#e4e7ee] bg-[#f8fafc] p-8 text-center dark:border-slate-800 dark:bg-[#0f172a]">
              <p className="max-w-md text-sm text-slate-600 dark:text-slate-300">
                Masuk dengan akun Google untuk menjelajahi file media di Google Drive dan menyimpan hasil ekspor video secara otomatis.
              </p>

              {/* Official Google Sign-In Button Styling */}
              <button
                type="button"
                onClick={handleConnect}
                className="mt-5 inline-flex items-center gap-3 rounded-lg border border-[#747775]/40 bg-white px-4 py-2.5 text-sm font-medium text-[#1f1f1f] shadow-xs transition-colors hover:bg-[#f8fafd]"
              >
                <svg className="h-5 w-5" viewBox="0 0 48 48">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>Sign in with Google</span>
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between rounded-xl border border-[#e4e7ee] bg-[#f8fafc] px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-[#0f172a]">
                <span className="text-slate-600 dark:text-slate-300">
                  Terhubung sebagai <strong className="text-slate-900 dark:text-white">{driveUserEmail}</strong>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => loadFiles()}
                    className="inline-flex items-center gap-1 rounded-md border border-[#e4e7ee] bg-white px-2.5 py-1 font-medium text-slate-700 hover:border-[#11d6ce] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                    <span>Muat Ulang</span>
                  </button>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1 font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:bg-slate-800 dark:text-red-400"
                  >
                    <LogOut className="h-3 w-3" />
                    <span>Keluar</span>
                  </button>
                </div>
              </div>

              <div className="studio-scroll max-h-72 overflow-y-auto space-y-2">
                {loading ? (
                  <p className="py-8 text-center text-xs text-slate-400">Memuat daftar media Google Drive...</p>
                ) : files.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">
                    Tidak ada video, audio, atau gambar yang ditemukan di Google Drive Anda.
                  </p>
                ) : (
                  files.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[#e4e7ee] px-3.5 py-2.5 dark:border-slate-800"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {f.name}
                        </p>
                        <p className="font-mono-num text-[11px] text-slate-400">
                          {f.mimeType} {f.size ? `· ${(Number(f.size) / (1024 * 1024)).toFixed(1)} MB` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={importingId === f.id}
                        onClick={() => handleImport(f)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#e6faf9] px-3 py-1.5 text-xs font-semibold text-[#0da898] hover:bg-[#11d6ce] hover:text-white disabled:opacity-50 dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>{importingId === f.id ? 'Mengimpor...' : 'Impor'}</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
