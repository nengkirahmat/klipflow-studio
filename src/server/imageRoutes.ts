import { Router, type Request, type Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { TrustedAiConfig } from './aiProfile.ts';
import type { AssetRecord } from './assets.ts';
import type { AiProviderType, ApiKeyEnvVar, MediaAsset } from '../types/studio.ts';
import {
  buildOpenAiImageEditForm,
  curateGatewayModels,
  imageEditUnsupportedMessage,
  isImageEditUnsupported,
  openAiImageSize,
  parseOpenAiImageResponse,
} from './imageOai.ts';
import {
  MAX_IMAGE_EDGE,
  MAX_INPUT_BYTES,
  MAX_MASK_BYTES,
  buildEditInstruction,
  buildImageEditRequest,
  buildPhotoAssetName,
  checkModelPreference,
  decodeImagePayload,
  estimateImageJobTokens,
  extractGeneratedImages,
  imageExtensionFor,
  mergeImageModels,
  normalizeAspectRatio,
  normalizeEditMode,
  normalizeImageSize,
  normalizePrompt,
  normalizeUpscaleFactor,
  pickImageModelCandidates,
  type DecodedImagePayload,
  type PhotoEditMode,
} from './imageEdit.ts';

/**
 * HTTP surface for the "Foto AI" tab.
 *
 * This lives outside `server.ts` on purpose. The photo feature needs eight
 * things `server.ts` already owns (auth, the trusted AI profile, quota, the
 * media buckets, FFmpeg probing, asset records), and pulling them in by import
 * would mean exporting internals and creating a cycle. Instead the composition
 * root passes them in: `server.ts` keeps ownership of its helpers and stays a
 * wiring file, while the photo logic — the part that will change as models
 * change — is readable in one place.
 */

const execFileAsync = promisify(execFile);

export interface ImageRoutesDeps {
  requireUid(req: Request, res: Response): string | null;
  sendError(res: Response, err: any, fallback: string): void;
  /** Server-side profile resolution; the request names a profile, never an endpoint. */
  loadTrustedAiConfig(profileId: unknown, requestedModel: unknown): Promise<TrustedAiConfig>;
  /**
   * Provider and enabled flag, read *without* the endpoint allowlist gate.
   *
   * Needed so a Gemini-only feature can say so on its own terms: the gate refuses
   * an OpenAI-compatible profile whose endpoint is not allow-listed, and that
   * error was what a user on such a profile saw here instead of the truth.
   */
  getProfileShape(profileId: unknown): Promise<{ provider: AiProviderType; enabled: boolean }>;
  /** `${base}/models` on a gateway. Returns [] when it cannot be read. */
  fetchRemoteModelList(cfg: TrustedAiConfig): Promise<string[]>;
  /** POSTs a multipart edit request to a gateway, returning status and JSON. */
  postOpenAiImageEdit(
    cfg: TrustedAiConfig,
    form: FormData
  ): Promise<{ status: number; json: any }>;
  /** Downloads an image a gateway returned by URL, with SSRF and size guards. */
  fetchRemoteImage(url: string): Promise<{ mimeType: string; base64: string }>;
  /** Rewrites our white-on-black mask into the alpha convention OpenAI expects. */
  convertMaskToAlpha(maskBase64: string): Promise<string>;
  assertAiQuota(uid: string, estimatedTokens?: number): Promise<void>;
  recordAiUsage(
    uid: string,
    action: string,
    profileId: string,
    model: string,
    tokensEstimated: number
  ): Promise<void>;
  recordAsset(record: AssetRecord): Promise<void>;
  getAiClient(envVar: ApiKeyEnvVar): any;
  geminiGenerate(
    client: any,
    cfg: TrustedAiConfig,
    requestFor: (model: string, isPrimary: boolean) => any,
    candidates?: string[]
  ): Promise<{ model: string; response: any }>;
  /** Resolves a signed media URL to a file on disk, verifying ownership. */
  resolveMediaUrlToLocal(url: string, uid?: string): string | null;
  probeMedia(filePath: string): Promise<{
    duration: number;
    width?: number;
    height?: number;
    hasAudio: boolean;
  }>;
  /** Stores bytes in the owner's image bucket and returns how to reach them again. */
  writeImage(
    uid: string,
    bytes: Buffer,
    extension: string
  ): { filename: string; url: string; localPath: string };
  resolveServerApiKey(envVar?: string): string;
  /** Live image-model list for the profile's key; [] when it cannot be read. */
  fetchImageModelList(apiKey: string): Promise<string[]>;
  /** Static seed used when the live list is unavailable. */
  imageModelFallback: readonly string[];
}

/** Writes a buffer to a scratch file so FFmpeg has something to read. */
function writeTempFile(bytes: Buffer, extension: string): string {
  const file = path.join(os.tmpdir(), `klipai_img_${crypto.randomBytes(6).toString('hex')}${extension}`);
  fs.writeFileSync(file, bytes);
  return file;
}

/**
 * Brings an oversized photo down to what the models accept.
 *
 * Phone photos are routinely 8000px wide and 20 MB; sent as-is they are rejected
 * or silently truncated by the API, and the base64 round-trip doubles the
 * payload. Scaling the longest edge to `MAX_IMAGE_EDGE` keeps the subject's detail
 * while staying inside the documented input envelope.
 */
async function shrinkIfNeeded(
  deps: ImageRoutesDeps,
  payload: DecodedImagePayload
): Promise<DecodedImagePayload> {
  const source = writeTempFile(Buffer.from(payload.base64, 'base64'), imageExtensionFor(payload.mimeType));
  try {
    const probe = await deps.probeMedia(source).catch(() => null);
    const longest = Math.max(Number(probe?.width) || 0, Number(probe?.height) || 0);
    if (!longest || longest <= MAX_IMAGE_EDGE) return payload;

    const target = path.join(os.tmpdir(), `klipai_scaled_${crypto.randomBytes(6).toString('hex')}.jpg`);
    try {
      await execFileAsync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-i', source,
        '-vf', `scale='min(${MAX_IMAGE_EDGE},iw)':-2`,
        '-frames:v', '1',
        '-q:v', '3',
        target,
      ]);
      const scaled = fs.readFileSync(target);
      if (scaled.length > 0) {
        return { mimeType: 'image/jpeg', base64: scaled.toString('base64'), bytes: scaled.length };
      }
      return payload;
    } finally {
      fs.rmSync(target, { force: true });
    }
  } finally {
    fs.rmSync(source, { force: true });
  }
}

