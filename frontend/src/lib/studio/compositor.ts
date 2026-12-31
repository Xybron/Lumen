import type { AnimationPose, ProductionState, SceneLayer, StudioScene, StudioSource } from '../../../../shared/production';
import { watch } from 'vue';
import type { Item } from '@/types';
import { drawBackground, keepBackgrounds } from '../background-art';
import { fontVersion } from '../fonts';
import { drawPresentationGraphics } from '../presentation-graphics';
import { clearPresentationTextLayouts, drawPresentationGradient, drawPresentationText, hasStructuredPresentation, presentationFrame, PRESENTATION_FRAME, type PresentationFrame, type PresentationRenderContext } from '../presentation-slide';
import { hasLayout } from '../slide-text';
import { SourceBank, type MediaInput, type SceneSourceBank } from './sources';
import { blendScenes, sceneSourceWeights, transitionProgress, weightedScene, type SceneWeight } from './transition';
import { AnimationRunTracker, animationTotalMs, entranceOver, sampleAnimation } from './animation';
import { resolveLayerClip, resolveMediaDrawRect, traceMaskPath, type PixelRect } from './layer-crop';
import { paintSlideshow } from './slideshow';
import { captureActiveMorphSnapshot, captureSceneSnapshot, channelLayerStyleMatches, createProgramMorph, morphOnFadeEnabled, sampleMorphFrame, type CapturedMorphLayer, type ProgramMorph } from './morph';
import { createScriptureLayoutCache } from './scripture-design';
import { createLyricsLayoutCache } from './lyrics-design';
import type { LayerTextBlock } from './layer-text-layout';
import { channelText, layoutChannelOverlay, type ChannelOverlayLayout } from './channel-overlay';
import { drawTimer } from '../timer-render';
import { drawPreparedText, measureStyledText, prepareTextLine, textFont, textMetricsKey, transformText, type PreparedTextLine, type TextOptions } from './text-style';
import { resolveTextPadding, type TextPaddingInsets } from './text-padding';
import { blendProgramPictures, programPictureSources, withProgramInsert, type ProgramPicture } from './program-picture';
import { ProgramVideos, type Player, type ProgramVideo } from './program-videos';
import { VideoShowings, leadingVideos, type OncePicture } from './video-showings';
import { outputAudioEnabled, sourceAudioWeight } from './audio-routing';
import { BroadcastVideoSource, StreamCadence, captureCanvasFrames } from './broadcast-capture';
import { ProgramFrameTiming } from './program-frame-timing';
import { SpeakerTracking } from './speaker-tracking';
import type { BroadcastProfile } from '../../../../shared/broadcast';
import { onceRun } from '../../../../shared/workflows.js';
import { PROGRAM_MONITOR_OUTPUT_ID, PROGRAM_MONITOR_WIDTH, PROGRAM_MONITOR_HEIGHT, PROGRAM_MONITOR_FRAME_RATE } from '../../../../shared/program-monitor.js';
import { MULTIVIEW_OUTPUT_ID, MULTIVIEW_COLUMNS, MULTIVIEW_TILE_WIDTH, MULTIVIEW_TILE_HEIGHT,
  multiviewCanvasSize, multiviewSlots } from '../../../../shared/multiview-layout';

function drawFitted(ctx: CanvasRenderingContext2D, media: CanvasImageSource, x: number, y: number, w: number, h: number, fit: 'cover' | 'contain' | 'fill', position = { x: .5, y: .5 }) {
  const m = media as HTMLVideoElement & HTMLImageElement;
  const mw = m.videoWidth || m.naturalWidth || m.width, mh = m.videoHeight || m.naturalHeight || m.height;
  if (!mw || !mh) return;
  if (fit === 'fill') { try { ctx.drawImage(media, x, y, w, h); } catch { /* media is not ready */ } return; }
  const scale = fit === 'cover' ? Math.max(w / mw, h / mh) : Math.min(w / mw, h / mh);
  try { ctx.drawImage(media, x + (w - mw * scale) * position.x, y + (h - mh * scale) * position.y, mw * scale, mh * scale); } catch { /* media is not ready */ }
}

function mediaElementSize(media: CanvasImageSource): { width: number; height: number } | null {
  const m = media as HTMLVideoElement & HTMLImageElement;
  const width = m.videoWidth || m.naturalWidth || m.width;
  const height = m.videoHeight || m.naturalHeight || m.height;
  return width > 0 && height > 0 ? { width, height } : null;
}

function drawSourceMedia(ctx: CanvasRenderingContext2D, media: CanvasImageSource, layer: SceneLayer, bank: SceneSourceBank, w: number, h: number, drawOverride?: PixelRect) {
  if (drawOverride) {
    try { ctx.drawImage(media, drawOverride.x, drawOverride.y, drawOverride.w, drawOverride.h); } catch { /* media is not ready */ }
    return;
  }
  const size = mediaElementSize(media);
  if (!size) return;
  const box = { x: 0, y: 0, w, h };
  const rect = resolveMediaDrawRect(layer, box, size.width, size.height, bank.liveMediaFrame?.(layer, box, size.width, size.height));
  try { ctx.drawImage(media, rect.x, rect.y, rect.w, rect.h); } catch { /* media is not ready */ }
}

function textLines(ctx: CanvasRenderingContext2D, text: string, width: number, measure = (value: string) => ctx.measureText(value).width, breakLongWords = false) {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next) > width) { lines.push(line); line = ''; }
      if (breakLongWords && measure(word) > width) {
        if (line) line += ' ';
        for (const character of word) {
          if (line && measure(line + character) > width) { lines.push(line); line = ''; }
          line += character;
        }
      } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines;
}

type TextStyle = Pick<SceneLayer, 'fontWeight' | 'fontSize' | 'color' | 'align' | 'text'> & TextOptions;
let wrappedText = new WeakMap<TextStyle, { width: number; height: number; font: string; text: string; insets: TextPaddingInsets; lines: PreparedTextLine[] }>();
function drawText(ctx: CanvasRenderingContext2D, style: TextStyle, w: number, h: number, bank?: SceneSourceBank) {
  const font = textFont(style, style.fontSize, style.fontWeight), content = transformText(style.text, style);
  ctx.font = font;
  const metrics = font + textMetricsKey(style);
  let cached = wrappedText.get(style);
  if (!cached || cached.width !== w || cached.height !== h || cached.font !== metrics || cached.text !== content) {
    const measure = (value: string) => measureStyledText(ctx, value, style, style.fontSize, style.fontWeight);
    const insets = resolveTextPadding(w, h, style.textPadding);
    cached = { width: w, height: h, font: metrics, text: content, insets,
      lines: textLines(ctx, content, Math.max(1, w - insets.left - insets.right), measure, !!style.textPadding)
      .map(line => prepareTextLine(ctx, line, style, style.fontSize, style.fontWeight)) };
    wrappedText.set(style, cached);
  }
  const { lines, insets } = cached, lineHeight = style.fontSize * (style.lineHeight ?? 1.24);
  const contentWidth = Math.max(1, w - insets.left - insets.right), contentHeight = Math.max(1, h - insets.top - insets.bottom);
  const x = insets.left + (style.align === 'left' ? 0 : style.align === 'right' ? contentWidth : contentWidth / 2);
  const available = Math.max(0, contentHeight - lines.length * lineHeight);
  const top = insets.top + lineHeight / 2 + (style.verticalAlign === 'top' ? 0 : style.verticalAlign === 'bottom' ? available : available / 2);
  const paint = (target: CanvasRenderingContext2D) => {
    target.fillStyle = style.color; target.textBaseline = 'middle';
    lines.forEach((line, i) => drawPreparedText(target, line, x, top + i * lineHeight, style.fontSize, style.fontWeight, style, style.align));
  };
  if (style.textPadding) { ctx.save(); ctx.beginPath(); ctx.rect(insets.left, insets.top, contentWidth, contentHeight); ctx.clip(); }
  paintStyledText(ctx, bank, cached, style, w, h, paint,
    { top: top - style.fontSize, bottom: top + Math.max(0, lines.length - 1) * lineHeight + style.fontSize });
  if (style.textPadding) ctx.restore();
}

// The source bank supplies a new Item when the channel content changes. Keep
// the fitted text for that snapshot, independent of its moving background.
interface SlideText { width: number; height: number; body: TextStyle; reference?: TextStyle; credit?: TextStyle }
let slideText = new WeakMap<Item, SlideText>();
function fitSize(ctx: CanvasRenderingContext2D, text: string, width: number, height: number,
  size: number, weight: number, step: number) {
  while (size > 4) {
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.font = `${weight} ${size}px sans-serif`;
    if (textLines(ctx, text, width).length * size * 1.24 <= height) break;
    size -= step;
  }
  return size;
}
function fittedSlideText(ctx: CanvasRenderingContext2D, item: Item, w: number, h: number): SlideText {
  const cached = slideText.get(item);
  if (cached && cached.width === w && cached.height === h) return cached;
  const text = channelText(item);
  const size = ({ sm: 42, md: 54, lg: 68, xl: 82, '2xl': 100 })[item.typography?.size ?? 'lg'];
  const style = { fontWeight: item.typography?.weight ?? 500, color: item.color ?? '#ffffff', align: item.typography?.align ?? 'center' };
  const layout: SlideText = { width: w, height: h, body: { ...style, text, fontSize: fitSize(ctx, text, w * .86, h * .66, size, style.fontWeight, 2) } };
  if (item.reference) layout.reference = { ...style, text: item.reference, fontSize: 28 };
  if (item.id.startsWith('cue_') && item.subtitle) {
    layout.credit = { ...style, text: item.subtitle, fontSize: fitSize(ctx, item.subtitle, w * .84, h * .06, 18, 500, 1) };
  }
  slideText.set(item, layout);
  return layout;
}

