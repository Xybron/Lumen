import type { LayerElementTextStyle, SceneLayer } from '../../../../shared/production';
import { transformText, type TextOptions } from './text-style';

export type ElementTextStyle = TextOptions & Required<Pick<LayerElementTextStyle, 'visible' | 'fontSize' | 'fontWeight' | 'color' | 'align'>>;
export interface LayerTextBlock<Key extends string = string> { key: Key; text: string; lines: string[]; x: number; y: number; width: number; lineHeight: number; style: ElementTextStyle }
export type MeasureElementText = (text: string, style: ElementTextStyle) => number;
export type TextEntry<Key extends string> = Pick<LayerTextBlock<Key>, 'key' | 'text' | 'style'>;
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
/** Breaks at spaces but not no-break spaces; `broken` reports a word split across lines. */
function wrap(text: string, width: number, style: ElementTextStyle, measure: MeasureElementText) {
  const lines: string[] = [];
  let broken = false;
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/[^\S\u00a0]+/u).filter(Boolean)) {
      if (line && measure(`${line} ${word}`, style) > width) { lines.push(line); line = ''; }
      if (measure(word, style) > width) {
        broken = true;
        const chars = segmenter ? Array.from(segmenter.segment(word), part => part.segment) : Array.from(word);
        for (const char of chars) { if (line && measure(line + char, style) > width) { lines.push(line); line = ''; } line += char; }
      } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return { lines, broken };
}


// Text may shrink this much further than its height alone needs to keep every
// word whole (“Revelation”, not “Revelati / on”). Only a word that would need
// smaller text still is split across lines.
const WHOLE_WORD_SHRINK = .6;

/** Bounded fitting shared by Scripture, Lyrics, DOM posters and Program. */
export function fitTextGroup<Key extends string>(entries: TextEntry<Key>[], area: { x: number; y: number; width: number; height: number },
  gap: number, verticalAlign: SceneLayer['verticalAlign'], measure: MeasureElementText): LayerTextBlock<Key>[] {
  if (!entries.length) return [];
  type Fit = { blocks: LayerTextBlock<Key>[]; total: number; step: number };
  let fits: Fit | undefined, last!: Fit;
  for (let step = 100; step >= 1; step--) {
    let broken = false;
    const blocks = entries.map(entry => {
      const style = { ...entry.style, fontSize: Math.max(1, entry.style.fontSize * step / 100), letterSpacing: (entry.style.letterSpacing ?? 0) * step / 100 };
      const text = transformText(entry.text, style), wrapped = wrap(text, Math.max(1, area.width), style, measure);
      broken ||= wrapped.broken;
      return { ...entry, text, lines: wrapped.lines, style, x: area.x, y: 0, width: area.width, lineHeight: style.fontSize * (style.lineHeight ?? 1.24) };
    });
    last = { blocks, step, total: blocks.reduce((sum, block) => sum + block.lines.length * block.lineHeight, 0) + (blocks.length - 1) * gap * step / 100 };
    if (last.total <= area.height) {
      if (!broken) { fits = last; break; }
      fits ??= last;
    }
    if (fits && step <= fits.step * WHOLE_WORD_SHRINK) break;
  }
  const { blocks, total, step } = fits ?? last;
  let y = area.y + Math.max(0, area.height - total) * (verticalAlign === 'top' ? 0 : verticalAlign === 'bottom' ? 1 : .5);
  blocks.forEach(block => { block.y = y; y += block.lines.length * block.lineHeight + gap * step / 100; });
  return blocks;
}
