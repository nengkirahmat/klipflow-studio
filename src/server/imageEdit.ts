/**
 * Core logic for AI photo editing (tab "Foto AI").
 *
 * Kept in its own module rather than inline in `server.ts` for the same reason
 * `aiGenerate.ts` and `momentsPipeline.ts` are: the decisions worth reviewing —
 * which models may serve an image job, what a safe payload looks like, how the
 * result is pulled out of the response — are pure functions that can be tested
 * without a network, a Firebase project, or FFmpeg. `server.ts` only composes
 * them; `imageRoutes.ts` holds the HTTP surface.
 *
 * Runtime imports are deliberately avoided (no `@google/genai`, no `node:fs`):
 * `npm test` runs these files directly under `node --test`, so the module must
 * stay dependency-free. Modality names are plain strings for that reason.
 */

export type PhotoEditMode = 'generatif' | 'hapus-objek' | 'background' | 'enhance';
export type PhotoImageSize = '1K' | '2K' | '4K';
export type UpscaleFactor = 'x2' | 'x4';

export const PHOTO_EDIT_MODES: readonly PhotoEditMode[] = [
  'generatif',
  'hapus-objek',
  'background',
  'enhance',
];

/** Aspect ratios the image models accept. Empty string means "follow the source". */
export const PHOTO_ASPECT_RATIOS: readonly string[] = [
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '9:16',
  '16:9',
  '21:9',
];

export const PHOTO_IMAGE_SIZES: readonly PhotoImageSize[] = ['1K', '2K', '4K'];

/**
 * Model families that can produce an image rather than prose.
 *
 * This is the mirror image of `NON_TEXT_GEMINI_MODEL_RE` in `server.ts`: that
 * one keeps image models out of the text picker, this one keeps text models out
 * of the photo picker. A text model asked for an image answers with a
 * description of the picture and no bytes at all, which reads to the user as
 * "AI-nya tidak mengembalikan gambar".
 */
export const IMAGE_MODEL_RE = /(image|imagen|nano-banana|seedream|flux|dall-e|gpt-image)/i;

/** Input photo ceiling, before base64 inflation. */
export const MAX_INPUT_BYTES = 12 * 1024 * 1024;
/** Mask ceiling: the client draws it at screen resolution, so it stays small. */
export const MAX_MASK_BYTES = 4 * 1024 * 1024;
/** Longest prompt accepted; models ignore the tail of anything longer anyway. */
export const MAX_PROMPT_CHARS = 1200;
/** Longest edge sent to the model. Larger inputs are downscaled with FFmpeg first. */
export const MAX_IMAGE_EDGE = 4096;
/** How many images one request may ask for. */
export const MAX_IMAGES_PER_REQUEST = 4;

export interface DecodedImagePayload {
  mimeType: string;
  base64: string;
  bytes: number;
}

export type DecodeResult =
  | ({ ok: true } & DecodedImagePayload)
  | { ok: false; error: string };

/**
 * Identifies an image by its magic bytes.
 *
 * The client's declared MIME type is not trusted: a caller could label anything
 * `image/png`, and the bytes are what the model — and the on-disk file we later
 * serve back — actually consume. Extension-based checks fail here because the
 * payload arrives as a data URL or bare base64, with no filename at all.
 */
export function sniffImageMime(buf: Buffer): string | null {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  const riff = buf.toString('ascii', 0, 4);
  const webp = buf.toString('ascii', 8, 12);
  if (riff === 'RIFF' && webp === 'WEBP') return 'image/webp';
  return null;
}

/** Extension for a sniffed MIME type; the bucket is served by extension. */
export function imageExtensionFor(mimeType: string): string {
  switch (mimeType) {
    case 'image/png':
      return '.png';
    case 'image/webp':
      return '.webp';
    default:
      return '.jpg';
  }
}

/**
 * Validates and decodes a base64 image the caller supplied.
 *
 * Accepts a bare base64 string or a `data:image/...;base64,...` URL. The size
 * limit is checked before decoding as well as after, so a huge string cannot
 * make the process allocate a larger buffer just to reject it.
 */