export function drawPresentationItem(ctx: CanvasRenderingContext2D, item: Item, bank: SceneSourceBank, video: HTMLVideoElement | null, w: number, h: number,
  context: PresentationRenderContext = {}, frame: Readonly<PresentationFrame> = PRESENTATION_FRAME) {
  const bg = item.background;
  // Text settings of its own leave the background of a slide without a layout as it was.
  const structured = hasStructuredPresentation(item), layout = !item.id.startsWith('cue_') && hasLayout(item);
  ctx.fillStyle = bg?.color ?? (layout ? '#0a0a0c' : '#121820'); ctx.fillRect(0, 0, w, h);
  if (bg?.kind === 'image' && bg.src) drawFitted(ctx, bank.image(bg.src), 0, 0, w, h, bg.fit ?? 'cover');
  if (bg?.kind === 'video' && video) drawFitted(ctx, video, 0, 0, w, h, bg.fit ?? 'cover');
  if (bg?.kind === 'gradient' && !drawBackground(ctx, bg.gradient, w, h)) {
    const colors = bg.gradient?.match(/#[a-fA-F0-9]{6}/g) ?? ['#101923', '#243a40'];
    const gradient = ctx.createLinearGradient(0, 0, w, h);
    colors.forEach((color, i) => gradient.addColorStop(i / Math.max(1, colors.length - 1), color));
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, w, h);
  }
  const overlay = bg?.overlayOpacity ?? (layout ? .35 : 0);
  if (overlay) { ctx.fillStyle = `rgba(0,0,0,${overlay})`; ctx.fillRect(0, 0, w, h); }
  if (['image', 'video'].includes(item.type)) return;
  if (structured) { drawPresentationText(ctx, item, context, w, h, frame); return; }
  const text = fittedSlideText(ctx, item, w, h);
  ctx.save(); ctx.translate(w * 0.07, h * 0.14);
  drawText(ctx, text.body, w * 0.86, h * 0.66); ctx.restore();
  if (text.reference) {
    ctx.save(); ctx.translate(w * 0.08, h * 0.83);
    drawText(ctx, text.reference, w * 0.84, h * 0.06); ctx.restore();
  }
  if (text.credit) {
    ctx.save(); ctx.translate(w * 0.08, h * 0.92); ctx.globalAlpha *= .65;
    drawText(ctx, text.credit, w * .84, h * .06); ctx.restore();
  }
}

export function paintScene(canvas: HTMLCanvasElement, scene: StudioScene | null, bank: SceneSourceBank, blank = false, elapsedMs: number | null = null) {
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.setTransform(canvas.width / 1920, 0, 0, canvas.height / 1080, 0, 0);
  ctx.globalAlpha = 1; ctx.fillStyle = blank ? '#000000' : scene?.background ?? '#090b0e'; ctx.fillRect(0, 0, 1920, 1080);
  if (!scene || blank) return;
  if (scene.backgroundGradient) drawBackground(ctx, scene.backgroundGradient, 1920, 1080);
  paintLayers(ctx, scene.layers, bank, elapsedMs);
}

/** Small final-pose scene drafts, not new output buses or animation runs. */
export function paintMultiview(canvas: HTMLCanvasElement, scenes: readonly StudioScene[], bank: SceneSourceBank) {
  const size = multiviewCanvasSize(scenes.length);
  if (canvas.width !== size.width) canvas.width = size.width;
  if (canvas.height !== size.height) canvas.height = size.height;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#090b0e'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  multiviewSlots(scenes).forEach((scene, index) => {
    if (!scene) return;
    const x = index % MULTIVIEW_COLUMNS * MULTIVIEW_TILE_WIDTH;
    const y = Math.floor(index / MULTIVIEW_COLUMNS) * MULTIVIEW_TILE_HEIGHT;
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, MULTIVIEW_TILE_WIDTH, MULTIVIEW_TILE_HEIGHT); ctx.clip();
    ctx.translate(x, y); ctx.scale(MULTIVIEW_TILE_WIDTH / 1920, MULTIVIEW_TILE_HEIGHT / 1080);
    ctx.fillStyle = scene.background; ctx.fillRect(0, 0, 1920, 1080);
    if (scene.backgroundGradient) drawBackground(ctx, scene.backgroundGradient, 1920, 1080);
    paintLayers(ctx, scene.layers, bank, null);
    ctx.restore();
  });
}

function paintLayers(ctx: CanvasRenderingContext2D, layers: SceneLayer[], bank: SceneSourceBank, elapsedMs: number | null, alphaMultiplier = 1) {
  for (const layer of layers) {
    if (layer.visible) paintLayer(ctx, layer, bank, sampleAnimation(layer.animation, elapsedMs), alphaMultiplier);
  }
}

function paintLayer(ctx: CanvasRenderingContext2D, layer: SceneLayer, bank: SceneSourceBank, pose: AnimationPose, alphaMultiplier = 1) {
  const x = layer.x * 19.2, y = layer.y * 10.8, w = layer.width * 19.2, h = layer.height * 10.8;
  if (pose.opacity <= 0) return;
  const alpha = layer.opacity * pose.opacity * alphaMultiplier;
  if (alpha <= 0.001) return;
  ctx.save(); ctx.translate(x + pose.x + w / 2, y + pose.y + h / 2);
  ctx.rotate(pose.rotation * Math.PI / 180); ctx.scale(pose.scale, pose.scale); ctx.translate(-w / 2, -h / 2);
  ctx.globalAlpha = alpha;
  const input = layer.sourceId ? bank.inputs.get(layer.sourceId) : undefined;
  const clearBackground = layer.background.length === 9 && layer.background.endsWith('00');
  const multipleDraws = !!layer.backgroundGradient || !!layer.mediaBackground || layer.kind !== 'shape' && (!clearBackground || input?.source.kind === 'channel' || input?.source.kind === 'slideshow');
  if (ctx.globalAlpha > 0 && ctx.globalAlpha < 1 && multipleDraws) {
    // Opacity belongs to the complete element, not each overlapping draw.
    // Rendering its fill and text/media separately at half alpha would tint
    // text with its own background and disagree with the editor's CSS pose.
    const surface = opacitySurface(bank, w, h), surfaceContext = surface.getContext('2d')!;
    surfaceContext.setTransform(1, 0, 0, 1, 0, 0);
    surfaceContext.globalAlpha = 1;
    surfaceContext.clearRect(0, 0, Math.ceil(w), Math.ceil(h));
    drawLayerContent(surfaceContext, layer, bank, w, h);
    ctx.drawImage(surface, 0, 0, w, h, 0, 0, w, h);
  } else {
    drawLayerContent(ctx, layer, bank, w, h);
  }
  ctx.restore();
}

function layerHasVisibleFill(layer: SceneLayer): boolean {
  if ((layer.fillOpacity ?? 1) <= 0) return false;
  if (layer.backgroundGradient || layer.mediaBackground) return true;
  return !(layer.background.length === 9 && layer.background.endsWith('00'));
}

function paintCapturedLayer(ctx: CanvasRenderingContext2D, captured: CapturedMorphLayer, bank: SceneSourceBank, alphaMultiplier: number) {
  const alpha = captured.opacity * alphaMultiplier;
  if (alpha <= 0.001) return;
  const { layer, box, clip, rotation, drawOverride } = captured;
  const input = layer.sourceId ? bank.inputs.get(layer.sourceId) : undefined;
  const localClip = { x: clip.x - box.x, y: clip.y - box.y, w: clip.w, h: clip.h, rx: clip.rx, ry: clip.ry };
  const localDraw = drawOverride ? { x: drawOverride.x - box.x, y: drawOverride.y - box.y, w: drawOverride.w, h: drawOverride.h } : undefined;
  const multipleDraws = layerHasVisibleFill(layer) && (layer.kind !== 'shape' || !!layer.mediaBackground) || input?.source.kind === 'channel' || input?.source.kind === 'slideshow';
  ctx.save();
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
  if (Math.abs(rotation) > 0.01) ctx.rotate(rotation * Math.PI / 180);
  ctx.translate(-box.w / 2, -box.h / 2);
  ctx.globalAlpha = alpha;
  if (alpha < 1 && multipleDraws) {
    const surface = opacitySurface(bank, box.w, box.h), surfaceContext = surface.getContext('2d')!;
    surfaceContext.setTransform(1, 0, 0, 1, 0, 0);
    surfaceContext.globalAlpha = 1;
    surfaceContext.clearRect(0, 0, Math.ceil(box.w), Math.ceil(box.h));
    drawLayerContent(surfaceContext, layer, bank, box.w, box.h, localClip, localDraw);
    ctx.drawImage(surface, 0, 0, box.w, box.h, 0, 0, box.w, box.h);
  } else {
    drawLayerContent(ctx, layer, bank, box.w, box.h, localClip, localDraw);
  }
  ctx.restore();
}

