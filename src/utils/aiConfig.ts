import type {
  AiProfile,
  ApiKeyEnvVar,
  ServerLimitsConfig,
  UserAccount,
} from '../types/studio';

export const ROOT_ADMIN_EMAIL = 'nengkirahmat@gmail.com';

/**
 * Fallback Gemini model list.
 *
 * The authoritative list is discovered from the Gemini API at runtime
 * (see `/api/ai/models`), because a list baked into the source goes stale the
 * moment Google ships a model. This is only used when that call fails, and to
 * seed the default profile.
 *
 * The first three were verified against the live API to accept text, images AND
 * audio in one request (the OpenAI-compatible surface), which is what the
 * editor's moment-picking and analysis need. Keep multimodal models at the front.
 */
export const ALLOWED_GEMINI_TEXT_MODELS = [
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.7-flash',
  'gemini-4-hydrogen',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-4-neon',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-transcribe',
  'gemini-3.1-pro-preview',
  'gemini-2.5-flash',
  'gemini-flash-latest',
];

/** Default model: text + vision + audio, verified working with the editor's key. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3-flash-preview';

/**
 * Fallback list of image-capable models for the "Editor Foto" tab.
 *
 * The chat list above is deliberately text-only — an image model cannot answer
 * a JSON-mode request — so the photo tab discovers its own list from the same
 * live endpoint (`/api/ai/image/models`). This is only the seed used when that
 * call fails or the key is missing, and it must stay free of text models: a text
 * model sent a photo answers with a description and no image bytes.
 *
 * Order is preference order for that seed. The live list is authoritative, so a
 * name that differs here but exists upstream still appears in the picker.
 */
export const ALLOWED_GEMINI_IMAGE_MODELS = [
  'nano-banana-2.0',
  'nano-banana-pro',
  'nano-banana',
  'gemini-3.1-flash-image',
  'gemini-3-pro-image',
  'imagen-4.0-generate-001',
];

/**
 * Shape check for a model identifier.
 *
 * Model choice is not a trust boundary the way an endpoint URL is, so this
 * validates the string rather than pinning a list — otherwise every model
 * Google adds would be rejected until the source was edited and redeployed.
 */
export function isValidModelName(model: unknown): boolean {
  return typeof model === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(model);
}

export const ALLOWED_API_KEY_ENV_VARS: ApiKeyEnvVar[] = [
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'CUSTOM_AI_API_KEY',
  'NONE',
];

export const DEFAULT_AI_PROFILES: AiProfile[] = [
  {
    id: 'gemini-default',
    name: 'Gemini Studio (Bawaan)',
    provider: 'gemini',
    baseUrl: '',
    model: DEFAULT_GEMINI_MODEL,
    availableModels: [...ALLOWED_GEMINI_TEXT_MODELS],
    apiKeyEnvVar: 'GEMINI_API_KEY',
    vision: true,
    audio: true,
    enabled: true,
  },
  {
    id: 'openai-compatible-sample',
    name: 'OpenAI-Compatible Gateway',
    provider: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    availableModels: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
    apiKeyEnvVar: 'OPENAI_API_KEY',
    vision: true,
    audio: true,
    enabled: true,
  },
];

export const DEFAULT_SERVER_LIMITS: ServerLimitsConfig = {
  maxWorkers: 2,
  maxJobsPerUser: 3,
  defaultTokensPerDay: 250000,
  defaultAiJobsPerDay: 40,
  allowLinkDownload: true,
  defaultProfileId: 'gemini-default',
};
export function getTodayDateKey(date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }

  // IPv6 private / link-local ranges
  if (host.includes(':')) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
      return true;
    }
    if (host === '::' || host.startsWith('::ffff:127.') || host.startsWith('::ffff:10.') || host.startsWith('::ffff:192.168.')) {
      return true;
    }
  }

  // IPv4 dotted quad checks
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  return false;
}

export function validateExternalBaseUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string;
  error?: string;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, normalizedUrl: '', error: 'Base URL endpoint OpenAI-compatible wajib diisi.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: '', error: 'Format Base URL tidak valid.' };
  }
  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'Base URL endpoint eksternal wajib menggunakan HTTPS.',
    };
  }
  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'Base URL tidak boleh menyertakan kredensial user:pass.',
    };
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'Base URL tidak boleh mengarah ke alamat lokal atau jaringan privat.',
    };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return {
    valid: true,
    normalizedUrl: `${parsed.origin}${cleanPath}`,
  };
}

