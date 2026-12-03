import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  Download,
  Eye,
  History as HistoryIcon,
  Image as ImageIcon,
  Layers,
  Loader2,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import type { MediaAsset } from '../types/studio';
import type { PhotoDoc } from '../utils/photoEdit.ts';
import {
  DEFAULT_PHOTO_EDIT,
  buildPhotoSaveName,
  computeOutputDimensions,
  createPhotoDoc,
  cropFromSourceRect,
  cropRectFromCrop,
  describePhotoEdit,
  hitTestCropRect,
  isDefaultPhotoEdit,
  isSamePhotoDoc,
  normalizePhotoState,
  photoAspectRatio,
  photoMimeFor,
  recordPhotoEdit,
  resizeCropRect,
  rotatedDimensions,
  scaleCropRect,
  snapTextAnchor,
  type CropHandle,
  type CropRect,
} from '../utils/photoEdit.ts';
import {
  canvasToBlob,
  loadImageElement,
  renderPhoto,
  type CanvasBox,
} from '../utils/photoRender.ts';
import {
  canRedo as historyCanRedo,
  canUndo as historyCanUndo,
  createHistory,
  redoHistory,
  undoHistory,
  type History,
} from '../utils/history.ts';
import { apiFetch, readJsonBody } from '../services/apiClient';
import { PhotoFramePicker } from './PhotoFramePicker';
import { PhotoManualTools, type PhotoChange } from './PhotoManualTools';

interface PhotoEditorViewProps {
  assets: MediaAsset[];
  /** A newly produced image, so the Media Bin and the Studio timeline see it. */
  onAssetCreated: (asset: MediaAsset) => void;
  onSendToTimeline: (asset: MediaAsset) => void;
}

const DOC_STORAGE_KEY = 'klip_ai_photo_doc_v1';
/** Preview cap: enough to judge the edit, small enough that sliders stay smooth. */
const PREVIEW_MAX_EDGE = 1400;

/**
 * The photo editor: a manual editor, and nothing else.
 *
 * Every edit here is a *recipe* — crop, straighten, colour, text, output size —
 * applied by the canvas renderer. That makes it free, instant, undoable, and
 * re-renderable at any resolution, and it works the same whatever else is
 * configured in the app.
 */
