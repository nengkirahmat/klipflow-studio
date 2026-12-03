import { execFile } from 'child_process';
import { promisify } from 'util';

/**
 * The moment-selection pipeline, ported from the `klipai` project.
 *
 * Everything here mirrors a specific function in klipai's clipper.py, named in
 * each docstring, because the behaviour was tuned there over many iterations and
 * the value is in those rules, not in a paraphrase of them.
 *
 * What the previous implementation was missing, and why results differed:
 *   - the transcript was one flat blob instead of a chunked timeline, so long
 *     videos were analysed with one shallow pass;
 *   - silence-only stretches were sent to the model instead of being skipped;
 *   - a clip that scored below the threshold was dropped, so a strict threshold
 *     produced an empty list rather than a slightly relaxed one;
 *   - no duration sanity filter, no overlap rejection, no sentence/beat snapping.
 */

const execFileAsync = promisify(execFile);

export interface Segment {
  start: number;
  end: number;
  text: string;
}

export interface MediaSignals {
  duration: number;
  audio_db: number[];
  audio_peaks: Array<{ t: number; db: number }>;
  scene_changes: number[];
  scene_total: number;
}

export interface ClipCandidate {
  start: number;
  end: number;
  score: number;
  title?: string;
  caption?: string;
  hook?: string;
  tipe?: string;
  alasan?: string;
  fokus_x?: number;
  crop?: string;
}

// --------------------------------------------------------------- media signals

/** klipai: analyze_media() — duration, per-second loudness, peaks, scene cuts. */
export async function analyzeMedia(videoPath: string): Promise<MediaSignals> {
  const duration = await videoDuration(videoPath).catch(() => 0);
  const audio_db: number[] = [];
  const audio_peaks: Array<{ t: number; db: number }> = [];

  try {
    // 8 kHz mono PCM, one loudness value per second (klipai reads s16le and
    // computes RMS per 8000 samples).
    const { stdout } = await execFileAsync(
      'ffmpeg',
      ['-v', 'error', '-i', videoPath, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'],
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }
    );
    const buf = stdout as unknown as Buffer;
    const usable = buf.length - (buf.length % 2);
    for (let i = 0; i + 16000 <= usable; i += 16000) {
      let sum = 0;
      for (let j = i; j < i + 16000; j += 2) {
        const sample = buf.readInt16LE(j) / 32768;
        sum += sample * sample;
      }
      const rms = Math.sqrt(sum / 8000);
      audio_db.push(Number((20 * Math.log10(Math.max(rms, 1e-6))).toFixed(1)));
    }
  } catch {
    // No audio track, or ffmpeg refused: signals stay empty and the pipeline
    // simply skips the loudness-dependent rules.
  }

  const active = audio_db.filter((d) => d > -55.0);
  if (active.length > 0) {
    const mean = active.reduce((a, b) => a + b, 0) / active.length;
    const variance = active.reduce((a, b) => a + (b - mean) ** 2, 0) / active.length;
    const std = Math.sqrt(variance);
    const thresh = Math.max(-40.0, mean + Math.max(2.0, 0.7 * std));
    const cands = audio_db
      .map((d, i) => ({ d, i }))
      .filter((x) => x.d >= thresh)
      .sort((a, b) => b.d - a.d);

    const maxPeaks = Math.max(25, Math.min(150, Math.floor((duration / 60) * 3)));
    const pickedIdx: number[] = [];
    for (const c of cands) {
      if (pickedIdx.every((j) => Math.abs(c.i - j) >= 6)) pickedIdx.push(c.i);
      if (pickedIdx.length >= maxPeaks) break;
    }
    pickedIdx.sort((a, b) => a - b);
    for (const i of pickedIdx) audio_peaks.push({ t: i, db: audio_db[i] });
  }

  let scene_changes: number[] = [];
  let scene_total = 0;
  try {
    // showinfo reports the pts_time of each selected (scene-change) frame on stderr.
    const { stderr } = await execFileAsync(
      'ffmpeg',
      ['-i', videoPath, '-vf', 'scale=320:-2,fps=2,select=gt(scene\\,0.3),showinfo', '-f', 'null', '-'],
      { maxBuffer: 32 * 1024 * 1024 }
    );
    const raw = [...String(stderr).matchAll(/pts_time:([0-9.]+)/g)].map((m) => Number(m[1]));
    const all: number[] = [];
    for (const t of raw) {
      if (all.length === 0 || t - all[all.length - 1] >= 2.0) all.push(Number(t.toFixed(2)));
    }
    scene_total = all.length;
    const maxScenes = Math.max(60, Math.min(400, Math.floor((duration / 60) * 4)));
    if (all.length > maxScenes) {
      const step = all.length / maxScenes;
      scene_changes = Array.from({ length: maxScenes }, (_, k) => all[Math.floor(k * step)]);
    } else {
      scene_changes = all;
    }
  } catch {
    // Scene detection is best-effort; without it the static-video rule is skipped.
  }

  return {
    duration: Number(duration.toFixed(2)),
    audio_db,
    audio_peaks,
    scene_changes,
    scene_total,
  };
}

