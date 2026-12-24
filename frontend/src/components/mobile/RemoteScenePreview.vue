<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ImageOff } from 'lucide-vue-next';
import { multiviewCanvasSize } from '../../../../shared/multiview-layout';
const props = defineProps<{ video: HTMLVideoElement | null; index: number; count: number; ready: boolean; running: boolean; note?: string }>();
const canvas = ref<HTMLCanvasElement | null>(null), painted = ref(false);
let frame: number | undefined, source: HTMLVideoElement | null = null, observer: IntersectionObserver | undefined, visible = true, received = 0, lastDraw = 0;
function stop() {
  if (frame !== undefined) { if (source?.cancelVideoFrameCallback) source.cancelVideoFrameCallback(frame); else cancelAnimationFrame(frame); }
  frame = undefined;
}
function schedule() {
  if (!source || !props.ready || !visible) return;
  frame = source.requestVideoFrameCallback ? source.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
}
function draw(now: number) {
  frame = undefined;
  if (!source || !props.ready || !visible) return;
  schedule();
  if (now - lastDraw < 110 || source.readyState < 2 || !source.videoWidth || props.index < 0) return;
  lastDraw = now;
  const size = multiviewCanvasSize(props.count), scale = source.videoWidth / size.width;
  // Wait for the sender's current layout and two fresh decoded frames after a
  // layout/connection change. Never stretch a previous atlas into new slots.
  if (Math.abs(source.videoHeight - size.height * scale) > 2 || ++received < 2) { painted.value = false; return; }
  const output = canvas.value, context = output?.getContext('2d', { alpha: false });
  if (!output || !context) return;
  try {
    context.drawImage(source, (props.index % 2) * 320 * scale, Math.floor(props.index / 2) * 180 * scale, 320 * scale, 180 * scale, 0, 0, 320, 180);
    painted.value = true;
  } catch { painted.value = false; }
}
watch([() => props.video, () => props.ready, () => props.index, () => props.count], () => { stop(); source = props.video; received = 0; lastDraw = 0; painted.value = false; schedule(); }, { flush: 'post', immediate: true });
onMounted(() => {
  observer = new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? true; stop(); if (visible) schedule(); });
  if (canvas.value) observer.observe(canvas.value);
});
onBeforeUnmount(() => { stop(); observer?.disconnect(); });
</script>
<template>
  <canvas ref="canvas" width="320" height="180" class="remote-scene-image" :class="{ painted }" data-testid="remote-scene-preview" aria-hidden="true" />
  <div v-if="!painted" class="remote-preview-placeholder"><ImageOff :size="18" /><span>{{ note || (running ? 'Connecting preview…' : 'Start engine for previews') }}</span></div>
</template>
<style scoped>
.remote-scene-image{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;opacity:0;background:#090b0e}.remote-scene-image.painted{opacity:1}.remote-preview-placeholder{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:var(--text-subtle);font-size:10px;text-align:center;padding:10px;background:#101114}
</style>