// One reusable alpha surface per renderer/source bank. It grows only when
// needed, avoiding canvas allocation/resizing for every layer on every frame.
// Fully opaque elements and single-draw transparent elements bypass it.
const opacitySurfaces = new WeakMap<SceneSourceBank, HTMLCanvasElement>();
function opacitySurface(bank: SceneSourceBank, width: number, height: number) {
  let surface = opacitySurfaces.get(bank);
  if (!surface) { surface = document.createElement('canvas'); opacitySurfaces.set(bank, surface); }
  if (surface.width < width) surface.width = Math.ceil(width);
  if (surface.height < height) surface.height = Math.ceil(height);
  return surface;
}
const fillSurfaces = new WeakMap<SceneSourceBank, HTMLCanvasElement>();
function drawLayerFill(ctx: CanvasRenderingContext2D, layer: SceneLayer, bank: SceneSourceBank, w: number, h: number) {
  const paint = (target: CanvasRenderingContext2D) => {
    target.fillStyle = layer.background; target.fillRect(0, 0, w, h);
    if (layer.backgroundGradient) drawPresentationGradient(target, layer.backgroundGradient, w, h);
    const background = layer.mediaBackground;
    if (!background) return;
    const media = bank.layerBackground?.(layer) ?? (background.kind === 'image' ? bank.image(background.url) : undefined);
    if (media) {
      target.save();
      // Brightness affects only the media pixels. Letterboxing and alpha remain
      // transparent, even with a dimmed PNG or alpha video.
      target.filter = `brightness(${1 - background.dim})`;
      drawFitted(target, media, 0, 0, w, h, background.fit, background.position);
      target.restore();
    }
  };
  if ((layer.fillOpacity ?? 1) >= 1) { paint(ctx); return; }
  if (layer.fillOpacity === 0) return;
  // Composite fill once, so fill opacity never changes the text or accumulates
  // where a legacy solid background overlaps media.
  let canvas = fillSurfaces.get(bank);
  if (!canvas) { canvas = document.createElement('canvas'); fillSurfaces.set(bank, canvas); }
  if (canvas.width < w) canvas.width = Math.ceil(w);
  if (canvas.height < h) canvas.height = Math.ceil(h);
  const target = canvas.getContext('2d')!;
  target.clearRect(0, 0, canvas.width, canvas.height); paint(target);
  ctx.save(); ctx.globalAlpha *= layer.fillOpacity ?? 1;
  ctx.drawImage(canvas, 0, 0, w, h, 0, 0, w, h); ctx.restore();
}
function drawLayerContent(
  ctx: CanvasRenderingContext2D,
  layer: SceneLayer,
  bank: SceneSourceBank,
  w: number,
  h: number,
  clipOverride?: { x: number; y: number; w: number; h: number; rx: number; ry: number },
  drawOverride?: PixelRect,
) {
  const input = layer.sourceId ? bank.inputs.get(layer.sourceId) : undefined;
  const channel = layer.kind === 'source' && input?.source.kind === 'channel';
  const item = channel ? bank.channelItem(input) : undefined;
  const timer = channel ? bank.timer?.(input) : undefined;
  const clip = clipOverride ?? resolveLayerClip(layer, { x: 0, y: 0, w, h });
  if (timer) {
    ctx.save(); traceMaskPath(ctx, clip.x, clip.y, clip.w, clip.h, clip.rx, clip.ry); ctx.clip();
    drawTimer(ctx, timer.snapshot.config, timer.snapshot.runtime, timer.now, w, h, layer.channelStyle === 'overlay', layer.channelStyle === 'overlay' && layer.timerUseChannelStyle === false ? layer.color : undefined);
    ctx.restore(); return;
  }
  // Dedicated worship channels supply content only, including legacy layers
  // that once requested a channel theme. Studio owns every design property.
  const styledText = channel && (bank.isTextChannel(input) || layer.channelStyle === 'overlay');
  // Clearing live content reveals underlying camera/media, never a stale fill.
  if (!item && (styledText || channel && bank.isNotesChannel?.(input))) return;
  ctx.save();
  traceMaskPath(ctx, clip.x, clip.y, clip.w, clip.h, clip.rx, clip.ry); ctx.clip();
  drawLayerFill(ctx, layer, bank, w, h);
  if (layer.kind === 'text') drawText(ctx, layer, w, h, bank);
  else if (layer.kind === 'source' && layer.sourceId) {
    if (channel) {
      if (item && styledText) drawChannelOverlay(ctx, item, layer, bank, input, w, h);
      else if (item) {
        // A slide in a box that is not 16:9 reflows to the box's shape rather than stretching.
        const frame = presentationFrame(w, h);
        ctx.save(); ctx.scale(w / frame.width, h / frame.height);
        drawPresentationItem(ctx, item, bank, input.element instanceof HTMLVideoElement ? input.element : null, frame.width, frame.height, bank.channelPresentationContext?.(input), frame);
        ctx.restore();
      }
      const graphics = item ? bank.channelGraphics?.(input) : undefined;
      if (graphics) drawPresentationGraphics(ctx, graphics, w, h);
    } else if (input?.source.kind === 'slideshow') {
      const frame = bank.slideshowFrame?.(input.source) ?? null;
      paintSlideshow(ctx, input.source, frame, url => bank.image(url), w, h, layer.mediaFrame);
    } else if (input?.element && !(input.element instanceof HTMLAudioElement)) {
      drawSourceMedia(ctx, input.element, layer, bank, w, h, drawOverride);
    }
  }
  ctx.restore();
}

