// One drawing routine for word-timed captions and titles, shared by the clip
// preview (an HTML canvas) and the export (@napi-rs/canvas). Both wrap, shrink
// and paint with these functions and the same font files, so what the editor
// shows is what the export burns in. Sizes are frame pixels unless noted.

export const CAPTION_LINE_HEIGHT = 1.2;
export const CAPTION_POP_SCALE = 1.15;
const BOXED_LINE_HEIGHT = 1.5;
const BOXED_BOX_HEIGHT = 1.34;
const TITLE_LINE_HEIGHT = 1.22;

/** Font files under the app's public folder. The export registers the same files. */
export const CAPTION_FONT_FILES = [
  { family: 'Lumen Inter', path: 'fonts/InterVariable.woff2', style: 'normal' },
  { family: 'Lumen Montserrat', path: 'fonts/captions/Montserrat-Latin.woff2', style: 'normal' },
  { family: 'Lumen Montserrat Ext', path: 'fonts/captions/Montserrat-LatinExt.woff2', style: 'normal' },
  { family: 'Lumen Mono', path: 'fonts/captions/JetBrainsMono-Latin.woff2', style: 'normal' },
  { family: 'Lumen Mono Ext', path: 'fonts/captions/JetBrainsMono-LatinExt.woff2', style: 'normal' },
  { family: 'Lumen Serif', path: 'fonts/captions/Fraunces-Italic-Latin.woff2', style: 'italic' },
  { family: 'Lumen Serif Ext', path: 'fonts/captions/Fraunces-Italic-LatinExt.woff2', style: 'italic' },
];
// The second family of each pair carries accented and Twi letters (ɛ, ɔ).
const STACKS = {
  arial: 'Arial, Helvetica, sans-serif',
  inter: '"Lumen Inter", Arial, sans-serif',
  montserrat: '"Lumen Montserrat", "Lumen Montserrat Ext", "Lumen Inter", Arial, sans-serif',
  mono: '"Lumen Mono", "Lumen Mono Ext", Menlo, monospace',
  serif: '"Lumen Serif", "Lumen Serif Ext", Georgia, serif',
};
export const CAPTION_FONTS = Object.keys(STACKS);
export const captionFontStack = font => STACKS[font] ?? STACKS.arial;
/** Canvas font shorthand. The serif face is italic only. */
export function captionFont(style, px) {
  return `${style.font === 'serif' ? 'italic ' : ''}${style.fontWeight} ${Math.max(1, Math.round(px))}px ${captionFontStack(style.font)}`;
}
export const captionWordText = (text, style) => { const value = String(text).trim(); return style.uppercase ? value.toLocaleUpperCase() : value; };