export const PhotoEditorView: React.FC<PhotoEditorViewProps> = ({
  assets,
  onAssetCreated,
  onSendToTimeline,
}) => {
  const imageAssets = useMemo(() => assets.filter((a) => a.kind === 'image'), [assets]);
  const videoAssets = useMemo(() => assets.filter((a) => a.kind === 'video'), [assets]);

  const [doc, setDoc] = useState<PhotoDoc>(() => {
    try {
      const raw = localStorage.getItem(DOC_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.sourceAssetId) {
          return { sourceAssetId: String(parsed.sourceAssetId), edit: normalizePhotoState(parsed.edit) };
        }
      }
    } catch {
      // A corrupt draft must never block the tab; fall through to a fresh one.
    }
    return createPhotoDoc('');
  });
  const [history, setHistory] = useState<History<PhotoDoc>>(() => createHistory<PhotoDoc>());

  /**
   * Which direct-manipulation gesture the preview is armed for.
   *
   * Crop is a mode rather than a permanent behaviour: when it is on, the preview
   * shows the *whole* photo with a draggable frame (see `fullFrame`), so the
   * frame can be widened as well as narrowed. Outside it, the preview shows the
   * finished result and dragging belongs to the text block — which is the point:
   * nothing on screen moves unless the user is aiming at it.
   */
  const [tool, setTool] = useState<'none' | 'crop'>('none');
  const [snapGuides, setSnapGuides] = useState<{ x: number | null; y: number | null }>({
    x: null,
    y: null,
  });
  const [cursor, setCursor] = useState('default');
  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [showBefore, setShowBefore] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const draggingRef = useRef(false);
  /** Where the rendered text block sits, in canvas pixels — the drag hit box. */
  const textBoxRef = useRef<CanvasBox | null>(null);
  /** The crop frame in oriented-source pixels, as the overlay draws it. */
  const cropRectRef = useRef<CropRect | null>(null);

  /**
   * The gesture in flight.
   *
   * Everything needed to recompute the result is captured at pointer-down and
   * every move is derived from that snapshot rather than from the previous
   * move, so a fast drag cannot accumulate rounding drift.
   */
  const gestureRef = useRef<{
    kind: 'crop' | 'text';
    handle: CropHandle;
    startRect: CropRect;
    startPointer: { x: number; y: number };
    startText: { x: number; y: number };
  } | null>(null);
  /**
   * The document as of the latest event.
   *
   * Reads go through this ref rather than through the `doc` closure so that a
   * slider drag — which fires many events before React re-renders — always
   * builds each new state from the previous one, and so that no `setState`
   * updater has to write a second piece of state as a side effect (which React
   * may run twice).
   */
  const docRef = useRef(doc);
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  const sourceAsset = imageAssets.find((a) => a.id === doc.sourceAssetId) || null;

  /** Keeps the working document pointed at a photo that still exists. */
  useEffect(() => {
    if (imageAssets.length === 0) {
      if (doc.sourceAssetId) setDoc((prev) => ({ ...prev, sourceAssetId: '' }));
      return;
    }
    if (!imageAssets.some((a) => a.id === doc.sourceAssetId)) {
      const first = imageAssets[0];
      setDoc(createPhotoDoc(first.id));
      setHistory(createHistory<PhotoDoc>());
    }
  }, [imageAssets, doc.sourceAssetId]);

  useEffect(() => {
    try {
      localStorage.setItem(DOC_STORAGE_KEY, JSON.stringify(doc));
    } catch {
      // Private mode or a full quota; the editor still works in memory.
    }
  }, [doc]);

  // ---------------- Source image ----------------
  useEffect(() => {
    if (!sourceAsset) {
      setSourceImage(null);
      return;
    }
    let cancelled = false;
    setLoadingSource(true);
    loadImageElement(sourceAsset.url)
      .then((image) => {
        if (cancelled) return;
        setSourceImage(image);
      })
      .catch((err: any) => {
        if (!cancelled) setErrorMsg(err?.message || 'Gagal memuat foto.');
      })
      .finally(() => {
        if (!cancelled) setLoadingSource(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sourceAsset?.id, sourceAsset?.url]);

  const sourceWidth = sourceImage?.naturalWidth || 0;
  const sourceHeight = sourceImage?.naturalHeight || 0;

  const oriented = useMemo(
    () => rotatedDimensions(sourceWidth || 1, sourceHeight || 1, doc.edit.rotate90, doc.edit.fineRotate),
    [sourceWidth, sourceHeight, doc.edit.rotate90, doc.edit.fineRotate]
  );

  const outputDimensions = useMemo(
    () => (sourceWidth && sourceHeight ? computeOutputDimensions(doc.edit, oriented.width, oriented.height) : null),
    [doc.edit, oriented.width, oriented.height, sourceWidth, sourceHeight]
  );

  const hasManualEdits = !isDefaultPhotoEdit(doc.edit);
  /** Crop mode is a mode, not a permanent gesture: see `tool`. */
  const cropMode = tool === 'crop' && !showBefore;
  /** What a drag on the preview currently means. */
  const interaction: 'crop' | 'text' = cropMode ? 'crop' : 'text';

  // ---------------- Paint ----------------
  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !sourceImage) return;
    const state = showBefore ? DEFAULT_PHOTO_EDIT : doc.edit;
    const result = renderPhoto(
      canvas,
      { image: sourceImage, width: sourceWidth, height: sourceHeight },
      state,
      {
        maxEdge: PREVIEW_MAX_EDGE,
        // Crop mode needs the whole photo on screen, or the frame could only
        // ever be made smaller.
        fullFrame: cropMode,
      }
    );
    textBoxRef.current = result.textBox;

    // The overlay mirrors the canvas pixels exactly, so the crop frame and the
    // text box are drawn in the same coordinate space the renderer used.
    const overlay = overlayRef.current;
    if (overlay) {
      if (overlay.width !== canvas.width || overlay.height !== canvas.height) {
        overlay.width = canvas.width;
        overlay.height = canvas.height;
      }
    }
  }, [
    sourceImage,
    sourceWidth,
    sourceHeight,
    doc.edit,
    showBefore,
    cropMode,
    loadingSource,
  ]);

  // ---------------- History ----------------
  /**
   * Installs a document and, unless it is a plain time-travel step, records it
   * as an undo step. Every mutation goes through here so the ref, the state and
   * the history can never disagree.
   */
  const commit = useCallback(
    (next: PhotoDoc, options: { record?: boolean; coalesce?: boolean } = {}) => {
      const prev = docRef.current;
      if (isSamePhotoDoc(prev, next)) return;
      if (options.record !== false) {
        setHistory((h) =>
          recordPhotoEdit(h, prev, next, Date.now(), options.coalesce === false ? 0 : undefined)
        );
      }
      docRef.current = next;
      setDoc(next);
    },
    []
  );

  /**
   * Records a manual change.
   *
   * Slider drags pass `coalesce: true` so a drag is one undo step; every
   * discrete control passes `coalesce: false`, which both creates its own step
   * and seals the stack so the next drag cannot fold into it.
   */
  const change: PhotoChange = useCallback(
    (updater, options) => {
      const prev = docRef.current;
      commit({ ...prev, edit: updater(prev.edit) }, { coalesce: options?.coalesce });
    },
    [commit]
  );

  const handleUndo = useCallback(() => {
    const step = undoHistory(history, docRef.current);
    if (!step.state) return;
    setHistory(step.history);
    docRef.current = step.state;
    setDoc(step.state);
  }, [history]);

  const handleRedo = useCallback(() => {
    const step = redoHistory(history, docRef.current);
    if (!step.state) return;
    setHistory(step.history);
    docRef.current = step.state;
    setDoc(step.state);
  }, [history]);

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, ignored while typing in a field so the
  // browser's own text undo keeps working there.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const historyEntries = useMemo(() => [...history.past, doc], [history.past, doc]);

  const jumpTo = (index: number) => {
    const states = [...history.past, doc];
    const target = states[index];
    if (!target) return;
    setHistory({ past: states.slice(0, index), future: states.slice(index + 1), lastChangeAt: 0 });
    docRef.current = target;
    setDoc(target);
  };

  // ---------------- Source picking ----------------
  const selectSource = (assetId: string) => {
    if (assetId === docRef.current.sourceAssetId) return;
    commit(createPhotoDoc(assetId), { coalesce: false });
    setStatusMsg('');
  };

  const handleUpload = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setUploading(true);
    setErrorMsg('');
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch('/api/upload', { method: 'POST', body: form });
      const data = await readJsonBody(res);
      if (!res.ok || !data?.asset) throw new Error(data?.error || 'Gagal mengunggah foto.');
      onAssetCreated(data.asset as MediaAsset);
      selectSource((data.asset as MediaAsset).id);
      setStatusMsg('Foto terunggah dan siap diedit.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengunggah foto.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // ---------------- Direct manipulation on the preview ----------------
  /** Geometry of the frame and the crop bounds, recomputed from the live state. */
  const frameAspect = () => photoAspectRatio(docRef.current.edit, oriented.width, oriented.height);
  const cropBounds = () => ({
    rotW: oriented.width,
    rotH: oriented.height,
    aspect: frameAspect(),
    // ~5% of the short edge, so the minimum stays reachable at any resolution.
    minSize: Math.max(24, Math.min(oriented.width, oriented.height) * 0.05),
  });

  /**
   * Pointer position in overlay-canvas pixels.
   *
   * The overlay mirrors the preview canvas' backing store, so this is also the
   * coordinate space the renderer and the text box work in — no separate
   * bookkeeping, and nothing to keep in sync.
   */
  const overlayPoint = (event: React.PointerEvent<HTMLCanvasElement> | React.WheelEvent) => {
    const overlay = overlayRef.current;
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * (overlay?.width ?? 1),
      y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * (overlay?.height ?? 1),
    };
  };

  /** Overlay pixels → oriented-source pixels. Crop mode draws the whole photo. */
  const overlayToSource = () => {
    const overlay = overlayRef.current;
    return Math.max(1, oriented.width) / Math.max(1, overlay?.width ?? 1);
  };

  const cursorForHandle = (handle: CropHandle | null): string => {
    switch (handle) {
      case 'nw':
      case 'se':
        return 'nwse-resize';
      case 'ne':
      case 'sw':
        return 'nesw-resize';
      case 'n':
      case 's':
        return 'ns-resize';
      case 'e':
      case 'w':
        return 'ew-resize';
      case 'move':
        return 'move';
      default:
        return 'default';
    }
  };

  /** Draws the crop frame, or the text selection box, on the overlay. */
  const paintOverlay = useCallback(() => {
    const overlay = overlayRef.current;
    const ctx = overlay?.getContext('2d');
    if (!overlay || !ctx) return;
    ctx.clearRect(0, 0, overlay.width, overlay.height);

    if (cropMode) {
      const rect = cropRectRef.current;
      if (!rect) return;
      const scale = overlay.width / Math.max(1, oriented.width);
      const x = rect.sx * scale;
      const y = rect.sy * scale;
      const w = rect.sw * scale;
      const h = rect.sh * scale;

      // Dim everything outside the frame — the standard cue for "this is what
      // will be kept".
      ctx.fillStyle = 'rgba(15,23,42,0.55)';
      ctx.fillRect(0, 0, overlay.width, y);
      ctx.fillRect(0, y + h, overlay.width, overlay.height - y - h);
      ctx.fillRect(0, y, x, h);
      ctx.fillRect(x + w, y, overlay.width - x - w, h);

      // Rule-of-thirds guides inside the frame.
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = Math.max(1, overlay.width * 0.0012);
      ctx.beginPath();
      for (let i = 1; i <= 2; i++) {
        ctx.moveTo(x + (w * i) / 3, y);
        ctx.lineTo(x + (w * i) / 3, y + h);
        ctx.moveTo(x, y + (h * i) / 3);
        ctx.lineTo(x + w, y + (h * i) / 3);
      }
      ctx.stroke();

      ctx.strokeStyle = 'rgba(17,214,206,0.98)';
      ctx.lineWidth = Math.max(1.5, overlay.width * 0.0025);
      ctx.strokeRect(x, y, w, h);

      // Corner handles only: fewer targets, and they are the ones people use.
      const arm = Math.max(10, Math.min(overlay.width, overlay.height) * 0.022);
      ctx.lineWidth = Math.max(3, overlay.width * 0.005);
      ctx.strokeStyle = '#ffffff';
      const corners: Array<[number, number, number, number]> = [
        [x, y, arm, 0],
        [x, y, 0, arm],
        [x + w, y, -arm, 0],
        [x + w, y, 0, arm],
        [x, y + h, arm, 0],
        [x, y + h, 0, -arm],
        [x + w, y + h, -arm, 0],
        [x + w, y + h, 0, -arm],
      ];
      ctx.beginPath();
      for (const [px, py, dx, dy] of corners) {
        ctx.moveTo(px, py);
        ctx.lineTo(px + dx, py + dy);
      }
      ctx.stroke();
      return;
    }

    // Text mode: show the block's bounds so it is obviously draggable, plus the
    // alignment guides while a snap is holding.
    const box = textBoxRef.current;
    if (box && doc.edit.text.value.trim()) {
      ctx.strokeStyle = 'rgba(17,214,206,0.75)';
      ctx.lineWidth = Math.max(1, overlay.width * 0.0018);
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(box.x, box.y, box.width, box.height);
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = 'rgba(17,214,206,0.65)';
    ctx.lineWidth = Math.max(1, overlay.width * 0.0015);
    ctx.beginPath();
    if (snapGuides.x !== null) {
      ctx.moveTo(snapGuides.x * overlay.width, 0);
      ctx.lineTo(snapGuides.x * overlay.width, overlay.height);
    }
    if (snapGuides.y !== null) {
      ctx.moveTo(0, snapGuides.y * overlay.height);
      ctx.lineTo(overlay.width, snapGuides.y * overlay.height);
    }
    ctx.stroke();
  }, [cropMode, oriented.width, doc.edit.text, snapGuides]);

  // The crop frame lives outside React state: it is derived from the document,
  // and repainting it is cheaper than a re-render.
  useEffect(() => {
    cropRectRef.current =
      sourceWidth && sourceHeight
        ? cropRectFromCrop(oriented.width, oriented.height, frameAspect(), doc.edit.crop)
        : null;
    paintOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.edit.crop, doc.edit.text, cropMode, snapGuides, oriented.width]);

  /** Text hit box, padded so a small caption is still easy to grab. */
  const hitsText = (point: { x: number; y: number }): boolean => {
    const box = textBoxRef.current;
    if (!box || !docRef.current.edit.text.value.trim()) return false;
    const pad = 10;
    return (
      point.x >= box.x - pad &&
      point.x <= box.x + box.width + pad &&
      point.y >= box.y - pad &&
      point.y <= box.y + box.height + pad
    );
  };

  const endGesture = () => {
    gestureRef.current = null;
    setSnapGuides({ x: null, y: null });
  };

  const handlePreviewPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = overlayPoint(event);

    if (cropMode) {
      const rect = cropRectRef.current;
      if (!rect) return;
      const scale = overlayToSource();
      const handle = hitTestCropRect(rect, point.x * scale, point.y * scale, 16 * scale) ?? 'move';
      gestureRef.current = {
        kind: 'crop',
        handle,
        startRect: rect,
        startPointer: point,
        startText: { x: 0, y: 0 },
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (hitsText(point)) {
      gestureRef.current = {
        kind: 'text',
        handle: 'move',
        startRect: { sx: 0, sy: 0, sw: 0, sh: 0 },
        startPointer: point,
        startText: { x: docRef.current.edit.text.x, y: docRef.current.edit.text.y },
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const handlePreviewPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = overlayPoint(event);
    const gesture = gestureRef.current;

    if (!gesture) {
      // Hover feedback, so the handles advertise themselves.
      if (cropMode) {
        const rect = cropRectRef.current;
        const scale = overlayToSource();
        const handle = rect
          ? hitTestCropRect(rect, point.x * scale, point.y * scale, 16 * scale)
          : null;
        const next = cursorForHandle(handle);
        if (next !== cursor) setCursor(next);
      } else {
        const next = hitsText(point) ? 'move' : 'default';
        if (next !== cursor) setCursor(next);
      }
      return;
    }

    if (gesture.kind === 'crop') {
      const scale = overlayToSource();
      const bounds = cropBounds();
      const dx = (point.x - gesture.startPointer.x) * scale;
      const dy = (point.y - gesture.startPointer.y) * scale;
      const nextRect = resizeCropRect(gesture.startRect, gesture.handle, dx, dy, bounds);
      change(
        (prev) => ({
          ...prev,
          crop: cropFromSourceRect({
            rotW: bounds.rotW,
            rotH: bounds.rotH,
            aspect: bounds.aspect,
            rect: nextRect,
            aspectTransform: prev.crop.aspect,
          }),
        }),
        { coalesce: true }
      );
      return;
    }

    const overlay = overlayRef.current;
    if (!overlay) return;
    const rawX = gesture.startText.x + (point.x - gesture.startPointer.x) / overlay.width;
    const rawY = gesture.startText.y + (point.y - gesture.startPointer.y) / overlay.height;
    const clamped = {
      x: Math.min(1, Math.max(0, rawX)),
      y: Math.min(1, Math.max(0, rawY)),
    };
    const snapped = snapTextAnchor(clamped.x, clamped.y, 0.02);
    setSnapGuides({ x: snapped.guideX, y: snapped.guideY });
    change(
      (prev) => ({ ...prev, text: { ...prev.text, x: snapped.x, y: snapped.y } }),
      { coalesce: true }
    );
  };

  const handlePreviewPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!gestureRef.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    endGesture();
  };

  /** Double-clicking the caption jumps to its controls, ready to type. */
  const handlePreviewDoubleClick = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (cropMode) return;
    if (!hitsText(overlayPoint(event))) return;
    textAreaRef.current?.focus();
    textAreaRef.current?.select();
  };

  /**
   * Wheel zoom in crop mode, attached natively so `preventDefault` works.
   *
   * React's synthetic wheel listener is passive, so a handler that calls
   * `preventDefault` there does nothing and the page scrolls while the frame
   * zooms.
   */
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !cropMode) return;
    const onWheel = (event: WheelEvent) => {
      const rect = cropRectRef.current;
      if (!rect) return;
      event.preventDefault();
      const boundsRect = overlay.getBoundingClientRect();
      const scale = overlayToSource();
      const anchorX =
        ((event.clientX - boundsRect.left) / Math.max(1, boundsRect.width)) * overlay.width * scale;
      const anchorY =
        ((event.clientY - boundsRect.top) / Math.max(1, boundsRect.height)) * overlay.height * scale;
      const factor = event.deltaY < 0 ? 1.06 : 1 / 1.06;
      const bounds = cropBounds();
      const next = scaleCropRect(rect, factor, anchorX, anchorY, bounds);
      change(
        (prev) => ({
          ...prev,
          crop: cropFromSourceRect({
            rotW: bounds.rotW,
            rotH: bounds.rotH,
            aspect: bounds.aspect,
            rect: next,
            aspectTransform: prev.crop.aspect,
          }),
        }),
        { coalesce: true }
      );
    };
    overlay.addEventListener('wheel', onWheel, { passive: false });
    return () => overlay.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cropMode, oriented.width, oriented.height, change]);

  // ---------------- Rendering to a file ----------------
  /** Paints the current recipe at full output resolution. */
  const renderFullSize = useCallback((): HTMLCanvasElement | null => {
    if (!sourceImage || !sourceWidth || !sourceHeight) return null;
    const canvas = document.createElement('canvas');
    renderPhoto(canvas, { image: sourceImage, width: sourceWidth, height: sourceHeight }, doc.edit);
    return canvas;
  }, [sourceImage, sourceWidth, sourceHeight, doc.edit]);

  /**
   * Renders and uploads the current look as a normal image asset.
   *
   * The manual recipe is baked into the file, so the result is an ordinary
   * photo that any other part of the app can use.
   */
  const flatten = useCallback(
    async (): Promise<MediaAsset> => {
      const canvas = renderFullSize();
      if (!canvas) throw new Error('Foto sumber belum siap dirender.');
      const format = doc.edit.output.format;
      const blob = await canvasToBlob(
        canvas,
        format,
        format === 'png' ? 1 : doc.edit.output.quality
      );
      if (!blob) throw new Error('Gagal merender foto ke berkas gambar.');

      const filename = buildPhotoSaveName(format);
      const form = new FormData();
      form.append('file', new File([blob], filename, { type: photoMimeFor(format) }));
      const res = await apiFetch('/api/upload', { method: 'POST', body: form });
      const data = await readJsonBody(res);
      if (!res.ok || !data?.asset) throw new Error(data?.error || 'Gagal menyimpan foto hasil edit.');
      const asset = data.asset as MediaAsset;
      onAssetCreated(asset);
      return asset;
    },
    [renderFullSize, doc.edit.output.format, doc.edit.output.quality, onAssetCreated]
  );

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const asset = await flatten();
      setStatusMsg(`Foto disimpan ke Pustaka Media: ${asset.name}.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan foto.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = async () => {
    setErrorMsg('');
    try {
      const canvas = renderFullSize();
      if (!canvas) throw new Error('Foto sumber belum siap diunduh.');
      const format = doc.edit.output.format;
      const blob = await canvasToBlob(canvas, format, format === 'png' ? 1 : doc.edit.output.quality);
      if (!blob) throw new Error('Gagal menyiapkan berkas unduhan.');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = buildPhotoSaveName(format);
      // Firefox ignores a click on an anchor that is not in the document.
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setStatusMsg('Foto diunduh ke perangkat.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengunduh foto.');
    }
  };

  const handleSendToTimeline = async () => {
    setSaving(true);
    setErrorMsg('');
    try {
      const asset = await flatten();
      onSendToTimeline(asset);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengirim foto ke timeline.');
    } finally {
      setSaving(false);
    }
  };

  const busy = uploading || saving;
  const currentLabels = describePhotoEdit(doc.edit);

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 p-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0f172a] dark:text-slate-100">
            Editor Foto
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Editor manual: crop, putar, warna, teks, dan ukuran hasil — semuanya diproses di browser
            Anda sendiri.
          </p>
        </div>
      </header>

      {(errorMsg || statusMsg) && (
        <div className="space-y-2">
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
          {statusMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)_340px]">
        {/* ---------------- Library ---------------- */}
        <section className="space-y-3 rounded-xl border border-[#e4e7ee] bg-white p-3 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Pustaka Foto</h3>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-2 py-1 text-[10px] font-bold text-white disabled:opacity-60"
            >
              {uploading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Upload className="h-3 w-3" />
              )}
              Unggah
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => void handleUpload(e.target.files)}
            />
          </div>

          <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
            {imageAssets.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                Belum ada foto. Unggah foto atau ambil frame dari video di bawah.
              </p>
            ) : (
              imageAssets.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => selectSource(asset.id)}
                  className={`flex w-full items-center gap-2 rounded-lg border p-1.5 text-left transition-colors ${
                    asset.id === doc.sourceAssetId
                      ? 'border-[#11d6ce] bg-[#e6faf9] dark:bg-[#11d6ce]/10'
                      : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-900'
                  }`}
                >
                  <img src={asset.url} alt="" className="h-9 w-9 shrink-0 rounded object-cover" loading="lazy" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      {asset.name}
                    </span>
                    <span className="block text-[10px] text-slate-400">
                      {asset.width && asset.height ? `${asset.width}x${asset.height}` : asset.source}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>

          <PhotoFramePicker
            videoAssets={videoAssets}
            disabled={busy}
            onGrabbed={(asset) => {
              selectSource(asset.id);
            }}
            onError={setErrorMsg}
            onStatus={setStatusMsg}
          />
        </section>

        {/* ---------------- Canvas ---------------- */}
        <section className="flex flex-col gap-3 rounded-xl border border-[#e4e7ee] bg-white p-3 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleUndo}
                disabled={!historyCanUndo(history)}
                title="Undo (Ctrl+Z)"
                className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2 py-1 text-[11px] font-semibold text-slate-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Undo
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={!historyCanRedo(history)}
                title="Redo (Ctrl+Shift+Z)"
                className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2 py-1 text-[11px] font-semibold text-slate-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                Redo <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <span className="px-1 text-[10px] text-slate-400">
                {history.past.length} langkah
              </span>
              <button
                type="button"
                onClick={() => {
                  setTool((prev) => (prev === 'crop' ? 'none' : 'crop'));
                  if (cropMode) endGesture();
                }}
                disabled={!sourceAsset}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold disabled:opacity-40 ${
                  cropMode
                    ? 'border-[#11d6ce] bg-[#e6faf9] text-[#0da898] dark:bg-[#11d6ce]/10'
                    : 'border-[#e4e7ee] bg-[#f8fafc] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                <Crop className="h-3.5 w-3.5" /> {cropMode ? 'Selesai' : 'Crop'}
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onPointerDown={() => setShowBefore(true)}
                onPointerUp={() => setShowBefore(false)}
                onPointerLeave={() => setShowBefore(false)}
                title="Tahan untuk melihat foto asli"
                className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2 py-1 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <Eye className="h-3.5 w-3.5" /> {showBefore ? 'Foto asli' : 'Tahan: asli'}
              </button>
              <button
                type="button"
                onClick={() => {
                  commit(createPhotoDoc(docRef.current.sourceAssetId), { coalesce: false });
                }}
                disabled={!hasManualEdits}
                className="inline-flex items-center gap-1 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2 py-1 text-[11px] font-semibold text-slate-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <Trash2 className="h-3.5 w-3.5" /> Reset
              </button>
            </div>
          </div>

          {cropMode && (
            <p className="rounded-lg border border-[#11d6ce]/40 bg-[#e6faf9] px-3 py-1.5 text-[11px] text-[#0a7f73] dark:bg-[#11d6ce]/10 dark:text-[#2dd4bf]">
              <strong>Mode Crop</strong> — seret sudut bingkai untuk mengubah ukuran, seret bagian
              tengahnya untuk menggeser, dan gulir (scroll) untuk zoom. Rasio bingkai mengikuti
              pilihan <em>Rasio</em> di panel kanan.
            </p>
          )}

          <div className="relative flex min-h-[300px] flex-1 items-center justify-center rounded-lg bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#ffffff_0%_50%)] bg-[length:20px_20px] p-2 dark:bg-[repeating-conic-gradient(#0f172a_0%_25%,#111827_0%_50%)]">
            {sourceAsset ? (
              <div className="relative inline-block">
                <canvas
                  ref={previewRef}
                  className="block max-h-[56vh] max-w-full rounded"
                  style={{ touchAction: 'none' }}
                />
                <canvas
                  ref={overlayRef}
                  onPointerDown={handlePreviewPointerDown}
                  onPointerMove={handlePreviewPointerMove}
                  onPointerUp={handlePreviewPointerUp}
                  onDoubleClick={handlePreviewDoubleClick}
                  className="absolute inset-0 h-full w-full rounded"
                  style={{ touchAction: 'none', cursor }}
                />
                {loadingSource && (
                  <div className="absolute inset-0 flex items-center justify-center rounded bg-white/60 dark:bg-slate-950/60">
                    <Loader2 className="h-5 w-5 animate-spin text-[#0da898]" />
                  </div>
                )}
              </div>
            ) : (
              <p className="max-w-xs text-center text-xs text-slate-500">
                Pilih foto dari pustaka di kiri, unggah foto baru, atau ambil frame dari video.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!sourceAsset || busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#11d6ce] to-[#04c8f6] px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImageIcon className="h-3.5 w-3.5" />}
              Simpan Foto
            </button>
            <button
              type="button"
              onClick={() => void handleSendToTimeline()}
              disabled={!sourceAsset || busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2.5 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Send className="h-3.5 w-3.5" /> Kirim ke Timeline
            </button>
            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={!sourceAsset || busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e7ee] bg-[#f8fafc] px-2.5 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" /> Unduh
            </button>
            {outputDimensions && (
              <span className="text-[11px] text-slate-400">
                {outputDimensions.width}×{outputDimensions.height} px ·{' '}
                {doc.edit.output.format.toUpperCase()}
              </span>
            )}
          </div>

          {/* ---------------- History ---------------- */}
          <div className="space-y-2 border-t border-[#e4e7ee] pt-3 dark:border-slate-800">
            <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              <HistoryIcon className="h-3.5 w-3.5" /> Riwayat Edit
              <span className="font-normal normal-case text-slate-400">
                (klik untuk kembali ke langkah itu)
              </span>
            </h4>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {historyEntries.map((entry, index) => {
                const asset = assets.find((a) => a.id === entry.sourceAssetId) || null;
                const labels = describePhotoEdit(entry.edit);
                const isCurrent = index === historyEntries.length - 1;
                return (
                  <button
                    key={`${entry.sourceAssetId}_${index}`}
                    type="button"
                    onClick={() => jumpTo(index)}
                    title={labels.join(' · ') || 'Kondisi awal'}
                    className={`w-28 shrink-0 rounded-lg border p-1.5 text-left transition-colors ${
                      isCurrent
                        ? 'border-[#11d6ce] bg-[#e6faf9] dark:bg-[#11d6ce]/10'
                        : 'border-[#e4e7ee] hover:border-[#11d6ce]/60 dark:border-slate-700'
                    }`}
                  >
                    {asset ? (
                      <img src={asset.url} alt="" className="mb-1 h-14 w-full rounded object-cover" />
                    ) : (
                      <span className="mb-1 block h-14 rounded bg-slate-100 dark:bg-slate-800" />
                    )}
                    <span className="block text-[9px] font-semibold uppercase tracking-wide text-slate-400">
                      Langkah {index + 1}
                    </span>
                    <span className="line-clamp-2 block text-[10px] text-slate-600 dark:text-slate-300">
                      {labels.slice(0, 2).join(' · ') || 'Kondisi awal'}
                    </span>
                  </button>
                );
              })}
            </div>
            {currentLabels.length > 0 && (
              <p className="text-[10px] text-slate-400">
                Aktif sekarang: {currentLabels.join(' · ')}
              </p>
            )}
          </div>
        </section>

        {/* ---------------- Tools ---------------- */}
        <section className="space-y-3 rounded-xl border border-[#e4e7ee] bg-white p-3 dark:border-slate-800 dark:bg-slate-950">
          <div className="max-h-[62vh] overflow-y-auto pr-1">
            <PhotoManualTools
              state={doc.edit}
              disabled={busy}
              onChange={change}
              outputDimensions={outputDimensions}
              cropMode={cropMode}
              onToggleCropMode={() => setTool((prev) => (prev === 'crop' ? 'none' : 'crop'))}
              textAreaRef={textAreaRef}
            />
          </div>

          <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-slate-400">
            <Layers className="mt-0.5 h-3 w-3 shrink-0" />
            Semua alat di panel ini diproses di browser dan disimpan sebagai berkas gambar biasa.
          </p>
        </section>
      </div>
    </div>
  );
};
