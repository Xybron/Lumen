import type { ClipCaptionSegment, ClipCaptionWord, ClipTimeline, ClipTimelineItem, ClipTimelineTrack, ClipTranscriptWord } from '../../../shared/clips';
import { buildSegments, CAPTION_HOLD_MS, CAPTION_PAUSE_MS, MAX_CAPTION_SEGMENTS } from './clip-captions';
import { clipId, copyTimeline, endOf, MAX_TIMELINE_MS, MIN_ITEM_MS } from './clip-timeline';
import { normalizeTrackTransitions, orderedTransitionItems, transitionAtCut } from './clip-transitions';

/** A main-track clip: where it sits, where its first frame is within its own picture, and the recording it plays. */
interface Piece { id: string; startMs: number; endMs: number; inMs: number; recording?: string }
/** Where a moment of the old cut is now. One whose picture was cut away, or in a gap that closed, is not `kept`: it sits at the join. */
interface Place { t: number; kept: boolean; gap: boolean; lo: number; hi: number; piece: string | null }
/** With `only`, the moment as that old clip showed it, and nothing else. */
type Remap = (ms: number, only?: string) => Place;
/** Where the picture started and ended, before and after the edit. */
interface Bounds { first: number; newFirst: number; oldEnd: number; newEnd: number }

export interface FollowOptions {
  /** The magnet is on: the main track has no gaps, and the other tracks close up with it. */
  packed: boolean;
  /** The main clips kept their order. False for a reorder: then only items over a single clip move, with that clip. */
  ordered: boolean;
  /** Stills keep inMs at 0: how far an in-trim moved their first frame. */
  heads?: Readonly<Record<string, number>>;
  /** Tracks the edit already retimed itself. */
  skip?: ReadonlySet<string>;
  /** Clips the edit made from others, such as the far side of a cut: new id to the ids whose picture it continues. */
  derived?: Readonly<Record<string, readonly string[]>>;
  sourceDuration: (item: ClipTimelineItem) => number;
  /** A recording's transcript words in source time, to caption speech the edit newly shows. */
  transcript?: (recordingId: string) => readonly ClipTranscriptWord[] | undefined;
}

const playing = (item: ClipTimelineItem) => item.kind === 'video' || item.kind === 'audio';
const ends = (pieces: Piece[]) => Math.max(0, ...pieces.map(piece => piece.endMs));
function pieces(timeline: ClipTimeline, heads: Readonly<Record<string, number>> = {}): Piece[] {
  const main = timeline.tracks[0];
  return main ? orderedTransitionItems(main).map(item => ({ id: item.id, startMs: item.startMs, endMs: endOf(item), inMs: playing(item) ? item.inMs : heads[item.id] ?? 0,
    ...(item.kind === 'video' && item.source?.kind === 'recording' ? { recording: item.source.id } : {}) })) : [];
}

/** Transitions need adjoining clips: drop any whose cut came apart. */
export function clearDetachedCuts(track: ClipTimelineTrack) {
  if (track.locked) return;
  for (const item of track.items) if (item.transitionIn && !transitionAtCut(track, item.id).eligible) delete item.transitionIn;
}
/** The magnet: each main clip starts where the one before it ends (less its transition), from zero. */
export function packSequence(track: ClipTimelineTrack, order = orderedTransitionItems(track)) {
  if (track.locked) return;
  let end = 0;
  for (const [index, item] of order.entries()) {
    if (!index) delete item.transitionIn;
    item.startMs = Math.max(0, end - (item.transitionIn?.durationMs ?? 0)); end = endOf(item);
  }
  track.items = order;
  normalizeTrackTransitions(track, order);
}
export const isPacked = (track: ClipTimelineTrack) => orderedTransitionItems(track).every((item, index, order) =>
  Math.abs(item.startMs - (index ? endOf(order[index - 1]!) - (item.transitionIn?.durationMs ?? 0) : 0)) <= 1);

