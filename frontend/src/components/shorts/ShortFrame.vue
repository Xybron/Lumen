<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ClipTimeline } from '../../../../shared/clips';
import ShortPoster from './ShortPoster.vue';
import { clipsApi } from '@/lib/clips';
import { framedPositionX } from '@/lib/clip-reframe';
import { captionFontsLoaded, loadCaptionFonts } from '@/lib/caption-fonts';
import { drawShortOverlay, overlayKey } from '@/lib/short-overlay';

// A vertical short as it will look: still or playing, with its captions, hook and logo.
const props = defineProps<{ recordingId: string; timeline: ClipTimeline; playing?: boolean; muted?: boolean }>();
const emit = defineEmits<{ time: [timelineMs: number] }>();
const root = ref<HTMLElement | null>(null), canvas = ref<HTMLCanvasElement | null>(null), video = ref<HTMLVideoElement | null>(null);
const shown = ref(false), atMs = ref(0), width = ref(0);
const clips = computed(() => props.timeline.tracks[0]?.items.filter(item => item.kind === 'video' && item.source?.kind === 'recording') ?? []);
const first = computed(() => clips.value[0]);
// A moment just after the start: past any fade, still showing the hook.
const stillMs = computed(() => first.value ? Math.min(1500, first.value.durationMs / 2) : 0);
const position = computed(() => {
  const item = clips.value.find(value => atMs.value >= value.startMs && atMs.value < value.startMs + value.durationMs) ?? first.value;
  return item ? framedPositionX(item, '9:16', 16 / 9, Math.max(atMs.value, props.playing ? 0 : stillMs.value)) : .5;
});

const images = new Map<string, HTMLImageElement>();
function image(id: string) {
  let value = images.get(id);
  if (!value) { value = new Image(); value.onload = draw; value.src = clipsApi.asset(id); images.set(id, value); }
  return value.complete && value.naturalWidth ? value : null;
}
function draw() {
  const element = canvas.value, context = element?.getContext('2d');
  if (!element || !context || !width.value) return;
  const pixels = Math.round(width.value * Math.min(2, window.devicePixelRatio || 1));
  if (element.width !== pixels) { element.width = pixels; element.height = Math.round(pixels * 16 / 9); } else context.clearRect(0, 0, element.width, element.height);
  drawShortOverlay(context, props.timeline, props.playing ? atMs.value : stillMs.value, pixels / 1080, image);
}
watch(() => [overlayKey(props.timeline, props.playing ? atMs.value : stillMs.value), width.value, captionFontsLoaded.value], draw);
watch(() => props.timeline, draw, { deep: true });

// Plays each passage in turn, then starts over.
let frame = 0, index = 0;
function tick() {
  const element = video.value, items = clips.value;
  if (!element || !items.length) return;
  let item = items[index];
  const sourceMs = element.currentTime * 1000;
  if (item && sourceMs >= item.inMs + item.durationMs - 20) { index = (index + 1) % items.length; item = items[index]; element.currentTime = item!.inMs / 1000; }
  if (item) { atMs.value = item.startMs + Math.max(0, Math.min(item.durationMs, sourceMs - item.inMs)); emit('time', atMs.value); }
  frame = requestAnimationFrame(tick);
}
async function start() {
  index = 0; shown.value = false; atMs.value = 0; await nextTick();
  const element = video.value; if (!element || !first.value) return;
  element.currentTime = first.value.inMs / 1000;
  try { await element.play(); } catch { /* Autoplay refused: the still stays. */ }
  cancelAnimationFrame(frame); frame = requestAnimationFrame(tick);
}
function stop() { cancelAnimationFrame(frame); shown.value = false; atMs.value = 0; video.value?.pause(); }
watch(() => props.playing, playing => { if (playing) void start(); else stop(); });

let observer: ResizeObserver | null = null;
onMounted(() => {
  void loadCaptionFonts();
  observer = new ResizeObserver(([entry]) => { width.value = entry?.contentRect.width ?? 0; });
  if (root.value) observer.observe(root.value);
  if (props.playing) void start();
});
onBeforeUnmount(() => { stop(); observer?.disconnect(); for (const value of images.values()) value.onload = null; });
</script>

<template>
  <div ref="root" class="short-frame">
    <ShortPoster v-if="first" :recording-id="recordingId" :at-ms="first.inMs + stillMs" :position="position" />
    <video v-if="playing" ref="video" class="short-video" :class="{ shown }" :src="clipsApi.media(recordingId)" :muted="muted !== false" playsinline preload="auto" :style="{ objectPosition: `${position * 100}% 50%` }" @playing="shown = true" />
    <canvas ref="canvas" class="short-overlay" aria-hidden="true" />
    <slot />
  </div>
</template>

<style scoped>
.short-frame { position: relative; width: 100%; aspect-ratio: 9 / 16; overflow: hidden; background: var(--surface-3); container-type: inline-size; }
.short-video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0; transition: opacity 120ms; pointer-events: none; }
.short-video.shown { opacity: 1; }
.short-overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
</style>