async function videoDuration(videoPath: string): Promise<number> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', videoPath,
  ]);
  return Math.max(0, Number(String(stdout).trim().split('\n')[0]) || 0);
}

/**
 * klipai: is_static_video() — a lyric video or fixed-camera podcast gains nothing
 * from having frames sent, so the caller can save the quota.
 */
export function isStaticVideo(signals: MediaSignals, sceneRateThresh = 1.0): boolean {
  if (sceneRateThresh <= 0) return false;
  const { duration, scene_changes, scene_total } = signals;
  if (duration <= 0) return false;
  const n = Number.isInteger(scene_total) ? scene_total : scene_changes.length;
  return n / (duration / 60.0) < sceneRateThresh;
}

/**
 * klipai: _is_dead_chunk() — a stretch with no speech, no scene change and no
 * loudness is not worth a paid call.
 */
export function isDeadChunk(chunk: Segment[], signals: MediaSignals): boolean {
  if (!chunk || chunk.length === 0) return true;
  const allSynthetic = chunk.every((s) => String(s.text ?? '').trim().startsWith('('));
  if (!allSynthetic) return false;

  const cStart = chunk[0].start;
  const cEnd = chunk[chunk.length - 1].end;
  const scenesIn = signals.scene_changes.filter((sc) => cStart <= sc && sc <= cEnd);
  if (scenesIn.length > 0) return false;

  const slice = signals.audio_db.slice(Math.floor(cStart), Math.ceil(cEnd));
  return slice.length > 0 && Math.max(...slice) < -48.0;
}

// ------------------------------------------------------------------- chunking

/** klipai: chunk_segments() — including the short-tail merge. */
export function chunkSegments(segs: Segment[], minutes: number): Segment[][] {
  const chunks: Segment[][] = [];
  let cur: Segment[] = [];
  let start: number | null = null;

  for (const s of segs) {
    if (start === null) start = s.start;
    if (s.start - start > minutes * 60 && cur.length > 0) {
      chunks.push(cur);
      cur = [];
      start = s.start;
    }
    cur.push(s);
  }
  if (cur.length > 0) chunks.push(cur);

  // A final sliver would cost a whole extra prompt, so fold it into the previous
  // chunk (klipai merges at <= 25% of the window or <= 90s).
  if (chunks.length >= 2) {
    const last = chunks[chunks.length - 1];
    const lastSpan = last[last.length - 1].end - last[0].start;
    if (lastSpan <= Math.max(90.0, minutes * 60 * 0.25)) {
      chunks[chunks.length - 2] = chunks[chunks.length - 2].concat(chunks.pop() as Segment[]);
    }
  }
  return chunks;
}

