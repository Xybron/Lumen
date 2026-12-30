import type { Item } from '../types';
import { fontVersion } from './fonts';
import { hasLayout, hasOwnLook, isKeyPoints, slideTexts, type SlideTextRole } from './slide-text';
import { drawPreparedText, prepareTextLine, setTextFont, transformText, type TextOptions } from './studio/text-style';

/** A slide's numbering belongs to its playlist, not to the saved Item. */
export interface PresentationRenderContext { prayerLabel?: string }
export interface PresentationTextBlock {
  role: SlideTextRole;
  lines: string[];
  x: number;
  y: number;
  width: number;
  fontSize: number;
  lineHeight: number;
  weight: number;
  color: string;
  tracking: number;
  align: CanvasTextAlign;
  /** Font, slant, underline, outline and shadow, as every other text in Lumen is drawn. */
  style: TextOptions;
}
/** The design frame a slide is laid out in. Full-screen slides use 1920×1080. */
export interface PresentationFrame { width: number; height: number }
export const PRESENTATION_FRAME: Readonly<PresentationFrame> = Object.freeze({ width: 1920, height: 1080 });
const FRAME_STEP = 32;
/** A slide placed in a box that is not 16:9 is laid out again in a frame of the
 * box's shape at design scale, instead of being stretched: a side panel wraps
 * narrower and a strip lays out wide. Sizes snap to 32 px so resizing or a
 * morph re-lays text only every few frames (at most about 3% squeeze). */
