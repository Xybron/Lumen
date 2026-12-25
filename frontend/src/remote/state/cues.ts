import { keepBookTogether, shortBookName } from '../../lib/studio/scripture-book-names';
import type { RemoteAction, RemoteCue, RemoteLive, RemoteSlide } from '../../../../shared/remote-control.js';

export type CueItem = Extract<RemoteAction, { do: 'show' }>['item'];
type Verses = Extract<CueItem, { kind: 'scripture' }>;
/** Something that can go on screen. `name` is the short one, for rows and buttons. Everything that is
 * sent, marked or remembered goes by `key`, never by a place in a list. */
export interface Cue { key: string; title: string; name: string; text: string; item: CueItem; /** Made with the buttons for one verse more or less. */ stretched?: true }
/** As many verses as the station puts on one screen. */
export const MOST_VERSES = 12;

export const keyOf = (item: CueItem) => item.kind === 'scripture' ? `${item.versionId}/${item.book}/${item.chapter}/${item.verse}-${item.endVerse ?? item.verse}`
  : item.kind === 'lyrics' ? `${item.songId}/${item.sectionId}` : item.id;
export const itemOf = (live: RemoteLive | null): CueItem | null => live?.selection ?? (live?.slide ? { kind: 'slide', id: live.slide } : null);
/** All slides of a note carry the note's title. Where a title is `shared`, a slide goes by its own first line instead. */
export function slideCue({ id, title, text }: RemoteSlide, shared: boolean): Cue {
  const [first, ...rest] = text.trim().split('\n'), own = !!first && (shared || !title), name = own ? first : title || id;
  return { key: id, title: name, name, text: own ? rest.join('\n') : text, item: { kind: 'slide', id } };
}
/** What is live, as something that could be sent again. Speech can't. */
export function cueOf(live: RemoteLive | null): Cue | null {
  const item = itemOf(live);
  if (!live || !item) return null;
  if (item.kind === 'scripture') return verseCue({ title: live.title, text: live.text, selection: item });
  if (item.kind === 'slide') return slideCue({ id: item.id, title: live.title, text: live.text }, !!live.place && live.place.of > 1 && live.place.title === live.title);
  const name = live.reference || live.title;
  return { key: keyOf(item), title: name, name, text: live.text, item };
}

/** “1 Samuel 3:16” as “1 Sam 3:16”, never broken in two. A name it doesn't know stays as it is. */
export function shortTitle(title: string) {
  const parts = title.match(/^(.+?)\s+(\d+(?::.*)?)$/u);
  return parts ? `${shortBookName(parts[1])} ${parts[2]}`.replace(/ /g, '\u00a0') : title;
}
export const verseCue = (cue: RemoteCue): Cue => ({ key: keyOf(cue.selection), title: keepBookTogether(cue.title), name: shortTitle(cue.title), text: cue.text, item: cue.selection });

const last = (item: Verses) => item.endVerse ?? item.verse;
const together = (a: CueItem, b: CueItem): [Verses, Verses] | null => a.kind === 'scripture' && b.kind === 'scripture' && a.versionId === b.versionId && a.book === b.book && a.chapter === b.chapter ? [a, b] : null;
/** Verses of the same chapter, in the same translation, that share at least one. */
export const overlap = (a: CueItem, b: CueItem) => { const both = together(a, b); return !!both && both[0].verse <= last(both[1]) && both[1].verse <= last(both[0]); };
/** All of `item` is on screen while `live` is. */
export const within = (item: CueItem, live: CueItem) => { const both = together(item, live); return both ? both[0].verse >= both[1].verse && last(both[0]) <= last(both[1]) : keyOf(item) === keyOf(live); };

/** Several verses as one passage, written the way the station writes them. */
export function passage(cues: RemoteCue[]): Cue {
  if (cues.length === 1) return verseCue(cues[0]);
  const items = cues.map(cue => cue.selection as Verses), first = items[0], end = last(items.at(-1)!);
  return verseCue({
    title: `${cues[0].title.replace(/:.*$/, '')}:${first.verse}–${end}`, selection: { ...first, endVerse: end },
    text: cues.map((cue, at) => `${items[at].verse}${items[at].endVerse ? `–${items[at].endVerse}` : ''} ${cue.text}`).join('\n\n'),
  });
}
/** The passage with one verse more or one less, or null when there is no such thing. */
export function stretch(chapter: RemoteCue[], item: CueItem, by: 1 | -1): Cue | null {
  if (item.kind !== 'scripture') return null;
  const inside = chapter.filter(cue => overlap(cue.selection, item)), at = chapter.indexOf(inside.at(-1)!);
  if (!inside.length || by < 0 && inside.length < 2) return null;
  const next = chapter[at + 1]?.selection as Verses | undefined, verses = by < 0 ? inside.slice(0, -1) : next && last(next) - (inside[0].selection as Verses).verse < MOST_VERSES ? [...inside, chapter[at + 1]] : null;
  return verses && { ...passage(verses), stretched: true };
}
/** The verse after these, in the same chapter. */
export const verseAfter = (chapter: RemoteCue[], item: CueItem) => item.kind === 'scripture' ? chapter.find(cue => (cue.selection as Verses).verse > last(item)) ?? null : null;
