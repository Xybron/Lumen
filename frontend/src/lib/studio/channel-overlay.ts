import type { Item } from '../../types';
import { transformText, type TextOptions } from './text-style';
import { resolveTextPadding, type TextPaddingInsets } from './text-padding';

export interface OverlayTextBlock {
  lines: string[];
  fontSize: number;
  fontWeight: number;
  top: number;
  lineHeight: number;
  opacity: number;
}

export interface ChannelOverlayLayout {
  /** Legacy uniform inset; use insets when positioning new content. */
  padding: number;
  insets: TextPaddingInsets;
  contentWidth: number;
  contentHeight: number;
  blocks: OverlayTextBlock[];
}

export function channelText(item: Item): string {
  if (item.type === 'notes' && item.body?.trim()) {
    const body = item.body.trim();
    if ((item.layout ?? 'key-points') === 'key-points') return body.split('\n').filter(line => line.trim())
      .map(line => `• ${line.trim().replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, '')}`).join('\n');
    if (item.layout === 'quote') return `“${body}”`;
    return body;
  }
  return item.type === 'lyrics' && item.stanzas?.length
    ? item.stanzas.map(stanza => stanza.lines).join('\n\n')
    : item.body || item.title || '';
}

/** The small lines below the words where nobody designed them: which verse this is, and who wrote a song.
 * A Bible's copyright line and the name of a song part wait for their switch in a scene's design. */
export function smallLines(item: Item): { reference: string; credit: string } {
  const cue = item.id.startsWith('cue_');
  return { reference: cue && item.type === 'lyrics' ? '' : item.reference?.trim() ?? '',
    credit: cue && item.type !== 'scripture' ? item.subtitle?.trim() ?? '' : '' };
}

// Unlike the full-screen slide, a lower third has its own aspect ratio. Layout
// is measured in the actual layer bounds, not a squeezed 1920 × 1080 slide.
export function layoutChannelOverlay(item: Item, width: number, height: number, requestedSize: number,
  requestedWeight: number, measure: (text: string, fontSize: number, fontWeight: number) => number,
  style: TextOptions = {}): ChannelOverlayLayout {
  const insets = resolveTextPadding(width, height, style.textPadding, 'overlay');
  const contentWidth = Math.max(1, width - insets.left - insets.right), contentHeight = Math.max(1, height - insets.top - insets.bottom);
  const body = transformText(channelText(item).trim(), style);
  const title = transformText(item.type === 'notes' && item.body?.trim() ? item.title?.trim() ?? '' : '', style);
  const lines = smallLines(item), reference = transformText(lines.reference, style), credit = transformText(lines.credit, style);
  const wrap = (value: string, size: number, weight: number) => {
    const lines: string[] = [];
    for (const paragraph of value.split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (line && measure(next, size, weight) > contentWidth) { lines.push(line); line = ''; }
        // Keep very long words/URLs inside narrow overlay frames as well.
        if (measure(word, size, weight) > contentWidth) {
          for (const character of word) {
            if (line && measure(line + character, size, weight) > contentWidth) { lines.push(line); line = ''; }
            line += character;
          }
        } else line = line ? `${line} ${word}` : word;
      }
      lines.push(line);
    }
    return lines;
  };
  const lineHeight = style.lineHeight ?? 1.24;
  const maxSize = Math.max(1, Math.min(requestedSize, contentHeight / lineHeight));
  const build = (size: number) => {
    const blocks: OverlayTextBlock[] = [];
    const add = (text: string, fontSize: number, fontWeight: number, opacity: number) => {
      if (text) blocks.push({ lines: wrap(text, fontSize, fontWeight), fontSize, fontWeight, top: 0, lineHeight: fontSize * lineHeight, opacity });
    };
    add(title, Math.max(1, size * .68), 600, .94);
    add(body, size, requestedWeight, 1);
    add(reference, Math.max(1, size * .62), 600, .94);
    add(credit, Math.max(1, size * .4), 400, .68);
    const gap = Math.min(12, size * .22);
    const totalHeight = blocks.reduce((sum, block) => sum + block.lines.length * block.lineHeight, 0) + Math.max(0, blocks.length - 1) * gap;
    return { blocks, gap, totalHeight };
  };
  // The largest of maxSize, maxSize − 1, … (never below 1) that fits. Text
  // only grows taller with size, so a binary search finds the same size in a
  // few layouts instead of one per pixel, which keeps live resizing smooth.
  let fitted = build(maxSize);
  if (fitted.totalHeight > contentHeight && maxSize > 1) {
    const lastStep = Math.ceil(maxSize - 1), sizeAt = (step: number) => Math.max(1, maxSize - step);
    let low = 1, high = lastStep;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (build(sizeAt(middle)).totalHeight <= contentHeight) high = middle; else low = middle + 1;
    }
    fitted = build(sizeAt(low));
  }
  const { blocks, gap, totalHeight } = fitted;
  const remaining = Math.max(0, contentHeight - totalHeight);
  let top = insets.top + (style.verticalAlign === 'top' ? 0 : style.verticalAlign === 'bottom' ? remaining : remaining / 2);
  for (const block of blocks) { block.top = top; top += block.lines.length * block.lineHeight + gap; }
  return { padding: insets.left, insets, contentWidth, contentHeight, blocks };
}
