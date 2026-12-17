import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { ClipCaptionSegment, ClipCaptionStyle, ClipCaptions } from '../../shared/clips.js';
import { CAPTION_LINE_HEIGHT, CAPTION_POP_SCALE, captionTransparent, fitCaptionFont } from '../../shared/caption-fit.js';

/**
 * Word-timed captions become ONE ffmpeg input: a concat-demuxer list of
 * full-box transparent PNGs, one per visible caption state (phrase × active
 * word), plus a shared transparent frame for the gaps between phrases.
 * The rendering follows the contract documented on ClipCaptionStyle.
 */
export const CAPTION_FONT = 'Arial, Helvetica, sans-serif';
export const CAPTION_CONCAT_FORMATS = 'concat,png_pipe,image2';
const LINE_HEIGHT = CAPTION_LINE_HEIGHT;
export const POP_SCALE = CAPTION_POP_SCALE;

/** One interval of the caption item: which phrase is up and which of its words is active (-1 none). */
export interface CaptionState { startMs: number; endMs: number; segment: number; active: number }

/** Partition [0, durationMs) into blank and phrase states. Adjacent identical states are merged. */
export function captionStates(captions: ClipCaptions, durationMs: number): CaptionState[] {
  const states: CaptionState[] = [];
  const push = (state: CaptionState) => {
    const startMs = Math.max(0, Math.min(durationMs, state.startMs)), endMs = Math.max(0, Math.min(durationMs, state.endMs));
    if (endMs <= startMs) return;
    const last = states.at(-1);
    if (last && last.segment === state.segment && last.active === state.active && last.endMs === startMs) last.endMs = endMs;
    else states.push({ ...state, startMs, endMs });
  };
  let cursor = 0;
  const emphasised = captions.style.animation !== 'none';
  captions.segments.forEach((segment, index) => {
    if (segment.startMs > cursor) push({ startMs: cursor, endMs: segment.startMs, segment: -1, active: -1 });
    if (!emphasised) push({ startMs: segment.startMs, endMs: segment.endMs, segment: index, active: -1 });
    else {
      const first = segment.words[0]!.startMs;
      if (first > segment.startMs) push({ startMs: segment.startMs, endMs: first, segment: index, active: -1 });
      segment.words.forEach((word, wordIndex) => {
        const next = segment.words.slice(wordIndex + 1).find(value => value.startMs > word.startMs)?.startMs ?? segment.endMs;
        // Words sharing a start time: the last of them is the active one.
        if (segment.words[wordIndex + 1]?.startMs === word.startMs) return;
        push({ startMs: word.startMs, endMs: next, segment: index, active: wordIndex });
      });
    }
    cursor = Math.max(cursor, segment.endMs);
  });
  if (cursor < durationMs) push({ startMs: cursor, endMs: durationMs, segment: -1, active: -1 });
  return states;
}

interface PlacedWord { text: string; x: number; width: number; line: number }
export interface CaptionLayout { fontPx: number; words: PlacedWord[]; lines: { width: number; y: number }[]; blockWidth: number; blockHeight: number; top: number; left: number }

function font(style: ClipCaptionStyle, px: number) { return `${style.fontWeight} ${Math.max(1, Math.round(px))}px ${CAPTION_FONT}`; }
const transparent = captionTransparent;
export const captionWordText = (text: string, style: ClipCaptionStyle) => style.uppercase ? text.toLocaleUpperCase() : text;

/** Greedy wrap at the box width, centred horizontally and vertically in the box. */
export function layoutCaption(context: SKRSContext2D, segment: ClipCaptionSegment, style: ClipCaptionStyle, boxWidth: number, boxHeight: number, frameHeight: number): CaptionLayout {
  const measure = (text: string, px: number) => { context.font = font(style, px); return context.measureText(text).width; };
  const fontPx = fitCaptionFont(segment.words.map(word => captionWordText(word.text.trim(), style)), style, boxWidth, boxHeight, Math.max(6, Math.round(style.fontSize * frameHeight / 1080)), measure);
  context.font = font(style, fontPx);
  const space = context.measureText(' ').width;
  const padX = transparent(style.background) ? fontPx * .12 : fontPx * .5;
  const maxWidth = Math.max(fontPx, boxWidth - padX * 2);
  const words: PlacedWord[] = [], lines: { width: number; y: number }[] = [];
  let line = 0, cursor = 0;
  for (const word of segment.words) {
    // Pop enlarges the active word by 15%; every word gets that room so neighbours never collide.
    const text = captionWordText(word.text.trim(), style), width = context.measureText(text).width * (style.animation === 'pop' ? POP_SCALE : 1);
    if (cursor > 0 && cursor + space + width > maxWidth) { lines.push({ width: cursor, y: 0 }); line++; cursor = 0; }
    const x = cursor === 0 ? 0 : cursor + space;
    words.push({ text, x, width, line });
    cursor = x + width;
  }
  lines.push({ width: cursor, y: 0 });
  const lineHeight = fontPx * LINE_HEIGHT, blockHeight = lines.length * lineHeight, blockWidth = Math.max(...lines.map(value => value.width));
  const top = (boxHeight - blockHeight) / 2;
  lines.forEach((value, index) => { value.y = top + index * lineHeight + lineHeight / 2; });
  return { fontPx, words, lines, blockWidth, blockHeight, top, left: (boxWidth - blockWidth) / 2 };
}