/**
 * Resolves the photo a request wants edited.
 *
 * Either a reference to an asset the caller owns (`mediaUrl`, which is how the
 * normal flow works — the photo was uploaded through `/api/upload` first) or raw
 * base64 for a one-shot edit with no library entry. The stored-file path is
 * preferred because ownership is then a property of the path itself rather than
 * something the request asserts.
 */
async function resolveInputImage(
  deps: ImageRoutesDeps,
  uid: string,
  body: any
): Promise<DecodedImagePayload> {
  const mediaUrl = String(body?.mediaUrl ?? '').trim();

  if (mediaUrl) {
    const localPath = deps.resolveMediaUrlToLocal(mediaUrl, uid);
    if (!localPath) {
      throw Object.assign(new Error('Foto sumber tidak ditemukan atau bukan milik akun ini.'), {
        status: 404,
      });
    }
    const stat = fs.statSync(localPath);
    if (stat.size > MAX_INPUT_BYTES) {
      throw Object.assign(
        new Error(
          `Ukuran foto melebihi batas ${Math.round(MAX_INPUT_BYTES / (1024 * 1024))} MB. Kompres dulu lalu unggah ulang.`
        ),
        { status: 413 }
      );
    }
    const decoded = decodeImagePayload(fs.readFileSync(localPath).toString('base64'));
    if (!decoded.ok) throw Object.assign(new Error(decoded.error), { status: 400 });
    return shrinkIfNeeded(deps, decoded);
  }

  const decoded = decodeImagePayload(body?.inputImageBase64);
  if (!decoded.ok) throw Object.assign(new Error(decoded.error), { status: 400 });
  return shrinkIfNeeded(deps, decoded);
}

