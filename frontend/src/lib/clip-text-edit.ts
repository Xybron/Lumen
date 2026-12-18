import type { ClipTimeline, ClipTimelineItem, ClipTranscriptWord } from '../../../shared/clips';
import { clipId, copyTimeline, endOf, MIN_ITEM_MS } from './clip-timeline';
import { orderedTransitionItems } from './clip-transitions';
import { followMain, packSequence, type FollowOptions } from './clip-ripple';

/** Timeline time, in milliseconds; with `clips`, only those main clips are cut, so a dissolve's other side stays. */
export interface TimeRange { startMs: number; endMs: number; clips?: readonly string[] }
/** Speech to put back: a stretch of a recording, and the main clips it sits between. */
export interface SourceSpan { recordingId: string; startMs: number; endMs: number; after: string | null; before: string | null }
export type Derived = NonNullable<FollowOptions['derived']>;
export type Transcript = (recordingId: string) => readonly ClipTranscriptWord[] | undefined;

/** A silence this long between two words is a pause worth removing. */
export const LONG_PAUSE_MS = 600;
/** Silence left either side of a removed pause: a breath. */
export const PAUSE_KEEP_MS = 120;
/** Words shown around a passage, so it can be extended. */
const CONTEXT_MS = 12_000;
/** A jump forward in the recording shorter than this still continues the passage: its cut words stay in view. */
const JOIN_MS = 30_000;
/** When words are cut, keep the tail of the word before and the onset of the word after. */
const TAIL_MS = 80, ONSET_MS = 40;
const MAX_ITEMS = 120, MAX_INPUTS = 64;

export interface WordView {
  key: string;
  text: string;
  /** Recording time. */
  startMs: number;
  endMs: number;
  /** The main clip that plays it, and when: null once cut. */
  clip: string | null;
  atMs: number | null;
  endAtMs: number | null;
  /** Before the passage's first clip or after its last. */
  outside: boolean;
  /** A filler sound or a word said twice. */
  stumble: boolean;
  /** The silence after this word, when long; `removed` once all but a breath of it is cut. */
  pause: { ms: number; removed: boolean } | null;
}
/** Main clips that play one stretch of a recording in order, with its words. */
export interface Passage { id: string; recordingId: string; words: WordView[] }

const isSpeech = (item: ClipTimelineItem) => item.kind === 'video' && item.source?.kind === 'recording';
const sourceEnd = (item: ClipTimelineItem) => item.inMs + item.durationMs;
const middle = (word: { startMs: number; endMs: number }) => (word.startMs + word.endMs) / 2;
const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
const FILLER = /^(?:u+[hm]+|e+r+m*|a+h+|h+m+|m+h*m+)$/;
const clampTo = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function groups(timeline: ClipTimeline, transcript: Transcript) {
  const result: ClipTimelineItem[][] = [], main = timeline.tracks[0];
  let current: ClipTimelineItem[] | null = null;
  if (!main) return result;
  for (const item of orderedTransitionItems(main)) {
    const words = isSpeech(item) ? transcript(item.source!.id) : undefined, last = current?.at(-1);
    if (!words?.length) { current = null; continue; }
    if (last && last.source!.id === item.source!.id && item.inMs >= sourceEnd(last) - 1 && item.inMs - sourceEnd(last) <= JOIN_MS) current!.push(item);
    else result.push(current = [item]);
  }
  return result;
}

/**
 * The transcript of what the main track plays, passage by passage: each word
 * with where it is heard, or null when it is cut, and a little speech either
 * side of each passage to extend it with.
 */