export function presentationFrame(boxWidth: number, boxHeight: number): Readonly<PresentationFrame> {
  if (!(boxWidth > 0 && boxHeight > 0)) return PRESENTATION_FRAME;
  const scale = Math.min(1920 / boxWidth, 1080 / boxHeight);
  const snap = (value: number, limit: number) => Math.min(limit, Math.max(FRAME_STEP, Math.round(value * scale / FRAME_STEP) * FRAME_STEP));
  const width = snap(boxWidth, 1920), height = snap(boxHeight, 1080);
  return width === 1920 && height === 1080 ? PRESENTATION_FRAME : { width, height };
}
let layouts = new WeakMap<Item, Map<string, { key: string; blocks: PresentationTextBlock[] }>>();
// Rasterising static text once also keeps the canvas antialiasing/compositing
// identical in the DOM preview and the opaque Program canvas. Six frame-sized
// surfaces (at most 1080p) bound this cache to about 48 MiB; video backgrounds remain live.
const surfaces = new Map<string, { blocks: PresentationTextBlock[]; canvas: HTMLCanvasElement }>();
const surfaceIds = new WeakMap<Item, number>();
let nextSurfaceId = 0;
const gradientColors = new Map<string, number[]>();
let colorProbe: CanvasRenderingContext2D | null = null;
function colorChannels(color: string) {
  const cached = gradientColors.get(color); if (cached) return cached;
  // Built-in backgrounds use opaque hex stops. They need no DOM color probe,
  // including when the same painter renders timers on an offscreen canvas.
  const opaqueHex = color.match(/^#([a-f\d]{6})$/i);
  if (opaqueHex) return [0, 2, 4].map(index => parseInt(opaqueHex[1].slice(index, index + 2), 16)).concat(1);
  if (!colorProbe) { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; colorProbe = canvas.getContext('2d')!; }
  colorProbe.fillStyle = color;
  const normalized = String(colorProbe.fillStyle), hex = normalized.match(/^#([a-f\d]{6})$/i), rgb = normalized.match(/^rgba?\(([^)]+)\)$/);
  let channels: number[];
  if (hex) channels = [0, 2, 4].map(index => parseInt(hex[1].slice(index, index + 2), 16)).concat(1);
  else if (rgb) { channels = rgb[1].split(',').map(Number); if (channels.length === 3) channels.push(1); }
  else { colorProbe.clearRect(0, 0, 1, 1); colorProbe.fillRect(0, 0, 1, 1); channels = Array.from(colorProbe.getImageData(0, 0, 1, 1).data); channels[3] /= 255; }
  gradientColors.set(color, channels); if (gradientColors.size > 128) gradientColors.delete(gradientColors.keys().next().value!);
  return channels;
}

/** Match the CSS linear gradients used behind the original slide preview,
 * including their direction, explicit stops and colours with alpha. */
export function drawPresentationGradient(ctx: CanvasRenderingContext2D, css: string | undefined, width: number, height: number): boolean {
  const match = css?.trim().match(/^linear-gradient\((.*)\)$/is);
  if (!match) return false;
  const parts: string[] = []; let depth = 0, start = 0;
  for (let i = 0; i < match[1].length; i++) {
    const c = match[1][i];
    if (c === '(') depth++; else if (c === ')') depth--;
    else if (c === ',' && depth === 0) { parts.push(match[1].slice(start, i).trim()); start = i + 1; }
  }
  parts.push(match[1].slice(start).trim());
  let dx = 0, dy = 1;
  const angle = parts[0]?.match(/^(-?[\d.]+)(deg|turn|rad|grad)$/);
  if (angle) {
    parts.shift(); const radians = Number(angle[1]) * ({ deg: Math.PI / 180, turn: Math.PI * 2, rad: 1, grad: Math.PI / 200 }[angle[2]] ?? 1);
    dx = Math.sin(radians); dy = -Math.cos(radians);
  } else if (parts[0]?.startsWith('to ')) {
    const direction = parts.shift()!;
    dx = direction.includes('right') ? 1 : direction.includes('left') ? -1 : 0;
    dy = direction.includes('bottom') ? 1 : direction.includes('top') ? -1 : 0;
    if (dx && dy) { dx *= height; dy *= width; }
    const magnitude = Math.hypot(dx, dy); if (!magnitude) return false;
    dx /= magnitude; dy /= magnitude;
  }
  const length = Math.abs(width * dx) + Math.abs(height * dy);
  const stops = parts.flatMap(part => {
    const positioned = part.match(/^(.*?)\s+([+-]?(?:\d*\.)?\d+)(%|px)(?:\s+([+-]?(?:\d*\.)?\d+)(%|px))?$/);
    if (!positioned) return [{ color: part, at: undefined as number | undefined }];
    const stop = (value: string, unit: string) => Number(value) / (unit === '%' ? 100 : length);
    const values = [{ color: positioned[1], at: stop(positioned[2], positioned[3]) }];
    if (positioned[4]) values.push({ color: positioned[1], at: stop(positioned[4], positioned[5]) });
    return values;
  });
  if (stops.length < 2) return false;
  stops[0].at ??= 0; stops[stops.length - 1].at ??= 1;
  let previous = 0;
  for (let i = 1; i < stops.length; i++) {
    if (stops[i].at === undefined) continue;
    stops[i].at = Math.max(stops[previous].at!, stops[i].at!);
    for (let j = previous + 1; j < i; j++) stops[j].at = stops[previous].at! + (stops[i].at! - stops[previous].at!) * (j - previous) / (i - previous);
    previous = i;
  }
  const low = Math.min(0, stops[0].at!), high = Math.max(1, stops[stops.length - 1].at!);
  const sx = width / 2 - dx * length / 2, sy = height / 2 - dy * length / 2;
  const gradient = ctx.createLinearGradient(sx + dx * length * low, sy + dy * length * low, sx + dx * length * high, sy + dy * length * high);
  try { stops.forEach(stop => gradient.addColorStop((stop.at! - low) / (high - low), stop.color)); }
  catch { return false; }
  // CSS interpolates translucent stops in premultiplied colour, while Canvas
  // gradients interpolate the raw channels. Subdivide only those intervals.
  for (let i = 1; i < stops.length; i++) {
    const left = stops[i - 1], right = stops[i], a = colorChannels(left.color), b = colorChannels(right.color);
    if (a[3] === b[3] || left.at === right.at) continue;
    for (let step = 1; step < 64; step++) {
      const t = step / 64, alpha = a[3] * (1 - t) + b[3] * t;
      const rgb = [0, 1, 2].map(channel => alpha ? (a[channel] * a[3] * (1 - t) + b[channel] * b[3] * t) / alpha : 0);
      gradient.addColorStop((left.at! + (right.at! - left.at!) * t - low) / (high - low), `rgba(${rgb.join(',')},${alpha})`);
    }
  }
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, height); return true;
}

/** Keeps words readable on any picture until someone sets a shadow of their own. */
export const softShadow = (role: SlideTextRole) => role === 'label' ? { color: 'rgba(125,211,252,.45)', blur: 18, offsetX: 0, offsetY: 2 }
  : { color: 'rgba(0,0,0,.65)', blur: role === 'title' ? 24 : 0, offsetX: 0, offsetY: role === 'title' ? 10 : 2 };

export function hasStructuredPresentation(item: Item) {
  return !item.id.startsWith('cue_') && (hasLayout(item)
    || ['text', 'scripture', 'lyrics', 'announcement'].includes(item.type) && hasOwnLook(item.typography));
}
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/).filter(Boolean)) {
      if (line && ctx.measureText(`${line} ${word}`).width > width) { lines.push(line); line = ''; }
      // Imported references and notes can contain an unbroken URL or word.
      if (ctx.measureText(word).width > width) {
        for (const char of word) {
          if (line && ctx.measureText(line + char).width > width) { lines.push(line); line = ''; }
          line += char;
        }
      } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines;
}

