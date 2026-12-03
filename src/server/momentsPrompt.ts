/**
 * Category-aware prompt construction for moment selection.
 *
 * Ported from the `klipai` project (clipper.py: VIDEO_CATEGORIES, CATEGORY_HINTS,
 * _klipper_rubric_text, make_prompt, _compact_timeline_lines). The category was
 * previously passed through as a bare label, so the model got no guidance about
 * what makes a good clip for that kind of video — which is what this restores.
 *
 * Not ported: klipai's audio/scene-signal auto-detection (_is_music_context uses
 * speech ratio, audio activity and scene rate). This app does not extract those
 * signals, so auto-detection here is keyword-based only.
 */

export const VIDEO_CATEGORIES = {
  auto: 'Otomatis (deteksi dari video)',
  podcast: 'Podcast / Wawancara / Talkshow',
  edukasi: 'Edukasi / Tutorial / Presentasi',
  ceramah: 'Ceramah / Dakwah / Motivasi',
  opini: 'Berita / Politik / Opini',
  game: 'Gaming / Live Streamer',
  musik: 'Musik / Lagu / Lirik',
  hiburan: 'Vlog / Komedi / Reaksi',
} as const;

export type VideoCategoryId = keyof typeof VIDEO_CATEGORIES;

/** Per-category curation guidance, verbatim from klipai's CATEGORY_HINTS. */
export const CATEGORY_HINTS: Partial<Record<VideoCategoryId, string>> = {
  podcast:
    '- MODE PODCAST: utamakan pernyataan tajam, cerita personal, perdebatan seru, atau tanya-jawab yang tuntas; sertakan pemantik/pertanyaan singkat di awal jika perlu agar jawaban tidak menggantung.',
  edukasi:
    '- MODE EDUKASI: utamakan 1 tips, konsep, atau koreksi mitos yang tuntas dan langsung bisa dipraktikkan tanpa mengharuskan penonton menonton materi sebelumnya.',
  ceramah:
    '- MODE CERAMAH/MOTIVASI: utamakan kisah menyentuh, analogi kuat, pesan inti yang mengena, dan tanya-jawab penting; hormati jeda retoris pembicara sebelum memotong akhir klip.',
  opini:
    '- MODE OPINI/BERITA: utamakan argumen paling tajam, fakta/data mengejutkan, atau poin utama isu yang jelas konteksnya tanpa memelintir maksud pembicara.',
  hiburan:
    '- MODE HIBURAN/VLOG: utamakan momen lucu, reaksi spontan ekspresif, kejutan/twist tak terduga, dan situasi relatable dengan payoff jelas.',
  game:
    '- MODE GAME: utamakan kombinasi aksi di layar + reaksi suara streamer; sertakan 3-8 dtk situasi taruhan sebelum aksi & 2-3 dtk setelah dampak; hindari jalan/looting/loading kosong; tipe tambahan: clutch, multikill, comeback, fail, jumpscare, reaksi, kemenangan.',
};

const GAME_HINTS = [
  'gameplay', 'mabar', 'clutch', 'rank', 'ranked', 'mobile legends', 'mlbb',
  'valorant', 'pubg', 'free fire', 'minecraft', 'roblox', 'genshin', 'dota',
  'elden ring', 'gta', 'fifa', 'efootball', 'turnamen', 'esports', 'streamer',
  'boss', 'kill', 'respawn', 'loadout', 'skin', 'gacha',
];

const MUSIC_HINTS = [
  'official audio', 'official music', 'music video', 'lyric', 'lyrics', 'lirik',
  'karaoke', 'cover', 'lagu', 'song', 'remix', 'ost', 'soundtrack',
  'acoustic', 'akustik', 'live session', 'feat.', 'ft.',
];