export function decodeImagePayload(
  raw: unknown,
  options: { maxBytes?: number } = {}
): DecodeResult {
  const maxBytes = options.maxBytes ?? MAX_INPUT_BYTES;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { ok: false, error: 'Data gambar tidak ditemukan.' };
  }

  const text = raw.trim();
  const commaAt = text.startsWith('data:') ? text.indexOf(',') : -1;
  const base64 = (commaAt >= 0 ? text.slice(commaAt + 1) : text).replace(/\s+/g, '');

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    return { ok: false, error: 'Data gambar bukan base64 yang valid.' };
  }

  // base64 carries 3 bytes per 4 characters; reject on the encoded length first.
  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes > maxBytes) {
    return {
      ok: false,
      error: `Ukuran gambar melebihi batas ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    };
  }

  const buf = Buffer.from(base64, 'base64');
  if (buf.length === 0) {
    return { ok: false, error: 'Data gambar kosong setelah didekode.' };
  }
  if (buf.length > maxBytes) {
    return {
      ok: false,
      error: `Ukuran gambar melebihi batas ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    };
  }

  const mimeType = sniffImageMime(buf);
  if (!mimeType) {
    return { ok: false, error: 'Format gambar tidak dikenali (hanya PNG, JPEG, atau WebP).' };
  }

  return { ok: true, mimeType, base64, bytes: buf.length };
}

export function normalizeEditMode(raw: unknown): PhotoEditMode {
  const value = String(raw ?? '').trim().toLowerCase();
  return (PHOTO_EDIT_MODES as readonly string[]).includes(value)
    ? (value as PhotoEditMode)
    : 'generatif';
}

/** '' means "keep the source photo's ratio", which the model infers by itself. */
export function normalizeAspectRatio(raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (!value || value === 'asli' || value === 'original') return '';
  return (PHOTO_ASPECT_RATIOS as readonly string[]).includes(value) ? value : '';
}

export function normalizeImageSize(raw: unknown): PhotoImageSize {
  const value = String(raw ?? '').trim().toUpperCase();
  return (PHOTO_IMAGE_SIZES as readonly string[]).includes(value)
    ? (value as PhotoImageSize)
    : '1K';
}

export function normalizeUpscaleFactor(raw: unknown): UpscaleFactor {
  return String(raw ?? '').trim().toLowerCase() === 'x4' ? 'x4' : 'x2';
}

/** Trims and caps a prompt, dropping control characters that break JSON round-trips. */
export function normalizePrompt(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .trim()
    .slice(0, MAX_PROMPT_CHARS);
}

/**
 * True when a model name is at least shaped like a model identifier.
 *
 * Used for OpenAI-compatible gateways, whose naming is theirs to choose: a
 * heuristic on the word "image" would reject a perfectly good photo model named
 * `seedream-3.0` or `sd-3.5`. There the useful gate is "does the gateway list
 * it", not "does the name look right". Gemini keeps the stricter check, because
 * a text model sent a photo there answers with prose and no image at all.
 */
export function isModelNameShape(model: unknown): boolean {
  return typeof model === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(model);
}

/** True when a model name looks like it can generate or edit an image. */
export function isImageModelName(model: unknown): boolean {
  return (
    typeof model === 'string' &&
    model.length > 0 &&
    model.length <= 120 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(model) &&
    IMAGE_MODEL_RE.test(model)
  );
}

/**
 * What the model picker offers: the key's own list, then the curated seed.
 *
 * The seed is *appended*, not used only as a last resort. It used to replace the
 * live list solely when that call failed, which meant a model named in the seed
 * was invisible on every key that could list models — the operator asks for a
 * model, and the picker never shows it. Since a job can only use what the picker
 * offers, that made the seed useless in the normal case.
 *
 * `live` is returned separately so the UI can mark the seeded extras: those are
 * the ones this key may not actually have.
 */
export function mergeImageModels(
  live: unknown,
  seed: readonly string[]
): { models: string[]; live: string[] } {
  const liveList = Array.from(
    new Set(
      (Array.isArray(live) ? live : [])
        .map((model) => String(model ?? '').trim())
        .filter((model) => isImageModelName(model))
    )
  );
  const merged = [...liveList];
  for (const entry of seed.map((model) => String(model ?? '').trim())) {
    if (isImageModelName(entry) && !merged.includes(entry)) merged.push(entry);
  }
  return { models: merged.slice(0, 24), live: liveList };
}

/**
 * Checks an explicitly requested model.
 *
 * An unusable preference is an error rather than something to quietly replace:
 * silently dropping it would run the job on a different model than the one on
 * screen, which looks like the app ignoring the choice.
 */
export function checkModelPreference(
  raw: unknown,
  options: { requireImageName?: boolean } = {}
): { model: string; error?: string } {
  const model = String(raw ?? '').trim();
  if (!model) return { model: '' };
  const accept = options.requireImageName === false ? isModelNameShape : isImageModelName;
  if (!accept(model)) {
    return {
      model,
      error:
        options.requireImageName === false
          ? `Model "${model}" bukan nama model yang valid.`
          : `Model "${model}" bukan model gambar, jadi tidak bisa dipakai untuk edit foto. ` +
            'Pilih model dari daftar (mis. keluarga nano-banana atau *-image).',
    };
  }
  return { model };
}