interface PaintedOverlayLayout extends ChannelOverlayLayout { prepared: PreparedTextLine[][] }
let overlayLayouts = new WeakMap<Item, Map<string, PaintedOverlayLayout>>();
let styledTextSurfaces = new WeakMap<SceneSourceBank, Map<string, { canvas: HTMLCanvasElement; usedAt: number }>>();
let textLayoutIds = new WeakMap<object, number>(), nextTextLayoutId = 0;
// Effects are rasterised once per text/geometry/style variant, not blurred on
// every moving video frame. Per-bank storage is capped at four million pixels
// (~16 MB), and old cues/layouts are evicted before new artwork is retained.
function paintStyledText(ctx: CanvasRenderingContext2D, bank: SceneSourceBank | undefined, layout: object,
  style: Pick<TextStyle, 'color' | 'align'> & TextOptions, w: number, h: number, paint: (target: CanvasRenderingContext2D) => void,
  bounds: { top: number; bottom: number }) {
  const spread = (style.textShadow?.blur ?? 0) * 2 + Math.abs(style.textShadow?.offsetY ?? 0) + (style.textStroke?.width ?? 0) + 2;
  const top = Math.max(0, Math.floor(bounds.top - spread)), bottom = Math.min(Math.ceil(h), Math.ceil(bounds.bottom + spread));
  const pixels = Math.ceil(w) * Math.max(1, bottom - top);
  if (!bank || !style.textStroke?.width && !style.textShadow || pixels > 4_000_000) { paint(ctx); return; }
  let cache = styledTextSurfaces.get(bank);
  if (!cache) { cache = new Map(); styledTextSurfaces.set(bank, cache); }
  let layoutId = textLayoutIds.get(layout);
  if (layoutId === undefined) { layoutId = ++nextTextLayoutId; textLayoutIds.set(layout, layoutId); }
  const key = JSON.stringify([layoutId, w, h, top, bottom, style.color, style.align, style.underline, style.textStroke, style.textShadow]);
  const now = performance.now();
  let surface = cache.get(key);
  if (!surface) {
    let used = [...cache.values()].reduce((sum, value) => sum + value.canvas.width * value.canvas.height, 0);
    while (cache.size && (used + pixels > 4_000_000 || cache.size >= 12)) {
      const oldest = cache.keys().next().value!;
      const evicted = cache.get(oldest)!;
      // Several active outputs must not evict each other's artwork every
      // frame. Over-budget variants paint directly until a slot goes idle.
      if (now - evicted.usedAt < 100) { paint(ctx); return; }
      used -= evicted.canvas.width * evicted.canvas.height; cache.delete(oldest);
    }
    const canvas = document.createElement('canvas'); canvas.width = Math.ceil(w); canvas.height = Math.max(1, bottom - top);
    const target = canvas.getContext('2d');
    if (!target) { paint(ctx); return; }
    target.translate(0, -top); paint(target); surface = { canvas, usedAt: now }; cache.set(key, surface);
  } else { surface.usedAt = now; cache.delete(key); cache.set(key, surface); }
  ctx.drawImage(surface.canvas, 0, top);
}
function clearTextLayouts() {
  wrappedText = new WeakMap();
  slideText = new WeakMap();
  clearPresentationTextLayouts();
  overlayLayouts = new WeakMap();
  styledTextSurfaces = new WeakMap();
  textLayoutIds = new WeakMap();
  scriptureCaches = new WeakMap(); lyricsCaches = new WeakMap(); elementLines = new WeakMap();
}
let scriptureCaches = new WeakMap<CanvasRenderingContext2D, ReturnType<typeof createScriptureLayoutCache>>();
let lyricsCaches = new WeakMap<CanvasRenderingContext2D, ReturnType<typeof createLyricsLayoutCache>>();
let elementLines = new WeakMap<LayerTextBlock, PreparedTextLine[]>();
function drawDesignedChannel(ctx: CanvasRenderingContext2D, item: Item, layer: SceneLayer, bank: SceneSourceBank, w: number, h: number) {
  let scripture = scriptureCaches.get(ctx), lyrics = lyricsCaches.get(ctx);
  if (!scripture) { scripture = createScriptureLayoutCache((text, style) => measureStyledText(ctx, text, style, style.fontSize, style.fontWeight)); scriptureCaches.set(ctx, scripture); }
  if (!lyrics) { lyrics = createLyricsLayoutCache((text, style) => measureStyledText(ctx, text, style, style.fontSize, style.fontWeight)); lyricsCaches.set(ctx, lyrics); }
  const cache = item.type === 'lyrics' ? lyrics : scripture;
  const layout = cache(item, layer, w, h), inset = layout.insets;
  ctx.save(); ctx.beginPath(); ctx.rect(inset.left, inset.top, w - inset.left - inset.right, h - inset.top - inset.bottom); ctx.clip();
  for (const block of layout.blocks) {
    const style = block.style;
    let lines = elementLines.get(block);
    if (!lines) { lines = block.lines.map(line => prepareTextLine(ctx, line, style, style.fontSize, style.fontWeight)); elementLines.set(block, lines); }
    const prepared = lines, x = block.x + block.width * (style.align === 'left' ? 0 : style.align === 'right' ? 1 : .5);
    paintStyledText(ctx, bank, block, style, w, h, target => {
      target.fillStyle = style.color; target.textBaseline = 'top';
      prepared.forEach((line, index) => drawPreparedText(target, line, x, block.y + index * block.lineHeight, style.fontSize, style.fontWeight, style, style.align));
    }, { top: block.y, bottom: block.y + block.lines.length * block.lineHeight + style.fontSize });
  }
  ctx.restore();
}
function drawChannelOverlay(ctx: CanvasRenderingContext2D, item: Item, layer: SceneLayer, bank: SceneSourceBank,
  input: MediaInput, w: number, h: number) {
  if (item.type === 'image' && item.background?.src) { drawFitted(ctx, bank.image(item.background.src), 0, 0, w, h, layer.fit); return; }
  if (item.type === 'video' && input.element instanceof HTMLVideoElement) { drawFitted(ctx, input.element, 0, 0, w, h, layer.fit); return; }
  if ((item.type === 'scripture' && layer.scripture) || (item.type === 'lyrics' && layer.lyrics)) { drawDesignedChannel(ctx, item, layer, bank, w, h); return; }
  // A live cue usually remains unchanged for hundreds of frames. Cache its
  // measured layout rather than wrapping and measuring it 30 times a second.
  let layouts = overlayLayouts.get(item);
  if (!layouts) { layouts = new Map(); overlayLayouts.set(item, layouts); }
  const key = JSON.stringify([w, h, layer.fontSize, layer.fontWeight, textMetricsKey(layer),
    item.type, item.layout, item.title, item.body, item.reference, item.subtitle, item.stanzas]);
  let layout = layouts.get(key);
  if (!layout) {
    const measured = layoutChannelOverlay(item, w, h, layer.fontSize, layer.fontWeight,
      (text, size, weight) => measureStyledText(ctx, text, layer, size, weight), layer);
    layout = { ...measured, prepared: measured.blocks.map(block => block.lines.map(line => prepareTextLine(ctx, line, layer, block.fontSize, block.fontWeight))) };
    if (layouts.size >= 32) layouts.clear();
    layouts.set(key, layout);
  }
  const x = layout.insets.left + (layer.align === 'left' ? 0 : layer.align === 'right' ? layout.contentWidth : layout.contentWidth / 2);
  const current = layout;
  if (layer.textPadding) { ctx.save(); ctx.beginPath(); ctx.rect(current.insets.left, current.insets.top, current.contentWidth, current.contentHeight); ctx.clip(); }
  paintStyledText(ctx, bank, current, layer, w, h, target => {
    target.fillStyle = layer.color; target.textBaseline = 'top';
    current.blocks.forEach((block, blockIndex) => {
      target.save(); target.globalAlpha *= block.opacity;
      current.prepared[blockIndex].forEach((line, index) => drawPreparedText(target, line, x, block.top + index * block.lineHeight, block.fontSize, block.fontWeight, layer, layer.align));
      target.restore();
    });
  }, { top: current.blocks[0]?.top ?? 0,
    bottom: current.blocks.reduce((last, block) => Math.max(last, block.top + block.lines.length * block.lineHeight + block.fontSize), 0) });
  if (layer.textPadding) ctx.restore();
}

// This is a visual insert into the final Program picture, not a replacement
// Studio scene. Audio routing and entrance clocks keep following the base mix.
// Program-follow screens and the recorder consume this same composited canvas.
export function paintProgramChannel(canvas: HTMLCanvasElement, state: ProductionState, bank: SourceBank) {
  paintChannelInsert(canvas, state.channelInsert, bank);
}

