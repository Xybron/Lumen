import { basicFont } from '../../../shared/fonts.js';
import { timerParts, timerValue, timerWaiting } from '../../../shared/timers.js';
import type { TimerConfig, TimerRuntime } from '../../../shared/timers';
import { drawBackground } from './background-art';
import { drawnWeight, fontNames, type FontUse } from './fonts';

/** Timers from before the font library have one of three fonts, and digital ones always the last. */
const FIRST_FONTS = { modern: 'inter', editorial: 'georgia', mono: 'courier' };
/** The font of the time itself. */
export const timerFont = (config: TimerConfig) => config.fontFamily ?? FIRST_FONTS[config.style === 'digital' ? 'mono' : config.font];
/** The way back: a chosen font, with the nearest of the three for an older Lumen. */
export function withTimerFont(config: TimerConfig, fontFamily: string): TimerConfig {
  const basic = basicFont(fontFamily);
  return { ...config, fontFamily, font: basic === 'courier' ? 'mono' : basic === 'georgia' || basic === 'times' ? 'editorial' : 'modern' };
}
/** Everything that has to be loaded before this timer can be shown. */
export function timerFonts(config: TimerConfig): FontUse[] {
  return [{ id: timerFont(config), weight: config.fontWeight ?? 400 }, { id: config.headingFont ?? 'inter', weight: 400 }];
}
export const timerMotionPreference = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)') : undefined;
const flipDuration = 520;
type Parts = ReturnType<typeof timerParts>;
interface FlipState { key: string; runtime: TimerRuntime; parts: Parts; now: number; from?: Parts; startedAt: number }
// Animation history belongs to the drawing surface, never to the timer clock.
// Multiple layers of the same channel share the same phase on that surface.
const flipStates = new WeakMap<CanvasRenderingContext2D, Map<string, FlipState>>();
function tickAge(config: TimerConfig, runtime: TimerRuntime, now: number) {
  const value = config.mode === 'date' ? Date.parse(config.targetAt) - now
    : config.mode === 'countdown' ? runtime.valueMs - (runtime.running ? Math.max(0, now - runtime.anchorMs) : 0)
    : timerValue(config, runtime, now);
  return ((config.mode === 'clock' || config.mode === 'elapsed' ? value : -value) % 1000 + 1000) % 1000;
}
function sameParts(a: Parts, b: Parts) { return a.length === b.length && a.every((part, i) => part.value === b[i].value); }
function flipFrame(ctx: CanvasRenderingContext2D, config: TimerConfig, runtime: TimerRuntime, now: number, parts: Parts, motion: boolean) {
  let states = flipStates.get(ctx);
  if (!states) { states = new Map(); flipStates.set(ctx, states); }
  const id = runtime.channelId;
  const prior = states.get(id);
  const key = [config.style, config.mode, timerFont(config), config.fontWeight, config.timeZone, config.targetAt, runtime.generation].join('|');
  const completing = prior?.runtime.running && runtime.finished && !prior.runtime.finished;
  const continuous = motion && config.style === 'flip' && prior && prior.key === key && now >= prior.now && now - prior.now < 1500
    && prior.runtime.anchorMs === runtime.anchorMs && (completing || prior.runtime.running === runtime.running && prior.runtime.valueMs === runtime.valueMs);
  const state: FlipState = continuous ? prior : { key, runtime, parts, now, startedAt: 0 };
  if (!sameParts(state.parts, parts)) {
    // Use the station's second boundary, so separate outputs stay in phase.
    // A seek, adjustment, resumed page or new style settles immediately.
    const clock = completing ? state.runtime : runtime;
    const boundary = now - tickAge(config, clock, now);
    const previous = timerParts(config, clock, boundary - 1);
    state.from = continuous && sameParts(state.parts, previous) ? previous : undefined;
    state.startedAt = boundary;
  }
  state.runtime = { ...runtime }; state.parts = parts; state.now = now;
  if (now - state.startedAt >= flipDuration) state.from = undefined;
  // Bound history for long-running compositors that visit many channels.
  if (!states.has(id) && states.size >= 128) states.delete(states.keys().next().value!);
  states.set(id, state);
  const moving = config.mode === 'clock' || config.mode === 'date' && Date.parse(config.targetAt) > now
    || runtime.running && !(config.mode === 'countdown' && config.atZero !== 'overtime' && timerValue(config, runtime, now) <= 0);
  const next = motion && config.style === 'flip' && moving ? 1001 - tickAge(config, runtime, now) : undefined;
  return { from: state.from, progress: Math.min(1, Math.max(0, (now - state.startedAt) / flipDuration)), next: state.from ? 0 : next };
}

