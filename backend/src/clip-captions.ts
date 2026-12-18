import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import type { ClipCaptions } from '../../shared/clips.js';
import { CAPTION_FONT_FILES, drawCaption, drawTitle, type CaptionContext, type TitleStyle } from '../../shared/caption-render.js';
import { FRONTEND_DIST, ROOT } from './paths.js';

/**
 * Word-timed captions become ONE ffmpeg input: a concat-demuxer list of
 * full-box transparent PNGs, one per visible caption state (phrase × active
 * word), plus a shared transparent frame for the gaps between phrases.
 * shared/caption-render.js draws them, exactly as the editor preview does.
 */
export const CAPTION_CONCAT_FORMATS = 'concat,png_pipe,image2';

let fontsRegistered = false;
/** Register the caption fonts the app serves (built app or source checkout) once. */
export function registerCaptionFonts() {
  if (fontsRegistered) return;
  fontsRegistered = true;
  const roots = [FRONTEND_DIST, path.join(ROOT, 'frontend', 'public')];
  for (const font of CAPTION_FONT_FILES) {
    const file = roots.map(root => path.join(root, font.path)).find(candidate => existsSync(candidate));
    // A missing face falls back to Arial in the font stack rather than failing an export.
    if (!file || !GlobalFonts.registerFromPath(file, font.family)) console.warn('[clips] Caption font unavailable:', font.family);
  }
}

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

/** Draw one caption state into a transparent box-sized PNG. */
export function renderCaptionState(captions: ClipCaptions, state: CaptionState, boxWidth: number, boxHeight: number, frameHeight: number): Buffer {
  registerCaptionFonts();
  const canvas = createCanvas(boxWidth, boxHeight), segment = captions.segments[state.segment];
  if (segment) drawCaption(canvas.getContext('2d') as unknown as CaptionContext, segment.words, state.active, captions.style, boxWidth, boxHeight, frameHeight);
  return canvas.toBuffer('image/png');
}
/** A title text item (one with a font) as a transparent box-sized PNG. */
export function renderTitle(item: TitleStyle, boxWidth: number, boxHeight: number, frameHeight: number): Buffer {
  registerCaptionFonts();
  const canvas = createCanvas(boxWidth, boxHeight);
  drawTitle(canvas.getContext('2d') as unknown as CaptionContext, item, boxWidth, boxHeight, frameHeight);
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
