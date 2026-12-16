import type { LayerCrop, LayerMaskShape, LayerMediaFrame, SceneLayer, StudioSource } from '../../../../shared/production';
import type { CanvasRect, ResizeHandle } from './canvas-geometry';

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ResolvedClip extends PixelRect {
  rx: number;
  ry: number;
  shape: LayerMaskShape;
}

export type FrameAspectPreset = '16:9' | '4:5' | '9:16' | '1:1';

export const FRAME_ASPECT_PRESETS: readonly { id: FrameAspectPreset; label: string; ratio: number }[] = [
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '1:1', label: '1:1', ratio: 1 },
];

export const DEFAULT_LAYER_CROP: Required<LayerCrop> = { top: 0, right: 0, bottom: 0, left: 0, shape: 'rect' };
export const DEFAULT_MEDIA_FRAME: LayerMediaFrame = { x: 0.5, y: 0.5, zoom: 1 };

const PX = 19.2;
const PY = 10.8;
const MAX_CROP_SUM = 95;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const round1 = (value: number) => Math.round(value * 10) / 10;
const round3 = (value: number) => Math.round(value * 1000) / 1000;

export function isCroppableSourceKind(kind?: StudioSource['kind']): boolean {
  return kind === 'camera' || kind === 'screen' || kind === 'image' || kind === 'slideshow' || kind === 'video';
}

export function normalizeLayerCrop(crop?: LayerCrop | null): Required<LayerCrop> {
  if (!crop) return { ...DEFAULT_LAYER_CROP };
  let top = clamp(Number.isFinite(crop.top) ? crop.top : 0, 0, MAX_CROP_SUM);
  let right = clamp(Number.isFinite(crop.right) ? crop.right : 0, 0, MAX_CROP_SUM);
  let bottom = clamp(Number.isFinite(crop.bottom) ? crop.bottom : 0, 0, MAX_CROP_SUM);
  let left = clamp(Number.isFinite(crop.left) ? crop.left : 0, 0, MAX_CROP_SUM);
  if (left + right > MAX_CROP_SUM) {
    const scale = MAX_CROP_SUM / (left + right);
    left *= scale;
    right *= scale;
  }
  if (top + bottom > MAX_CROP_SUM) {
    const scale = MAX_CROP_SUM / (top + bottom);
    top *= scale;
    bottom *= scale;
  }
  return {
    top: round1(top),
    right: round1(right),
    bottom: round1(bottom),
    left: round1(left),
    shape: crop.shape === 'ellipse' ? 'ellipse' : 'rect',
  };
}

export function isDefaultLayerCrop(crop?: LayerCrop | null): boolean {
  if (!crop) return true;
  const n = normalizeLayerCrop(crop);
  return n.top === 0 && n.right === 0 && n.bottom === 0 && n.left === 0 && n.shape === 'rect';
}

export function hasCropInsets(crop?: LayerCrop | null): boolean {
  if (!crop) return false;
  const n = normalizeLayerCrop(crop);
  return n.top > 0 || n.right > 0 || n.bottom > 0 || n.left > 0;
}

export function normalizeMediaFrame(frame?: LayerMediaFrame | null): LayerMediaFrame {
  if (!frame) return { ...DEFAULT_MEDIA_FRAME };
  return {
    x: round3(clamp(Number.isFinite(frame.x) ? frame.x : 0.5, 0, 1)),
    y: round3(clamp(Number.isFinite(frame.y) ? frame.y : 0.5, 0, 1)),
    zoom: round3(clamp(Number.isFinite(frame.zoom) ? frame.zoom : 1, 1, 3)),
  };
}

export function isDefaultMediaFrame(frame?: LayerMediaFrame | null): boolean {
  if (!frame) return true;
  const n = normalizeMediaFrame(frame);
  return Math.abs(n.x - 0.5) < 0.001 && Math.abs(n.y - 0.5) < 0.001 && Math.abs(n.zoom - 1) < 0.001;
}

export function layerPixelBox(layer: Pick<SceneLayer, 'x' | 'y' | 'width' | 'height'>): PixelRect {
  return { x: layer.x * PX, y: layer.y * PY, w: layer.width * PX, h: layer.height * PY };
}

/** Resolves the visible masked clip region inside a layer box (in 1920 × 1080 pixels). */
export function resolveLayerClip(layer: Pick<SceneLayer, 'radius' | 'crop'>, box: PixelRect): ResolvedClip {
  const crop = normalizeLayerCrop(layer.crop);
  const x = box.x + box.w * (crop.left / 100);
  const y = box.y + box.h * (crop.top / 100);
  const w = Math.max(1, box.w * (1 - (crop.left + crop.right) / 100));
  const h = Math.max(1, box.h * (1 - (crop.top + crop.bottom) / 100));
  if (crop.shape === 'ellipse') {
    return { x, y, w, h, rx: w / 2, ry: h / 2, shape: 'ellipse' };
  }
  const r = Math.max(0, Math.min(layer.radius, w / 2, h / 2));
  return { x, y, w, h, rx: r, ry: r, shape: 'rect' };
}

