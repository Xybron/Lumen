import { createHash } from 'node:crypto';
import { remoteAreaOf } from '../../../shared/remote-control.js';
import type { RemoteArea, RemoteSlide } from '../../../shared/remote-control.js';
import type { Content, Item, Playlist } from '../schema.js';

/** One note, one of a presentation's own groups, or a whole presentation without groups. */
export interface SlideGroup { id: string; title: string; rows: RemoteSlide[]; /** Without headings. */ count: number }
/** A channel phones can control, with its slides the way the desktop groups them. Scripture and Lyrics have
 * no slides here: what they show is in the worship library. */
export interface Deck {
  id: string; name: string; kind: string; area: RemoteArea; order: number;
  playlistId: string; items: readonly Item[];
  groups: SlideGroup[];
  /** Every slide that can go live, by id. Not the headings, and not notes without words: those aren't published yet. */
  places: Map<string, { group: SlideGroup; at: number }>;
  /** Changes when something in `groups` does. */
  list: string;
}

/** A short name for a long text, that says nothing about it. */
export const digest = (text: string) => createHash('sha256').update(text).digest('base64url').slice(0, 12);

export const slideTitle = (item: Item, at?: number) => item.title || (item.type === 'section' ? 'Section' : at ? `Slide ${at}` : 'Untitled slide');
/** The words on a slide below its title, as the screens draw them. */
export function slideText(item: Item): string {
  if (item.type === 'lyrics' && item.stanzas?.length) return item.stanzas.map(stanza => stanza.lines).join('\n\n');
  return item.type === 'announcement' && item.subtitle ? [item.subtitle, item.body].filter(Boolean).join('\n') : item.body;
}

type Place = { id: string; title: string } | null;
/** Notes: one group a note, as frontend/src/lib/notes-slides.ts has them. A slide whose note is gone is a note of its own. */
function placeInNotes(items: readonly Item[]): (item: Item) => Place {
  const roots = new Map(items.filter(item => item.type === 'notes' && !item.notesSourceId).map(item => [item.id, item]));
  return item => {
    if (item.type !== 'notes' || !item.body.trim()) return null;
    const root = roots.get(item.notesSourceId ?? '') ?? item;
    return { id: root.id, title: root.title || 'Untitled notes' };
  };
}
/** Slides: the presentation's own groups, and one with the channel's name for what is in none. */
function placeInSlides(playlist: Playlist, channel: { id: string; name: string }): (item: Item) => Place {
  const named = new Map((playlist.groups ?? []).map(group => [group.id, group])), titles = new Map<string, string>();
  const title = (id: string): string => {
    const { name, parentId } = named.get(id)!;
    if (!titles.has(id)) titles.set(id, parentId ? `${title(parentId)} · ${name}` : name);
    return titles.get(id)!;
  };
  return ({ groupId }) => groupId && named.has(groupId) ? { id: groupId, title: title(groupId) } : { id: channel.id, title: channel.name };
}

function slides(items: readonly Item[], place: (item: Item) => Place): Pick<Deck, 'groups' | 'places'> {
  const groups = new Map<string, SlideGroup>(), places: Deck['places'] = new Map();
  for (const item of items) {
    const found = place(item);
    if (!found) continue;
    let group = groups.get(found.id);
    if (!group) groups.set(found.id, group = { ...found, rows: [], count: 0 });
    const heading = item.type === 'section', at = heading ? group.count : ++group.count;
    if (!heading) places.set(item.id, { group, at });
    group.rows.push({ id: item.id, title: slideTitle(item, at), text: [slideText(item), item.reference].filter(Boolean).join('\n'), ...(heading && { heading }) });
  }
  return { groups: [...groups.values()].filter(group => group.count), places };
}

/** The channels phones can control, in the desktop's order. A kind without an area is left out. */
export function decksOf(content: Content): Map<string, Deck> {
  const playlists = new Map(content.playlists.map(playlist => [playlist.id, playlist])), decks = new Map<string, Deck>();
  content.channels.forEach(({ id, name, kind, playlistId }, order) => {
    const area = remoteAreaOf(kind);
    if (!area) return;
    const playlist = area === 'notes' || area === 'slides' ? playlists.get(playlistId) : undefined, items = playlist?.items ?? [];
    const found = !playlist ? slides([], () => null) : area === 'notes' ? slides(items, placeInNotes(items)) : slides(items, placeInSlides(playlist, { id, name }));
    // A new note is added at the end.
    if (area === 'notes') found.groups.reverse();
    decks.set(id, { id, name, kind, area, order, playlistId, items, ...found, list: playlist ? digest(JSON.stringify(found.groups)) : '' });
  });
  return decks;
}
