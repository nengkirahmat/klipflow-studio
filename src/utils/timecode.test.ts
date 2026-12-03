import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatClock,
  formatSrtTime,
  formatTimecode,
  getActiveSubtitleState,
  groupWordsForSubtitle,
  parseTimeInput,
  segmentsToSrt,
  segmentsToVtt,
  snapClipBounds,
} from './timecode.ts';
import type { TranscriptSegment } from '../types/studio';

test('formatClock and parseTimeInput handle MM:SS and HH:MM:SS accurately', () => {
  assert.equal(formatClock(0), '00:00');
  assert.equal(formatClock(65), '01:05');
  assert.equal(formatClock(3661), '01:01:01');
  assert.equal(formatTimecode(12.34), '00:12.34');
  assert.equal(parseTimeInput('02:15'), 135);
  assert.equal(parseTimeInput('01:01:01'), 3661);
  assert.equal(parseTimeInput('42.5'), 42.5);
});

test('SRT and VTT formatting preserves timestamps and prefers translation when enabled', () => {
  assert.equal(formatSrtTime(3.25), '00:00:03,250');
  const segs: TranscriptSegment[] = [
    { id: '1', start: 0, end: 2.5, text: 'Halo semuanya', translatedText: 'Hello everyone' },
    { id: '2', start: 2.6, end: 5.0, text: 'Selamat datang di Klip AI' },
  ];

  const srtOrig = segmentsToSrt(segs, false);
  assert.match(srtOrig, /00:00:00,000 --> 00:00:02,500/);
  assert.match(srtOrig, /Halo semuanya/);

  const vttTranslated = segmentsToVtt(segs, true);
  assert.match(vttTranslated, /^WEBVTT/);
  assert.match(vttTranslated, /00:00:00\.000 --> 00:00:02\.500/);
  assert.match(vttTranslated, /Hello everyone/);
  assert.match(vttTranslated, /Selamat datang di Klip AI/);
});

test('groupWordsForSubtitle and getActiveSubtitleState highlight active word in dinamis mode', () => {
  const segs: TranscriptSegment[] = [
    {
      id: 's1',
      start: 1,
      end: 5,
      text: 'Tips editing video cepat dengan AI',
      words: [
        { start: 1.0, end: 1.5, word: 'Tips' },
        { start: 1.5, end: 2.2, word: 'editing' },
        { start: 2.2, end: 2.9, word: 'video' },
        { start: 2.9, end: 3.5, word: 'cepat' },
        { start: 3.5, end: 4.1, word: 'dengan' },
        { start: 4.1, end: 4.9, word: 'AI' },
      ],
    },
  ];

  const groups = groupWordsForSubtitle(segs[0].words!, 4, 24);
  assert.equal(groups.length, 2);

  const active = getActiveSubtitleState(segs, 2.5, 'dinamis');
  assert.ok(active);
  assert.equal(active.words[active.activeWordIndex].word, 'video');

  const sentence = getActiveSubtitleState(segs, 2.5, 'kalimat');
  assert.ok(sentence);
  assert.equal(sentence.activeWordIndex, -1);
  assert.equal(sentence.fullText, 'Tips editing video cepat dengan AI');
});

test('snapClipBounds avoids weak opener and finishes complete sentence', () => {
  const segs: TranscriptSegment[] = [
    { id: '1', start: 0, end: 2, text: 'Jadi begini ceritanya' },
    { id: '2', start: 2.2, end: 12, text: 'Rahasia terbesar membuat konten viral ada di tiga detik pertama.' },
    { id: '3', start: 12.6, end: 24, text: 'Pastikan audio jernih dan subtitle terbaca jelas.' },
  ];

  const snapped = snapClipBounds({ start: 0.4, end: 22.0 }, segs, 10, 60, 30, 0.3);
  assert.ok(snapped.start >= 2.0, `Expected start >= 2.0 to skip weak opener, got ${snapped.start}`);
  assert.ok(snapped.end >= 24.0, `Expected end >= 24.0 to wait for sentence end, got ${snapped.end}`);
});