/** klipai: _synth_segments() — stand-in lines for music/no-dialogue stretches. */
export function synthSegments(
  tStart: number,
  tEnd: number,
  signals: MediaSignals,
  step = 15.0,
  label = 'tanpa dialog'
): Segment[] {
  const out: Segment[] = [];
  let t = tStart;
  while (t < tEnd) {
    const e = Math.min(tEnd, t + step);
    if (e - t < 1.0 && out.length > 0) break;

    const slice = signals.audio_db.slice(Math.floor(t), Math.ceil(e));
    const avgDb = slice.length > 0 ? `${Math.round(slice.reduce((a, b) => a + b, 0) / slice.length)}dB` : '-';
    const scCount = signals.scene_changes.filter((sc) => t <= sc && sc < e).length;
    const scText = scCount > 0 ? `, ${scCount} adegan` : '';

    out.push({ start: round1(t), end: round1(e), text: `(${label} ${avgDb}${scText})` });
    t = e;
  }
  return out;
}

/** klipai: _window_filter() */
export function windowFilter(segs: Segment[], window?: [number, number]): Segment[] {
  if (!window) return segs;
  const [lo, hi] = window;
  return (segs || []).filter((s) => s.end > lo && s.start < hi);
}

/**
 * klipai: build_timeline_chunks() — fills dialogue gaps with synthetic markers so
 * the model can reason about the whole timeline rather than only speech.
 */
export function buildTimelineChunks(
  segs: Segment[],
  signals: MediaSignals,
  minutes: number,
  window?: [number, number]
): { chunks: Segment[][]; hasSpeech: boolean } {
  const dur = signals.duration || 0;
  const [lo, hi] = window ?? [0.0, dur];
  const filtered = windowFilter(segs, window);

  if (filtered.length === 0) {
    if (hi <= lo) return { chunks: [], hasSpeech: false };
    return { chunks: chunkSegments(synthSegments(lo, hi, signals), minutes), hasSpeech: false };
  }

  const ordered = [...filtered].sort((a, b) => a.start - b.start);
  const gapThresh = 12.0;
  const timeline: Segment[] = [];
  let curEnd = lo;

  for (const s of ordered) {
    if (s.start - curEnd >= gapThresh) {
      timeline.push(...synthSegments(curEnd, s.start, signals, 15.0, 'musik / tanpa dialog'));
    }
    timeline.push(s);
    curEnd = Math.max(curEnd, s.end);
  }
  if (hi > 0 && hi - curEnd >= gapThresh) {
    timeline.push(...synthSegments(curEnd, hi, signals, 15.0, 'musik / tanpa dialog'));
  }

  const speechDur = ordered.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0);
  const span = hi - lo;
  const hasSpeech = !(span >= 45.0 && speechDur / span < 0.25);
  return { chunks: chunkSegments(timeline, minutes), hasSpeech };
}

// ------------------------------------------------------------- clip selection

/**
 * klipai: snap_clip_bounds() — aligns clip edges to sentence boundaries so a clip
 * never starts or ends mid-sentence, then adds a short tail pause that does not
 * run into the next sentence.
 */
