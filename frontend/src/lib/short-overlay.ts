import type { ClipTimeline, ClipTimelineItem } from '../../../shared/clips';
import { drawCaption, drawTitle, type CaptionContext } from '../../../shared/caption-render.js';
import { activeCaption } from './clip-captions';
import { exportBox, FRAME_SIZES } from './clip-render';

let scratch: HTMLCanvasElement | null = null;
/**
 * One reused export-size layer. Canvas shadows ignore transforms, so text is
 * drawn at export size and then scaled: glows and shadows keep the export's look.
 */
function layer(width: number, height: number) {
  scratch ??= document.createElement('canvas');
  if (scratch.width < width || scratch.height < height) { scratch.width = Math.max(scratch.width, width); scratch.height = Math.max(scratch.height, height); }
  const context = scratch.getContext('2d')!;
  context.clearRect(0, 0, width, height);
  return { canvas: scratch, context };
}
const visible = (item: ClipTimelineItem, atMs: number) => atMs >= item.startMs && atMs < item.startMs + item.durationMs;

/** A short's state at `atMs` in a vertical frame: what changes it from the last drawing. */
export function overlayKey(timeline: ClipTimeline, atMs: number) {
  return timeline.tracks.slice(1).flatMap(track => track.items.filter(item => visible(item, atMs)).map(item => {
    if (!item.captions) return item.id;
    const state = activeCaption(item.captions, atMs - item.startMs);
    return `${item.id}:${state.segment?.id ?? ''}:${state.active}`;
  })).join('|');
}

/** Draws a vertical short's titles, captions and logo at `atMs`; `scale` maps 1080 × 1920 to the target. */
export function drawShortOverlay(target: CanvasRenderingContext2D, timeline: ClipTimeline, atMs: number, scale: number, image: (id: string) => CanvasImageSource & { width: number; height: number } | null) {
  const [frameWidth, frameHeight] = FRAME_SIZES['9:16'];
  for (const track of timeline.tracks.slice(1)) for (const item of track.items) {
    if (!visible(item, atMs)) continue;
    const box = exportBox('9:16', item.width, item.height), x = Math.round(frameWidth * item.x) * scale, y = Math.round(frameHeight * item.y) * scale;
    if (item.kind === 'image' && item.source?.kind === 'asset') {
      const source = image(item.source.id); if (!source?.width) continue;
      const fit = Math.min(box.width / source.width, box.height / source.height), width = source.width * fit, height = source.height * fit;
      target.globalAlpha = item.opacity;
      target.drawImage(source, x + (box.width - width) / 2 * scale, y + (box.height - height) / 2 * scale, width * scale, height * scale);
      target.globalAlpha = 1;
      continue;
    }
    if (item.kind !== 'text' || (!item.captions && !item.font)) continue;
    const { canvas, context } = layer(box.width, box.height), draw = context as unknown as CaptionContext;
    if (item.captions) {
      const state = activeCaption(item.captions, atMs - item.startMs);
      if (!state.segment) continue;
      drawCaption(draw, state.segment.words, state.active, item.captions.style, box.width, box.height, frameHeight);
    } else drawTitle(draw, item, box.width, box.height, frameHeight);
    target.drawImage(canvas, 0, 0, box.width, box.height, x, y, box.width * scale, box.height * scale);
  }
}
