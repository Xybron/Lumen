import type { SceneLayer, LyricsElement } from '../../../../shared/production';
import type { Item } from '../../types';
import { fontVersion } from '../fonts';
import { resolveTextPadding } from './text-padding';
import { fitTextGroup, type ElementTextStyle, type LayerTextBlock, type MeasureElementText } from './layer-text-layout';

export function lyricsStyle(layer: SceneLayer, element: LyricsElement): ElementTextStyle {
  const factor = element === 'body' ? 1 : element === 'title' ? .58 : element === 'section' ? .62 : .4;
  return { fontFamily: layer.fontFamily, italic: layer.italic, underline: layer.underline,
    lineHeight: layer.lineHeight, letterSpacing: layer.letterSpacing, textTransform: layer.textTransform,
    textStroke: layer.textStroke, textShadow: layer.textShadow, visible: element === 'body' || element === 'credits',
    fontSize: Math.max(12, layer.fontSize * factor), fontWeight: element === 'body' ? layer.fontWeight : element === 'credits' ? 400 : 600,
    color: layer.color, align: layer.align, ...layer.lyrics?.[element] };
}
export function lyricsContent(item: Item) {
  return { body: (item.stanzas?.length ? item.stanzas.map(stanza => stanza.lines).join('\n\n') : item.body ?? '').trim(),
    title: item.title?.trim() ?? '', section: item.reference?.trim() ?? '', credits: item.subtitle?.trim() ?? '' };
}
export interface LyricsLayout { blocks: LayerTextBlock<LyricsElement>[]; insets: ReturnType<typeof resolveTextPadding> }
export function layoutLyrics(item: Item, layer: SceneLayer, width: number, height: number, measure: MeasureElementText): LyricsLayout {
  const design = layer.lyrics ?? {}, content = lyricsContent(item);
  const insets = resolveTextPadding(width, height, layer.textPadding, 'overlay');
  const w = Math.max(1, width - insets.left - insets.right), h = Math.max(1, height - insets.top - insets.bottom);
  const styles = { body: lyricsStyle(layer, 'body'), title: lyricsStyle(layer, 'title'), section: lyricsStyle(layer, 'section'), credits: lyricsStyle(layer, 'credits') };
  const visible = (key: LyricsElement) => styles[key].visible && !!content[key];
  const gap = Math.min(design.gap ?? 12, h / 6, w / 6), blocks: LayerTextBlock<LyricsElement>[] = [];
  const group = (keys: LyricsElement[], x: number, columnWidth: number) => {
    const entries = keys.filter(visible).map(key => ({ key, text: content[key], style: styles[key] }));
    blocks.push(...fitTextGroup(entries, { x, y: insets.top, width: columnWidth, height: h }, gap, layer.verticalAlign, measure));
  };
  if (design.layout === 'split' && visible('body') && (visible('title') || visible('section') || visible('credits'))) {
    const metadataWidth = Math.max(1, (w - gap * 2) * (design.metadataWidth ?? 25) / 100);
    group(['title', 'section', 'credits'], insets.left, metadataWidth);
    group(['body'], insets.left + metadataWidth + gap * 2, Math.max(1, w - metadataWidth - gap * 2));
  } else group(design.layout === 'header' ? ['title', 'section', 'body', 'credits'] : ['body', 'title', 'section', 'credits'], insets.left, w);
  return { blocks, insets };
}

export function createLyricsLayoutCache(measure: MeasureElementText) {
  const cache = new WeakMap<Item, Map<string, LyricsLayout>>();
  return (item: Item, layer: SceneLayer, w: number, h: number) => {
    const key = JSON.stringify([item.body, item.stanzas, item.title, item.reference, item.subtitle, w, h, layer.lyrics, layer.fontSize,
      layer.fontWeight, layer.color, layer.align, layer.fontFamily, layer.italic, layer.underline, layer.lineHeight,
      layer.letterSpacing, layer.textTransform, layer.verticalAlign, layer.textPadding, layer.textStroke, layer.textShadow, fontVersion.value]);
    let variants = cache.get(item);
    if (!variants) { variants = new Map(); cache.set(item, variants); }
    let layout = variants.get(key);
    if (!layout) { layout = layoutLyrics(item, layer, w, h, measure); if (variants.size >= 16) variants.delete(variants.keys().next().value!); variants.set(key, layout); }
    return layout;
  };
}
export const LYRICS_PRESETS = [
  { id: 'clean', name: 'Worship clean', description: 'Clear lyrics over your camera. Room for the moment.' },
  { id: 'ribbon', name: 'Glass ribbon', description: 'A soft gradient with the song title above the words.' },
  { id: 'fullscreen', name: 'Full screen', description: 'Large, centered lyrics for the whole room.' },
] as const;
export type LyricsPreset = typeof LYRICS_PRESETS[number]['id'];
export function lyricsPreset(preset: LyricsPreset): Partial<SceneLayer> {
  const full = preset === 'fullscreen', ribbon = preset === 'ribbon';
  return { x: full ? 0 : 5, y: full ? 0 : ribbon ? 69 : 74, width: full ? 100 : 90, height: full ? 100 : ribbon ? 25 : 20,
    radius: ribbon ? 18 : 0, channelStyle: 'overlay', background: full ? '#10131b' : ribbon ? '#171a24' : '#00000000',
    backgroundGradient: full ? 'linear-gradient(145deg, #182735 0%, #10131b 100%)' : ribbon ? 'linear-gradient(110deg, #171a24 0%, #342b48 100%)' : null,
    mediaBackground: null, fillOpacity: ribbon ? .9 : 1, verticalAlign: 'middle',
    textPadding: { top: full ? 100 : 20, right: full ? 140 : 52, bottom: full ? 100 : 20, left: full ? 140 : 52, linked: false },
    lyrics: { layout: ribbon ? 'header' : 'stack', metadataWidth: 25, gap: full ? 24 : 12,
      body: { visible: true, fontFamily: 'system', fontSize: full ? 82 : ribbon ? 46 : 54, fontWeight: 600, align: 'center', color: '#ffffff', italic: false, underline: false, textTransform: 'none', lineHeight: 1.18, letterSpacing: 0 },
      title: { visible: ribbon, fontFamily: 'system', fontSize: full ? 32 : 25, fontWeight: 500, align: 'center', color: '#d6c4ed', italic: false, underline: false, textTransform: 'none', lineHeight: 1.2, letterSpacing: .5 },
      section: { visible: false, fontFamily: 'system', fontSize: 22, fontWeight: 600, align: 'center', color: '#d8deca', italic: false, underline: false, textTransform: 'uppercase', lineHeight: 1.2, letterSpacing: 1 },
      credits: { visible: true, fontFamily: 'system', fontSize: full ? 22 : 18, fontWeight: 400, align: 'center', color: '#bbc0c9', italic: false, underline: false, textTransform: 'none', lineHeight: 1.2, letterSpacing: 0 } },
  };
}
