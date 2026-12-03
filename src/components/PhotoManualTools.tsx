import React from 'react';
import {
  FlipHorizontal,
  FlipVertical,
  RotateCcw,
  RotateCw,
  Save,
  Sparkles,
  Type,
} from 'lucide-react';
import type {
  PhotoAdjustments,
  PhotoCropRatio,
  PhotoEditState,
  PhotoOutputSize,
  PhotoPreset,
  PhotoTextAlign,
} from '../utils/photoEdit.ts';
import {
  DEFAULT_PHOTO_ADJUSTMENTS,
  DEFAULT_PHOTO_CROP,
  DEFAULT_PHOTO_TEXT,
  PHOTO_CROP_RATIOS,
  PHOTO_FONTS,
  PHOTO_FONT_WEIGHTS,
  PHOTO_OUTPUT_SIZES,
  PHOTO_PRESETS,
  PHOTO_TEXT_ALIGNS,
  nextQuarterTurn,
} from '../utils/photoEdit.ts';

export type PhotoChange = (
  updater: (prev: PhotoEditState) => PhotoEditState,
  options?: { coalesce?: boolean }
) => void;

interface PhotoManualToolsProps {
  state: PhotoEditState;
  disabled?: boolean;
  onChange: PhotoChange;
  /** Real output pixel size, shown so the user knows what they will save. */
  outputDimensions: { width: number; height: number } | null;
  /** True while the preview is showing the draggable crop frame. */
  cropMode: boolean;
  onToggleCropMode: () => void;
  /** So a double-click on the caption on the preview can focus this field. */
  textAreaRef?: React.RefObject<HTMLTextAreaElement | null>;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Display transform, so sliders read in the units the user thinks in. */
  format?: (value: number) => string;
  disabled?: boolean;
  onInput: (value: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  format,
  disabled,
  onInput,
}) => (
  <label className="block space-y-0.5">
    <span className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
      <span>{label}</span>
      <span className="tabular-nums text-slate-400">{format ? format(value) : value.toFixed(2)}</span>
    </span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e) => onInput(Number(e.target.value))}
      className="w-full accent-[#11d6ce]"
    />
  </label>
);

const SectionTitle: React.FC<{ children: React.ReactNode; icon?: React.ReactNode }> = ({
  children,
  icon,
}) => (
  <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
    {icon}
    {children}
  </h4>
);

/**
 * The manual half of the photo editor.
 *
 * Presentational: it renders the recipe and reports changes upward, so all
 * history bookkeeping stays in one place (`PhotoEditorView`). Slider moves pass
 * `coalesce: true` so a drag is one undo step; every discrete control passes
 * `coalesce: false` so it is always its own step.
 */
