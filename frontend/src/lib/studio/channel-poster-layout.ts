import { createScriptureLayoutCache } from './scripture-design';
import { createLyricsLayoutCache } from './lyrics-design';
import type { Item } from '../../types';
import { channelText, layoutChannelOverlay, type ChannelOverlayLayout } from './channel-overlay';
import { measureStyledText, textMetricsKey, type TextOptions } from './text-style';
import { layoutPresentationText, PRESENTATION_FRAME, type PresentationFrame } from '../presentation-slide';

type Measure = (text: string, fontSize: number, fontWeight: number, style?: TextOptions) => number;

// A channel can be reused in several scenes. Keep only a few geometry variants
// per content object, and let discarded channel content be garbage-collected.
export function createChannelPosterLayoutCache(measure: Measure, variantLimit = 16) {
  const cache = new WeakMap<Item, Map<string, ChannelOverlayLayout>>();
  return (item: Item, width: number, height: number, fontSize: number, fontWeight: number, style: TextOptions = {}) => {
    // Read every text input here so in-place presentation edits invalidate Vue
    // computeds too; object identity alone is insufficient for editable slides.
    const key = JSON.stringify([channelText(item), item.type === 'notes' ? item.title ?? '' : '', item.reference ?? '',
      item.id.startsWith('cue_') ? item.subtitle ?? '' : '', width, height, fontSize, fontWeight, textMetricsKey(style)]);
    let variants = cache.get(item);
    if (!variants) { variants = new Map(); cache.set(item, variants); }
    const existing = variants.get(key);
    if (existing) return existing;
    const layout = layoutChannelOverlay(item, width, height, fontSize, fontWeight, (text, size, weight) => measure(text, size, weight, style), style);
    if (variants.size >= variantLimit) variants.delete(variants.keys().next().value!);
    variants.set(key, layout);
    return layout;
  };
}

let context: CanvasRenderingContext2D | null = null;
function measurementContext() { return context ??= document.createElement('canvas').getContext('2d'); }
/** A slide's texts as Program lays them out. */
export function slidePosterLayout(item: Item, frame: Readonly<PresentationFrame> = PRESENTATION_FRAME) {
  const ctx = measurementContext();
  return ctx ? layoutPresentationText(ctx, item, {}, frame) : [];
}
export const channelPosterLayout = createChannelPosterLayoutCache((text, size, weight, style = {}) => {
  // Detached measurement only. A shared context avoids allocating a canvas
  // for each scene after every Studio document update or audio fader change.
  measurementContext();
  if (!context) return text.length * size * .55;
  return measureStyledText(context, text, style, size, weight);
});

export const scripturePosterLayout = createScriptureLayoutCache((text, style) => {
  const ctx = measurementContext();
  return ctx ? measureStyledText(ctx, text, style, style.fontSize, style.fontWeight) : text.length * style.fontSize * .55;
});

export const lyricsPosterLayout = createLyricsLayoutCache((text, style) => {
  const ctx = measurementContext();
  return ctx ? measureStyledText(ctx, text, style, style.fontSize, style.fontWeight) : text.length * style.fontSize * .55;
});
