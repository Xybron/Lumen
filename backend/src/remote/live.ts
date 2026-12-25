import type { RemoteLive } from '../../../shared/remote-control.js';
import type { ProductionState } from '../../../shared/production.js';
import type { CueSelection, WorshipWorkspace } from '../../../shared/worship.js';
import type { Item } from '../schema.js';
import { slideText, slideTitle, type Deck } from './decks.js';

// What is on the screens now, in the words phones use for it. `key` names what is live and nothing else:
// not a revision, a time or whether the words are hidden, because those change when nothing new went live.

/** What one channel shows. */
export interface Shown { live: RemoteLive | null; hidden: boolean }

export const cueKey = (selection: CueSelection) => selection.kind === 'lyrics' ? `${selection.songId}:${selection.sectionId}`
  : [selection.versionId, selection.book, selection.chapter, `${selection.verse}-${selection.endVerse ?? selection.verse}`].join(':');

export function shownCue({ live, blanked }: WorshipWorkspace): Shown {
  return { hidden: blanked, live: live && { key: cueKey(live.selection), title: live.title, reference: live.reference, text: live.text, selection: live.selection } };
}

/** `payload` is the channel's last state, from a window, a phone, a timer or Lumen Listen. Without one, because
 * nobody used the channel since Lumen started, the screens draw the first slide. */
export function shownSlide(deck: Deck, payload: Record<string, unknown> | null): Shown {
  const hidden = payload?.blanked === true;
  // Words from Lumen Listen, or null once they are gone.
  if (payload && 'cue' in payload) {
    const cue = payload.cue as Item | null;
    return { hidden, live: cue && { key: cue.id, title: cue.title ?? '', reference: cue.reference ?? '', text: cue.body, speech: true } };
  }
  // The screens draw what the id says. A window that sends only a position means its own list, which is this one.
  const item = (payload?.playlistId ?? deck.playlistId) !== deck.playlistId ? undefined
    : payload?.itemId ? deck.items.find(({ id }) => id === payload.itemId) : deck.items[Number(payload?.index ?? 0)];
  if (!item) return { live: null, hidden };
  // Phones open the note that is live. The first in the file is the oldest, and nobody chose it: without its place they open the newest.
  const place = deck.places.get(item.id), told = payload || deck.area !== 'notes' || place?.group === deck.groups[0] ? place : undefined;
  return { hidden, live: { key: item.id, title: slideTitle(item, place?.at), reference: item.reference, text: slideText(item), slide: item.id,
    ...(told && { place: { group: told.group.id, title: told.group.title, at: told.at, of: told.group.count } }) } };
}

/** Changes with every take, and when a timer or a channel comes in front of the scene. Empty while Program is. */
export const programRun = ({ program, programTransition, channelInsert }: Readonly<ProductionState>) =>
  [program && (programTransition?.id ?? program.id), channelInsert?.id].filter(Boolean).join(':');
