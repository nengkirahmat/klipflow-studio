import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error?.message || 'Terjadi kesalahan pada aplikasi.';
    try {
      const parsed = JSON.parse(readable);
      if (parsed?.error && parsed?.operationType) {
        readable = `Akses database (${parsed.operationType} · ${parsed.path || '-'}): ${parsed.error}`;
      }
    } catch {
      // plain error message
    }
    return { hasError: true, message: readable };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#f5f6fa] p-6 dark:bg-[#0b1120]">
          <div className="max-w-md rounded-2xl border border-[#e4e7ee] bg-white p-6 text-center shadow-lg dark:border-slate-800 dark:bg-[#111827]">
            <div className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h1 className="mt-3 font-display text-base font-bold text-slate-900 dark:text-white">
              Gangguan Koneksi atau Izin Studio
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-4 py-2 text-xs font-bold text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Muat Ulang Studio</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
