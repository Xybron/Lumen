import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue';
import type { Channel } from './channel';
import { REST_SEND } from './locks';

/** Every page of a list opens where it was left, or where something is live. It moves along with what
 * is live, but never under a finger that is choosing. */
export function useListPlace({ desk, channel, group, state, lists, seen, liveKey, taps, still }: Channel, scroller: () => HTMLElement) {
  const { scrolls } = desk, key = () => `${channel.value.id} ${lists.name.value}`, searching = () => lists.name.value.startsWith('search');
  let box: HTMLElement;
  const smooth: ScrollBehavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const row = (which: 'live' | 'picked') => searching() ? null : box.querySelector<HTMLElement>(`[data-${which}]`);
  /** The row comes to the top, and its heading with it when it is the first one below that. */
  function show(row: HTMLElement | null, behavior: ScrollBehavior) {
    const first = row?.closest('li')!.previousElementSibling?.querySelector<HTMLElement>('.heading') ?? row;
    box.scrollTo({ top: first ? first.offsetTop - 8 : 0, behavior });
  }
  function open() {
    const kept = scrolls.get(key());
    if (kept?.width === box.clientWidth && (searching() || kept.live === liveKey.value)) box.scrollTop = kept.top;
    else show(desk.view.layout.value === 'small' ? null : row('live') ?? row('picked'), 'auto'); // There the list has its card in it, and that says what is live.
  }
  /** While taps go live the list jumps, and a finger that is on its way meant a row that was there a moment ago. */
  function go(row: HTMLElement | null) { if (taps.value) desk.locks.rest(group, REST_SEND); show(row, taps.value ? 'auto' : smooth); }
  /** Something else went live. Whoever reads results, or another chapter, stays there. */
  function follow() { const now = row('live'); if (now) go(now); }
  let width = 0, top: { row: HTMLElement; by: number } | null = null;
  function keep() {
    if (box.clientWidth !== width) return; // The phone was turned, and `turned` is on its way.
    scrolls.set(key(), { top: box.scrollTop, live: liveKey.value, width });
    const row = [...box.querySelectorAll('li')].find(li => li.offsetTop + li.offsetHeight > box.scrollTop + 4);
    top = row ? { row, by: (box.scrollTop - row.offsetTop) / row.offsetHeight } : null;
  }
  /** Every row has another height then. What was at the top of the list comes back there. */
  const turned = new ResizeObserver(() => {
    if (box.clientWidth === width) return;
    width = box.clientWidth; if (top?.row.isConnected) box.scrollTop = top.row.offsetTop + top.by * top.row.offsetHeight;
  });
  onMounted(() => {
    box = scroller(); width = box.clientWidth; turned.observe(box); const down = () => still.down(), up = () => still.up();
    box.addEventListener('scroll', keep, { passive: true });
    for (const [name, done] of [['pointerdown', down], ['pointerup', up], ['pointercancel', up]] as const) box.addEventListener(name, done, { passive: true });
    // Other words, other results: they are read from the top.
    watch(() => state.text, () => { if (searching()) { scrolls.delete(key()); box.scrollTop = 0; } }, { flush: 'post' });
    watch([lists.name, () => lists.rows.value.length > 0], open, { flush: 'post', immediate: true });
    watch(() => seen.value?.key, () => { const soon = () => void nextTick(follow); if (taps.value) still.later(soon); else soon(); });
    // All words of what was just picked are in view. One verse more or less moves nothing: the finger is still on the button.
    watch(() => state.hand, now => { if (now && !now.stretched) void nextTick(() => {
      const picked = box.querySelector<HTMLElement>('[data-picked]');
      if (picked) picked.scrollIntoView({ block: picked.offsetHeight > box.clientHeight ? 'start' : 'nearest', behavior: smooth });
    }); });
  });
  // A list that is gone still reports a scroll, from the top.
  onBeforeUnmount(() => { keep(); box.removeEventListener('scroll', keep); turned.disconnect(); });
  return { find: () => void nextTick(() => go(row('live') ?? row('picked'))) };
}