/**
 * How many candidates a request may carry.
 *
 * Deliberately larger than the number of models actually *tried*: the
 * generative walk caps itself (`generateWithFallback`'s `maxModels`, 3), but the
 * upscale route looks for an Imagen model anywhere in this list to use the
 * dedicated upscaler. A tight cap here silently dropped the Imagen entries out
 * of the fallback seed list, so the upscaler was never chosen.
 */
export const MAX_MODEL_CANDIDATES = 6;

/**
 * Ordered, de-duplicated list of image models worth trying.
 *
 * A preference that is not actually an image model is dropped rather than
 * honoured — otherwise a stale saved choice would send every photo job to a
 * text model and fail with an empty result. `fallback` seeds the list when the
 * live model list is unavailable (no key, API hiccup).
 */
export function pickImageModelCandidates(
  preferred: unknown,
  available: unknown,
  fallback: readonly string[],
  options: { requireImageName?: boolean } = {}
): string[] {
  const accept = options.requireImageName === false ? isModelNameShape : isImageModelName;
  const fromProfile = Array.isArray(available)
    ? available.map((m) => String(m ?? '').trim())
    : [];
  const ordered = [
    String(preferred ?? '').trim(),
    ...fromProfile,
    ...fallback.map((m) => String(m ?? '').trim()),
  ].filter((m) => accept(m));
  return Array.from(new Set(ordered)).slice(0, MAX_MODEL_CANDIDATES);
}

/**
 * The instruction sent alongside the photo.
 *
 * Every mode carries the same guard clause — keep the person recognisable, do
 * not add watermarks or text unless asked. Without it the models tend to return
 * a glamourised portrait with different facial features, which is the one
 * failure users notice immediately.
 */
export function buildEditInstruction(
  mode: PhotoEditMode,
  userPrompt: string,
  maskConvention: 'white' | 'transparent' = 'white'
): string {
  const prompt = normalizePrompt(userPrompt);
  const guard =
    'Pertahankan identitas dan fitur wajah orang pada foto tetap sama, jangan menambah ' +
    'teks atau tanda air, dan jangan mengubah bagian yang tidak diminta.';

  switch (mode) {
    case 'hapus-objek':
      // The mask is an image the model reads, so the wording has to match the
      // convention that mask actually uses — Gemini gets white-on-black,
      // OpenAI-compatible gateways get the alpha/transparent form.
      return (
        `Hapus objek atau orang yang ditandai pada area ${
          maskConvention === 'transparent' ? 'transparan' : 'putih'
        } gambar mask, lalu isi area ` +
        `tersebut dengan latar sekitarnya sehingga hasilnya terlihat natural. ${guard} ` +
        (prompt ? `Catatan tambahan: ${prompt}` : '')
      ).trim();
    case 'background':
      return (
        `Ganti latar belakang foto sesuai permintaan, pertahankan subjek utama tetap utuh ` +
        `termasuk tepi rambut dan bayangan kontaknya. ${guard} ` +
        (prompt ? `Latar yang diinginkan: ${prompt}` : 'Gunakan latar studio yang bersih.')
      ).trim();
    case 'enhance':
      return (
        `Perbaiki kualitas foto: pertajam detail, kurangi noise dan artefak kompresi, ` +
        `seimbangkan pencahayaan serta warna secara natural. Jangan mengubah isi, ` +
        `komposisi, atau objek pada foto. ${guard} ` +
        (prompt ? `Catatan tambahan: ${prompt}` : '')
      ).trim();
    case 'generatif':
    default:
      return (
        `Edit foto ini sesuai instruksi berikut dan hasilkan gambar barunya. ` +
        `${guard} Instruksi: ${prompt || 'Perbaiki tampilan foto agar lebih menarik.'}`
      ).trim();
  }
}

export interface ImageEditRequestInput {
  model: string;
  prompt: string;
  input: DecodedImagePayload;
  /** Painted by the user in the browser; marks the area to remove. */
  mask?: DecodedImagePayload | null;
  aspectRatio?: string;
  imageSize?: PhotoImageSize;
}

/**
 * Builds a Gemini `generateContent` request that returns an image.
 *
 * The native SDK path is used (not Imagen's `editImage`) because it accepts the
 * input photo as an ordinary inline part, needs no reference-image classes, and
 * works with the same key and profile the rest of the app already uses.
 * `responseModalities` must include IMAGE: left to its defaults the model
 * answers with a *description* of the edited picture instead of the picture.
 */