/** Resolves where source media paints inside/around the layer box (in 1920 × 1080 pixels). */
export function resolveMediaDrawRect(
  layer: Pick<SceneLayer, 'fit' | 'mediaFrame'>,
  box: PixelRect,
  mediaWidth: number,
  mediaHeight: number,
  /** Live focus that replaces the saved one this frame (speaker tracking). */
  liveFrame?: LayerMediaFrame | null,
): PixelRect {
  const mw = mediaWidth > 0 ? mediaWidth : 1920;
  const mh = mediaHeight > 0 ? mediaHeight : 1080;
  // A live frame is already clamped; it is not rounded like a saved one, so
  // slow tracking pans move by sub-pixel steps instead of visible jumps.
  const frame = liveFrame ?? normalizeMediaFrame(layer.mediaFrame);
  const baseScale = layer.fit === 'cover' ? Math.max(box.w / mw, box.h / mh) : Math.min(box.w / mw, box.h / mh);
  const scale = baseScale * frame.zoom;
  const w = mw * scale;
  const h = mh * scale;
  return {
    x: box.x + (box.w - w) * frame.x,
    y: box.y + (box.h - h) * frame.y,
    w,
    h,
  };
}

/** Traces a clip path supporting sharp rects, uniform rounded rects, ellipses, and intermediate morph shapes. */
export function traceMaskPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rx: number, ry: number) {
  const safeW = Math.max(0.5, w);
  const safeH = Math.max(0.5, h);
  const crx = clamp(rx, 0, safeW / 2);
  const cry = clamp(ry, 0, safeH / 2);
  ctx.beginPath();
  if (crx >= safeW / 2 - 0.05 && cry >= safeH / 2 - 0.05 && typeof ctx.ellipse === 'function') {
    ctx.ellipse(x + safeW / 2, y + safeH / 2, safeW / 2, safeH / 2, 0, 0, Math.PI * 2);
    return;
  }
  if (Math.abs(crx - cry) < 0.05) {
    ctx.roundRect(x, y, safeW, safeH, crx <= 0.05 ? 0 : crx);
    return;
  }
  ctx.moveTo(x + crx, y);
  ctx.lineTo(x + safeW - crx, y);
  ctx.ellipse(x + safeW - crx, y + cry, crx, cry, 0, -Math.PI / 2, 0);
  ctx.lineTo(x + safeW, y + safeH - cry);
  ctx.ellipse(x + safeW - crx, y + safeH - cry, crx, cry, 0, 0, Math.PI / 2);
  ctx.lineTo(x + crx, y + safeH);
  ctx.ellipse(x + crx, y + safeH - cry, crx, cry, 0, Math.PI / 2, Math.PI);
  ctx.lineTo(x, y + cry);
  ctx.ellipse(x + crx, y + cry, crx, cry, 0, Math.PI, Math.PI * 1.5);
  ctx.closePath();
}

/** CSS clip-path matching resolveLayerClip for DOM previews (ScenePoster / cards). */
export function layerClipPathCss(layer: Pick<SceneLayer, 'width' | 'height' | 'radius' | 'crop'>): string | undefined {
  const crop = normalizeLayerCrop(layer.crop);
  if (isDefaultLayerCrop(crop)) return undefined;
  if (crop.shape === 'ellipse') {
    const rx = Math.max(0.5, (100 - crop.left - crop.right) / 2);
    const ry = Math.max(0.5, (100 - crop.top - crop.bottom) / 2);
    const cx = crop.left + rx;
    const cy = crop.top + ry;
    return `ellipse(${round3(rx)}% ${round3(ry)}% at ${round3(cx)}% ${round3(cy)}%)`;
  }
  const cw = Math.max(1, layer.width * PX * (1 - (crop.left + crop.right) / 100));
  const ch = Math.max(1, layer.height * PY * (1 - (crop.top + crop.bottom) / 100));
  const rCqw = round3(Math.max(0, Math.min(layer.radius, cw / 2, ch / 2)) / PX);
  return `inset(${crop.top}% ${crop.right}% ${crop.bottom}% ${crop.left}% round ${rCqw}cqw)`;
}