// ---- Colour --------------------------------------------------------------
function rgba(color) {
  const match = /^#([\da-f]{6})([\da-f]{2})?$/i.exec(color ?? '');
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return { r: value >> 16 & 255, g: value >> 8 & 255, b: value & 255, a: match[2] ? parseInt(match[2], 16) / 255 : 1 };
}
export const captionTransparent = color => { const value = rgba(color); return !value || value.a === 0; };
/** `#RRGGBB[AA]` as a CSS colour every canvas accepts. */
export function cssColor(color) {
  const value = rgba(color);
  return value ? `rgba(${value.r},${value.g},${value.b},${Math.round(value.a * 1000) / 1000})` : 'rgba(0,0,0,0)';
}
const hex = value => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, '0');
/** Blend two opaque colours: amount 0 is `from`, 1 is `to`. */
export function mixColor(from, to, amount) {
  const a = rgba(from) ?? { r: 0, g: 0, b: 0 }, b = rgba(to) ?? a;
  return `#${hex(a.r + (b.r - a.r) * amount)}${hex(a.g + (b.g - a.g) * amount)}${hex(a.b + (b.b - a.b) * amount)}`;
}
/** Near-black or white, whichever has more contrast on the fill. */
export function readableOn(color) {
  const value = rgba(color);
  if (!value) return '#111214';
  const linear = channel => { const c = channel / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
  const luminance = .2126 * linear(value.r) + .7152 * linear(value.g) + .0722 * linear(value.b);
  return luminance > .179 ? '#111214' : '#ffffff';
}

// ---- Captions ------------------------------------------------------------
/** Line pitch and side padding for a style at a font size. */
export function captionMetrics(style, px) {
  const boxed = !captionTransparent(style.background);
  return {
    boxed,
    lineHeight: px * (boxed ? BOXED_LINE_HEIGHT : CAPTION_LINE_HEIGHT),
    // A boxed line keeps its box inside the caption area; a glow needs room to fade.
    padX: px * (boxed ? .36 : style.glow ? .3 : .12),
  };
}

/**
 * The font size a phrase is drawn at: the style's size, shrunk in 8% steps
 * (to no less than 60%) until the wrapped phrase fits the box height.
 * `measure(text, px)` returns the drawn width of text at that font size.
 */
export function fitCaptionFont(texts, style, boxWidth, boxHeight, basePx, measure) {
  const pop = style.animation === 'pop';
  const lineCount = px => {
    const space = measure(' ', px), maxWidth = Math.max(px, boxWidth - captionMetrics(style, px).padX * 2);
    let lines = 1, cursor = 0;
    for (const text of texts) {
      const width = measure(text, px) * (pop ? CAPTION_POP_SCALE : 1);
      if (cursor > 0 && cursor + space + width > maxWidth) { lines++; cursor = width; } else cursor += (cursor ? space : 0) + width;
    }
    return lines;
  };
  const fits = px => lineCount(px) * captionMetrics(style, px).lineHeight <= boxHeight;
  let px = basePx;
  while (!fits(px) && px * .92 >= basePx * .6) px *= .92;
  return Math.max(6, Math.round(px));
}

/** Greedy wrap at the box width, centred horizontally and vertically in the box. */
export function layoutCaption(context, words, style, boxWidth, boxHeight, frameHeight) {
  const texts = words.map(word => captionWordText(word.text, style));
  const measure = (text, px) => { context.font = captionFont(style, px); return context.measureText(text).width; };
  const fontPx = fitCaptionFont(texts, style, boxWidth, boxHeight, Math.max(6, Math.round(style.fontSize * frameHeight / 1080)), measure);
  const { lineHeight, padX } = captionMetrics(style, fontPx);
  context.font = captionFont(style, fontPx);
  const space = context.measureText(' ').width, maxWidth = Math.max(fontPx, boxWidth - padX * 2);
  const placed = [], lines = [];
  let line = 0, cursor = 0;
  texts.forEach((text, index) => {
    // Pop enlarges the active word by 15%; every word gets that room so neighbours never collide.
    const width = context.measureText(text).width * (style.animation === 'pop' ? CAPTION_POP_SCALE : 1);
    if (cursor > 0 && cursor + space + width > maxWidth) { lines.push({ width: cursor, y: 0 }); line++; cursor = 0; }
    const x = cursor === 0 ? 0 : cursor + space;
    placed.push({ text, x, width, line, emphasis: !!words[index].emphasis });
    cursor = x + width;
  });
  lines.push({ width: cursor, y: 0 });
  const blockHeight = lines.length * lineHeight, top = (boxHeight - blockHeight) / 2;
  lines.forEach((value, index) => { value.y = top + index * lineHeight + lineHeight / 2; });
  return { fontPx, words: placed, lines, blockWidth: Math.max(...lines.map(value => value.width)), blockHeight, top };
}

function roundRect(context, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  context.beginPath();
  context.moveTo(x + r, y); context.lineTo(x + width - r, y); context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r); context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height); context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r); context.quadraticCurveTo(x, y, x + r, y); context.closePath();
}
function shadow(context, color, px, glow, blur = glow ? .45 : .14) {
  const visible = !!color && !captionTransparent(color);
  context.shadowColor = visible ? cssColor(color) : 'rgba(0,0,0,0)';
  context.shadowBlur = visible ? px * blur : 0;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = visible && !glow ? px * .05 : 0;
}

/**
 * Draw one caption state: `words` of the phrase on screen and the index of
 * the active word (-1 for none), into a box at the context's origin.
 * The context should be clear; it is restored afterwards.
 */