function flipTile(ctx: CanvasRenderingContext2D, value: string, oldValue: string | undefined, progress: number,
  x: number, cy: number, width: number, size: number, ink: string, background: string) {
  const half = size * .69, center = x + width / 2;
  ctx.save(); ctx.beginPath(); ctx.roundRect(x, cy - half, width, half * 2, size * .07); ctx.clip();
  function panel(text: string, top: boolean, scale = 1, shadow = 0) {
    ctx.save(); ctx.translate(center, cy); ctx.scale(1, scale);
    ctx.beginPath(); ctx.rect(-width / 2, top ? -half : 0, width, half); ctx.clip();
    ctx.fillStyle = background; ctx.fillRect(-width / 2, -half, width, half * 2);
    ctx.fillStyle = top ? '#ffffff07' : '#ffffff10'; ctx.fillRect(-width / 2, -half, width, half * 2);
    ctx.fillStyle = ink; ctx.fillText(text, 0, size * .035);
    if (shadow) { ctx.fillStyle = `rgba(0,0,0,${shadow})`; ctx.fillRect(-width / 2, -half, width, half * 2); }
    ctx.restore();
  }
  const changing = oldValue !== undefined && oldValue !== value && progress < 1;
  panel(value, true);
  panel(changing ? oldValue : value, false);
  if (changing) {
    if (progress < .5) {
      const angle = progress * Math.PI;
      panel(oldValue, true, Math.max(.001, Math.cos(angle)), Math.sin(angle) * .35);
    } else {
      const angle = (progress - .5) * Math.PI;
      panel(value, false, Math.max(.001, Math.sin(angle)), Math.cos(angle) * .3);
    }
  }
  ctx.fillStyle = '#00000055'; ctx.fillRect(x, cy, width, Math.max(1, size * .008));
  ctx.restore();
}
function wrapped(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, size: number, maxLines = 2) {
  const words = text.split(/\s+/), lines: string[] = []; let line = '';
  for (const word of words) { const next = line ? `${line} ${word}` : word; if (ctx.measureText(next).width > width && line) { lines.push(line); line = word; } else line = next; }
  if (line) lines.push(line);
  for (let i = 0; i < Math.min(lines.length, maxLines); i++) {
    let text = lines[i];
    if (i === maxLines - 1 && lines.length > maxLines) text += '…';
    ctx.fillText(text, x, y + i * size * 1.35, width);
  }
}
/** Identical painter for the channel, scene cards, compositor and live output. */
export function drawTimer(ctx: CanvasRenderingContext2D, config: TimerConfig, runtime: TimerRuntime, now: number,
  width: number, height: number, only = false, color?: string, motion = !timerMotionPreference?.matches): number | undefined {
  const waiting = timerWaiting(config, runtime);
  if (waiting && config.schedule?.waiting === 'hidden') return;
  ctx.save();
  if (!only) {
    ctx.fillStyle = config.background; ctx.fillRect(0, 0, width, height);
    if (config.backgroundGradient) drawBackground(ctx, config.backgroundGradient, width, height);
  }
  const value = timerValue(config, runtime, now), parts = timerParts(config, runtime, now);
  const flip = flipFrame(ctx, config, runtime, now, parts, motion);
  const ink = color ?? (value < 0 && config.mode === 'countdown' ? '#efa69b' : config.warning && config.mode === 'countdown' && value > 0 && value <= 60000 ? '#dfbd7e' : config.color);
  const font = fontNames(timerFont(config)), weight = drawnWeight(timerFont(config), config.fontWeight ?? 400);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = ink;
  if (waiting && config.schedule?.waiting === 'message') {
    const size = Math.min(width * .06, height * .25); ctx.font = `${weight} ${size}px ${font}`;
    wrapped(ctx, config.schedule.waitingMessage, width / 2, height / 2 - size * .45, width * .86, size, 3); ctx.restore(); return;
  }
  const ended = runtime.finished || ['countdown', 'date'].includes(config.mode) && value <= 0 && (runtime.running || config.mode === 'date');
  if (ended && config.atZero === 'message') {
    const size = Math.min(width * .06, height * .25); ctx.font = `${weight} ${size}px ${font}`;
    wrapped(ctx, config.endMessage, width / 2, height / 2 - size * .45, width * .86, size, 3); ctx.restore(); return;
  }
  const maxHeight = height * (only ? config.mode === 'date' ? .54 : config.style === 'flip' ? .70 : .76 : .34), maxWidth = width * .86;
  const gap = width * (config.style === 'flip' ? .025 : .018);
  let size = Math.min(maxHeight, width * (parts.length === 4 ? .105 : parts.length === 3 ? .135 : .18));
  if (only) size = Math.min(maxHeight, width * (parts.length === 4 ? .13 : parts.length === 3 ? .17 : .23));
  const measure = () => { ctx.font = `${weight} ${size}px ${font}`; return parts.map(part => config.style === 'flip'
    ? Math.max(ctx.measureText(part.value).width, ctx.measureText('8'.repeat(part.value.length)).width)
    : ctx.measureText(part.value).width); };
  let widths = measure();
  const total = () => widths.reduce((sum, item) => sum + item, 0) + (config.style === 'flip' ? parts.length * size * .32 + (parts.length - 1) * gap : (parts.length - 1) * (gap * 2 + size * .22));
  if (total() > maxWidth) { size *= maxWidth / total(); widths = measure(); }
  const cy = height * (config.mode === 'date' ? only ? .42 : .47 : .50); let x = (width - total()) / 2;
  for (let i = 0; i < parts.length; i++) {
    const tileWidth = widths[i] + (config.style === 'flip' ? size * .32 : 0), center = x + tileWidth / 2;
    if (config.style === 'flip') {
      flipTile(ctx, parts[i].value, flip.from?.[i]?.value, flip.progress, x, cy, tileWidth, size, ink, config.background);
    } else { ctx.fillStyle = ink; ctx.fillText(parts[i].value, center, cy + size * .035); }
    if (config.mode === 'date') {
      ctx.font = `400 ${Math.max(8, size * .13)}px Inter, Arial, sans-serif`; ctx.globalAlpha = .65;
      ctx.fillStyle = ink; ctx.fillText(parts[i].label.toUpperCase(), center, cy + size * .94); ctx.globalAlpha = 1; ctx.font = `${weight} ${size}px ${font}`;
    }
    x += tileWidth;
    if (i < parts.length - 1) {
      if (config.style === 'flip') x += gap;
      else { ctx.globalAlpha = .4; ctx.fillStyle = ink; ctx.fillText(':', x + gap + size * .11, cy); ctx.globalAlpha = 1; x += gap * 2 + size * .22; }
    }
  }
  if (!only && config.showHeadings) {
    const titleSize = Math.min(width * .021, height * .06), subSize = Math.min(width * .018, height * .05);
    const heading = config.headingFont ?? 'inter', style = drawnWeight(heading, 400), names = fontNames(heading);
    ctx.fillStyle = config.color; ctx.globalAlpha = .7; ctx.font = `${style} ${titleSize}px ${names}`;
    wrapped(ctx, config.heading.toUpperCase(), width / 2, height * .22, width * .88, titleSize);
    ctx.globalAlpha = .55; ctx.font = `${style} ${subSize}px ${names}`;
    wrapped(ctx, config.subheading, width / 2, height * .79, width * .88, subSize);
  }
  ctx.restore();
  return flip.next;
}
