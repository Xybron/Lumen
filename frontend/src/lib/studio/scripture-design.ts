import type { SceneLayer, ScriptureElement, ScriptureLayerDesign } from '../../../../shared/production';
import type { Item } from '../../types';
import { fontVersion } from '../fonts';
import { resolveTextPadding } from './text-padding';
import { fitTextGroup, type ElementTextStyle, type LayerTextBlock, type MeasureElementText } from './layer-text-layout';
import { keepBookTogether, shortBookName } from './scripture-book-names';

export type ScriptureStyle = ElementTextStyle;
export function scriptureStyle(layer: SceneLayer, element: ScriptureElement): ScriptureStyle {
  // The Bible's copyright line looks like the verse, only small, and stays off the screen until someone switches it on.
  if (element === 'attribution') {
    const body = scriptureStyle(layer, 'body');
    return { ...body, visible: false, fontSize: Math.max(12, body.fontSize * .3), fontWeight: 400, italic: false, underline: false, ...layer.scripture?.attribution };
  }
  const factor = element === 'body' ? 1 : element === 'reference' ? .62 : .4;
  return { fontFamily: layer.fontFamily, italic: layer.italic, underline: layer.underline,
    lineHeight: layer.lineHeight, letterSpacing: layer.letterSpacing, textTransform: layer.textTransform,
    textStroke: layer.textStroke, textShadow: layer.textShadow, visible: true,
    fontSize: Math.max(12, layer.fontSize * factor), fontWeight: element === 'body' ? layer.fontWeight : element === 'reference' ? 600 : 400,
    color: layer.color, align: layer.align, ...layer.scripture?.[element] };
}

/** The narrow reference column of a split layout reads best with short book names. */
export function scriptureBookNames(design: ScriptureLayerDesign = {}): NonNullable<ScriptureLayerDesign['bookNames']> {
  return design.bookNames ?? (design.layout === 'split' ? 'short' : 'full');
}

/** Worship cues use “Book chapter:verse · VERSION”. Attribution is separate. */
export function scriptureContent(item: Item, format: ScriptureLayerDesign['referenceFormat'] = 'full', bookNames: ScriptureLayerDesign['bookNames'] = 'full') {
  const raw = (item.reference || item.title || '').trim();
  const separator = raw.lastIndexOf(' · ');
  const reference = separator < 0 ? raw : raw.slice(0, separator);
  const version = separator < 0 ? '' : raw.slice(separator + 3).trim();
  // Match the final chapter/verse segment, leaving numbered and multiword book names intact.
  const verse = reference.match(/^(.*?)\s+(\d+:\d+.*)$/u);
  const citation = verse ?? reference.match(/^(.*?)\s+(\d+(?:\s*[-–]\s*\d+)?)$/u);
  const named = citation?.[1] ?? reference;
  const book = keepBookTogether(bookNames === 'short' ? shortBookName(named) : named);
  const full = citation ? `${book} ${citation[2]}` : book;
  return { body: item.body?.trim() ?? '', version,
    reference: !verse || format === 'full' ? full : format === 'numbers' ? verse[2] : `${verse[2]}\n${book}`,
    attribution: item.id.startsWith('cue_') ? item.subtitle?.trim() ?? '' : '' };
}

export type ScriptureBlock = LayerTextBlock<ScriptureElement>;
export interface ScriptureLayout { blocks: ScriptureBlock[]; insets: ReturnType<typeof resolveTextPadding> }
type Measure = MeasureElementText;
/** Shared by the canvas and DOM posters. Each column fits independently. */
export function layoutScripture(item: Item, layer: SceneLayer, width: number, height: number, measure: Measure): ScriptureLayout {
  const design = layer.scripture ?? {}, content = scriptureContent(item, design.referenceFormat, scriptureBookNames(design));
  const insets = resolveTextPadding(width, height, layer.textPadding, 'overlay');
  const w = Math.max(1, width - insets.left - insets.right), h = Math.max(1, height - insets.top - insets.bottom);
  const styles = { body: scriptureStyle(layer, 'body'), reference: scriptureStyle(layer, 'reference'), version: scriptureStyle(layer, 'version'), attribution: scriptureStyle(layer, 'attribution') };
  const visible = (key: ScriptureElement) => styles[key].visible && !!content[key];
  const blocks: ScriptureBlock[] = [];
  const gap = Math.min(design.gap ?? 12, h / 6, w / 6);
  const group = (keys: ScriptureElement[], x: number, columnWidth: number) => {
    const entries = keys.filter(visible).map(key => ({ key, text: content[key], style: styles[key] }));
    blocks.push(...fitTextGroup(entries, { x, y: insets.top, width: columnWidth, height: h }, gap, layer.verticalAlign, measure));
  };
  if (design.layout === 'split' && visible('body') && (visible('reference') || visible('version'))) {
    const referenceWidth = Math.max(1, (w - gap * 2) * (design.referenceWidth ?? 24) / 100);
    group(['version', 'reference'], insets.left, referenceWidth);
    group(['body', 'attribution'], insets.left + referenceWidth + gap * 2, Math.max(1, w - referenceWidth - gap * 2));
  } else group(design.layout === 'header' ? ['version', 'reference', 'body', 'attribution'] : ['body', 'reference', 'version', 'attribution'], insets.left, w);
  return { blocks, insets };
}

