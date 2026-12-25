import { computed, onScopeDispose, ref, shallowRef, watch, type ComputedRef } from 'vue';
import type { RemoteChannel } from '../../../../shared/remote-control.js';
import { words } from '../words';
import { cueOf, itemOf, keyOf, type Cue } from './cues';
import { useDesk } from './desk';
import { REST_SEND, REST_TAKE } from './locks';
import { useLyrics } from './lyrics';
import { useScripture } from './scripture';
import { useSlides } from './slides';
import { createStill } from './still';

/** One channel's screen: what is picked, and the taps that send. */
export function useChannel(channel: ComputedRef<RemoteChannel>) {
  const desk = useDesk(), { id, area } = channel.value, state = desk.channelState(id), group = `channel:${id}`, still = createStill();
  /** What was live when the list last moved. It follows, but never while a finger is on the list or was just now. */
  const seen = shallowRef(channel.value.live);
  /** How much of what the person just chose is still on its way. Until then the button names something else, and nobody means that. */
  const coming = ref(0);
  async function soon<T>(answer: Promise<T>) { coming.value++; try { return await answer; } finally { coming.value--; } }
  const scripture = area === 'scripture' ? useScripture(desk, channel, state, seen, soon) : null, lyrics = area === 'lyrics' ? useLyrics(desk, channel, state, seen, soon) : null;
  const slides = scripture || lyrics ? null : useSlides(desk, channel, state, seen, soon), lists = (scripture ?? lyrics ?? slides)!;

  const live = computed(() => channel.value.live), liveKey = computed(() => { const item = itemOf(live.value); return item ? keyOf(item) : ''; });
  const taps = computed(() => desk.taps.value === area), off = computed(() => desk.off(area));
  const pick = lists.pick, onAir = computed(() => !!pick.value && pick.value.key === liveKey.value && !channel.value.hidden);
  /** What was sent is only live while people can see it. */
  const seenNow = computed(() => channel.value.onProgram && !channel.value.hidden), mark = computed(() => seenNow.value ? words.content.live : words.content.wasSent), told = (name: string) => seenNow.value ? words.isLive(name) : words.isSent(name);
  // Someone sent it while another page was open.
  if (state.hand?.key === liveKey.value) state.hand = null;
  function settle() {
    const before = pick.value?.key;
    if (live.value?.key !== seen.value?.key) lists.follow();
    // Someone else sent what was picked here: go on to the next, like after an own send.
    if (state.hand && live.value?.key !== seen.value?.key && state.hand.key === liveKey.value) state.hand = null;
    seen.value = live.value;
    // The button names another one now. A thumb that is on its way there meant the one before.
    if (pick.value?.key !== before) desk.locks.rest(group, REST_SEND);
  }
  // While an own tap is on its way, its answer moves the pick.
  watch(live, () => { if (!desk.locks.waiting(group)) still.later(settle); });
  onScopeDispose(still.dispose);

  async function tap(button: string, action: Parameters<typeof desk.live>[0]['action'], done: () => string, ok: () => void) {
    await desk.live({ button, area, action, rest: REST_SEND, done, ok() { ok(); still.now(settle); } });
    still.later(settle);
  }
  const send = (cue: Cue, button = 'send') => tap(button, { do: 'show', channel: id, item: { ...cue.item } }, () => told(cue.name), () => {
    // Something picked while this was on its way stays picked. So does this one until it is seen to be live, or the button would name what comes after the old one.
    if (taps.value || state.hand?.key === cue.key && liveKey.value === cue.key) state.hand = null;
    lists.sent();
  });
  const previous = () => tap('previous', { do: 'step', channel: id, by: -1, from: live.value!.key }, () => told(cueOf(live.value)?.name ?? ''), () => {
    // What is ready in another song stays ready.
    const { hand } = state; state.hand = null; if (!pick.value) state.hand = hand;
  });
  const hide = (hidden: boolean) => tap('hide', { do: 'hide', channel: id, hidden }, () => hidden ? words.isHidden(channel.value.name) : seenNow.value ? words.isShown(channel.value.name) : words.isSent(channel.value.name), () => {});
  /** Shows the scene this channel is in. That is a change of Program, so it belongs to Scenes. */
  const put = () => desk.live({ button: 'put', area: 'scenes', rest: Math.max(REST_TAKE, desk.settings.fade), done: () => words.isLive(channel.value.name),
    action: { do: 'program', channel: id, how: 'fade', ms: desk.settings.fade, saw: desk.client.sections.program?.run ?? '' } });
  function choose(cue: Cue) {
    if (taps.value) { if (!off.value) void send(cue, cue.key); return; }
    state.hand = cue; lists.chosen?.(cue);
  }
  /** The keyboard's own Search key gets the first result ready, or opens it, once it belongs to what was typed. */
  function enter() {
    const { text } = state; coming.value++;
    const stop = watch(lists.typing, typing => {
      if (typing) return;
      queueMicrotask(() => stop()); coming.value--;
      const row = state.text === text && !lists.problem.value ? lists.rows.value.find(item => item.kind !== 'words') : undefined;
      if (row?.kind === 'open') row.open(); else if (row?.kind === 'cue' && !taps.value) choose(row.cue);
    }, { immediate: true, flush: 'post' });
  }
  return { desk, channel, state, group, still, seen, lists, scripture, lyrics, slides, live, liveKey, mark, taps, off, coming, pick, onAir, send, previous, hide, put, choose, enter };
}
export type Channel = ReturnType<typeof useChannel>;