function paintChannelInsert(canvas: HTMLCanvasElement, insert: ProductionState['channelInsert'], bank: SourceBank) {
  if (!insert) return;
  const input = bank.inputs.get(insert.sourceId);
  if (!input || input.source.kind !== 'channel' || !bank.channelItem(input)) return;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.setTransform(canvas.width / 1920, 0, 0, canvas.height / 1080, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  paintLayers(ctx, [insert.layer], bank, null);
}

interface Bus {
  canvas: HTMLCanvasElement;
  destination: MediaStreamAudioDestinationNode;
  master: GainNode;
  analyser: AnalyserNode;
  routes: Map<string, { gain: GainNode; input: GainNode; target: number }>;
  masterTarget?: number;
  stream: MediaStream;
  requestFrame?: () => void;
  /** Last repaint of a screen bus, for screens that have nothing moving. */
  paintedAt?: number;
}

/** A pinned screen with nothing moving still repaints this often, so a new
 * cue, a timer second or a late-loading image appears within this time. */
const STILL_SCREEN_REPAINT_MS = 100;
/** A display that is back within this time finds a video where it would have been. */
const SCREEN_BACK_MS = 10_000;

interface ProgramFade {
  startedAt: number;
  durationMs: number;
  from: SceneWeight[];
  pictures: ProgramPicture[];
  sources: StudioSource[];
}
interface HeldProgram {
  mix: SceneWeight[];
  pictures: ProgramPicture[];
  sources: StudioSource[];
}

/** What is on a screen first, then what can be taken next. */
function* sceneBackgrounds(state: ProductionState) {
  yield state.program?.backgroundGradient;
  yield state.scenes.find(scene => scene.id === state.previewSceneId)?.backgroundGradient;
  for (const output of state.outputs) yield output.scene?.backgroundGradient;
  for (const scene of state.scenes) yield scene.backgroundGradient;
}

export class StudioCompositor {
  readonly audio = new AudioContext({ sampleRate: 48000 });
  readonly bank = new SourceBank(this.audio);
  private readonly tracking = new SpeakerTracking();
  private readonly liveFrame = (layer: SceneLayer, box: PixelRect, mediaWidth: number, mediaHeight: number) =>
    this.tracking.mediaFrame(layer, box, mediaWidth, mediaHeight);
  private buses = new Map<string, Bus>();
  private timer: number;
  readonly timing = new ProgramFrameTiming();
  private masterSamples = new Float32Array(2048);
  private heldMasterLevel = 0;
  private fade: ProgramFade | null = null;
  private morph: ProgramMorph | null = null;
  private heldProgram: HeldProgram | null = null;
  private cueWaitAt: number | null = null;
  private readonly programVideos = new ProgramVideos();
  private readonly screenVideos = new ProgramVideos(this.programVideos);
  /** Showings whose end a workflow waits for, as this frame has them. */
  private readonly showings = new VideoShowings();
  private readonly oncePictures = new Map<string, OncePicture>();
  private programPlayers = { onProgram: new Set<Player>(), leaving: new Set<Player>() };
  /** One of them has ended, or can't be played: the next heartbeat would be late. */
  onVideoEnd: () => void = () => {};
  /** The layers whose background video is on Program or on a screen now, by 'program' and the screens' ids. */
  private backgroundLayers = new Map<string, readonly SceneLayer[]>();
  private readonly screenSeenAt = new Map<string, number>();
  private drawnAt = performance.now();
  private animationRuns: AnimationRunTracker;
  private programCanvas = document.createElement('canvas');
  private sceneCanvas = document.createElement('canvas');
  private previewPaintedAt = -Infinity;
  private multiview: { canvas: HTMLCanvasElement; stream: MediaStream; paintedAt: number } | null = null;
  private programMonitor: { canvas: HTMLCanvasElement; stream: MediaStream; requestFrame?: () => void; paintedAt: number } | null = null;
  private broadcastVideo: BroadcastVideoSource | null = null;
  private broadcastCadence = new StreamCadence();
  private stopFonts = watch(fontVersion, clearTextLayouts, { flush: 'sync' });
  constructor(private state: ProductionState) {
    this.animationRuns = new AnimationRunTracker(state);
    this.programCanvas.width = this.sceneCanvas.width = 1920;
    this.programCanvas.height = this.sceneCanvas.height = 1080;
    this.bank.sync(state.sources);
    keepBackgrounds(sceneBackgrounds(state));
    this.bank.liveMediaFrame = this.liveFrame;
    this.bank.playsOnce = element => this.showings.has(element as HTMLVideoElement);
    this.tracking.sync(state);
    if (!this.bank.programCueReady(state.programCueGate) || !this.bank.programCuesReady(state.programCueGates)) {
      // A restarted renderer has only shown black until authoritative replay.
      // A superseding Take must not treat its saved-but-unready scene as live.
      this.heldProgram = { mix: [], pictures: [{ ...weightedScene(null, 1), inserts: [] }], sources: [] };
    }
    this.bus('program');
    void this.audio.resume().catch(() => {});
    this.timer = window.setInterval(() => this.draw(), 1000 / 30);
    this.draw();
  }
  private mediaSizeFor(sourceId: string): { width: number; height: number } | null {
    const input = this.bank.inputs.get(sourceId);
    if (!input || input.source.kind === 'channel') return null;
    if (input.element && !(input.element instanceof HTMLAudioElement)) {
      return mediaElementSize(input.element) ?? { width: 1920, height: 1080 };
    }
    return { width: 1920, height: 1080 };
  }
  private captureOutgoingSnapshot(now: number) {
    if (this.heldProgram) {
      const held = this.heldProgram.pictures[0];
      if (!held?.scene) return null;
      return captureSceneSnapshot(held.scene, held.animationStartedAt === undefined ? null : now - held.animationStartedAt);
    }
    if (this.morph) return captureActiveMorphSnapshot(this.morph, now, id => this.mediaSizeFor(id), this.liveFrame);
    if (this.fade) return null;
    const elapsed = this.animationRuns.program ? now - this.animationRuns.program.startedAt : null;
    return captureSceneSnapshot(this.state.program, elapsed);
  }
  update(state: ProductionState) {
    const transition = state.programTransition;
    // A persisted transition describes the last Take, not an animation to replay
    // on engine start, reconnection, or an unrelated inspector save.
    const now = performance.now(), outgoing = this.programMix(now), outgoingPictures = this.programPictures(now);
    const outgoingSnapshot = transition?.kind === 'fade' && transition.durationMs > 0 ? this.captureOutgoingSnapshot(now) : null;
    if (this.animationRuns.update(state, now)) {
      this.cueWaitAt = now;
      const sources = [...this.bank.inputs.values()].map(input => input.source);
      const ready = this.bank.programCueReady(state.programCueGate) && this.bank.programCuesReady(state.programCueGates);
      // A pending Take has not appeared on screen. If it is superseded, the
      // next transition must start from the held picture, never that unready
      // scene (which could contain the previous verse).
      this.heldProgram = ready ? null : { mix: outgoing, pictures: outgoingPictures, sources };
      if (transition?.kind === 'fade' && transition.durationMs > 0) {
        const morph = morphOnFadeEnabled(state) && outgoingSnapshot
          ? createProgramMorph(outgoingSnapshot, state.program, now, transition.durationMs, outgoing, outgoingPictures, sources)
          : null;
        if (morph) {
          this.morph = morph;
          this.fade = null;
        } else {
          this.morph = null;
          this.fade = {
            startedAt: now, durationMs: transition.durationMs,
            from: outgoing, pictures: outgoingPictures, sources,
          };
        }
      } else {
        this.morph = null;
        this.fade = null;
      }
    }
    this.state = state;
    keepBackgrounds(sceneBackgrounds(state));
    this.syncSources();
    this.tracking.sync(state);
    this.previewPaintedAt = -Infinity;
    if (this.multiview) this.multiview.paintedAt = -Infinity;
    // The next Program tick paints the latest state. A burst of operator
    // edits should not insert extra full-resolution draws between ticks.
  }
  /** Screens follow Preview's motion rules, plus anything that moves between
   * cues: an entrance animation, a clip playing inside a channel item, or a
   * flip-style timer. Everything else on a pinned screen is still. */
  private screenIsStill(scene: StudioScene | null, blanked: boolean | undefined, run: { startedAt: number } | null, now: number) {
    if (blanked) return true;
    if (run && now - run.startedAt <= animationTotalMs(scene) + STILL_SCREEN_REPAINT_MS) return false;
    if (this.previewHasMotion(scene)) return false;
    return !scene?.layers.some(layer => {
      if (!layer.visible || layer.kind !== 'source' || !layer.sourceId) return false;
      const input = this.bank.inputs.get(layer.sourceId);
      if (!input) return false;
      if (input.element instanceof HTMLVideoElement && !input.element.paused) return true;
      return input.source.kind === 'channel' && this.bank.timer(input)?.snapshot.config.style === 'flip';
    });
  }
  private previewHasMotion(scene: StudioScene | null) {
    return scene?.layers.some(layer => {
      if (!layer.visible) return false;
      // A video behind it moves, whatever the layer itself shows.
      if (layer.mediaBackground?.kind === 'video') return true;
      if (layer.kind !== 'source' || !layer.sourceId) return false;
      const input = this.bank.inputs.get(layer.sourceId);
      if (!input) return false;
      if (['camera', 'screen', 'video'].includes(input.source.kind)) return true;
      if (input.source.kind === 'slideshow') return this.bank.slideshowNeedsMotion(input.source);
      const item = input.source.kind === 'channel' ? this.bank.channelItem(input, false) : undefined;
      return item?.background?.kind === 'video';
    }) ?? false;
  }
  private programMix(now: number): SceneWeight[] {
    if (this.heldProgram) return this.heldProgram.mix;
    if (this.morph) {
      return blendScenes(this.morph.fromScenes, this.state.program,
        transitionProgress(this.morph.startedAt, this.morph.durationMs, now), this.animationRuns.program);
    }
    return this.fade ? blendScenes(this.fade.from, this.state.program,
      transitionProgress(this.fade.startedAt, this.fade.durationMs, now), this.animationRuns.program) :
      [weightedScene(this.state.program, 1, this.animationRuns.program)];
  }
  private programPictures(now: number): ProgramPicture[] {
    if (this.heldProgram) return this.heldProgram.pictures;
    if (this.morph) {
      const pictures = blendProgramPictures(this.morph.fromPictures, this.state.program,
        transitionProgress(this.morph.startedAt, this.morph.durationMs, now), this.animationRuns.program);
      return withProgramInsert(pictures, this.state.channelInsert);
    }
    const pictures = this.fade ? blendProgramPictures(this.fade.pictures, this.state.program,
      transitionProgress(this.fade.startedAt, this.fade.durationMs, now), this.animationRuns.program) :
      [{ ...weightedScene(this.state.program, 1, this.animationRuns.program), inserts: [] }];
    return withProgramInsert(pictures, this.state.channelInsert);
  }
  private syncSources() {
    const sources = [...this.state.sources], present = new Set(sources.map(source => source.id));
    const retained = this.heldProgram ? { mix: this.heldProgram.mix, pictures: this.heldProgram.pictures, sources: this.heldProgram.sources } :
      this.morph ? { mix: this.morph.fromScenes, pictures: this.morph.fromPictures, sources: this.morph.fromSources } :
      this.fade ? { mix: this.fade.from, pictures: this.fade.pictures, sources: this.fade.sources } : null;
    if (retained) {
      const outgoing = sceneSourceWeights(retained.mix);
      const visualSources = programPictureSources(retained.pictures);
      for (const source of retained.sources) {
        if (!present.has(source.id) && (outgoing.has(source.id) || visualSources.has(source.id) || source.audio.mode === 'always')) sources.push(source);
      }
    }
    this.bank.sync(sources);
  }
  private paintProgramMorph(now: number) {
    const morph = this.morph!;
    const frame = sampleMorphFrame(morph, now, id => this.mediaSizeFor(id), this.liveFrame);
    const ctx = this.programCanvas.getContext('2d', { alpha: false })!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 1920, 1080);
    ctx.globalCompositeOperation = 'lighter';
    const bgCtx = this.sceneCanvas.getContext('2d', { alpha: false })!;
    for (const bg of frame.backgrounds) {
      if (bg.alpha <= 0.001) continue;
      bgCtx.setTransform(1, 0, 0, 1, 0, 0);
      bgCtx.globalAlpha = 1; bgCtx.fillStyle = bg.color; bgCtx.fillRect(0, 0, 1920, 1080);
      if (bg.gradient) drawBackground(bgCtx, bg.gradient, 1920, 1080);
      ctx.globalAlpha = bg.alpha;
      ctx.drawImage(this.sceneCanvas, 0, 0);
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    const incomingElapsed = this.animationRuns.program ? now - this.animationRuns.program.startedAt : now - morph.startedAt;

    for (const item of frame.items) {
      if (item.kind === 'outgoing') {
        paintCapturedLayer(ctx, item.captured, this.bank, item.alpha);
      } else if (item.kind === 'incoming') {
        paintLayers(ctx, [item.layer], this.bank, incomingElapsed, item.alpha);
      } else if (item.kind === 'steady') {
        paintLayer(ctx, item.layer, this.bank, item.pose);
      } else {
        if (item.opacity <= 0.001) continue;
        const input = item.to.sourceId ? this.bank.inputs.get(item.to.sourceId) : undefined;
        const localClip = {
          x: item.clip.x - item.box.x, y: item.clip.y - item.box.y,
          w: item.clip.w, h: item.clip.h, rx: item.clip.rx, ry: item.clip.ry,
        };
        if (input?.source.kind === 'channel') {
          const sameStyle = channelLayerStyleMatches(item.from.layer, item.to);
          ctx.save();
          ctx.translate(item.box.x + item.box.w / 2, item.box.y + item.box.h / 2);
          if (Math.abs(item.rotation) > 0.01) ctx.rotate(item.rotation * Math.PI / 180);
          ctx.translate(-item.box.w / 2, -item.box.h / 2);
          if (sameStyle) {
            ctx.globalAlpha = item.opacity;
            if (item.opacity < 1) {
              const surface = opacitySurface(this.bank, item.box.w, item.box.h), sCtx = surface.getContext('2d')!;
              sCtx.setTransform(1, 0, 0, 1, 0, 0); sCtx.globalAlpha = 1; sCtx.clearRect(0, 0, Math.ceil(item.box.w), Math.ceil(item.box.h));
              drawLayerContent(sCtx, item.to, this.bank, item.box.w, item.box.h, localClip);
              ctx.drawImage(surface, 0, 0, item.box.w, item.box.h, 0, 0, item.box.w, item.box.h);
            } else {
              drawLayerContent(ctx, item.to, this.bank, item.box.w, item.box.h, localClip);
            }
          } else {
            const drawVariant = (variant: SceneLayer, weight: number) => {
              const alpha = item.opacity * weight;
              if (alpha <= 0.001) return;
              const surface = opacitySurface(this.bank, item.box.w, item.box.h), sCtx = surface.getContext('2d')!;
              sCtx.setTransform(1, 0, 0, 1, 0, 0); sCtx.globalAlpha = 1; sCtx.clearRect(0, 0, Math.ceil(item.box.w), Math.ceil(item.box.h));
              drawLayerContent(sCtx, variant, this.bank, item.box.w, item.box.h, localClip);
              ctx.save(); ctx.globalAlpha = alpha;
              ctx.drawImage(surface, 0, 0, item.box.w, item.box.h, 0, 0, item.box.w, item.box.h);
              ctx.restore();
            };
            drawVariant(item.from.layer, 1 - item.progress);
            drawVariant(item.to, item.progress);
          }
          ctx.restore();
        } else {
          const fromFill = layerHasVisibleFill(item.from.layer), toFill = layerHasVisibleFill(item.to);
          const paintMatchedMedia = (target: CanvasRenderingContext2D, offsetX: number, offsetY: number) => {
            target.save();
            traceMaskPath(target, item.clip.x - offsetX, item.clip.y - offsetY, item.clip.w, item.clip.h, item.clip.rx, item.clip.ry);
            target.clip();
            if (fromFill || toFill) {
              if (fromFill) {
                target.save(); target.translate(item.box.x - offsetX, item.box.y - offsetY);
                target.globalAlpha *= 1 - item.progress;
                drawLayerFill(target, item.from.layer, this.bank, item.box.w, item.box.h);
                target.restore();
              }
              if (toFill) {
                target.save(); target.translate(item.box.x - offsetX, item.box.y - offsetY);
                target.globalAlpha *= item.progress;
                drawLayerFill(target, item.to, this.bank, item.box.w, item.box.h);
                target.restore();
              }
            }
            if (input?.element && !(input.element instanceof HTMLAudioElement) && item.draw) {
              try {
                target.drawImage(input.element, item.draw.x - offsetX, item.draw.y - offsetY, item.draw.w, item.draw.h);
              } catch { /* media is not ready */ }
            }
            target.restore();
          };
          ctx.save();
          if (Math.abs(item.rotation) > 0.01) {
            ctx.translate(item.box.x + item.box.w / 2, item.box.y + item.box.h / 2);
            ctx.rotate(item.rotation * Math.PI / 180);
            ctx.translate(-(item.box.x + item.box.w / 2), -(item.box.y + item.box.h / 2));
          }
          if (item.opacity < 0.999 && (fromFill || toFill)) {
            const surface = opacitySurface(this.bank, item.clip.w + 2, item.clip.h + 2), sCtx = surface.getContext('2d')!;
            sCtx.setTransform(1, 0, 0, 1, 0, 0); sCtx.globalAlpha = 1;
            sCtx.clearRect(0, 0, Math.ceil(item.clip.w + 2), Math.ceil(item.clip.h + 2));
            paintMatchedMedia(sCtx, item.clip.x, item.clip.y);
            ctx.globalAlpha = item.opacity;
            ctx.drawImage(surface, 0, 0, item.clip.w, item.clip.h, item.clip.x, item.clip.y, item.clip.w, item.clip.h);
          } else {
            ctx.globalAlpha = item.opacity;
            paintMatchedMedia(ctx, 0, 0);
          }
          ctx.restore();
        }
      }
    }
    // Fade out any legacy outgoing channel insert cleanly on top, then paint any new insert.
    if (1 - frame.eased > 0.001) {
      for (const picture of morph.fromPictures) {
        for (const insert of picture.inserts) {
          paintLayers(ctx, [insert.layer], this.bank, null, picture.weight * (1 - frame.eased));
        }
      }
    }
    if (this.state.channelInsert) paintChannelInsert(this.programCanvas, this.state.channelInsert, this.bank);
  }
  private paintProgram(now: number) {
    if (this.morph) {
      this.paintProgramMorph(now);
      return;
    }
    const elapsed = (entry: SceneWeight) => entry.animationStartedAt === undefined ? null : now - entry.animationStartedAt;
    const pictures = this.programPictures(now);
    if (!this.fade) {
      const picture = pictures[0];
      paintScene(this.programCanvas, picture.scene, this.bank, false, elapsed(picture));
      for (const insert of picture.inserts) paintChannelInsert(this.programCanvas, insert, this.bank);
      return;
    }
    const ctx = this.programCanvas.getContext('2d', { alpha: false })!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 1920, 1080);
    // Add weighted opaque frames over black. Ordinary source-over at both
    // weights would darken the middle of a crossfade.
    ctx.globalCompositeOperation = 'lighter';
    for (const entry of pictures) {
      paintScene(this.sceneCanvas, entry.scene, this.bank, !entry.scene, elapsed(entry));
      for (const insert of entry.inserts) paintChannelInsert(this.sceneCanvas, insert, this.bank);
      ctx.globalAlpha = entry.weight; ctx.drawImage(this.sceneCanvas, 0, 0);
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  private bus(id: string) {
    let bus = this.buses.get(id);
    if (!bus) {
      // Program is already painted at output resolution. Capture that canvas
      // directly instead of copying another 1920 × 1080 frame on every tick.
      const canvas = id === 'program' ? this.programCanvas : document.createElement('canvas');
      if (id !== 'program') { canvas.width = id === 'preview' ? 960 : 1920; canvas.height = id === 'preview' ? 540 : 1080; }
      const destination = this.audio.createMediaStreamDestination(), master = this.audio.createGain(), analyser = this.audio.createAnalyser();
      analyser.fftSize = 2048;
      master.connect(analyser); analyser.connect(destination);
      // Projector tracks should publish the completed screen draw. Program's
      // recording track and the operator Preview retain their native cadence.
      const { stream, requestFrame } = id === 'program' || id === 'preview'
        ? { stream: canvas.captureStream(30), requestFrame: undefined }
        : captureCanvasFrames(canvas, 30);
      destination.stream.getAudioTracks().forEach(t => stream.addTrack(t));
      bus = { canvas, destination, master, analyser, routes: new Map(), stream, requestFrame }; this.buses.set(id, bus);
    }
    return bus;
  }
  stream(id: string) {
    if (id === PROGRAM_MONITOR_OUTPUT_ID) {
      if (!this.programMonitor) {
        const canvas = document.createElement('canvas');
        canvas.width = PROGRAM_MONITOR_WIDTH; canvas.height = PROGRAM_MONITOR_HEIGHT;
        canvas.getContext('2d', { alpha: false })!.drawImage(this.programCanvas, 0, 0, canvas.width, canvas.height);
        // One shared, video-only operator bus. It never creates an audio route.
        const capture = captureCanvasFrames(canvas, PROGRAM_MONITOR_FRAME_RATE);
        this.programMonitor = { canvas, ...capture, paintedAt: performance.now() };
        capture.requestFrame?.();
      }
      return this.programMonitor.stream;
    }
    if (id !== MULTIVIEW_OUTPUT_ID) return this.bus(id).stream;
    if (!this.multiview) {
      const canvas = document.createElement('canvas');
      this.paintMultiview(canvas);
      // Deliberately video-only: no destination node, source route, or audio
      // track is created for the atlas. All viewers share this one capture.
      this.multiview = { canvas, stream: canvas.captureStream(7.5), paintedAt: performance.now() };
    }
    return this.multiview.stream;
  }
  broadcastStream(profile: BroadcastProfile) {
    this.broadcastVideo?.close();
    this.broadcastCadence.reset();
    const video = new BroadcastVideoSource(this.programCanvas, this.bus('program').stream, profile);
    this.broadcastVideo = video;
    return { stream: video.stream, release: () => { video.close(); if (this.broadcastVideo === video) this.broadcastVideo = null; } };
  }
  /** How many scenes Multiview shows. */
  get sceneCount() { return this.state.scenes.length; }
  get broadcastFrameRate() { return this.broadcastVideo?.frameRate ?? null; }
  get renderedOutputs() { return [...this.buses.keys()]; }
  releaseOutput(id: string) {
    if (id === MULTIVIEW_OUTPUT_ID) { this.releaseMultiview(); return; }
    if (id === PROGRAM_MONITOR_OUTPUT_ID) { this.releaseProgramMonitor(); return; }
    const bus = this.buses.get(id);
    if (id === 'program' || !bus) return;
    this.dispose(bus);
    bus.canvas.width = bus.canvas.height = 0;
    this.buses.delete(id);
    if (id === 'preview') this.previewPaintedAt = -Infinity;
  }
  releaseProgramMonitor() {
    if (!this.programMonitor) return;
    this.programMonitor.stream.getVideoTracks().forEach(track => track.stop());
    this.programMonitor.canvas.width = this.programMonitor.canvas.height = 0;
    this.programMonitor = null;
  }
  releaseMultiview() {
    if (this.multiview) {
      this.multiview.stream.getTracks().forEach(track => track.stop());
      this.multiview.canvas.width = this.multiview.canvas.height = 0;
      this.multiview = null;
    }
    this.bank.releaseMultiview();
  }
  private paintMultiview(canvas: HTMLCanvasElement) {
    const sourceIds = new Set(this.state.scenes.flatMap(scene => scene.layers.filter(layer => layer.visible && layer.sourceId).map(layer => layer.sourceId!)));
    paintMultiview(canvas, this.state.scenes, this.bank.multiviewView(sourceIds));
  }
  private syncLayerBackgrounds(now: number) {
    const active: SceneLayer[] = [];
    const retain = (layers: readonly SceneLayer[], elapsedMs: number | null = null) => {
      for (const layer of layers) {
        if (!layer.mediaBackground || !layer.visible || layer.opacity <= 0 || sampleAnimation(layer.animation, elapsedMs).opacity <= 0) continue;
        const input = layer.kind === 'source' && layer.sourceId ? this.bank.inputs.get(layer.sourceId) : undefined;
        if (input?.source.kind === 'channel' && (this.bank.isTextChannel(input) || this.bank.isNotesChannel?.(input) || layer.channelStyle === 'overlay') && !this.bank.channelItem(input, false)) continue;
        active.push(layer);
      }
    };
    // Retain both snapshots during fades and pending cue handoffs. An edit to
    // the draft cannot replace the committed Program background's player.
    for (const picture of this.programPictures(now)) {
      if (picture.weight <= 0) continue;
      retain(picture.scene?.layers ?? [], picture.animationStartedAt === undefined ? null : now - picture.animationStartedAt);
      for (const insert of picture.inserts) retain([insert.layer]);
    }
    this.backgroundLayers = new Map([['program', [...active]]]);
    if (this.buses.has('preview')) retain(this.state.scenes.find(scene => scene.id === this.state.previewSceneId)?.layers ?? []);
    for (const output of this.state.outputs) {
      // A workflow waits for its video, also while nobody sees it.
      if (output.mode !== 'scene' || !onceRun(output.sceneRunId) && (!this.buses.has(output.id) || output.blanked)) continue;
      const run = this.animationRuns.output(output.id), before = active.length;
      retain(output.scene?.layers ?? [], run ? now - run.startedAt : null);
      this.backgroundLayers.set(output.id, active.slice(before));
    }
    this.bank.syncLayerBackgrounds(active);
  }
  /** The videos of these layers on Program or on a screen. `again`: a timer shows them just now. */
  private layerVideos(place: string, layers: readonly SceneLayer[], elapsedMs: number | null, { again = false, blanked = false } = {}): ProgramVideo[] {
    const backgrounds = this.backgroundLayers.get(place) ?? [];
    return layers.flatMap(layer => {
      const input = layer.visible && layer.kind === 'source' && layer.sourceId ? this.bank.inputs.get(layer.sourceId) : undefined;
      const { opacity } = sampleAnimation(layer.animation, elapsedMs);
      return [backgrounds.includes(layer) ? this.bank.programBackground(layer) : undefined, input && this.bank.programVideo(input,
        { drawn: !blanked && layer.opacity * opacity > 0.001, entered: opacity > 0 || entranceOver(layer.animation, elapsedMs) }, input.source.id === this.state.mainAudioSourceId)];
    }).filter(video => video !== undefined).map(video => ({ ...video, again }));
  }
  /** In a showing whose end a workflow waits for, the videos it is about are told to play once. */
  private playOnce(place: string, run: string | undefined, found: ProgramVideo[]): ProgramVideo[] {
    const from = onceRun(run);
    if (!run || !from) return found;
    const videos = leadingVideos(found);
    this.oncePictures.set(place, { run, videos });
    return found.map(video => videos.includes(video) ? { ...video, once: { run, fromMs: from.fromMs } } : video);
  }
  /** Starts the videos that have come to Program. False until each shows its beginning. */
  private programVideosReady(now: number) {
    const { byTimer, program: run } = this.animationRuns, pictures = this.programPictures(now);
    // What fades out plays on.
    const incoming = pictures.find(picture => picture.scene === this.state.program || run && picture.runId === run.id);
    const current: ProgramVideo[] = [], others: ProgramVideo[] = [];
    for (const picture of pictures) {
      const found = [
        ...this.layerVideos('program', picture.scene?.layers ?? [], picture.animationStartedAt === undefined ? null : now - picture.animationStartedAt, { again: picture === incoming && byTimer.has('program') }),
        ...this.layerVideos('program', picture.inserts.map(insert => insert.layer), null)];
      if (picture === incoming) current.push(...this.playOnce('program', this.state.programTransition?.id, found));
      else others.push(...found);
    }
    if (incoming) byTimer.delete('program');
    const shown = new Set(current.map(video => video.element));
    this.programPlayers = { onProgram: new Set([...current.filter(video => !video.once), ...others].map(video => video.element)),
      leaving: new Set(others.map(video => video.element).filter(element => !shown.has(element))) };
    return this.programVideos.update([...others, ...current], now);
  }
  /** The same for the screens with a scene of their own. Returns those that keep their picture until a video shows its beginning. */
  private screensWaiting(now: number) {
    const { byTimer } = this.animationRuns, videos = new Map<string, ProgramVideo[]>();
    for (const output of this.state.outputs) {
      if (output.mode !== 'scene') continue;
      // A workflow goes on, whether anyone sees this screen or not.
      const once = !!onceRun(output.sceneRunId);
      // A display that is back within a moment finds its video where it would be.
      if (this.buses.has(output.id)) this.screenSeenAt.set(output.id, now);
      else if (!once && now - (this.screenSeenAt.get(output.id) ?? -Infinity) > SCREEN_BACK_MS) continue;
      const blanked = output.blanked && !once, run = this.animationRuns.output(output.id);
      const found = this.playOnce(output.id, output.sceneRunId,
        this.layerVideos(output.id, output.scene?.layers ?? [], run ? now - run.startedAt : null, { blanked, again: !blanked && byTimer.has(output.id) }));
      // What comes to a blanked screen starts when it can be seen. What was there plays on.
      videos.set(output.id, blanked ? found.filter(video => this.screenVideos.has(video.element)) : found);
      if (!blanked) byTimer.delete(output.id);
    }
    this.screenVideos.update([...videos.values()].flat(), now);
    return new Set([...videos].filter(([, found]) => found.some(video => this.screenVideos.returning(video.element))).map(([id]) => id));
  }
  private draw() {
    const now = performance.now();
    try { this.drawFrame(now); }
    finally { this.drawnAt = now; this.timing.recordDraw(now, performance.now()); }
  }
  private drawFrame(now: number) {
    const cueReady = this.bank.programCueReady(this.state.programCueGate) && this.bank.programCuesReady(this.state.programCueGates);
    if (this.cueWaitAt !== null) {
      const waitingMs = now - this.cueWaitAt;
      // Start the entrance/fade when its text is actually ready, not while
      // holding the previous picture across an independently delayed socket.
      if (this.fade) this.fade.startedAt += waitingMs;
      if (this.morph) this.morph.startedAt += waitingMs;
      if (this.animationRuns.program) this.animationRuns.program.startedAt += waitingMs;
    }
    this.cueWaitAt = cueReady ? null : now;
    if (cueReady && this.heldProgram) {
      this.heldProgram = null;
      this.syncSources();
    }
    if (this.fade && transitionProgress(this.fade.startedAt, this.fade.durationMs, now) >= 1) {
      this.fade = null;
      this.syncSources();
    }
    if (this.morph && transitionProgress(this.morph.startedAt, this.morph.durationMs, now) >= 1) {
      this.morph = null;
      this.syncSources();
    }
    // A channel insert changes the picture only. In particular, full-screen
    // scripture must not duck/remove the preacher's follow-scene microphone.
    const programMix = this.programMix(now), programWeights = sceneSourceWeights(programMix);
    const activeTransition = this.morph ?? this.fade;
    const outgoingWeight = activeTransition ? 1 - transitionProgress(activeTransition.startedAt, activeTransition.durationMs, now) : 0;
    const currentSources = new Set(this.state.sources.map(source => source.id));
    const mainInput = this.state.mainAudioSourceId ? this.bank.inputs.get(this.state.mainAudioSourceId) : undefined;
    // A presentation channel selected for service audio may not appear in the
    // current picture. Resolve its media independently of visual painting.
    if (mainInput?.source.kind === 'channel') this.bank.channelItem(mainInput);
    this.syncLayerBackgrounds(now);
    // Measure camera motion and move tracked frames before anything paints,
    // so Program, Preview, screens and Multiview share one framing per tick.
    this.tracking.tick(now, this.bank.inputs);
    // A newly routed cue arrives on the channel connection independently from
    // Studio state. Keep the last good Program frame until its authoritative
    // cue revision has arrived; never paint (or activate) a stale channel item.
    // Audio, Preview, pinned screens and peer streams continue normally while
    // this usually millisecond-long handoff waits. On restart it starts black.
    this.oncePictures.clear();
    // Until its cue is here, Program still has the picture before it.
    if (this.state.program && onceRun(this.state.programTransition?.id)) this.oncePictures.set('program', { run: this.state.programTransition!.id, videos: null });
    if (cueReady && this.programVideosReady(now)) this.paintProgram(now);
    // A video on its way back to its beginning delays an entrance or a Fade the same way.
    else this.cueWaitAt = now;
    const waiting = this.screensWaiting(now);
    if (this.showings.update(this.oncePictures, now, this.programPlayers)) this.onVideoEnd();
    const ids = ['program', 'preview', ...this.state.outputs.map(o => o.id)];
    for (const id of this.buses.keys()) {
      if (!ids.includes(id)) this.releaseOutput(id);
    }
    for (const id of ids) {
      const output = this.state.outputs.find(o => o.id === id);
      const scene = id === 'preview' ? this.state.scenes.find(s => s.id === this.state.previewSceneId) ?? null :
        output?.mode === 'scene' ? output.scene : this.state.program;
      const bus = this.buses.get(id);
      if (!bus) {
        // A channel video on Preview or a pinned scene still follows its
        // playback clock and audio settings when there is no display watching.
        if ((id === 'preview' || output?.mode === 'scene') && !output?.blanked) {
          const run = id === 'preview' ? null : this.animationRuns.output(id);
          for (const layer of scene?.layers ?? []) {
            const input = layer.visible && layer.kind === 'source' && layer.sourceId && this.bank.inputs.get(layer.sourceId);
            if (input && input.source.kind === 'channel' && sampleAnimation(layer.animation, run ? now - run.startedAt : null).opacity > 0) this.bank.channelItem(input);
          }
        }
        continue;
      }
      const followsProgram = id !== 'preview' && output?.mode !== 'scene';
      let painted = true;
      if (id === 'preview' && !this.previewHasMotion(scene) && now - this.previewPaintedAt < 100) {
        // Static Preview scenes need no full canvas repaint every Program tick.
        // A cue arriving independently will appear within 100 ms.
        painted = false;
      } else if (followsProgram && !output?.blanked) {
        if (bus.canvas !== this.programCanvas) {
          const ctx = bus.canvas.getContext('2d', { alpha: false })!;
          ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
          ctx.drawImage(this.programCanvas, 0, 0, bus.canvas.width, bus.canvas.height);
        }
      } else {
        const run = id === 'preview' ? null : this.animationRuns.output(id);
        if (id !== 'preview' && now - (bus.paintedAt ?? -Infinity) < STILL_SCREEN_REPAINT_MS && this.screenIsStill(scene, output?.blanked, run, now)) {
          // A pinned screen showing scripture, notes or a plain timer (or a
          // blanked screen) needs no 30 fps repaint and video encode.
          painted = false;
        } else if (waiting.has(id)) {
          painted = false;
          // Its entrance waits as well, as on Program.
          if (run) run.startedAt += Math.min(now - run.startedAt, now - this.drawnAt);
        } else paintScene(bus.canvas, scene, this.bank, output?.blanked, run ? now - run.startedAt : null);
      }
      if (id === 'preview' && painted) this.previewPaintedAt = now;
      if (painted) { bus.paintedAt = now; bus.requestFrame?.(); }
      const audioEnabled = outputAudioEnabled(id, output?.audioEnabled);
      if (!audioEnabled) {
        if (bus.masterTarget !== 0) {
          bus.master.gain.setTargetAtTime(0, this.audio.currentTime, 0.015);
          bus.masterTarget = 0;
        }
        continue;
      }
      const weights = followsProgram ? programWeights : sceneSourceWeights([{ scene, weight: 1 }]);
      for (const [sourceId, route] of bus.routes) {
        if (this.bank.inputs.get(sourceId)?.gain !== route.input) {
          try { route.input.disconnect(route.gain); } catch { /* source was disposed */ }
          route.gain.disconnect(); bus.routes.delete(sourceId);
        }
      }
      for (const [sourceId, input] of this.bank.inputs) {
        let route = bus.routes.get(sourceId);
        if (!route) { const gain = this.audio.createGain(); gain.gain.value = 0; input.gain.connect(gain); gain.connect(bus.master); route = { gain, input: input.gain, target: 0 }; bus.routes.set(sourceId, route); }
        const weight = sourceAudioWeight(input.source, this.state.mainAudioSourceId, currentSources.has(sourceId), followsProgram, outgoingWeight, weights.get(sourceId) ?? 0);
        if (weight !== route.target) {
          route.gain.gain.setTargetAtTime(weight, this.audio.currentTime, 0.015);
          route.target = weight;
        }
      }
      const masterTarget = !this.state.masterMuted ? this.state.masterVolume : 0;
      if (bus.masterTarget !== masterTarget) {
        bus.master.gain.setTargetAtTime(masterTarget, this.audio.currentTime, 0.015);
        bus.masterTarget = masterTarget;
      }
    }
    if (this.multiview && now - this.multiview.paintedAt >= 1000 / 7.5) {
      this.paintMultiview(this.multiview.canvas);
      this.multiview.paintedAt = now;
    }
    this.broadcastVideo?.draw(now);
    if (this.programMonitor && now - this.programMonitor.paintedAt >= 1000 / PROGRAM_MONITOR_FRAME_RATE) {
      this.programMonitor.canvas.getContext('2d', { alpha: false })!.drawImage(this.programCanvas, 0, 0, PROGRAM_MONITOR_WIDTH, PROGRAM_MONITOR_HEIGHT);
      // Preserve the remainder: resetting to now can skip every third tick
      // when the 30 fps compositor falls just short of the 15 fps interval.
      const interval = 1000 / PROGRAM_MONITOR_FRAME_RATE;
      this.programMonitor.paintedAt = now - (now - this.programMonitor.paintedAt) % interval;
      this.programMonitor.requestFrame?.();
    }
    this.bank.sampleLevels();
    this.bus('program').analyser.getFloatTimeDomainData(this.masterSamples);
    for (const sample of this.masterSamples) this.heldMasterLevel = Math.max(this.heldMasterLevel, Math.abs(sample));
    if (this.timing.record(performance.now())) this.adjustBroadcastCadence();
  }
  private adjustBroadcastCadence() {
    // Only the optional 720p stream yields frames. Preview, Program, recording
    // and projection keep their own 30 fps sources and never inherit this rate.
    const video = this.broadcastVideo;
    if (video?.settings.profile !== '720p') return;
    video.setFrameRate(this.broadcastCadence.next(video.frameRate, this.timing.fps));
  }
  status() {
    const data = this.bank.status();
    const main = this.state.mainAudioSourceId ? this.bank.inputs.get(this.state.mainAudioSourceId) : undefined;
    if (main && ['camera', 'microphone', 'screen'].includes(main.source.kind) && main.stream
      && !main.stream.getAudioTracks().some(track => track.readyState === 'live')) {
      data.sources[main.source.id] = 'missing';
      data.sourceErrors[main.source.id] = main.source.kind === 'camera'
        ? 'This camera is connected without sound. Enable Include audio in Camera settings, or set a microphone as Main.'
        : main.source.kind === 'microphone'
          ? 'The Main microphone has no live sound. Reconnect it or choose another microphone.'
          : 'Main input has no live audio track. Share screen audio or set a microphone as Main.';
    }
    data.levels.master = Math.min(1, this.heldMasterLevel);
    this.heldMasterLevel = 0;
    // A Take can hold the outgoing image while its channel cue arrives, then
    // fade it out. Let the server release those media references only after
    // the renderer has actually finished using the previous picture.
    const mediaSettledRevision = !this.fade && !this.morph && !this.heldProgram && this.cueWaitAt === null
      ? this.state.revision : null;
    const videos = this.showings.status();
    return { fps: this.timing.fps, ...data, tracking: this.tracking.status(), mediaSettledRevision, ...(videos && { videos }) };
  }
  private dispose(bus: Bus) {
    for (const route of bus.routes.values()) { try { route.input.disconnect(route.gain); } catch { /* removed input */ } route.gain.disconnect(); }
    bus.master.disconnect(); bus.analyser.disconnect(); bus.stream.getTracks().forEach(t => t.stop());
  }
  close() { this.stopFonts(); clearInterval(this.timer); this.tracking.close(); this.broadcastVideo?.close(); this.broadcastVideo = null; this.releaseProgramMonitor(); this.releaseMultiview(); for (const bus of this.buses.values()) this.dispose(bus); this.bank.close(); void this.audio.close(); }
}