function roundRect(context: SKRSContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  context.beginPath();
  context.moveTo(x + r, y); context.lineTo(x + width - r, y); context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r); context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height); context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r); context.quadraticCurveTo(x, y, x + r, y); context.closePath();
}

/** Draw one caption state into a transparent box-sized PNG. */
export function renderCaptionState(captions: ClipCaptions, state: CaptionState, boxWidth: number, boxHeight: number, frameHeight: number): Buffer {
  const canvas = createCanvas(boxWidth, boxHeight), context = canvas.getContext('2d');
  const segment = captions.segments[state.segment];
  if (!segment) return canvas.toBuffer('image/png');
  const style = captions.style, layout = layoutCaption(context, segment, style, boxWidth, boxHeight, frameHeight), fontPx = layout.fontPx;
  const lineHeight = fontPx * LINE_HEIGHT;
  const wordLeft = (word: PlacedWord) => (boxWidth - layout.lines[word.line]!.width) / 2 + word.x;
  if (!transparent(style.background)) {
    const padX = fontPx * .5, padY = fontPx * .3;
    context.fillStyle = style.background;
    roundRect(context, layout.left - padX, layout.top - padY, layout.blockWidth + padX * 2, layout.blockHeight + padY * 2, fontPx * .25);
    context.fill();
  }
  context.textBaseline = 'middle'; context.textAlign = 'left'; context.lineJoin = 'round'; context.miterLimit = 2;
  layout.words.forEach((word, index) => {
    if (style.animation === 'reveal' && index > state.active) return;
    const active = index === state.active && style.animation !== 'none' && style.animation !== 'reveal';
    const left = wordLeft(word), centreY = layout.lines[word.line]!.y;
    const scale = active && style.animation === 'pop' ? POP_SCALE : 1;
    context.save();
    context.translate(left + word.width / 2, centreY);
    context.scale(scale, scale);
    context.font = font(style, fontPx);
    const textWidth = context.measureText(word.text).width;
    if (active && style.animation === 'box') {
      const padX = fontPx * .14, padY = fontPx * .06;
      context.fillStyle = style.highlight;
      roundRect(context, -textWidth / 2 - padX, -lineHeight / 2 + padY, textWidth + padX * 2, lineHeight - padY * 2, fontPx * .18);
      context.fill();
    }
    if (!transparent(style.outline)) {
      context.lineWidth = Math.max(2, fontPx * .16);
      context.strokeStyle = style.outline;
      context.strokeText(word.text, -textWidth / 2, 0);
    }
    context.fillStyle = active && (style.animation === 'highlight' || style.animation === 'pop') ? style.highlight : style.color;
    context.fillText(word.text, -textWidth / 2, 0);
    context.restore();
  });
  return canvas.toBuffer('image/png');
}

const secs = (ms: number) => (ms / 1000).toFixed(3);

/**
 * Writes the PNGs and the concat list into a worker-private directory and
 * returns the list path. Names are generated and relative, so the list is
 * accepted by the concat demuxer's safe mode.
 */
export async function prepareCaptionSequence(itemId: string, captions: ClipCaptions, durationMs: number, boxWidth: number, boxHeight: number, frameHeight: number, privateDir: string, shouldStop: () => boolean = () => false): Promise<string> {
  if (!path.isAbsolute(privateDir)) throw new Error('A private absolute export directory is required.');
  const prefix = `captions-${itemId.replace(/[^\w-]/g, '_').slice(0, 80)}`;
  const states = captionStates(captions, durationMs), names = new Map<string, string>();
  const entries: string[] = ['ffconcat version 1.0'];
  let index = 0;
  for (const state of states) {
    if (shouldStop()) throw new Error('Export interrupted before preparing its captions.');
    const key = `${state.segment}:${state.active}`;
    let name = names.get(key);
    if (!name) {
      name = `${prefix}-${String(index++).padStart(6, '0')}.png`;
      await fs.writeFile(path.join(privateDir, name), renderCaptionState(captions, state, boxWidth, boxHeight, frameHeight));
      names.set(key, name);
    }
    entries.push(`file ${name}`, `duration ${secs(state.endMs - state.startMs)}`);
  }
  // The concat demuxer ignores the final duration; repeat the last frame so it holds.
  if (states.length) entries.push(`file ${names.get(`${states.at(-1)!.segment}:${states.at(-1)!.active}`)}`);
  const list = path.join(privateDir, `${prefix}.ffconcat`);
  await fs.writeFile(list, `${entries.join('\n')}\n`);
  return list;
}
