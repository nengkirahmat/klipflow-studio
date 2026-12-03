import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Volume2, X } from 'lucide-react';
import { currentIdToken } from '../services/apiClient';

interface LiveAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function pcmFloatToBase64(floatData: Float32Array): string {
  const int16 = new Int16Array(floatData.length);
  for (let i = 0; i < floatData.length; i++) {
    const s = Math.max(-1, Math.min(1, floatData[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export const LiveAssistantModal: React.FC<LiveAssistantModalProps> = ({ isOpen, onClose }) => {
  const [connected, setConnected] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [statusText, setStatusText] = useState('Siap berdiskusi soal hook, pacing, atau musik.');
  const [textInput, setTextInput] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const inCtxRef = useRef<AudioContext | null>(null);
  const outCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nextStartTimeRef = useRef<number>(0);

  const playPcm24k = (b64: string) => {
    const ctx = outCtxRef.current;
    if (!ctx) return;
    const raw = atob(b64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const int16 = new Int16Array(bytes.buffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768;

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.copyToChannel(float32, 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime, nextStartTimeRef.current);
    src.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;
  };

  const stopSession = () => {
    setMicActive(false);
    setConnected(false);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    inCtxRef.current?.close().catch(() => {});
    inCtxRef.current = null;
    outCtxRef.current?.close().catch(() => {});
    outCtxRef.current = null;
    wsRef.current?.close();
    wsRef.current = null;
  };

  useEffect(() => {
    if (!isOpen) stopSession();
    return () => stopSession();
  }, [isOpen]);

  const startSession = async () => {
    try {
      setStatusText('Menghubungkan ke Gemini Live...');
      // The browser WebSocket API cannot set request headers, so the Firebase ID
      // token travels as a query parameter and the server verifies it before
      // opening a paid Gemini Live session.
      const token = await currentIdToken();
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${proto}//${location.host}/api/live?token=${encodeURIComponent(token)}`
      );
      wsRef.current = ws;
      outCtxRef.current = new AudioContext({ sampleRate: 24000 });
      nextStartTimeRef.current = 0;

      ws.onmessage = (evt) => {
        const msg = JSON.parse(evt.data);
        if (msg.ready) {
          setConnected(true);
          setStatusText('Terhubung. Silakan berbicara atau kirim pesan teks.');
        }
        if (msg.audio) playPcm24k(msg.audio);
        if (msg.interrupted) nextStartTimeRef.current = outCtxRef.current?.currentTime || 0;
        if (msg.error) setStatusText(msg.error);
      };

      ws.onclose = () => {
        setConnected(false);
        setMicActive(false);
      };
    } catch (err: any) {
      setStatusText(err?.message || 'Gagal menghubungkan asisten suara.');
    }
  };

  const toggleMic = async () => {
    if (micActive) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      setMicActive(false);
      return;
    }
    try {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        await startSession();
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const ctx = new AudioContext({ sampleRate: 16000 });
      inCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      src.connect(proc);
      proc.connect(ctx.destination);
      proc.onaudioprocess = (e) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          const audio = pcmFloatToBase64(e.inputBuffer.getChannelData(0));
          wsRef.current.send(JSON.stringify({ audio }));
        }
      };
      setMicActive(true);
      setStatusText('Mikrofon aktif — mendengarkan...');
    } catch (err: any) {
      setStatusText(err?.message || 'Izin mikrofon diperlukan untuk suara langsung.');
    }
  };

  const sendTextPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ text: textInput.trim() }));
      setTextInput('');
      setStatusText('Mengirim pertanyaan ke asisten suara...');
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Asisten Suara Gemini Live"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#e4e7ee] bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-center justify-between border-b border-[#e4e7ee] pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Volume2 className="h-5 w-5 text-[#0da898]" />
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Asisten Kreatif Suara Live
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup asisten suara"
            className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-center">
          <p className="text-xs text-slate-600 dark:text-slate-300">{statusText}</p>

          <div className="flex justify-center gap-3">
            {!connected && (
              <button
                type="button"
                onClick={startSession}
                className="rounded-xl border border-[#11d6ce] bg-[#e6faf9] px-4 py-2 text-xs font-semibold text-[#0da898] dark:bg-[#11d6ce]/15 dark:text-[#2dd4bf]"
              >
                Mulai Sesi Live
              </button>
            )}
            <button
              type="button"
              onClick={toggleMic}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white ${
                micActive
                  ? 'bg-red-500 hover:bg-red-600'
                  : 'bg-gradient-to-r from-[#11d6ce] to-[#04c8f6]'
              }`}
            >
              {micActive ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              <span>{micActive ? 'Matikan Mikrofon' : 'Bicara Sekarang'}</span>
            </button>
          </div>

          <form onSubmit={sendTextPrompt} className="flex gap-2 pt-2">
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder="Atau ketik pertanyaan ke asisten suara..."
              className="flex-1 rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={!connected}
              aria-label="Kirim pesan suara"
              className="grid h-8 w-8 place-items-center rounded-lg bg-[#0f172a] text-white disabled:opacity-40 dark:bg-[#11d6ce] dark:text-slate-950"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
