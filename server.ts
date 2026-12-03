import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dns from 'dns/promises';
import { execFile } from 'child_process';
import { promisify } from 'util';
import multer from 'multer';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type LiveServerMessage,
} from '@google/genai';
import { buildFfmpegVideoFilters, getResolutionSize } from './src/utils/timeline.ts';
import { segmentsToAss } from './src/utils/textStyle.ts';
import {
  ALLOWED_API_KEY_ENV_VARS,
  ALLOWED_GEMINI_IMAGE_MODELS,
  ALLOWED_GEMINI_TEXT_MODELS,
  DEFAULT_AI_PROFILES,
  DEFAULT_SERVER_LIMITS,
  isPrivateOrLocalHostname,
  isValidModelName,
  ROOT_ADMIN_EMAIL,
  validateExternalBaseUrl,
} from './src/utils/aiConfig.ts';
import type {
  AiProviderType,
  ApiKeyEnvVar,
  AspectRatioMode,
  ExportSettings,
  ImageOverlay,
  MediaAsset,
  OriginalAudioMix,
  SubtitleConfig,
  TimelineClip,
  TranscriptSegment,
} from './src/types/studio.ts';
import {
  createAuthMiddleware,
  requireUid,
  type AuthedRequest,
} from './src/server/auth.ts';
import {
  ADMIN_SETUP_HELP,
  getAdminAuth,
  getAdminDb,
  initFirebaseAdmin,
  isAdminReady,
} from './src/server/firebaseAdmin.ts';
import { createJobQueue } from './src/server/jobQueue.ts';
import { createRateLimiter } from './src/server/rateLimit.ts';
import { createImageRoutes } from './src/server/imageRoutes.ts';
import { IMAGE_MODEL_RE } from './src/server/imageEdit.ts';
import {
  isBaseUrlAllowed,
  parseAllowedBaseUrls,
  resolveTrustedAiConfig,
  type TrustedAiConfig,
} from './src/server/aiProfile.ts';
import { assertAiQuota, loadServerLimits, QuotaError, recordAiUsage } from './src/server/quota.ts';
import { deleteAsset, listAssets, loadTranscript, recordAsset, saveTranscript } from './src/server/assets.ts';
import { generateWithFallback } from './src/server/aiGenerate.ts';
import { oaiChat, parseJsonArrayLoose } from './src/server/oaiChat.ts';
import { buildMomentsPrompt } from './src/server/momentsPrompt.ts';
import {
  analyzeMedia,
  buildTimelineChunks,
  chunkCacheKey,
  extractChunkAudio,
  extractChunkFrames,
  isDeadChunk,
  isStaticVideo,
  selectFromCandidates,
  snapBoundsToAudio,
  validateClips,
  type MediaSignals,
} from './src/server/momentsPipeline.ts';

/**
 * Cache of per-chunk AI answers (klipai keeps `.ai_cache.json`). In-memory and
 * bounded: the point is to avoid re-billing a chunk while an editor iterates on
 * the same settings, not to survive a restart.
 */
const momentsChunkCache = new Map<string, any[]>();
const MOMENTS_CACHE_MAX = 200;
import { signMediaToken, verifyMediaToken } from './src/server/mediaToken.ts';

const execFileAsync = promisify(execFile);
const PORT = Math.max(1, Number(process.env.PORT) || 3000);
const ROOT_DIR = process.cwd();
const STORAGE_ROOT = path.resolve(ROOT_DIR, 'studio_storage');

/**
 * Firebase uids are opaque alphanumeric strings. Kept deliberately narrow
 * because the uid becomes a path segment on disk.
 */
const UID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const MEDIA_TOKEN_SECRET = String(process.env.MEDIA_TOKEN_SECRET || '').trim();

/**
 * Media URLs live in <video src>, so the token travels in the URL. A short TTL
 * breaks long editing sessions (the browser re-requests ranges as you scrub),
 * so the default is generous and tunable via MEDIA_TOKEN_TTL_MINUTES.
 */
const MEDIA_TOKEN_TTL_MS =
  Math.max(1, Number(process.env.MEDIA_TOKEN_TTL_MINUTES) || 360) * 60 * 1000;

/** Only base URLs listed here may ever receive a server-side API key. */
const ALLOWED_AI_BASE_URLS = parseAllowedBaseUrls(process.env.ALLOWED_AI_BASE_URLS);

/**
 * Firebase web config, read at runtime rather than imported: the bundler would
 * inline a JSON import but the type checker would need resolveJsonModule.
 */
const FIREBASE_APPLET_CONFIG: any = (() => {
  try {
    const raw = fs.readFileSync(path.resolve(ROOT_DIR, 'firebase-applet-config.json'), 'utf-8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
})();

const PROJECT_ID =
  typeof FIREBASE_APPLET_CONFIG?.projectId === 'string' ? FIREBASE_APPLET_CONFIG.projectId : '';

/** Named Firestore database — the client opens the same one (firebaseStudio.ts:46). */
const FIRESTORE_DATABASE_ID =
  typeof FIREBASE_APPLET_CONFIG?.firestoreDatabaseId === 'string'
    ? FIREBASE_APPLET_CONFIG.firestoreDatabaseId
    : '';
const BUCKETS = {
  demo: path.join(STORAGE_ROOT, 'demo'),
  uploads: path.join(STORAGE_ROOT, 'uploads'),
  exports: path.join(STORAGE_ROOT, 'exports'),
  audio: path.join(STORAGE_ROOT, 'audio'),
  images: path.join(STORAGE_ROOT, 'images'),
  tmp: path.join(STORAGE_ROOT, 'tmp'),
} as const;

for (const dir of Object.values(BUCKETS)) {
  fs.mkdirSync(dir, { recursive: true });
}

const SAFE_NAME_RE = /^[A-Za-z0-9_.-]{1,120}$/;

/**
 * Buckets whose contents are shared sample media rather than user uploads.
 * Demo assets are generated testsrc/aevalsrc output, identical for everyone and
 * containing no user data, so they stay readable without an owner token.
 */
const SHARED_BUCKETS = new Set<keyof typeof BUCKETS>(['demo']);

/**
 * Resolves a media file on disk.
 *
 * For user buckets the file lives under the owner's uid
 * (`studio_storage/uploads/<uid>/clip-ab12.mp4`), so ownership is a property of
 * the path itself rather than something a caller can assert.
 */
function resolveMediaPath(
  bucket: keyof typeof BUCKETS,
  filename: string,
  uid?: string
): string | null {
  if (!SAFE_NAME_RE.test(filename)) return null;

  if (SHARED_BUCKETS.has(bucket)) {
    const base = BUCKETS[bucket];
    const resolved = path.resolve(base, filename);
    if (!resolved.startsWith(base + path.sep)) return null;
    return resolved;
  }

  if (!uid || !UID_RE.test(uid)) return null;
  const base = path.resolve(BUCKETS[bucket], uid);
  const resolved = path.resolve(base, filename);
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

/** Ensures the per-uid directory for a bucket exists, then returns it. */
function userBucketDir(bucket: keyof typeof BUCKETS, uid: string): string {
  if (!UID_RE.test(uid)) {
    throw new Error('UID tidak valid untuk direktori media.');
  }
  const dir = path.resolve(BUCKETS[bucket], uid);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Builds a signed media URL for the owner of the file. */
function buildMediaUrl(bucket: keyof typeof BUCKETS, uid: string, filename: string): string {
  const base = `/api/media/${bucket}/${filename}`;
  if (SHARED_BUCKETS.has(bucket)) return base;
  if (!MEDIA_TOKEN_SECRET) {
    throw new Error(
      'MEDIA_TOKEN_SECRET belum dikonfigurasi, sehingga URL media tidak dapat ditandatangani.'
    );
  }
  const token = signMediaToken({ uid, bucket, filename }, MEDIA_TOKEN_SECRET, MEDIA_TOKEN_TTL_MS);
  return `${base}?t=${encodeURIComponent(token)}`;
}

/**
 * Maps a media URL back to a local file for processing (transcode, export,
 * transcribe). The caller's uid is required for user buckets, so one user can
 * never pull another user's file into a render.
 */
function resolveMediaUrlToLocal(url: string, uid?: string): string | null {
  if (!url || typeof url !== 'string') return null;
  const clean = url.split('?')[0];
  const match = clean.match(/^\/api\/media\/(demo|uploads|exports|audio|images)\/([A-Za-z0-9_.-]{1,120})$/);
  if (!match) return null;
  const bucket = match[1] as keyof typeof BUCKETS;
  const local = resolveMediaPath(bucket, match[2], uid);
  if (!local || !fs.existsSync(local)) return null;
  return local;
}

function resolveServerApiKey(envVarName?: string): string {
  const safeName = ALLOWED_API_KEY_ENV_VARS.includes(envVarName as ApiKeyEnvVar)
    ? (envVarName as ApiKeyEnvVar)
    : 'GEMINI_API_KEY';
  if (safeName === 'NONE') return '';
  return String(process.env[safeName] || '').trim();
}

function getAiClient(envVarName: ApiKeyEnvVar = 'GEMINI_API_KEY'): GoogleGenAI {
  const apiKey = resolveServerApiKey(envVarName) || String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(`${envVarName} belum dikonfigurasi di environment server / Secrets.`);
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
      // v1beta is required, not cosmetic. Verified against the live API: on the
      // SDK's default v1 endpoint, gemini-3.5-transcribe and gemini-3-flash-preview
      // return 404, and the TTS models reject the request with
      // "Unknown name speechConfig". Both work on v1beta, as does the Live API.
      apiVersion: 'v1beta',
    },
  });
}

/** Reads a saved AI profile, falling back to the built-in defaults. */
async function fetchStoredAiProfile(id: string): Promise<any | null> {
  const db = getAdminDb();
  if (!db) {
    throw new Error('Server belum terhubung ke Firestore, profil AI tidak dapat diverifikasi.');
  }
  const snap = await db.doc(`aiProfiles/${id}`).get();
  if (snap.exists) return snap.data();
  return DEFAULT_AI_PROFILES.find((p) => p.id === id) || null;
}

/** Turns a stored profile into the effective config and applies the key gate. */
function toTrustedConfig(stored: any, requestedModel?: string): TrustedAiConfig {
  const cfg = resolveTrustedAiConfig(stored, requestedModel);
  if (!cfg.profileId) cfg.profileId = String(stored?.id || '').trim();

  // A server-side secret may only ever travel to an operator-approved endpoint.
  if (
    cfg.provider === 'openai_compatible' &&
    cfg.apiKeyEnvVar !== 'NONE' &&
    !isBaseUrlAllowed(cfg.baseUrl, ALLOWED_AI_BASE_URLS)
  ) {
    // The parsed count is what makes this diagnosable: an empty allowlist means
    // `.env` was edited after the process started (it is read once, at import),
    // while a non-zero count means the entry simply does not match.
    throw new Error(
      `Base URL "${cfg.baseUrl}" tidak ada di ALLOWED_AI_BASE_URLS, jadi kunci rahasia server tidak dikirim ke sana. ` +
        (ALLOWED_AI_BASE_URLS.length === 0
          ? 'Server membaca 0 entri dari ALLOWED_AI_BASE_URLS: isi variabel itu di .env (atau Secrets) lalu JALANKAN ULANG server — nilainya hanya dibaca saat proses start.'
          : `Server membaca ${ALLOWED_AI_BASE_URLS.length} entri dari ALLOWED_AI_BASE_URLS; pastikan salah satunya sama persis dengan Base URL di atas (termasuk jalur seperti /v1, tanpa garis miring di akhir).`)
    );
  }
  return cfg;
}

/**
 * Reads only a profile's shape — provider and enabled flag.
 *
 * Used to answer "can this feature run on the active profile at all?" before the
 * allowlist gate is consulted. The gate refuses an OpenAI-compatible profile
 * whose endpoint is not allow-listed, which meant a user on such a profile saw a
 * base-URL error from a feature that is Gemini-only regardless, and went looking
 * for the wrong problem.
 */
async function loadProfileShape(
  profileId: unknown
): Promise<{ provider: AiProviderType; enabled: boolean }> {
  const id = String(profileId || '').trim() || DEFAULT_SERVER_LIMITS.defaultProfileId;
  const stored = await fetchStoredAiProfile(id);
  if (!stored) {
    throw new Error(`Profil AI "${id}" tidak ditemukan di server.`);
  }
  return {
    provider: stored.provider === 'openai_compatible' ? 'openai_compatible' : 'gemini',
    enabled: stored.enabled !== false,
  };
}

/**
 * Loads the AI profile from Firestore and derives the effective configuration.
 *
 * SECURITY: this replaces the old `normalizeIncomingAiConfig(req.body)`, which
 * read `baseUrl` and `apiKeyEnvVar` straight from the request. That let any
 * caller point the server at their own HTTPS endpoint and receive the server's
 * Gemini/OpenAI key in the Authorization header. The request now supplies only a
 * profile id and an optional model; the endpoint and the secret to use are
 * decided entirely by server-side state.
 */
async function loadTrustedAiConfig(
  profileId: unknown,
  requestedModel: unknown
): Promise<TrustedAiConfig> {
  const id = String(profileId || '').trim() || DEFAULT_SERVER_LIMITS.defaultProfileId;
  const stored = await fetchStoredAiProfile(id);
  if (!stored) {
    throw new Error(`Profil AI "${id}" tidak ditemukan di server.`);
  }
  const cfg = toTrustedConfig(stored, String(requestedModel || '').trim() || undefined);
  if (!cfg.profileId) cfg.profileId = id;
  return cfg;
}

/**
 * Model families this app cannot drive. They advertise `generateContent` but
 * serve a different job — offering them in the editor would only produce
 * failing runs, so they are filtered out of the model list.
 */
const NON_TEXT_GEMINI_MODEL_RE =
  /(image|tts|lyria|veo|imagen|embedding|aqa|robotics|computer-use|deep-research|antigravity|nano-banana)/i;

/**
 * Asks the Gemini API which models the configured key can actually use.
 * Returns [] on any failure so the caller can fall back to a static list.
 */
async function fetchGeminiModelList(apiKey: string): Promise<string[]> {
  try {
    const resp = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
      // Key in a header rather than the query string, so it never appears in URLs
      // or intermediate logs.
      { headers: { 'x-goog-api-key': apiKey } }
    );
    if (!resp.ok) return [];
    const data: any = await resp.json();
    const list: any[] = Array.isArray(data?.models) ? (data.models as any[]) : [];
    const names: string[] = list
      .filter(
        (m: any) =>
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m: any) => String(m?.name || '').replace(/^models\//, '').trim())
      .filter((n: string) => isValidModelName(n) && !NON_TEXT_GEMINI_MODEL_RE.test(n));
    return Array.from(new Set(names)).sort();
  } catch {
    return [];
  }
}

/**
 * The image-capable half of the same live model list.
 *
 * The filter is inverted rather than the request duplicated: `fetchGeminiModelList`
 * exists to keep image models out of the chat picker, and the "Foto AI" tab needs
 * exactly the names it throws away. Sharing the fetch keeps one source of truth
 * for "what can this key actually use".
 */
async function fetchGeminiImageModelList(apiKey: string): Promise<string[]> {
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
      headers: { 'x-goog-api-key': apiKey },
    });
    if (!resp.ok) return [];
    const data: any = await resp.json();
    const list: any[] = Array.isArray(data?.models) ? (data.models as any[]) : [];
    const names: string[] = list
      .filter(
        (m: any) =>
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m: any) => String(m?.name || '').replace(/^models\//, '').trim())
      .filter((n: string) => isValidModelName(n) && IMAGE_MODEL_RE.test(n));
    return Array.from(new Set(names)).sort();
  } catch {
    return [];
  }
}

