import type { ClipFormat, ClipScriptureQuote, ClipTimeline, ClipTimelineItem } from '../../../shared/clips';
import { captionTrack } from './clip-captions';
import { endOf, makeItem, makeTrack, MIN_ITEM_MS, timelineDuration } from './clip-timeline';
import { clipRoom } from './clip-text-edit';

/** A quote found in one recording, and where the cut plays it. */
export interface PlacedQuote { quote: ClipScriptureQuote & { recordingId: string }; startMs: number; endMs: number }

const LABEL_COLOUR = '#ddfb73', VERSE_COLOUR = '#f6efd9', CARD = '#111214cc';
/** Where a card sits in each frame: under the hook, clear of the captions. */
const BOXES: Record<ClipFormat, Pick<ClipTimelineItem, 'x' | 'y' | 'width' | 'height' | 'fontSize'>> = {
  '9:16': { x: .09, y: .27, width: .82, height: .26, fontSize: 34 },
  '1:1': { x: .08, y: .1, width: .84, height: .32, fontSize: 32 },
  '16:9': { x: .06, y: .1, width: .44, height: .42, fontSize: 30 },
};
/** Where the platforms' buttons and labels leave the picture clear, top to bottom. */
const SAFE: Record<ClipFormat, [number, number]> = { '9:16': [.1, .8], '1:1': [.05, .95], '16:9': [.05, .95] };
const round = (value: number) => Math.round(value * 1000) / 1000;
/**
 * The card's box: its usual place, or the free band nearest it between the
 * other words on screen while it shows (the hook, captions, titles).
 */
function cardBox(timeline: ClipTimeline, format: ClipFormat, startMs: number, endMs: number) {
  const box = { ...BOXES[format] }, [top, bottom] = SAFE[format], gap = .02;
  const busy = timeline.tracks.flatMap(track => track.kind === 'text' && !track.hidden ? track.items : [])
    .filter(item => !isScriptureCard(item) && (item.captions || item.text.trim()) && item.startMs < endMs && endOf(item) > startMs)
    .map(item => [item.y - gap, item.y + item.height + gap] as const).sort((a, b) => a[0] - b[0]);
  const bands: [number, number][] = [];
  let from = top;
  for (const [a, b] of busy) { if (Math.min(a, bottom) > from) bands.push([from, Math.min(a, bottom)]); from = Math.max(from, b); }
  if (bottom > from) bands.push([from, bottom]);
  const place = ([a, b]: [number, number]) => { const height = Math.min(box.height, b - a); return { height, y: Math.min(Math.max(box.y, a), b - height) }; };
  const best = bands.filter(([a, b]) => b - a >= box.height * 2 / 3).map(place).sort((p, q) => Math.abs(p.y - box.y) - Math.abs(q.y - box.y))[0];
  return best ? { ...box, y: round(best.y), height: round(best.height) } : box;
}
/** Long enough to read: about two and a half words a second, and never under four seconds. */
const readMs = (text: string) => Math.max(4000, text.split(/\s+/).filter(Boolean).length / 2.5 * 1000);
/** Most of a quote must be heard for its card to make sense. */
const HEARD = .6;

/** Every verse card: a text item with a reference label. */
export const isScriptureCard = (item: ClipTimelineItem) => item.kind === 'text' && !!item.label;
export const scriptureCards = (timeline: ClipTimeline) => timeline.tracks.flatMap(track => track.kind === 'text' ? track.items.filter(isScriptureCard) : []);
export const cardReference = (item: ClipTimelineItem) => item.label?.text.split(' · ')[0] ?? item.name;
export const cardVersion = (item: ClipTimelineItem) => item.label?.text.split(' · ')[1] ?? '';

/** Where the cut plays each quote, if it plays most of it. */
export function placeQuotes(timeline: ClipTimeline, quotes: readonly PlacedQuote['quote'][]): PlacedQuote[] {
  const main = timeline.tracks[0]?.items.filter(item => item.kind === 'video' && item.source?.kind === 'recording') ?? [];
  return quotes.flatMap(quote => {
    let startMs = Infinity, endMs = -Infinity, heard = 0;
    for (const item of main) {
      if (item.source!.id !== quote.recordingId) continue;
      const from = Math.max(quote.startMs, item.inMs), to = Math.min(quote.endMs, item.inMs + item.durationMs);
      if (to <= from) continue;
      heard += to - from;
      startMs = Math.min(startMs, item.startMs + from - item.inMs); endMs = Math.max(endMs, item.startMs + to - item.inMs);
    }
    return heard >= (quote.endMs - quote.startMs) * HEARD ? [{ quote, startMs: Math.round(startMs), endMs: Math.round(endMs) }] : [];
  }).sort((a, b) => a.startMs - b.startMs);
}
/** A card already shows this quote: one for the same verse over the same moment. */
export const hasCard = (timeline: ClipTimeline, placed: PlacedQuote) =>
  scriptureCards(timeline).some(item => cardReference(item) === placed.quote.reference && item.startMs < placed.endMs + 2000 && endOf(item) > placed.startMs - 2000);

/**
 * Adds a card for a quote: the verse in serif on a dark card under its
 * reference, from when it is said for as long as it takes to read. It goes
 * on a track of cards with room at that moment, or a new one under the
 * captions. Returns its id, or null when the project has no room.
 */
export function addScriptureCard(timeline: ClipTimeline, placed: PlacedQuote, format: ClipFormat): string | null {
  const end = timelineDuration(timeline), startMs = Math.min(placed.startMs, Math.max(0, end - MIN_ITEM_MS));
  const durationMs = Math.max(MIN_ITEM_MS, Math.min(end - startMs, Math.max(placed.endMs - placed.startMs, readMs(placed.quote.text))));
  if (clipRoom(timeline) < 1 || end - startMs < MIN_ITEM_MS) return null;
  const card = Object.assign(makeItem('text', placed.quote.reference, durationMs), cardBox(timeline, format, startMs, startMs + durationMs), {
    startMs, text: placed.quote.text, font: 'serif' as const, fontWeight: 600, color: VERSE_COLOUR, background: CARD, align: 'left' as const,
    label: { text: `${placed.quote.reference} · ${placed.quote.version}`, color: LABEL_COLOUR },
  });
  // Cards keep to tracks of their own: a hook or title beside them could later grow over them.
  const captions = captionTrack(timeline), free = timeline.tracks.find(track => track.kind === 'text' && track !== captions && !track.locked && !track.hidden
    && track.items.every(item => isScriptureCard(item) && (endOf(item) <= startMs || item.startMs >= startMs + durationMs)));
  if (free) { free.items.push(card); free.items.sort((a, b) => a.startMs - b.startMs); return card.id; }
  if (timeline.tracks.length >= 12) return null;
  const track = makeTrack('text', 'Scripture'), at = captions ? timeline.tracks.indexOf(captions) : timeline.tracks.length;
  track.items.push(card);
  timeline.tracks.splice(at, 0, track);
  return card.id;
}
/** Takes a card off, and its track too when it was the card's own. */
export function removeScriptureCard(timeline: ClipTimeline, id: string) {
  const track = timeline.tracks.find(value => value.items.some(item => item.id === id));
  if (!track) return false;
  track.items = track.items.filter(item => item.id !== id);
  if (!track.items.length && track.name === 'Scripture') timeline.tracks = timeline.tracks.filter(value => value !== track);
  return true;
}