/** Stores one generated image and returns the asset the Media Bin and timeline use. */
async function persistImage(
  deps: ImageRoutesDeps,
  uid: string,
  image: { mimeType: string; base64: string },
  mode: PhotoEditMode
): Promise<MediaAsset> {
  const bytes = Buffer.from(image.base64, 'base64');
  if (bytes.length === 0) {
    throw new Error('Model mengembalikan gambar kosong.');
  }

  const extension = imageExtensionFor(image.mimeType);
  const { filename, url, localPath } = deps.writeImage(uid, bytes, extension);
  const probe = await deps.probeMedia(localPath).catch(() => null);

  const asset: MediaAsset = {
    id: `img_${crypto.randomBytes(4).toString('hex')}`,
    name: buildPhotoAssetName(mode, image.mimeType),
    kind: 'image',
    source: 'rendered',
    url,
    // An image has no duration of its own; 5s is what the timeline gives a still
    // by default, matching what an uploaded image gets.
    duration: 5,
    width: probe?.width,
    height: probe?.height,
    sizeBytes: bytes.length,
    mimeType: image.mimeType,
    serverFileId: filename,
    createdAt: Date.now(),
    renderSummary: probe?.width && probe?.height ? `${probe.width}x${probe.height}` : 'Hasil edit AI',
  };

  await deps.recordAsset({
    id: asset.id,
    uid,
    name: asset.name,
    kind: 'image',
    source: 'rendered',
    bucket: 'images',
    serverFileId: filename,
    url: asset.url,
    duration: asset.duration,
    width: asset.width,
    height: asset.height,
    sizeBytes: asset.sizeBytes,
    mimeType: asset.mimeType,
    renderSummary: asset.renderSummary,
    createdAt: asset.createdAt,
  });

  return asset;
}

/**
 * Which models a photo job may use, for this profile and this key.
 *
 * The profile's own model list is all text models — it feeds the chat picker —
 * so the image list is discovered separately: the key's live list, with the
 * curated seed appended so a named model stays selectable, and the profile's
 * list only contributing a preference if it happens to name an image model too.
 */
async function resolveImageModels(
  deps: ImageRoutesDeps,
  cfg: TrustedAiConfig,
  preferred: unknown
): Promise<string[]> {
  const isGateway = cfg.provider === 'openai_compatible';
  // A gateway names its own models, so only the shape is checked there; Gemini
  // still has to look like an image model, or it answers with prose.
  const requested = checkModelPreference(preferred, { requireImageName: !isGateway });
  if (requested.error) {
    throw Object.assign(new Error(requested.error), { status: 400 });
  }

  if (isGateway) {
    const remote = await deps.fetchRemoteModelList(cfg);
    const { models } = curateGatewayModels(remote, deps.imageModelFallback);
    return pickImageModelCandidates(requested.model, remote, models, { requireImageName: false });
  }

  const apiKey = deps.resolveServerApiKey(cfg.apiKeyEnvVar);
  const live = apiKey ? await deps.fetchImageModelList(apiKey) : [];
  const { models } = mergeImageModels(live, deps.imageModelFallback);
  const available = Array.from(new Set([...live, ...cfg.availableModels]));
  return pickImageModelCandidates(requested.model, available, models);
}

const DISABLED_PROFILE_MESSAGE = 'Profil AI ini sedang dinonaktifkan oleh admin.';

/**
 * Resolves the profile for a photo job, with the provider that will run it.
 *
 * The provider is read first so the two paths can be told apart before the
 * endpoint allowlist gate is consulted — that gate only concerns
 * OpenAI-compatible profiles, and the error it raises is about infrastructure
 * rather than about the job being impossible.
 */
async function resolveJobConfig(
  deps: ImageRoutesDeps,
  profileId: unknown
): Promise<{ cfg: TrustedAiConfig; provider: AiProviderType }> {
  const shape = await deps.getProfileShape(profileId);
  if (!shape.enabled) {
    throw Object.assign(new Error(DISABLED_PROFILE_MESSAGE), { status: 400 });
  }
  const cfg = await deps.loadTrustedAiConfig(profileId, undefined);
  return { cfg, provider: shape.provider };
}

/**
 * The frame ratio to send to a gateway.
 *
 * 'asli' means "whatever the photo already is", and for a gateway the photo *is*
 * the flattened render the client uploaded — so the dimensions the client
 * reports for that render are the ratio.
 */
function gatewayAspect(
  aspectRatio: string,
  pixels: { width: number; height: number } | null
): number {
  const [width, height] = String(aspectRatio ?? '')
    .split(':')
    .map(Number);
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    return width / height;
  }
  if (pixels?.width && pixels?.height) return pixels.width / pixels.height;
  return 1;
}

/** Pixel dimensions of the flattened photo, used for 'asli' output size. */
function readOutputPixels(raw: unknown): { width: number; height: number } | null {
  const width = Number((raw as any)?.width);
  const height = Number((raw as any)?.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 2 || height < 2) return null;
  return { width, height };
}