export function createScriptureLayoutCache(measure: Measure) {
  const cache = new WeakMap<Item, Map<string, ScriptureLayout>>();
  return (item: Item, layer: SceneLayer, w: number, h: number) => {
    const key = JSON.stringify([item.body, item.title, item.reference, item.subtitle, w, h, layer.scripture, layer.fontSize,
      layer.fontWeight, layer.color, layer.align, layer.fontFamily, layer.italic, layer.underline, layer.lineHeight,
      layer.letterSpacing, layer.textTransform, layer.verticalAlign, layer.textPadding, layer.textStroke, layer.textShadow, fontVersion.value]);
    let variants = cache.get(item);
    if (!variants) { variants = new Map(); cache.set(item, variants); }
    let layout = variants.get(key);
    if (!layout) { layout = layoutScripture(item, layer, w, h, measure); if (variants.size >= 16) variants.delete(variants.keys().next().value!); variants.set(key, layout); }
    return layout;
  };
}

export const SCRIPTURE_PRESETS = [
  { id: 'broadcast', name: 'Broadcast split', description: 'A distinct reference column. Clear and familiar.' },
  { id: 'glass', name: 'Glass ribbon', description: 'A floating ribbon with a soft violet gradient.' },
  { id: 'minimal', name: 'Minimal', description: 'Open composition. Expressive, elegant typography.' },
] as const;
export type ScripturePreset = typeof SCRIPTURE_PRESETS[number]['id'];
export function scripturePreset(preset: ScripturePreset): Partial<SceneLayer> {
  const broadcast = preset === 'broadcast', glass = preset === 'glass';
  return { x: broadcast ? 0 : 5, y: broadcast ? 76 : 70, width: broadcast ? 100 : 90, height: broadcast ? 24 : 25,
    radius: glass ? 18 : 0, channelStyle: 'overlay', background: preset === 'minimal' ? '#00000000' : '#17191f',
    backgroundGradient: glass ? 'linear-gradient(110deg, #171a24 0%, #342b48 100%)' : null,
    mediaBackground: null, fillOpacity: broadcast ? .92 : .88, verticalAlign: 'middle',
    textPadding: { top: 24, right: 56, bottom: 24, left: 56, linked: false },
    scripture: { layout: broadcast ? 'split' : glass ? 'header' : 'stack', referenceFormat: broadcast ? 'split' : 'full', referenceWidth: 23, gap: 14,
      body: { visible: true, fontFamily: preset === 'minimal' ? 'georgia' : 'system', fontSize: preset === 'minimal' ? 44 : 38, fontWeight: 400, align: 'left', color: '#ffffff', italic: false, underline: false, textTransform: 'none', lineHeight: 1.24, letterSpacing: 0 },
      reference: { visible: true, fontFamily: 'system', fontSize: broadcast ? 44 : 30, fontWeight: 600, align: broadcast ? 'right' : 'left', color: '#ffffff', italic: false, underline: false, textTransform: 'none', lineHeight: 1.16, letterSpacing: 0 },
      version: { visible: true, fontFamily: 'system', fontSize: 23, fontWeight: 600, align: broadcast ? 'right' : 'left', color: broadcast ? '#ed8c7b' : glass ? '#c8a8ef' : '#e9ddbb', italic: false, underline: false, textTransform: 'uppercase', lineHeight: 1.2, letterSpacing: 1 } },
  };
}
