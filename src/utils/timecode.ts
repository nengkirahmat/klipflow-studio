import type { TranscriptSegment, TranscriptWord } from '../types/studio';

export const WEAK_OPENERS = new Set([
  'dan', 'tapi', 'terus', 'makanya', 'jadi', 'nah', 'eh', 'oke', 'ok', 'anu',
  'karena', 'soalnya', 'berarti', 'lalu', 'kemudian', 'sedangkan', 'tetapi',
  'and', 'but', 'so', 'well', 'um', 'uh',
]);

export const TRANSLATE_LANGS: Record<string, string> = {
  id: 'Indonesia',
  en: 'Inggris',
  ms: 'Melayu',
  jv: 'Jawa',
  su: 'Sunda',
  ja: 'Jepang',
  ko: 'Korea',
  zh: 'Mandarin',
  ar: 'Arab',
  es: 'Spanyol',
  fr: 'Prancis',
  de: 'Jerman',
  th: 'Thailand',
  vi: 'Vietnam',
};

export function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCs = Math.round(safe * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function parseTimeInput(value: string | number): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  }
  const clean = value.trim();
  if (!clean) return 0;
  if (/^\d+(\.\d+)?$/.test(clean)) {
    return Math.max(0, parseFloat(clean));
  }
  const parts = clean.split(':').map((p) => parseFloat(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

export function formatSrtTime(seconds: number): string {
  const msTotal = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(msTotal / 3600000);
  const m = Math.floor((msTotal % 3600000) / 60000);
  const s = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function formatVttTime(seconds: number): string {
  return formatSrtTime(seconds).replace(',', '.');
}

export function segmentsToSrt(segments: TranscriptSegment[], useTranslation = false): string {
  const lines: string[] = [];
  let idx = 1;
  for (const seg of segments) {
    const text = (useTranslation && seg.translatedText ? seg.translatedText : seg.text).trim();
    if (!text || seg.end <= seg.start) continue;
    lines.push(`${idx}\n${formatSrtTime(seg.start)} --> ${formatSrtTime(seg.end)}\n${text}\n`);
    idx += 1;
  }
  return lines.join('\n');
}

export function segmentsToVtt(segments: TranscriptSegment[], useTranslation = false): string {
  const lines: string[] = ['WEBVTT', ''];
  let idx = 1;
  for (const seg of segments) {
    const text = (useTranslation && seg.translatedText ? seg.translatedText : seg.text).trim();
    if (!text || seg.end <= seg.start) continue;
    lines.push(`${idx}\n${formatVttTime(seg.start)} --> ${formatVttTime(seg.end)}\n${text}\n`);
    idx += 1;
  }
  return lines.join('\n');
}

export function extractWordsFromSegment(seg: TranscriptSegment, useTranslation = false): TranscriptWord[] {
  const activeText = (useTranslation && seg.translatedText ? seg.translatedText : seg.text).trim();
  if (!activeText || seg.end <= seg.start) return [];

  if (!useTranslation && seg.words && seg.words.length > 0) {
    return seg.words.filter((w) => w.word.trim() && w.end > w.start);
  }

  const parts = activeText.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return [];
  const step = (seg.end - seg.start) / parts.length;
  return parts.map((word, idx) => ({
    start: Number((seg.start + idx * step).toFixed(2)),
    end: Number((seg.start + (idx + 1) * step).toFixed(2)),
    word,
  }));
}

export function groupWordsForSubtitle(
  words: TranscriptWord[],
  maxWords = 4,
  maxChars = 24
): TranscriptWord[][] {
  const groups: TranscriptWord[][] = [];
  let cur: TranscriptWord[] = [];
  let curLen = 0;

  for (const w of words) {
    const wLen = w.word.length;
    if (cur.length > 0 && (cur.length >= maxWords || curLen + 1 + wLen > maxChars)) {
      groups.push(cur);
      cur = [];
      curLen = 0;
    }
    cur.push(w);
    curLen += wLen + (curLen > 0 ? 1 : 0);
    if (cur.length >= 2 && /[.!?,;:]$/.test(w.word)) {
      groups.push(cur);
      cur = [];
      curLen = 0;
    }
  }
  if (cur.length > 0) groups.push(cur);
  return groups;
}

export interface ActiveSubtitleState {
  words: TranscriptWord[];
  activeWordIndex: number;
  fullText: string;
}

export function getActiveSubtitleState(
  segments: TranscriptSegment[],
  time: number,
  style: 'dinamis' | 'kalimat',
  useTranslation = false
): ActiveSubtitleState | null {
  const activeSeg = segments.find((s) => time >= s.start && time <= s.end);
  if (!activeSeg) return null;

  const words = extractWordsFromSegment(activeSeg, useTranslation);
  if (words.length === 0) return null;

  if (style === 'kalimat') {
    return {
      words,
      activeWordIndex: -1,
      fullText: words.map((w) => w.word).join(' '),
    };
  }

  const groups = groupWordsForSubtitle(words, 4, 24);
  for (const grp of groups) {
    const grpStart = grp[0].start;
    const grpEnd = grp[grp.length - 1].end;
    if (time >= grpStart - 0.05 && time <= grpEnd + 0.08) {
      let activeIdx = grp.findIndex((w) => time >= w.start && time <= w.end);
      if (activeIdx === -1) {
        activeIdx = grp.findIndex((w) => w.start > time);
        activeIdx = activeIdx === -1 ? grp.length - 1 : Math.max(0, activeIdx - 1);
      }
      return {
        words: grp,
        activeWordIndex: activeIdx,
        fullText: grp.map((w) => w.word).join(' '),
      };
    }
  }

  return {
    words: groups[0],
    activeWordIndex: 0,
    fullText: groups[0].map((w) => w.word).join(' '),
  };
}

export function snapClipBounds(
  clip: { start: number; end: number },
  segments: TranscriptSegment[],
  minSec: number,
  maxSec: number,
  videoEnd: number,
  tailPause = 0.3
): { start: number; end: number } {
  let s = Math.max(0, clip.start);
  let e = Math.min(videoEnd, clip.end);

  if (!segments || segments.length === 0) {
    return {
      start: Number(s.toFixed(2)),
      end: Number(Math.min(e, s + maxSec).toFixed(2)),
    };
  }

  const midStartIdx = segments.findIndex((seg) => seg.start + 0.35 < s && s < seg.end - 0.1);
  if (midStartIdx !== -1) {
    const seg = segments[midStartIdx];
    const firstWord = (seg.text.trim().split(/\s+/)[0] || '').toLowerCase().replace(/[^a-z']/g, '');
    const isWeak = WEAK_OPENERS.has(firstWord);
    const prevEnd = midStartIdx > 0 ? segments[midStartIdx - 1].end + 0.05 : 0;
    if (
      isWeak &&
      midStartIdx + 1 < segments.length &&
      segments[midStartIdx + 1].start - seg.start <= 3.5 &&
      e - segments[midStartIdx + 1].start >= minSec * 0.6
    ) {
      s = Math.max(seg.end + 0.05, segments[midStartIdx + 1].start - 0.12);
    } else if (!isWeak && e - seg.start <= maxSec && s - seg.start <= 6) {
      s = Math.max(prevEnd, seg.start - 0.12);
    } else if (
      midStartIdx + 1 < segments.length &&
      e - segments[midStartIdx + 1].start >= minSec * 0.6
    ) {
      s = Math.max(seg.end + 0.05, segments[midStartIdx + 1].start - 0.12);
    }
  } else {
    const nearStart = segments
      .map((seg, idx) => ({ seg, idx }))
      .filter(({ seg }) => Math.abs(seg.start - s) <= 2);
    if (nearStart.length > 0) {
      let best = nearStart.reduce((a, b) =>
        Math.abs(a.seg.start - s) <= Math.abs(b.seg.start - s) ? a : b
      );
      const firstWord = (best.seg.text.trim().split(/\s+/)[0] || '').toLowerCase().replace(/[^a-z']/g, '');
      if (WEAK_OPENERS.has(firstWord) && best.idx + 1 < segments.length) {
        const nxt = segments[best.idx + 1];
        if (nxt.start - best.seg.start <= 3.5 && e - nxt.start >= minSec * 0.6) {
          best = { seg: nxt, idx: best.idx + 1 };
        }
      }
      if (e - best.seg.start >= minSec * 0.6) {
        const prevEnd = best.idx > 0 ? segments[best.idx - 1].end + 0.05 : 0;
        s = Math.max(prevEnd, best.seg.start - 0.12);
      }
    }
  }

  const midEndIdx = segments.findIndex((seg) => seg.start + 0.25 < e && e < seg.end - 0.1);
  if (midEndIdx !== -1) {
    const seg = segments[midEndIdx];
    if (seg.end - s <= maxSec) {
      e = seg.end;
    } else if (midEndIdx > 0 && segments[midEndIdx - 1].end - s >= minSec * 0.6) {
      e = segments[midEndIdx - 1].end;
    } else {
      e = Math.min(videoEnd, s + maxSec);
    }
  } else if (e - s > maxSec) {
    const fitting = segments.filter((seg) => s + minSec * 0.6 <= seg.end && seg.end <= s + maxSec);
    e = fitting.length > 0 ? fitting[fitting.length - 1].end : Math.min(videoEnd, s + maxSec);
  }

  const nextStart = segments.find((seg) => seg.start >= e - 0.05)?.start;
  let tail = Math.max(0, tailPause);
  if (nextStart !== undefined) {
    const gap = nextStart - e;
    tail = gap <= 0.05 ? 0 : Math.min(tail, Math.max(0, gap - 0.05));
  }
  e = Math.min(videoEnd, s + maxSec, e + tail);

  return {
    start: Number(s.toFixed(2)),
    end: Number(Math.max(s + 0.5, e).toFixed(2)),
  };
}
