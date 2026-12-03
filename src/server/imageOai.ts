import { IMAGE_MODEL_RE } from './imageEdit.ts';

/**
 * The OpenAI-compatible image path.
 *
 * A gateway like the one configured for this deployment exposes image models
 * through the standard OpenAI-shaped surface (`/images/edits`, and sometimes
 * only `/images/generations`), not through Gemini's `generateContent`. Editing a
 * photo requires the *edits* endpoint specifically: a generation call cannot
 * take the user's photo as input, so falling back to it would silently return a
 * different picture instead of an edit.
 *
 * Pure and transport-free, so the request shape and the response handling can be
 * unit-tested. The network and the FFmpeg mask conversion live in `server.ts`,
 * injected through the route dependencies.
 */

/** Which OpenAI-compatible endpoint a job uses. */
export type OpenAiImageEndpoint = 'edits' | 'generations';

export interface OpenAiImageFile {
  base64: string;
  mimeType: string;
  filename: string;
}

export interface OpenAiImageSizeHint {
  /** The UI's size choice: 'asli' keeps the photo's own resolution. */
  imageSize: string;
  /** Long-edge cap in pixels for the fixed sizes. */
  longEdge: number;
  aspectRatio: number;
  /** Dimensions of the flattened photo, used when `imageSize` is 'asli'. */
  sourcePixels?: { width: number; height: number } | null;
}

const OPENAI_LONG_EDGE: Record<string, number> = { '1K': 1024, '2K': 2048, '4K': 4096 };
const MIN_EDGE = 256;
const MAX_EDGE = 4096;

/** Most gateways require dimensions to be multiples of 64. */
function toMultipleOf64(value: number): number {
  return Math.max(MIN_EDGE, Math.min(MAX_EDGE, Math.round(value / 64) * 64));
}

/**
 * The `size` string for a job, e.g. `1024x1024`.
 *
 * Derived from the frame ratio rather than sent as `auto`: a request without an
 * explicit size tends to come back square, which would silently discard the
 * user's crop.
 */
export function openAiImageSize(hint: OpenAiImageSizeHint): string {
  const aspect = Number.isFinite(hint.aspectRatio) && hint.aspectRatio > 0 ? hint.aspectRatio : 1;

  if (hint.imageSize === 'asli' && hint.sourcePixels?.width && hint.sourcePixels?.height) {
    const width = toMultipleOf64(hint.sourcePixels.width);
    const height = toMultipleOf64(hint.sourcePixels.height);
    return `${width}x${height}`;
  }

  // `?? 1024` would not catch a 0 here, since 0 is not nullish — and a zero long
  // edge silently collapses the frame to the minimum size.
  const long =
    OPENAI_LONG_EDGE[hint.imageSize] ?? (Number(hint.longEdge) > 0 ? Number(hint.longEdge) : 1024);
  const width = aspect >= 1 ? long : long * aspect;
  const height = aspect >= 1 ? long / aspect : long;
  return `${toMultipleOf64(width)}x${toMultipleOf64(height)}`;
}

export interface OpenAiImageEditParams {
  model: string;
  prompt: string;
  image: OpenAiImageFile;
  /** Our convention: white marks the area to change. Converted to alpha upstream. */
  mask?: OpenAiImageFile | null;
  size: string;
  /** How many images to ask for. */
  count?: number;
}

/**
 * The multipart body for `/images/edits`.
 *
 * Field names are the documented ones (`image`, `mask`, `prompt`, `model`,
 * `size`); `response_format` is requested as `b64_json` so the bytes come back
 * in the response rather than behind a URL we would have to fetch.
 */
export function buildOpenAiImageEditForm(params: OpenAiImageEditParams): FormData {
  const form = new FormData();
  form.append('model', params.model);
  form.append('prompt', params.prompt);
  form.append('size', params.size);
  form.append('n', String(Math.max(1, Math.min(4, params.count ?? 1))));
  form.append('response_format', 'b64_json');
  form.append('image', toBlob(params.image), params.image.filename);
  if (params.mask) {
    form.append('mask', toBlob(params.mask), params.mask.filename);
  }
  return form;
}

function toBlob(file: OpenAiImageFile): Blob {
  return new Blob([Buffer.from(file.base64, 'base64')], { type: file.mimeType });
}

export interface OpenAiImageResult {
  /** Images returned inline, ready to be stored. */
  images: Array<{ mimeType: string; base64: string }>;
  /** Images the gateway returned by reference; the caller fetches these safely. */
  urls: string[];
  note: string;
}