export const SPEECH_RUBRIC = [
  'PANDUAN KURASI KLIP:',
  '- Kualitas > jumlah: pilih hanya momen yang benar-benar kuat. Jika tidak ada yang layak, kembalikan [].',
  '- 8 tipe momen: hook, cerita, insight, opini, humor, emosi, twist, demo.',
  '- Rubrik skor 1-10: hook 3 detik pertama (0-3) + bisa berdiri sendiri tanpa menonton video penuh (0-3) + energi/emosi suara (0-2) + nilai atau hiburan (0-2). Jika "berdiri sendiri" bernilai 0, buang momen itu.',
  "- Titik potong: mulai tepat di awal kalimat hook; HINDARI kata pembuka lemah ('jadi', 'nah', 'eh', 'oke', 'dan', 'tapi', 'terus', 'makanya', 'anu'); akhiri tuntas dengan jeda napas ~0.5 detik. Jangan memotong yang membalikkan makna pembicara.",
  '- Paket konten: hook (teks layar <=8 kata, spesifik, hindari clickbait kosong seperti "Wajib nonton!"), title (<=60 karakter), caption (1-3 baris natural + 3-6 hashtag relevan di baris terakhir).',
  "- Kejujuran bukti: hanya sebut sinyal audio/visual yang benar-benar terlihat atau terdengar; tandai di 'risiko' jika ada topik sensitif, musik berhak cipta, sponsor, data pribadi, atau spoiler.",
].join('\n');

export const MUSIC_RUBRIC = [
  'PANDUAN KURASI VIDEO LAGU / MUSIK:',
  '- Konten ini dikategorikan sebagai lagu/musik/lirik. JANGAN mengembalikan [] hanya karena tidak ada dialog bicara atau transkrip tidak lengkap.',
  '- Fokus pilih bagian lagu terbaik untuk klip pendek: Reff/Chorus, Pre-Chorus menuju Reff, Bridge/klimaks vokal, atau hook melodi yang paling mudah diingat.',
  '- Tipe momen yang disarankan: reff, chorus, pre-chorus, bridge, klimaks, intro, emosi.',
  '- Titik potong: mulai tepat di awal baris/ketukan frasa lagu dan akhiri tuntas di akhir baris atau jeda musik (~0.5 detik).',
  '- Paket konten: hook (teks layar <=8 kata, misal potongan lirik paling kena), title (<=60 karakter), caption (1-3 baris + 3-6 hashtag musik/lagu relevan).',
  "- Tandai di 'risiko' jika berpotensi terkena hak cipta musik.",
].join('\n');

export function normalizeCategory(category: unknown): VideoCategoryId {
  const c = String(category ?? 'auto').trim().toLowerCase();
  return (c in VIDEO_CATEGORIES ? c : 'auto') as VideoCategoryId;
}

function sampleText(title: string, texts: string[]): string {
  return `${title} ${texts.slice(0, 25).join(' ')}`.toLowerCase();
}

/** Explicit category wins; otherwise fall back to keyword detection. */
export function isGameContext(category: unknown, title: string, texts: string[]): boolean {
  const cat = normalizeCategory(category);
  if (cat === 'game') return true;
  if (cat !== 'auto') return false;
  const sample = sampleText(title, texts);
  return GAME_HINTS.some((k) => sample.includes(k));
}

/** Explicit category wins; otherwise fall back to keyword detection. */
export function isMusicContext(category: unknown, title: string, texts: string[]): boolean {
  const cat = normalizeCategory(category);
  if (cat === 'musik') return true;
  if (cat !== 'auto') return false;
  const lowTitle = title.toLowerCase();
  if (GAME_HINTS.some((k) => lowTitle.includes(k))) return false;
  if (MUSIC_HINTS.some((k) => lowTitle.includes(k))) return true;
  const sample = texts.slice(0, 25).join(' ').toLowerCase();
  return MUSIC_HINTS.some((k) => sample.includes(k));
}

export interface PromptSegment {
  start: number;
  end: number;
  text: string;
}