/** Runs one photo edit on an OpenAI-compatible gateway. */
async function runGatewayImageEdit(
  deps: ImageRoutesDeps,
  cfg: TrustedAiConfig,
  params: {
    model: string;
    prompt: string;
    input: DecodedImagePayload;
    mask: DecodedImagePayload | null;
    size: string;
  }
): Promise<{ images: Array<{ mimeType: string; base64: string }>; note: string }> {
  let maskFile: { base64: string; mimeType: string; filename: string } | null = null;
  if (params.mask) {
    maskFile = {
      // The gateway expects the *transparent* form; our mask is white-on-black.
      base64: await deps.convertMaskToAlpha(params.mask.base64),
      mimeType: 'image/png',
      filename: 'mask.png',
    };
  }

  const form = buildOpenAiImageEditForm({
    model: params.model,
    prompt: params.prompt,
    image: {
      base64: params.input.base64,
      mimeType: params.input.mimeType,
      filename: `foto${imageExtensionFor(params.input.mimeType)}`,
    },
    mask: maskFile,
    size: params.size,
  });

  const { status, json } = await deps.postOpenAiImageEdit(cfg, form);
  if (status < 200 || status >= 300) {
    // Not retryable, and the alternative — quietly generating a brand-new image
    // instead of editing the photo — is the worst outcome, so it is refused.
    if (isImageEditUnsupported(status, json)) {
      throw Object.assign(new Error(imageEditUnsupportedMessage(params.model, status)), { status: 400 });
    }
    const detail = String(json?.error?.message ?? json?.message ?? '').slice(0, 300);
    throw Object.assign(
      new Error(`Gateway menolak permintaan edit gambar (HTTP ${status}). ${detail}`.trim()),
      { status: 502 }
    );
  }

  const parsed = parseOpenAiImageResponse(json);
  const images = [...parsed.images];
  for (const url of parsed.urls) {
    images.push(await deps.fetchRemoteImage(url));
  }
  return { images, note: parsed.note };
}

/** Turns an empty extraction into a message that says which knob to turn. */
function noImageError(model: string, note: string): Error {
  return Object.assign(
    new Error(
      `Model "${model}" tidak mengembalikan gambar${note ? ` (catatan model: ${note.slice(0, 200)})` : ''}. ` +
        'Pastikan model yang dipilih adalah model gambar (mis. keluarga nano-banana / *-image), ' +
        'atau foto mungkin ditolak filter keamanan. Coba lagi dengan model gambar lain.'
    ),
    { status: 502 }
  );
}

/**
 * Sends an error response, keeping the status the error carries.
 *
 * `server.ts`'s `sendError` answers every non-quota failure with 500, which is
 * right for the routes that only ever throw unexpected errors. These routes also
 * throw *expected* ones — "that photo is not yours" (404), "too big" (413), "the
 * model returned no image" (502) — and flattening those to 500 would tell the
 * client to retry something that will never succeed.
 */
function fail(
  deps: ImageRoutesDeps,
  res: Response,
  err: any,
  fallback: string
): void {
  const status = Number(err?.status);
  if (Number.isInteger(status) && status >= 400 && status <= 599) {
    res.status(status).json({ error: err?.message || fallback });
    return;
  }
  deps.sendError(res, err, fallback);
}