export function drawCaption(context, words, active, style, boxWidth, boxHeight, frameHeight) {
  if (!words.length) return null;
  const layout = layoutCaption(context, words, style, boxWidth, boxHeight, frameHeight), px = layout.fontPx;
  const { boxed, lineHeight } = captionMetrics(style, px), animation = style.animation;
  const lineLeft = line => (boxWidth - layout.lines[line].width) / 2;
  context.save();
  context.textBaseline = 'middle'; context.textAlign = 'left'; context.lineJoin = 'round'; context.miterLimit = 2;
  if (boxed) {
    // One box per line, hugging it, like captions on social apps.
    const padX = px * .36, height = px * BOXED_BOX_HEIGHT;
    context.fillStyle = cssColor(style.background);
    layout.lines.forEach((line, index) => { if (line.width > 0) { roundRect(context, lineLeft(index) - padX, line.y - height / 2, line.width + padX * 2, height, px * .22); context.fill(); } });
  }
  layout.words.forEach((word, index) => {
    if ((animation === 'reveal' || animation === 'type') && index > active) return;
    const current = index === active && animation !== 'none' && animation !== 'reveal';
    const boxWord = animation === 'box' && (current || (word.emphasis && boxed));
    const scale = current && animation === 'pop' ? CAPTION_POP_SCALE : 1;
    context.save();
    context.translate(lineLeft(word.line) + word.x + word.width / 2, layout.lines[word.line].y);
    context.scale(scale, scale);
    context.font = captionFont(style, px);
    const width = context.measureText(word.text).width;
    if (boxWord) {
      context.fillStyle = cssColor(style.highlight);
      roundRect(context, -width / 2 - px * .14, -(boxed ? px * BOXED_BOX_HEIGHT : lineHeight) / 2 + px * .06, width + px * .28, (boxed ? px * BOXED_BOX_HEIGHT : lineHeight) - px * .12, px * .18);
      context.fill();
    }
    let fill = style.color;
    if (boxWord) fill = readableOn(style.highlight);
    else if (style.glow && current) fill = mixColor(style.highlight, '#ffffff', .72);
    else if ((current && (animation === 'highlight' || animation === 'pop')) || word.emphasis) fill = style.highlight;
    context.fillStyle = cssColor(fill);
    if (style.glow) {
      // Two glows (wide, then tight) under a crisp fill, like a neon tube.
      const glow = current || word.emphasis ? style.highlight : style.shadow;
      shadow(context, glow, px, true, .9); context.fillText(word.text, -width / 2, 0);
      shadow(context, glow, px, true, .35); context.fillText(word.text, -width / 2, 0);
      shadow(context, null, px, false); context.fillText(word.text, -width / 2, 0);
    } else if (!captionTransparent(style.outline) && !boxWord) {
      shadow(context, style.shadow, px, false);
      context.lineWidth = Math.max(2, px * .16); context.strokeStyle = cssColor(style.outline);
      context.strokeText(word.text, -width / 2, 0);
      shadow(context, null, px, false); context.fillText(word.text, -width / 2, 0);
    } else if (!boxWord && !captionTransparent(style.shadow)) {
      // A wide soft shadow and a tight one keep light words readable on bright clothing.
      shadow(context, style.shadow, px, false, .34); context.fillText(word.text, -width / 2, 0);
      shadow(context, style.shadow, px, false, .07); context.fillText(word.text, -width / 2, 0);
      shadow(context, null, px, false); context.fillText(word.text, -width / 2, 0);
    } else context.fillText(word.text, -width / 2, 0);
    shadow(context, null, px, false);
    context.fillStyle = cssColor(style.highlight);
    if (current && animation === 'underline') context.fillRect(-width / 2, px * .5, width, Math.max(2, px * .1));
    if (current && animation === 'type') context.fillRect(width / 2 + px * .08, -px * .52, Math.max(2, px * .1), px * 1.04);
    context.restore();
  });
  context.restore();
  return layout;
}

// ---- Titles (a hook headline or any text item with a font) --------------
function wrapTitle(context, text, maxWidth) {
  const lines = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && context.measureText(next).width > maxWidth) { lines.push(line); line = word; } else line = next;
    }
    lines.push(line);
  }
  return lines;
}
/** A label line: small capitals over the text, letter-spaced by hand since canvases differ in letter-spacing support. */
const LABEL_SCALE = .6, LABEL_TRACKING = .12, LABEL_GAP = .55;
/**
 * Wrap and shrink (8% steps, to 60%) a title until it fits its box with its
 * padding. A title with a label is a card: the label over the text, on a
 * box as wide as the item.
 */