export function sanitizeProfileId(rawId: string): string {
  const clean = String(rawId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return clean || `profile_${Date.now()}`;
}

export function sanitizeAiProfile(input: Partial<AiProfile>): AiProfile {
  const provider = input.provider === 'openai_compatible' ? 'openai_compatible' : 'gemini';
  const apiKeyEnvVar: ApiKeyEnvVar = ALLOWED_API_KEY_ENV_VARS.includes(
    input.apiKeyEnvVar as ApiKeyEnvVar
  )
    ? (input.apiKeyEnvVar as ApiKeyEnvVar)
    : provider === 'gemini'
      ? 'GEMINI_API_KEY'
      : 'OPENAI_API_KEY';

  const rawModels = Array.isArray(input.availableModels)
    ? input.availableModels.map((m) => String(m || '').trim()).filter(Boolean)
    : [];
  const primaryModel = String(input.model || '').trim() || rawModels[0] || (provider === 'gemini' ? 'gemini-4-hydrogen' : 'gpt-4o-mini');
  const uniqueModels = Array.from(new Set([primaryModel, ...rawModels])).slice(0, 30);

  let baseUrl = String(input.baseUrl || '').trim();
  if (provider === 'gemini') {
    baseUrl = '';
  } else {
    const check = validateExternalBaseUrl(baseUrl);
    baseUrl = check.valid ? check.normalizedUrl : 'https://api.openai.com/v1';
  }

  return {
    id: sanitizeProfileId(input.id || input.name || 'profile'),
    name: String(input.name || 'Profil AI Baru').trim().slice(0, 80) || 'Profil AI Baru',
    provider,
    baseUrl,
    model: primaryModel.slice(0, 120),
    availableModels: uniqueModels.map((m) => m.slice(0, 120)),
    apiKeyEnvVar,
    vision: Boolean(input.vision ?? true),
    audio: Boolean(input.audio ?? (provider === 'gemini')),
    enabled: Boolean(input.enabled ?? true),
  };
}

export function resolveActiveProfileAndModel(
  profiles: AiProfile[],
  preferredProfileId?: string,
  preferredModel?: string
): { profile: AiProfile; model: string } {
  const pool = profiles.length > 0 ? profiles : DEFAULT_AI_PROFILES;
  const enabledPool = pool.filter((p) => p.enabled);
  const effectivePool = enabledPool.length > 0 ? enabledPool : DEFAULT_AI_PROFILES;

  const profile =
    effectivePool.find((p) => p.id === preferredProfileId) ||
    effectivePool.find((p) => p.id === 'gemini-default') ||
    effectivePool[0];

  const candidateModels =
    profile.availableModels.length > 0 ? profile.availableModels : [profile.model];

  const model =
    preferredModel && candidateModels.includes(preferredModel)
      ? preferredModel
      : profile.model || candidateModels[0];

  return { profile, model };
}

export function normalizeUserUsageForToday(
  account: Pick<UserAccount, 'usageDate' | 'tokensUsedToday' | 'aiJobsUsedToday'>,
  todayDate = getTodayDateKey()
): { usageDate: string; tokensUsedToday: number; aiJobsUsedToday: number } {
  if (account.usageDate !== todayDate) {
    return {
      usageDate: todayDate,
      tokensUsedToday: 0,
      aiJobsUsedToday: 0,
    };
  }
  return {
    usageDate: account.usageDate,
    tokensUsedToday: Math.max(0, Number(account.tokensUsedToday) || 0),
    aiJobsUsedToday: Math.max(0, Number(account.aiJobsUsedToday) || 0),
  };
}

export function checkDailyQuota(
  account: Pick<
    UserAccount,
    'isActive' | 'quotaTokensPerDay' | 'quotaAiJobsPerDay' | 'usageDate' | 'tokensUsedToday' | 'aiJobsUsedToday'
  > | null,
  estimatedTokens = 1200,
  todayDate = getTodayDateKey()
): {
  allowed: boolean;
  reason?: string;
  remainingJobs: number;
  remainingTokens: number;
} {
  if (!account) {
    return {
      allowed: true,
      remainingJobs: DEFAULT_SERVER_LIMITS.defaultAiJobsPerDay,
      remainingTokens: DEFAULT_SERVER_LIMITS.defaultTokensPerDay,
    };
  }

  if (!account.isActive) {
    return {
      allowed: false,
      reason: 'Akun Anda sedang dinonaktifkan oleh admin. Hubungi admin untuk mengaktifkan kembali.',
      remainingJobs: 0,
      remainingTokens: 0,
    };
  }

  const normalized = normalizeUserUsageForToday(account, todayDate);
  const remainingJobs = Math.max(0, account.quotaAiJobsPerDay - normalized.aiJobsUsedToday);
  const remainingTokens = Math.max(0, account.quotaTokensPerDay - normalized.tokensUsedToday);

  if (normalized.aiJobsUsedToday + 1 > account.quotaAiJobsPerDay) {
    return {
      allowed: false,
      reason: `Kuota proses AI harian (${account.quotaAiJobsPerDay} tugas/hari) sudah habis.`,
      remainingJobs,
      remainingTokens,
    };
  }

  if (normalized.tokensUsedToday + estimatedTokens > account.quotaTokensPerDay) {
    return {
      allowed: false,
      reason: `Kuota token AI harian (${account.quotaTokensPerDay.toLocaleString('id-ID')} token) tidak mencukupi.`,
      remainingJobs,
      remainingTokens,
    };
  }

  return {
    allowed: true,
    remainingJobs,
    remainingTokens,
  };
}
