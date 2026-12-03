import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isBaseUrlAllowed,
  parseAllowedBaseUrls,
  resolveTrustedAiConfig,
} from './aiProfile.ts';
import { isValidModelName } from '../utils/aiConfig.ts';

test('aiProfile: accepts a Gemini model that is not in the static fallback list', () => {
  // Regression: the server used to reset any model outside a hardcoded
  // two-entry list, so every model the Gemini API actually offers was silently
  // swapped for gemini-4-hydrogen.
  const stored = {
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    availableModels: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-2.5-pro'],
    apiKeyEnvVar: 'GEMINI_API_KEY',
    enabled: true,
  };

  assert.equal(resolveTrustedAiConfig(stored, 'gemini-3.8-flash').model, 'gemini-3.8-flash');
  assert.equal(resolveTrustedAiConfig(stored, 'gemini-2.5-pro').model, 'gemini-2.5-pro');
});

test('isValidModelName: accepts real model ids and rejects malformed ones', () => {
  for (const ok of [
    'gemini-4-hydrogen',
    'gemini-3.1-pro-preview-customtools',
    'gemini-flash-latest',
    'gemini-2.5-flash',
  ]) {
    assert.equal(isValidModelName(ok), true, `${ok} should be valid`);
  }

  for (const bad of [
    '',
    'has space',
    'has/slash',
    'has:colon',
    '../traversal',
    'a'.repeat(121),
    null,
    undefined,
    42,
  ]) {
    assert.equal(isValidModelName(bad as any), false, `${String(bad)} should be invalid`);
  }
});

test('aiProfile: base URL and key env var come from the stored profile', () => {
  const stored = {
    provider: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    availableModels: ['gpt-4o-mini'],
    apiKeyEnvVar: 'OPENAI_API_KEY',
    enabled: true,
  };

  const cfg = resolveTrustedAiConfig(stored, 'gpt-4o-mini');
  assert.equal(cfg.provider, 'openai_compatible');
  assert.equal(cfg.baseUrl, 'https://api.openai.com/v1');
  assert.equal(cfg.apiKeyEnvVar, 'OPENAI_API_KEY');
});

test('aiProfile: ignores a requested model the profile does not list', () => {
  const stored = {
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    availableModels: ['gemini-4-hydrogen'],
    apiKeyEnvVar: 'GEMINI_API_KEY',
    enabled: true,
  };

  assert.equal(resolveTrustedAiConfig(stored, 'gemini-3.5-transcribe').model, 'gemini-4-hydrogen');
  assert.equal(resolveTrustedAiConfig(stored, 'attacker-model').model, 'gemini-4-hydrogen');
  assert.equal(resolveTrustedAiConfig(stored, 'gemini-3.5-transcribe'.toString()).model, 'gemini-4-hydrogen');
});

test('aiProfile: honours a requested model that the profile does list', () => {
  const stored = {
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    availableModels: ['gemini-4-hydrogen', 'gemini-3.5-transcribe'],
    apiKeyEnvVar: 'GEMINI_API_KEY',
    enabled: true,
  };

  assert.equal(resolveTrustedAiConfig(stored, 'gemini-3.5-transcribe').model, 'gemini-3.5-transcribe');
});

test('aiProfile: gemini profiles never carry a base URL', () => {
  const stored = {
    provider: 'gemini',
    baseUrl: 'https://evil.tld/v1',
    model: 'gemini-4-hydrogen',
    availableModels: ['gemini-4-hydrogen'],
    apiKeyEnvVar: 'GEMINI_API_KEY',
    enabled: true,
  };

  assert.equal(resolveTrustedAiConfig(stored, undefined).baseUrl, '');
});

test('aiProfile: an unknown key env var falls back to the provider default', () => {
  const cfg = resolveTrustedAiConfig(
    {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      availableModels: ['gemini-4-hydrogen'],
      apiKeyEnvVar: 'AWS_SECRET_ACCESS_KEY',
      enabled: true,
    },
    undefined
  );

  assert.equal(cfg.apiKeyEnvVar, 'GEMINI_API_KEY');
});

test('aiProfile: rejects disabled profiles, missing profiles and bad base URLs', () => {
  assert.throws(() => resolveTrustedAiConfig(null, undefined), /tidak ditemukan/);

  assert.throws(
    () => resolveTrustedAiConfig({ provider: 'gemini', enabled: false }, undefined),
    /dinonaktifkan/
  );

  assert.throws(
    () =>
      resolveTrustedAiConfig(
        { provider: 'openai_compatible', baseUrl: 'http://plain-http.tld/v1', enabled: true, model: 'm' },
        undefined
      ),
    /HTTPS/
  );

  assert.throws(
    () =>
      resolveTrustedAiConfig(
        { provider: 'openai_compatible', baseUrl: 'http://127.0.0.1:8080/v1', enabled: true, model: 'm' },
        undefined
      ),
    /HTTPS|lokal|privat/
  );
});

test('aiProfile: base URL allowlist requires an exact match', () => {
  const allow = parseAllowedBaseUrls('https://api.openai.com/v1, https://gateway.internal.example/v1');
  assert.deepEqual(allow, ['https://api.openai.com/v1', 'https://gateway.internal.example/v1']);

  assert.equal(isBaseUrlAllowed('https://api.openai.com/v1', allow), true);
  assert.equal(isBaseUrlAllowed('https://api.openai.com/v1/', allow), true);
});

test('aiProfile: allowlist rejects lookalike hosts and suffixes', () => {
  const allow = parseAllowedBaseUrls('https://api.openai.com/v1');

  assert.equal(isBaseUrlAllowed('https://api.openai.com.evil.tld/v1', allow), false);
  assert.equal(isBaseUrlAllowed('https://evil.tld/api.openai.com/v1', allow), false);
  assert.equal(isBaseUrlAllowed('https://api.openai.com/v2', allow), false);
  assert.equal(isBaseUrlAllowed('https://api.openai.com/v1/extra', allow), false);
});

test('aiProfile: an empty allowlist rejects every external base URL', () => {
  assert.deepEqual(parseAllowedBaseUrls(''), []);
  assert.deepEqual(parseAllowedBaseUrls(undefined), []);
  assert.equal(isBaseUrlAllowed('https://api.openai.com/v1', []), false);
});

test('aiProfile: allowlist drops entries that are not valid public HTTPS URLs', () => {
  const allow = parseAllowedBaseUrls('http://insecure.tld, https://ok.example/v1, http://localhost:9000');
  assert.deepEqual(allow, ['https://ok.example/v1']);
});
