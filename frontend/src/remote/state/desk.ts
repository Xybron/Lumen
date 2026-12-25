import { computed, inject, onScopeDispose, provide, ref, shallowRef, watch, type InjectionKey } from 'vue';
import { REMOTE_AREAS, remoteTargetOf, type RemoteAction, type RemoteArea, type RemoteChannel, type RemoteHolder } from '../../../../shared/remote-control.js';
import type { RemoteClient, RemoteOutcome } from '../types';
import { refusal, settled, words } from '../words';
import { createAnswers } from './answers';
import { keep } from './kept';
import { createLayers } from './layers';
import { freshChannel, type ChannelState } from './lists';
import { createLocks, REST_TAKE } from './locks';
import { createNotices } from './notices';
import { createStatus } from './status';
import { useViewport } from './viewport';

export type How = 'cut' | 'fade';
export const FADES = [300, 500, 1000, 2000];
export interface Tap {
  /** Which button waits. */
  button: string; area: RemoteArea; action: RemoteAction;
  /** How long the buttons rest afterwards, because their labels change. */
  rest: number;
  /** What screen readers hear once it happened. */
  done(): string;
  /** Runs when the station says it happened, even if that takes a while. */
  ok?(): void;
}

/** What all screens share: which area is open, who has it, sending taps and saying what became of them. */
export function createDesk(client: RemoteClient) {
  const settings = keep('local', 'lumen-remote', { tab: null as RemoteArea | null, tiles: 'large' as 'large' | 'small', fade: 500 });
  if (!FADES.includes(settings.fade)) settings.fade = 500;
  // The first letters of a link name its station, which has scenes and songs of its own. The secret comes later.
  const place = keep('session', `lumen-remote-place ${location.hash.slice(1, 12)}`, { tab: null as RemoteArea | null, beside: null as RemoteArea | null, preview: null as string | null, channels: {} as Partial<Record<RemoteArea, string>>, open: {} as Record<string, ChannelState> });
  /** The one thing screen readers are told by themselves. The number makes the same words count again. */
  const said = shallowRef({ text: '', n: 0 }), say = (text: string) => { said.value = { text, n: said.value.n + 1 }; };
  const locks = createLocks(), notices = createNotices(say), view = useViewport(), turns = new Map<string, number>();
  const layers = createLayers(window, () => notices.add({ key: 'leaving', text: words.leaving, ms: 3000 }));

  const answers = createAnswers(client), scrolls = new Map<string, { top: number; live: string; width: number }>(), sheets = ref(0);
  /** The button that was used last. Safari doesn't focus it, and a sheet gives the focus back to it. */
  const pressed = shallowRef<HTMLElement | null>(null);

  const channels = computed(() => (Object.entries(client.sections).filter(([name, value]) => name.startsWith('channel:') && value).map(([, value]) => value) as RemoteChannel[]).sort((a, b) => a.order - b.order));
  /** Shared with this phone, and there is something to control in it. */
  const areas = computed(() => REMOTE_AREAS.filter(area => client.sections.link?.areas.includes(area) && (area === 'scenes' || area === 'audio' || channels.value.some(channel => channel.area === area))));
  const tab = computed(() => [place.tab, settings.tab].find(area => area && areas.value.includes(area)) ?? areas.value[0] ?? null);
  /** With two panes, Scenes stay on the left and the tabs choose the right one. */
  const panes = computed(() => {
    const others = areas.value.filter(area => area !== 'scenes');
    if (view.layout.value !== 'wide' || !others.length || others.length === areas.value.length) return tab.value ? [tab.value] : [];
    return ['scenes' as const, others.find(area => area === place.beside) ?? others[0]];
  });
  const ready = computed(() => client.sections.ready?.ok !== false);
  const status = createStatus(client), { away } = status;
  /** Someone else who has this area now. */
  const holder = (area: RemoteArea): RemoteHolder | null => { const hold = client.sections[`hold:${area}`]; return hold && hold.phone !== client.me?.id ? hold : null; };
  /** Buttons that change something live are off. The reason is always on screen: the header, the notice or the picture. */
  const off = (area: RemoteArea) => away.value || !!holder(area);

  // One tap goes live, on one page, until something happens that nobody could have meant.
  const taps = ref<RemoteArea | null>(null), how = ref<How>('fade'), hidden = () => { if (document.hidden) taps.value = null; };
  watch(() => !!taps.value && (away.value || client.asleep || !ready.value || !!holder(taps.value) || !panes.value.includes(taps.value)), stop => { if (stop) taps.value = null; }, { flush: 'sync' });
  document.addEventListener('visibilitychange', hidden);
  onScopeDispose(() => { document.removeEventListener('visibilitychange', hidden); layers.dispose(); notices.clear(); });

  function open(area: RemoteArea) {
    place.tab = settings.tab = area; taps.value = null;
    if (area !== 'scenes') place.beside = area;
  }
  watch(areas, (now, before) => {
    if (client.stage.at !== 'in' || !before.length) return;
    const added = now.filter(area => !before.includes(area)), gone = before.filter(area => !now.includes(area));
    if (added.length) notices.add({ key: 'added', text: words.canUse(added), ms: 6000 });
    if (!gone.length) return;
    for (const area of gone) notices.drop(`hold:${area}`);
    // Still shared, but without a channel.
    const deleted = gone.every(area => client.sections.link?.areas.includes(area));
    if (now.length) notices.add({ key: 'gone', text: deleted ? words.deleted(gone) : words.turnedOff(gone), ms: 8000 });
    locks.rest('*', 500); // Another page may be under the finger now.
  });
  // So may another channel, when the one that was open is deleted.
  watch(channels, (now, before) => { if (before.some(({ id }) => !now.some(channel => channel.id === id))) locks.rest('*', 500); }, { flush: 'sync' });

  // Someone took an area this phone had: say so at once, on whatever page is open. A card that says who has it follows them.
  for (const area of REMOTE_AREAS) watch(() => client.sections[`hold:${area}`], (hold, before) => {
    const me = client.me?.id, key = `hold:${area}`, card = notices.shown.find(notice => notice.key === `held:${area}`);
    if (!hold || hold.phone === me) { notices.drop(key); notices.drop(`held:${area}`); }
    else if (before && before.phone === me || notices.has(key)) notices.add({ key, area, text: words.took(hold.name, area), close: true, action: { label: words.takeBack, run: () => takeOver(area) } });
    else if (card && card.text !== words.isOn(hold.name, area)) held(area, card.area!, words.isOn(hold.name, area));
  });
  /** Who has it, and the way to get it. `on` is the page it belongs to. */
  const held = (area: RemoteArea, on: RemoteArea, text: string) => notices.add({ key: `held:${area}`, area: on, text, ms: 8000, action: { label: words.takeOver, run: () => takeOver(area) } });
  async function takeOver(area: RemoteArea) {
    const outcome = await locks.run(`hold:${area}`, 'take', () => client.takeOver(area), () => 0);
    if (!outcome) return;
    if (outcome.ok) { notices.drop(`held:${area}`); locks.rest('*', 500); } // A double tap must not reach what is below.
    else tell(outcome, { do: 'hold', area, take: true }, area, `hold:${area}`);
  }

  function tell(outcome: Extract<RemoteOutcome, { ok: false }>, action: RemoteAction, area: RemoteArea, group: string) {
    const text = refusal(outcome, action, area, client.pictures.state === 'on'), at = 'area' in outcome && outcome.area || area;
    if (outcome.why === 'held') {
      notices.drop(`hold:${at}`); // The same news again: one card is enough.
      held(at, area, text);
    }
    else if (outcome.why === 'unknown') notices.add({ key: `tap:${group}`, area, text, action: { label: words.ok, run: () => notices.drop(`tap:${group}`) } });
    else notices.add({ key: `tap:${group}`, area, text, ms: 6000 });
  }
  /** Sends one tap. A press that doesn't count, because the last one isn't answered yet, does nothing. */
  async function live({ button, area, action, rest, done, ok }: Tap) {
    const group = remoteTargetOf(action), turn = (turns.get(group) ?? 0) + 1, happened = () => { ok?.(); say(done()); navigator.vibrate?.(12); };
    const outcome = await locks.run(group, button, () => { turns.set(group, turn); return client.act(action); }, answer => answer.ok ? rest : Math.min(rest, REST_TAKE));
    if (!outcome || client.stage.at !== 'in') return; // Whoever isn't in any more reads why on the page that is there now.
    if (outcome.ok) { notices.drop(`tap:${group}`); notices.drop(`held:${area}`); happened(); return; }
    navigator.vibrate?.([12, 60, 12]);
    tell(outcome, action, area, group);
    if (outcome.why === 'offline') turns.set(group, turn - 1); // It never went out, so what became of the one before still matters.
    if (outcome.why !== 'unknown') return;
    const later = await outcome.later;
    if (turns.get(group) !== turn) return; // A newer tap has its own answer.
    if (later.ok) { happened(); locks.rest(group, rest); }
    notices.add({ key: `tap:${group}`, area, text: settled(action, later.ok), ms: 6000 });
  }
  // What the page shows by itself is heard as well, once: the connection, a pause, and who has the page.
  const nothing = `${words.nothing.title} ${words.nothing.text}`;
  watch(() => client.stage.at !== 'in' || !client.sections.link ? null : !ready.value ? `${words.paused.title} ${client.sections.ready?.message || words.paused.text}` : !panes.value.length ? nothing
    : [client.connection === 'reconnecting' && words.reconnecting, status.line.value, status.cutOff.value && words.cutOff].filter(Boolean).join(' '), (now, before) => {
    if (now === null) notices.clear(); else say(now || (before === nothing ? words.canUse(areas.value) : words.connected));
  });
  watch(() => panes.value.map(area => { const by = holder(area); return by && !notices.has(`hold:${area}`) ? words.isOn(by.name, area) : ''; }), (now, before) => {
    const text = now.filter(one => one && !before.includes(one)).join(' ');
    if (text && text !== said.value.text) say(text); // The answer to a tap may have said it already.
  });
  return { client, settings, place, view, locks, notices, layers, said, answers, scrolls, sheets, pressed, channels, areas, tab, panes, ready, status, away, holder, off, taps, how, open, takeOver, live,
    channelState(id: string): ChannelState { place.open[id] = { ...freshChannel(), ...place.open[id] }; return place.open[id]; } };
}
export type Desk = ReturnType<typeof createDesk>;

const KEY: InjectionKey<Desk> = Symbol('desk');
export const provideDesk = (desk: Desk) => provide(KEY, desk);
export const useDesk = () => inject(KEY)!;
