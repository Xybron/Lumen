import type { ClipDraftInput, ClipFormat, ClipRecording, ClipReframeKeyframe, ClipShortCandidate, ClipTimeline, ClipTranscriptWord } from '../../../shared/clips';
import { applyCaptions, presetStyle, timelineWords } from './clip-captions';
import { applyTransitionToAll } from './clip-transitions';
import { makeItem, makeTrack, MIN_ITEM_MS } from './clip-timeline';

export const SHORT_KIND_LABEL: Record<ClipShortCandidate['kind'], string> = { moment: 'Moment', summary: 'Summary', cut: 'Teaching cut' };
export interface ShortCreateOptions { format: ClipFormat; captions: string | null; hook: boolean; framing: boolean }
export interface ShortOptions { format: ClipFormat; captions: string | null; hook: boolean; framing: ClipReframeKeyframe[][] | null }

/** Hook headline: high-contrast, near the top and clear of portrait app controls. */
function hookItem(text: string, format: ClipFormat) {
  const item = makeItem('text', 'Hook', 3500);
  const box = format === '9:16' ? { x: .08, y: .13, width: .84 } : format === '1:1' ? { x: .08, y: .07, width: .84 } : { x: .12, y: .07, width: .76 };
  const value = text.slice(0, 160), base = format === '16:9' ? 46 : 58;
  // Shrink a long hook to at most three lines, then grow the box to fit, so it is never clipped.
  const frameWidth = 1080 * (format === '9:16' ? 9 / 16 : format === '1:1' ? 1 : 16 / 9);
  let fontSize = base, lines = hookLines(value, box.width * frameWidth * .92, fontSize);
  while (lines > 3 && fontSize > Math.round(base * .72)) lines = hookLines(value, box.width * frameWidth * .92, fontSize -= 2);
  const height = Math.min(.32, Math.max(.11, (lines * 1.25 + .5) * fontSize / 1080));
  // A taller portrait hook grows upward (never above the app's top bar) to stay off the speaker's face.
  const y = format === '9:16' ? Math.max(.08, .26 - height) : box.y;
  return Object.assign(item, box, { y: Math.round(y * 1000) / 1000, height: Math.round(height * 1000) / 1000, text: value, fontSize, fontWeight: 700, color: '#0a0a0c', background: '#ddfb73f2', align: 'center' as const });
}
/** Greedy word-wrap estimate for bold Arial; erring wide keeps the box roomy. */
function hookLines(text: string, width: number, fontSize: number) {
  const perLine = Math.max(4, Math.floor(width / (fontSize * .5)));
  let lines = 1, used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const length = word.length + (used ? 1 : 0);
    if (used && used + length > perLine) { lines += 1; used = word.length; } else used += length;
  }
  return lines;
}

/**
 * A complete, editable short from one suggestion: its passages in order on
 * the main track (dissolves between passages of a summary), a hook title,
 * word-timed captions and the speaker framing path when one was analysed.
 */
export function buildShort(candidate: ClipShortCandidate, recording: ClipRecording, words: readonly ClipTranscriptWord[], options: ShortOptions): ClipDraftInput {
  const main = makeTrack('video', 'Main video'), overlay = makeTrack('video', 'Overlay'), text = makeTrack('text', 'Text'), audio = makeTrack('audio', 'Audio');
  let at = 0;
  for (const [index, range] of candidate.ranges.entries()) {
    const startMs = Math.max(0, Math.round(range.startMs)), endMs = Math.min(recording.durationMs, Math.round(range.endMs));
    if (endMs - startMs < MIN_ITEM_MS) continue;
    const item = makeItem('video', candidate.ranges.length > 1 ? `${candidate.title} · ${index + 1}` : candidate.title, endMs - startMs, { kind: 'recording', id: recording.id });
    Object.assign(item, { startMs: at, inMs: startMs });
    const path = options.framing?.[index];
    if (path?.length) item.reframe = { mode: 'speaker', keyframes: path };
    main.items.push(item); at += item.durationMs;
  }
  const timeline: ClipTimeline = { version: 1, background: '#000000', tracks: [main, overlay, text, audio] };
  if (main.items.length > 1) applyTransitionToAll(timeline, { kind: 'dissolve', durationMs: 300 });
  if (options.hook && candidate.hook.trim()) text.items.push(hookItem(candidate.hook.trim(), options.format));
  if (options.captions) applyCaptions(timeline, options.format, timelineWords(timeline, new Map([[recording.id, words]])), presetStyle(options.captions, options.format));
  const first = main.items[0];
  return {
    name: candidate.title.trim().slice(0, 120) || 'Short',
    inMs: first?.inMs ?? 0, outMs: first ? first.inMs + first.durationMs : MIN_ITEM_MS,
    format: options.format, fit: 'cover', positionX: .5, positionY: .5, timeline,
  };
}
export const shortDuration = (candidate: ClipShortCandidate) => candidate.ranges.reduce((sum, range) => sum + Math.max(0, range.endMs - range.startMs), 0);
