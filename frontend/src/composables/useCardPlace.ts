import { computed, onScopeDispose, ref, shallowRef, watch, type Ref, type WatchSource } from 'vue';
import { useEventListener, useIntervalFn } from '@vueuse/core';
import { useRoute } from 'vue-router';
import { fillsScreen, LIVE_CONTROLS, placeCards } from '@/lib/remote/card-place';
import { workspaceDockElement, workspaceDockTarget } from './useWorkspaceDock';

/** Above whatever is in front. A fullscreen element hides the rest of the page, and a dialog keeps the keyboard to itself. */
export function useFront() {
  const full = shallowRef(fillsScreen());
  useEventListener(document, 'fullscreenchange', () => { full.value = fillsScreen(); });
  const target = computed(() => {
    const dock = workspaceDockTarget.value;
    return full.value ?? (dock instanceof HTMLElement && dock.style.display !== 'none' ? dock : document.body);
  });
  return { full, target };
}

/** The pile that can't wait, where it is now. Every other pile goes where it leaves room. */
const urgent = shallowRef<{ pile: HTMLElement }>();

/** Where a pile of cards goes, and how many of them have room there. `all` counts those that are not in it as well. */
export function useCardPlace(pile: Ref<HTMLElement | undefined>, { cards, card, all, front: { full, target }, first = false }: {
  cards: WatchSource; card: string; all: () => number; front: ReturnType<typeof useFront>; /** It is the one that can't wait. */ first?: boolean }) {
  const route = useRoute();
  /** From below on the page where toasts come from above. It has no toolbar, and nothing that is live. */
  const low = computed(() => route.name === 'settings' && !full.value), place = ref({ at: 0, count: 3 });
  /** Under the header, whatever its height: the buttons there start the stream and the recording. Cards without room wait unseen. */
  function measure() {
    if (!pile.value) return;
    const frame = full.value ?? document.querySelector('.application-workspace'), { left, right } = pile.value.getBoundingClientRect();
    const under = Math.max(0, frame?.querySelector('header')?.getBoundingClientRect().bottom ?? 0) + 12, from = low.value ? 20 : under, to = innerHeight - (low.value ? under : 12);
    const dock = full.value ? null : workspaceDockElement.value, before = first ? undefined : urgent.value?.pile;
    const free = [...frame?.querySelectorAll(LIVE_CONTROLS) ?? [], ...dock ? [dock] : [], ...before ? [before] : []].map(item => item.getBoundingClientRect())
      .filter(box => box.width && box.right > left && box.left < right).map(({ top, bottom }) => low.value ? { top: innerHeight - bottom, bottom: innerHeight - top } : { top, bottom })
      .filter(box => box.bottom > from && box.top < to);
    const next = placeCards({ from, to, free, heights: [...pile.value.querySelectorAll<HTMLElement>(card)].map(item => item.offsetHeight), all: all(), more: matchMedia('(pointer: coarse)').matches ? 44 : 34, together: first,
      // Without any room they wait for the ones that can't.
      least: before ? 0 : 1 });
    if (next.at !== place.value.at || next.count !== place.value.count) place.value = next;
  }
  watch([cards, target, low, ...first ? [] : [urgent]], measure, { flush: 'post' });
  useEventListener(window, 'resize', measure);
  // The page under it loads, and notices come and go above it.
  const looking = useIntervalFn(measure, 500, { immediate: false });
  watch(pile, any => { if (any) looking.resume(); else looking.pause(); }, { immediate: true });
  if (first) {
    watch([pile, place], () => { urgent.value = pile.value && { pile: pile.value }; }, { flush: 'post' });
    onScopeDispose(() => { urgent.value = undefined; });
  }
  return { low, place };
}