/**
 * Merges very close consecutive segments to save prompt tokens, without losing
 * any timestamp information (klipai's _compact_timeline_lines).
 */
export function compactTimelineLines(
  segments: PromptSegment[],
  peaks: Array<{ t: number }> = []
): string {
  const merged: Array<{ start: number; end: number; text: string }> = [];

  for (const seg of segments) {
    const text = String(seg.text ?? '').trim();
    if (!text) continue;

    // Synthetic markers ("(musik / tanpa dialog ...)") are never merged into
    // neighbouring speech.
    const isSynth = text.startsWith('(');
    const prev = merged[merged.length - 1];

    const closeEnough =
      prev &&
      !isSynth &&
      !prev.text.startsWith('(') &&
      seg.start - prev.end <= 0.45 &&
      seg.end - prev.start <= 14.0 &&
      prev.text.length + 1 + text.length <= 220;

    if (closeEnough) {
      prev.end = seg.end;
      prev.text += ` ${text}`;
    } else {
      merged.push({ start: seg.start, end: seg.end, text });
    }
  }

  return merged
    .map((m) => {
      // klipai flags lines that sit on an audio peak so the model can see where
      // the energy is without extra tokens.
      const loud = peaks.some((pk) => m.start - 1.0 <= pk.t && pk.t <= m.end + 1.0);
      return `[${m.start.toFixed(1)}-${m.end.toFixed(1)}]${loud ? ' [PUNCAK]' : ''} ${m.text}`;
    })
    .join('\n');
}

export interface MomentsPromptInput {
  segments: PromptSegment[];
  duration: number;
  count: number;
  minSeconds: number;
  maxSeconds: number;
  minScore?: number;
  category?: unknown;
  title?: string;
  customInstruction?: string;
  /** Chunk window in seconds, so the model knows it is seeing a slice. */
  chunkStart?: number;
  chunkEnd?: number;
  audioPeaks?: Array<{ t: number; db: number }>;
  sceneChanges?: number[];
  hasFrames?: boolean;
  hasAudio?: boolean;
}

