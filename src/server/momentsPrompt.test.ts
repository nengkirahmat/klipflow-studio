import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMomentsPrompt,
  compactTimelineLines,
  isGameContext,
  isMusicContext,
  normalizeCategory,
} from './momentsPrompt.ts';

const speechSegments = [
  { start: 0.2, end: 4.5, text: 'Tiga detik pertama menentukan apakah penonton bertahan.' },
  { start: 4.8, end: 9.8, text: 'Crop fokus dan subtitle dinamis menaikkan retensi.' },
];

test('normalizeCategory: keeps known categories and falls back to auto', () => {
  assert.equal(normalizeCategory('podcast'), 'podcast');
  assert.equal(normalizeCategory('MUSIK'), 'musik');
  assert.equal(normalizeCategory('  game  '), 'game');
  assert.equal(normalizeCategory('tidak-dikenal'), 'auto');
  assert.equal(normalizeCategory(''), 'auto');
  assert.equal(normalizeCategory(undefined), 'auto');
});

test('isGameContext: explicit category wins over content', () => {
  assert.equal(isGameContext('game', 'Video Masak', ['resep']), true);
  assert.equal(isGameContext('edukasi', 'gameplay ranked', ['clutch']), false);
});

test('isGameContext: auto detects from title and transcript', () => {
  assert.equal(isGameContext('auto', 'Mobile Legends Ranked', []), true);
  assert.equal(isGameContext('auto', 'Podcast Bisnis', ['clutch', 'mabar']), true);
  assert.equal(isGameContext('auto', 'Podcast Bisnis', ['omzet naik']), false);
});

test('isMusicContext: explicit category wins', () => {
  assert.equal(isMusicContext('musik', '', []), true);
  assert.equal(isMusicContext('podcast', 'Official Music Video', []), false);
});

test('isMusicContext: auto detects from the title, and game titles win', () => {
  assert.equal(isMusicContext('auto', 'Official Music Video', []), true);
  assert.equal(isMusicContext('auto', 'Lagu Cover Akustik', []), true);
  assert.equal(isMusicContext('auto', 'Gameplay Valorant', []), false);
  assert.equal(isMusicContext('auto', 'Podcast Bisnis', ['omzet naik']), false);
});

test('compactTimelineLines: merges close segments and keeps distant ones apart', () => {
  const lines = compactTimelineLines([
    { start: 0, end: 4, text: 'Bagian satu.' },
    { start: 4.3, end: 8, text: 'Sambungan dekat.' },
    { start: 30, end: 34, text: 'Jauh sekali.' },
  ]);
  assert.equal(
    lines,
    '[0.0-8.0] Bagian satu. Sambungan dekat.\n[30.0-34.0] Jauh sekali.'
  );
});

test('compactTimelineLines: drops empty segments', () => {
  assert.equal(compactTimelineLines([{ start: 0, end: 1, text: '   ' }]), '');
});

test('buildMomentsPrompt: carries the category label and its hint', () => {
  const prompt = buildMomentsPrompt({
    segments: speechSegments,
    duration: 16,
    count: 3,
    minSeconds: 5,
    maxSeconds: 60,
    category: 'edukasi',
  });

  assert.match(prompt, /KATEGORI VIDEO: Edukasi \/ Tutorial \/ Presentasi/);
  assert.match(prompt, /MODE EDUKASI/);
  assert.match(prompt, /PANDUAN KURASI KLIP/);
  assert.match(prompt, /TIMELINE \/ TRANSKRIP:/);
});

test('buildMomentsPrompt: no category hint when the category is auto', () => {
  const prompt = buildMomentsPrompt({
    segments: speechSegments,
    duration: 16,
    count: 3,
    minSeconds: 5,
    maxSeconds: 60,
    category: 'auto',
  });

  assert.doesNotMatch(prompt, /KATEGORI VIDEO:/);
  assert.doesNotMatch(prompt, /MODE /);
});

test('buildMomentsPrompt: music mode swaps the rubric and the example type', () => {
  const prompt = buildMomentsPrompt({
    segments: speechSegments,
    duration: 200,
    count: 2,
    minSeconds: 15,
    maxSeconds: 60,
    category: 'musik',
  });

  assert.match(prompt, /PANDUAN KURASI VIDEO LAGU/);
  assert.match(prompt, /"tipe": "reff"/);
  assert.doesNotMatch(prompt, /PANDUAN KURASI KLIP:/, 'the speech rubric must be replaced, not stacked');
});

test('buildMomentsPrompt: game mode adds its hint and moment types', () => {
  const prompt = buildMomentsPrompt({
    segments: speechSegments,
    duration: 300,
    count: 4,
    minSeconds: 10,
    maxSeconds: 45,
    category: 'game',
  });

  assert.match(prompt, /MODE GAME/);
  assert.match(prompt, /clutch, multikill, comeback/);
});

test('buildMomentsPrompt: honours minScore, the title and custom rules', () => {
  const prompt = buildMomentsPrompt({
    segments: speechSegments,
    duration: 16,
    count: 2,
    minSeconds: 5,
    maxSeconds: 30,
    minScore: 8,
    category: 'auto',
    title: 'Talkshow Ep. 12',
    customInstruction: 'Hindari momen yang menyebut nama klien.',
  });

  assert.match(prompt, /skor 8-10/);
  assert.match(prompt, /JUDUL VIDEO: Talkshow Ep\. 12/);
  assert.match(prompt, /ATURAN TAMBAHAN PENGGUNA: Hindari momen yang menyebut nama klien\./);
});

test('buildMomentsPrompt: asks for bare JSON, with the transcript inlined', () => {
  const prompt = buildMomentsPrompt({
    segments: speechSegments,
    duration: 16,
    count: 2,
    minSeconds: 5,
    maxSeconds: 30,
  });

  assert.match(prompt, /Jawab HANYA dengan JSON array valid, tanpa teks lain dan tanpa blok markdown/);
  // The two segments are 0.3s apart, so compactTimelineLines merges them into one
  // line — that merging is asserted on its own above; here it proves the merged
  // transcript actually reaches the prompt.
  assert.match(prompt, /\[0\.2-9\.8\] Tiga detik pertama menentukan apakah penonton bertahan\. Crop fokus dan subtitle dinamis menaikkan retensi\./);
  assert.doesNotMatch(prompt, /"segments":/, 'the transcript is inlined as timeline lines, not raw JSON');
});
