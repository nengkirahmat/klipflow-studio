import type {
  SubtitleConfig,
  TextFontFamily,
  TextStyleOverride,
  TranscriptSegment,
} from '../types/studio';

/**
 * Font choices offered for text on the T1 track.
 *
 * `css` is what the preview canvas asks the browser for; `ass` is the family
 * name written into the exported ASS file, where libass resolves it through the
 * system fonts (falling back to a default sans when the family is not
 * installed). The first four are loaded as webfonts in index.html.
 */
export const TEXT_FONT_OPTIONS: Array<{
  id: TextFontFamily;
  label: string;
  css: string;
  ass: string;
}> = [
  { id: 'poppins', label: 'Poppins', css: 'Poppins, sans-serif', ass: 'Poppins' },
  {
    id: 'jakarta',
    label: 'Plus Jakarta Sans',
    css: '"Plus Jakarta Sans", sans-serif',
    ass: 'Plus Jakarta Sans',
  },
  { id: 'montserrat', label: 'Montserrat', css: 'Montserrat, sans-serif', ass: 'Montserrat' },
  { id: 'bebas', label: 'Bebas Neue', css: '"Bebas Neue", sans-serif', ass: 'Bebas Neue' },
  {
    id: 'playfair',
    label: 'Playfair Display',
    css: '"Playfair Display", serif',
    ass: 'Playfair Display',
  },
  { id: 'arial', label: 'Arial', css: 'Arial, sans-serif', ass: 'Arial' },
  { id: 'georgia', label: 'Georgia', css: 'Georgia, serif', ass: 'Georgia' },
  { id: 'impact', label: 'Impact', css: 'Impact, sans-serif', ass: 'Impact' },
  { id: 'courier', label: 'Courier New', css: '"Courier New", monospace', ass: 'Courier New' },
];

/** Matches the size subtitles have always had: ~5.6% of the short edge. */
export const DEFAULT_TEXT_SIZE = 0.056;
export const MIN_TEXT_SIZE = 0.025;
export const MAX_TEXT_SIZE = 0.16;
export const DEFAULT_TEXT_COLOR = '#ffffff';

export interface ResolvedTextStyle {
  fontFamily: TextFontFamily;
  fontCss: string;
  fontAss: string;
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  background: boolean;
  x: number;
  y: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Vertical anchor of the global subtitle position preset. */
export function defaultTextY(pos: SubtitleConfig['pos']): number {
  if (pos === 'atas') return 0.14;
  if (pos === 'tengah') return 0.5;
  return 0.85;
}

export function normalizeHexColor(value: string | undefined): string | null {
  if (!value) return null;
  const clean = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(clean)) return clean.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(clean)) {
    const [, r, g, b] = clean;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

export function fontOptionFor(id: TextFontFamily | undefined) {
  return TEXT_FONT_OPTIONS.find((font) => font.id === id) || TEXT_FONT_OPTIONS[0];
}

/**
 * Combines a line's overrides with the project defaults into one concrete look.
 *
 * Keeping this in a pure helper means the preview and the exported file agree:
 * both call it, so a missing field cannot mean "white in preview but yellow in
 * the MP4" (or vice versa).
 */
export function resolveTextStyle(
  style: TextStyleOverride | undefined,
  subtitlePos: SubtitleConfig['pos'] = 'bawah'
): ResolvedTextStyle {
  const font = fontOptionFor(style?.fontFamily);
  return {
    fontFamily: font.id,
    fontCss: font.css,
    fontAss: font.ass,
    size: clamp(
      Number.isFinite(style?.size) ? Number(style?.size) : DEFAULT_TEXT_SIZE,
      MIN_TEXT_SIZE,
      MAX_TEXT_SIZE
    ),
    color: normalizeHexColor(style?.color) || DEFAULT_TEXT_COLOR,
    bold: style?.bold ?? true,
    italic: style?.italic ?? false,
    background: style?.background ?? true,
    x: clamp(Number.isFinite(style?.x) ? Number(style?.x) : 0.5, 0.02, 0.98),
    y: clamp(
      Number.isFinite(style?.y) ? Number(style?.y) : defaultTextY(subtitlePos),
      0.02,
      0.98
    ),
  };
}

/** Converts `#rrggbb` to the BGR form ASS override tags expect. */
export function assColor(hex: string): string {
  const clean = normalizeHexColor(hex) || DEFAULT_TEXT_COLOR;
  const r = clean.slice(1, 3);
  const g = clean.slice(3, 5);
  const b = clean.slice(5, 7);
  return `&H00${b}${g}${r}&`.toUpperCase();
}

function assTime(seconds: number): string {
  const totalCs = Math.max(0, Math.round(seconds * 100));
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/** Text safe to place after the last ASS field: no override tags, real newlines. */
export function escapeAssText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[{}]/g, (ch) => (ch === '{' ? '\\{' : '\\}'))
    .replace(/\\(?![{}])/g, '\\\\')
    .replace(/\n/g, '\\N');
}

export interface AssRenderOptions {
  width: number;
  height: number;
  useTranslation?: boolean;
  subtitleConfig?: SubtitleConfig;
}

/**
 * Builds an ASS subtitle file so each line can carry its own font, size,
 * colour and position. SRT cannot express any of that, which is why the export
 * switches format once text styling exists.
 */
export function segmentsToAss(
  segments: TranscriptSegment[],
  options: AssRenderOptions
): string {
  const width = Math.max(1, Math.round(options.width));
  const height = Math.max(1, Math.round(options.height));
  const useTranslation = Boolean(options.useTranslation);
  const pos = options.subtitleConfig?.pos || 'bawah';

  const events: string[] = [];
  for (const seg of segments) {
    const text = (useTranslation && seg.translatedText ? seg.translatedText : seg.text).trim();
    if (!text || seg.end <= seg.start) continue;

    const style = resolveTextStyle(seg.style, pos);
    const fontSize = Math.max(8, Math.round(style.size * height));
    const tags = [
      '\\an5',
      `\\pos(${Math.round(style.x * width)},${Math.round(style.y * height)})`,
      `\\fn${style.fontAss}`,
      `\\fs${fontSize}`,
      `\\c${assColor(style.color)}`,
      `\\b${style.bold ? 1 : 0}`,
      `\\i${style.italic ? 1 : 0}`,
    ].join('');

    events.push(
      `Dialogue: 0,${assTime(seg.start)},${assTime(seg.end)},${
        style.background ? 'Box' : 'Plain'
      },,0,0,0,,{${tags}}${escapeAssText(text)}`
    );
  }

  if (events.length === 0) return '';

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Box,Poppins,48,&H00FFFFFF,&H000000FF,&H00000000,&H512A170F,0,0,0,0,100,100,0,0,3,8,0,5,10,10,10,1',
    'Style: Plain,Poppins,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3,0,5,10,10,10,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}