/** Models that accept audio input, in preference order for transcription. */
const AUDIO_CAPABLE_MODELS = ['gemini-3.5-transcribe', 'gemini-4-hydrogen', 'gemini-3.5-flash'];
/** Models that synthesise speech, in preference order for dubbing. */
const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];

/**
 * Task-specific families. A transcription or speech model cannot answer a
 * JSON-mode request, so offering one as a substitute turns a clean "model busy"
 * into a confusing "JSON mode is not enabled for this model".
 */
const SPECIALIST_MODEL_RE = /(transcribe|tts|live|embedding|image|lyria|robotics)/i;

/**
 * Candidates safe for the JSON-mode calls (improve, translate, moments,
 * segment-structuring): the chosen model plus profile siblings that are not
 * task-specific specialists.
 */
function jsonCapableCandidates(cfg: TrustedAiConfig): string[] {
  return Array.from(new Set([cfg.model, ...cfg.availableModels])).filter(
    (model) => !SPECIALIST_MODEL_RE.test(model)
  );
}

/**
 * Generates content, retrying the chosen model once and then trying the
 * profile's other models (see src/server/aiGenerate.ts). Overload is per-model
 * and intermittent, so a fixed choice fails unpredictably.
 */
function geminiGenerate(
  client: GoogleGenAI,
  cfg: TrustedAiConfig,
  requestFor: (model: string, isPrimary: boolean) => any,
  candidates?: string[]
) {
  return generateWithFallback(client as any, cfg, requestFor, {
    candidates,
    onSubstitute: (chosen, used) =>
      console.warn(`[ai] ${chosen} tidak tersedia, memakai ${used} sebagai gantinya.`),
  });
}

/**
 * Gemini's OpenAI-compatible surface. The `klipai` project talks to Gemini this
 * way rather than through the native SDK, because plain chat completions impose
 * no structured-output requirement — a model that cannot do JSON mode still
 * works, as long as it is asked for JSON in the prompt and the reply is parsed
 * leniently.
 */
const GEMINI_OPENAI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';

/**
 * Sends a plain-text chat request for a profile, picking the right endpoint:
 * Gemini's OpenAI-compatible surface, or the profile's own gateway.
 */
async function chatWithProfile(
  cfg: TrustedAiConfig,
  model: string,
  prompt: string,
  media?: { frames?: Array<{ ts: number; b64: string }>; audioB64?: string }
): Promise<{ content: string; usedFrames: boolean; usedAudio: boolean }> {
  const apiKey = resolveServerApiKey(cfg.apiKeyEnvVar);
  if (cfg.apiKeyEnvVar !== 'NONE' && !apiKey) {
    throw new Error(`Secret "${cfg.apiKeyEnvVar}" belum tersedia di server.`);
  }

  const baseUrl =
    cfg.provider === 'openai_compatible' ? await assertSafeRemoteBaseUrl(cfg.baseUrl) : GEMINI_OPENAI_BASE;

  const result = await oaiChat({
    baseUrl,
    apiKey,
    model,
    prompt,
    frames: media?.frames,
    audioB64: media?.audioB64,
  });
  return { content: result.content, usedFrames: result.usedFrames, usedAudio: result.usedAudio };
}

/**
 * Transcribes a media file into timestamped segments, on demand.
 *
 * klipai always has a transcript because Whisper runs as part of its pipeline.
 * This app keeps transcripts per asset, but when one is missing the moment
 * search produces it here rather than failing with "no results".
 */
async function transcribeMediaToSegments(
  localPath: string,
  cfg: TrustedAiConfig,
  language = 'id',
  runQueued: <T>(fn: () => Promise<T>) => Promise<T> = (fn) => fn()
): Promise<TranscriptSegment[]> {
  const tmpAudio = path.join(BUCKETS.tmp, `tr_${crypto.randomBytes(4).toString('hex')}.mp3`);
  try {
    await runQueued(() =>
      execFileAsync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-i', localPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-f', 'mp3', tmpAudio,
      ])
    );

    const prompt =
      `Transkrip audio ini dalam bahasa (${language || 'otomatis'}) dengan penanda waktu per kalimat alami.\n` +
      'Jawab HANYA dengan JSON array valid, tanpa teks lain:\n' +
      '[{"start": 0.0, "end": 3.5, "text": "..."}]\n' +
      'Jika audio hanya berisi musik tanpa ucapan, kembalikan [].';

    const models = [cfg.model, ...cfg.availableModels.filter((m) => m !== cfg.model)].slice(0, 3);
    let lastError: any = null;

    for (const model of models) {
      try {
        const { content: text } = await chatWithProfile(cfg, model, prompt);
        const parsed = parseJsonArrayLoose(text);
        const segments: TranscriptSegment[] = parsed
          .map((s: any, idx: number) => ({
            id: `seg_${Date.now()}_${idx}`,
            start: Number(Number(s?.start ?? 0).toFixed(2)),
            end: Number(Math.max(Number(s?.start ?? 0) + 0.5, Number(s?.end ?? 1)).toFixed(2)),
            text: String(s?.text ?? '').trim(),
          }))
          .filter((s: TranscriptSegment) => s.text.length > 0);
        if (segments.length > 0) return segments;
      } catch (err: any) {
        lastError = err;
        console.warn(`[moments] transkripsi otomatis gagal dengan ${model}: ${String(err?.message || err).slice(0, 140)}`);
      }
    }

    if (lastError) {
      console.warn('[moments] transkripsi otomatis tidak menghasilkan segmen:', String(lastError?.message).slice(0, 160));
    }
    return [];
  } finally {
    fs.rmSync(tmpAudio, { force: true });
  }
}

/** Translates a thrown error into an HTTP response code and message. */
function sendError(res: Response, err: any, fallback: string): void {
  if (err instanceof QuotaError) {
    res.status(err.status).json({ error: err.reason });
    return;
  }
  res.status(500).json({ error: err?.message || fallback });
}

/**
 * Validates a full URL (path and query intact) before the server fetches it.
 *
 * `assertSafeRemoteBaseUrl` normalises to origin + path, which is right for a
 * base URL but drops the query string — and a signed image URL often carries its
 * credentials there. So the checks are shared and the return value is not.
 */
async function assertSafeRemoteFetchUrl(rawUrl: string): Promise<string> {
  const trimmed = String(rawUrl || '').trim();
  const check = validateExternalBaseUrl(trimmed);
  if (!check.valid) {
    throw new Error(check.error || 'URL gambar yang dikembalikan gateway tidak valid.');
  }
  const hostname = new URL(trimmed).hostname;
  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isPrivateOrLocalHostname(rec.address)) {
        throw new Error('Akses ke host atau IP privat ditolak oleh proteksi SSRF.');
      }
    }
  } catch (err: any) {
    if (err?.message?.includes('SSRF')) throw err;
    throw new Error(`Hostname "${hostname}" tidak dapat diresolusi.`);
  }
  return trimmed;
}

/**
 * Admin check for the one workflow that legitimately needs to probe an endpoint
 * that is not saved yet: discovering models for a profile an admin is editing.
 */
async function isAdminUser(uid: string, email?: string): Promise<boolean> {
  if (email && email.toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase()) return true;
  const db = getAdminDb();
  if (!db) return false;
  try {
    const [userSnap, adminSnap] = await Promise.all([
      db.doc(`users/${uid}`).get(),
      db.doc(`admins/${uid}`).get(),
    ]);
    const data = userSnap.data() as any;
    if (data?.role === 'admin' && data?.isActive !== false) return true;
    return adminSnap.exists;
  } catch {
    return false;
  }
}

async function assertSafeRemoteBaseUrl(rawUrl: string): Promise<string> {
  const check = validateExternalBaseUrl(rawUrl);
  if (!check.valid) {
    throw new Error(check.error || 'Base URL endpoint eksternal tidak valid.');
  }
  const hostname = new URL(check.normalizedUrl).hostname;
  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isPrivateOrLocalHostname(rec.address)) {
        throw new Error('Akses ke host atau IP privat ditolak oleh proteksi SSRF.');
      }
    }
  } catch (err: any) {
    if (err?.message?.includes('SSRF')) throw err;
    throw new Error(`Hostname endpoint "${hostname}" tidak dapat diresolusi.`);
  }
  return check.normalizedUrl;
}

function extractJsonArrayFromText(rawText: string): any[] {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.segments)) return parsed.segments;
    if (Array.isArray(parsed?.moments)) return parsed.moments;
    if (Array.isArray(parsed?.items)) return parsed.items;
  } catch {
    const startIdx = cleaned.indexOf('[');
    const endIdx = cleaned.lastIndexOf(']');
    if (startIdx >= 0 && endIdx > startIdx) {
      try {
        const sliced = JSON.parse(cleaned.slice(startIdx, endIdx + 1));
        if (Array.isArray(sliced)) return sliced;
      } catch {
        // ignore fallback failure
      }
    }
  }
  return [];
}

async function callOpenAiCompatibleChat(params: {
  baseUrl: string;
  apiKeyEnvVar: ApiKeyEnvVar;
  model: string;
  messages: any[];
  temperature?: number;
}): Promise<string> {
  const safeBase = await assertSafeRemoteBaseUrl(params.baseUrl);

  // Defence in depth: never attach a server secret to an endpoint the operator
  // has not explicitly approved, even if the stored profile slipped through.
  if (params.apiKeyEnvVar !== 'NONE' && !isBaseUrlAllowed(safeBase, ALLOWED_AI_BASE_URLS)) {
    throw new Error(
      `Base URL "${safeBase}" tidak ada di ALLOWED_AI_BASE_URLS, jadi kunci rahasia server tidak dikirim ke sana.`
    );
  }

  const apiKey = resolveServerApiKey(params.apiKeyEnvVar);
  if (params.apiKeyEnvVar !== 'NONE' && !apiKey) {
    throw new Error(
      `Secret "${params.apiKeyEnvVar}" belum diisi di server/Secrets. Tambahkan pada panel Secrets agar endpoint OpenAI-compatible dapat digunakan.`
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const resp = await fetch(`${safeBase}/chat/completions`, {
    method: 'POST',
    headers,
    redirect: 'error',
    body: JSON.stringify({
      model: params.model,
      messages: params.messages,
      temperature: params.temperature ?? 0.3,
    }),
  });

  const payload: any = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(
      payload?.error?.message ||
        payload?.message ||
        `Endpoint OpenAI-compatible merespons HTTP ${resp.status}.`
    );
  }
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part: any) => part?.text || '').join('\n');
  }
  return '';
}

