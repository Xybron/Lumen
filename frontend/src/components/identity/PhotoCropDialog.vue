<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useResizeObserver } from '@vueuse/core';
import { Check, CircleUserRound, Minus, Plus } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/notice';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import { Slider } from '@/components/ui/slider';
import { firstCrop, maxZoom, moveCrop, zoomCrop, zoomOf, type Crop, type Point } from '@/lib/identity/crop';

/** Choosing which part of a photo to keep: drag to move, scroll, pinch or slide to zoom, or use the keyboard. */
const props = defineProps<{ picture: HTMLCanvasElement | null; busy: boolean; error: string }>();
const emit = defineEmits<{ save: [crop: Crop]; another: []; cancel: [] }>();
const stage = ref<HTMLElement | null>(null), view = ref<HTMLCanvasElement | null>(null), frame = ref<HTMLElement | null>(null);
const crop = ref<Crop>({ x: 0, y: 0, side: 1 }), held = new Map<number, Point>();
const size = computed(() => ({ width: props.picture?.width ?? 1, height: props.picture?.height ?? 1 }));
const closest = computed(() => maxZoom(size.value)), zoom = computed(() => zoomOf(crop.value, size.value));
let drawing = 0;

function draw() {
  drawing = 0;
  const canvas = view.value, picture = props.picture, box = stage.value?.getBoundingClientRect(), circle = frame.value?.offsetWidth;
  if (!canvas || !picture || !box?.width || !circle) return;
  const sharp = Math.min(2, devicePixelRatio || 1), width = Math.round(box.width * sharp), height = Math.round(box.height * sharp);
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const context = canvas.getContext('2d')!, scale = circle * sharp / crop.value.side;
  context.clearRect(0, 0, width, height); context.imageSmoothingQuality = 'high';
  context.drawImage(picture, width / 2 - crop.value.x * scale, height / 2 - crop.value.y * scale, picture.width * scale, picture.height * scale);
}
const redraw = () => { drawing ||= requestAnimationFrame(draw); };
/** Where something happened, counted in frames from the middle. */
function place(event: { clientX: number; clientY: number }): Point {
  const box = stage.value!.getBoundingClientRect(), circle = frame.value!.offsetWidth;
  return { x: (event.clientX - box.left - box.width / 2) / circle, y: (event.clientY - box.top - box.height / 2) / circle };
}
const middle = (points: Point[]): Point => ({ x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length });
const spread = (points: Point[]) => points.length < 2 ? 0 : Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);

function press(event: PointerEvent) {
  if (props.busy || event.button || held.size > 1) return;
  stage.value!.setPointerCapture(event.pointerId); held.set(event.pointerId, place(event));
}
function drag(event: PointerEvent) {
  if (!held.has(event.pointerId) || props.busy) return;
  const before = [...held.values()]; held.set(event.pointerId, place(event)); const after = [...held.values()];
  const from = middle(before), to = middle(after), apart = spread(before);
  let next = moveCrop(crop.value, size.value, { x: to.x - from.x, y: to.y - from.y });
  if (apart) next = zoomCrop(next, size.value, zoomOf(next, size.value) * spread(after) / apart, to);
  crop.value = next;
}
const release = (event: PointerEvent) => { held.delete(event.pointerId); };
function wheel(event: WheelEvent) { if (!props.busy) crop.value = zoomCrop(crop.value, size.value, zoom.value * Math.exp(-event.deltaY * (event.ctrlKey ? .01 : .0022)), place(event)); }
const zoomTo = (value: number) => { if (!props.busy) crop.value = zoomCrop(crop.value, size.value, value); };
const steps: Record<string, Point> = { ArrowLeft: { x: 1, y: 0 }, ArrowRight: { x: -1, y: 0 }, ArrowUp: { x: 0, y: 1 }, ArrowDown: { x: 0, y: -1 } };
function key(event: KeyboardEvent) {
  const step = steps[event.key], far = event.shiftKey ? .1 : .02;
  if (props.busy || event.metaKey || event.ctrlKey || event.altKey) return;
  if (step) crop.value = moveCrop(crop.value, size.value, { x: step.x * far, y: step.y * far });
  else if (event.key === '+' || event.key === '=') zoomTo(zoom.value * 1.1);
  else if (event.key === '-') zoomTo(zoom.value / 1.1);
  else if (event.key === 'Enter') emit('save', crop.value);
  else return;
  event.preventDefault(); event.stopPropagation();
}
watch(() => props.picture, picture => { held.clear(); if (picture) { crop.value = firstCrop(size.value); void nextTick(redraw); } }, { immediate: true });
watch(crop, redraw);
useResizeObserver(stage, redraw);
onBeforeUnmount(() => cancelAnimationFrame(drawing));
</script>

