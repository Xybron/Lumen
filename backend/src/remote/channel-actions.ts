import { nextNotesSlideIndex } from '../../../shared/notes-navigation.js';
import type { RemoteAction } from '../../../shared/remote-control.js';
import type { WorshipCommand } from '../../../shared/worship.js';
import { ProductionError } from '../production-store.js';
import type { ActionDesk } from './actions.js';
import type { Deck } from './decks.js';
import { cueKey } from './live.js';
import { Refused } from './refused.js';
import type { RemoteVisitor } from './types.js';

type ChannelAction = Extract<RemoteAction, { do: 'show' | 'step' | 'hide' }>;

/** A tap is well within this here, unless something is wrong with the connection. */
const USUAL_MS = 1000;

/** Show, step and hide. Called right after the check, and nothing here is awaited. Everything that can
 * refuse comes before the first change, because sending also turns off automatic listening. */
export function performOnChannel(desk: ActionDesk, { phone }: RemoteVisitor, action: ChannelAction, at: number, deck: Deck, check: () => void) {
  const { targets } = desk, { live, hidden } = desk.shown(deck), target = `channel:${deck.id}`, blank = `hidden:${deck.id}`, hiding = action.do === 'hide' && action.hidden;
  // Hiding is sent again too, because it also stops automatic listening. Words that are already
  // there are not: sending them again would play their entrance again.
  if (action.do === 'hide' && (!live || !action.hidden && !hidden)) return;
  // What someone else did after this tap was made is newer. Their Blank always counts. What they showed counts when the tap was
  // long on its way: at about the same moment a pick is a clear instruction. And whoever wants words gone gets that.
  const item = action.do !== 'show' ? '' : action.item.kind === 'slide' ? action.item.id : cueKey(action.item);
  if (!hiding && (targets.overtaken(blank, 'false', phone, at) || desk.clock() - at > USUAL_MS && targets.overtaken(target, item, phone, at))) throw new Refused('changed');
  if (action.do === 'step') {
    if (!live) throw new Refused('gone');
    if (live.key !== action.from && !targets.own(target, live.key, phone)) throw new Refused('changed');
    if (live.speech) throw new Refused('gone');
  }
  const key = deck.area === 'scripture' || deck.area === 'lyrics' ? sendWords(desk, action, deck, check) : sendSlide(desk, action, deck, live?.key, !!live?.speech);
  // Hiding is no answer to what is live: someone may have changed that before this phone saw it.
  if (action.do !== 'hide') targets.did(target, key, phone);
  targets.did(blank, `${hiding}`, phone);
}

function sendWords({ options: { worship } }: ActionDesk, action: ChannelAction, deck: Deck, check: () => void): string {
  if (action.do === 'show' && action.item.kind !== deck.area) throw new Refused('gone');
  const command: WorshipCommand = action.do === 'hide' ? { type: 'blank', value: action.hidden } : action.do === 'step' ? { type: 'step', direction: action.by }
    : { type: 'take', selection: action.item as Exclude<typeof action.item, { kind: 'slide' }> };
  try { return cueKey(worship.mobile.command(deck.id, worship.library.workspace(deck.id).revision, command, check).live!.selection); }
  catch (error) {
    // The verse, song or part isn't there, or the text ends here. The library throws before it changes anything.
    if (error instanceof ProductionError && [404, 409].includes(error.status)) throw new Refused('gone');
    throw error;
  }
}

function sendSlide({ options: { relay } }: ActionDesk, action: ChannelAction, deck: Deck, live: string | undefined, speech: boolean): string {
  const send = (t: 'state' | 'mobile-channel-state', payload: Record<string, unknown>) => {
    if (!relay.injectRemote({ t, channel: deck.id, payload })) throw new Refused('error', 'Lumen couldn’t show this. Try again.');
  };
  // The same as a timer sends (timers.ts), so every window and screen already knows it.
  const slide = (index: number) => ({ channelId: deck.id, playlistId: deck.playlistId, index, itemId: deck.items[index].id, mode: 'manual', playing: false,
    blanked: false, startedAt: null, elapsedMs: 0, durationMs: deck.items[index].durationMs, listeningManual: true });
  if (action.do === 'hide') {
    // Before anything was sent the first slide is live, and screens ignore half a state.
    const payload = { ...(relay.getChannelSnapshot?.(deck.id) ?? slide(0)), blanked: action.hidden, listeningManual: true };
    send('state', payload);
    // Windows take speech from the state itself. The other message is for a slide in their list.
    if (!speech) send('mobile-channel-state', payload);
    return live!;
  }
  const index = action.do === 'step' ? nextSlide(deck, live!, action.by) : deck.items.findIndex(({ id }) => action.item.kind === 'slide' && id === action.item.id && deck.places.has(id));
  if (index === null || !deck.items[index]) throw new Refused('gone');
  const payload = slide(index);
  send('state', payload); send('mobile-channel-state', payload);
  return payload.itemId;
}

/** Like the desktop: within one note, and over headings. */
function nextSlide({ area, items }: Deck, live: string, by: 1 | -1): number | null {
  const from = items.findIndex(({ id }) => id === live);
  if (area === 'notes') return nextNotesSlideIndex(items, from, by);
  let at = from + by;
  while (items[at]?.type === 'section') at += by;
  return at;
}