function remapper(before: Piece[], after: Piece[], packed: boolean, derived: FollowOptions['derived'] = {}): Remap {
  const next = new Map(after.map(piece => [piece.id, piece])), oldEnd = ends(before), shift = ends(after) - oldEnd;
  // Where an old clip's picture may be now: the clip itself, then any made from it.
  const heirs = new Map<string, Piece[]>();
  for (const [id, sources] of Object.entries(derived)) { const piece = next.get(id); if (piece) for (const source of sources) heirs.set(source, [...heirs.get(source) ?? [], piece]); }
  // A stretch whose picture went closes up at the new end of the nearest earlier clip still in the cut.
  const join = (index: number) => { for (let i = index; i >= 0; i--) { const piece = next.get(before[i]!.id); if (piece) return piece.endMs; } return 0; };
  const gone = (t: number, gap = false): Place => ({ t, kept: false, gap, lo: t, hi: t, piece: null });
  const open = (t: number): Place => ({ t, kept: true, gap: false, lo: -Infinity, hi: Infinity, piece: null });
  return (t: number, only?: string) => {
    if (t >= oldEnd) return open(packed ? t + shift : t);
    let owner = -1;
    // Newest first: the incoming clip owns a transition's overlap, unless only the outgoing one still shows that moment.
    for (let index = before.length - 1; index >= 0; index--) {
      const old = before[index]!;
      if (old.startMs > t || old.endMs <= t || (only && old.id !== only)) continue;
      if (owner < 0) owner = index;
      for (const piece of [next.get(old.id), ...heirs.get(old.id) ?? []]) {
        const offset = old.inMs + t - old.startMs - (piece?.inMs ?? 0);
        if (piece && offset >= 0 && offset < piece.endMs - piece.startMs) return { t: piece.startMs + offset, kept: true, gap: false, lo: piece.startMs, hi: piece.endMs, piece: piece.id };
      }
    }
    if (owner >= 0) {
      const old = before[owner]!, piece = next.get(old.id);
      return gone(piece ? (old.inMs + t - old.startMs < piece.inMs ? piece.startMs : piece.endMs) : join(owner - 1));
    }
    // A gap in the old cut closes up with the magnet, and stays without it.
    if (!packed) return open(t);
    let previous = -1;
    for (const [index, old] of before.entries()) if (old.endMs <= t) previous = index;
    return gone(join(previous), true);
  };
}

/**
 * With the magnet, a layer that starts the video stays at its start and one that runs to its end still does.
 * Others move with the picture under them and lose what was over picture that went; a layer only over such
 * picture goes with it (null). A layer over a gap that closed moves to the join and keeps its length.
 */
function retime(original: ClipTimelineItem, place: Remap, ordered: boolean, bounds: Bounds, sourceDuration: FollowOptions['sourceDuration']) {
  const s = original.startMs, e = endOf(original), length = e - s, a = place(s), b = place(e - 1), pinned = s <= bounds.first, last = s < bounds.oldEnd && e >= bounds.oldEnd;
  let start = s, end = e;
  if (!ordered) { if (!pinned && a.kept && b.kept && a.piece && a.piece === b.piece) { start = a.t; end = a.t + length; } }
  else if (pinned) { start = bounds.newFirst; end = last ? e + bounds.newEnd - bounds.oldEnd : Math.min(start + length, bounds.newEnd); }
  // One whose start went with a cut-away ending now ends the video.
  else if (last) { end = e + bounds.newEnd - bounds.oldEnd; start = a.kept || a.t < bounds.newEnd ? a.t : Math.max(bounds.newFirst, end - length); }
  else {
    start = a.t; end = b.kept ? b.t + 1 : b.t;
    if (end - start < MIN_ITEM_MS) {
      if (!a.gap || !b.gap) return null;
      end = Math.min(start + length, Math.max(bounds.newEnd, start + MIN_ITEM_MS));
    }
  }
  start = Math.max(0, Math.round(start));
  const room = Math.min(MAX_TIMELINE_MS - start, playing(original) ? sourceDuration(original) - original.inMs : Infinity);
  return { startMs: start, durationMs: Math.round(Math.max(MIN_ITEM_MS, Math.min(end - start, room))) };
}