/**
 * Reads the image payload out of a gateway response.
 *
 * All three shapes in the wild are handled: `b64_json`, a `url`, and the error
 * envelope. A gateway that answers with prose and no `data` array is treated as
 * empty rather than as success, so the caller reports "no image" like it does
 * for Gemini instead of storing nothing.
 */
export function parseOpenAiImageResponse(json: any): OpenAiImageResult {
  const images: Array<{ mimeType: string; base64: string }> = [];
  const urls: string[] = [];
  const notes: string[] = [];

  const data: any[] = Array.isArray(json?.data) ? json.data : [];
  for (const item of data) {
    // Collected for every item, image or not: a rewritten prompt explains what
    // the model actually drew, which is exactly what the user wants to see next
    // to the result.
    if (typeof item?.revised_prompt === 'string' && item.revised_prompt.trim()) {
      notes.push(item.revised_prompt.trim());
    }
    if (typeof item?.b64_json === 'string' && item.b64_json.trim()) {
      images.push({ mimeType: guessMimeType(item.b64_json, item?.mime_type), base64: item.b64_json });
      continue;
    }
    if (typeof item?.url === 'string' && /^https?:\/\//i.test(item.url.trim())) {
      urls.push(item.url.trim());
    }
  }

  if (typeof json?.error?.message === 'string') notes.push(json.error.message);
  else if (typeof json?.message === 'string' && data.length === 0) notes.push(json.message);

  return { images, urls, note: notes.join('\n').trim() };
}

/** Sniffs the container from the leading base64 characters, defaulting to PNG. */
function guessMimeType(base64: string, declared: unknown): string {
  if (typeof declared === 'string' && declared.startsWith('image/')) return declared;
  const head = base64.slice(0, 16);
  if (head.startsWith('/9j/')) return 'image/jpeg';
  if (head.startsWith('UklGR')) return 'image/webp';
  return 'image/png';
}

/**
 * Whether a failure means "this gateway has no image-editing endpoint".
 *
 * Worth distinguishing: the answer is not "retry" but "this provider cannot do
 * it", and the alternative — quietly generating a brand-new image instead — is
 * the worst possible outcome, because it looks like an edit that ignored the
 * photo.
 */
export function isImageEditUnsupported(status: number, body: any): boolean {
  if (status === 404 || status === 405 || status === 501) return true;
  const text = `${body?.error?.message ?? ''} ${body?.message ?? ''} ${
    typeof body === 'string' ? body : ''
  }`.toLowerCase();
  return /unknown (endpoint|route|url)|not found|no such (endpoint|route)|unsupported|tidak didukung/.test(
    text
  );
}

/** True when a model id looks like it can produce an image. */
export function looksLikeImageModel(model: unknown): boolean {
  return typeof model === 'string' && IMAGE_MODEL_RE.test(model);
}

/** Message shown when the gateway cannot edit photos at all. */
export function imageEditUnsupportedMessage(model: string, status: number): string {
  return (
    `Gateway OpenAI-compatible Anda tidak menyediakan endpoint pengeditan gambar ` +
    `(/images/edits menjawab HTTP ${status}) untuk model "${model}". ` +
    'Sementara ini edit foto AI hanya bisa lewat profil Gemini, atau minta operator gateway ' +
    'mengaktifkan endpoint /images/edits.'
  );
}

/**
 * The model list a gateway can offer for photo work.
 *
 * Image-looking names are preferred, but when a gateway names its models
 * differently the list is shown unfiltered rather than empty: the heuristic is a
 * convenience, and hiding the user's own model behind it would be worse than
 * showing a few chat models they can ignore. The curated seed is appended so the
 * picker is never empty, and `live` reports what the gateway itself listed so
 * the UI can label the extras.
 */
export function curateGatewayModels(
  remote: unknown,
  seed: readonly string[]
): { models: string[]; live: string[] } {
  const shapeOk = (value: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value);
  const list = Array.from(
    new Set(
      (Array.isArray(remote) ? remote : [])
        .map((model) => String(model ?? '').trim())
        .filter(shapeOk)
    )
  );

  const imageLike = list.filter(looksLikeImageModel);
  const live = imageLike.length > 0 ? imageLike : list;
  const models = Array.from(
    new Set([...live, ...seed.map((model) => String(model ?? '').trim()).filter(shapeOk)])
  );
  return { models: models.slice(0, 40), live };
}