export function buildImageEditRequest(input: ImageEditRequestInput): Record<string, unknown> {
  const parts: Array<Record<string, unknown>> = [
    { inlineData: { mimeType: input.input.mimeType, data: input.input.base64 } },
  ];

  if (input.mask) {
    parts.push({ inlineData: { mimeType: input.mask.mimeType, data: input.mask.base64 } });
  }
  parts.push({ text: input.prompt });

  const imageConfig: Record<string, unknown> = {
    imageSize: input.imageSize ?? '1K',
  };
  if (input.aspectRatio) imageConfig.aspectRatio = input.aspectRatio;

  return {
    model: input.model,
    contents: [{ role: 'user', parts }],
    config: {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig,
    },
  };
}

export interface GeneratedImagePart {
  mimeType: string;
  base64: string;
}

export interface ExtractedImages {
  images: GeneratedImagePart[];
  /** Text the model returned alongside the picture — usually a short explanation. */
  note: string;
}

/**
 * Pulls every image out of a generateContent / upscaleImage response.
 *
 * Two shapes are handled because the SDK returns both: `candidates[].content
 * .parts[].inlineData` for `generateContent`, and `generatedImages[].image
 * .imageBytes` for the Imagen-style calls. Only `parts[0]` is *not* read, unlike
 * the TTS route: image models routinely return a text part first and the picture
 * second, so a positional read would report "no image" on a successful call.
 */
export function extractGeneratedImages(response: any): ExtractedImages {
  const images: GeneratedImagePart[] = [];
  const notes: string[] = [];
  const push = (data: unknown, mimeType: unknown) => {
    const base64 = String(data ?? '').trim();
    if (!base64) return;
    const mime = String(mimeType ?? '').trim() || 'image/png';
    if (images.some((img) => img.base64 === base64)) return;
    images.push({ mimeType: mime, base64 });
  };

  const candidates: any[] = Array.isArray(response?.candidates) ? response.candidates : [];
  for (const candidate of candidates) {
    const parts: any[] = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    for (const part of parts) {
      if (part?.inlineData?.data) {
        push(part.inlineData.data, part.inlineData.mimeType);
      } else if (part?.text) {
        const text = String(part.text).trim();
        if (text) notes.push(text);
      }
    }
  }

  const generated: any[] = Array.isArray(response?.generatedImages) ? response.generatedImages : [];
  for (const item of generated) {
    if (item?.image) {
      push(item.image.imageBytes ?? item.image.data, item.image.mimeType);
    } else if (item?.imageBytes) {
      push(item.imageBytes, item.mimeType);
    }
  }

  return { images, note: notes.join('\n').trim() };
}

const BASE_JOB_TOKENS: Record<PhotoEditMode, number> = {
  generatif: 2600,
  'hapus-objek': 2600,
  background: 2600,
  enhance: 1600,
};

/** Bigger outputs cost proportionally more. */
const IMAGE_SIZE_MULTIPLIER: Record<PhotoImageSize, number> = {
  '1K': 1,
  '2K': 1.5,
  '4K': 2.25,
};

/**
 * Estimated token cost of one photo job, used for the daily quota check.
 *
 * Photo work is far heavier than a text call — the output is a whole image, not
 * a paragraph — so the operator needs to size `quotaTokensPerDay` against these
 * numbers rather than the 1.2k a chat request used to cost.
 */
export function estimateImageJobTokens(
  mode: PhotoEditMode,
  options: { imageSize?: unknown; imageCount?: number } = {}
): number {
  const size = normalizeImageSize(options.imageSize);
  const count = Math.max(1, Math.min(MAX_IMAGES_PER_REQUEST, Math.floor(Number(options.imageCount) || 1)));
  const base = BASE_JOB_TOKENS[mode] ?? BASE_JOB_TOKENS.generatif;
  return Math.round(base * IMAGE_SIZE_MULTIPLIER[size] * count);
}

/** Human-readable asset name for a saved result. */
export function buildPhotoAssetName(
  mode: PhotoEditMode,
  mimeType: string,
  at: Date = new Date()
): string {
  const time = at.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const label: Record<PhotoEditMode, string> = {
    generatif: 'Edit AI',
    'hapus-objek': 'Hapus Objek',
    background: 'Ganti Latar',
    enhance: 'Perbaikan Kualitas',
  };
  return `${label[mode] ?? 'Foto AI'} ${time}${imageExtensionFor(mimeType)}`;
}
