import type { ClipCaptions, ClipCaptionSegment, ClipCaptionStyle, ClipCaptionWord, ClipFormat, ClipTimeline, ClipTimelineItem, ClipTranscriptWord } from '../../../shared/clips';
import { clipId, endOf, makeItem, makeTrack, MIN_ITEM_MS } from './clip-timeline';

/** Server limits (backend clip-timeline.ts). Keep generated captions inside them. */
export const MAX_CAPTION_SEGMENTS = 3000;
export const MAX_SEGMENT_WORDS = 40;
const MAX_WORD_LENGTH = 60;
/** How long a phrase stays after its last word, unless the next one starts first. */
export const CAPTION_HOLD_MS = 350;
/** A silence longer than this between two words starts a new phrase. */
export const CAPTION_PAUSE_MS = 700;

export interface CaptionPreset { id: string; label: string; style: Omit<ClipCaptionStyle, 'maxWords' | 'preset'> & { maxWords: number } }
const NONE = '#00000000';
/** Caption templates. The preview and the export draw these fields with shared/caption-render.js. */
export const CAPTION_PRESETS: CaptionPreset[] = [
  { id: 'bold', label: 'Bold pop', style: { font: 'montserrat', fontSize: 72, fontWeight: 900, color: '#ffffff', highlight: '#ddfb73', outline: '#000000', background: NONE, shadow: '#00000099', uppercase: true, animation: 'pop', maxWords: 3 } },
  { id: 'karaoke', label: 'Karaoke', style: { font: 'inter', fontSize: 66, fontWeight: 800, color: '#ffffff', highlight: '#ddfb73', outline: NONE, background: NONE, shadow: '#000000b3', uppercase: false, animation: 'box', maxWords: 4 } },
  { id: 'clean', label: 'Clean', style: { font: 'inter', fontSize: 54, fontWeight: 600, color: '#ffffff', highlight: '#ddfb73', outline: NONE, background: NONE, shadow: '#000000d9', uppercase: false, animation: 'underline', maxWords: 6 } },
  { id: 'boxed', label: 'Boxed', style: { font: 'inter', fontSize: 56, fontWeight: 700, color: '#ffffff', highlight: '#ffd84d', outline: NONE, background: '#0a0a0ccc', uppercase: false, animation: 'highlight', maxWords: 5 } },
  { id: 'neon', label: 'Neon', style: { font: 'inter', fontSize: 66, fontWeight: 800, color: '#c9f8ff', highlight: '#ff8fd0', outline: NONE, background: NONE, shadow: '#22d3ee', glow: true, uppercase: false, animation: 'highlight', maxWords: 3 } },
  { id: 'type', label: 'Typewriter', style: { font: 'mono', fontSize: 52, fontWeight: 700, color: '#ffffff', highlight: '#ddfb73', outline: NONE, background: NONE, shadow: '#000000cc', uppercase: false, animation: 'type', maxWords: 5 } },
  { id: 'verse', label: 'Scripture', style: { font: 'serif', fontSize: 60, fontWeight: 600, color: '#f6efd9', highlight: '#ffd84d', outline: NONE, background: '#111214a8', uppercase: false, animation: 'highlight', maxWords: 6 } },
  { id: 'mark', label: 'Highlight', style: { font: 'inter', fontSize: 56, fontWeight: 800, color: '#111214', highlight: '#ddfb73', outline: NONE, background: '#ffffff', uppercase: false, animation: 'box', maxWords: 4 } },
];
/** Highlight colours offered for every template. */
export const CAPTION_HIGHLIGHTS = [{ id: 'lime', value: '#ddfb73' }, { id: 'gold', value: '#ffd84d' }, { id: 'pink', value: '#ff8fd0' }, { id: 'cyan', value: '#67e8f9' }, { id: 'white', value: '#ffffff' }] as const;
export const captionPreset = (id: string) => CAPTION_PRESETS.find(value => value.id === id) ?? CAPTION_PRESETS[0]!;
/** Wide frames have less height per word: keep the same on-screen weight. */
export const formatScale = (format: ClipFormat) => format === '16:9' ? .72 : format === '1:1' ? .85 : 1;
export function presetStyle(id: string, format: ClipFormat = '9:16'): ClipCaptionStyle {
  const preset = captionPreset(id);
  return { preset: preset.id, ...preset.style, fontSize: Math.round(preset.style.fontSize * formatScale(format)) };
}
/** Caption box placement: the lower third, clear of social app controls in portrait. */
export function captionBox(format: ClipFormat) {
  return format === '9:16' ? { x: .07, y: .6, width: .86, height: .2 } : format === '1:1' ? { x: .06, y: .68, width: .88, height: .22 } : { x: .1, y: .74, width: .8, height: .2 };
}

