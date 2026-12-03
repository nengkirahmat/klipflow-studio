import type { CropTransform, FilterPreset } from '../types/studio';
import {
  DEFAULT_PHOTO_TEXT,
  PHOTO_CROP_RATIOS,
  PHOTO_OUTPUT_SIZES,
  PHOTO_PRESETS,
  PHOTO_TEXT_ALIGNS,
  PHOTO_FONT_WEIGHTS,
  clampAdjustments,
  normalizePhotoState,
  type PhotoAdjustments,
  type PhotoCropRatio,
  type PhotoEditState,
  type PhotoOutputSize,
  type PhotoTextAlign,
  type PhotoTextOverlay,
} from './photoEdit.ts';

/**
 * "AI decides, tools execute": the planner half of the photo editor.
 *
 * Asking an image model to redraw a photo is the expensive, provider-specific
 * path — it needs an image endpoint, costs thousands of tokens, and can only be
 * undone by throwing the result away. Most photo requests, though, are
 * *decisions*: brighten this, warm it up, crop to 1:1, add a title, sharpen it.
 * A chat model can make those decisions perfectly well, and this app can carry
 * them out for free, deterministically, undoably, and on any provider.
 *
 * So the model returns a plan — a list of tool calls with parameters — and this
 * module validates it. Everything here is pure, because a plan that has been
 * checked by the same code that will apply it is the only way to trust a value
 * that came out of a language model.
 */

/** Tools the plan may use. Anything else is dropped. */
export const PHOTO_PLAN_TOOL_NAMES = [
  'preset',
  'adjust',
  'crop',
  'transform',
  'text',
  'output',
  'upscale',
  'remove-background',
] as const;

export type PhotoPlanToolName = (typeof PHOTO_PLAN_TOOL_NAMES)[number];

/** Tools that change the recipe, and so are undoable for free. */
export const RECIPE_TOOLS: readonly PhotoPlanToolName[] = [
  'preset',
  'adjust',
  'crop',
  'transform',
  'text',
  'output',
];

/** Tools that need an executor to run against flattened pixels. */
export const ACTION_TOOLS: readonly PhotoPlanToolName[] = ['upscale', 'remove-background'];

export interface PhotoPlanPatch {
  preset?: string;
  adjust?: Partial<PhotoAdjustments>;
  ratio?: PhotoCropRatio;
  crop?: Partial<CropTransform>;
  transform?: {
    rotate90Delta?: number;
    fineRotate?: number;
    flipH?: boolean;
    flipV?: boolean;
  };
  text?: Partial<PhotoTextOverlay>;
  output?: { size?: PhotoOutputSize; format?: 'png' | 'jpeg' };
}

export interface PhotoPlanAction {
  tool: 'upscale' | 'remove-background';
  factor?: 2 | 4;
}

export interface PhotoPlanResult {
  /** Recipe changes, applied in one undo step. */
  patch: PhotoPlanPatch;
  /** Work that has to run on pixels. */
  actions: PhotoPlanAction[];
  /** The model's own one-line description, when it gave one. */
  summary: string;
  /** Tools that were asked for but cannot run here yet. */
  unsupported: string[];
  /** Why something was dropped or clamped — shown so the plan is not a black box. */
  notes: string[];
  error?: string;
}

const MAX_SUMMARY_CHARS = 240;