export function layoutTitle(context, item, boxWidth, boxHeight, frameHeight) {
  const base = Math.max(6, Math.round(item.fontSize * frameHeight / 1080)), card = !!(item.label && String(item.label.text).trim()), boxed = card || !captionTransparent(item.background);
  const pads = px => card ? [px * .8, px * .7] : boxed ? [px * .5, px * .32] : [0, 0];
  const labelHeight = px => card ? px * LABEL_SCALE * (1.2 + LABEL_GAP) : 0;
  let px = base, lines = [];
  for (;;) {
    const [padX, padY] = pads(px);
    context.font = captionFont({ font: item.font, fontWeight: item.fontWeight }, px);
    lines = wrapTitle(context, item.text, Math.max(px, boxWidth - padX * 2)).map(text => ({ text, width: context.measureText(text).width }));
    if (labelHeight(px) + lines.length * px * TITLE_LINE_HEIGHT + padY * 2 <= boxHeight || px * .92 < base * .6) break;
    px *= .92;
  }
  const fontPx = Math.max(6, Math.round(px)), [padX, padY] = pads(fontPx), lineHeight = fontPx * TITLE_LINE_HEIGHT;
  const blockWidth = card ? boxWidth : Math.min(boxWidth, Math.max(...lines.map(line => line.width)) + padX * 2), blockHeight = labelHeight(fontPx) + lines.length * lineHeight + padY * 2;
  // The block hugs the side its text is aligned to, so a lower third sits at the edge of its box.
  const left = item.align === 'left' || card ? 0 : item.align === 'right' ? boxWidth - blockWidth : (boxWidth - blockWidth) / 2;
  const label = card ? { text: String(item.label.text).trim().toUpperCase(), px: Math.max(5, Math.round(fontPx * LABEL_SCALE)), height: labelHeight(fontPx) } : null;
  return { fontPx, lines, lineHeight, padX, padY, blockWidth, blockHeight, left, top: Math.max(0, (boxHeight - blockHeight) / 2), label };
}
/** Draw a title centred in its box at the context's origin, on a rounded box that hugs it. */
export function drawTitle(context, item, boxWidth, boxHeight, frameHeight) {
  if (!String(item.text).trim()) return null;
  const layout = layoutTitle(context, item, boxWidth, boxHeight, frameHeight), px = layout.fontPx, label = layout.label;
  context.save();
  if (label || !captionTransparent(item.background)) {
    context.fillStyle = cssColor(captionTransparent(item.background) ? '#111214cc' : item.background);
    roundRect(context, layout.left, layout.top, layout.blockWidth, layout.blockHeight, px * (label ? .62 : .3)); context.fill();
    if (label) { context.strokeStyle = 'rgba(255, 255, 255, 0.14)'; context.lineWidth = Math.max(1, px * .06); context.stroke(); }
  }
  if (label) {
    context.font = captionFont({ font: 'inter', fontWeight: 700 }, label.px);
    context.textBaseline = 'middle'; context.fillStyle = cssColor(item.label.color);
    let x = layout.left + layout.padX;
    const y = layout.top + layout.padY + label.px * .6;
    for (const char of label.text) { context.fillText(char, x, y); x += context.measureText(char).width + label.px * LABEL_TRACKING; }
  }
  context.font = captionFont({ font: item.font, fontWeight: item.fontWeight }, px);
  context.textBaseline = 'middle'; context.fillStyle = cssColor(item.color);
  layout.lines.forEach((line, index) => {
    const y = layout.top + layout.padY + (label?.height ?? 0) + layout.lineHeight * (index + .5);
    const x = item.align === 'left' || label ? layout.left + layout.padX : item.align === 'right' ? layout.left + layout.blockWidth - layout.padX - line.width : (boxWidth - line.width) / 2;
    context.fillText(line.text, x, y);
  });
  context.restore();
  return layout;
}