export const PhotoManualTools: React.FC<PhotoManualToolsProps> = ({
  state,
  disabled,
  onChange,
  outputDimensions,
  cropMode,
  onToggleCropMode,
  textAreaRef,
}) => {
  const setAdjust = (partial: Partial<PhotoAdjustments>, coalesce = true) =>
    onChange((prev) => ({ ...prev, adjust: { ...prev.adjust, ...partial } }), { coalesce });

  const applyPreset = (preset: PhotoPreset) =>
    onChange((prev) => ({
      ...prev,
      adjust: { ...preset.adjustments, preset: preset.id as PhotoAdjustments['preset'] },
    }), { coalesce: false });

  const isJpeg = state.output.format === 'jpeg';

  return (
    <div className="space-y-4">
      {/* ---------------- Geometry ---------------- */}
      <section className="space-y-2">
        <SectionTitle>Posisi &amp; Ukuran</SectionTitle>
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            disabled={disabled}
            title="Putar 90° ke kiri"
            onClick={() =>
              onChange(
                (prev) => ({ ...prev, rotate90: nextQuarterTurn(prev.rotate90, -1) }),
                { coalesce: false }
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] px-2 py-1 text-[11px] font-semibold text-slate-600 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300"
          >
            <RotateCcw className="h-3.5 w-3.5" /> 90° kiri
          </button>
          <button
            type="button"
            disabled={disabled}
            title="Putar 90° ke kanan"
            onClick={() =>
              onChange(
                (prev) => ({ ...prev, rotate90: nextQuarterTurn(prev.rotate90, 1) }),
                { coalesce: false }
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] px-2 py-1 text-[11px] font-semibold text-slate-600 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300"
          >
            <RotateCw className="h-3.5 w-3.5" /> 90° kanan
          </button>
          <button
            type="button"
            disabled={disabled}
            title="Cermin horizontal"
            onClick={() => onChange((prev) => ({ ...prev, flipH: !prev.flipH }), { coalesce: false })}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold disabled:opacity-60 ${
              state.flipH
                ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <FlipHorizontal className="h-3.5 w-3.5" /> Cermin
          </button>
          <button
            type="button"
            disabled={disabled}
            title="Cermin vertikal"
            onClick={() => onChange((prev) => ({ ...prev, flipV: !prev.flipV }), { coalesce: false })}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold disabled:opacity-60 ${
              state.flipV
                ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <FlipVertical className="h-3.5 w-3.5" /> Balik
          </button>
        </div>

        <SliderRow
          label="Luruskan"
          value={state.fineRotate}
          min={-45}
          max={45}
          step={0.5}
          disabled={disabled}
          format={(v) => `${v.toFixed(1)}°`}
          onInput={(value) => onChange((prev) => ({ ...prev, fineRotate: value }), { coalesce: true })}
        />
      </section>

      {/* ---------------- Crop ---------------- */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <SectionTitle>Crop &amp; Zoom</SectionTitle>
          <button
            type="button"
            disabled={disabled}
            onClick={onToggleCropMode}
            className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold disabled:opacity-60 ${
              cropMode
                ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            {cropMode ? 'Selesai crop' : 'Atur di foto'}
          </button>
        </div>
        <div className="flex flex-wrap gap-1">
          {PHOTO_CROP_RATIOS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              disabled={disabled}
              onClick={() => {
                onChange(
                  (prev) => ({
                    ...prev,
                    ratio: entry.id as PhotoCropRatio,
                    crop: { ...DEFAULT_PHOTO_CROP, aspect: prev.crop.aspect },
                  }),
                  { coalesce: false }
                );
                // Choosing a frame shape is the cue to show it on the preview.
                if (!cropMode) onToggleCropMode();
              }}
              className={`rounded-lg border px-2 py-1 text-[11px] font-semibold disabled:opacity-60 ${
                state.ratio === entry.id
                  ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                  : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <SliderRow
          label="Zoom"
          value={state.crop.zoom}
          min={1}
          max={4}
          step={0.01}
          disabled={disabled}
          format={(v) => `${v.toFixed(2)}x`}
          onInput={(value) =>
            onChange((prev) => ({ ...prev, crop: { ...prev.crop, zoom: value } }), { coalesce: true })
          }
        />
        <div className="flex items-center justify-between">
          <p className="text-[10px] text-slate-400">
            {cropMode
              ? 'Seret sudut bingkai di foto untuk mengubah ukuran, seret tengahnya untuk menggeser, scroll untuk zoom.'
              : 'Klik "Atur di foto" untuk mengatur bingkai crop langsung pada pratinjau.'}
          </p>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onChange((prev) => ({ ...prev, crop: { ...DEFAULT_PHOTO_CROP } }), { coalesce: false })
            }
            className="shrink-0 rounded-lg border border-[#e4e7ee] px-2 py-0.5 text-[10px] font-semibold text-slate-600 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300"
          >
            Reset crop
          </button>
        </div>
      </section>

      {/* ---------------- Presets ---------------- */}
      <section className="space-y-2">
        <SectionTitle icon={<Sparkles className="h-3.5 w-3.5 text-[#0da898]" />}>Preset Warna</SectionTitle>
        <div className="flex flex-wrap gap-1">
          {PHOTO_PRESETS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              disabled={disabled}
              onClick={() => applyPreset(entry)}
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold disabled:opacity-60 ${
                state.adjust.preset === entry.id
                  ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                  : 'border-[#e4e7ee] text-slate-600 hover:border-[#11d6ce] dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </section>

      {/* ---------------- Adjustments ---------------- */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <SectionTitle>Penyesuaian</SectionTitle>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onChange(
                (prev) => ({ ...prev, adjust: { ...DEFAULT_PHOTO_ADJUSTMENTS } }),
                { coalesce: false }
              )
            }
            className="rounded-lg border border-[#e4e7ee] px-2 py-0.5 text-[10px] font-semibold text-slate-600 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300"
          >
            Reset
          </button>
        </div>

        <SliderRow
          label="Kecerahan"
          value={state.adjust.brightness}
          min={0.5}
          max={1.5}
          step={0.01}
          disabled={disabled}
          onInput={(value) => setAdjust({ brightness: value })}
        />
        <SliderRow
          label="Kontras"
          value={state.adjust.contrast}
          min={0.5}
          max={1.5}
          step={0.01}
          disabled={disabled}
          onInput={(value) => setAdjust({ contrast: value })}
        />
        <SliderRow
          label="Saturasi"
          value={state.adjust.saturate}
          min={0}
          max={2}
          step={0.01}
          disabled={disabled}
          onInput={(value) => setAdjust({ saturate: value })}
        />
        <SliderRow
          label="Suhu warna"
          value={state.adjust.warmth}
          min={-1}
          max={1}
          step={0.01}
          disabled={disabled}
          format={(v) => (v > 0.01 ? `hangat ${v.toFixed(2)}` : v < -0.01 ? `dingin ${Math.abs(v).toFixed(2)}` : 'netral')}
          onInput={(value) => setAdjust({ warmth: value })}
        />
        <SliderRow
          label="Hue"
          value={state.adjust.hue}
          min={-180}
          max={180}
          step={1}
          disabled={disabled}
          format={(v) => `${v.toFixed(0)}°`}
          onInput={(value) => setAdjust({ hue: value })}
        />
        <SliderRow
          label="Hitam putih"
          value={state.adjust.grayscale}
          min={0}
          max={1}
          step={0.01}
          disabled={disabled}
          onInput={(value) => setAdjust({ grayscale: value })}
        />
        <SliderRow
          label="Sepia"
          value={state.adjust.sepia}
          min={0}
          max={1}
          step={0.01}
          disabled={disabled}
          onInput={(value) => setAdjust({ sepia: value })}
        />
        <SliderRow
          label="Pertajam"
          value={state.adjust.sharpen}
          min={0}
          max={1}
          step={0.01}
          disabled={disabled}
          onInput={(value) => setAdjust({ sharpen: value })}
        />
        <SliderRow
          label="Blur"
          value={state.adjust.blur}
          min={0}
          max={10}
          step={0.1}
          disabled={disabled}
          format={(v) => `${v.toFixed(1)} px`}
          onInput={(value) => setAdjust({ blur: value })}
        />
        <SliderRow
          label="Vignette"
          value={state.adjust.vignette}
          min={0}
          max={1}
          step={0.01}
          disabled={disabled}
          onInput={(value) => setAdjust({ vignette: value })}
        />
        <SliderRow
          label="Grain"
          value={state.adjust.grain}
          min={0}
          max={1}
          step={0.01}
          disabled={disabled}
          onInput={(value) => setAdjust({ grain: value })}
        />
      </section>

      {/* ---------------- Text ---------------- */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <SectionTitle icon={<Type className="h-3.5 w-3.5 text-[#0da898]" />}>Teks &amp; Judul</SectionTitle>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onChange((prev) => ({ ...prev, text: { ...DEFAULT_PHOTO_TEXT } }), { coalesce: false })
            }
            className="rounded-lg border border-[#e4e7ee] px-2 py-0.5 text-[10px] font-semibold text-slate-600 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300"
          >
            Hapus
          </button>
        </div>

        <textarea
          ref={textAreaRef}
          value={state.text.value}
          disabled={disabled}
          rows={2}
          maxLength={200}
          placeholder="Judul atau caption di atas foto (boleh beberapa baris)"
          onChange={(e) =>
            onChange((prev) => ({ ...prev, text: { ...prev.text, value: e.target.value } }), {
              coalesce: true,
            })
          }
          className="w-full resize-y rounded-lg border border-[#e4e7ee] bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        />

        <p className="text-[10px] text-slate-400">
          Seret teks langsung pada foto untuk memindahkannya — garis bantu muncul saat posisinya
          pas tengah atau sepertiga bidang. Klik dua kali pada teks untuk langsung mengetik.
        </p>

        <div className="space-y-1">
          <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Jenis font
          </label>
          <select
            value={state.text.fontId}
            disabled={disabled}
            onChange={(e) =>
              onChange((prev) => ({ ...prev, text: { ...prev.text, fontId: e.target.value } }), {
                coalesce: false,
              })
            }
            className="w-full rounded-lg border border-[#e4e7ee] bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {PHOTO_FONTS.map((font) => (
              <option key={font.id} value={font.id} style={{ fontFamily: font.stack }}>
                {font.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {PHOTO_FONT_WEIGHTS.map((weight) => (
            <button
              key={weight}
              type="button"
              disabled={disabled}
              title={`Ketebalan ${weight}`}
              onClick={() =>
                onChange((prev) => ({ ...prev, text: { ...prev.text, weight } }), {
                  coalesce: false,
                })
              }
              className={`rounded-lg border px-2 py-1 text-[10px] font-semibold disabled:opacity-60 ${
                state.text.weight === weight
                  ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                  : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
              }`}
              style={{ fontWeight: weight }}
            >
              {weight === 400 ? 'Normal' : weight === 600 ? 'Semi' : weight === 700 ? 'Tebal' : 'Sangat'}
            </button>
          ))}
          <button
            type="button"
            disabled={disabled}
            title="Miring"
            onClick={() =>
              onChange((prev) => ({ ...prev, text: { ...prev.text, italic: !prev.text.italic } }), {
                coalesce: false,
              })
            }
            className={`rounded-lg border px-2 py-1 text-[10px] font-semibold italic disabled:opacity-60 ${
              state.text.italic
                ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            Miring
          </button>
          <button
            type="button"
            disabled={disabled}
            title="HURUF BESAR SEMUA"
            onClick={() =>
              onChange(
                (prev) => ({ ...prev, text: { ...prev.text, uppercase: !prev.text.uppercase } }),
                { coalesce: false }
              )
            }
            className={`rounded-lg border px-2 py-1 text-[10px] font-semibold disabled:opacity-60 ${
              state.text.uppercase
                ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            A A
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] text-slate-400">Perataan</span>
          {PHOTO_TEXT_ALIGNS.map((align) => (
            <button
              key={align}
              type="button"
              disabled={disabled}
              onClick={() =>
                onChange(
                  (prev) => ({ ...prev, text: { ...prev.text, align: align as PhotoTextAlign } }),
                  { coalesce: false }
                )
              }
              className={`rounded-lg border px-2 py-1 text-[10px] font-semibold disabled:opacity-60 ${
                state.text.align === align
                  ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                  : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              {align}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] text-slate-400">Posisi cepat</span>
          {([
            ['Tengah', 0.5, 0.5],
            ['Atas', 0.5, 0.12],
            ['Bawah', 0.5, 0.88],
            ['Kiri', 0.12, 0.5],
            ['Kanan', 0.88, 0.5],
          ] as const).map(([label, x, y]) => (
            <button
              key={label}
              type="button"
              disabled={disabled}
              onClick={() =>
                onChange((prev) => ({ ...prev, text: { ...prev.text, x, y } }), { coalesce: false })
              }
              className="rounded-lg border border-[#e4e7ee] px-2 py-0.5 text-[10px] font-semibold text-slate-600 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300"
            >
              {label}
            </button>
          ))}
        </div>

        <SliderRow
          label="Posisi horizontal"
          value={state.text.x}
          min={0}
          max={1}
          step={0.005}
          disabled={disabled}
          format={(v) => `${Math.round(v * 100)}%`}
          onInput={(value) =>
            onChange((prev) => ({ ...prev, text: { ...prev.text, x: value } }), { coalesce: true })
          }
        />
        <SliderRow
          label="Posisi vertikal"
          value={state.text.y}
          min={0}
          max={1}
          step={0.005}
          disabled={disabled}
          format={(v) => `${Math.round(v * 100)}%`}
          onInput={(value) =>
            onChange((prev) => ({ ...prev, text: { ...prev.text, y: value } }), { coalesce: true })
          }
        />

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <span>Warna</span>
            <input
              type="color"
              value={state.text.color}
              disabled={disabled}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, text: { ...prev.text, color: e.target.value } }), {
                  coalesce: false,
                })
              }
              className="h-6 w-8 rounded border border-[#e4e7ee] bg-white dark:border-slate-700"
            />
          </label>
          <label className="flex flex-1 items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={state.text.shadow}
              disabled={disabled}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, text: { ...prev.text, shadow: e.target.checked } }), {
                  coalesce: false,
                })
              }
              className="accent-[#11d6ce]"
            />
            <span>Bayangan</span>
          </label>
          <label className="flex flex-1 items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={state.text.outline}
              disabled={disabled}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, text: { ...prev.text, outline: e.target.checked } }), {
                  coalesce: false,
                })
              }
              className="accent-[#11d6ce]"
            />
            <span>Garis luar</span>
          </label>
        </div>

        <SliderRow
          label="Ukuran teks"
          value={state.text.sizePct}
          min={2}
          max={30}
          step={0.5}
          disabled={disabled}
          format={(v) => `${v.toFixed(1)}% tinggi`}
          onInput={(value) =>
            onChange((prev) => ({ ...prev, text: { ...prev.text, sizePct: value } }), { coalesce: true })
          }
        />
        <SliderRow
          label="Jarak baris"
          value={state.text.lineHeight}
          min={0.9}
          max={2}
          step={0.01}
          disabled={disabled}
          onInput={(value) =>
            onChange((prev) => ({ ...prev, text: { ...prev.text, lineHeight: value } }), {
              coalesce: true,
            })
          }
        />
      </section>

      {/* ---------------- Output ---------------- */}
      <section className="space-y-2">
        <SectionTitle icon={<Save className="h-3.5 w-3.5 text-[#0da898]" />}>Hasil Simpan</SectionTitle>
        <div className="flex flex-wrap gap-1">
          {PHOTO_OUTPUT_SIZES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              disabled={disabled}
              onClick={() =>
                onChange(
                  (prev) => ({ ...prev, output: { ...prev.output, size: entry.id as PhotoOutputSize } }),
                  { coalesce: false }
                )
              }
              className={`rounded-lg border px-2 py-1 text-[10px] font-semibold disabled:opacity-60 ${
                state.output.size === entry.id
                  ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                  : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1">
            {(['jpeg', 'png'] as const).map((format) => (
              <button
                key={format}
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChange(
                    (prev) => ({ ...prev, output: { ...prev.output, format } }),
                    { coalesce: false }
                  )
                }
                className={`rounded-lg border px-2 py-1 text-[10px] font-semibold uppercase disabled:opacity-60 ${
                  state.output.format === format
                    ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                    : 'border-[#e4e7ee] text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                {format}
              </button>
            ))}
          </div>
          {isJpeg && (
            <div className="min-w-[150px] flex-1">
              <SliderRow
                label="Kualitas"
                value={state.output.quality}
                min={0.4}
                max={1}
                step={0.01}
                disabled={disabled}
                format={(v) => `${Math.round(v * 100)}%`}
                onInput={(value) =>
                  onChange((prev) => ({ ...prev, output: { ...prev.output, quality: value } }), {
                    coalesce: true,
                  })
                }
              />
            </div>
          )}
        </div>

        {outputDimensions && (
          <p className="text-[10px] text-slate-400">
            Ukuran hasil: {outputDimensions.width}×{outputDimensions.height} px
            {state.output.format === 'png' ? ' · PNG tanpa kompresi' : ' · JPEG'}
          </p>
        )}
      </section>
    </div>
  );
};