<template>
  <Dialog :open="!!picture" @update:open="value => { if (!value && !busy) emit('cancel'); }">
    <DialogContent layout="structured" class="photo-crop-dialog" :show-close-button="!busy" @open-auto-focus.prevent="stage?.focus({ preventScroll: true })" @escape-key-down="busy && $event.preventDefault()" @interact-outside="$event.preventDefault()">
      <DialogHeader class="dialog-heading"><span class="dialog-heading-icon" aria-hidden="true"><CircleUserRound /></span><div class="dialog-heading-copy"><DialogTitle>Your photo</DialogTitle><DialogDescription>Drag to move it. Scroll, pinch or slide to zoom.</DialogDescription></div></DialogHeader>
      <div class="dialog-body photo-crop-body">
        <div ref="stage" class="photo-crop-stage" tabindex="0" role="group" aria-label="Photo position. Use the arrow keys to move it, and plus or minus to zoom." :aria-busy="busy"
          @pointerdown="press" @pointermove="drag" @pointerup="release" @pointercancel="release" @wheel.prevent="wheel" @keydown="key">
          <canvas ref="view" aria-hidden="true" /><span ref="frame" class="photo-crop-frame" aria-hidden="true" />
        </div>
        <div class="photo-crop-zoom">
          <button type="button" aria-label="Zoom out" :disabled="busy || zoom <= 1.001" @click="zoomTo(zoom / 1.25)"><Minus :size="15" /></button>
          <Slider :model-value="[zoom]" :min="1" :max="closest" :step="0.01" :disabled="busy || closest <= 1" aria-label="Zoom" @update:model-value="value => zoomTo(value?.[0] ?? 1)" />
          <button type="button" aria-label="Zoom in" :disabled="busy || zoom >= closest - .001" @click="zoomTo(zoom * 1.25)"><Plus :size="15" /></button>
        </div>
        <Notice v-if="error" :message="error" />
      </div>
      <div class="dialog-actions">
        <button type="button" class="dialog-action dialog-action-quiet photo-crop-another" :disabled="busy" @click="emit('another')">Choose another</button>
        <button type="button" class="dialog-action dialog-action-quiet" :disabled="busy" @click="emit('cancel')">Cancel</button>
        <button type="button" class="dialog-action dialog-action-primary" :disabled="busy" @click="emit('save', crop)"><SkeletonIndicator v-if="busy" /><Check v-else :size="14" />{{ busy ? 'Saving…' : 'Save photo' }}</button>
      </div>
    </DialogContent>
  </Dialog>
</template>

<style>
.photo-crop-dialog { width: 420px; }
.photo-crop-body.dialog-body { display: grid; gap: 18px; padding-top: 4px; }
.photo-crop-stage { position: relative; display: grid; place-items: center; height: min(300px, 46dvh); overflow: hidden; border-radius: 14px; background: #0b0c0d; cursor: grab; outline: none; touch-action: none; user-select: none; }
.photo-crop-stage:active { cursor: grabbing; }
.photo-crop-stage:focus-visible { box-shadow: 0 0 0 2px var(--surface-1), 0 0 0 4px var(--accent); }
.photo-crop-stage canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.photo-crop-frame { position: relative; height: calc(100% - 44px); aspect-ratio: 1; border-radius: 50%; box-shadow: 0 0 0 1.5px #ffffffd9, 0 0 0 999px #0b0c0db3; pointer-events: none; }
.photo-crop-zoom { display: grid; grid-template-columns: 32px minmax(0, 1fr) 32px; align-items: center; gap: 10px; }
.photo-crop-zoom > button { display: grid; place-items: center; height: 32px; border-radius: 8px; color: var(--text-muted); }
.photo-crop-zoom > button:hover:not(:disabled) { background: var(--surface-3); color: var(--text-primary); }
.photo-crop-zoom > button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.photo-crop-zoom > button:disabled { opacity: .35; }
.photo-crop-zoom [data-slot="slider-thumb"] { width: 16px; height: 16px; }
.photo-crop-another { margin-right: auto; }
@media (pointer: coarse) { .photo-crop-zoom { grid-template-columns: 44px minmax(0, 1fr) 44px; } .photo-crop-zoom > button { height: 44px; } .photo-crop-zoom [data-slot="slider-thumb"] { width: 24px; height: 24px; } }
</style>
