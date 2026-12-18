import { onScopeDispose, ref } from 'vue';
import { clamp, MIN_ITEM_MS } from '@/lib/clip-timeline';

/** The editor's clock. The preview's media elements follow `currentMs`. */
export function useClipPlayback(duration: () => number) {
  const currentMs = ref(0), playing = ref(false), muted = ref(true), range = ref<{ start: number; end: number } | null>(null);
  let frame = 0, clockStart = 0, clockOffset = 0;
  function seek(ms: number) {
    currentMs.value = Math.round(clamp(ms, 0, Math.max(0, duration() - 1)));
    if (playing.value) { clockStart = performance.now(); clockOffset = currentMs.value; }
  }
  function pause() { playing.value = false; range.value = null; cancelAnimationFrame(frame); }
  function tick() {
    if (!playing.value) return;
    currentMs.value = clockOffset + performance.now() - clockStart;
    const end = range.value?.end ?? duration();
    if (currentMs.value >= end) { currentMs.value = Math.max(0, end - 1); pause(); return; }
    frame = requestAnimationFrame(tick);
  }
  function run() { clockStart = performance.now(); clockOffset = currentMs.value; playing.value = true; tick(); }
  function toggle() {
    if (playing.value) { pause(); return; }
    if (duration() < MIN_ITEM_MS) return;
    if (currentMs.value >= duration() - 50) seek(0);
    run();
  }
  /** Plays one span and stops, as when previewing a transition. */
  function playSpan(start: number, end: number) { pause(); seek(start); range.value = { start, end }; run(); }
  onScopeDispose(pause);
  return { currentMs, playing, muted, range, seek, pause, toggle, playSpan };
}