/** The schema the model is asked to fill, described in words it can follow. */
export function buildPhotoPlanPrompt(params: {
  instruction: string;
  image: { width: number; height: number };
  current: PhotoEditState;
}): string {
  const { instruction, image, current } = params;
  const presetIds = PHOTO_PRESETS.map((p) => p.id).join(', ');
  const ratioIds = PHOTO_CROP_RATIOS.map((r) => r.id).join(', ');
  const sizeIds = PHOTO_OUTPUT_SIZES.map((o) => o.id).join(', ');

  return [
    'Kamu adalah perencana penyuntingan foto. Ubah permintaan pengguna menjadi daftar pemanggilan tool.',
    'Jawab HANYA dengan JSON valid tanpa penjelasan lain, dengan bentuk:',
    '{"tools": [ ... ], "summary": "ringkasan singkat dalam Bahasa Indonesia"}',
    '',
    'Tool yang tersedia (pakai hanya yang perlu, boleh beberapa, urutkan sesuai kebutuhan):',
    `- {"tool":"preset","id":<salah satu: ${presetIds}>}  // tampilan warna siap pakai`,
    '- {"tool":"adjust","brightness":0.5-1.5,"contrast":0.5-1.5,"saturate":0-2,"warmth":-1..1,"hue":-180..180,"grayscale":0-1,"sepia":0-1,"blur":0-10,"vignette":0-1,"grain":0-1,"sharpen":0-1}  // 1 = nilai normal untuk brightness/contrast/saturate',
    `- {"tool":"crop","ratio":<salah satu: ${ratioIds}>,"zoom":1-4,"fokus_x":0-1,"fokus_y":0-1}`,
    '- {"tool":"transform","rotate90Delta":-3..3,"fineRotate":-45..45,"flipH":true|false,"flipV":true|false}',
    '- {"tool":"text","value":"teks","sizePct":2-30,"color":"#rrggbb","align":"kiri|tengah|kanan","x":0-1,"y":0-1,"uppercase":true|false,"outline":true|false}',
    `- {"tool":"output","size":<salah satu: ${sizeIds}>,"format":"jpeg"|"png"}`,
    '- {"tool":"upscale","factor":2|4}  // naikkan resolusi',
    '- {"tool":"remove-background"}  // hapus latar belakang',
    '',
    'Aturan:',
    '- Jangan mengarang tool atau parameter di luar daftar di atas.',
    '- Bila permintaan tidak bisa dilakukan tool mana pun (mis. "tambah topi", "hapus orang di belakang"), kembalikan daftar tools berisi tool yang paling dekat, atau kosong, dan jelaskan di "summary".',
    '- Untuk permintaan subjektif ("lebih estetik", "lebih cerah"), pilih nilai yang wajar, jangan ekstrem.',
    '',
    `Ukuran foto: ${Math.round(image.width)}x${Math.round(image.height)} piksel.`,
    `Kondisi edit saat ini: rasio ${current.ratio}, kecerahan ${current.adjust.brightness.toFixed(2)}, kontras ${current.adjust.contrast.toFixed(2)}, saturasi ${current.adjust.saturate.toFixed(2)}, preset ${current.adjust.preset}.`,
    '',
    `Permintaan pengguna: ${instruction}`,
  ].join('\n');
}

/** Pulls the first JSON object out of a reply that may be wrapped in prose or fences. */
export function extractJsonObject(raw: string): any | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();

  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

const clampNum = (value: unknown, min: number, max: number): number | undefined => {
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(max, Math.max(min, n));
};

/**
 * Validates and normalises a plan.
 *
 * Every value is clamped and every key whitelisted before anything is applied:
 * a language model asked for "brightness 40" or an invented tool name must
 * produce a usable edit or a clear note, never a broken recipe.
 */