/** Each phrase keeps to its speech: words over picture that went are dropped, and a phrase split by a cut becomes two. Times are relative to `origin`. */
function remapPhrases(original: ClipTimelineItem, place: Remap, origin: number, speaker: (word: ClipCaptionWord) => string | undefined = () => undefined): ClipCaptionSegment[] {
  const out: ClipCaptionSegment[] = [], base = original.startMs;
  for (const segment of original.captions!.segments) {
    let run: { words: ClipCaptionWord[]; shift: number; first: boolean; lo: number; hi: number; lastShift: number; lastIndex: number } | null = null, used = false;
    const close = (finished: boolean) => {
      if (!run) return;
      const words = run.words, startMs = run.first ? Math.max(run.lo, base + segment.startMs + run.shift) : words[0]!.startMs;
      const endMs = finished ? Math.min(run.hi, base + segment.endMs + run.lastShift) : words[words.length - 1]!.endMs;
      out.push({ id: used ? clipId('cap') : segment.id, startMs: startMs - origin, endMs: endMs - origin, words: words.map(word => ({ ...word, startMs: word.startMs - origin, endMs: word.endMs - origin })) });
      used = true; run = null;
    };
    for (const [index, word] of segment.words.entries()) {
      const from = base + word.startMs, to = base + word.endMs, spot = place((from + to) / 2, speaker({ ...word, startMs: from, endMs: to })), shift = Math.round(spot.t - (from + to) / 2);
      const startMs = Math.max(spot.lo, from + shift), previous = run?.words[run.words.length - 1];
      // When only silence between two of its words went or came back, a phrase stays whole, as it would be made afresh.
      const joined = !!run && !!previous && run.lastIndex === index - 1 && startMs >= previous.endMs && startMs - previous.endMs <= CAPTION_PAUSE_MS;
      if (!spot.kept || (run && run.lastShift !== shift && !joined)) close(false);
      if (!spot.kept) continue;
      run ??= { words: [], shift, first: index === 0, lo: spot.lo, hi: spot.hi, lastShift: shift, lastIndex: index };
      run.words.push({ ...word, startMs, endMs: Math.max(startMs, Math.min(spot.hi, to + shift)) });
      Object.assign(run, { hi: spot.hi, lastShift: shift, lastIndex: index });
    }
    close(true);
  }
  return out;
}

