import { nextTick, onScopeDispose, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue';

/** Follow a growing transcript without restarting an animation for each word.
 * User navigation always wins; explicit Resume also works with selected phrases. */
export function useTranscriptFollow(
  element: Ref<HTMLElement | null>,
  following: Ref<boolean>,
  active: MaybeRefOrGetter<boolean>,
) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0, previousTime = 0, expectedTop: number | null = null;
  let userScrolling = false, intentTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false, detach: (() => void) | undefined;

  const bottom = (node: HTMLElement) => Math.max(0, node.scrollHeight - node.clientHeight);
  function cancelMotion() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0; previousTime = 0;
  }
  function assign(node: HTMLElement, top: number) {
    node.scrollTop = top;
    // Browsers round/clamp scrollTop. Match the observed value, not the request.
    expectedTop = node.scrollTop;
  }
  function tick(time: number) {
    frame = 0;
    const node = element.value;
    if (disposed || !node || !node.clientHeight || !following.value || !toValue(active)) return;
    const target = bottom(node), gap = target - node.scrollTop;
    if (motion.matches || Math.abs(gap) <= 2) {
      assign(node, target); previousTime = 0; return;
    }
    // Exponential easing remains continuous when fresh words change the target.
    // Clamp elapsed time so a delayed frame cannot produce a large visible jump.
    const elapsed = previousTime ? Math.min(32, Math.max(0, time - previousTime)) : 16;
    previousTime = time;
    const delta = Math.sign(gap) * Math.min(Math.abs(gap), Math.max(1, Math.abs(gap) * (1 - Math.exp(-elapsed / 85))));
    assign(node, node.scrollTop + delta);
    frame = requestAnimationFrame(tick);
  }
  function schedule(immediate = false) {
    const node = element.value;
    if (disposed || !node || !node.clientHeight || !following.value || !toValue(active)) return;
    if (immediate || motion.matches) {
      cancelMotion(); assign(node, bottom(node)); return;
    }
    if (!frame) frame = requestAnimationFrame(tick);
  }
  async function contentChanged() {
    await nextTick(); schedule();
  }
  async function resume(options: { immediate?: boolean } = {}) {
    userScrolling = false; clearTimeout(intentTimer);
    following.value = true;
    await nextTick(); schedule(options.immediate);
  }
  function pause() {
    following.value = false; userScrolling = false;
    clearTimeout(intentTimer); cancelMotion(); expectedTop = null;
  }
  function reset() {
    cancelMotion(); clearTimeout(intentTimer); userScrolling = false;
    expectedTop = null; following.value = true;
  }
  function restore(top: number, follow: boolean) {
    cancelMotion(); clearTimeout(intentTimer); userScrolling = false;
    if (element.value) assign(element.value, top);
    following.value = follow;
  }
  function finishUserScroll() {
    clearTimeout(intentTimer);
    intentTimer = setTimeout(() => {
      const node = element.value;
      if (userScrolling && node && bottom(node) - node.scrollTop < 24) {
        userScrolling = false; following.value = true; schedule();
      }
      userScrolling = false;
    }, 160);
  }
  function userIntent() {
    pause(); userScrolling = true; finishUserScroll();
  }
  function onScroll() {
    const node = element.value;
    if (!node || !node.clientHeight) return;
    if (expectedTop !== null && Math.abs(node.scrollTop - expectedTop) < 1) return;
    if (userScrolling) { finishUserScroll(); return; }
    // Scrollbar/assistive navigation can emit scroll without wheel or key events.
    if (bottom(node) - node.scrollTop >= 48) pause();
  }
  function onPointer(event: PointerEvent) {
    const node = element.value;
    if (node && event.clientX >= node.getBoundingClientRect().right - 16) userIntent();
  }
  function onKey(event: KeyboardEvent) {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) userIntent();
  }
  function onMotionChange() { if (motion.matches) schedule(true); }
  motion.addEventListener('change', onMotionChange);

  watch(element, node => {
    detach?.(); cancelMotion(); expectedTop = null;
    if (!node) return;
    node.addEventListener('scroll', onScroll, { passive: true });
    node.addEventListener('wheel', userIntent, { passive: true });
    node.addEventListener('touchmove', userIntent, { passive: true });
    node.addEventListener('pointerdown', onPointer, { passive: true });
    node.addEventListener('keydown', onKey);
    const resize = new ResizeObserver(() => schedule());
    resize.observe(node);
    detach = () => {
      resize.disconnect();
      node.removeEventListener('scroll', onScroll); node.removeEventListener('wheel', userIntent);
      node.removeEventListener('touchmove', userIntent); node.removeEventListener('pointerdown', onPointer);
      node.removeEventListener('keydown', onKey);
    };
    // Opening an existing transcript starts at its latest passage without a
    // long animated journey through the entire history.
    schedule(true);
  }, { flush: 'post', immediate: true });
  watch(following, value => { if (!value) cancelMotion(); }, { flush: 'sync' });
  watch(() => toValue(active), value => {
    if (!value) cancelMotion();
    else void nextTick().then(() => schedule(true));
  }, { flush: 'post' });
  onScopeDispose(() => {
    disposed = true; cancelMotion(); clearTimeout(intentTimer); detach?.();
    motion.removeEventListener('change', onMotionChange);
  });
  return { contentChanged, resume, pause, reset, restore };
}