async function probeMedia(filePath: string): Promise<{ duration: number; width?: number; height?: number; hasAudio: boolean }> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration:stream=codec_type,width,height',
      '-of', 'json',
      filePath,
    ]);
    const data = JSON.parse(stdout || '{}');
    const duration = Math.max(0, Number(data?.format?.duration) || 0);
    const streams = Array.isArray(data?.streams) ? data.streams : [];
    const vStream = streams.find((s: any) => s.codec_type === 'video');
    const aStream = streams.find((s: any) => s.codec_type === 'audio');
    return {
      duration: Number(duration.toFixed(2)),
      width: vStream?.width ? Number(vStream.width) : undefined,
      height: vStream?.height ? Number(vStream.height) : undefined,
      hasAudio: Boolean(aStream),
    };
  } catch {
    return { duration: 0, hasAudio: false };
  }
}

async function ensureDemoAssets() {
  const demoPodcast = path.join(BUCKETS.demo, 'demo_podcast.mp4');
  const demoBroll = path.join(BUCKETS.demo, 'demo_broll.mp4');
  const bgmLofi = path.join(BUCKETS.demo, 'bgm_lofi.mp3');
  const bgmCinematic = path.join(BUCKETS.demo, 'bgm_cinematic.mp3');
  const bgmUpbeat = path.join(BUCKETS.demo, 'bgm_upbeat.mp3');

  const tasks: Array<Promise<unknown>> = [];

  if (!fs.existsSync(demoPodcast)) {
    tasks.push(
      execFileAsync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=16',
        '-f', 'lavfi', '-i', 'aevalsrc=0.06*sin(2*PI*220*t)+0.04*sin(2*PI*330*t):s=44100:d=16',
        '-vf', 'hue=h=25*t',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart',
        demoPodcast,
      ]).catch(() => {})
    );
  }

  if (!fs.existsSync(demoBroll)) {
    tasks.push(
      execFileAsync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'gradients=s=1280x720:r=30:d=8:speed=0.6:c0=#0f172a:c1=#11d6ce:c2=#04c8f6:c3=#5b5bd6',
        '-f', 'lavfi', '-i', 'aevalsrc=0.05*sin(2*PI*261.6*t)+0.04*sin(2*PI*392*t):s=44100:d=8',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart',
        demoBroll,
      ]).catch(() =>
        // Fallback if gradients filter is absent in FFmpeg 4.4
        execFileAsync('ffmpeg', [
          '-y', '-loglevel', 'error',
          '-f', 'lavfi', '-i', 'mandelbrot=size=1280x720:rate=30',
          '-f', 'lavfi', '-i', 'aevalsrc=0.05*sin(2*PI*261.6*t):s=44100:d=8',
          '-t', '8',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart',
          demoBroll,
        ])
      ).catch(() => {})
    );
  }

  const synthTracks: Array<[string, string]> = [
    [bgmLofi, '0.09*sin(2*PI*196*t)*(0.6+0.4*sin(2*PI*1.2*t))+0.06*sin(2*PI*293.6*t)'],
    [bgmCinematic, '0.09*sin(2*PI*146.8*t)+0.07*sin(2*PI*220*t)+0.05*sin(2*PI*329.6*t)'],
    [bgmUpbeat, '0.08*sin(2*PI*261.6*t)*(0.5+0.5*sin(2*PI*2.4*t))+0.06*sin(2*PI*523.2*t)'],
  ];

  for (const [target, expr] of synthTracks) {
    if (!fs.existsSync(target)) {
      tasks.push(
        execFileAsync('ffmpeg', [
          '-y', '-loglevel', 'error',
          '-f', 'lavfi', '-i', `aevalsrc=${expr}:s=44100:d=24`,
          '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '128k',
          target,
        ]).catch(() => {})
      );
    }
  }

  await Promise.all(tasks);
}

const uploadStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const uid = (req as AuthedRequest).auth?.uid;
    if (!uid || !UID_RE.test(uid)) {
      cb(new Error('Unggahan ditolak: tidak ada pengguna terautentikasi.'), '');
      return;
    }
    cb(null, userBucketDir('uploads', uid));
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin';
    const stem = path
      .basename(file.originalname || 'media', path.extname(file.originalname || ''))
      .replace(/[^A-Za-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'media';
    const rand = crypto.randomBytes(8).toString('hex');
    cb(null, `${stem}-${rand}${ext}`);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: 250 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const allowed = new Set([
      '.mp4', '.mov', '.webm', '.mkv', '.avi',
      '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac',
      '.jpg', '.jpeg', '.png', '.webp',
    ]);
    if (allowed.has(ext)) cb(null, true);
    else cb(new Error(`Format file ${ext || 'tidak dikenal'} tidak didukung.`));
  },
});

