// Shared by the clip editor preview and the export so captions wrap and shrink identically.
export const CAPTION_LINE_HEIGHT = 1.2;
export const CAPTION_POP_SCALE = 1.15;
export const captionTransparent = color => color.length === 9 && color.slice(7).toLowerCase() === '00';

/**
 * The font size a phrase is drawn at: the style's size, shrunk in 8% steps
 * (to no less than 60%) until the wrapped phrase fits the box height.
 * `measure(text, px)` returns the drawn width of text at that font size.
 */
export function fitCaptionFont(texts, style, boxWidth, boxHeight, basePx, measure) {
  const pop = style.animation === 'pop', clear = captionTransparent(style.background);
  const lineCount = px => {
    const space = measure(' ', px), maxWidth = Math.max(px, boxWidth - (clear ? px * .12 : px * .5) * 2);
    let lines = 1, cursor = 0;
    for (const text of texts) {
      const width = measure(text, px) * (pop ? CAPTION_POP_SCALE : 1);
      if (cursor > 0 && cursor + space + width > maxWidth) { lines++; cursor = width; } else cursor += (cursor ? space : 0) + width;
    }
    return lines;
  };
  const fits = px => lineCount(px) * px * CAPTION_LINE_HEIGHT + (clear ? 0 : px * .6) <= boxHeight;
  let px = basePx;
  while (!fits(px) && px * .92 >= basePx * .6) px *= .92;
  return Math.max(6, Math.round(px));
}