export function parsePhotoPlan(rawText: string, current: PhotoEditState): PhotoPlanResult {
  const notes: string[] = [];
  const result: PhotoPlanResult = {
    patch: {},
    actions: [],
    summary: '',
    unsupported: [],
    notes,
  };

  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    result.error =
      'Balasan model bukan JSON yang bisa dibaca, jadi tidak ada yang diterapkan. Coba ulangi dengan kalimat yang lebih sederhana.';
    return result;
  }

  result.summary = String(parsed?.summary ?? '')
    .trim()
    .slice(0, MAX_SUMMARY_CHARS);

  const tools: any[] = Array.isArray(parsed?.tools) ? parsed.tools : [];
  if (tools.length === 0 && !result.summary) {
    result.error = 'Model tidak mengembalikan rencana apa pun.';
    return result;
  }

  for (const entry of tools) {
    const name = String(entry?.tool ?? '').trim() as PhotoPlanToolName;
    if (!(PHOTO_PLAN_TOOL_NAMES as readonly string[]).includes(name)) {
      notes.push(`Tool "${name || '(tanpa nama)'}" tidak dikenal, diabaikan.`);
      continue;
    }

    switch (name) {
      case 'preset': {
        const id = String(entry?.id ?? '').trim() as FilterPreset;
        if (PHOTO_PRESETS.some((p) => p.id === id)) {
          result.patch.preset = id;
        } else {
          notes.push(`Preset "${id}" tidak ada, diabaikan.`);
        }
        break;
      }
      case 'adjust': {
        const adjust: Partial<PhotoAdjustments> = {};
        const ranges: Array<[keyof PhotoAdjustments, number, number]> = [
          ['brightness', 0.5, 1.5],
          ['contrast', 0.5, 1.5],
          ['saturate', 0, 2],
          ['blur', 0, 10],
          ['sepia', 0, 1],
          ['vignette', 0, 1],
          ['warmth', -1, 1],
          ['hue', -180, 180],
          ['grayscale', 0, 1],
          ['grain', 0, 1],
          ['sharpen', 0, 1],
        ];
        for (const [key, min, max] of ranges) {
          const raw = entry?.[key];
          if (raw === undefined) continue;
          const clamped = clampNum(raw, min, max);
          if (clamped === undefined) continue;
          if (clamped !== Number(raw)) notes.push(`${String(key)} disesuaikan ke batas wajar.`);
          (adjust as any)[key] = clamped;
        }
        if (Object.keys(adjust).length > 0) result.patch.adjust = adjust;
        break;
      }
      case 'crop': {
        const ratio = String(entry?.ratio ?? '').trim() as PhotoCropRatio;
        if (PHOTO_CROP_RATIOS.some((r) => r.id === ratio)) {
          result.patch.ratio = ratio;
        } else if (entry?.ratio !== undefined) {
          notes.push(`Rasio "${entry.ratio}" tidak ada, crop diabaikan.`);
        }
        const crop: Partial<CropTransform> = {};
        const zoom = clampNum(entry?.zoom, 1, 4);
        const fokusX = clampNum(entry?.fokus_x, 0, 1);
        const fokusY = clampNum(entry?.fokus_y, 0, 1);
        if (zoom !== undefined) crop.zoom = zoom;
        if (fokusX !== undefined) crop.fokus_x = fokusX;
        if (fokusY !== undefined) crop.fokus_y = fokusY;
        if (Object.keys(crop).length > 0) result.patch.crop = crop;
        break;
      }
      case 'transform': {
        const transform: NonNullable<PhotoPlanPatch['transform']> = {};
        const rotate = clampNum(entry?.rotate90Delta, -3, 3);
        const fine = clampNum(entry?.fineRotate, -45, 45);
        if (rotate !== undefined) transform.rotate90Delta = Math.round(rotate);
        if (fine !== undefined) transform.fineRotate = fine;
        if (entry?.flipH !== undefined) transform.flipH = Boolean(entry.flipH);
        if (entry?.flipV !== undefined) transform.flipV = Boolean(entry.flipV);
        if (Object.keys(transform).length > 0) result.patch.transform = transform;
        break;
      }
      case 'text': {
        const text: Partial<PhotoTextOverlay> = {};
        if (entry?.value !== undefined) text.value = String(entry.value).slice(0, 200);
        const size = clampNum(entry?.sizePct, 2, 30);
        if (size !== undefined) text.sizePct = size;
        if (typeof entry?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(entry.color)) {
          text.color = entry.color;
        }
        if ((PHOTO_TEXT_ALIGNS as readonly string[]).includes(String(entry?.align))) {
          text.align = entry.align as PhotoTextAlign;
        }
        const x = clampNum(entry?.x, 0, 1);
        const y = clampNum(entry?.y, 0, 1);
        if (x !== undefined) text.x = x;
        if (y !== undefined) text.y = y;
        if (entry?.uppercase !== undefined) text.uppercase = Boolean(entry.uppercase);
        if (entry?.outline !== undefined) text.outline = Boolean(entry.outline);
        if (Object.keys(text).length > 0) result.patch.text = text;
        break;
      }
      case 'output': {
        const output: NonNullable<PhotoPlanPatch['output']> = {};
        const size = String(entry?.size ?? '').trim() as PhotoOutputSize;
        if (PHOTO_OUTPUT_SIZES.some((o) => o.id === size)) output.size = size;
        if (entry?.format === 'png' || entry?.format === 'jpeg') output.format = entry.format;
        if (Object.keys(output).length > 0) result.patch.output = output;
        break;
      }
      case 'upscale': {
        const factor = Number(entry?.factor) === 4 ? 4 : 2;
        result.actions.push({ tool: 'upscale', factor });
        break;
      }
      case 'remove-background': {
        // The seam for a tool this deployment does not have installed. Reported
        // rather than silently skipped, so the user is not left wondering.
        result.unsupported.push('remove-background');
        break;
      }
      default:
        break;
    }
  }

  if (
    Object.keys(result.patch).length === 0 &&
    result.actions.length === 0 &&
    result.unsupported.length === 0 &&
    !result.error
  ) {
    result.error =
      'Rencana model tidak memuat langkah yang bisa dijalankan. Coba tulis permintaan yang lebih spesifik (mis. "cerahkan dan potong 1:1").';
  }

  return result;
}

/**
 * Applies a recipe patch to a state.
 *
 * The same function the editor uses, so what the preview shows is exactly what
 * the plan asked for — and because it returns a new recipe, the whole plan
 * becomes a single undo step.
 */
