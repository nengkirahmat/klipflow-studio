import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AI_PROFILES,
  DEFAULT_GEMINI_MODEL,
  checkDailyQuota,
  resolveActiveProfileAndModel,
  sanitizeAiProfile,
  validateExternalBaseUrl,
} from './aiConfig.ts';

describe('validateExternalBaseUrl (SSRF guard)', () => {
  it('accepts valid HTTPS OpenAI-compatible URL and strips trailing slashes', () => {
    const res = validateExternalBaseUrl('https://api.openai.com/v1///');
    assert.equal(res.valid, true);
    assert.equal(res.normalizedUrl, 'https://api.openai.com/v1');
  });

  it('rejects plain HTTP and localhost / private IPs', () => {
    assert.equal(validateExternalBaseUrl('http://api.openai.com/v1').valid, false);
    assert.equal(validateExternalBaseUrl('https://localhost:8000/v1').valid, false);
    assert.equal(validateExternalBaseUrl('https://127.0.0.1/v1').valid, false);
    assert.equal(validateExternalBaseUrl('https://169.254.169.254/latest').valid, false);
    assert.equal(validateExternalBaseUrl('https://192.168.1.50/v1').valid, false);
    assert.equal(validateExternalBaseUrl('https://10.0.0.8/v1').valid, false);
    assert.equal(validateExternalBaseUrl('https://user:pass@api.openai.com/v1').valid, false);
  });
});

describe('resolveActiveProfileAndModel', () => {
  it('falls back to enabled profile and valid model when selection is missing or disabled', () => {
    const profiles = DEFAULT_AI_PROFILES.map((p) =>
      p.id === 'openai-compatible-sample' ? { ...p, enabled: false } : p
    );
    const resolved = resolveActiveProfileAndModel(profiles, 'openai-compatible-sample', 'gpt-4o');
    assert.equal(resolved.profile.id, 'gemini-default');
    // Tracked by constant: this assertion used to hardcode a model name and so
    // silently pinned the default even when it was deliberately changed.
    assert.equal(resolved.model, DEFAULT_GEMINI_MODEL);
  });

  it('defaults to a model that accepts text, vision and audio', () => {
    const gemini = DEFAULT_AI_PROFILES.find((p) => p.id === 'gemini-default');
    assert.ok(gemini, 'gemini-default profile must exist');
    assert.equal(gemini.model, DEFAULT_GEMINI_MODEL);
    assert.equal(gemini.vision, true);
    assert.equal(gemini.audio, true);
    assert.ok(
      gemini.availableModels.includes(DEFAULT_GEMINI_MODEL),
      'the default model must be selectable in its own profile'
    );
    assert.ok(
      gemini.availableModels.length >= 3,
      'the profile needs alternatives for when a model is overloaded'
    );
  });

  it('honors user choice when profile is enabled and model is listed', () => {
    const resolved = resolveActiveProfileAndModel(
      DEFAULT_AI_PROFILES,
      'openai-compatible-sample',
      'gpt-4o'
    );
    assert.equal(resolved.profile.id, 'openai-compatible-sample');
    assert.equal(resolved.model, 'gpt-4o');
  });
});

describe('sanitizeAiProfile', () => {
  it('enforces allowed apiKeyEnvVar and strips unsafe baseUrl', () => {
    const sanitized = sanitizeAiProfile({
      id: 'My Custom Profile!!',
      name: 'Groq Gateway',
      provider: 'openai_compatible',
      baseUrl: 'https://127.0.0.1/v1',
      model: 'llama-3.3-70b',
      availableModels: ['llama-3.3-70b'],
      apiKeyEnvVar: 'AWS_SECRET' as any,
    });
    assert.equal(sanitized.id, 'my-custom-profile');
    assert.equal(sanitized.apiKeyEnvVar, 'OPENAI_API_KEY');
    assert.equal(sanitized.baseUrl, 'https://api.openai.com/v1');
  });
});

describe('checkDailyQuota', () => {
  it('resets daily counter when usageDate rolls over and blocks inactive or over-limit accounts', () => {
    const yesterdayRes = checkDailyQuota(
      {
        isActive: true,
        quotaAiJobsPerDay: 5,
        quotaTokensPerDay: 10000,
        usageDate: '2026-11-29',
        aiJobsUsedToday: 5,
        tokensUsedToday: 10000,
      },
      500,
      '2026-11-30'
    );
    assert.equal(yesterdayRes.allowed, true);
    assert.equal(yesterdayRes.remainingJobs, 5);

    const blockedRes = checkDailyQuota(
      {
        isActive: true,
        quotaAiJobsPerDay: 5,
        quotaTokensPerDay: 10000,
        usageDate: '2026-11-30',
        aiJobsUsedToday: 5,
        tokensUsedToday: 2000,
      },
      500,
      '2026-11-30'
    );
    assert.equal(blockedRes.allowed, false);

    const inactiveRes = checkDailyQuota(
      {
        isActive: false,
        quotaAiJobsPerDay: 100,
        quotaTokensPerDay: 100000,
        usageDate: '2026-11-30',
        aiJobsUsedToday: 0,
        tokensUsedToday: 0,
      },
      500,
      '2026-11-30'
    );
    assert.equal(inactiveRes.allowed, false);
  });
});
