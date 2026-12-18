import { computed, onBeforeUnmount, ref, type ComponentPublicInstance } from 'vue';
import type { ClipTimeline, ClipTimelineItem } from '../../../shared/clips';
import { timelineDuration } from '@/lib/clip-timeline';

/**
 * Plays a short's clips in order from its recording, in timeline time. Two
 * video elements take turns: while one plays a clip, the other waits at the
 * start of the next, so cuts play straight through without a seek.
 */
export function useShortPlayer(timeline: () => ClipTimeline | null | undefined) {
  const playing = ref(false), atMs = ref(0), front = ref(0);
  const videos: (HTMLVideoElement | null)[] = [null, null], cued: string[] = ['', ''];
  const clips = computed(() => timeline()?.tracks[0]?.items.filter(item => item.kind === 'video' && item.source?.kind === 'recording') ?? []);
  const duration = computed(() => { const value = timeline(); return value ? timelineDuration(value) : 0; });
  let frame = 0;
  const clipAt = (ms: number) => clips.value.find(item => ms >= item.startMs && ms < item.startMs + item.durationMs) ?? clips.value[clips.value.length - 1];
  const following = (item: ClipTimelineItem) => clips.value[clips.value.indexOf(item) + 1];
  /** The next clip plays on from this one in the recording, so the same element keeps playing. */
  const continues = (item: ClipTimelineItem, next: ClipTimelineItem) => next.source?.id === item.source?.id && Math.abs(next.inMs - item.inMs - item.durationMs) < 40;

  function bind(index: number, element: Element | ComponentPublicInstance | null) { videos[index] = element instanceof HTMLVideoElement ? element : null; }
  function cue(index: number, item: ClipTimelineItem, local = 0) {
    const element = videos[index]; if (!element) return;
    element.currentTime = (item.inMs + local) / 1000; cued[index] = local ? '' : `${item.id}@${item.inMs}`;
  }
  /** Readies the element behind at the start of the clip after `item`. */
  function prepare(item: ClipTimelineItem) {
    const next = following(item), back = 1 - front.value;
    if (next && !continues(item, next) && cued[back] !== `${next.id}@${next.inMs}`) cue(back, next);
  }
  function seek(ms: number) {
    const value = Math.max(0, Math.min(Math.max(0, duration.value - 1), Math.round(ms))), item = clipAt(value);
    atMs.value = value;
    if (!item) return;
    cue(front.value, item, Math.max(0, value - item.startMs));
    prepare(item);
  }
  function tick() {
    const element = videos[front.value], item = clipAt(atMs.value);
    if (!element || !item) return;
    const local = element.currentTime * 1000 - item.inMs;
    if (local < item.durationMs - 20) atMs.value = item.startMs + Math.max(0, local);
    else {
      const next = following(item);
      if (!next) { pause(); seek(0); return; }
      if (continues(item, next)) atMs.value = next.startMs + Math.max(0, local - item.durationMs);
      else {
        const back = 1 - front.value, other = videos[back];
        if (other) {
          if (cued[back] !== `${next.id}@${next.inMs}`) cue(back, next);
          void other.play().catch(() => undefined);
          element.pause(); front.value = back;
        } else element.currentTime = next.inMs / 1000;
        atMs.value = next.startMs;
      }
      prepare(next);
    }
    frame = requestAnimationFrame(tick);
  }
  async function play() {
    if (playing.value || !clips.value.length) return;
    if (atMs.value >= duration.value - 60) seek(0);
    const element = videos[front.value]; if (!element) return;
    playing.value = true;
    try { await element.play(); } catch { playing.value = false; return; }
    cancelAnimationFrame(frame); frame = requestAnimationFrame(tick);
  }
  function pause() { playing.value = false; cancelAnimationFrame(frame); for (const element of videos) element?.pause(); }
  function toggle() { if (playing.value) pause(); else void play(); }
  onBeforeUnmount(pause);
  return { playing, atMs, front, duration, clips, clipAt, bind, seek, play, pause, toggle };
}
