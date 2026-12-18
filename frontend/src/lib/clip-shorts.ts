import type { ClipCaptions, ClipDraftInput, ClipFormat, ClipRecording, ClipReframeKeyframe, ClipShortCandidate, ClipShortInfo, ClipTimeline, ClipTimelineItem, ClipTranscriptWord } from '../../../shared/clips';
import { applyCaptions, captionItem, captionPreset, presetStyle, repage, timelineWords } from './clip-captions';
import { applyTransitionToAll } from './clip-transitions';
import { makeItem, makeTrack, MIN_ITEM_MS, timelineDuration } from './clip-timeline';

export const SHORT_KIND_LABEL: Record<ClipShortCandidate['kind'], string> = { moment: 'Moment', summary: 'Summary', cut: 'Cut' };
export const SHORT_LENGTHS = [30, 60, 90] as const;
/** The look every short shares; set once in the Shorts studio. */
export interface ShortStyle {
  template: string;
  /** Highlight colour; null keeps the template's own. */
  highlight: string | null;
  hook: boolean;
  logo: boolean;
  /** The station logo, an imported image. Kept while the logo is switched off. */
  logoAsset: { id: string; width: number; height: number } | null;
  maxSeconds: (typeof SHORT_LENGTHS)[number];
}
export const DEFAULT_SHORT_STYLE: ShortStyle = { template: 'bold', highlight: null, hook: true, logo: false, logoAsset: null, maxSeconds: 90 };
export const HOOK_NAME = 'Hook', LOGO_NAME = 'Logo';
export const HOOK_MS = 3500;

export function captionStyleFor(style: Pick<ShortStyle, 'template' | 'highlight'>, format: ClipFormat) {
  const value = presetStyle(style.template, format);
  return style.highlight ? { ...value, highlight: style.highlight } : value;
}

/** Hook headline: white on a dark box near the top, clear of the app bars. */
export function hookItem(text: string, format: ClipFormat): ClipTimelineItem {
  const item = makeItem('text', HOOK_NAME, HOOK_MS);
  const box = format === '9:16' ? { x: .08, y: .13, width: .84 } : format === '1:1' ? { x: .08, y: .07, width: .84 } : { x: .12, y: .07, width: .76 };
  const value = text.slice(0, 160), base = format === '16:9' ? 46 : 58;
  // Shrink a long hook to at most three lines, then size the box to fit; the renderer never clips it.
  const frameWidth = 1080 * (format === '9:16' ? 9 / 16 : format === '1:1' ? 1 : 16 / 9);
  let fontSize = base, lines = hookLines(value, box.width * frameWidth * .9, fontSize);
  while (lines > 3 && fontSize > Math.round(base * .72)) lines = hookLines(value, box.width * frameWidth * .9, fontSize -= 2);
  const height = Math.min(.32, Math.max(.11, (lines * 1.25 + .72) * fontSize / 1080));
  // A taller portrait hook grows upward (never above the app's top bar) to stay off the speaker's face.
  const y = format === '9:16' ? Math.max(.08, .26 - height) : box.y;
  return Object.assign(item, box, { y: Math.round(y * 1000) / 1000, height: Math.round(height * 1000) / 1000, text: value, font: 'montserrat' as const, fontSize, fontWeight: 800, color: '#ffffff', background: '#0a0a0c9e', align: 'center' as const });
}
/** Greedy word-wrap estimate for heavy Montserrat; erring wide keeps the box roomy. */
function hookLines(text: string, width: number, fontSize: number) {
  const perLine = Math.max(4, Math.floor(width / (fontSize * .62)));
  let lines = 1, used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const length = word.length + (used ? 1 : 0);
    if (used && used + length > perLine) { lines += 1; used = word.length; } else used += length;
  }
  return lines;
}
/** The station logo in the top corner, small enough to stay out of the way. */
export function logoItem(asset: NonNullable<ShortStyle['logoAsset']>, format: ClipFormat, durationMs: number): ClipTimelineItem {
  const item = makeItem('image', LOGO_NAME, durationMs, { kind: 'asset', id: asset.id });
  const [frameWidth, frameHeight] = format === '9:16' ? [1080, 1920] : format === '1:1' ? [1080, 1080] : [1920, 1080];
  const width = format === '16:9' ? .1 : .15, aspect = asset.width / Math.max(1, asset.height);
  const height = Math.min(.12, width * frameWidth / aspect / frameHeight);
  return Object.assign(item, { x: Math.round((1 - width - .035) * 1000) / 1000, y: format === '9:16' ? .025 : .04, width, height: Math.round(height * 1000) / 1000, fit: 'contain' as const, opacity: .92 });
}

