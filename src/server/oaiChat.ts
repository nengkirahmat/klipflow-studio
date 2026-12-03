/**
 * OpenAI-compatible chat caller.
 *
 * Modelled on the approach used by the `klipai` project (clipper.py: ask_ai,
 * http_post, _oai_content, parse_clips), which is markedly more robust than the
 * native SDK path this app used before:
 *
 *  - Plain-text prompts. The model is asked for JSON in the prompt, but JSON mode
 *    is never requested — so a model that supports chat but not structured output
 *    still works. This is what produced "JSON mode is not enabled for this model".
 *  - Modality degradation: try with frames, then without, instead of failing when
 *    the model cannot accept images.
 *  - Retry on 429/503, which are transient and per-model.
 *  - Lenient parsing: scan the reply for the first decodable JSON array rather
 *    than demanding the whole reply be valid JSON.
 */

export interface ChatFrame {
  /** Timestamp in seconds, sent as a label so the model can reason about timing. */
  ts: number;
  /** Base64 JPEG, without the data: prefix. */
  b64: string;
}

export interface OaiChatOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  prompt: string;
  frames?: ChatFrame[];
  /** Base64 mp3 of the chunk, sent as input_audio when the model accepts it. */
  audioB64?: string;
  temperature?: number;
  timeoutMs?: number;
  maxAttempts?: number;
  /** Injectable so tests never touch the network or wait on real backoff. */
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface OaiChatResult {
  content: string;
  usedFrames: boolean;
  usedAudio: boolean;
  httpStatus: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Transient at the transport level: worth retrying the same request. */
export function isTransientStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/** The model rejected this request shape — retrying identically will not help. */
export function isCapabilityStatus(status: number): boolean {
  return status === 400 || status === 415 || status === 422;
}

export function buildChatContent(
  prompt: string,
  frames?: ChatFrame[],
  audioB64?: string
): unknown {
  const hasFrames = Boolean(frames && frames.length > 0);
  if (!hasFrames && !audioB64) return prompt;

  const parts: any[] = [{ type: 'text', text: prompt }];
  for (const frame of frames ?? []) {
    parts.push({ type: 'text', text: `[${frame.ts.toFixed(1)}s]` });
    parts.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${frame.b64}` } });
  }
  if (audioB64) {
    parts.push({ type: 'input_audio', input_audio: { data: audioB64, format: 'mp3' } });
  }
  return parts;
}

interface ChatPlan {
  frames?: ChatFrame[];
  audioB64?: string;
  usedFrames: boolean;
  usedAudio: boolean;
}

/**
 * Ordered attempts, richest first (klipai's ask_ai does the same). A model that
 * refuses audio or images drops to the next plan instead of failing the job.
 */
function buildPlans(options: OaiChatOptions): ChatPlan[] {
  const hasFrames = Boolean(options.frames && options.frames.length > 0);
  const hasAudio = Boolean(options.audioB64);
  const plans: ChatPlan[] = [];

  if (hasFrames && hasAudio) {
    plans.push({ frames: options.frames, audioB64: options.audioB64, usedFrames: true, usedAudio: true });
    plans.push({ frames: options.frames, usedFrames: true, usedAudio: false });
  } else if (hasFrames) {
    plans.push({ frames: options.frames, usedFrames: true, usedAudio: false });
  } else if (hasAudio) {
    plans.push({ audioB64: options.audioB64, usedFrames: false, usedAudio: true });
  }
  plans.push({ usedFrames: false, usedAudio: false });
  return plans;
}

export async function oaiChat(options: OaiChatOptions): Promise<OaiChatResult> {
  const doFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const url = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`;

  const plans = buildPlans(options);

  let lastError: Error | null = null;

  for (let planIndex = 0; planIndex < plans.length; planIndex++) {
    const plan = plans[planIndex];
    const isLastPlan = planIndex === plans.length - 1;
    const body = {
      model: options.model,
      messages: [
        { role: 'user', content: buildChatContent(options.prompt, plan.frames, plan.audioB64) },
      ],
      temperature: options.temperature ?? 0.3,
    };

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let response: Response;
      try {
        response = await doFetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(options.timeoutMs ?? 600_000),
        });
      } catch (err: any) {
        lastError = new Error(`Tidak dapat menghubungi endpoint AI: ${err?.message || err}`);
        if (attempt < maxAttempts) {
          await sleep(2000 * attempt);
          continue;
        }
        break;
      }

      if (response.ok) {
        const data: any = await response.json().catch(() => null);
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content === 'string' && content.trim()) {
          return {
            content,
            usedFrames: plan.usedFrames,
            usedAudio: plan.usedAudio,
            httpStatus: response.status,
          };
        }
        lastError = new Error('Endpoint AI mengembalikan jawaban kosong.');
        break;
      }

      const detail = (await response.text().catch(() => '')).slice(0, 300);
      lastError = new Error(`Endpoint AI merespons HTTP ${response.status}. ${detail}`);

      if (isTransientStatus(response.status) && attempt < maxAttempts) {
        await sleep(2000 * attempt);
        continue;
      }
      // Capability rejection on a richer plan: drop to the next plan instead of
      // surfacing a confusing error for a request that can still succeed.
      if (isCapabilityStatus(response.status) && !isLastPlan) break;
      throw lastError;
    }
  }

  throw lastError ?? new Error('Permintaan ke endpoint AI gagal.');
}

/**
 * Extracts the first JSON array from a model reply.
 *
 * Mirrors parse_clips: the reply may carry prose or markdown fences around the
 * array, so scan for '[' and take the first balanced, decodable array.
 */
export function parseJsonArrayLoose(text: string): any[] {
  if (!text || typeof text !== 'string') return [];

  let searchFrom = 0;
  while (searchFrom < text.length) {
    const start = text.indexOf('[', searchFrom);
    if (start === -1) return [];

    const slice = extractBalancedArray(text, start);
    if (slice) {
      try {
        const parsed = JSON.parse(slice);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // Not valid JSON at this bracket; keep looking.
      }
    }
    searchFrom = start + 1;
  }
  return [];
}

/** Returns the balanced substring from an opening '[' to its matching ']'. */
function extractBalancedArray(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') inString = true;
    else if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}