export function applyPhotoPlan(current: PhotoEditState, patch: PhotoPlanPatch): PhotoEditState {
  const next: PhotoEditState = {
    ...current,
    crop: { ...current.crop },
    adjust: { ...current.adjust },
    text: { ...current.text },
    output: { ...current.output },
  };

  if (patch.preset) {
    const entry = PHOTO_PRESETS.find((p) => p.id === patch.preset);
    if (entry) {
      next.adjust = clampAdjustments({
        ...entry.adjustments,
        preset: entry.id as PhotoAdjustments['preset'],
      });
    }
  }

  if (patch.adjust) {
    next.adjust = clampAdjustments({ ...next.adjust, ...patch.adjust });
  }

  if (patch.ratio) next.ratio = patch.ratio;
  if (patch.crop) {
    next.crop = {
      ...next.crop,
      ...patch.crop,
      zoom: clampNum(patch.crop.zoom, 1, 4) ?? next.crop.zoom,
      fokus_x: clampNum(patch.crop.fokus_x, 0, 1) ?? next.crop.fokus_x,
      fokus_y: clampNum(patch.crop.fokus_y, 0, 1) ?? next.crop.fokus_y,
    };
  }

  if (patch.transform) {
    const delta = Number(patch.transform.rotate90Delta) || 0;
    if (delta !== 0) next.rotate90 = (((next.rotate90 + delta) % 4) + 4) % 4;
    if (patch.transform.fineRotate !== undefined) {
      next.fineRotate = clampNum(patch.transform.fineRotate, -45, 45) ?? next.fineRotate;
    }
    if (patch.transform.flipH !== undefined) next.flipH = patch.transform.flipH;
    if (patch.transform.flipV !== undefined) next.flipV = patch.transform.flipV;
  }

  if (patch.text) {
    next.text = {
      ...next.text,
      ...patch.text,
      weight: PHOTO_FONT_WEIGHTS.includes(next.text.weight as (typeof PHOTO_FONT_WEIGHTS)[number])
        ? next.text.weight
        : DEFAULT_PHOTO_TEXT.weight,
      value: String(patch.text.value ?? next.text.value).slice(0, 200),
    };
  }

  if (patch.output) {
    next.output = {
      ...next.output,
      ...(patch.output.size ? { size: patch.output.size } : {}),
      ...(patch.output.format ? { format: patch.output.format } : {}),
    };
  }

  return normalizePhotoState(next);
}

/** Short labels for what a plan will change, so the user sees it before it lands. */
export function describePhotoPlan(result: PhotoPlanResult): string[] {
  const labels: string[] = [];
  const { patch } = result;

  if (patch.preset) {
    const entry = PHOTO_PRESETS.find((p) => p.id === patch.preset);
    if (entry) labels.push(`Preset ${entry.label}`);
  }
  if (patch.adjust) {
    const adjust = patch.adjust;
    if (adjust.brightness !== undefined) labels.push(`Kecerahan ${adjust.brightness.toFixed(2)}`);
    if (adjust.contrast !== undefined) labels.push(`Kontras ${adjust.contrast.toFixed(2)}`);
    if (adjust.saturate !== undefined) labels.push(`Saturasi ${adjust.saturate.toFixed(2)}`);
    if (adjust.warmth !== undefined) labels.push(`Suhu ${adjust.warmth.toFixed(2)}`);
    if (adjust.grayscale !== undefined) labels.push(`Hitam putih ${adjust.grayscale.toFixed(2)}`);
    if (adjust.vignette !== undefined) labels.push(`Vignette ${adjust.vignette.toFixed(2)}`);
    if (adjust.sharpen !== undefined) labels.push(`Pertajam ${adjust.sharpen.toFixed(2)}`);
  }
  if (patch.ratio) labels.push(`Crop ${patch.ratio}`);
  if (patch.crop?.zoom !== undefined) labels.push(`Zoom ${patch.crop.zoom.toFixed(2)}x`);
  if (patch.transform?.rotate90Delta) labels.push(`Rotasi ${patch.transform.rotate90Delta * 90}°`);
  if (patch.transform?.fineRotate) labels.push(`Putar ${patch.transform.fineRotate}°`);
  if (patch.transform?.flipH) labels.push('Cermin horizontal');
  if (patch.transform?.flipV) labels.push('Cermin vertikal');
  if (patch.text?.value) labels.push(`Teks "${String(patch.text.value).slice(0, 24)}"`);
  if (patch.output?.size) labels.push(`Ukuran ${patch.output.size}`);
  for (const action of result.actions) {
    if (action.tool === 'upscale') labels.push(`Perbesar x${action.factor ?? 2}`);
  }
  for (const tool of result.unsupported) labels.push(`${tool} (tool belum tersedia)`);

  return labels;
}