/** CSS object-fit/object-position/transform matching resolveMediaDrawRect exactly. */
export function layerMediaCss(layer: Pick<SceneLayer, 'fit' | 'mediaFrame'>): Record<string, string> {
  const frame = normalizeMediaFrame(layer.mediaFrame);
  const posX = `${round3(frame.x * 100)}%`;
  const posY = `${round3(frame.y * 100)}%`;
  const style: Record<string, string> = {
    objectFit: layer.fit,
    objectPosition: `${posX} ${posY}`,
  };
  if (frame.zoom > 1.0001) {
    style.transform = `scale(${frame.zoom})`;
    style.transformOrigin = `${posX} ${posY}`;
  }
  return style;
}

/** Computes a clean frame geometry patch for an aspect ratio preset while keeping the layer centered and on-canvas. */
export function frameAspectPresetPatch(layer: SceneLayer, preset: FrameAspectPreset, preserveFit = false): Partial<SceneLayer> {
  const target = FRAME_ASPECT_PRESETS.find(item => item.id === preset);
  if (!target) return {};
  const cx = (layer.x + layer.width / 2) * PX;
  const cy = (layer.y + layer.height / 2) * PY;
  let hPx = clamp(layer.height * PY, 108, 1080);
  let wPx = hPx * target.ratio;
  if (wPx > 1920) {
    wPx = 1920;
    hPx = wPx / target.ratio;
  }
  if (hPx > 1080) {
    hPx = 1080;
    wPx = hPx * target.ratio;
  }
  const width = clamp(Math.round(wPx) / PX, 1, 200);
  const height = clamp(Math.round(hPx) / PY, 1, 200);
  const wasOnCanvas = layer.x >= -0.5 && layer.y >= -0.5 && layer.x + layer.width <= 100.5 && layer.y + layer.height <= 100.5;
  const rawX = (cx - wPx / 2) / PX;
  const rawY = (cy - hPx / 2) / PY;
  const x = Math.round((wasOnCanvas ? clamp(rawX, 0, Math.max(0, 100 - width)) : clamp(rawX, -100, 100)) * PX) / PX;
  const y = Math.round((wasOnCanvas ? clamp(rawY, 0, Math.max(0, 100 - height)) : clamp(rawY, -100, 100)) * PY) / PY;
  const existingShape = layer.crop?.shape === 'ellipse' ? 'ellipse' : 'rect';
  return {
    x,
    y,
    width,
    height,
    ...(preserveFit ? {} : { fit: 'cover' as const }),
    crop: existingShape === 'ellipse' ? { top: 0, right: 0, bottom: 0, left: 0, shape: 'ellipse' } : null,
  };
}

/** Updates a single side or shape of a layer's crop safely without exceeding 95% total per axis. */
export function patchLayerCrop(
  current: LayerCrop | null | undefined,
  patch: Partial<LayerCrop>,
): LayerCrop | null {
  const base = normalizeLayerCrop(current);
  const next: Required<LayerCrop> = { ...base };
  if (patch.shape !== undefined) next.shape = patch.shape === 'ellipse' ? 'ellipse' : 'rect';
  if (patch.left !== undefined && Number.isFinite(patch.left)) next.left = round1(clamp(patch.left, 0, MAX_CROP_SUM - next.right));
  if (patch.right !== undefined && Number.isFinite(patch.right)) next.right = round1(clamp(patch.right, 0, MAX_CROP_SUM - next.left));
  if (patch.top !== undefined && Number.isFinite(patch.top)) next.top = round1(clamp(patch.top, 0, MAX_CROP_SUM - next.bottom));
  if (patch.bottom !== undefined && Number.isFinite(patch.bottom)) next.bottom = round1(clamp(patch.bottom, 0, MAX_CROP_SUM - next.top));
  return isDefaultLayerCrop(next) ? null : next;
}

/** Updates a layer's focal framing (x, y, zoom) cleanly. */
export function patchMediaFrame(
  current: LayerMediaFrame | null | undefined,
  patch: Partial<LayerMediaFrame>,
): LayerMediaFrame | null {
  const base = normalizeMediaFrame(current);
  const next = normalizeMediaFrame({
    x: patch.x ?? base.x,
    y: patch.y ?? base.y,
    zoom: patch.zoom ?? base.zoom,
  });
  return isDefaultMediaFrame(next) ? null : next;
}