export function createImageRoutes(deps: ImageRoutesDeps): Router {
  const router = Router();

  /**
   * The image models this key can actually use. The chat model list filters
   * image models out (they cannot answer JSON), so the photo tab needs its own.
   */
  router.get('/models', async (req: Request, res: Response) => {
    try {
      const uid = deps.requireUid(req, res);
      if (!uid) return;

      const shape = await deps.getProfileShape(req.query?.profileId);
      if (!shape.enabled) {
        res.json({
          models: [],
          live: [],
          provider: shape.provider,
          supported: false,
          message: DISABLED_PROFILE_MESSAGE,
        });
        return;
      }

      const cfg = await deps.loadTrustedAiConfig(req.query?.profileId, undefined);

      if (shape.provider === 'openai_compatible') {
        const remote = await deps.fetchRemoteModelList(cfg);
        const { models, live } = curateGatewayModels(remote, deps.imageModelFallback);
        res.json({
          models,
          live,
          provider: cfg.provider,
          // A gateway's list is a convenience, not a gate: the user can always
          // type the id of a model the gateway did not report.
          supported: true,
          source: remote.length > 0 ? 'remote' : 'fallback',
          ...(remote.length === 0
            ? {
                message:
                  'Gateway tidak melaporkan daftar modelnya. Ketik id model gambar Anda di kolom ' +
                  'manual di bawah dropdown.',
              }
            : {}),
        });
        return;
      }

      const apiKey = deps.resolveServerApiKey(cfg.apiKeyEnvVar);
      const live = apiKey ? await deps.fetchImageModelList(apiKey) : [];
      const { models, live: liveModels } = mergeImageModels(live, deps.imageModelFallback);
      res.json({
        models,
        // Which of them the key actually listed; the rest are the curated seed.
        live: liveModels,
        provider: cfg.provider,
        supported: models.length > 0,
        source: liveModels.length > 0 ? 'gemini' : 'fallback',
      });
    } catch (err: any) {
      fail(deps, res, err, 'Gagal memuat daftar model gambar.');
    }
  });

  /** Generative edit: prompt-driven changes, object removal (with a mask), background swap. */
  router.post('/edit', async (req: Request, res: Response) => {
    try {
      const uid = deps.requireUid(req, res);
      if (!uid) return;

      const mode = normalizeEditMode(req.body?.mode);
      const userPrompt = normalizePrompt(req.body?.prompt);
      if (mode === 'generatif' && !userPrompt) {
        res.status(400).json({ error: 'Tuliskan instruksi edit foto terlebih dahulu.' });
        return;
      }

      const imageSize = normalizeImageSize(req.body?.imageSize);
      const aspectRatio = normalizeAspectRatio(req.body?.aspectRatio);
      const { cfg, provider } = await resolveJobConfig(deps, req.body?.profileId);
      const isGateway = provider === 'openai_compatible';

      const estimatedTokens = estimateImageJobTokens(mode, { imageSize });
      // Checked before the photo is even read: an over-quota caller should not be
      // able to spend server CPU decoding a 12 MB upload first.
      await deps.assertAiQuota(uid, estimatedTokens);

      const input = await resolveInputImage(deps, uid, req.body);

      let mask: DecodedImagePayload | null = null;
      if (mode === 'hapus-objek') {
        const decodedMask = decodeImagePayload(req.body?.maskBase64, { maxBytes: MAX_MASK_BYTES });
        if (!decodedMask.ok) {
          res.status(400).json({
            error: `Mask belum digambar atau tidak valid. ${decodedMask.error}`,
          });
          return;
        }
        mask = decodedMask;
      }

      const candidates = await resolveImageModels(deps, cfg, req.body?.model);
      if (candidates.length === 0) {
        res.status(400).json({
          error:
            'Tidak ada model gambar yang tersedia untuk kunci API profil ini. Tambahkan model gambar (mis. nano-banana) di profil AI lalu coba lagi.',
        });
        return;
      }

      const instruction = buildEditInstruction(
        mode,
        userPrompt,
        // The mask is an image the model reads; its wording has to match the
        // convention the mask actually uses for this provider.
        isGateway ? 'transparent' : 'white'
      );

      let images: Array<{ mimeType: string; base64: string }>;
      let note = '';
      let usedModel = candidates[0];

      if (isGateway) {
        const outcome = await runGatewayImageEdit(deps, cfg, {
          model: candidates[0],
          prompt: instruction,
          input,
          mask,
          size: openAiImageSize({
            imageSize,
            longEdge: 0,
            aspectRatio: gatewayAspect(aspectRatio, readOutputPixels(req.body?.outputPixels)),
            sourcePixels: readOutputPixels(req.body?.outputPixels),
          }),
        });
        images = outcome.images;
        note = outcome.note;
        if (images.length === 0) throw noImageError(usedModel, note);
      } else {
        const ai = deps.getAiClient(cfg.apiKeyEnvVar);
        const generated = await deps.geminiGenerate(
          ai,
          cfg,
          (model) =>
            buildImageEditRequest({
              model,
              prompt: instruction,
              input,
              mask,
              aspectRatio,
              imageSize,
            }),
          candidates
        );
        usedModel = generated.model;
        const extracted = extractGeneratedImages(generated.response);
        if (extracted.images.length === 0) throw noImageError(usedModel, extracted.note);
        images = extracted.images;
        note = extracted.note;
      }

      const assets: MediaAsset[] = [];
      for (const image of images) {
        assets.push(await persistImage(deps, uid, image, mode));
      }

      await deps.recordAiUsage(uid, 'image-edit', cfg.profileId, usedModel, estimatedTokens);
      res.json({
        asset: assets[0],
        assets,
        model: usedModel,
        mode,
        note,
        tokensEstimated: estimatedTokens,
      });
    } catch (err: any) {
      fail(deps, res, err, 'Gagal mengedit foto dengan AI.');
    }
  });

  /** Resolution boost. Uses the Imagen upscaler when one is available, otherwise a prompt. */
  router.post('/upscale', async (req: Request, res: Response) => {
    try {
      const uid = deps.requireUid(req, res);
      if (!uid) return;

      const factor = normalizeUpscaleFactor(req.body?.factor);
      const { cfg, provider } = await resolveJobConfig(deps, req.body?.profileId);
      const isGateway = provider === 'openai_compatible';

      const imageSize = factor === 'x4' ? '4K' : '2K';
      const estimatedTokens = estimateImageJobTokens('enhance', { imageSize });
      await deps.assertAiQuota(uid, estimatedTokens);

      const input = await resolveInputImage(deps, uid, req.body);
      const candidates = await resolveImageModels(deps, cfg, req.body?.model);
      if (candidates.length === 0) {
        res.status(400).json({
          error: 'Tidak ada model gambar yang tersedia untuk kunci API profil ini.',
        });
        return;
      }

      let usedModel = '';
      let images: Array<{ mimeType: string; base64: string }> = [];
      let note = '';

      if (isGateway) {
        // No standard upscale endpoint exists on the OpenAI-compatible surface,
        // so this is a generative recreate at a larger size — reported as such
        // rather than presented as a true upscale.
        const instruction = buildEditInstruction(
          'enhance',
          `Hasilkan ulang foto ini pada resolusi lebih tinggi (perbesaran ${factor}) dengan detail tajam dan tanpa artefak kompresi.`
        );
        const outcome = await runGatewayImageEdit(deps, cfg, {
          model: candidates[0],
          prompt: instruction,
          input,
          mask: null,
          size: openAiImageSize({
            imageSize,
            longEdge: 0,
            aspectRatio: gatewayAspect('asli', readOutputPixels(req.body?.outputPixels)),
            sourcePixels: readOutputPixels(req.body?.outputPixels),
          }),
        });
        usedModel = candidates[0];
        images = outcome.images;
        note = outcome.note || 'Dibuat ulang secara generatif oleh gateway (bukan upscaler khusus).';
        if (images.length === 0) throw noImageError(usedModel, note);

        const gatewayAssets: MediaAsset[] = [];
        for (const image of images) {
          gatewayAssets.push(await persistImage(deps, uid, image, 'enhance'));
        }
        await deps.recordAiUsage(uid, 'image-upscale', cfg.profileId, usedModel, estimatedTokens);
        res.json({
          asset: gatewayAssets[0],
          assets: gatewayAssets,
          model: usedModel,
          mode: 'enhance',
          factor,
          note,
          tokensEstimated: estimatedTokens,
        });
        return;
      }

      const ai = deps.getAiClient(cfg.apiKeyEnvVar);

      // A dedicated upscaler preserves the original pixels far better than
      // asking a generative model to "redraw it bigger", so it is tried first
      // and only for the Imagen family that exposes it.
      const upscaler = candidates.find((m) => /imagen/i.test(m));
      if (upscaler) {
        try {
          const upscaled = await ai.models.upscaleImage({
            model: upscaler,
            image: { imageBytes: input.base64, mimeType: input.mimeType },
            upscaleFactor: factor,
            config: { enhanceInputImage: true, imagePreservationFactor: 0.9 },
          });
          const extracted = extractGeneratedImages(upscaled);
          if (extracted.images.length > 0) {
            usedModel = upscaler;
            images = extracted.images;
            note = extracted.note;
          }
        } catch (err: any) {
          console.warn(
            `[photo] upscaler ${upscaler} gagal, memakai model generatif: ${String(err?.message || err).slice(0, 160)}`
          );
        }
      }

      if (images.length === 0) {
        const instruction = buildEditInstruction(
          'enhance',
          `Hasilkan ulang foto ini pada resolusi lebih tinggi (perbesaran ${factor}) dengan detail tajam dan tanpa artefak kompresi.`
        );
        // The Imagen route has just failed (or none was listed), so the
        // generative models go first: retrying that same family would only
        // repeat the failure that brought us here.
        const generativeCandidates = [...candidates].sort(
          (a, b) => Number(/imagen/i.test(a)) - Number(/imagen/i.test(b))
        );
        const generated = await deps.geminiGenerate(
          ai,
          cfg,
          (model) =>
            buildImageEditRequest({ model, prompt: instruction, input, imageSize }),
          generativeCandidates
        );
        usedModel = generated.model;
        const extracted = extractGeneratedImages(generated.response);
        if (extracted.images.length === 0) throw noImageError(usedModel, extracted.note);
        images = extracted.images;
        note = extracted.note;
      }

      const assets: MediaAsset[] = [];
      for (const image of images) {
        assets.push(await persistImage(deps, uid, image, 'enhance'));
      }

      await deps.recordAiUsage(uid, 'image-upscale', cfg.profileId, usedModel, estimatedTokens);
      res.json({
        asset: assets[0],
        assets,
        model: usedModel,
        mode: 'enhance',
        factor,
        note,
        tokensEstimated: estimatedTokens,
      });
    } catch (err: any) {
      fail(deps, res, err, 'Gagal memperbesar foto.');
    }
  });

  /**
   * Grabs a still from a video so it can become a cover/thumbnail.
   *
   * No AI call and therefore no quota: this is FFmpeg reading a frame off a file
   * the caller already owns, the same class of work as an upload.
   */
  router.post('/frame', async (req: Request, res: Response) => {
    const target = path.join(os.tmpdir(), `klipai_frame_${crypto.randomBytes(6).toString('hex')}.png`);
    try {
      const uid = deps.requireUid(req, res);
      if (!uid) return;

      const mediaUrl = String(req.body?.mediaUrl ?? '').trim();
      const localPath = deps.resolveMediaUrlToLocal(mediaUrl, uid);
      if (!localPath) {
        res.status(404).json({ error: 'Video sumber tidak ditemukan atau bukan milik akun ini.' });
        return;
      }

      const probe = await deps.probeMedia(localPath);
      const duration = Math.max(0, Number(probe.duration) || 0);
      const requested = Number(req.body?.time);
      const time = Number.isFinite(requested)
        ? Math.min(Math.max(0, requested), Math.max(0, duration - 0.05))
        : Math.min(duration / 2, Math.max(0, duration - 0.05));

      await execFileAsync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-ss', time.toFixed(3),
        '-i', localPath,
        '-frames:v', '1',
        '-vf', `scale='min(${MAX_IMAGE_EDGE},iw)':-2`,
        target,
      ]);

      const bytes = fs.readFileSync(target);
      if (bytes.length === 0) {
        res.status(500).json({ error: 'Gagal mengambil frame dari video pada waktu tersebut.' });
        return;
      }

      const { filename, url, localPath: storedPath } = deps.writeImage(uid, bytes, '.png');
      const frameProbe = await deps.probeMedia(storedPath).catch(() => null);
      const asset: MediaAsset = {
        id: `frm_${crypto.randomBytes(4).toString('hex')}`,
        name: `Frame ${time.toFixed(1)}s ${new Date().toLocaleTimeString('id-ID')}.png`,
        kind: 'image',
        source: 'rendered',
        url,
        duration: 5,
        width: frameProbe?.width,
        height: frameProbe?.height,
        sizeBytes: bytes.length,
        mimeType: 'image/png',
        serverFileId: filename,
        createdAt: Date.now(),
        renderSummary: `Frame pada ${time.toFixed(2)} dtk`,
      };

      await deps.recordAsset({
        id: asset.id,
        uid,
        name: asset.name,
        kind: 'image',
        source: 'rendered',
        bucket: 'images',
        serverFileId: filename,
        url: asset.url,
        duration: asset.duration,
        width: asset.width,
        height: asset.height,
        sizeBytes: asset.sizeBytes,
        mimeType: asset.mimeType,
        renderSummary: asset.renderSummary,
        createdAt: asset.createdAt,
      });

      res.json({ asset, time });
    } catch (err: any) {
      fail(deps, res, err, 'Gagal mengambil frame dari video.');
    } finally {
      fs.rmSync(target, { force: true });
    }
  });

  return router;
}
