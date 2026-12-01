<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useTimers } from '@/lib/timer-client';
import { drawTimer } from '@/lib/timer-render';
import { timerText } from '../../../../shared/timers.js';
import type { TimerConfig } from '../../../../shared/timers';
const props = withDefaults(defineProps<{ channelId: string; only?: boolean; config?: TimerConfig; color?: string }>(), { only: false });
const timers = useTimers(), canvas = ref<HTMLCanvasElement | null>(null);
const timer = computed(() => timers.snapshot.value?.timers.find(timer => timer.channelId === props.channelId));
const config = computed(() => props.config ?? timer.value?.config);
const label = computed(() => timer.value && config.value ? config.value.atZero === 'message' && timer.value.runtime.finished
  ? config.value.endMessage : timerText(config.value, timer.value.runtime, timers.now.value) : 'Timer');
let observer: ResizeObserver | undefined;
function paint() {
  const el = canvas.value, snapshot = timer.value, settings = config.value;
  if (!el || !snapshot || !settings) return;
  const width = el.clientWidth, height = el.clientHeight, scale = Math.min(window.devicePixelRatio || 1, 2);
  if (!width || !height) return;
  if (el.width !== Math.round(width * scale) || el.height !== Math.round(height * scale)) { el.width = Math.round(width * scale); el.height = Math.round(height * scale); }
  const ctx = el.getContext('2d'); if (!ctx) return;
  ctx.setTransform(scale, 0, 0, scale, 0, 0); ctx.clearRect(0, 0, width, height);
  drawTimer(ctx, settings, snapshot.runtime, timers.now.value, width, height, props.only, props.color);
}
watch([label, config, timer, () => props.only, () => props.color], paint, { deep: true, flush: 'post' });
onMounted(() => { observer = new ResizeObserver(paint); if (canvas.value) observer.observe(canvas.value); void document.fonts.ready.then(paint); paint(); });
onUnmounted(() => observer?.disconnect());
</script>
<template><canvas ref="canvas" class="timer-face" role="img" :aria-label="label" :data-timer-channel="channelId" :data-timer-design="only ? 'timer' : 'full'" /></template>
<style scoped>.timer-face{display:block;width:100%;height:100%;min-width:0;min-height:0}</style>
