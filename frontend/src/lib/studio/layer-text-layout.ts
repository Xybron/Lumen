import type { LayerElementTextStyle, SceneLayer } from '../../../../shared/production';
import { transformText, type TextOptions } from './text-style';

export type ElementTextStyle = TextOptions & Required<Pick<LayerElementTextStyle, 'visible' | 'fontSize' | 'fontWeight' | 'color' | 'align'>>;
export interface LayerTextBlock<Key extends string = string> { key: Key; text: string; lines: string[]; x: number; y: number; width: number; lineHeight: number; style: ElementTextStyle }
export type MeasureElementText = (text: string, style: ElementTextStyle) => number;
export type TextEntry<Key extends string> = Pick<LayerTextBlock<Key>, 'key' | 'text' | 'style'>;
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
function wrap(text: string, width: number, style: ElementTextStyle, measure: MeasureElementText) {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/u).filter(Boolean)) {
      if (line && measure(`${line} ${word}`, style) > width) { lines.push(line); line = ''; }
      if (measure(word, style) > width) {
        const chars = segmenter ? Array.from(segmenter.segment(word), part => part.segment) : Array.from(word);
        for (const char of chars) { if (line && measure(line + char, style) > width) { lines.push(line); line = ''; } line += char; }
      } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines;
}


/** Bounded fitting shared by Scripture, Lyrics, DOM posters and Program. */
export function fitTextGroup<Key extends string>(entries: TextEntry<Key>[], area: { x: number; y: number; width: number; height: number },
  gap: number, verticalAlign: SceneLayer['verticalAlign'], measure: MeasureElementText): LayerTextBlock<Key>[] {
  if (!entries.length) return [];
  let fitted: LayerTextBlock<Key>[] = [];
  for (let step = 100; step >= 1; step--) {
    fitted = entries.map(entry => {
      const style = { ...entry.style, fontSize: Math.max(1, entry.style.fontSize * step / 100), letterSpacing: (entry.style.letterSpacing ?? 0) * step / 100 };
      const text = transformText(entry.text, style), lines = wrap(text, Math.max(1, area.width), style, measure);
      return { ...entry, text, lines, style, x: area.x, y: 0, width: area.width, lineHeight: style.fontSize * (style.lineHeight ?? 1.24) };
    });
    const total = fitted.reduce((sum, block) => sum + block.lines.length * block.lineHeight, 0) + (fitted.length - 1) * gap * step / 100;
    if (total <= area.height || step === 1) {
      let y = area.y + Math.max(0, area.height - total) * (verticalAlign === 'top' ? 0 : verticalAlign === 'bottom' ? 1 : .5);
      fitted.forEach(block => { block.y = y; y += block.lines.length * block.lineHeight + gap * step / 100; });
      break;
    }
  }
  return fitted;
}