export function buildMomentsPrompt(input: MomentsPromptInput): string {
  const { segments, duration, count, minSeconds, maxSeconds } = input;
  const cat = normalizeCategory(input.category);
  const title = String(input.title ?? '').trim();
  const texts = segments.map((s) => String(s.text ?? ''));

  const isMusic = isMusicContext(cat, title, texts);
  const isGame = isGameContext(cat, title, texts);
  const minScore = Math.round(Number(input.minScore) || 6);

  const catNote = cat !== 'auto' ? `\nKATEGORI VIDEO: ${VIDEO_CATEGORIES[cat]}` : '';
  const titleNote = title ? `\nJUDUL VIDEO: ${title}` : '';
  const extra = String(input.customInstruction ?? '').trim();
  const extraNote = extra ? `\nATURAN TAMBAHAN PENGGUNA: ${extra}` : '';

  const goalLine = isMusic
    ? `Pilih maksimal ${count} bagian lagu terbaik (skor ${minScore}-10) untuk dijadikan klip pendek (Reff/Chorus, Pre-Chorus menuju Reff, Bridge, atau klimaks lagu).\n` +
      `Tiap klip berdurasi ${minSeconds}-${maxSeconds} detik. PENTING: mulai tepat di awal baris/bait baru dan TUNGGU sampai baris lirik/frasa melodi benar-benar selesai/berjeda sebelum mengakhiri klip — jangan memotong di tengah kata atau nyanyian.`
    : `Pilih maksimal ${count} momen terbaik (skor ${minScore}-10) yang punya hook kuat di 3 detik pertama, bisa berdiri sendiri tanpa menonton video penuh, dan punya payoff tuntas.\n` +
      `Tiap klip berdurasi ${minSeconds}-${maxSeconds} detik. PENTING: mulai tepat di awal kalimat pembuka dan TUNGGU pembicara selesai berbicara tuntas (hingga jeda napas ~0.5 detik) — jangan memotong saat orang masih berbicara.`;

  // Rubric order mirrors klipai: music replaces the speech rubric entirely,
  // otherwise the general rubric plus the category hint.
  const rubricParts = [isMusic ? MUSIC_RUBRIC : SPEECH_RUBRIC];
  const hintKey: VideoCategoryId = isGame ? 'game' : cat;
  const hint = CATEGORY_HINTS[hintKey];
  if (hint && !isMusic) rubricParts.push(hint);

  const exampleTipe = isMusic ? 'reff' : 'cerita';

  // Signals block (klipai: the SINYAL AUDIO & VISUAL section of make_prompt).
  const cStart = input.chunkStart ?? (segments[0]?.start ?? 0);
  const cEnd = input.chunkEnd ?? (segments[segments.length - 1]?.end ?? duration);
  const peaks = (input.audioPeaks ?? []).filter((pk) => cStart <= pk.t && pk.t <= cEnd);
  const scenes = (input.sceneChanges ?? []).filter((sc) => cStart <= sc && sc <= cEnd);

  const sigParts: string[] = [];
  if (peaks.length > 0) {
    sigParts.push(
      'Puncak energi audio: ' + peaks.slice(0, 12).map((pk) => `${pk.t.toFixed(0)}s (${pk.db} dB)`).join(', ')
    );
  }
  if (scenes.length > 0) {
    sigParts.push('Pergantian adegan visual: ' + scenes.slice(0, 20).map((sc) => `${sc.toFixed(1)}s`).join(', '));
  }
  const sigText = sigParts.length > 0 ? `\nSINYAL AUDIO & VISUAL:\n${sigParts.join('\n')}` : '';

  // Media note mirrors klipai's wording: tell the model exactly what it received.
  let mediaNote = '';
  if (input.hasFrames && input.hasAudio) {
    mediaNote =
      '\nBersama prompt ini dilampirkan potongan audio dan beberapa frame visual ber-timestamp. Gunakan kombinasi dialog, ekspresi/aksi visual, dan dinamika suara untuk memilih momen terbaik.';
  } else if (input.hasAudio) {
    mediaNote =
      '\nBersama prompt ini dilampirkan potongan audio dari bagian video ini. Dengarkan dinamika vokal, lirik, melodi, dan musik untuk memilih momen terbaik.';
  } else if (input.hasFrames) {
    mediaNote =
      '\nBersama prompt ini dilampirkan beberapa frame visual ber-timestamp. Gunakan kombinasi dialog dan ekspresi/aksi visual untuk memilih momen terbaik.';
  }

  return (
    `Kamu editor video short-form (TikTok/Reels/Shorts). Di bawah ini data bagian video (${cStart.toFixed(1)}-${cEnd.toFixed(1)} detik).${catNote}${titleNote}${mediaNote}\n` +
    `${goalLine}\n` +
    `${rubricParts.filter(Boolean).join('\n')}${extraNote}${sigText}\n\n` +
    `Jawab HANYA dengan JSON array valid, tanpa teks lain dan tanpa blok markdown, dengan format:\n` +
    `[{"start": 12.5, "end": 55.0, "title": "judul <=60 karakter", "caption": "caption 1-3 baris + 3-6 hashtag di baris terakhir", "score": 8, "tipe": "${exampleTipe}", "hook": "teks layar <=8 kata", "alasan": "1 kalimat alasan pemilihan", "fokus_x": 0.5, "crop": "tengah"}]\n` +
    `"fokus_x" = 0.0 (kiri) sampai 1.0 (kanan) posisi subjek utama di layar; "crop" = "tengah" / "kiri" / "kanan". Tulis hook, title, dan caption dalam bahasa yang sama dengan video.\n\n` +
    `TIMELINE / TRANSKRIP:\n${compactTimelineLines(segments, peaks)}`
  );
}
