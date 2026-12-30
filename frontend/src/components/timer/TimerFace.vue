<script setup lang="ts">
import { computed, inject, onMounted, onUnmounted, ref, watch } from 'vue';
import { onBackgroundReady } from '@/lib/background-art';
import { POSTER_SCALE } from '@/lib/studio/poster-scale';
import { fontVersion } from '@/lib/fonts';
import { timerNow, useTimers } from '@/lib/timer-client';
import { drawTimer, timerMotionPreference } from '@/lib/timer-render';
import { timerText, timerWaiting } from '../../../../shared/timers.js';
import type { TimerConfig } from '../../../../shared/timers';
const props = withDefaults(defineProps<{ channelId: string; only?: boolean; config?: TimerConfig; color?: string }>(), { only: false });
const timers = useTimers(), canvas = ref<HTMLCanvasElement | null>(null);
const timer = computed(() => timers.snapshot.value?.timers.find(timer => timer.channelId === props.channelId));
const config = computed(() => props.config ?? timer.value?.config);
const label = computed(() => timer.value && config.value ? timerWaiting(config.value, timer.value.runtime) && config.value.schedule?.waiting !== 'timer'
  ? config.value.schedule?.waiting === 'hidden' ? 'Timer hidden while waiting' : config.value.schedule?.waitingMessage
  : config.value.atZero === 'message' && timer.value.runtime.finished
  ? config.value.endMessage : timerText(config.value, timer.value.runtime, timers.now.value) : 'Timer');
const posterScale = inject(POSTER_SCALE, null);
let observer: ResizeObserver | undefined, stopWaiting: (() => void) | undefined;
let frame = 0, wake: ReturnType<typeof setTimeout> | undefined, mounted = false;
function cancelPaint() { cancelAnimationFrame(frame); frame = 0; clearTimeout(wake); wake = undefined; }
function paint() {
  cancelPaint();
  if (!mounted || document.hidden) return;
  const el = canvas.value, snapshot = timer.value, settings = config.value;
  if (!el || !snapshot || !settings) return;
  // Inside a scene poster the face is laid out at design size and scaled down
  // as a whole: size the backing store for the pixels actually on screen.
  const width = el.clientWidth, height = el.clientHeight, scale = Math.min(window.devicePixelRatio || 1, 2) * (posterScale?.value || 1);
  if (!width || !height) return;
  if (el.width !== Math.round(width * scale) || el.height !== Math.round(height * scale)) { el.width = Math.round(width * scale); el.height = Math.round(height * scale); }
  const ctx = el.getContext('2d'); if (!ctx) return;
  ctx.setTransform(scale, 0, 0, scale, 0, 0); ctx.clearRect(0, 0, width, height);
  const next = drawTimer(ctx, settings, snapshot.runtime, timerNow(), width, height, props.only, props.color);
  // Animate just the fold. Between seconds the canvas sleeps, and hidden
  // windows do no animation work. Read live station time on every frame.
  if (next === 0) frame = requestAnimationFrame(paint);
  else if (next !== undefined) wake = setTimeout(paint, next);
}
watch([label, config, timer, fontVersion, () => props.only, () => props.color, () => posterScale?.value], paint, { deep: true, flush: 'post' });
onMounted(() => {
  mounted = true; observer = new ResizeObserver(paint); if (canvas.value) observer.observe(canvas.value);
  document.addEventListener('visibilitychange', paint); timerMotionPreference?.addEventListener('change', paint);
  stopWaiting = onBackgroundReady(paint);
  void document.fonts.ready.then(paint); paint();
});
onUnmounted(() => {
  mounted = false; observer?.disconnect(); stopWaiting?.(); cancelPaint();
  document.removeEventListener('visibilitychange', paint); timerMotionPreference?.removeEventListener('change', paint);
});
</script>
<template><canvas ref="canvas" class="timer-face" role="img" :aria-label="label" :data-timer-channel="channelId" :data-timer-design="only ? 'timer' : 'full'" /></template>
<style scoped>.timer-face{display:block;width:100%;height:100%;min-width:0;min-height:0}</style>