export function snapClipBounds(
  clip: ClipCandidate,
  segs: Segment[],
  mn: number,
  mx: number,
  videoEnd: number,
  isMusic = false,
  tailPause = 0.3
): void {
  let s = Math.max(0, clip.start);
  let e = Math.min(videoEnd, clip.end);

  if (segs.length === 0) {
    clip.start = round2(s);
    clip.end = round2(Math.min(e, s + mx));
    return;
  }

  // 1) Do not start mid-sentence.
  const midS = segs.findIndex((seg) => seg.start + 0.35 < s && s < seg.end - 0.1);
  if (midS !== -1) {
    const seg = segs[midS];
    const prevEnd = midS > 0 ? segs[midS - 1].end + 0.05 : 0.0;
    if (e - seg.start <= mx && s - seg.start <= 6.0) {
      s = Math.max(prevEnd, seg.start - 0.12);
    } else if (midS + 1 < segs.length && e - segs[midS + 1].start >= mn * 0.6) {
      s = Math.max(seg.end + 0.05, segs[midS + 1].start - 0.12);
    }
  } else {
    const nearIdx = segs
      .map((seg, i) => ({ i, d: Math.abs(seg.start - s) }))
      .filter((x) => x.d <= 2.0)
      .sort((a, b) => a.d - b.d);
    if (nearIdx.length > 0) {
      const bestIdx = nearIdx[0].i;
      let bestS = segs[bestIdx].start;
      if (!isMusic) {
        const words = String(segs[bestIdx].text ?? '').toLowerCase().match(/[\w']+/g) ?? [];
        const firstWord = words[0];
        if (firstWord && WEAK_OPENERS.has(firstWord) && bestIdx + 1 < segs.length) {
          const nextS = segs[bestIdx + 1].start;
          if (nextS - bestS <= 3.5 && e - nextS >= mn * 0.6) bestS = nextS;
        }
      }
      if (e - bestS >= mn * 0.6) {
        const prevEnd = bestIdx > 0 ? segs[bestIdx - 1].end + 0.05 : 0.0;
        s = Math.max(prevEnd, bestS - 0.12);
      }
    }
  }

  // 2) Wait for the speaker to finish rather than cutting mid-sentence.
  const midE = segs.findIndex((seg) => seg.start + 0.25 < e && e < seg.end - 0.1);
  if (midE !== -1) {
    const seg = segs[midE];
    if (seg.end - s <= mx) {
      e = seg.end;
    } else if (midE > 0 && segs[midE - 1].end - s >= mn * 0.6) {
      e = segs[midE - 1].end;
    } else {
      e = Math.min(videoEnd, s + mx);
    }
  } else if (e - s > mx) {
    const fitting = segs.map((seg) => seg.end).filter((end) => s + mn * 0.6 <= end && end <= s + mx);
    e = fitting.length > 0 ? fitting[fitting.length - 1] : Math.min(videoEnd, s + mx);
  } else {
    const nearEnd = segs
      .filter((seg) => Math.abs(seg.end - e) <= 2.5 && s + mn * 0.6 <= seg.end && seg.end <= s + mx)
      .sort((a, b) => Math.abs(a.end - e) - Math.abs(b.end - e));
    if (nearEnd.length > 0) e = nearEnd[0].end;
  }

  // 3) Short tail pause, without touching the next sentence.
  let tail = Math.max(0, tailPause ?? 0.3);
  const nextStarts = segs.map((seg) => seg.start).filter((st) => st >= e - 0.05);
  if (nextStarts.length > 0) {
    const gap = nextStarts[0] - e;
    tail = gap <= 0.05 ? 0 : Math.min(tail, Math.max(0, gap - 0.05));
  }
  e = Math.min(videoEnd, s + mx, e + tail);

  clip.start = round2(s);
  clip.end = round2(e);
}

/**
 * klipai: the filtering half of select_clips() — the rules that decide which
 * model candidates survive. Kept separate from the AI loop so it can be tested
 * without a network call.
 */
export function selectFromCandidates(
  cands: ClipCandidate[],
  opts: {
    count: number;
    minSeconds: number;
    maxSeconds: number;
    minScore: number;
    videoEnd: number;
    windowStart?: number;
    segments: Segment[];
    isMusic?: boolean;
    tailPause?: number;
    crop?: string;
  }
): ClipCandidate[] {
  const { count, minSeconds: mn, maxSeconds: mx, videoEnd, segments } = opts;
  const windowStart = opts.windowStart ?? 0;

  // Relax by one point rather than returning nothing when the batch ran strict.
  const anyAbove = cands.some((c) => c.score >= opts.minScore);
  const minScore = anyAbove ? opts.minScore : Math.max(1.0, opts.minScore - 1.0);

  const picked: ClipCandidate[] = [];
  for (const cl of [...cands].sort((a, b) => b.score - a.score)) {
    if (cl.score < minScore) continue;

    const rawDur = Math.min(videoEnd, cl.end) - Math.max(windowStart, cl.start);
    if (rawDur < mn * 0.6 || rawDur > mx * 1.5) continue;

    if (segments.length > 0) {
      snapClipBounds(cl, segments, mn, mx, videoEnd, opts.isMusic, opts.tailPause);
    } else {
      cl.start = round2(Math.max(windowStart, cl.start));
      cl.end = round2(Math.min(videoEnd, cl.end, cl.start + mx));
    }

    const dur = cl.end - cl.start;
    if (dur < mn * 0.6 || dur > mx + 0.3) continue;

    // No two clips may overlap.
    if (picked.some((p) => cl.start < p.end && p.start < cl.end)) continue;

    cl.crop = cl.crop ?? opts.crop ?? 'tengah';
    picked.push(cl);
    if (picked.length >= count) break;
  }

  return picked.sort((a, b) => a.start - b.start);
}

/** First words a clip should not open on (klipai's WEAK_OPENERS). */
export const WEAK_OPENERS = new Set([
  'jadi', 'nah', 'eh', 'oke', 'ok', 'dan', 'tapi', 'terus', 'makanya', 'anu', 'ya',
  'karena', 'soalnya', 'berarti', 'lalu', 'kemudian', 'sedangkan', 'tetapi',
  'and', 'but', 'so', 'well', 'um', 'uh',
]);

// ------------------------------------------------------------- media snippets

/** klipai: _planned_frame_count() — fewer frames for calm, more for action. */
export function plannedFrameCount(
  start: number,
  end: number,
  signals: MediaSignals,
  category: unknown = 'auto',
  maxCap = 8
): number {
  const span = Math.max(1.0, end - start);
  const scenesIn = signals.scene_changes.filter((sc) => start <= sc && sc <= end);
  const cat = String(category ?? 'auto').toLowerCase();
  const actionCat = cat === 'hiburan' || cat === 'game';
  const cap = Math.max(1, Math.floor(maxCap || 8));

  let n: number;
  if (scenesIn.length <= 2 && !actionCat) n = 3;
  else if (span <= 120) n = actionCat ? 5 : 4;
  else if (span <= 300) n = 6;
  else n = 8;
  return Math.min(cap, n);
}

export interface ChatFrameOut {
  ts: number;
  b64: string;
}

/**
 * klipai: extract_chunk_frames() — sample timestamps from audio peaks, scene
 * changes and an even spread, then pull one JPEG each.
 */
export async function extractChunkFrames(
  videoPath: string,
  start: number,
  end: number,
  signals: MediaSignals,
  category: unknown = 'auto',
  maxCap = 8
): Promise<ChatFrameOut[]> {
  const span = Math.max(1.0, end - start);
  const maxFrames = plannedFrameCount(start, end, signals, category, maxCap);
  const minGap = Math.max(2.0, span / (maxFrames * 2.0));

  const pts: number[] = [];
  for (const pk of signals.audio_peaks) if (start <= pk.t && pk.t <= end) pts.push(pk.t);
  for (const sc of signals.scene_changes) if (start <= sc && sc <= end) pts.push(sc);
  const step = span / (maxFrames + 1);
  for (let k = 1; k <= maxFrames; k++) pts.push(start + k * step);

  const chosen: number[] = [];
  for (const t of [...new Set(pts.map((x) => Number(x.toFixed(1))))].sort((a, b) => a - b)) {
    if (chosen.every((c) => Math.abs(t - c) >= minGap)) chosen.push(t);
    if (chosen.length >= maxFrames) break;
  }
  if (chosen.length === 0) chosen.push(Number((start + span / 2).toFixed(1)));

  const frames: ChatFrameOut[] = [];
  for (const ts of chosen) {
    try {
      const { stdout } = await execFileAsync(
        'ffmpeg',
        [
          '-y', '-loglevel', 'error',
          '-ss', ts.toFixed(2), '-i', videoPath, '-frames:v', '1',
          '-vf', 'scale=480:-2', '-q:v', '6', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-',
        ],
        { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }
      );
      const buf = stdout as unknown as Buffer;
      if (buf.length > 0) frames.push({ ts, b64: buf.toString('base64') });
    } catch {
      // A frame that will not decode is simply skipped.
    }
  }
  return frames;
}

/**
 * klipai: extract_chunk_audio() — low bitrate mono is plenty for speech and
 * music understanding, and keeps the payload small.
 */
export async function extractChunkAudio(
  videoPath: string,
  start: number,
  end: number,
  opts: { sampleRate?: number; bitrateKbps?: number; maxBytes?: number } = {}
): Promise<string | null> {
  if (end <= start) return null;
  const sr = Math.max(8000, Math.floor(opts.sampleRate ?? 12000));
  const br = Math.max(8, Math.floor(opts.bitrateKbps ?? 16));
  const maxBytes = opts.maxBytes ?? 5_000_000;

  try {
    const { stdout } = await execFileAsync(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        '-ss', start.toFixed(2), '-i', videoPath, '-t', (end - start).toFixed(2),
        '-vn', '-ac', '1', '-ar', String(sr), '-b:a', `${br}k`, '-f', 'mp3', '-',
      ],
      { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 }
    );
    const buf = stdout as unknown as Buffer;
    if (buf.length === 0 || buf.length > maxBytes) return null;
    return buf.toString('base64');
  } catch {
    return null;
  }
}

// ------------------------------------------------------ audio-aligned cutting

/** klipai: _has_seg_near() — is there transcript support around this instant? */
export function hasSegNear(segs: Segment[], t: number, pad = 1.5): boolean {
  return (segs || []).some((seg) => seg.start - pad <= t && t <= seg.end + pad);
}

/** klipai: _audio_envelope() — loudness every `stepMs` across a window. */
export async function audioEnvelope(
  videoPath: string,
  start: number,
  end: number,
  vocalBand = false,
  stepMs = 100
): Promise<Array<[number, number]>> {
  if (!videoPath || end <= start) return [];
  try {
    const { stdout } = await execFileAsync(
      'ffmpeg',
      [
        '-v', 'error',
        '-ss', start.toFixed(2), '-i', videoPath, '-t', (end - start).toFixed(2), '-vn',
        '-af', vocalBand ? 'highpass=f=250,lowpass=f=3000' : 'highpass=f=100',
        '-ac', '1', '-ar', '8000', '-f', 's16le', '-',
      ],
      { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 }
    );
    const buf = stdout as unknown as Buffer;
    const usable = buf.length - (buf.length % 2);
    const step = Math.max(80, Math.floor((8000 * stepMs) / 1000));
    const dt = step / 8000.0;
    const env: Array<[number, number]> = [];

    for (let i = 0; i + 2 <= usable; i += step) {
      let sum = 0;
      let n = 0;
      for (let j = i; j + 2 <= Math.min(i + step, usable); j += 2) {
        const sample = buf.readInt16LE(j) / 32768;
        sum += sample * sample;
        n += 1;
      }
      if (n === 0) continue;
      const rms = Math.sqrt(sum / n);
      const db = Number((20 * Math.log10(Math.max(rms, 1e-6))).toFixed(2));
      env.push([Number((start + i / 8000.0 + dt * 0.5).toFixed(2)), db]);
    }
    return env;
  } catch {
    return [];
  }
}

/** klipai: _smooth_env() — three-point moving average. */
export function smoothEnvelope(env: Array<[number, number]>): Array<[number, number]> {
  if (env.length < 3) return env;
  return env.map(([t], i) => {
    const lo = Math.max(0, i - 1);
    const hi = Math.min(env.length, i + 2);
    let sum = 0;
    for (let k = lo; k < hi; k++) sum += env[k][1];
    return [t, sum / (hi - lo)] as [number, number];
  });
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);

/**
 * klipai: _find_pause_end() — wait until the voice actually drops before ending
 * a clip, rather than cutting on the model's guessed timestamp.
 */
export function findPauseEnd(
  env: Array<[number, number]>,
  target: number,
  minT: number,
  maxT: number
): number {
  if (env.length === 0) return target;
  const sm = smoothEnvelope(env);
  const active = sm.map((x) => x[1]).filter((db) => db > -55.0);
  if (active.length === 0) return target;

  const medDb = median(active);
  const quietThresh = Math.max(-38.0, medDb - 4.5);
  const nearTarget = sm.filter(([t]) => Math.abs(t - target) <= 0.25).map((x) => x[1]);

  if (nearTarget.length > 0 && mean(nearTarget) <= quietThresh) {
    const local = sm.filter(([t]) => Math.max(minT, target - 0.3) <= t && t <= Math.min(maxT, target + 0.5));
    if (local.length > 0) return local.reduce((a, b) => (b[1] < a[1] ? b : a))[0];
    return target;
  }

  const fwd = sm.filter(([t]) => Math.max(minT, target - 0.3) <= t && t <= maxT);
  for (let idx = 0; idx < fwd.length; idx++) {
    const [t, db] = fwd[idx];
    if (db <= quietThresh) {
      const valley = fwd.slice(idx).filter((p) => p[0] <= t + 0.6);
      const best = valley.reduce((a, b) => (b[1] < a[1] ? b : a));
      return Math.min(maxT, best[0] + 0.08);
    }
  }

  if (fwd.length > 0) {
    const refDb = nearTarget.length > 0 ? mean(nearTarget) : medDb;
    const best = fwd.reduce((a, b) => (b[1] < a[1] ? b : a));
    if (best[1] <= refDb - 3.0) return Math.min(maxT, best[0] + 0.08);
  }

  const all = sm.filter(([t]) => minT <= t && t <= maxT);
  if (all.length > 0) {
    const refDb = nearTarget.length > 0 ? mean(nearTarget) : medDb;
    const best = all.reduce((a, b) => (b[1] < a[1] ? b : a));
    if (best[1] <= refDb - 2.5) return Math.min(maxT, best[0] + 0.08);
  }
  return target;
}

/**
 * klipai: _find_clean_start() — slide the clip start into the pause before the
 * phrase, if the model chose a point in the middle of speech.
 */
export function findCleanStart(
  env: Array<[number, number]>,
  target: number,
  minT: number,
  maxT: number
): number {
  if (env.length === 0) return target;
  const sm = smoothEnvelope(env);
  const active = sm.map((x) => x[1]).filter((db) => db > -55.0);
  if (active.length === 0) return target;

  const medDb = median(active);
  const quietThresh = Math.max(-38.0, medDb - 4.0);
  const nearTarget = sm.filter(([t]) => Math.abs(t - target) <= 0.25).map((x) => x[1]);
  if (nearTarget.length > 0 && mean(nearTarget) <= quietThresh) return target;

  const cands = sm.filter(([t]) => minT <= t && t <= maxT);
  if (cands.length === 0) return target;

  const dips = cands.filter((p) => p[1] <= quietThresh);
  if (dips.length > 0) {
    const bestT = dips.reduce((a, b) => (Math.abs(b[0] - target) < Math.abs(a[0] - target) ? b : a))[0];
    return Math.max(minT, bestT - 0.05);
  }
  const best = cands.reduce((a, b) => (b[1] < a[1] ? b : a));
  const refDb = nearTarget.length > 0 ? mean(nearTarget) : medDb;
  if (best[1] <= refDb - 3.0) return Math.max(minT, best[0] - 0.05);
  return target;
}

/**
 * klipai: snap_bounds_to_audio() — the last polish pass. Start is only moved when
 * no transcript supports it; end waits for the pause, longer for music (a sung
 * phrase takes longer to resolve than a spoken sentence).
 */
export async function snapBoundsToAudio(
  videoPath: string,
  clip: ClipCandidate,
  segs: Segment[],
  mn: number,
  mx: number,
  videoEnd: number,
  isMusic = false,
  musicWait = 6.5
): Promise<void> {
  if (!videoPath) return;
  let s = Math.max(0, clip.start);
  let e = Math.min(videoEnd, clip.end);

  if (!hasSegNear(segs, s, 1.2)) {
    const winS = Math.max(0, s - 2.5);
    const winE = Math.min(e - mn * 0.6, s + 3.0);
    if (winE - winS >= 0.8) {
      const env = await audioEnvelope(videoPath, winS, winE, isMusic);
      const newS = findCleanStart(env, s, winS, winE);
      if (e - newS <= mx && e - newS >= mn * 0.6) s = newS;
    }
  }

  const hasEndSeg = hasSegNear(segs, e, 0.6);
  const nextStarts = segs.filter((seg) => seg.start >= e - 0.05).map((seg) => seg.start);
  let maxCap = Math.min(videoEnd, s + mx);
  if (nextStarts.length > 0 && hasEndSeg && nextStarts[0] - e > 0.2) {
    maxCap = Math.min(maxCap, Math.max(e, nextStarts[0] - 0.05));
  }

  const winS = hasEndSeg ? Math.max(s + mn * 0.6, e - 0.6) : Math.max(s + mn * 0.6, e - 2.0);
  const winE = hasEndSeg ? Math.min(maxCap, e + 1.2) : Math.min(maxCap, e + Math.max(1.0, musicWait));

  if (winE - winS >= 0.5) {
    const env = await audioEnvelope(videoPath, winS, winE, isMusic);
    const newE = findPauseEnd(env, e, winS, winE);
    if (s + mn * 0.6 <= newE && newE <= maxCap) e = newE;
  }

  clip.start = round2(s);
  clip.end = round2(e);
}

/**
 * klipai: validate_with_klipper() — surfaces advisory issues instead of silently
 * shipping them. The repair half of that script is already covered by
 * snapClipBounds, so this reports rather than rewrites.
 */
export function validateClips(
  clips: ClipCandidate[],
  segs: Segment[],
  mn: number,
  mx: number,
  videoEnd: number
): void {
  const weak = WEAK_OPENERS;
  for (const [i, c] of clips.entries()) {
    const notes: string[] = [];
    const dur = c.end - c.start;

    if (dur < mn) notes.push(`durasi ${dur.toFixed(0)} dtk, di bawah ${mn.toFixed(0)} dtk`);
    if (dur > mx) notes.push(`durasi ${dur.toFixed(0)} dtk, di atas ${mx.toFixed(0)} dtk`);
    if (videoEnd && c.end > videoEnd + 1) notes.push('akhir klip melewati durasi video');
    if (!String(c.title ?? '').trim()) notes.push('judul kosong');
    if (!String(c.caption ?? '').trim()) notes.push('caption kosong');

    const tags = String(c.caption ?? '').match(/#\w+/g) ?? [];
    if (tags.length > 0 && (tags.length < 3 || tags.length > 6)) {
      notes.push(`${tags.length} hashtag, sebaiknya 3 sampai 6`);
    }
    const hookWords = String(c.hook ?? '').trim().split(/\s+/).filter(Boolean).length;
    if (hookWords > 10) notes.push(`hook ${hookWords} kata, sebaiknya <= 8`);

    if (segs.length > 0) {
      const startSeg = segs.find((s) => s.start <= c.start && c.start < s.end);
      if (startSeg && c.start - startSeg.start > 0.7) notes.push('mulai di tengah kalimat');
      const firstText = segs.find((s) => s.end > c.start)?.text ?? '';
      const firstWord = (firstText.toLowerCase().match(/[\w']+/g) ?? [])[0];
      if (firstWord && weak.has(firstWord)) notes.push(`dibuka kata lemah "${firstWord}"`);
      const endSeg = [...segs].reverse().find((s) => s.start < c.end - 0.7);
      if (endSeg && endSeg.end - c.end > 0.7) notes.push('berhenti di tengah kalimat');
      const spoken = segs.filter((s) => s.end > c.start && s.start < c.end);
      if (spoken.length === 0) notes.push('tidak ada ucapan di rentang ini');
    }

    void i;
    if (notes.length > 0) (c as any).peringatan = notes;
  }
}

/** Stable key for caching one chunk's answer. */
export function chunkCacheKey(parts: {
  model: string;
  prompt: string;
  vision: boolean;
  audio: boolean;
  start: number;
  end: number;
}): string {
  return [
    parts.model,
    parts.vision ? 'v1' : 'v0',
    parts.audio ? 'a1' : 'a0',
    parts.start.toFixed(1),
    parts.end.toFixed(1),
    parts.prompt.length,
    parts.prompt.slice(0, 64),
    parts.prompt.slice(-64),
  ].join('|');
}

const round1 = (n: number) => Number(n.toFixed(1));
const round2 = (n: number) => Number(n.toFixed(2));
