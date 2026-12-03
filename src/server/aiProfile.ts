import {
  ALLOWED_API_KEY_ENV_VARS,
  isValidModelName,
  validateExternalBaseUrl,
} from '../utils/aiConfig.ts';
import type { AiProviderType, ApiKeyEnvVar } from '../types/studio.ts';

/**
 * Server-side resolution of AI configuration.
 *
 * SECURITY: the server must never take `baseUrl` or `apiKeyEnvVar` from the
 * request body. Doing so let an unauthenticated caller point the server at their
 * own HTTPS endpoint and receive the server's Gemini/OpenAI key in the
 * Authorization header. Both fields now come exclusively from the stored profile
 * document in Firestore; the client may only name a profile and a model.
 */
export interface StoredAiProfile {
  id?: string;
  provider?: unknown;
  baseUrl?: unknown;
  model?: unknown;
  availableModels?: unknown;
  apiKeyEnvVar?: unknown;
  vision?: unknown;
  audio?: unknown;
  enabled?: unknown;
}

export interface TrustedAiConfig {
  profileId: string;
  provider: AiProviderType;
  baseUrl: string;
  model: string;
  /** Alternatives from the profile, tried in order when the chosen model is overloaded. */
  availableModels: string[];
  apiKeyEnvVar: ApiKeyEnvVar;
  vision: boolean;
  audio: boolean;
}

/** Parse the comma-separated ALLOWED_AI_BASE_URLS env value. */
export function parseAllowedBaseUrls(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const check = validateExternalBaseUrl(entry);
      return check.valid ? check.normalizedUrl : '';
    })
    .filter(Boolean);
}

/**
 * Exact-origin comparison against the allowlist. No suffix or prefix matching:
 * `https://api.openai.com.evil.tld/v1` must never pass because
 * `https://api.openai.com/v1` is allowed.
 */
export function isBaseUrlAllowed(baseUrl: string, allowlist: string[]): boolean {
  if (allowlist.length === 0) return false;
  const check = validateExternalBaseUrl(baseUrl);
  if (!check.valid) return false;
  return allowlist.some((allowed) => allowed === check.normalizedUrl);
}

/**
 * Builds the effective AI config from the stored profile only.
 *
 * The requested model is honoured only when the stored profile actually lists
 * it; otherwise the profile's own default is used.
 */
export function resolveTrustedAiConfig(
  stored: StoredAiProfile | null,
  requestedModel?: string
): TrustedAiConfig {
  if (!stored) {
    throw new Error('Profil AI tidak ditemukan di server.');
  }
  if (stored.enabled === false) {
    throw new Error('Profil AI ini sedang dinonaktifkan oleh admin.');
  }

  const provider: AiProviderType =
    stored.provider === 'openai_compatible' ? 'openai_compatible' : 'gemini';

  const apiKeyEnvVar: ApiKeyEnvVar = ALLOWED_API_KEY_ENV_VARS.includes(
    stored.apiKeyEnvVar as ApiKeyEnvVar
  )
    ? (stored.apiKeyEnvVar as ApiKeyEnvVar)
    : provider === 'gemini'
      ? 'GEMINI_API_KEY'
      : 'OPENAI_API_KEY';

  const available = Array.isArray(stored.availableModels)
    ? stored.availableModels.map((m) => String(m ?? '').trim()).filter(Boolean)
    : [];
  const defaultModel = String(stored.model ?? '').trim() || available[0] || '';
  const requested = String(requestedModel ?? '').trim();

  let model = defaultModel;
  if (requested && (available.length === 0 || available.includes(requested))) {
    model = requested;
  }

  // Gemini goes through the SDK, which owns its own endpoint — never a base URL.
  let baseUrl = '';
  if (provider === 'openai_compatible') {
    baseUrl = String(stored.baseUrl ?? '').trim();
    if (!baseUrl) {
      throw new Error('Profil AI OpenAI-compatible ini belum memiliki Base URL.');
    }
    const check = validateExternalBaseUrl(baseUrl);
    if (!check.valid) {
      throw new Error(check.error || 'Base URL profil AI tidak valid.');
    }
    baseUrl = check.normalizedUrl;
  } else {
    // Validated by shape, not by a fixed list: the live model list comes from the
    // Gemini API, so pinning names here would silently reset any new model back
    // to the default.
    if (!isValidModelName(model)) {
      model = 'gemini-4-hydrogen';
    }
  }

  if (!model) {
    throw new Error('Profil AI ini belum memiliki model yang valid.');
  }

  return {
    profileId: String(stored.id ?? '').trim(),
    provider,
    baseUrl,
    model,
    availableModels: Array.from(
      new Set([model, ...available.filter((m) => isValidModelName(m))])
    ),
    apiKeyEnvVar,
    vision: stored.vision !== false,
    audio: stored.audio !== false,
  };
}