/** Geometry shared by the operator preview and Program, in a 1920×1080 frame
 * or the reflow frame of a non-16:9 layer (see presentationFrame). */
export function layoutPresentationText(ctx: CanvasRenderingContext2D, item: Item, context: PresentationRenderContext = {}, frame: Readonly<PresentationFrame> = PRESENTATION_FRAME): PresentationTextBlock[] {
  const key = JSON.stringify([item.type, item.layout, item.title, item.body, item.reference, item.typography, item.color, context.prayerLabel,
    fontVersion.value, ...(item.type === 'lyrics' || item.type === 'announcement' ? [item.stanzas, item.subtitle] : [])]);
  const frameKey = `${frame.width}x${frame.height}`;
  let variants = layouts.get(item);
  const cached = variants?.get(frameKey);
  if (cached?.key === key) return cached.blocks;
  const widthScale = frame.width / 1920, textHeight = 840 * frame.height / 1080;
  const { width: share, lineUp, gap = 24 * (item.typography?.scale ?? 1), verticalAlign, textStroke, textShadow } = item.typography ?? {};
  const texts = slideTexts(item, context.prayerLabel).map(text => ({ ...text, text: transformText(text.text, text) }));
  function measure(scale: number) {
    return texts.map(({ role, text, fontFamily, fontWeight: weight, italic, underline, align, ...look }) => {
      const width = share ? frame.width * share / 100 : look.width * widthScale;
      // Texts that line up start at the slide's margin instead of moving in with their box. A list stays indented.
      const margin = share || lineUp && !(role === 'body' && isKeyPoints(item)) ? Math.min(128 * widthScale, (frame.width - width) / 2) : (frame.width - width) / 2;
      const fontSize = look.fontSize * scale, tracking = look.letterSpacing * scale;
      const style: TextOptions = { fontFamily, italic, underline, letterSpacing: tracking, textStroke, textShadow: textShadow === null ? undefined : textShadow ?? softShadow(role) };
      setTextFont(ctx, style, fontSize, weight);
      let lines = wrap(ctx, text, width);
      // Balance a multi-line prayer title without changing its chosen size.
      if (role === 'title' && lines.length > 1 && !text.includes('\n')) {
        let low = width / 2, high = width;
        for (let i = 0; i < 10; i++) {
          const middle = (low + high) / 2;
          if (wrap(ctx, text, middle).length <= lines.length) high = middle; else low = middle;
        }
        lines = wrap(ctx, text, high);
      }
      return { role, lines, width, x: align === 'left' ? margin : align === 'right' ? frame.width - margin : frame.width / 2,
        y: 0, fontSize, lineHeight: look.fontSize * look.lineHeight * scale, weight, color: look.color, tracking, align, style } satisfies PresentationTextBlock;
    });
  }
  const height = (blocks: PresentationTextBlock[], scale: number) => blocks.reduce((sum, block) => sum + block.lines.length * block.lineHeight, 0) + Math.max(0, blocks.length - 1) * gap * scale;
  let scale = 1, blocks = measure(scale);
  if (height(blocks, scale) > textHeight) {
    let low = .05, high = 1;
    for (let i = 0; i < 14; i++) {
      const middle = (low + high) / 2;
      if (height(measure(middle), middle) <= textHeight) low = middle; else high = middle;
    }
    scale = low; blocks = measure(scale);
  }
  const room = textHeight - height(blocks, scale);
  let y = (frame.height - textHeight) / 2 + (verticalAlign === 'top' ? 0 : verticalAlign === 'bottom' ? room : room / 2);
  for (const block of blocks) { block.y = y; y += block.lines.length * block.lineHeight + gap * scale; }
  if (!variants) { variants = new Map(); layouts.set(item, variants); }
  // Keep a few frames per slide: Program, a side panel and a morph in flight.
  if (!variants.has(frameKey) && variants.size >= 4) variants.delete(variants.keys().next().value!);
  variants.set(frameKey, { key, blocks });
  return blocks;
}