function inferKind(ext: string): 'video' | 'audio' | 'image' {
  const lower = ext.toLowerCase();
  if (['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(lower)) return 'audio';
  if (['.jpg', '.jpeg', '.png', '.webp'].includes(lower)) return 'image';
  return 'video';
}

function mapTransitionToXfade(t: string): string {
  switch (t) {
    case 'fade':
    case 'crossfade':
      return 'fade';
    case 'slide-left':
      return 'slideleft';
    case 'slide-right':
      return 'slideright';
    case 'wipe':
      return 'wipeleft';
    case 'zoom':
      return 'smoothup';
    default:
      return 'fade';
  }
}

async function startServer() {
  await ensureDemoAssets();

  const app = express();

  // ---- Firebase Admin: ID-token verification + Firestore access -----------
  const adminStatus = initFirebaseAdmin(PROJECT_ID, FIRESTORE_DATABASE_ID);
  if (!adminStatus.ready) {
    console.error(`\n[FATAL] ${ADMIN_SETUP_HELP}\nDetail: ${adminStatus.error}\n`);
  }
  if (!MEDIA_TOKEN_SECRET) {
    console.error(
      '\n[FATAL] MEDIA_TOKEN_SECRET belum diset, sehingga URL media tidak dapat ditandatangani.\n' +
        'Generate: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"\n'
    );
  }

  const serverLimits = await loadServerLimits();
  const ffmpegQueue = createJobQueue(serverLimits.maxWorkers);
  const rateLimiter = createRateLimiter({ capacity: 60, refillPerSec: 1 });

  // ---- Authentication ------------------------------------------------------
  const verifyIdToken = async (token: string) => {
    const auth = getAdminAuth();
    if (!auth) throw new Error('Firebase Admin tidak siap.');
    const decoded = await auth.verifyIdToken(token);
    return { uid: decoded.uid, email: decoded.email };
  };

  const authMiddleware = createAuthMiddleware(
    { verifyIdToken },
    // Media carries its identity in a signed URL query token instead of a header,
    // because <video src> / <img src> cannot send an Authorization header.
    { allowlist: [/^\/health$/, /^\/media\//] }
  );

  // Strict mode: without Admin credentials every guarded call is refused
  // outright rather than silently served unauthenticated.
  app.use('/api', (req: Request, res: Response, next) => {
    if (isAdminReady() && MEDIA_TOKEN_SECRET) {
      next();
      return;
    }
    if (req.path === '/health') {
      next();
      return;
    }
    res.status(503).json({ error: ADMIN_SETUP_HELP });
  });

  app.use('/api', authMiddleware);

  // Burst control per authenticated user, applied to every guarded route.
  app.use('/api', (req: Request, res: Response, next) => {
    const uid = (req as AuthedRequest).auth?.uid;
    if (!uid) {
      next();
      return;
    }
    const verdict = rateLimiter.check(uid);
    if (!verdict.allowed) {
      res.setHeader('Retry-After', String(Math.ceil(verdict.retryAfterMs / 1000)));
      res.status(429).json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar lagi.' });
      return;
    }
    next();
  });

  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', async (_req: Request, res: Response) => {
    // Actually execute ffmpeg: a hardcoded `true` here hides the case where the
    // server process can no longer spawn children (every export then fails with
    // an empty-stderr "Command failed" that /api/health would have reported as healthy).
    try {
      await execFileAsync('ffmpeg', ['-version'], { timeout: 10_000 });
      res.json({ ok: true, ffmpeg: true, auth: isAdminReady(), mediaTokens: Boolean(MEDIA_TOKEN_SECRET) });
    } catch (err: any) {
      res.status(503).json({
        ok: false,
        ffmpeg: false,
        error: err?.message || 'ffmpeg tidak dapat dijalankan.',
      });
    }
  });

  // Stream local media safely with HTTP Range support for smooth scrubbing
  app.get('/api/media/:bucket/:filename', (req: Request, res: Response) => {
    const bucket = String(req.params.bucket || '') as keyof typeof BUCKETS;
    const filename = String(req.params.filename || '');
    if (!(bucket in BUCKETS) || bucket === 'tmp') {
      res.status(400).json({ error: 'Bucket media tidak valid.' });
      return;
    }

    // Shared sample media is identical for everyone and holds no user data;
    // user buckets require a signed URL bound to the owner's uid.
    let ownerUid: string | undefined;
    if (!SHARED_BUCKETS.has(bucket)) {
      const payload = verifyMediaToken(String(req.query.t || ''), MEDIA_TOKEN_SECRET);
      if (!payload || payload.bucket !== bucket || payload.filename !== filename) {
        res.status(403).json({ error: 'URL media tidak valid atau sudah kedaluwarsa.' });
        return;
      }
      ownerUid = payload.uid;
    }

    const filePath = resolveMediaPath(bucket, filename, ownerUid);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Berkas media tidak ditemukan.' });
      return;
    }

    const stat = fs.statSync(filePath);
    const total = stat.size;
    const range = req.headers.range;
    const ext = path.extname(filePath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.m4a': 'audio/mp4',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
    };
    const contentType = mimeMap[ext] || 'application/octet-stream';

    const headersBase = {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=3600',
    };

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : total - 1;
      if (Number.isNaN(start) || start >= total) {
        res.status(416).send();
        return;
      }
      const safeEnd = Math.min(end, total - 1);
      res.writeHead(206, {
        ...headersBase,
        'Content-Range': `bytes ${start}-${safeEnd}/${total}`,
        'Content-Length': safeEnd - start + 1,
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(filePath, { start, end: safeEnd });
      res.on('close', () => {
        if (!stream.destroyed) stream.destroy();
      });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else if (!res.writableEnded) res.end();
      });
      stream.pipe(res);
    } else {
      res.writeHead(200, {
        ...headersBase,
        'Content-Length': total,
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(filePath);
      res.on('close', () => {
        if (!stream.destroyed) stream.destroy();
      });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else if (!res.writableEnded) res.end();
      });
      stream.pipe(res);
    }
  });

  // Media library for the signed-in user. URLs are re-signed on every read, so a
  // leaked or expired link cannot outlive the session that produced it.
  app.get('/api/assets', async (req: Request, res: Response) => {
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const assets = await listAssets(uid);
      res.json({
        assets: assets.map((a) => {
          try {
            return {
              ...a,
              url: buildMediaUrl(a.bucket as keyof typeof BUCKETS, uid, a.serverFileId),
            };
          } catch {
            return a;
          }
        }),
      });
    } catch (err: any) {
      sendError(res, err, 'Gagal memuat daftar aset.');
    }
  });

  // Removes an asset from the caller's library: the ownership record and the
  // file on disk. Deleting only in the browser left the record in Firestore, so
  // the asset reappeared on the next sign-in.
  app.delete('/api/assets/:assetId', async (req: Request, res: Response) => {
    try {
      const uid = requireUid(req, res);
      if (!uid) return;

      const assetId = String(req.params.assetId || '');
      if (!UID_RE.test(assetId)) {
        res.status(400).json({ error: 'ID aset tidak valid.' });
        return;
      }

      const db = getAdminDb();
      if (!db) {
        res.status(503).json({ error: 'Server belum terhubung ke Firestore.' });
        return;
      }

      const ref = db.doc(`users/${uid}/assets/${assetId}`);
      const snap = await ref.get();
      const data = (snap.exists ? snap.data() : null) as any;

      // Records live under the caller's own uid and the file path is rebuilt from
      // that same uid, so a forged bucket or filename cannot reach another user's
      // directory or escape the bucket.
      const bucket = data?.bucket as keyof typeof BUCKETS | undefined;
      const serverFileId = data?.serverFileId ? String(data.serverFileId) : '';
      if (bucket && bucket in BUCKETS && bucket !== 'tmp' && serverFileId) {
        const filePath = resolveMediaPath(bucket, serverFileId, uid);
        if (filePath && fs.existsSync(filePath)) {
          try {
            fs.rmSync(filePath, { force: true });
          } catch {
            // The record still goes: a stale file is better than a stuck entry.
          }
        }
      }

      await deleteAsset(uid, assetId);
      res.json({ ok: true, deleted: snap.exists });
    } catch (err: any) {
      sendError(res, err, 'Gagal menghapus aset.');
    }
  });

  // Saved transcript for one of the caller's assets.
  app.get('/api/assets/:assetId/transcript', async (req: Request, res: Response) => {
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const assetId = String(req.params.assetId || '');
      if (!UID_RE.test(assetId)) {
        res.status(400).json({ error: 'ID aset tidak valid.' });
        return;
      }
      res.json({ segments: await loadTranscript(uid, assetId) });
    } catch (err: any) {
      sendError(res, err, 'Gagal memuat transkrip tersimpan.');
    }
  });

  // Upload media asset
  app.post('/api/upload', upload.single('file'), async (req: Request, res: Response) => {
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      if (!req.file) {
        res.status(400).json({ error: 'Berkas tidak ditemukan.' });
        return;
      }
      const ext = path.extname(req.file.filename);
      const kind = inferKind(ext);
      const meta = kind === 'image' ? { duration: 5, hasAudio: false } : await probeMedia(req.file.path);
      const asset: MediaAsset = {
        id: `up_${crypto.randomBytes(4).toString('hex')}`,
        name: req.file.originalname || req.file.filename,
        kind,
        source: 'upload',
        url: buildMediaUrl('uploads', uid, req.file.filename),
        duration: meta.duration || (kind === 'image' ? 5 : 10),
        width: meta.width,
        height: meta.height,
        sizeBytes: req.file.size,
        mimeType: req.file.mimetype,
        serverFileId: req.file.filename,
        createdAt: Date.now(),
        renderSummary: meta.width && meta.height ? `${meta.width}x${meta.height}` : undefined,
      };
      await recordAsset({
        id: asset.id,
        uid,
        name: asset.name,
        kind: asset.kind,
        source: asset.source,
        bucket: 'uploads',
        serverFileId: req.file.filename,
        url: asset.url,
        duration: asset.duration,
        width: asset.width,
        height: asset.height,
        sizeBytes: asset.sizeBytes,
        mimeType: asset.mimeType,
        renderSummary: asset.renderSummary,
        createdAt: asset.createdAt,
      });
      res.json({ asset });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Gagal mengunggah media.' });
    }
  });

  // Render full multi-track timeline (crop, zoom, filters, transitions, audio mix, subtitles)
  app.post('/api/export/timeline', async (req: Request, res: Response) => {
    const jobDir = path.join(BUCKETS.tmp, `exp_${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(jobDir, { recursive: true });
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const videoClips: TimelineClip[] = Array.isArray(req.body?.videoClips) ? req.body.videoClips : [];
      const audioClips: TimelineClip[] = Array.isArray(req.body?.audioClips) ? req.body.audioClips : [];
      const segments: TranscriptSegment[] = Array.isArray(req.body?.segments) ? req.body.segments : [];
      const assetMap: Record<string, MediaAsset> = req.body?.assetMap || {};
      const settings: ExportSettings = req.body?.exportSettings;
      const originalAudioMix: OriginalAudioMix = req.body?.originalAudioMix || 'campur';
      const useTranslation = Boolean(req.body?.useTranslation);
      const subtitleConfig: SubtitleConfig | undefined = req.body?.subtitleConfig;
      const imageOverlays: ImageOverlay[] = Array.isArray(req.body?.imageOverlays)
        ? req.body.imageOverlays
        : [];

      if (videoClips.length === 0) {
        res.status(400).json({ error: 'Minimal harus ada 1 klip video di timeline untuk diekspor.' });
        return;
      }

      const sortedV = [...videoClips].sort((a, b) => a.timelineStart - b.timelineStart);
      const { width: tw, height: th } = getResolutionSize(settings.aspect, settings.resolution);
      const fps = Number(settings.fps) || 30;
      const crf = Math.max(14, Math.min(28, Number(settings.crf) || 19));
      const preset = settings.preset || 'fast';
      const aBitrate = settings.audioBitrate || '128k';

      const origVol = audioClips.length > 0
        ? (originalAudioMix === 'bisukan' ? 0 : originalAudioMix === 'kecil' ? 0.15 : 0.65)
        : 1.0;

      // Step 1: render each video clip segment to normalized H264/AAC MP4
      const renderedParts: Array<{ file: string; clip: TimelineClip }> = [];
      for (let i = 0; i < sortedV.length; i++) {
        const clip = sortedV[i];
        const asset = assetMap[clip.assetId];
        const localSrc = asset ? resolveMediaUrlToLocal(asset.url, uid) : null;
        if (!localSrc) {
          throw new Error(`Sumber media untuk klip "${clip.name}" tidak ditemukan di server.`);
        }

        const partFile = path.join(jobDir, `part_${i}.mp4`);
        const clipCrop = {
          ...clip.crop,
          aspect: settings.aspect,
          mode: (clip.crop?.zoom || 1) > 1.001 ? 'crop' : clip.crop?.mode || settings.mode,
        };
        const vfBody = buildFfmpegVideoFilters(clip.filters, clipCrop, tw, th);
        const probe = await probeMedia(localSrc);
        const dur = Math.max(0.5, Number(clip.duration) || 5);

        const args: string[] = ['-y', '-loglevel', 'error'];
        if (asset.kind === 'image') {
          args.push('-loop', '1', '-t', dur.toFixed(2), '-i', localSrc);
        } else {
          args.push('-ss', Math.max(0, clip.sourceIn).toFixed(2), '-t', dur.toFixed(2), '-i', localSrc);
        }

        const effectiveVol = clip.muted ? 0 : Math.max(0, Math.min(1.5, clip.volume * origVol));
        const needsSilentAudio = !probe.hasAudio || effectiveVol === 0;

        if (needsSilentAudio) {
          args.push('-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
          args.push(
            '-filter_complex', `[0:v]${vfBody},fps=${fps},format=yuv420p[vout]`,
            '-map', '[vout]', '-map', '1:a'
          );
        } else {
          args.push(
            '-filter_complex',
            `[0:v]${vfBody},fps=${fps},format=yuv420p[vout];[0:a]aresample=44100,aformat=channel_layouts=stereo,volume=${effectiveVol.toFixed(2)}[aout]`,
            '-map', '[vout]', '-map', '[aout]'
          );
        }

        args.push(
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf),
          '-c:a', 'aac', '-b:a', aBitrate, '-ar', '44100', '-ac', '2',
          partFile
        );
        await ffmpegQueue.run(() => execFileAsync('ffmpeg', args));
        renderedParts.push({ file: partFile, clip });
      }

      // Step 2: Stitch video parts (with xfade transitions when multiple parts exist)
      const stitchedVideo = path.join(jobDir, 'stitched.mp4');
      if (renderedParts.length === 1) {
        fs.copyFileSync(renderedParts[0].file, stitchedVideo);
      } else {
        const hasTransitions = renderedParts.slice(1).some((p) => p.clip.transitionIn !== 'none');
        if (!hasTransitions) {
          const concatFile = path.join(jobDir, 'concat.txt');
          fs.writeFileSync(
            concatFile,
            renderedParts.map((p) => `file '${p.file.replace(/'/g, "'\\''")}'`).join('\n'),
            'utf-8'
          );
          await ffmpegQueue.run(() =>
            execFileAsync('ffmpeg', [
              '-y', '-loglevel', 'error',
              '-f', 'concat', '-safe', '0', '-i', concatFile,
              '-c', 'copy',
              stitchedVideo,
            ])
          );
        } else {
          // Build xfade + acrossfade filter graph
          const inputs: string[] = ['-y', '-loglevel', 'error'];
          renderedParts.forEach((p) => inputs.push('-i', p.file));

          const vFilters: string[] = [];
          const aFilters: string[] = [];
          let curV = '[0:v]';
          let curA = '[0:a]';
          let accDur = renderedParts[0].clip.duration;

          for (let i = 1; i < renderedParts.length; i++) {
            const p = renderedParts[i];
            const transDur = p.clip.transitionIn === 'none'
              ? 0.05
              : Math.min(p.clip.transitionDuration || 0.5, p.clip.duration * 0.4, accDur * 0.4);
            const offset = Math.max(0.05, accDur - transDur);
            const xfadeName = mapTransitionToXfade(p.clip.transitionIn);
            const nextV = `[xv${i}]`;
            const nextA = `[xa${i}]`;
            vFilters.push(`${curV}[${i}:v]xfade=transition=${xfadeName}:duration=${transDur.toFixed(2)}:offset=${offset.toFixed(2)}${nextV}`);
            aFilters.push(`${curA}[${i}:a]acrossfade=d=${transDur.toFixed(2)}${nextA}`);
            curV = nextV;
            curA = nextA;
            accDur = offset + p.clip.duration;
          }

          await ffmpegQueue.run(() =>
            execFileAsync('ffmpeg', [
              ...inputs,
              '-filter_complex', `${vFilters.join(';')};${aFilters.join(';')}`,
              '-map', curV, '-map', curA,
              '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p',
              '-c:a', 'aac', '-b:a', aBitrate, '-ar', '44100',
              stitchedVideo,
            ])
          );
        }
      }

      // Step 3: Mix extra audio tracks + burn subtitles into final output MP4
      // Timestamp-free name: Date.now() made exports trivially guessable.
      const outFilename = `klip_studio_${crypto.randomBytes(8).toString('hex')}.mp4`;
      userBucketDir('exports', uid);
      const outPath = resolveMediaPath('exports', outFilename, uid)!;
      const stitchedProbe = await probeMedia(stitchedVideo);
      const totalDur = Math.max(0.5, stitchedProbe.duration);

      const activeAudioFiles = audioClips
        .filter((a) => !a.muted)
        .map((a) => {
          const asset = assetMap[a.assetId];
          const local = asset ? resolveMediaUrlToLocal(asset.url, uid) : null;
          return local ? { clip: a, local } : null;
        })
        .filter((x): x is { clip: TimelineClip; local: string } => x !== null);

      // Pictures on G1: only image assets that still resolve to a local file.
      const activeOverlays = imageOverlays
        .map((overlay) => {
          const asset = assetMap[overlay.assetId];
          if (!asset || asset.kind !== 'image') return null;
          const local = resolveMediaUrlToLocal(asset.url, uid);
          if (!local) return null;
          const start = Math.max(0, Number(overlay.timelineStart) || 0);
          if (start >= totalDur) return null;
          const duration = Math.max(0.1, Number(overlay.duration) || 0);
          const width = Math.max(0.05, Math.min(1.5, Number(overlay.width) || 0.35));
          const x = Number.isFinite(Number(overlay.x))
            ? Math.max(0, Math.min(1, Number(overlay.x)))
            : 0.5;
          const y = Number.isFinite(Number(overlay.y))
            ? Math.max(0, Math.min(1, Number(overlay.y)))
            : 0.5;
          return {
            overlay: { ...overlay, timelineStart: start, duration, width, x, y },
            local,
          };
        })
        .filter((item): item is { overlay: ImageOverlay; local: string } => item !== null);

      let subFilter = '';
      if (settings.includeSubtitles && segments.length > 0) {
        // ASS rather than SRT: each line can carry its own font, size, colour
        // and position, matching what the preview showed.
        const assContent = segmentsToAss(segments, {
          width: tw,
          height: th,
          useTranslation,
          subtitleConfig,
        });
        if (assContent.trim()) {
          const assPath = path.join(jobDir, 'subs.ass');
          fs.writeFileSync(assPath, assContent, 'utf-8');
          const escapedAss = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');
          subFilter = `subtitles='${escapedAss}'`;
        }
      }

      if (activeAudioFiles.length === 0 && !subFilter && activeOverlays.length === 0) {
        await ffmpegQueue.run(() =>
          execFileAsync('ffmpeg', [
            '-y', '-loglevel', 'error',
            '-i', stitchedVideo,
            '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', aBitrate, '-movflags', '+faststart',
            outPath,
          ])
        );
      } else {
        const args: string[] = ['-y', '-loglevel', 'error', '-i', stitchedVideo];
        const filterParts: string[] = [];
        const audioMixLabels: string[] = ['[0:a]'];

        activeAudioFiles.forEach(({ clip, local }, idx) => {
          const inputIdx = idx + 1;
          args.push('-ss', Math.max(0, clip.sourceIn).toFixed(2), '-i', local);
          const delayMs = Math.max(0, Math.round(clip.timelineStart * 1000));
          const vol = Math.max(0, Math.min(1.5, clip.volume));
          filterParts.push(
            `[${inputIdx}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${clip.duration.toFixed(2)},asetpts=PTS-STARTPTS,volume=${vol.toFixed(2)},adelay=${delayMs}|${delayMs}[bgm${idx}]`
          );
          audioMixLabels.push(`[bgm${idx}]`);
        });

        // Pictures sit above the video but below the burned-in text, matching
        // the preview's drawing order. Each still image is looped for as long
        // as the export runs; `enable` decides when it is actually blended in.
        let videoLabel = '[0:v]';
        activeOverlays.forEach(({ overlay, local }, idx) => {
          const inputIdx = 1 + activeAudioFiles.length + idx;
          args.push('-stream_loop', '-1', '-i', local);
          const outW = Math.max(2, Math.min(Math.round(tw * 1.5), Math.round(overlay.width * tw)));
          const start = overlay.timelineStart;
          const end = Math.min(totalDur, overlay.timelineStart + overlay.duration);
          filterParts.push(`[${inputIdx}:v]scale=${outW}:-2,format=rgba[ovs${idx}]`);
          filterParts.push(
            `${videoLabel}[ovs${idx}]overlay=x=${overlay.x.toFixed(4)}*W-w/2:y=${overlay.y.toFixed(4)}*H-h/2:enable='between(t,${start.toFixed(2)},${end.toFixed(2)})':format=auto[ov${idx}]`
          );
          videoLabel = `[ov${idx}]`;
        });

        if (subFilter) {
          filterParts.push(`${videoLabel}${subFilter}[vfinal]`);
          videoLabel = '[vfinal]';
        } else if (activeOverlays.length > 0) {
          filterParts.push(`${videoLabel}null[vfinal]`);
          videoLabel = '[vfinal]';
        }

        if (audioMixLabels.length > 1) {
          filterParts.push(
            `${audioMixLabels.join('')}amix=inputs=${audioMixLabels.length}:duration=first:normalize=0,alimiter=limit=0.95[afinal]`
          );
        }

        const cmdArgs = [...args];
        if (filterParts.length > 0) {
          cmdArgs.push('-filter_complex', filterParts.join(';'));
        }
        cmdArgs.push('-map', videoLabel);
        cmdArgs.push('-map', audioMixLabels.length > 1 ? '[afinal]' : '0:a');
        cmdArgs.push(
          '-t', totalDur.toFixed(2),
          '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', aBitrate, '-ar', '44100',
          '-movflags', '+faststart',
          outPath
        );
        await ffmpegQueue.run(() => execFileAsync('ffmpeg', cmdArgs));
      }

      const finalProbe = await probeMedia(outPath);
      const stat = fs.statSync(outPath);
      const outAsset: MediaAsset = {
        id: `exp_${crypto.randomBytes(4).toString('hex')}`,
        name: outFilename,
        kind: 'video',
        source: 'rendered',
        url: buildMediaUrl('exports', uid, outFilename),
        duration: finalProbe.duration || totalDur,
        width: finalProbe.width || tw,
        height: finalProbe.height || th,
        sizeBytes: stat.size,
        mimeType: 'video/mp4',
        serverFileId: outFilename,
        createdAt: Date.now(),
        renderSummary: `${settings.resolution} · ${tw}x${th} · CRF ${crf}`,
      };

      await recordAsset({
        id: outAsset.id,
        uid,
        name: outAsset.name,
        kind: 'video',
        source: 'rendered',
        bucket: 'exports',
        serverFileId: outFilename,
        url: outAsset.url,
        duration: outAsset.duration,
        width: outAsset.width,
        height: outAsset.height,
        sizeBytes: outAsset.sizeBytes,
        mimeType: outAsset.mimeType,
        renderSummary: outAsset.renderSummary,
        createdAt: outAsset.createdAt,
      });

      res.json({ asset: outAsset });
    } catch (err: any) {
      sendError(res, err, 'Gagal mengekspor timeline video.');
    } finally {
      fs.rmSync(jobDir, { recursive: true, force: true });
    }
  });

  // 0a. Check which server-side API key env vars are configured (booleans only, never raw keys)
  app.get('/api/ai/env-status', async (req: Request, res: Response) => {
    // Environment values are read once, when the process starts, so "I already
    // set it" and "the running server has it" are different statements. Reporting
    // the parsed count turns a silent misconfiguration into a readable one; the
    // entries themselves are operator infrastructure, so only admins see them.
    const uid = (req as AuthedRequest).auth?.uid;
    const isAdmin = uid
      ? await isAdminUser(uid, (req as AuthedRequest).auth?.email).catch(() => false)
      : false;

    res.json({
      GEMINI_API_KEY: Boolean(process.env.GEMINI_API_KEY),
      OPENAI_API_KEY: Boolean(process.env.OPENAI_API_KEY),
      CUSTOM_AI_API_KEY: Boolean(process.env.CUSTOM_AI_API_KEY),
      ALLOWED_AI_BASE_URLS: ALLOWED_AI_BASE_URLS.length,
      ...(isAdmin ? { allowedAiBaseUrls: ALLOWED_AI_BASE_URLS } : {}),
    });
  });

  // 0b. Discover models from Gemini or an SSRF-validated OpenAI-compatible endpoint
  app.post('/api/ai/models', async (req: Request, res: Response) => {
    try {
      const uid = requireUid(req, res);
      if (!uid) return;

      const requestedProfileId = String(req.body?.profileId || '').trim();
      const requestedModel = String(req.body?.model || '').trim() || undefined;
      let cfg: TrustedAiConfig;

      const stored = requestedProfileId ? await fetchStoredAiProfile(requestedProfileId) : null;

      if (stored) {
        cfg = toTrustedConfig(stored, requestedModel);
        if (!cfg.profileId) cfg.profileId = requestedProfileId;
      } else {
        // Draft discovery: an admin probing an endpoint before saving it. The
        // URL is SSRF-validated, and a server secret is attached only when the
        // endpoint is on the operator's allowlist — the property that stops the
        // original key-exfiltration attack.
        if (!(await isAdminUser(uid, (req as AuthedRequest).auth?.email))) {
          res.status(403).json({ error: 'Hanya admin yang boleh memindai endpoint model baru.' });
          return;
        }
        const draftBaseUrl = String(req.body?.baseUrl || '').trim();
        const check = validateExternalBaseUrl(draftBaseUrl);
        if (!check.valid) {
          res.status(400).json({ error: check.error || 'Base URL tidak valid.' });
          return;
        }
        const requestedEnvVar = ALLOWED_API_KEY_ENV_VARS.includes(req.body?.apiKeyEnvVar)
          ? req.body.apiKeyEnvVar
          : 'NONE';
        cfg = {
          profileId: 'draft',
          provider: 'openai_compatible',
          baseUrl: check.normalizedUrl,
          model: String(req.body?.model || 'gpt-4o-mini'),
          availableModels: [],
          apiKeyEnvVar:
            requestedEnvVar !== 'NONE' && isBaseUrlAllowed(check.normalizedUrl, ALLOWED_AI_BASE_URLS)
              ? requestedEnvVar
              : 'NONE',
          vision: true,
          audio: true,
        };
      }

      if (cfg.provider === 'gemini') {
        const geminiKey = resolveServerApiKey(cfg.apiKeyEnvVar);
        if (!geminiKey) {
          res.status(400).json({
            error: `Secret "${cfg.apiKeyEnvVar}" belum tersedia di server, sehingga daftar model Gemini tidak dapat diambil.`,
          });
          return;
        }
        // The live list always matches what the key can actually use; the static
        // list is only a fallback when the API call fails.
        const liveModels = await fetchGeminiModelList(geminiKey);
        res.json({
          models: liveModels.length > 0 ? liveModels : [...ALLOWED_GEMINI_TEXT_MODELS],
          source: liveModels.length > 0 ? 'gemini' : 'fallback',
          hasApiKey: true,
        });
        return;
      }

      const safeBase = await assertSafeRemoteBaseUrl(cfg.baseUrl);
      const apiKey = resolveServerApiKey(cfg.apiKeyEnvVar);
      if (cfg.apiKeyEnvVar !== 'NONE' && !apiKey) {
        res.status(400).json({
          error: `Secret "${cfg.apiKeyEnvVar}" belum tersedia di server. Tambahkan secret terlebih dahulu di pengaturan AI Studio.`,
        });
        return;
      }

      const headers: Record<string, string> = {};
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const resp = await fetch(`${safeBase}/models`, {
        method: 'GET',
        headers,
        redirect: 'error',
      });
      const data: any = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        res.status(resp.status).json({
          error: data?.error?.message || `Gagal memuat model (HTTP ${resp.status}).`,
        });
        return;
      }

      const rawList = Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.models)
          ? data.models
          : [];
      const models = Array.from(
        new Set(
          rawList
            .map((item: any) => String(item?.id || item?.name || '').trim())
            .filter(Boolean)
        )
      ).slice(0, 30);

      res.json({
        models,
        source: 'remote',
        hasApiKey: Boolean(apiKey),
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Gagal memuat daftar model AI.' });
    }
  });

  // 1. Transcribe Audio / Video via Gemini or OpenAI-compatible audio endpoint
  app.post('/api/ai/transcribe', async (req: Request, res: Response) => {
    const tmpAudio = path.join(BUCKETS.tmp, `tr_${crypto.randomBytes(4).toString('hex')}.mp3`);
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const mediaUrl = String(req.body?.mediaUrl || '');
      const language = String(req.body?.language || 'id');
      const aiConfig = await loadTrustedAiConfig(req.body?.profileId, req.body?.model);
      await assertAiQuota(uid, 1200);

      // Persist the transcript against the asset so moment search still has
      // material after a reload or a sign-out (both clear in-memory state).
      const transcriptAssetId = String(req.body?.assetId || '');
      const persistTranscript = async (segs: TranscriptSegment[]): Promise<void> => {
        if (!transcriptAssetId || !UID_RE.test(transcriptAssetId) || segs.length === 0) return;
        try {
          await saveTranscript(uid, transcriptAssetId, segs as any);
        } catch (err: any) {
          console.warn('[transcript] gagal menyimpan transkrip:', err?.message || err);
        }
      };
      const localPath = resolveMediaUrlToLocal(mediaUrl, uid);
      if (!localPath) {
        res.status(400).json({ error: 'Media untuk ditranskrip tidak ditemukan.' });
        return;
      }

      // Extract compact mono audio track for transcription
      await ffmpegQueue.run(() =>
        execFileAsync('ffmpeg', [
          '-y', '-loglevel', 'error',
          '-i', localPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-f', 'mp3', tmpAudio,
        ])
      );
      const probe = await probeMedia(localPath);

      if (aiConfig.provider === 'openai_compatible') {
        const safeBase = await assertSafeRemoteBaseUrl(aiConfig.baseUrl);
        const apiKey = resolveServerApiKey(aiConfig.apiKeyEnvVar);
        if (aiConfig.apiKeyEnvVar !== 'NONE' && !apiKey) {
          throw new Error(`Secret "${aiConfig.apiKeyEnvVar}" belum tersedia di server.`);
        }

        const audioBytes = fs.readFileSync(tmpAudio);
        const form = new FormData();
        form.append('file', new Blob([audioBytes], { type: 'audio/mpeg' }), 'audio.mp3');
        form.append('model', aiConfig.model.includes('whisper') || aiConfig.model.includes('transcribe') ? aiConfig.model : 'whisper-1');
        if (language && language !== 'auto') {
          form.append('language', language);
        }
        form.append('response_format', 'verbose_json');

        const headers: Record<string, string> = {};
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

        const trResp = await fetch(`${safeBase}/audio/transcriptions`, {
          method: 'POST',
          headers,
          redirect: 'error',
          body: form,
        });
        const trData: any = await trResp.json().catch(() => ({}));
        if (!trResp.ok) {
          throw new Error(
            trData?.error?.message ||
              `Endpoint audio/transcriptions mengembalikan HTTP ${trResp.status}. Pastikan endpoint mendukung Whisper/transkripsi atau pilih profil Gemini.`
          );
        }

        if (Array.isArray(trData?.segments) && trData.segments.length > 0) {
          const segments: TranscriptSegment[] = trData.segments
            .map((s: any, idx: number) => ({
              id: `seg_${Date.now()}_${idx}`,
              start: Number(Number(s.start || 0).toFixed(2)),
              end: Number(Math.max(Number(s.start || 0) + 0.5, Number(s.end || 1)).toFixed(2)),
              text: String(s.text || '').trim(),
            }))
            .filter((s: TranscriptSegment) => Boolean(s.text));
          await persistTranscript(segments);
          await recordAiUsage(uid, 'transcribe', aiConfig.profileId, aiConfig.model, 1200);
          res.json({ segments, rawText: String(trData.text || '') });
          return;
        }

        const rawText = String(trData?.text || '').trim();
        if (!rawText) {
          res.status(422).json({ error: 'Tidak ada ucapan yang terdeteksi dari media ini.' });
          return;
        }

        const segContent = await callOpenAiCompatibleChat({
          baseUrl: aiConfig.baseUrl,
          apiKeyEnvVar: aiConfig.apiKeyEnvVar,
          model: aiConfig.model,
          messages: [
            {
              role: 'user',
              content: `Ubah transkrip berikut menjadi JSON array berisi objek {"start": number, "end": number, "text": string} untuk durasi total ${Math.max(5, probe.duration || 16)} detik. Jawab HANYA JSON array.\n\n${rawText}`,
            },
          ],
        });
        const parsed = extractJsonArrayFromText(segContent);
        const segments: TranscriptSegment[] = parsed.map((s: any, idx: number) => ({
          id: `seg_${Date.now()}_${idx}`,
          start: Number(Number(s.start || 0).toFixed(2)),
          end: Number(Math.max(Number(s.start || 0) + 0.5, Number(s.end || 1)).toFixed(2)),
          text: String(s.text || '').trim(),
        }));
        await persistTranscript(segments);
        await recordAiUsage(uid, 'transcribe', aiConfig.profileId, aiConfig.model, 1200);
        res.json({ segments, rawText });
        return;
      }

      const audioBase64 = fs.readFileSync(tmpAudio).toString('base64');
      const ai = getAiClient(aiConfig.apiKeyEnvVar);
      const transcribeModel =
        aiConfig.model === 'gemini-4-hydrogen' ? 'gemini-4-hydrogen' : 'gemini-3.5-transcribe';
      const { response } = await geminiGenerate(
        ai,
        aiConfig,
        (model) => ({
          model,
          contents: {
            parts: [
              { inlineData: { mimeType: 'audio/mp3', data: audioBase64 } },
              {
                text: `Transkrip audio ini dalam bahasa (${language || 'otomatis'}) secara akurat dengan pemisahan kalimat alami. Sertakan penanda waktu [MM:SS] pada awal setiap paragraf atau kalimat bila memungkinkan.`,
              },
            ],
          },
        }),
        [transcribeModel, ...AUDIO_CAPABLE_MODELS]
      );

      const rawText = (response.text || '').trim();
      if (!rawText) {
        res.status(422).json({ error: 'Tidak ada ucapan yang terdeteksi dari media ini.' });
        return;
      }

      const structuringModel =
        aiConfig.model === 'gemini-3.5-transcribe' ? 'gemini-4-hydrogen' : aiConfig.model;
      const { response: segResponse } = await geminiGenerate(
        ai,
        aiConfig,
        (model) => ({
          model,
          contents: `Ubah hasil transkrip berikut menjadi array segmen timeline dengan durasi total sekitar ${Math.max(5, probe.duration || 16)} detik. Jika ada penanda waktu gunakan sesuai urutan, jika tidak bagi durasi secara proporsional.\n\nTRANSKRIP:\n${rawText}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  start: { type: Type.NUMBER },
                  end: { type: Type.NUMBER },
                  text: { type: Type.STRING },
                },
                required: ['start', 'end', 'text'],
              },
            },
          },
        }),
        [structuringModel, ...jsonCapableCandidates(aiConfig).filter((m) => m !== structuringModel)]
      );

      const parsed = JSON.parse((segResponse.text || '[]').trim());
      const segments: TranscriptSegment[] = Array.isArray(parsed)
        ? parsed.map((s: any, idx: number) => ({
            id: `seg_${Date.now()}_${idx}`,
            start: Number(Number(s.start || 0).toFixed(2)),
            end: Number(Math.max(Number(s.start || 0) + 0.5, Number(s.end || 1)).toFixed(2)),
            text: String(s.text || '').trim(),
          }))
        : [];

      await persistTranscript(segments);
      await recordAiUsage(uid, 'transcribe', aiConfig.profileId, aiConfig.model, 1200);
      res.json({ segments, rawText });
    } catch (err: any) {
      sendError(res, err, 'Gagal melakukan transkripsi AI.');
    } finally {
      fs.rmSync(tmpAudio, { force: true });
    }
  });

  // 2. Auto-Improve Transcript
  app.post('/api/ai/improve-transcript', async (req: Request, res: Response) => {
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const segments: TranscriptSegment[] = Array.isArray(req.body?.segments) ? req.body.segments : [];
      const contextHint = String(req.body?.contextHint || '');
      const aiConfig = await loadTrustedAiConfig(req.body?.profileId, req.body?.model);
      if (segments.length === 0) {
        res.status(400).json({ error: 'Belum ada segmen transkrip untuk diperbaiki.' });
        return;
      }
      await assertAiQuota(uid, 1200);

      const prompt =
        `Perbaiki kesalahan ejaan, tanda baca, kapitalisasi, istilah teknis, dan alur kalimat agar sangat rapi untuk subtitle video pendek, TANPA mengubah makna atau menggeser jumlah segmen.\n` +
        (contextHint ? `Konteks video: ${contextHint}\n` : '') +
        `Data segmen:\n${JSON.stringify(segments.map((s) => ({ id: s.id, start: s.start, end: s.end, text: s.text })))}`;

      let improvedRaw: any[] = [];
      if (aiConfig.provider === 'openai_compatible') {
        const text = await callOpenAiCompatibleChat({
          baseUrl: aiConfig.baseUrl,
          apiKeyEnvVar: aiConfig.apiKeyEnvVar,
          model: aiConfig.model,
          messages: [
            {
              role: 'system',
              content: 'Jawab HANYA dengan JSON array berisi {"id", "start", "end", "text"}.',
            },
            { role: 'user', content: prompt },
          ],
        });
        improvedRaw = extractJsonArrayFromText(text);
      } else {
        const ai = getAiClient(aiConfig.apiKeyEnvVar);
        // thinkingConfig only on the chosen model; a substitute may reject it.
        const { response } = await geminiGenerate(ai, aiConfig, (model, isPrimary) => ({
          model,
          contents: prompt,
          config: {
            ...(isPrimary ? { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } } : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  start: { type: Type.NUMBER },
                  end: { type: Type.NUMBER },
                  text: { type: Type.STRING },
                },
                required: ['id', 'start', 'end', 'text'],
              },
            },
          },
        }), jsonCapableCandidates(aiConfig));
        improvedRaw = JSON.parse((response.text || '[]').trim());
      }

      const improvedMap = new Map<string, string>();
      for (const item of Array.isArray(improvedRaw) ? improvedRaw : []) {
        if (item?.id && item?.text) improvedMap.set(String(item.id), String(item.text).trim());
      }

      const updated = segments.map((s) => ({
        ...s,
        text: improvedMap.get(s.id) || s.text,
      }));
      await recordAiUsage(uid, 'improve-transcript', aiConfig.profileId, aiConfig.model, 1200);
      res.json({ segments: updated });
    } catch (err: any) {
      sendError(res, err, 'Gagal menyempurnakan transkrip.');
    }
  });

  // 3. Translate Subtitles
  app.post('/api/ai/translate', async (req: Request, res: Response) => {
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const segments: TranscriptSegment[] = Array.isArray(req.body?.segments) ? req.body.segments : [];
      const targetLang = String(req.body?.targetLang || 'en');
      const maxChars = Number(req.body?.maxChars) || 42;
      const aiConfig = await loadTrustedAiConfig(req.body?.profileId, req.body?.model);
      if (segments.length === 0) {
        res.status(400).json({ error: 'Belum ada transkrip untuk diterjemahkan.' });
        return;
      }
      await assertAiQuota(uid, 1200);

      const prompt =
        `Terjemahkan semua segmen subtitle berikut ke bahasa target "${targetLang}" dengan gaya natural dan maksimal sekitar ${maxChars} karakter per baris.\n` +
        JSON.stringify(segments.map((s) => ({ id: s.id, text: s.text })));

      let translatedList: any[] = [];
      if (aiConfig.provider === 'openai_compatible') {
        const text = await callOpenAiCompatibleChat({
          baseUrl: aiConfig.baseUrl,
          apiKeyEnvVar: aiConfig.apiKeyEnvVar,
          model: aiConfig.model,
          messages: [
            {
              role: 'system',
              content: 'Jawab HANYA dengan JSON array berisi {"id", "translatedText"}.',
            },
            { role: 'user', content: prompt },
          ],
        });
        translatedList = extractJsonArrayFromText(text);
      } else {
        const ai = getAiClient(aiConfig.apiKeyEnvVar);
        const { response } = await geminiGenerate(ai, aiConfig, (model) => ({
          model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  translatedText: { type: Type.STRING },
                },
                required: ['id', 'translatedText'],
              },
            },
          },
        }), jsonCapableCandidates(aiConfig));
        translatedList = JSON.parse((response.text || '[]').trim());
      }

      const map = new Map<string, string>();
      for (const item of Array.isArray(translatedList) ? translatedList : []) {
        if (item?.id && item?.translatedText) map.set(String(item.id), String(item.translatedText).trim());
      }

      const updated = segments.map((s) => ({
        ...s,
        translatedText: map.get(s.id) || s.translatedText || s.text,
      }));
      await recordAiUsage(uid, 'translate', aiConfig.profileId, aiConfig.model, 1200);
      res.json({ segments: updated });
    } catch (err: any) {
      sendError(res, err, 'Gagal menerjemahkan subtitle.');
    }
  });

  // 4. Viral Moment Selection
  app.post('/api/ai/moments', async (req: Request, res: Response) => {
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const segments: TranscriptSegment[] = Array.isArray(req.body?.segments) ? req.body.segments : [];
      const duration = Number(req.body?.duration) || 16;
      const count = Math.max(1, Math.min(10, Number(req.body?.count) || 4));
      const minSeconds = Number(req.body?.minSeconds) || 5;
      const maxSeconds = Number(req.body?.maxSeconds) || 60;
      const category = String(req.body?.category || 'auto');
      const customInstruction = String(req.body?.customInstruction || '');
      const aiConfig = await loadTrustedAiConfig(req.body?.profileId, req.body?.model);
      await assertAiQuota(uid, 1200);

      // The media itself, for signal analysis and for transcribing when needed.
      const mediaUrl = String(req.body?.mediaUrl || '');
      const assetId = String(req.body?.assetId || '');
      const localPath = mediaUrl ? resolveMediaUrlToLocal(mediaUrl, uid) : null;

      // Moment search is driven by the transcript. klipai transcribes with
      // Whisper as part of its own pipeline, so it never has to ask; here the
      // transcript is produced on demand rather than telling the user to go and
      // run it themselves.
      let workingSegments: TranscriptSegment[] = segments;
      let autoTranscribed = false;
      if (workingSegments.length === 0 && assetId && UID_RE.test(assetId)) {
        try {
          workingSegments = await loadTranscript(uid, assetId);
        } catch {
          workingSegments = [];
        }
      }
      if (workingSegments.length === 0 && localPath) {
        workingSegments = await transcribeMediaToSegments(localPath, aiConfig, 'id', (fn) => ffmpegQueue.run(fn));
        autoTranscribed = workingSegments.length > 0;
        if (autoTranscribed && assetId && UID_RE.test(assetId)) {
          saveTranscript(uid, assetId, workingSegments as any).catch(() => {});
        }
      }
      if (workingSegments.length === 0) {
        res.status(422).json({
          error:
            'Tidak ada ucapan yang bisa ditranskrip dari media ini, jadi momen tidak bisa dicari. Pastikan videonya punya audio berisi dialog.',
        });
        return;
      }

      // Signals drive the dead-chunk skip, the [PUNCAK] marks and the
      // static-video rule (klipai: analyze_media).
      // Signal analysis also yields the true media duration.
      let signals: MediaSignals = {
        duration: duration,
        audio_db: [],
        audio_peaks: [],
        scene_changes: [],
        scene_total: 0,
      };
      if (localPath) {
        try {
          signals = await analyzeMedia(localPath);
        } catch (err: any) {
          console.warn('[moments] analisis sinyal gagal, lanjut tanpa sinyal:', err?.message || err);
        }
      }

      // Transcription can overshoot the real length (a 110s clip yielding
      // timestamps past 141s), which leaves the model told the video is 110s
      // while the data runs to 141s. Clamp to the measured duration before
      // anything reasons about time.
      const mediaEnd = signals.duration > 0 ? signals.duration : duration;
      if (mediaEnd > 0) {
        workingSegments = workingSegments
          .map((s) => ({
            ...s,
            start: Math.max(0, Math.min(s.start, mediaEnd)),
            end: Math.max(0, Math.min(s.end, mediaEnd)),
          }))
          .filter((s) => s.end - s.start >= 0.2 && s.text.trim().length > 0);
      }

      const chunkMinutes = Number(req.body?.chunkMinutes) || 8;
      const minScore = Number(req.body?.minScore) || 6;
      const title = String(req.body?.title || '');
      const { chunks } = buildTimelineChunks(workingSegments, signals, chunkMinutes);
      if (chunks.length === 0) {
        res.json({ moments: [] });
        return;
      }
      // klipai over-asks per chunk, then trims to `count` after ranking.
      const perChunk = Math.max(3, Math.ceil((count * 1.5) / chunks.length));

      // Multimodal is what the old app did best: the model gets the actual
      // frames and the actual audio, not only a transcript. A static video gains
      // nothing from frames, so that is skipped (klipai's is_static_video).
      let allowVision = Boolean(aiConfig.vision) && localPath !== null && !isStaticVideo(signals);
      let allowAudio = Boolean(aiConfig.audio) && localPath !== null;

      const candidates = (aiConfig.availableModels.length ? aiConfig.availableModels : [aiConfig.model]).slice(0, 3);
      const collected: any[] = [];
      let firstError: any = null;
      let answered = false;
      let usedModel = aiConfig.model;

      for (const chunk of chunks) {
        if (isDeadChunk(chunk, signals)) continue;

        const chunkStart = chunk[0].start;
        const chunkEnd = chunk[chunk.length - 1].end;

        // Pull the media for this chunk once, so every candidate model sees the
        // same payload.
        let frames: Array<{ ts: number; b64: string }> | undefined;
        let audioB64: string | undefined;
        if (localPath && (allowVision || allowAudio)) {
          try {
            if (allowVision) {
              frames = await ffmpegQueue.run(() =>
                extractChunkFrames(localPath, chunkStart, chunkEnd, signals, category, 8)
              );
            }
            if (allowAudio) {
              audioB64 =
                (await ffmpegQueue.run(() => extractChunkAudio(localPath, chunkStart, chunkEnd))) ?? undefined;
            }
          } catch (err: any) {
            console.warn('[moments] gagal menyiapkan media potongan:', err?.message || err);
          }
        }

        const prompt = buildMomentsPrompt({
          segments: chunk,
          duration: signals.duration || duration,
          count: perChunk,
          minSeconds,
          maxSeconds,
          minScore,
          category,
          title,
          customInstruction,
          chunkStart,
          chunkEnd,
          audioPeaks: signals.audio_peaks,
          sceneChanges: signals.scene_changes,
          hasFrames: Boolean(frames && frames.length > 0),
          hasAudio: Boolean(audioB64),
        });

        // Cached answers cost nothing to reuse (klipai caches per chunk).
        const cacheKey = chunkCacheKey({
          model: aiConfig.model,
          prompt,
          vision: Boolean(frames && frames.length > 0),
          audio: Boolean(audioB64),
          start: chunkStart,
          end: chunkEnd,
        });
        const cached = momentsChunkCache.get(cacheKey);
        if (cached) {
          collected.push(...cached);
          answered = true;
          continue;
        }

        for (const model of candidates) {
          try {
            const result = await chatWithProfile(aiConfig, model, prompt, { frames, audioB64 });
            // If the model silently dropped a modality, stop paying for it.
            if (allowAudio && !result.usedAudio) {
              allowAudio = false;
              console.warn(`[moments] ${model} tidak menerima audio; modalitas audio dimatikan.`);
            }
            if (allowVision && !result.usedFrames) {
              allowVision = false;
              console.warn(`[moments] ${model} tidak menerima gambar; modalitas frame dimatikan.`);
            }

            const got = parseJsonArrayLoose(result.content);
            if (got.length > 0) {
              collected.push(...got);
              if (momentsChunkCache.size >= MOMENTS_CACHE_MAX) {
                const oldest = momentsChunkCache.keys().next().value;
                if (oldest !== undefined) momentsChunkCache.delete(oldest);
              }
              momentsChunkCache.set(cacheKey, got);
            }
            usedModel = model;
            answered = true;
            break;
          } catch (err: any) {
            if (!firstError) firstError = err;
            console.warn(`[ai] momen bagian ${chunkStart}-${chunkEnd}s gagal dengan ${model}: ${String(err?.message || err).slice(0, 140)}`);
          }
        }
      }

      if (!answered) {
        throw new Error(
          `Semua model yang dicoba gagal (${candidates.join(', ')}). Detail terakhir: ${String(firstError?.message || firstError || '').slice(0, 240)}`
        );
      }

      const parsedCandidates = collected.map((m: any) => ({
        start: Math.max(0, Number(m.start) || 0),
        end: Math.max(Number(m.start || 0) + 1, Number(m.end) || 5),
        title: String(m.title || 'Klip').slice(0, 80),
        caption: String(m.caption || ''),
        score: Math.max(1, Math.min(10, Number(m.score) || 7.5)),
        tipe: String(m.tipe || 'hook'),
        hook: String(m.hook || ''),
        alasan: String(m.alasan || ''),
        fokus_x: Math.max(0, Math.min(1, Number(m.fokus_x ?? 0.5))),
        crop: m.crop === 'kiri' || m.crop === 'kanan' ? m.crop : 'tengah',
      }));

      // Ranking, duration sanity, overlap rejection and sentence snapping — the
      // rules that make the list usable rather than merely non-empty.
      const selected = selectFromCandidates(parsedCandidates, {
        count,
        minSeconds,
        maxSeconds,
        minScore,
        videoEnd: signals.duration || duration,
        segments: workingSegments,
      });

      // Final polish: nudge the edges onto real pauses in the audio, then report
      // any remaining advisory issues instead of shipping them silently.
      if (localPath) {
        for (const m of selected) {
          try {
            await snapBoundsToAudio(
              localPath,
              m,
              workingSegments,
              minSeconds,
              maxSeconds,
              signals.duration || duration
            );
          } catch (err: any) {
            console.warn('[moments] penyelarasan audio dilewati:', err?.message || err);
          }
        }
      }
      validateClips(selected, workingSegments, minSeconds, maxSeconds, signals.duration || duration);

      const moments = selected.map((m: any, idx: number) => ({
        id: `mom_${Date.now()}_${idx}`,
        start: m.start,
        end: m.end,
        title: m.title,
        caption: m.caption,
        score: m.score,
        tipe: m.tipe,
        hook: m.hook,
        alasan: m.alasan,
        fokus_x: m.fokus_x,
        crop: m.crop,
        peringatan: Array.isArray(m.peringatan) ? m.peringatan : undefined,
      }));

      await recordAiUsage(uid, 'moments', aiConfig.profileId, usedModel, 1200);
      res.json({
        moments,
        autoTranscribed,
        chunks: chunks.length,
        multimodal: { frames: allowVision, audio: allowAudio },
      });
    } catch (err: any) {
      sendError(res, err, 'Gagal menganalisis momen AI.');
    }
  });

  // 5. Video Frame + Pacing Understanding
  app.post('/api/ai/analyze-video', async (req: Request, res: Response) => {
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const mediaUrl = String(req.body?.mediaUrl || '');
      const segments: TranscriptSegment[] = Array.isArray(req.body?.segments) ? req.body.segments : [];
      const aiConfig = await loadTrustedAiConfig(req.body?.profileId, req.body?.model);
      await assertAiQuota(uid, 2400);
      const localPath = resolveMediaUrlToLocal(mediaUrl, uid);

      const frameBase64List: string[] = [];
      if (localPath && (aiConfig.provider === 'gemini' || aiConfig.vision)) {
        const probe = await probeMedia(localPath);
        const dur = Math.max(1, probe.duration || 10);
        const sampleTimes = [0.2 * dur, 0.5 * dur, 0.8 * dur];
        for (const ts of sampleTimes) {
          try {
            const { stdout } = await execFileAsync(
              'ffmpeg',
              [
                '-y', '-loglevel', 'error', '-ss', ts.toFixed(2), '-i', localPath,
                '-frames:v', '1', '-vf', 'scale=480:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-',
              ],
              { encoding: 'buffer' as any, maxBuffer: 5 * 1024 * 1024 }
            );
            if (stdout && Buffer.isBuffer(stdout) && stdout.length > 0) {
              frameBase64List.push(stdout.toString('base64'));
            }
          } catch {
            // Skip frame if extract fails
          }
        }
      }

      const instruction = `Berikan audit kreatif ringkas dalam Bahasa Indonesia untuk video ini: (1) Kekuatan Hook 3 Detik Pertama, (2) Saran Filter Visual & Pencahayaan, (3) Saran Pacing Pemotongan & Transisi, (4) Rekomendasi Musik Latar. Transkrip: ${segments.map((s) => s.text).join(' ')}`;

      if (aiConfig.provider === 'openai_compatible') {
        const contentParts: any[] = [{ type: 'text', text: instruction }];
        if (aiConfig.vision) {
          for (const b64 of frameBase64List) {
            contentParts.push({
              type: 'image_url',
              image_url: { url: `data:image/jpeg;base64,${b64}` },
            });
          }
        }
        const text = await callOpenAiCompatibleChat({
          baseUrl: aiConfig.baseUrl,
          apiKeyEnvVar: aiConfig.apiKeyEnvVar,
          model: aiConfig.model,
          messages: [{ role: 'user', content: contentParts }],
        });
        res.json({ analysis: text || 'Analisis selesai.' });
        return;
      }

      const parts: any[] = frameBase64List.map((data) => ({
        inlineData: { mimeType: 'image/jpeg', data },
      }));
      parts.push({ text: instruction });

      const ai = getAiClient(aiConfig.apiKeyEnvVar);
      const { response } = await geminiGenerate(ai, aiConfig, (model) => ({
        model,
        contents: { parts },
      }));
      await recordAiUsage(uid, 'analyze-video', aiConfig.profileId, aiConfig.model, 2400);
      res.json({ analysis: response.text || 'Analisis selesai.' });
    } catch (err: any) {
      sendError(res, err, 'Gagal menganalisis video.');
    }
  });

  // 6. Voiceover / Dubbing TTS via gemini-3.8-flash-lite-tts / gemini-3.8-flash-tts
  app.post('/api/ai/tts', async (req: Request, res: Response) => {
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const text = String(req.body?.text || '').trim();
      const voice = String(req.body?.voice || 'Kore');
      const style = String(req.body?.style || 'Clear, natural Indonesian presenter');
      const multiSpeaker = Boolean(req.body?.multiSpeaker);
      const secondVoice = String(req.body?.secondVoice || 'Puck');
      if (!text) {
        res.status(400).json({ error: 'Teks sulih suara tidak boleh kosong.' });
        return;
      }

      const ttsConfig = await loadTrustedAiConfig(req.body?.profileId, req.body?.model);
      await assertAiQuota(uid, 1200);

      const ai = getAiClient(ttsConfig.apiKeyEnvVar);
      let response;
      if (multiSpeaker) {
        // Only TTS models can be substitutes here — a text model would answer
        // with prose instead of audio.
        ({ response } = await geminiGenerate(
          ai,
          ttsConfig,
          (model) => ({
            model,
            contents: [
              {
                role: 'user',
                parts: [{ text, speechMetadata: { style } }],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                multiSpeakerVoiceConfig: {
                  speakerVoiceConfigs: [
                    { speaker: 'Host', voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
                    { speaker: 'Guest', voiceConfig: { prebuiltVoiceConfig: { voiceName: secondVoice } } },
                  ],
                },
              },
            },
          }),
          TTS_MODELS
        ));
      } else {
        ({ response } = await geminiGenerate(
          ai,
          ttsConfig,
          (model) => ({
            model,
            contents: [
              {
                role: 'user',
                parts: [{ text, speechMetadata: { style } }],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
              },
            },
          }),
          TTS_MODELS
        ));
      }

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(500).json({ error: 'Gemini TTS tidak mengembalikan data audio.' });
        return;
      }

      const filename = `dub_${crypto.randomBytes(8).toString('hex')}.wav`;
      userBucketDir('audio', uid);
      const wavPath = resolveMediaPath('audio', filename, uid)!;
      fs.writeFileSync(wavPath, Buffer.from(base64Audio, 'base64'));
      const meta = await probeMedia(wavPath);

      const asset: MediaAsset = {
        id: `tts_${crypto.randomBytes(4).toString('hex')}`,
        name: `Dubbing (${voice}) ${new Date().toLocaleTimeString('id-ID')}.wav`,
        kind: 'audio',
        source: 'rendered',
        url: buildMediaUrl('audio', uid, filename),
        duration: meta.duration || 4,
        mimeType: 'audio/wav',
        serverFileId: filename,
        createdAt: Date.now(),
        renderSummary: `Suara ${voice} · WAV 24 kHz`,
      };
      await recordAsset({
        id: asset.id,
        uid,
        name: asset.name,
        kind: 'audio',
        source: 'rendered',
        bucket: 'audio',
        serverFileId: filename,
        url: asset.url,
        duration: asset.duration,
        mimeType: asset.mimeType,
        renderSummary: asset.renderSummary,
        createdAt: asset.createdAt,
      });
      await recordAiUsage(uid, 'tts', ttsConfig.profileId, ttsConfig.model, 1200);
      res.json({ asset });
    } catch (err: any) {
      sendError(res, err, 'Gagal membuat suara dubbing Gemini TTS.');
    }
  });

  // 7. AI photo editing ("Foto AI" tab): edit, upscale, frame grab, model list.
  //
  //    Everything below is wiring. The routes themselves live in
  //    src/server/imageRoutes.ts and the decisions they make (which models may
  //    serve an image job, what a safe payload is, how the picture is pulled out
  //    of the response) live in src/server/imageEdit.ts, so the feature can be
  //    unit-tested without a server, a Firebase project, or an API key.
  app.use(
    '/api/ai/image',
    createImageRoutes({
      requireUid,
      sendError,
      loadTrustedAiConfig,
      getProfileShape: loadProfileShape,
      assertAiQuota,
      recordAiUsage,
      recordAsset,
      getAiClient,
      geminiGenerate,
      resolveMediaUrlToLocal,
      probeMedia,
      writeImage: (uid, bytes, extension) => {
        const filename = `ai_${crypto.randomBytes(8).toString('hex')}${extension}`;
        const localPath = path.join(userBucketDir('images', uid), filename);
        fs.writeFileSync(localPath, bytes);
        return { filename, url: buildMediaUrl('images', uid, filename), localPath };
      },
      resolveServerApiKey,
      fetchImageModelList: fetchGeminiImageModelList,
      imageModelFallback: ALLOWED_GEMINI_IMAGE_MODELS,

      /** `${base}/models` on a gateway, for the photo tab's model picker. */
      fetchRemoteModelList: async (cfg) => {
        const base = await assertSafeRemoteBaseUrl(cfg.baseUrl);
        const apiKey = resolveServerApiKey(cfg.apiKeyEnvVar);
        const resp = await fetch(`${base}/models`, {
          headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
          redirect: 'error',
        });
        if (!resp.ok) return [];
        const data: any = await resp.json().catch(() => ({}));
        const raw: any[] = Array.isArray(data?.data)
          ? data.data
          : Array.isArray(data?.models)
            ? data.models
            : [];
        return raw
          .map((item) => String(item?.id ?? item?.name ?? '').trim())
          .filter(Boolean)
          .slice(0, 300);
      },

      /** One multipart edit call. Image jobs are slow, so it has a ceiling. */
      postOpenAiImageEdit: async (cfg, form) => {
        const base = await assertSafeRemoteBaseUrl(cfg.baseUrl);
        const apiKey = resolveServerApiKey(cfg.apiKeyEnvVar);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 180_000);
        try {
          const resp = await fetch(`${base}/images/edits`, {
            method: 'POST',
            headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
            body: form,
            redirect: 'error',
            signal: controller.signal,
          });
          const json = await resp.json().catch(() => null);
          return { status: resp.status, json };
        } catch (err: any) {
          if (err?.name === 'AbortError') {
            throw Object.assign(
              new Error('Gateway tidak merespons dalam 180 detik (proses edit gambar timeout).'),
              { status: 504 }
            );
          }
          throw Object.assign(new Error(`Gagal menghubungi gateway gambar: ${err?.message || err}`), {
            status: 502,
          });
        } finally {
          clearTimeout(timer);
        }
      },

      /** Downloads an image a gateway returned by URL, never from a private host. */
      fetchRemoteImage: async (url) => {
        const safeUrl = await assertSafeRemoteFetchUrl(url);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 60_000);
        try {
          const resp = await fetch(safeUrl, { redirect: 'error', signal: controller.signal });
          if (!resp.ok) {
            throw new Error(`Gagal mengunduh gambar hasil dari gateway (HTTP ${resp.status}).`);
          }
          const mimeType = String(resp.headers.get('content-type') || '')
            .split(';')[0]
            .trim();
          if (!mimeType.startsWith('image/')) {
            throw new Error('URL yang dikembalikan gateway bukan berkas gambar.');
          }
          const bytes = Buffer.from(await resp.arrayBuffer());
          if (bytes.length === 0) throw new Error('Gambar hasil dari gateway kosong.');
          if (bytes.length > 25 * 1024 * 1024) {
            throw new Error('Gambar hasil dari gateway melebihi 25 MB.');
          }
          return { mimeType, base64: bytes.toString('base64') };
        } finally {
          clearTimeout(timer);
        }
      },

      /**
       * Rewrites the mask into the convention `/images/edits` expects.
       *
       * Ours is white-on-black (white = the area to change); theirs is
       * alpha-based (transparent = the area to change), so alpha becomes
       * `255 - red`. Verified against the local FFmpeg build: a white square
       * becomes alpha ~0 and black stays 255.
       */
      convertMaskToAlpha: async (maskBase64) => {
        const stamp = crypto.randomBytes(6).toString('hex');
        const inputPath = path.join(BUCKETS.tmp, `mask_${stamp}.png`);
        const outputPath = path.join(BUCKETS.tmp, `mask_a_${stamp}.png`);
        try {
          fs.writeFileSync(inputPath, Buffer.from(maskBase64, 'base64'));
          await execFileAsync('ffmpeg', [
            '-y', '-loglevel', 'error',
            '-i', inputPath,
            '-vf', "format=rgba,geq=r=0:g=0:b=0:a='255-r(X,Y)'",
            '-frames:v', '1',
            outputPath,
          ]);
          return fs.readFileSync(outputPath).toString('base64');
        } finally {
          fs.rmSync(inputPath, { force: true });
          fs.rmSync(outputPath, { force: true });
        }
      },
    })
  );

  // ---------------- Google Drive API Proxy ----------------
  // `Authorization` now carries the Firebase ID token (verified above); the
  // Google Drive OAuth token travels separately in `X-Drive-Token`.

  function driveTokenFrom(req: Request, res: Response): string | null {
    const raw = String(req.headers['x-drive-token'] || '');
    if (!raw) {
      res.status(401).json({ error: 'Token Google Drive diperlukan pada header X-Drive-Token.' });
      return null;
    }
    return `Bearer ${raw.replace(/^Bearer\s+/i, '')}`;
  }

  app.get('/api/drive/files', async (req: Request, res: Response) => {
    const authHeader = driveTokenFrom(req, res);
    if (!authHeader) return;
    try {
      const q = encodeURIComponent(
        "trashed = false and (mimeType contains 'video/' or mimeType contains 'audio/' or mimeType contains 'image/')"
      );
      const url = `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=30&orderBy=modifiedTime desc&fields=files(id,name,mimeType,size,modifiedTime,webViewLink,thumbnailLink)`;
      const r = await fetch(url, { headers: { Authorization: authHeader } });
      const data = await r.json();
      if (!r.ok) {
        res.status(r.status).json({ error: data?.error?.message || 'Gagal membaca Google Drive.' });
        return;
      }
      res.json({ files: data.files || [] });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Gagal terhubung ke Google Drive.' });
    }
  });

  app.post('/api/drive/import', async (req: Request, res: Response) => {
    const authHeader = driveTokenFrom(req, res);
    if (!authHeader) return;
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const fileId = String(req.body?.fileId || '').replace(/[^A-Za-z0-9_-]/g, '');
      const fileName = String(req.body?.name || 'drive_media.mp4');
      if (!fileId) {
        res.status(400).json({ error: 'ID file Google Drive tidak valid.' });
        return;
      }

      const r = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
        headers: { Authorization: authHeader },
      });
      if (!r.ok) {
        res.status(r.status).json({ error: 'Gagal mengunduh file dari Google Drive.' });
        return;
      }

      const ext = path.extname(fileName).toLowerCase() || '.mp4';
      const safeName = `drive_${crypto.randomBytes(8).toString('hex')}${ext}`;
      userBucketDir('uploads', uid);
      const localPath = resolveMediaPath('uploads', safeName, uid)!;
      const arrayBuf = await r.arrayBuffer();
      fs.writeFileSync(localPath, Buffer.from(arrayBuf));

      const kind = inferKind(ext);
      const meta = kind === 'image' ? { duration: 5, hasAudio: false } : await probeMedia(localPath);
      const asset: MediaAsset = {
        id: `drv_${crypto.randomBytes(4).toString('hex')}`,
        name: fileName,
        kind,
        source: 'drive',
        url: buildMediaUrl('uploads', uid, safeName),
        duration: meta.duration || 10,
        width: meta.width,
        height: meta.height,
        sizeBytes: fs.statSync(localPath).size,
        driveFileId: fileId,
        serverFileId: safeName,
        createdAt: Date.now(),
        renderSummary: meta.width && meta.height ? `${meta.width}x${meta.height} · Drive` : 'Google Drive',
      };
      await recordAsset({
        id: asset.id,
        uid,
        name: asset.name,
        kind: asset.kind,
        source: 'drive',
        bucket: 'uploads',
        serverFileId: safeName,
        url: asset.url,
        duration: asset.duration,
        width: asset.width,
        height: asset.height,
        sizeBytes: asset.sizeBytes,
        renderSummary: asset.renderSummary,
        createdAt: asset.createdAt,
      });
      res.json({ asset });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Gagal mengimpor file dari Google Drive.' });
    }
  });

  app.post('/api/drive/upload', async (req: Request, res: Response) => {
    const authHeader = driveTokenFrom(req, res);
    if (!authHeader) return;
    try {
      const uid = requireUid(req, res);
      if (!uid) return;
      const mediaUrl = String(req.body?.mediaUrl || '');
      const title = String(req.body?.name || `KlipAI_${Date.now()}.mp4`);
      const localPath = resolveMediaUrlToLocal(mediaUrl, uid);
      if (!localPath) {
        res.status(400).json({ error: 'Berkas lokal untuk diunggah tidak ditemukan.' });
        return;
      }

      const fileBytes = fs.readFileSync(localPath);
      const mimeType = req.body?.mimeType || 'video/mp4';

      const initRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,webViewLink',
        {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Type': mimeType,
            'X-Upload-Content-Length': String(fileBytes.length),
          },
          body: JSON.stringify({ name: title }),
        }
      );

      const uploadLocation = initRes.headers.get('location');
      if (!initRes.ok || !uploadLocation) {
        res.status(initRes.status).json({ error: 'Gagal memulai unggahan ke Google Drive.' });
        return;
      }

      const upRes = await fetch(uploadLocation, {
        method: 'PUT',
        headers: { 'Content-Type': mimeType },
        body: fileBytes,
      });
      const uploaded = await upRes.json();
      if (!upRes.ok) {
        res.status(upRes.status).json({ error: uploaded?.error?.message || 'Unggahan Drive gagal.' });
        return;
      }

      res.json({ file: uploaded });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Gagal mengunggah hasil ke Google Drive.' });
    }
  });

  // Vite dev middleware or production dist static serve
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);

  // Live API WebSocket bridge (gemini-3.8-live)
  const wss = new WebSocketServer({ server, path: '/api/live' });
  wss.on('connection', async (clientWs: WebSocket, req: http.IncomingMessage) => {
    let session: any = null;
    try {
      // The browser WebSocket API cannot set request headers, so the Firebase ID
      // token arrives as a query parameter. It must be verified before opening a
      // paid Gemini Live session.
      const wsUrl = new URL(req.url || '/api/live', `http://${req.headers.host || 'localhost'}`);
      const liveUser = await verifyIdToken(String(wsUrl.searchParams.get('token') || ''));
      if (!liveUser?.uid) throw new Error('Autentikasi diperlukan untuk sesi Live.');
      if (!rateLimiter.check(liveUser.uid, 5).allowed) {
        throw new Error('Terlalu banyak permintaan sesi Live. Coba lagi sebentar lagi.');
      }

      const ai = getAiClient();
      session = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } },
          },
          systemInstruction:
            'Kamu asisten kreatif studio edit video Klip AI berbahasa Indonesia yang ramah, ringkas, dan membantu kreator menyusun hook, pacing, musik latar, serta subtitle video pendek.',
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== WebSocket.OPEN) return;
            for (const part of message.serverContent?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ audio: part.inlineData.data }));
              }
            }
            if (message.serverContent?.interrupted) {
              clientWs.send(JSON.stringify({ interrupted: true }));
            }
          },
          onerror: (e: any) => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ error: e?.message || 'Sesi Live terputus.' }));
            }
          },
        },
      });
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ ready: true }));
      }
    } catch (err: any) {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ error: err?.message || 'Gagal membuka sesi Gemini Live.' }));
        clientWs.close();
      }
      return;
    }

    clientWs.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.audio && session) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.text && session) {
          session.sendRealtimeInput({ text: String(msg.text) });
        }
      } catch {
        // Ignore malformed client frame
      }
    });

    clientWs.on('close', () => {
      try {
        session?.close?.();
      } catch {
        // Ignore
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Klipflow Studio berjalan di http://0.0.0.0:${PORT}`);
  });
}

startServer();
