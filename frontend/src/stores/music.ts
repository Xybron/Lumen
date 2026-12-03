import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { mediaUrl } from '@/lib/api';
import { useContentStore } from './content';
import { useIdentityStore } from './identity';
import { toast } from 'vue-sonner';

// Web Audio fades — a GainNode lets us crossfade between tracks click-free,
// which a raw <audio> element can't do.
export const useMusicStore = defineStore('music', () => {
  const content = useContentStore();
  const identity = useIdentityStore();

  const audio = new Audio();
  audio.crossOrigin = 'anonymous';
  audio.preload = 'auto';

  let ctx: AudioContext | null = null;
  let gain: GainNode | null = null;
  let source: MediaElementAudioSourceNode | null = null;
  let program: MediaStreamAudioDestinationNode | null = null;
  let monitor: GainNode | null = null;
  let pauseHandle: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const monitorEnabled = ref(false);

  const playing = ref(false);
  const starting = ref(false);
  const currentTrack = ref<string | null>(null);

  const volume = computed(() => content.content.music.volume);
  const mode = computed(() => content.content.music.mode);
  const queue = computed(() => content.content.music.queue);

  function ensureGraph() {
    if (ctx) return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new Ctor();
    source = ctx.createMediaElementSource(audio);
    gain = ctx.createGain();
    gain.gain.value = volume.value;
    program = ctx.createMediaStreamDestination();
    monitor = ctx.createGain();
    monitor.gain.value = monitorEnabled.value ? 1 : 0;
    source.connect(gain);
    gain.connect(program);
    gain.connect(monitor).connect(ctx.destination);
  }

  function fadeTo(target: number, ms: number) {
    if (!ctx || !gain) return;
    const now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(target, now + ms / 1000);
  }

  async function loadTrack(rel: string) {
    const url = mediaUrl(rel);
    if (!url) return;
    audio.src = url;
    audio.loop = mode.value === 'loop';
    currentTrack.value = rel;
  }

  async function play() {
    const request = ++generation;
    starting.value = true;
    clearTimeout(pauseHandle);
    try {
      ensureGraph();
      await ctx?.resume();
      if (request !== generation) return;
      if (!currentTrack.value) {
        const first = content.content.music.current ?? queue.value[0];
        if (!first) return;
        await loadTrack(first);
      }
      if (request !== generation) return;
      audio.loop = mode.value === 'loop';
      if (gain) gain.gain.value = 0;
      const { useStudioStore } = await import('./studio');
      await useStudioStore().publishPresentationMusic(getProgramStream());
      if (request !== generation) return;
      await audio.play();
      if (request !== generation) return;
      playing.value = true;
      fadeTo(volume.value, content.content.music.fadeInMs);
    } catch (error) {
      if (request !== generation) return;
      audio.pause();
      playing.value = false;
      toast.error(error instanceof Error ? error.message : 'Could not send music to Program.');
    } finally { if (request === generation) starting.value = false; }
  }

  function getProgramStream(): MediaStream {
    ensureGraph();
    return program!.stream;
  }

  function setMonitorEnabled(enabled: boolean) {
    monitorEnabled.value = enabled;
    if (monitor && ctx) monitor.gain.setValueAtTime(enabled ? 1 : 0, ctx.currentTime);
  }

  function pause() {
    generation++; starting.value = false;
    clearTimeout(pauseHandle);
    playing.value = false;
    fadeTo(0, content.content.music.fadeOutMs);
    pauseHandle = setTimeout(() => { audio.pause(); }, content.content.music.fadeOutMs);
  }

  function toggle() {
    if (playing.value) pause();
    else void play();
  }

  async function skip(wrap = true) {
    if (queue.value.length === 0) return;
    const current = currentTrack.value ?? content.content.music.current;
    const index = queue.value.findIndex(track => track === current);
    if (!wrap && index === queue.value.length - 1) {
      playing.value = false;
      return;
    }
    const next = queue.value[(index + 1) % queue.value.length];
    await loadTrack(next);
    if (playing.value) await play();
  }

  async function jumpToTrack(rel: string) {
    const i = queue.value.indexOf(rel);
    if (i < 0) return;
    await loadTrack(rel);
    void content.updateMusic({ current: rel });
    await play();
  }

  async function removeTrack(rel: string) {
    const saved = await content.save(draft => {
      draft.music.queue = draft.music.queue.filter(t => t !== rel);
      if (draft.music.current === rel || currentTrack.value === rel) {
        if (draft.music.queue[0]) draft.music.current = draft.music.queue[0];
        else delete draft.music.current;
      }
    });
    if (!saved) return;
    if (currentTrack.value === rel) {
      generation++; starting.value = false; clearTimeout(pauseHandle); audio.pause();
      audio.removeAttribute('src'); audio.load();
      currentTrack.value = null;
      playing.value = false;
    }
  }

  async function reorderTrack(fromIdx: number, toIdx: number) {
    if (fromIdx === toIdx) return;
    const next = [...queue.value];
    const [moved] = next.splice(fromIdx, 1);
    if (!moved) return;
    next.splice(toIdx, 0, moved);
    await content.updateMusic({ queue: next });
  }

  audio.addEventListener('ended', () => {
    // A mode never starts music. Only continue an explicitly started session,
    // and stop at the end of a queue unless Repeat queue was selected.
    if (!playing.value || starting.value) return;
    if (mode.value === 'playlist' || mode.value === 'repeat-queue') void skip(mode.value === 'repeat-queue');
    else playing.value = false;
  });
  audio.addEventListener('error', () => {
    generation++; starting.value = false; clearTimeout(pauseHandle); audio.pause(); playing.value = false;
    if (gain && ctx) {
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setValueAtTime(0, ctx.currentTime);
    }
    toast.error('This music track could not be played. Choose another track or check its media file.');
  });

  watch(volume, (v) => {
    if (gain && ctx && playing.value) gain.gain.setValueAtTime(v, ctx.currentTime);
  });

  watch(mode, (m) => {
    audio.loop = m === 'loop';
  });

  // Signing out or switching operator must stop audio immediately, including
  // local monitoring, without waiting for the normal musical fade-out.
  watch(() => [identity.me?.id, identity.ready && identity.can('*', 'author')] as const, ([id, allowed], [previous]) => {
    if (!identity.ready || id === previous && allowed) return;
    generation++; starting.value = false; clearTimeout(pauseHandle); audio.pause();
    playing.value = false; audio.loop = false;
    setMonitorEnabled(false);
    if (gain && ctx) {
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setValueAtTime(0, ctx.currentTime);
    }
  });

  // A remote clear can remove the playing queue entry without going through
  // removeTrack(). Release its cached audio so Play cannot resurrect that file.
  watch(() => [queue.value, content.content.music.current] as const, () => {
    const track = currentTrack.value;
    if (track && !queue.value.includes(track) && content.content.music.current !== track) {
      generation++; starting.value = false; clearTimeout(pauseHandle); audio.pause(); audio.removeAttribute('src'); audio.load();
      currentTrack.value = null; playing.value = false;
    }
  });

  return {
    playing,
    starting,
    monitorEnabled,
    setMonitorEnabled,
    getProgramStream,
    currentTrack,
    volume,
    mode,
    queue,
    play,
    pause,
    toggle,
    skip,
    jumpToTrack,
    removeTrack,
    reorderTrack,
  };
});
