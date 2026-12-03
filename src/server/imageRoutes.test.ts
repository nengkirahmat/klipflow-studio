import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { TrustedAiConfig } from './aiProfile.ts';
import { createImageRoutes, type ImageRoutesDeps } from './imageRoutes.ts';

/**
 * Contract tests for the photo routes.
 *
 * The routes are driven over a real HTTP socket with fake dependencies, which
 * is the only way to check the things that actually broke in practice: whether
 * the router is mounted at all, which status code a rejected request gets, and
 * whether a job is billed and recorded exactly once. No Firebase project, no API
 * key, and no FFmpeg are involved — `probeMedia` and `writeImage` are faked.
 */

/** A real 1x1 PNG: the routes sniff magic bytes, so a stub string will not do. */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'klipai-img-test-'));
const storedImagePath = path.join(tempDir, 'source.png');
fs.writeFileSync(storedImagePath, Buffer.from(PNG_BASE64, 'base64'));

after(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const GEMINI_PROFILE: TrustedAiConfig = {
  profileId: 'gemini-default',
  provider: 'gemini',
  baseUrl: '',
  model: 'gemini-3.7-flash',
  availableModels: ['gemini-3.7-flash'],
  apiKeyEnvVar: 'GEMINI_API_KEY',
  vision: true,
  audio: true,
};

interface Recorder {
  quotaChecks: number[];
  usage: Array<{ action: string; tokens: number }>;
  assets: any[];
  writes: Array<{ extension: string; bytes: number }>;
  /** The request objects the routes handed to the model, in order. */
  requests: any[];
  generateCalls: number;
  /** Multipart edit bodies sent to an OpenAI-compatible gateway. */
  gatewayForms: FormData[];
  /** Masks handed to the alpha conversion (which the real server does in FFmpeg). */
  maskConversions: string[];
  /** Image URLs the routes asked to download. */
  remoteFetches: string[];
}

function makeDeps(overrides: Partial<ImageRoutesDeps> = {}) {
  const rec: Recorder = {
    quotaChecks: [],
    usage: [],
    assets: [],
    writes: [],
    requests: [],
    generateCalls: 0,
    gatewayForms: [],
    maskConversions: [],
    remoteFetches: [],
  };

  const deps: ImageRoutesDeps = {
    requireUid: (req, res) => {
      const uid = String((req.headers['x-test-uid'] as string) || '');
      if (!uid) {
        res.status(401).json({ error: 'Autentikasi diperlukan.' });
        return null;
      }
      return uid;
    },
    sendError: (res, err, fallback) => {
      res.status(500).json({ error: err?.message || fallback });
    },
    loadTrustedAiConfig: async () => ({ ...GEMINI_PROFILE }),
    getProfileShape: async () => ({ provider: 'gemini' as const, enabled: true }),
    assertAiQuota: async (_uid, tokens) => {
      rec.quotaChecks.push(Number(tokens) || 0);
    },
    recordAiUsage: async (_uid, action, _profileId, _model, tokens) => {
      rec.usage.push({ action, tokens: Number(tokens) || 0 });
    },
    recordAsset: async (record) => {
      rec.assets.push(record);
    },
    getAiClient: () => ({}),
    // Mirrors the real walk (generateWithFallback): the first candidate is the
    // one tried, not the profile's text model. A fake that always answered with
    // `cfg.model` would make every model-selection assertion meaningless.
    geminiGenerate: async (_client, cfg, requestFor, candidates) => {
      const chosen = candidates?.[0] ?? cfg.model;
      rec.generateCalls += 1;
      rec.requests.push(requestFor(chosen, true));
      return {
        model: chosen,
        response: {
          candidates: [
            {
              content: {
                parts: [
                  { text: 'Berikut hasil editnya.' },
                  { inlineData: { mimeType: 'image/png', data: PNG_BASE64 } },
                ],
              },
            },
          ],
        },
      };
    },
    resolveMediaUrlToLocal: (url) => (String(url).includes('missing') ? null : storedImagePath),
    probeMedia: async () => ({ duration: 0, width: 640, height: 480, hasAudio: false }),
    writeImage: (_uid, bytes, extension) => {
      rec.writes.push({ extension, bytes: bytes.length });
      const filename = `ai_test_${rec.writes.length}${extension}`;
      const localPath = path.join(tempDir, filename);
      fs.writeFileSync(localPath, bytes);
      return { filename, url: `/api/media/images/${filename}?t=signed`, localPath };
    },
    fetchRemoteModelList: async () => ['gpt-4o-mini', 'seedream-3.0', 'flux-pro-1.1'],
    postOpenAiImageEdit: async (_cfg, form) => {
      rec.gatewayForms.push(form);
      return { status: 200, json: { data: [{ b64_json: PNG_BASE64 }] } };
    },
    fetchRemoteImage: async (url) => {
      rec.remoteFetches.push(url);
      return { mimeType: 'image/png', base64: PNG_BASE64 };
    },
    convertMaskToAlpha: async (maskBase64) => {
      rec.maskConversions.push(maskBase64);
      return maskBase64;
    },
    resolveServerApiKey: () => 'test-key',
    fetchImageModelList: async () => ['nano-banana-pro', 'gemini-3.1-flash-image'],
    imageModelFallback: ['nano-banana-pro'],
    ...overrides,
  };

  return { deps, rec };
}

/** Mounts the router on an ephemeral port, like the real server does under /api. */
async function withRoutes(
  deps: ImageRoutesDeps,
  run: (base: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api/ai/image', createImageRoutes(deps));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/**
 * A gateway-backed harness.
 *
 * Both `getProfileShape` and `loadTrustedAiConfig` are switched together because
 * on the server they read the same stored document and cannot disagree; a
 * harness where they do would test a state that cannot exist — and it did, which
 * is what made an earlier version of these tests fail.
 */
function gatewayDeps(overrides: Partial<ImageRoutesDeps> = {}) {
  return makeDeps({
    getProfileShape: async () => ({ provider: 'openai_compatible' as const, enabled: true }),
    loadTrustedAiConfig: async () => ({
      ...GEMINI_PROFILE,
      provider: 'openai_compatible' as const,
      baseUrl: 'https://ai.helipod.io/v1',
      apiKeyEnvVar: 'CUSTOM_AI_API_KEY' as const,
    }),
    ...overrides,
  });
}

const GATEWAY_BASE = '/api/media/images/source.png?t=signed';

async function post(base: string, route: string, body: unknown, uid = 'user-1') {
  const res = await fetch(`${base}/api/ai/image${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-uid': uid },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

async function get(base: string, route: string, uid = 'user-1') {
  const res = await fetch(`${base}/api/ai/image${route}`, { headers: { 'x-test-uid': uid } });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

test('imageRoutes: every route refuses an unauthenticated caller', async () => {
  const { deps, rec } = makeDeps();
  await withRoutes(deps, async (base) => {
    const edit = await post(base, '/edit', { prompt: 'apa saja' }, '');
    assert.equal(edit.status, 401);

    const upscale = await post(base, '/upscale', {}, '');
    assert.equal(upscale.status, 401);

    const frame = await post(base, '/frame', {}, '');
    assert.equal(frame.status, 401);

    const models = await get(base, '/models', '');
    assert.equal(models.status, 401);
  });
  // A rejected request must not bill anyone.
  assert.equal(rec.usage.length, 0);
  assert.equal(rec.generateCalls, 0);
});

test('imageRoutes: /models lists the image models the key can use', async () => {
  const { deps } = makeDeps();
  await withRoutes(deps, async (base) => {
    const res = await get(base, '/models');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.models, ['nano-banana-pro', 'gemini-3.1-flash-image']);
    assert.equal(res.body.supported, true);
    assert.equal(res.body.source, 'gemini');
  });
});

test('imageRoutes: /models falls back to the seeded list when the live call fails', async () => {
  const { deps } = makeDeps({ fetchImageModelList: async () => [] });
  await withRoutes(deps, async (base) => {
    const res = await get(base, '/models');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.models, ['nano-banana-pro']);
    assert.deepEqual(res.body.live, []);
    assert.equal(res.body.source, 'fallback');
  });
});

test('imageRoutes: /models keeps a seeded model visible next to the live list', async () => {
  // The regression this guards: the picker used to show only what the key
  // listed, so a model named in the seed could never be selected at all.
  const { deps } = makeDeps({
    fetchImageModelList: async () => ['nano-banana-pro'],
    imageModelFallback: ['nano-banana-2.0', 'nano-banana-pro'],
  });
  await withRoutes(deps, async (base) => {
    const res = await get(base, '/models');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.models, ['nano-banana-pro', 'nano-banana-2.0']);
    // Reported separately so the UI can mark it as an unlisted fallback.
    assert.deepEqual(res.body.live, ['nano-banana-pro']);
    assert.equal(res.body.source, 'gemini');
  });
});

test('imageRoutes: /edit refuses a requested model that cannot make images', async () => {
  const { deps, rec } = makeDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      mode: 'generatif',
      prompt: 'buat lebih cerah',
      model: 'gemini-3.7-flash',
      mediaUrl: '/api/media/images/source.png?t=signed',
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /bukan model gambar/);
  });
  // Rejected before any model call and before anything is billed.
  assert.equal(rec.generateCalls, 0);
  assert.equal(rec.usage.length, 0);
});

test('imageRoutes: /edit honours a model typed by hand', async () => {
  const { deps, rec } = makeDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      mode: 'generatif',
      prompt: 'buat lebih cerah',
      model: 'nano-banana-2.0',
      mediaUrl: '/api/media/images/source.png?t=signed',
    });
    assert.equal(res.status, 200);
    // The first candidate is the one the caller named, so the substitution
    // machinery never kicks in for an available model.
    assert.equal(rec.requests[0].model, 'nano-banana-2.0');
  });
});

test('imageRoutes: /models reports a disabled profile as unsupported', async () => {
  const { deps } = makeDeps({
    getProfileShape: async () => ({ provider: 'gemini' as const, enabled: false }),
  });
  await withRoutes(deps, async (base) => {
    const res = await get(base, '/models');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.models, []);
    assert.equal(res.body.supported, false);
    assert.match(res.body.message, /dinonaktifkan/);
  });
});

test('imageRoutes: a gateway whose endpoint is not allow-listed says exactly that', async () => {
  // For a gateway the allowlist is the real blocker — the server key cannot go
  // there — so the error is the accurate answer rather than a red herring.
  const { deps } = gatewayDeps({
    loadTrustedAiConfig: async () => {
      throw new Error('Base URL "https://ai.helipod.io/v1" tidak ada di ALLOWED_AI_BASE_URLS');
    },
  });
  await withRoutes(deps, async (base) => {
    const res = await get(base, '/models');
    assert.equal(res.status, 500);
    assert.match(res.body.error, /ALLOWED_AI_BASE_URLS/);
  });
});

test('imageRoutes: a disabled profile is reported as disabled', async () => {
  const { deps } = makeDeps({
    getProfileShape: async () => ({ provider: 'gemini' as const, enabled: false }),
  });
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      mode: 'generatif',
      prompt: 'apa saja',
      mediaUrl: '/api/media/images/source.png?t=signed',
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /dinonaktifkan/);
  });
});

test('imageRoutes: /edit rejects a generative request with no instruction', async () => {
  const { deps, rec } = makeDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', { mode: 'generatif', prompt: '   ' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /instruksi/i);
  });
  assert.equal(rec.quotaChecks.length, 0);
  assert.equal(rec.generateCalls, 0);
});

test('imageRoutes: /edit demands a mask for object removal', async () => {
  const { deps, rec } = makeDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', { mode: 'hapus-objek', mediaUrl: '/api/media/images/x.png' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /mask/i);
  });
  // The mask is only known after the photo is resolved, so quota is checked
  // first — but nothing is billed because no job ran.
  assert.equal(rec.usage.length, 0);
  assert.equal(rec.generateCalls, 0);
});

test('imageRoutes: /edit bills once and saves the returned image as an owned asset', async () => {
  const { deps, rec } = makeDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      mode: 'generatif',
      prompt: 'buat lebih cerah',
      mediaUrl: '/api/media/images/source.png?t=signed',
      aspectRatio: '9:16',
      imageSize: '2K',
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.mode, 'generatif');
    assert.equal(res.body.asset.kind, 'image');
    assert.equal(res.body.asset.source, 'rendered');
    assert.equal(res.body.note, 'Berikut hasil editnya.');
    assert.equal(res.body.assets.length, 1);

    // The source photo and the instruction both reach the model, and IMAGE must
    // be among the response modalities or the model answers with prose.
    const parts = rec.requests[0].contents[0].parts;
    assert.equal(parts[0].inlineData.mimeType, 'image/png');
    assert.equal(parts[1].text.includes('buat lebih cerah'), true);
    assert.equal(rec.requests[0].config.responseModalities.includes('IMAGE'), true);
    assert.equal(rec.requests[0].config.imageConfig.aspectRatio, '9:16');
  });

  assert.equal(rec.writes.length, 1);
  assert.equal(rec.assets.length, 1);
  assert.equal(rec.assets[0].bucket, 'images');
  assert.equal(rec.assets[0].uid, 'user-1');
  assert.equal(rec.assets[0].kind, 'image');
  // 2K generative job.
  assert.deepEqual(rec.quotaChecks, [3900]);
  assert.deepEqual(rec.usage, [{ action: 'image-edit', tokens: 3900 }]);
});

test('imageRoutes: /edit passes the painted mask as a second image', async () => {
  const { deps, rec } = makeDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      mode: 'hapus-objek',
      mediaUrl: '/api/media/images/source.png?t=signed',
      maskBase64: `data:image/png;base64,${PNG_BASE64}`,
    });

    assert.equal(res.status, 200);
    const parts = rec.requests[0].contents[0].parts;
    assert.equal(parts.length, 3);
    assert.equal(parts[1].inlineData.mimeType, 'image/png');
  });
});

test('imageRoutes: /edit reports a model that answers with prose and no picture', async () => {
  const { deps, rec } = makeDeps({
    geminiGenerate: async (_client, cfg, _requestFor, candidates) => ({
      model: candidates?.[0] ?? cfg.model,
      response: { candidates: [{ content: { parts: [{ text: 'Saya tidak bisa membuat gambar.' }] } }] },
    }),
  });
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      prompt: 'tambah topi',
      mediaUrl: '/api/media/images/source.png?t=signed',
    });
    assert.equal(res.status, 502);
    assert.match(res.body.error, /tidak mengembalikan gambar/);
    assert.match(res.body.error, /nano-banana-pro/);
  });
  assert.equal(rec.assets.length, 0);
});

test('imageRoutes: /edit answers 404 for a photo the caller does not own', async () => {
  const { deps, rec } = makeDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      prompt: 'apa saja',
      mediaUrl: '/api/media/images/missing.png',
    });
    assert.equal(res.status, 404);
  });
  assert.equal(rec.usage.length, 0);
});

test('imageRoutes: a job without a mask never pays for the mask conversion', async () => {
  const { deps, rec } = gatewayDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      mode: 'generatif',
      prompt: 'buat lebih cerah',
      model: 'seedream-3.0',
      mediaUrl: GATEWAY_BASE,
    });
    assert.equal(res.status, 200);
  });
  // FFmpeg runs only when there is something to convert.
  assert.equal(rec.maskConversions.length, 0);
  assert.equal(rec.gatewayForms[0].get('mask'), null);
});

test('imageRoutes: /upscale prefers the dedicated upscaler', async () => {
  const calls: any[] = [];
  const { deps, rec } = makeDeps({
    fetchImageModelList: async () => ['imagen-4.0-generate-001', 'nano-banana-pro'],
    getAiClient: () => ({
      models: {
        upscaleImage: async (params: any) => {
          calls.push(params);
          return {
            generatedImages: [{ image: { imageBytes: PNG_BASE64, mimeType: 'image/png' } }],
          };
        },
      },
    }),
  });

  await withRoutes(deps, async (base) => {
    const res = await post(base, '/upscale', {
      factor: 'x4',
      mediaUrl: '/api/media/images/source.png?t=signed',
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.model, 'imagen-4.0-generate-001');
    assert.equal(res.body.factor, 'x4');
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].upscaleFactor, 'x4');
  assert.equal(calls[0].config.enhanceInputImage, true);
  // The generative path is the fallback, not the first choice.
  assert.equal(rec.generateCalls, 0);
  assert.deepEqual(rec.usage, [{ action: 'image-upscale', tokens: 3600 }]);
});

test('imageRoutes: /upscale falls back to a generative model when the upscaler fails', async () => {
  const { deps, rec } = makeDeps({
    fetchImageModelList: async () => ['imagen-4.0-generate-001', 'nano-banana-pro'],
    getAiClient: () => ({
      models: {
        upscaleImage: async () => {
          throw new Error('upscale tidak didukung untuk kunci ini');
        },
      },
    }),
  });

  await withRoutes(deps, async (base) => {
    const res = await post(base, '/upscale', {
      factor: 'x2',
      mediaUrl: '/api/media/images/source.png?t=signed',
    });
    assert.equal(res.status, 200);
    // The upscaler threw, so the generative walk produced the result instead —
    // through the first candidate that is not the Imagen it already tried.
    assert.equal(res.body.model, 'nano-banana-pro');
  });

  assert.equal(rec.generateCalls, 1);
  assert.equal(rec.assets.length, 1);
});

test('imageRoutes: /frame is a local grab, not an AI job', async () => {
  const { deps, rec } = makeDeps();
  await withRoutes(deps, async (base) => {
    const missing = await post(base, '/frame', { mediaUrl: '/api/media/images/missing.png' });
    assert.equal(missing.status, 404);
  });
  // No FFmpeg is available in this harness, so a real grab cannot be exercised
  // here; what matters is that the route never charges AI quota for one.
  assert.equal(rec.quotaChecks.length, 0);
  assert.equal(rec.usage.length, 0);
});

test('imageRoutes: /models lists a gateway\'s image models with the seed appended', async () => {
  const { deps } = gatewayDeps();
  await withRoutes(deps, async (base) => {
    const res = await get(base, '/models');
    assert.equal(res.status, 200);
    // Chat models are filtered out of the live part, the seed is appended, and
    // a gateway list is never treated as the only option.
    assert.deepEqual(res.body.live, ['seedream-3.0', 'flux-pro-1.1']);
    assert.ok(res.body.models.includes('seedream-3.0'));
    assert.ok(res.body.models.includes('nano-banana-pro'));
    assert.ok(!res.body.models.includes('gpt-4o-mini'));
    assert.equal(res.body.supported, true);
    assert.equal(res.body.source, 'remote');
  });
});

test('imageRoutes: a gateway with no model list still leaves the picker usable', async () => {
  const { deps } = gatewayDeps({ fetchRemoteModelList: async () => [] });
  await withRoutes(deps, async (base) => {
    const res = await get(base, '/models');
    assert.equal(res.status, 200);
    assert.equal(res.body.supported, true);
    assert.ok(res.body.models.length > 0);
    assert.match(res.body.message, /ketik id model/i);
  });
});

test('imageRoutes: /edit sends a gateway a multipart edit with the alpha mask', async () => {
  const { deps, rec } = gatewayDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      mode: 'hapus-objek',
      model: 'seedream-3.0',
      mediaUrl: GATEWAY_BASE,
      maskBase64: `data:image/png;base64,${PNG_BASE64}`,
      imageSize: '2K',
      aspectRatio: '9:16',
      outputPixels: { width: 1080, height: 1920 },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.asset.kind, 'image');
    assert.equal(res.body.model, 'seedream-3.0');
  });

  assert.equal(rec.gatewayForms.length, 1);
  const form = rec.gatewayForms[0];
  assert.equal(form.get('model'), 'seedream-3.0');
  assert.equal(form.get('size'), '1152x2048');
  assert.ok(form.get('image') instanceof Blob);
  // Our white-on-black mask was converted before being attached.
  assert.ok(form.get('mask') instanceof Blob);
  assert.equal(rec.maskConversions.length, 1);
  // The prompt has to describe the convention the model actually receives.
  assert.match(String(form.get('prompt')), /transparan/);
});

test('imageRoutes: a gateway edit that returns a URL is downloaded, not trusted blind', async () => {
  const { deps, rec } = gatewayDeps({
    postOpenAiImageEdit: async () => ({
      status: 200,
      json: { data: [{ url: 'https://cdn.example.com/hasil.png' }] },
    }),
  });
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      mode: 'generatif',
      prompt: 'buat lebih cerah',
      model: 'seedream-3.0',
      mediaUrl: GATEWAY_BASE,
    });
    assert.equal(res.status, 200);
  });
  assert.deepEqual(rec.remoteFetches, ['https://cdn.example.com/hasil.png']);
  assert.equal(rec.assets.length, 1);
});

test('imageRoutes: a gateway without /images/edits is refused, never faked', async () => {
  // Falling back to a generation call would return a different picture and look
  // like an edit that ignored the photo.
  const { deps, rec } = gatewayDeps({
    postOpenAiImageEdit: async () => ({
      status: 404,
      json: { error: { message: 'unknown endpoint' } },
    }),
  });
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      mode: 'generatif',
      prompt: 'buat lebih cerah',
      model: 'seedream-3.0',
      mediaUrl: GATEWAY_BASE,
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /images\/edits/);
  });
  assert.equal(rec.assets.length, 0);
  assert.equal(rec.usage.length, 0);
});

test('imageRoutes: a gateway names its own models, so the name is not second-guessed', async () => {
  // `sd-3.5-turbo` matches no image keyword; on a gateway that is the operator's
  // business, and rejecting it would make their model unusable.
  const { deps, rec } = gatewayDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/edit', {
      mode: 'generatif',
      prompt: 'buat lebih cerah',
      model: 'sd-3.5-turbo',
      mediaUrl: GATEWAY_BASE,
    });
    assert.equal(res.status, 200);
    assert.equal(rec.gatewayForms[0].get('model'), 'sd-3.5-turbo');
  });
});

test('imageRoutes: /upscale on a gateway is honest about being a recreate', async () => {
  const { deps, rec } = gatewayDeps();
  await withRoutes(deps, async (base) => {
    const res = await post(base, '/upscale', {
      factor: 'x4',
      model: 'seedream-3.0',
      mediaUrl: GATEWAY_BASE,
      outputPixels: { width: 1080, height: 1350 },
    });
    assert.equal(res.status, 200);
    // No standard upscale endpoint exists on this surface, so the note says so.
    assert.match(String(res.body.note), /generatif|upscaler/i);
  });
  assert.equal(rec.gatewayForms.length, 1);
  // 4K long edge with the reported 1080x1350 frame (ratio 0.8), rounded to /64.
  assert.equal(rec.gatewayForms[0].get('size'), '3264x4096');
});
