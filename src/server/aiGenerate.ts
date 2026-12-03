/**
 * Resilience for Gemini generateContent calls.
 *
 * Overload is intermittent and per-model: the same model can answer in 2s and
 * then return 503 UNAVAILABLE minutes later, while its siblings stay healthy.
 * Pinning one model therefore fails unpredictably, so a call retries its chosen
 * model and then walks the profile's alternatives.
 */
export interface GenerateClient {
  models: { generateContent(request: any): Promise<any> };
}

export interface GenerateConfig {
  model: string;
  availableModels?: string[];
}

export interface GenerateOptions {
  /** Overrides the candidate list, e.g. only audio-capable models. */
  candidates?: string[];
  /** Attempts per model before moving on. Default 2. */
  attemptsPerModel?: number;
  /** How many models to try in total. Default 3. */
  maxModels?: number;
  /** Injectable for tests so they do not wait on real backoff. */
  sleep?: (ms: number) => Promise<void>;
  onSubstitute?: (chosen: string, used: string) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * True when the failure means "this model cannot serve right now" rather than
 * "the request is wrong". Only these are worth retrying or substituting; a
 * malformed request would fail identically on every model.
 */
export function isModelUnavailable(err: any): boolean {
  const code = Number(err?.status ?? err?.code ?? err?.error?.code);
  if (code === 404 || code === 429 || (code >= 500 && code <= 599)) return true;
  const text = `${err?.status ?? ''} ${err?.error?.status ?? ''} ${err?.message ?? ''}`;
  return /UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand|not found for API version|no longer available/i.test(
    text
  );
}

/**
 * True when the model itself cannot serve this kind of request — a transcription
 * model asked for JSON output, say. Moving to another model is the right
 * response; retrying the same one never will be.
 */
export function isModelIncapable(err: any): boolean {
  const text = `${err?.status ?? ''} ${err?.error?.status ?? ''} ${err?.message ?? ''}`;
  return /JSON mode is not enabled|is not supported for this model|unsupported response mime|invalid response schema/i.test(
    text
  );
}

export async function generateWithFallback(
  client: GenerateClient,
  cfg: GenerateConfig,
  requestFor: (model: string, isPrimary: boolean) => any,
  options: GenerateOptions = {}
): Promise<{ model: string; response: any }> {
  const sleep = options.sleep ?? defaultSleep;
  const attemptsPerModel = Math.max(1, options.attemptsPerModel ?? 2);
  const maxModels = Math.max(1, options.maxModels ?? 3);

  const candidates = Array.from(
    new Set(options.candidates ?? [cfg.model, ...(cfg.availableModels ?? [])])
  )
    .filter((m): m is string => typeof m === 'string' && m.length > 0)
    .slice(0, maxModels);

  if (candidates.length === 0) {
    throw new Error('Tidak ada model yang dapat dicoba.');
  }

  let lastErr: any = null;

  for (const model of candidates) {
    const isPrimary = model === candidates[0];
    for (let attempt = 0; attempt < attemptsPerModel; attempt++) {
      try {
        const response = await client.models.generateContent(requestFor(model, isPrimary));
        if (!isPrimary) options.onSubstitute?.(candidates[0], model);
        return { model, response };
      } catch (err: any) {
        lastErr = err;
        // A capability mismatch will fail identically on a retry, so skip
        // straight to the next candidate instead of burning an attempt.
        if (isModelIncapable(err)) break;
        if (!isModelUnavailable(err)) throw err;
        if (attempt < attemptsPerModel - 1) await sleep(600 + Math.floor(Math.random() * 600));
      }
    }
  }

  const detail = String(lastErr?.message || lastErr || '').slice(0, 300);
  const listed = candidates.join(', ');
  throw new Error(
    isModelIncapable(lastErr)
      ? `Tidak ada model yang mendukung permintaan ini (${listed}). Pilih model lain di pengaturan AI. Detail: ${detail}`
      : `Semua model yang dicoba sedang tidak tersedia (${listed}). Coba lagi sebentar lagi atau pilih model lain. Detail: ${detail}`
  );
}
