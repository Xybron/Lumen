import { timerParts, timerValue } from '../../../shared/timers.js';
import type { TimerConfig, TimerRuntime } from '../../../shared/timers';

const fonts = { modern: 'Inter, Arial, sans-serif', editorial: 'Georgia, serif', mono: '"Courier New", monospace' };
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
  width: number, height: number, only = false, color?: string) {
  ctx.save();
  if (!only) { ctx.fillStyle = config.background; ctx.fillRect(0, 0, width, height); }
  const value = timerValue(config, runtime, now), parts = timerParts(config, runtime, now);
  const ink = color ?? (value < 0 && config.mode === 'countdown' ? '#efa69b' : config.warning && config.mode === 'countdown' && value > 0 && value <= 60000 ? '#dfbd7e' : config.color);
  const font = config.style === 'digital' ? fonts.mono : fonts[config.font];
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = ink;
  const ended = runtime.finished || ['countdown', 'date'].includes(config.mode) && value <= 0 && (runtime.running || config.mode === 'date');
  if (ended && config.atZero === 'message') {
    const size = Math.min(width * .06, height * .25); ctx.font = `400 ${size}px ${font}`;
    wrapped(ctx, config.endMessage, width / 2, height / 2 - size * .45, width * .86, size, 3); ctx.restore(); return;
  }
  const maxHeight = height * (only ? config.mode === 'date' ? .54 : config.style === 'flip' ? .70 : .76 : .34), maxWidth = width * .86;
  const gap = width * (config.style === 'flip' ? .025 : .018);
  let size = Math.min(maxHeight, width * (parts.length === 4 ? .105 : parts.length === 3 ? .135 : .18));
  if (only) size = Math.min(maxHeight, width * (parts.length === 4 ? .13 : parts.length === 3 ? .17 : .23));
  const measure = () => { ctx.font = `400 ${size}px ${font}`; return parts.map(part => ctx.measureText(part.value).width); };
  let widths = measure();
  const total = () => widths.reduce((sum, item) => sum + item, 0) + (config.style === 'flip' ? parts.length * size * .32 + (parts.length - 1) * gap : (parts.length - 1) * (gap * 2 + size * .22));
  if (total() > maxWidth) { size *= maxWidth / total(); widths = measure(); }
  const cy = height * (config.mode === 'date' ? only ? .42 : .47 : .50); let x = (width - total()) / 2;
  for (let i = 0; i < parts.length; i++) {
    const tileWidth = widths[i] + (config.style === 'flip' ? size * .32 : 0), center = x + tileWidth / 2;
    if (config.style === 'flip') {
      ctx.fillStyle = only ? '#ffffff0b' : '#ffffff07'; ctx.beginPath(); ctx.roundRect(x, cy - size * .69, tileWidth, size * 1.38, size * .07); ctx.fill();
      ctx.fillStyle = '#ffffff07'; ctx.fillRect(x, cy, tileWidth, size * .66);
      ctx.fillStyle = ink; ctx.fillText(parts[i].value, center, cy + size * .035);
      ctx.fillStyle = '#00000040'; ctx.fillRect(x, cy, tileWidth, Math.max(1, size * .008));
    } else { ctx.fillStyle = ink; ctx.fillText(parts[i].value, center, cy + size * .035); }
    if (config.mode === 'date') {
      ctx.font = `400 ${Math.max(8, size * .13)}px Inter, Arial, sans-serif`; ctx.globalAlpha = .65;
      ctx.fillStyle = ink; ctx.fillText(parts[i].label.toUpperCase(), center, cy + size * .94); ctx.globalAlpha = 1; ctx.font = `400 ${size}px ${font}`;
    }
    x += tileWidth;
    if (i < parts.length - 1) {
      if (config.style === 'flip') x += gap;
      else { ctx.globalAlpha = .4; ctx.fillStyle = ink; ctx.fillText(':', x + gap + size * .11, cy); ctx.globalAlpha = 1; x += gap * 2 + size * .22; }
    }
  }
  if (!only && config.showHeadings) {
    const titleSize = Math.min(width * .021, height * .06), subSize = Math.min(width * .018, height * .05);
    ctx.fillStyle = config.color; ctx.globalAlpha = .7; ctx.font = `400 ${titleSize}px Inter, Arial, sans-serif`;
    wrapped(ctx, config.heading.toUpperCase(), width / 2, height * .22, width * .88, titleSize);
    ctx.globalAlpha = .55; ctx.font = `400 ${subSize}px Inter, Arial, sans-serif`;
    wrapped(ctx, config.subheading, width / 2, height * .79, width * .88, subSize);
  }
  ctx.restore();
}