export function transcriptPassages(timeline: ClipTimeline, transcript: Transcript): Passage[] {
  const all = groups(timeline, transcript);
  return all.map((clips, index) => {
    const recordingId = clips[0]!.source!.id, first = clips[0]!, last = clips.at(-1)!;
    const same = (other: ClipTimelineItem[] | undefined) => other?.[0]!.source!.id === recordingId ? other : undefined;
    const previous = same(all[index - 1]), next = same(all[index + 1]);
    const low = Math.max(first.inMs - CONTEXT_MS, previous && sourceEnd(previous.at(-1)!) <= first.inMs ? sourceEnd(previous.at(-1)!) : -Infinity);
    const high = Math.min(sourceEnd(last) + CONTEXT_MS, next && next[0]!.inMs >= sourceEnd(last) ? next[0]!.inMs : Infinity);
    const words: WordView[] = [];
    for (const [position, word] of (transcript(recordingId) ?? []).entries()) {
      const mid = middle(word);
      if (mid < low || mid >= high) continue;
      const clip = clips.find(item => mid >= item.inMs && mid < sourceEnd(item));
      words.push({
        key: `${first.id}:${position}`, text: word.text, startMs: word.startMs, endMs: word.endMs, clip: clip?.id ?? null,
        atMs: clip ? clip.startMs + clampTo(word.startMs - clip.inMs, 0, clip.durationMs) : null,
        endAtMs: clip ? clip.startMs + clampTo(word.endMs - clip.inMs, 0, clip.durationMs) : null,
        outside: mid < first.inMs || mid >= sourceEnd(last), stumble: FILLER.test(bare(word.text)), pause: null,
      });
    }
    for (const [position, word] of words.entries()) {
      const after = words[position + 1]; if (!after) continue;
      const gap = after.startMs - word.endMs, heard = word.endAtMs !== null && after.atMs !== null ? after.atMs - word.endAtMs : null;
      if (gap >= LONG_PAUSE_MS && heard !== null) word.pause = { ms: gap, removed: heard < gap - 2 * PAUSE_KEEP_MS + 40 };
      if (bare(word.text) && bare(word.text) === bare(after.text) && !/[.,!?;:]["')\]]?$/.test(word.text.trim()) && gap < 250) word.stumble = true;
    }
    return { id: first.id, recordingId, words };
  });
}

const keptBefore = (words: WordView[], index: number) => { for (let i = index - 1; i >= 0; i--) if (words[i]!.clip) return words[i]!; return null; };
const keptAfter = (words: WordView[], index: number) => { for (let i = index + 1; i < words.length; i++) if (words[i]!.clip) return words[i]!; return null; };

/** Where to cut the heard words from `from` to `to`: half the silence either side goes too, so the rhythm stays natural. */
export function wordsCut(timeline: ClipTimeline, passage: Passage, from: number, to: number): TimeRange | null {
  const words = passage.words, kept = words.slice(from, to + 1).filter(word => word.clip !== null);
  const first = kept[0], last = kept.at(-1), clips = new Map((timeline.tracks[0]?.items ?? []).map(item => [item.id, item]));
  if (!first || !last) return null;
  const before = keptBefore(words, words.indexOf(first)), after = keptAfter(words, words.indexOf(last));
  const startMs = before ? clampTo((before.endAtMs! + first.atMs!) / 2, Math.min(first.atMs!, before.endAtMs! + TAIL_MS), first.atMs!) : clips.get(first.clip!)!.startMs;
  const endMs = after ? clampTo((last.endAtMs! + after.atMs!) / 2, last.endAtMs!, Math.max(last.endAtMs!, after.atMs! - ONSET_MS)) : endOf(clips.get(last.clip!)!);
  const targets = [...new Set([before?.clip, ...kept.map(word => word.clip), after?.clip].filter((id): id is string => !!id))];
  return endMs > startMs ? { startMs: Math.round(startMs), endMs: Math.round(endMs), clips: targets } : null;
}

/** The stretch of recording that puts the cut words from `from` to `to` back, between the clips around them. */
export function wordsSpan(timeline: ClipTimeline, passage: Passage, from: number, to: number): SourceSpan | null {
  const words = passage.words, clips = new Map((timeline.tracks[0]?.items ?? []).map(item => [item.id, item]));
  const first = words[from], last = words[to];
  if (!first || !last || words.slice(from, to + 1).every(word => word.clip)) return null;
  const left = words[from - 1], right = words[to + 1], before = keptBefore(words, from), after = keptAfter(words, to);
  const startMs = left?.clip ? sourceEnd(clips.get(left.clip)!) : left ? (left.endMs + first.startMs) / 2 : first.startMs - PAUSE_KEEP_MS;
  const endMs = right?.clip ? clips.get(right.clip)!.inMs : right ? (last.endMs + right.startMs) / 2 : last.endMs + 2 * PAUSE_KEEP_MS;
  return { recordingId: passage.recordingId, startMs: Math.max(0, Math.round(startMs)), endMs: Math.round(endMs), after: before?.clip ?? null, before: after?.clip ?? null };
}

/** The silence a removed pause took, to put it back. */
export function pauseSpan(timeline: ClipTimeline, passage: Passage, index: number): SourceSpan | null {
  const word = passage.words[index], next = passage.words[index + 1], clips = new Map((timeline.tracks[0]?.items ?? []).map(item => [item.id, item]));
  const left = word?.clip ? clips.get(word.clip) : undefined, right = next?.clip ? clips.get(next.clip) : undefined;
  if (!word?.pause?.removed || !left || !right || left === right) return null;
  return { recordingId: passage.recordingId, startMs: sourceEnd(left), endMs: right.inMs, after: left.id, before: right.id };
}

/** Cuts the long pause after word `index` down to a breath either side; null when it is not a pause still heard. */
export function pauseCut(passage: Passage, index: number): TimeRange | null {
  const word = passage.words[index], next = passage.words[index + 1];
  if (!word?.pause || word.pause.removed || !word.clip || !next?.clip || word.endAtMs === null || next.atMs === null) return null;
  const startMs = word.endAtMs + PAUSE_KEEP_MS, endMs = next.atMs - PAUSE_KEEP_MS;
  return endMs - startMs >= MIN_ITEM_MS ? { startMs, endMs, clips: [...new Set([word.clip, next.clip])] } : null;
}
/** Every long pause still heard. With `limit`, the longest that fit, as each may add a clip. */
export function pauseCuts(passages: readonly Passage[], limit = Infinity): TimeRange[] {
  const cuts = passages.flatMap(passage => passage.words.flatMap((_word, index) => pauseCut(passage, index) ?? []));
  return cuts.sort((a, b) => (b.endMs - b.startMs) - (a.endMs - a.startMs)).slice(0, Math.max(0, limit)).sort((a, b) => a.startMs - b.startMs);
}
/** Filler sounds and words said twice that are still heard. */
export function stumbleCuts(timeline: ClipTimeline, passages: readonly Passage[]): TimeRange[] {
  return passages.flatMap(passage => passage.words.flatMap((word, index) => word.stumble && word.clip ? wordsCut(timeline, passage, index, index) ?? [] : []));
}
/** How many more clips the project can take: every cut inside a clip adds one. */
export function clipRoom(timeline: ClipTimeline) {
  const items = timeline.tracks.reduce((sum, track) => sum + track.items.length, 0);
  const inputs = timeline.tracks.reduce((sum, track) => sum + track.items.filter(item => (!track.hidden && item.kind !== 'audio' && item.opacity > 0) || (!track.muted && !item.muted && item.volume > 0 && (item.kind === 'audio' || item.kind === 'video'))).length, 0);
  return Math.max(0, Math.min(MAX_ITEMS - items, MAX_INPUTS - inputs));
}

/**
 * Removes stretches of the main track's timeline: clips are trimmed, split or
 * dropped, then the track closes up. Returns the clips made by splits, for
 * `followMain`, or null (changing nothing) when nothing would change, nothing
 * would be left or the project has no room for the extra clips.
 */
export function cutRanges(timeline: ClipTimeline, ranges: readonly TimeRange[]): Derived | null {
  const main = timeline.tracks[0], cuts = ranges.filter(range => range.endMs > range.startMs);
  if (!main || main.locked || !cuts.length) return null;
  const order = orderedTransitionItems(main);
  const plans = order.map(item => {
    let keep: TimeRange[] = [{ startMs: item.startMs, endMs: endOf(item) }];
    for (const cut of cuts) keep = keep.flatMap(part => cut.endMs <= part.startMs || cut.startMs >= part.endMs || (cut.clips && !cut.clips.includes(item.id)) ? [part] : [
      ...(cut.startMs > part.startMs ? [{ startMs: part.startMs, endMs: cut.startMs }] : []),
      ...(cut.endMs < part.endMs ? [{ startMs: cut.endMs, endMs: part.endMs }] : [])]);
    return { item, keep: keep.filter(part => part.endMs - part.startMs >= MIN_ITEM_MS) };
  });
  const count = plans.reduce((sum, plan) => sum + plan.keep.length, 0);
  if (plans.every(({ item, keep }) => keep.length === 1 && keep[0]!.startMs === item.startMs && keep[0]!.endMs === endOf(item)) || !count || count - order.length > clipRoom(timeline)) return null;
  const out: ClipTimelineItem[] = [], derived: Record<string, string[]> = {};
  for (const { item, keep } of plans) {
    const start = item.startMs, end = endOf(item), original = { inMs: item.inMs, fadeIn: item.audioFadeInMs, fadeOut: item.audioFadeOutMs };
    for (const [index, part] of keep.entries()) {
      const piece = index ? { ...copyTimeline(item), id: clipId('item') } : item;
      if (index) { derived[piece.id] = [item.id]; delete piece.transitionIn; }
      Object.assign(piece, { startMs: part.startMs, inMs: item.kind === 'image' ? 0 : original.inMs + part.startMs - start, durationMs: part.endMs - part.startMs });
      if (part.startMs !== start || original.fadeIn === undefined) delete piece.audioFadeInMs; else piece.audioFadeInMs = original.fadeIn;
      if (part.endMs !== end || original.fadeOut === undefined) delete piece.audioFadeOutMs; else piece.audioFadeOutMs = original.fadeOut;
      for (const key of ['audioFadeInMs', 'audioFadeOutMs'] as const) if ((piece[key] ?? 0) > piece.durationMs / 2) delete piece[key];
      out.push(piece);
    }
  }
  packSequence(main, out);
  return derived;
}

/** Puts a stretch of recording back: the clip it continues grows, or a new clip goes in between. */
export function keepSource(timeline: ClipTimeline, span: SourceSpan): Derived | null {
  const main = timeline.tracks[0]; if (!main || main.locked) return null;
  const order = orderedTransitionItems(main), after = order.find(item => item.id === span.after), before = order.find(item => item.id === span.before);
  const startMs = Math.max(span.startMs, after ? sourceEnd(after) : -Infinity), endMs = Math.min(span.endMs, before ? before.inMs : Infinity);
  if (endMs - startMs < 1) return null;
  if (after && Math.abs(sourceEnd(after) - startMs) <= 1) after.durationMs += endMs - startMs;
  else if (before && Math.abs(before.inMs - endMs) <= 1) { before.inMs = startMs; before.durationMs += endMs - startMs; }
  else {
    const model = after ?? before; if (!model || endMs - startMs < MIN_ITEM_MS || clipRoom(timeline) < 1) return null;
    const piece: ClipTimelineItem = { ...copyTimeline(model), id: clipId('item'), inMs: startMs, durationMs: endMs - startMs, startMs: after ? endOf(after) : model.startMs };
    delete piece.transitionIn; delete piece.audioFadeInMs; delete piece.audioFadeOutMs;
    order.splice(after ? order.indexOf(after) + 1 : order.indexOf(model), 0, piece);
  }
  packSequence(main, order);
  return {};
}

const SAME: (keyof ClipTimelineItem)[] = ['fit', 'positionX', 'positionY', 'opacity', 'volume', 'muted', 'x', 'y', 'width', 'height'];
/** Joins neighbouring clips that play on from each other, as after putting back the only cut between them. Times do not change. */
export function healMain(timeline: ClipTimeline) {
  const main = timeline.tracks[0]; if (!main || main.locked) return;
  const out: ClipTimelineItem[] = [];
  for (const item of orderedTransitionItems(main)) {
    const last = out.at(-1);
    if (last && isSpeech(last) && isSpeech(item) && last.source!.id === item.source!.id && !item.transitionIn && Math.abs(sourceEnd(last) - item.inMs) <= 1
      && Math.abs(endOf(last) - item.startMs) <= 1 && SAME.every(key => last[key] === item[key]) && last.reframe?.mode === item.reframe?.mode) {
      last.durationMs = sourceEnd(item) - last.inMs;
      if (item.audioFadeOutMs === undefined) delete last.audioFadeOutMs; else last.audioFadeOutMs = item.audioFadeOutMs;
      if (last.reframe && item.reframe) last.reframe.keyframes = [...new Map([...last.reframe.keyframes, ...item.reframe.keyframes].map(frame => [frame.atMs, frame])).values()].sort((a, b) => a.atMs - b.atMs);
      continue;
    }
    out.push(item);
  }
  main.items = out;
}

/**
 * One edit by text: `edit` changes the main track, then captions keep to the
 * speech, other layers move with the picture and clips that play on from each
 * other join up. False when the edit changed nothing.
 */
export function textEdit(timeline: ClipTimeline, edit: (timeline: ClipTimeline) => Derived | null, options: Pick<FollowOptions, 'sourceDuration' | 'transcript'>) {
  const before = copyTimeline(timeline), derived = edit(timeline);
  if (!derived) return false;
  followMain(before, timeline, { packed: true, ordered: true, derived, ...options });
  healMain(timeline);
  return true;
}