let ruler: CanvasRenderingContext2D | undefined;
const rule = () => ruler ??= document.createElement('canvas').getContext('2d')!;
/** How much smaller a slide's texts are drawn so that all of them fit. 1: not at all. */
export function fitOf(item: Item, prayerLabel?: string) {
  const [text] = slideTexts(item, prayerLabel);
  return text ? layoutPresentationText(rule(), item, { prayerLabel })[0].fontSize / text.fontSize : 1;
}
/** Where each text stands on the slide, in percent of it. */
export function textAreas(item: Item, prayerLabel?: string) {
  return layoutPresentationText(rule(), item, { prayerLabel }).map(({ role, lines, x, y, lineHeight, fontSize, weight, align, style }) => {
    const width = Math.max(...lines.map(line => prepareTextLine(rule(), line, style, fontSize, weight).width));
    return { role, left: (align === 'left' ? x : align === 'right' ? x - width : x - width / 2) / 19.2, top: y / 10.8, width: width / 19.2, height: lines.length * lineHeight / 10.8 };
  });
}

export function clearPresentationTextLayouts() { layouts = new WeakMap(); surfaces.clear(); }

/** Text only, so the same layout works over live video without recapturing DOM. */
export function drawPresentationText(ctx: CanvasRenderingContext2D, item: Item, context: PresentationRenderContext = {}, width = 1920, height = 1080,
  frame: Readonly<PresentationFrame> = PRESENTATION_FRAME) {
  ctx.save();
  const blocks = layoutPresentationText(ctx, item, context, frame);
  let id = surfaceIds.get(item);
  if (id === undefined) { id = ++nextSurfaceId; surfaceIds.set(item, id); }
  const surfaceKey = `${id}:${frame.width}x${frame.height}`;
  let surface = surfaces.get(surfaceKey);
  if (!surface || surface.blocks !== blocks) {
    const canvas = document.createElement('canvas'); canvas.width = frame.width; canvas.height = frame.height;
    const target = canvas.getContext('2d')!;
    target.textBaseline = 'middle';
    for (const { lines, x, y, fontSize, lineHeight, weight, color, align, style } of blocks) {
      target.fillStyle = color;
      lines.forEach((line, index) => drawPreparedText(target, prepareTextLine(target, line, style, fontSize, weight), x, y + lineHeight * (index + .5), fontSize, weight, style, align));
    }
    surface = { blocks, canvas };
  }
  surfaces.delete(surfaceKey); surfaces.set(surfaceKey, surface);
  while (surfaces.size > 6) surfaces.delete(surfaces.keys().next().value!);
  ctx.drawImage(surface.canvas, 0, 0, width, height);
  ctx.restore();
}