/** Adjusts crop insets while dragging an edge or corner crop handle on the canvas. */
export function dragCropHandle(
  initial: LayerCrop | null | undefined,
  handle: ResizeHandle,
  dxLayerPct: number,
  dyLayerPct: number,
  snap = true,
): Required<LayerCrop> {
  const base = normalizeLayerCrop(initial);
  const next = { ...base };
  const snapZero = (value: number) => (snap && value < 0.8 ? 0 : value);
  if (handle.includes('w')) next.left = round1(snapZero(clamp(base.left + dxLayerPct, 0, MAX_CROP_SUM - base.right)));
  if (handle.includes('e')) next.right = round1(snapZero(clamp(base.right - dxLayerPct, 0, MAX_CROP_SUM - base.left)));
  if (handle.includes('n')) next.top = round1(snapZero(clamp(base.top + dyLayerPct, 0, MAX_CROP_SUM - base.bottom)));
  if (handle.includes('s')) next.bottom = round1(snapZero(clamp(base.bottom - dyLayerPct, 0, MAX_CROP_SUM - base.top)));
  return next;
}

/**
 * Pans the media inside its masked window when dragging inside the crop area on canvas.
 * When the image overflows the box (portrait/zoomed), adjusts mediaFrame focal anchor.
 * When an axis has no overflow but has edge crop, shifts the layer under the stationary mask.
 */
export function dragPanInCrop(
  initialLayer: CanvasRect & Pick<SceneLayer, 'fit'>,
  initialCrop: LayerCrop | null | undefined,
  initialFrame: LayerMediaFrame | null | undefined,
  dxCanvasPct: number,
  dyCanvasPct: number,
  mediaAspect = 16 / 9,
  allowMediaFrame = true,
): { rect: CanvasRect; crop: LayerCrop | null; mediaFrame: LayerMediaFrame | null } {
  const crop = normalizeLayerCrop(initialCrop);
  const frame = normalizeMediaFrame(initialFrame);
  const box: PixelRect = {
    x: initialLayer.x * PX,
    y: initialLayer.y * PY,
    w: initialLayer.width * PX,
    h: initialLayer.height * PY,
  };
  const draw = resolveMediaDrawRect({ fit: initialLayer.fit, mediaFrame: frame }, box, mediaAspect * 1000, 1000);
  const nextRect: CanvasRect = { x: initialLayer.x, y: initialLayer.y, width: initialLayer.width, height: initialLayer.height };
  const nextCrop = { ...crop };
  const nextFrame = { ...frame };

  const panRangeX = allowMediaFrame ? box.w - draw.w : 0;
  const dxPx = dxCanvasPct * PX;
  if (Math.abs(panRangeX) > 1) {
    nextFrame.x = round3(clamp(frame.x + dxPx / panRangeX, 0, 1));
  } else if (crop.left + crop.right > 0.1 && initialLayer.width > 0) {
    const requestedLayerPct = (dxCanvasPct / initialLayer.width) * 100;
    const minShift = Math.max(-crop.right, ((-100 - initialLayer.x) / initialLayer.width) * 100);
    const maxShift = Math.min(crop.left, ((100 - initialLayer.x) / initialLayer.width) * 100);
    const shiftLayerPct = clamp(requestedLayerPct, minShift, maxShift);
    const shiftCanvasPct = (shiftLayerPct * initialLayer.width) / 100;
    nextRect.x = Math.round(clamp(initialLayer.x + shiftCanvasPct, -100, 100) * PX) / PX;
    nextCrop.left = round1(clamp(crop.left - shiftLayerPct, 0, MAX_CROP_SUM));
    nextCrop.right = round1(clamp(crop.right + shiftLayerPct, 0, MAX_CROP_SUM));
  }

  const panRangeY = allowMediaFrame ? box.h - draw.h : 0;
  const dyPx = dyCanvasPct * PY;
  if (Math.abs(panRangeY) > 1) {
    nextFrame.y = round3(clamp(frame.y + dyPx / panRangeY, 0, 1));
  } else if (crop.top + crop.bottom > 0.1 && initialLayer.height > 0) {
    const requestedLayerPct = (dyCanvasPct / initialLayer.height) * 100;
    const minShift = Math.max(-crop.bottom, ((-100 - initialLayer.y) / initialLayer.height) * 100);
    const maxShift = Math.min(crop.top, ((100 - initialLayer.y) / initialLayer.height) * 100);
    const shiftLayerPct = clamp(requestedLayerPct, minShift, maxShift);
    const shiftCanvasPct = (shiftLayerPct * initialLayer.height) / 100;
    nextRect.y = Math.round(clamp(initialLayer.y + shiftCanvasPct, -100, 100) * PY) / PY;
    nextCrop.top = round1(clamp(crop.top - shiftLayerPct, 0, MAX_CROP_SUM));
    nextCrop.bottom = round1(clamp(crop.bottom + shiftLayerPct, 0, MAX_CROP_SUM));
  }

  return {
    rect: nextRect,
    crop: isDefaultLayerCrop(nextCrop) ? null : nextCrop,
    mediaFrame: allowMediaFrame && !isDefaultMediaFrame(nextFrame) ? nextFrame : null,
  };
}
