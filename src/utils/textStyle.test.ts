import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assColor,
  escapeAssText,
  resolveTextStyle,
  segmentsToAss,
} from './textStyle.ts';
import type { TranscriptSegment } from '../types/studio.ts';

const subtitleConfig = {
  enabled: true,
  style: 'kalimat' as const,
  pos: 'bawah' as const,
  useTranslation: false,
  highlightColor: '#facc15',
};

function seg(overrides: Partial<TranscriptSegment> = {}): TranscriptSegment {
  return { id: 'a', start: 0, end: 2, text: 'Halo dunia', ...overrides };
}

test('textStyle: resolveTextStyle falls back to the project defaults', () => {
  const look = resolveTextStyle(undefined, 'atas');
  assert.equal(look.fontFamily, 'poppins');
  assert.equal(look.color, '#ffffff');
  assert.equal(look.bold, true);
  assert.equal(look.italic, false);
  assert.equal(look.background, true);
  assert.equal(look.x, 0.5);
  assert.ok(Math.abs(look.y - 0.14) < 1e-9);
  assert.ok(Math.abs(look.size - 0.056) < 1e-9);
});

test('textStyle: resolveTextStyle keeps overrides and clamps to the frame', () => {
  const look = resolveTextStyle(
    {
      fontFamily: 'bebas',
      size: 0.9,
      color: '#FFCC00',
      bold: false,
      italic: true,
      background: false,
      x: 1.4,
      y: -0.2,
    },
    'bawah'
  );
  assert.equal(look.fontFamily, 'bebas');
  assert.equal(look.color, '#ffcc00');
  assert.equal(look.bold, false);
  assert.equal(look.italic, true);
  assert.equal(look.background, false);
  assert.equal(look.x, 0.98);
  assert.equal(look.y, 0.02);
  assert.equal(look.size, 0.16);
});

test('textStyle: invalid colours fall back to white instead of reaching the renderer', () => {
  assert.equal(resolveTextStyle({ color: 'red' }).color, '#ffffff');
  assert.equal(assColor('red'), '&H00FFFFFF&');
  assert.equal(assColor('#ffcc00'), '&H0000CCFF&');
});

test('textStyle: ASS text escapes override braces and newlines', () => {
  assert.equal(escapeAssText('a {b}\nc'), 'a \\{b\\}\\Nc');
});

test('textStyle: segmentsToAss writes per-line font, size, colour and position', () => {
  const output = segmentsToAss(
    [
      seg({
        start: 1.5,
        end: 3,
        style: {
          fontFamily: 'bebas',
          size: 0.056,
          color: '#ffcc00',
          bold: false,
          italic: true,
          background: false,
          x: 0.5,
          y: 0.85,
        },
      }),
      seg({ id: 'b', text: '   ' }),
    ],
    { width: 1080, height: 1920, subtitleConfig }
  );

  assert.match(output, /PlayResX: 1080/);
  assert.match(output, /PlayResY: 1920/);
  assert.match(output, /Dialogue: 0,0:00:01\.50,0:00:03\.00,Plain,/);
  assert.ok(output.includes('\\pos(540,1632)'));
  assert.ok(output.includes('\\fnBebas Neue'));
  assert.ok(output.includes('\\fs108'));
  assert.ok(output.includes('\\c&H0000CCFF&'));
  assert.ok(output.includes('\\b0'));
  assert.ok(output.includes('\\i1'));
  assert.ok(output.includes('Halo dunia'));
  // The empty line is skipped entirely.
  assert.equal(output.match(/^Dialogue:/gm)?.length, 1);
});

test('textStyle: segmentsToAss prefers translated text and returns empty without lines', () => {
  const output = segmentsToAss([seg({ translatedText: 'Hello world' })], {
    width: 720,
    height: 1280,
    useTranslation: true,
    subtitleConfig,
  });
  assert.ok(output.includes('Hello world'));

  assert.equal(segmentsToAss([seg({ text: '' })], { width: 720, height: 1280 }), '');
});