const STOP = new Set('about after again also always because before being could every first great their there these thing things those through today under until where which while would your yours with from into that this what when will have been were they them then than just like know make more most must only other over same should some such very well'.split(' '));
const stem = (word: string) => word.toLowerCase().replace(/[^\p{L}']/gu, '').replace(/'s$/, '').replace(/(?:ies|es|s)$/, '');
/** Emphasise the title's key words where they are spoken, never two within six words. */
export function emphasiseKeywords(captions: ClipCaptions, title: string) {
  const keys = new Set(title.split(/\s+/).map(stem).filter(word => word.length >= 4 && !STOP.has(word)));
  let since = Infinity;
  for (const word of captions.segments.flatMap(segment => segment.words)) {
    since++;
    if (keys.has(stem(word.text)) && since > 6) { word.emphasis = true; since = 0; }
  }
}

/**
 * Ranges cut to at most `maxMs` of speech, ending after a sentence when one
 * ends in the final 40%; otherwise after the last whole word.
 */
export function trimRanges(ranges: ClipShortCandidate['ranges'], words: readonly ClipTranscriptWord[], maxMs: number) {
  const total = ranges.reduce((sum, range) => sum + Math.max(0, range.endMs - range.startMs), 0);
  if (total <= maxMs + 500) return { ranges: ranges.map(range => ({ ...range })), trimmed: false };
  const kept: { startMs: number; endMs: number }[] = [];
  let used = 0, cut: { range: number; atMs: number; sentence: boolean } | null = null;
  for (const [index, range] of ranges.entries()) {
    const limit = range.startMs + (maxMs - used);
    for (const word of words) {
      if (word.startMs < range.startMs || word.endMs > Math.min(range.endMs, limit)) continue;
      const position = used + word.endMs - range.startMs, sentence = /[.!?]["')\]]?$/.test(word.text.trim());
      if (sentence && position >= maxMs * .6) cut = { range: index, atMs: word.endMs, sentence: true };
      else if (!cut?.sentence) cut = { range: index, atMs: word.endMs, sentence: false };
    }
    if (range.endMs > limit) break;
    used += range.endMs - range.startMs;
  }
  if (!cut) return { ranges: [{ startMs: ranges[0]!.startMs, endMs: ranges[0]!.startMs + maxMs }], trimmed: true };
  for (const [index, range] of ranges.entries()) {
    if (index < cut.range) kept.push({ ...range });
    else if (index === cut.range) kept.push({ startMs: range.startMs, endMs: Math.min(range.endMs, cut.atMs + 250) });
  }
  return { ranges: kept, trimmed: true };
}

export interface ShortOptions { format: ClipFormat; style: ShortStyle; framing: ClipReframeKeyframe[][] | null }
export const shortInfo = (candidate: ClipShortCandidate): ClipShortInfo => ({
  candidateId: candidate.id, title: candidate.title.trim().slice(0, 160) || 'Short', hook: candidate.hook.trim().slice(0, 160),
  caption: candidate.caption.trim().slice(0, 2200), hashtags: candidate.hashtags.map(tag => tag.replace(/^#/, '').trim()).filter(Boolean).slice(0, 30),
});

/**
 * A complete, editable short from one suggestion: its passages in order on
 * the main track (dissolves between passages of a summary), a hook title,
 * word-timed captions, the logo and the speaker framing path when analysed.
 */
export function buildShort(candidate: ClipShortCandidate, recording: Pick<ClipRecording, 'id' | 'durationMs'>, words: readonly ClipTranscriptWord[], options: ShortOptions): ClipDraftInput {
  const main = makeTrack('video', 'Main video'), overlay = makeTrack('video', 'Overlay'), text = makeTrack('text', 'Text'), audio = makeTrack('audio', 'Audio');
  const { ranges } = trimRanges(candidate.ranges, words, options.style.maxSeconds * 1000);
  let at = 0;
  for (const [index, range] of ranges.entries()) {
    const startMs = Math.max(0, Math.round(range.startMs)), endMs = Math.min(recording.durationMs, Math.round(range.endMs));
    if (endMs - startMs < MIN_ITEM_MS) continue;
    const item = makeItem('video', ranges.length > 1 ? `${candidate.title} · ${index + 1}` : candidate.title, endMs - startMs, { kind: 'recording', id: recording.id });
    Object.assign(item, { startMs: at, inMs: startMs });
    const path = options.framing?.[index];
    if (path?.length) item.reframe = { mode: 'speaker', keyframes: path };
    main.items.push(item); at += item.durationMs;
  }
  const timeline: ClipTimeline = { version: 1, background: '#000000', tracks: [main, overlay, text, audio] };
  if (main.items.length > 1) applyTransitionToAll(timeline, { kind: 'dissolve', durationMs: 300 });
  const info = shortInfo(candidate);
  const caption = applyCaptions(timeline, options.format, timelineWords(timeline, new Map([[recording.id, words]])), captionStyleFor(options.style, options.format));
  if (caption?.captions) emphasiseKeywords(caption.captions, info.title);
  applyShortStyle(timeline, options.style, options.format, info);
  const first = main.items[0];
  return {
    name: info.title.slice(0, 120), short: info,
    inMs: first?.inMs ?? 0, outMs: first ? first.inMs + first.durationMs : MIN_ITEM_MS,
    format: options.format, fit: 'cover', positionX: .5, positionY: .5, timeline,
  };
}

/** What a change to the shared style touches in a short that already exists. */
export type ShortStyleChange = 'all' | 'template' | 'highlight' | 'hook' | 'logo';
export function styleChange(before: ShortStyle, after: ShortStyle): ShortStyleChange | null {
  if (before.template !== after.template) return 'template';
  if (before.highlight !== after.highlight) return 'highlight';
  if (before.hook !== after.hook) return 'hook';
  if (before.logo !== after.logo || before.logoAsset?.id !== after.logoAsset?.id) return 'logo';
  return null;
}

/**
 * Give a short the shared look. A new template replaces the caption style
 * (its placement, words and emphasis stay); a colour changes only the colour;
 * the hook title and logo are added or removed.
 */
export function applyShortStyle(timeline: ClipTimeline, style: ShortStyle, format: ClipFormat, info: Pick<ClipShortInfo, 'hook'>, change: ShortStyleChange = 'all') {
  const caption = captionItem(timeline), all = change === 'all';
  if (caption?.captions && (all || change === 'template')) {
    const before = caption.captions.style, next = captionStyleFor(style, format);
    caption.captions.style = next;
    if (before.maxWords !== next.maxWords) repage(caption.captions, next.maxWords, caption.durationMs);
  } else if (caption?.captions && change === 'highlight') caption.captions.style = { ...caption.captions.style, highlight: captionStyleFor(style, format).highlight };
  if (all || change === 'hook') {
    const text = timeline.tracks.find(track => track.kind === 'text' && !track.items.some(item => item.captions)) ?? timeline.tracks.find(track => track.kind === 'text');
    const hook = timeline.tracks.flatMap(track => track.items).find(item => item.kind === 'text' && item.name === HOOK_NAME);
    if (!style.hook || !info.hook.trim()) { for (const track of timeline.tracks) track.items = track.items.filter(item => item !== hook); }
    else if (!hook && text) text.items.push(hookItem(info.hook.trim(), format));
  }
  if (all || change === 'logo') {
    // The logo spans the picture: the main track's length, not an earlier logo's.
    const overlay = timeline.tracks.find((track, index) => index > 0 && track.kind === 'video'), durationMs = timelineDuration({ ...timeline, tracks: timeline.tracks.slice(0, 1) });
    for (const track of timeline.tracks) track.items = track.items.filter(item => !(item.kind === 'image' && item.name === LOGO_NAME && (!style.logo || item.source?.id !== style.logoAsset?.id)));
    const logo = timeline.tracks.flatMap(track => track.items).find(item => item.kind === 'image' && item.name === LOGO_NAME);
    if (logo) logo.durationMs = durationMs;
    else if (style.logo && style.logoAsset && overlay && durationMs >= MIN_ITEM_MS) overlay.items.push(logoItem(style.logoAsset, format, durationMs));
  }
}
export const shortDuration = (candidate: Pick<ClipShortCandidate, 'ranges'>) => candidate.ranges.reduce((sum, range) => sum + Math.max(0, range.endMs - range.startMs), 0);
export const templateLabel = (id: string) => captionPreset(id).label;