/** Speech the edit newly shows (a longer trim, a copy), relative to `origin`. */
function shownWords(before: Piece[], main: ClipTimelineTrack, transcript: NonNullable<FollowOptions['transcript']>, origin: number, derived: FollowOptions['derived'] = {}): ClipCaptionWord[] {
  const old = new Map(before.map(piece => [piece.id, piece])), words: ClipCaptionWord[] = [];
  if (main.muted) return words;
  for (const item of main.items) {
    // Speech already captioned: what this clip, or the clips it was made from, showed before.
    const was = [item.id, ...derived[item.id] ?? []].flatMap(id => old.get(id) ?? []);
    if (item.kind !== 'video' || item.source?.kind !== 'recording' || item.muted || (was.length === 1 && was[0]!.id === item.id && was[0]!.inMs === item.inMs && was[0]!.endMs - was[0]!.startMs === item.durationMs)) continue;
    for (const word of transcript(item.source.id) ?? []) {
      const middle = (word.startMs + word.endMs) / 2;
      if (middle < item.inMs || middle >= item.inMs + item.durationMs || was.some(piece => middle >= piece.inMs && middle < piece.inMs + piece.endMs - piece.startMs)) continue;
      words.push({ text: word.text, startMs: item.startMs - origin + Math.max(0, word.startMs - item.inMs), endMs: item.startMs - origin + Math.min(item.durationMs, word.endMs - item.inMs) });
    }
  }
  return words.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Speech shown again joins the phrases either side of it, which are phrased
 * afresh together, so putting back what was cut gives back the same phrases.
 */
function reflow(segments: ClipCaptionSegment[], revealed: ClipCaptionWord[], maxWords: number, durationMs: number): ClipCaptionSegment[] {
  type Unit = { at: number; segment?: ClipCaptionSegment; word?: ClipCaptionWord };
  const units: Unit[] = [...segments.map(segment => ({ at: segment.startMs, segment })), ...revealed.map(word => ({ at: word.startMs, word }))].sort((a, b) => a.at - b.at);
  const out: ClipCaptionSegment[] = [];
  let index = 0;
  while (index < units.length) {
    const unit = units[index]!;
    if (unit.segment) { out.push(unit.segment); index++; continue; }
    const run: ClipCaptionWord[] = [];
    while (units[index]?.word) run.push(units[index++]!.word!);
    const previous = out.pop(), next = units[index]?.segment;
    if (next) index++;
    out.push(...buildSegments([...previous?.words ?? [], ...run, ...next?.words ?? []], maxWords, units[index]?.at ?? durationMs));
  }
  return out;
}

/** The server's rules: phrases in order and apart, inside the item, each word inside its phrase. A phrase cut short by an edit holds after its last word again once there is room. */
function settle(segments: ClipCaptionSegment[], durationMs: number): ClipCaptionSegment[] {
  const sorted = segments.sort((a, b) => a.startMs - b.startMs), out: ClipCaptionSegment[] = [];
  let floor = 0;
  for (const [index, segment] of sorted.entries()) {
    const startMs = Math.max(floor, segment.startMs), words = segment.words.filter(word => word.startMs >= startMs && word.startMs < durationMs).sort((a, b) => a.startMs - b.startMs);
    if (!words.length) continue;
    const next = sorted[index + 1]?.startMs ?? durationMs;
    const last = words[words.length - 1]!, endMs = Math.min(durationMs, Math.max(last.startMs + 1, Math.min(Math.max(segment.endMs, last.endMs + CAPTION_HOLD_MS), next)));
    out.push({ ...segment, startMs, endMs, words: words.map(word => ({ ...word, endMs: Math.min(endMs, Math.max(word.startMs, word.endMs)) })) });
    floor = endMs;
  }
  return out.slice(0, MAX_CAPTION_SEGMENTS);
}

const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
/** Under a dissolve two clips play at once: a caption word belongs to the one whose recording says it there. */
function speakers(before: Piece[], transcript: FollowOptions['transcript']) {
  return (word: ClipCaptionWord) => {
    const middle = (word.startMs + word.endMs) / 2, over = before.filter(piece => middle >= piece.startMs && middle < piece.endMs);
    if (over.length < 2 || !transcript) return undefined;
    return over.find(piece => piece.recording && transcript(piece.recording)?.some(spoken => Math.abs((spoken.startMs + spoken.endMs) / 2 - (piece.inMs + middle - piece.startMs)) < 300 && bare(spoken.text) === bare(word.text)))?.id;
  };
}

function recaption(item: ClipTimelineItem, original: ClipTimelineItem, place: Remap, options: FollowOptions, bounds: Bounds, before: Piece[], main: ClipTimelineTrack) {
  let start = original.startMs, end = endOf(original);
  const span = options.packed && options.ordered ? retime(original, place, true, bounds, () => MAX_TIMELINE_MS) : null;
  if (span) { start = span.startMs; end = start + span.durationMs; }
  else if (start < bounds.oldEnd && end >= bounds.oldEnd) end += bounds.newEnd - bounds.oldEnd;
  // With the magnet, captions never run past the picture.
  if (options.packed) end = Math.min(end, bounds.newEnd);
  end = Math.max(end, start + MIN_ITEM_MS);
  const style = original.captions!.style, kept = remapPhrases(original, place, start, speakers(before, options.transcript));
  const segments = options.transcript ? reflow(kept, shownWords(before, main, options.transcript, start, options.derived), style.maxWords, end - start) : kept;
  Object.assign(item, { startMs: start, durationMs: end - start, captions: { style: { ...style }, segments: settle(segments, end - start) } });
}

/**
 * Bring the other tracks in line with an edit to the main track, from the timeline as it was `before`.
 * Captions keep to the speech: phrases over picture that went are dropped and newly shown speech is captioned.
 * With the magnet on, other layers move with the picture under them (see `retime`).
 * Returns where a moment of the old cut is now.
 */
export function followMain(before: ClipTimeline, after: ClipTimeline, options: FollowOptions): (ms: number) => number {
  const was = pieces(before), is = pieces(after, options.heads), main = after.tracks[0];
  if (!was.length || !is.length || !main) return ms => ms;
  const place = remapper(was, is, options.packed, options.derived), bounds: Bounds = { first: was[0]!.startMs, newFirst: is[0]!.startMs, oldEnd: ends(was), newEnd: ends(is) };
  const homes = new Map(after.tracks.flatMap(track => track.items.map(item => [item.id, track.id] as const)));
  for (const track of after.tracks.slice(1)) {
    const old = before.tracks.find(value => value.id === track.id);
    if (track.locked || options.skip?.has(track.id) || !old) continue;
    // Rebuilt from the layers as they were, so one a drag passes over comes back as it returns; one the edit moved to another track stays there.
    const live = new Map(track.items.map(item => [item.id, item])), known = new Set(old.items.map(item => item.id)), items: ClipTimelineItem[] = [];
    for (const original of old.items) {
      const home = homes.get(original.id);
      if (home && home !== track.id) continue;
      const item = live.get(original.id) ?? copyTimeline(original);
      if (original.captions) recaption(item, original, place, options, bounds, was, main);
      else if (options.packed) { const timing = retime(original, place, options.ordered, bounds, options.sourceDuration); if (!timing) continue; Object.assign(item, timing); }
      items.push(item);
    }
    track.items = [...items, ...track.items.filter(item => !known.has(item.id))];
    if (options.packed) clearDetachedCuts(track);
  }
  return ms => place(ms).t;
}

/**
 * A clip lifted off the main track with the magnet on: once `followMain` has
 * closed the main track up behind it, the layers that lay wholly over it
 * (titles, logos) keep their place on it, wherever it went. Its own track's
 * layers are left as they follow, so nothing lands on the clip itself.
 */
export function carryLifted(before: ClipTimeline, after: ClipTimeline, id: string) {
  const old = before.tracks[0]?.items.find(item => item.id === id), home = after.tracks.find(track => track.items.some(item => item.id === id));
  const moved = home?.items.find(item => item.id === id);
  if (!old || !home || !moved || home === after.tracks[0]) return;
  for (const track of after.tracks.slice(1)) {
    const was = before.tracks.find(value => value.id === track.id);
    if (!was || track === home || track.locked) continue;
    let added = false;
    for (const original of was.items) {
      if (original.captions || original.startMs < old.startMs || endOf(original) > endOf(old)) continue;
      let item = track.items.find(value => value.id === original.id);
      if (!item) { item = copyTimeline(original); track.items.push(item); added = true; }
      Object.assign(item, { startMs: Math.max(0, moved.startMs + original.startMs - old.startMs), durationMs: original.durationMs });
    }
    if (added) { const order = new Map(was.items.map((item, index) => [item.id, index])); track.items.sort((a, b) => (order.get(a.id) ?? was.items.length) - (order.get(b.id) ?? was.items.length)); }
  }
}