const cleanWord = (text: string) => text.replace(/[\u0000-\u001f]/g, '').trim().slice(0, MAX_WORD_LENGTH);
const endsPhrase = (text: string) => /[.!?;:]["')\]]?$/.test(text);
const softBreak = (text: string) => /[,—–]["')\]]?$/.test(text);

/** Group timed words into on-screen phrases. Word times are item-relative. */
export function buildSegments(words: readonly ClipCaptionWord[], maxWords: number, durationMs: number): ClipCaptionSegment[] {
  const usable = words.map(word => ({ ...word, text: cleanWord(word.text) })).filter(word => word.text && word.endMs > 0 && word.startMs < durationMs)
    .map(word => ({ ...word, startMs: Math.max(0, Math.round(word.startMs)), endMs: Math.min(durationMs, Math.max(Math.round(word.startMs) + 1, Math.round(word.endMs))) }))
    .sort((a, b) => a.startMs - b.startMs);
  // Words never share a start time, so phrases can never overlap.
  let floor = 0;
  for (const word of usable) { word.startMs = Math.max(floor, word.startMs); word.endMs = Math.max(word.startMs + 1, word.endMs); floor = word.startMs + 1; }
  while (usable.length && usable[usable.length - 1]!.startMs >= durationMs) usable.pop();
  const groups: ClipCaptionWord[][] = [];
  let current: ClipCaptionWord[] = [];
  const limit = Math.max(1, Math.min(12, Math.round(maxWords)));
  for (const [index, word] of usable.entries()) {
    const previous = current[current.length - 1];
    if (previous && (word.startMs - previous.endMs > CAPTION_PAUSE_MS || current.length >= limit)) { groups.push(current); current = []; }
    current.push(word);
    const next = usable[index + 1];
    if (endsPhrase(word.text) || (softBreak(word.text) && current.length >= Math.ceil(limit / 2)) || !next) { groups.push(current); current = []; }
  }
  const segments = groups.filter(group => group.length).map(group => ({ id: clipId('cap'), startMs: group[0]!.startMs, endMs: group[group.length - 1]!.endMs + CAPTION_HOLD_MS, words: group }));
  for (const [index, segment] of segments.entries()) {
    const next = segments[index + 1];
    segment.endMs = Math.min(segment.endMs, next ? next.startMs : durationMs, durationMs);
    segment.endMs = Math.max(segment.endMs, Math.min(durationMs, segment.words[segment.words.length - 1]!.startMs + 1));
    for (const word of segment.words) word.endMs = Math.min(word.endMs, segment.endMs);
  }
  return segments.filter(segment => segment.endMs > segment.startMs).slice(0, MAX_CAPTION_SEGMENTS);
}

/**
 * Speech heard on the timeline, in timeline milliseconds. Words come from the
 * transcripts of recording clips on the main video track, following each
 * clip's trim, so a reordered or tightened cut still captions correctly.
 */
export function timelineWords(timeline: ClipTimeline, transcripts: ReadonlyMap<string, readonly ClipTranscriptWord[]>): ClipCaptionWord[] {
  const main = timeline.tracks[0];
  if (!main) return [];
  const words: ClipCaptionWord[] = [];
  for (const item of [...main.items].sort((a, b) => a.startMs - b.startMs)) {
    if (item.kind !== 'video' || item.source?.kind !== 'recording' || item.muted || main.muted) continue;
    const source = transcripts.get(item.source.id); if (!source) continue;
    const from = item.inMs, to = item.inMs + item.durationMs;
    for (const word of source) {
      // A word belongs to the clip that contains most of it.
      const middle = (word.startMs + word.endMs) / 2;
      if (middle < from || middle >= to) continue;
      words.push({ text: word.text, startMs: item.startMs + Math.max(0, word.startMs - from), endMs: item.startMs + Math.min(item.durationMs, word.endMs - from) });
    }
  }
  return words.sort((a, b) => a.startMs - b.startMs);
}
export function recordingsWithSpeech(timeline: ClipTimeline) {
  return [...new Set((timeline.tracks[0]?.items ?? []).flatMap(item => item.kind === 'video' && item.source?.kind === 'recording' ? [item.source.id] : []))];
}

export function captionTrack(timeline: ClipTimeline) {
  return timeline.tracks.find(track => track.kind === 'text' && track.items.some(item => item.captions)) ?? null;
}
export function captionItem(timeline: ClipTimeline): ClipTimelineItem | null {
  return captionTrack(timeline)?.items.find(item => item.captions) ?? null;
}

/** Add (or replace) the project's caption layer. Returns the caption item. */
export function applyCaptions(timeline: ClipTimeline, format: ClipFormat, words: readonly ClipCaptionWord[], style: ClipCaptionStyle): ClipTimelineItem | null {
  // The layer spans the rest of the project, never its own old length.
  const durationMs = Math.max(0, ...timeline.tracks.flatMap(track => track.items.filter(item => !item.captions).map(endOf)));
  if (durationMs < MIN_ITEM_MS) return null;
  const segments = buildSegments(words, style.maxWords, durationMs);
  if (!segments.length) return null;
  let track = captionTrack(timeline);
  const existing = track?.items.find(item => item.captions);
  if (!track) {
    if (timeline.tracks.length >= 12) return null;
    track = makeTrack('text', 'Captions');
    timeline.tracks.push(track);
  }
  const item = existing ?? Object.assign(makeItem('text', 'Captions', durationMs), captionBox(format), { background: '#00000000' });
  item.startMs = 0; item.durationMs = durationMs; item.text = '';
  item.captions = { style: { ...style }, segments };
  if (!existing) track.items.push(item);
  return item;
}

export function activeCaption(captions: ClipCaptions, localMs: number) {
  const segment = captions.segments.find(value => localMs >= value.startMs && localMs < value.endMs) ?? null;
  if (!segment) return { segment: null, active: -1 };
  let active = -1;
  for (const [index, word] of segment.words.entries()) if (word.startMs <= localMs) active = index;
  return { segment, active };
}

const tokens = (text: string) => text.split(/\s+/).map(cleanWord).filter(Boolean);
/** Replace a phrase's words, keeping word timings where the count is unchanged. */
export function editSegmentText(segment: ClipCaptionSegment, text: string): boolean {
  const next = tokens(text).slice(0, MAX_SEGMENT_WORDS);
  if (!next.length) return false;
  if (next.length === segment.words.length) { segment.words.forEach((word, index) => { word.text = next[index]!; }); return true; }
  const span = Math.max(next.length, segment.endMs - segment.startMs), step = span / next.length;
  segment.words = next.map((word, index) => ({ text: word, startMs: Math.round(segment.startMs + index * step), endMs: Math.round(segment.startMs + (index + 1) * step) }));
  segment.words[segment.words.length - 1]!.endMs = segment.endMs;
  return true;
}
export function splitSegment(captions: ClipCaptions, id: string): string | null {
  const index = captions.segments.findIndex(value => value.id === id), segment = captions.segments[index];
  if (!segment || segment.words.length < 2 || captions.segments.length >= MAX_CAPTION_SEGMENTS) return null;
  const middle = Math.ceil(segment.words.length / 2), second = segment.words.slice(middle);
  const right: ClipCaptionSegment = { id: clipId('cap'), startMs: second[0]!.startMs, endMs: segment.endMs, words: second };
  segment.words = segment.words.slice(0, middle); segment.endMs = right.startMs;
  segment.words[segment.words.length - 1]!.endMs = Math.min(segment.words[segment.words.length - 1]!.endMs, segment.endMs);
  captions.segments.splice(index + 1, 0, right);
  return right.id;
}
export function mergeWithNext(captions: ClipCaptions, id: string): boolean {
  const index = captions.segments.findIndex(value => value.id === id), segment = captions.segments[index], next = captions.segments[index + 1];
  if (!segment || !next || segment.words.length + next.words.length > MAX_SEGMENT_WORDS) return false;
  segment.words = [...segment.words, ...next.words]; segment.endMs = next.endMs;
  captions.segments.splice(index + 1, 1);
  return true;
}
export function removeSegment(captions: ClipCaptions, id: string) { captions.segments = captions.segments.filter(value => value.id !== id); }
/** Nudge a phrase's timing, keeping it clear of its neighbours. */
export function retimeSegment(captions: ClipCaptions, id: string, deltaMs: number, durationMs: number) {
  const index = captions.segments.findIndex(value => value.id === id), segment = captions.segments[index];
  if (!segment) return;
  const floor = captions.segments[index - 1]?.endMs ?? 0, ceiling = captions.segments[index + 1]?.startMs ?? durationMs;
  const delta = Math.round(Math.max(floor - segment.startMs, Math.min(ceiling - segment.endMs, deltaMs)));
  if (!delta) return;
  segment.startMs += delta; segment.endMs += delta;
  for (const word of segment.words) { word.startMs += delta; word.endMs += delta; }
}
/** Re-page captions after a words-per-phrase change, keeping edited words. */
export function repage(captions: ClipCaptions, maxWords: number, durationMs: number) {
  captions.style.maxWords = maxWords;
  captions.segments = buildSegments(captions.segments.flatMap(segment => segment.words), maxWords, durationMs);
}
/**
 * Keep captions inside their item after a trim or split. `shiftMs` moves the
 * captions earlier (a positive in-trim), then anything outside is clipped.
 */
export function fitCaptions(captions: ClipCaptions, shiftMs: number, durationMs: number): ClipCaptions {
  const segments: ClipCaptionSegment[] = [];
  for (const segment of captions.segments) {
    const startMs = segment.startMs - shiftMs, endMs = Math.min(durationMs, segment.endMs - shiftMs);
    if (endMs <= 0 || startMs >= durationMs) continue;
    const words = segment.words.map(word => ({ ...word, startMs: word.startMs - shiftMs, endMs: Math.min(endMs, word.endMs - shiftMs) })).filter(word => word.endMs > 0 && word.startMs < endMs)
      .map(word => ({ ...word, startMs: Math.max(0, word.startMs), endMs: Math.max(Math.max(0, word.startMs) + 1, word.endMs) }));
    if (!words.length) continue;
    segments.push({ id: segment.id, startMs: Math.max(0, Math.min(startMs, words[0]!.startMs)), endMs: Math.max(endMs, words[words.length - 1]!.startMs + 1), words });
  }
  return { style: { ...captions.style }, segments };
}
export const captionText = (segment: ClipCaptionSegment) => segment.words.map(word => word.text).join(' ');
