<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ClipTimelineItem } from '../../../../shared/clips';
import { mediaDuration } from '@/lib/media-library';

// The short at a glance: its passages, where captions show, long pauses and the playhead. Drag or use the arrow keys to move through it.
const props = defineProps<{ atMs: number; duration: number; passages: readonly ClipTimelineItem[]; captions: ClipTimelineItem | null; pauses: readonly { startMs: number; endMs: number }[] }>();
const emit = defineEmits<{ seek: [ms: number] }>();
const bar = ref<HTMLElement | null>(null);
const share = (ms: number) => `${props.duration > 0 ? Math.min(100, Math.max(0, ms / props.duration * 100)) : 0}%`;
const blocks = computed(() => (props.captions?.captions?.segments ?? []).map(segment => ({ id: segment.id, left: share((props.captions?.startMs ?? 0) + segment.startMs), width: share(segment.endMs - segment.startMs) })));
const spans = computed(() => props.passages.map(item => ({ id: item.id, left: share(item.startMs), width: share(item.durationMs) })));
const gaps = computed(() => props.pauses.map(pause => ({ id: `${pause.startMs}`, left: share(pause.startMs), width: share(pause.endMs - pause.startMs) })));
let pointer: number | null = null;
function seekTo(event: PointerEvent) {
  const rect = bar.value?.getBoundingClientRect(); if (!rect || rect.width <= 0) return;
  emit('seek', (event.clientX - rect.left) / rect.width * props.duration);
}
function down(event: PointerEvent) {
  if (event.button !== 0) return;
  pointer = event.pointerId; bar.value?.setPointerCapture(event.pointerId); seekTo(event);
}
function move(event: PointerEvent) { if (pointer === event.pointerId) seekTo(event); }
function up(event: PointerEvent) { if (pointer === event.pointerId) pointer = null; }
function key(event: KeyboardEvent) {
  const step = event.shiftKey ? 5000 : 1000;
  const next = { ArrowLeft: props.atMs - step, ArrowRight: props.atMs + step, Home: 0, End: props.duration }[event.key];
  if (next === undefined) return;
  event.preventDefault(); emit('seek', next);
}
</script>

<template>
  <div ref="bar" class="short-seek" role="slider" tabindex="0" aria-label="Position" :aria-valuemin="0" :aria-valuemax="Math.round(duration / 1000)" :aria-valuenow="Math.round(atMs / 1000)"
    :aria-valuetext="`${mediaDuration(atMs)} of ${mediaDuration(duration)}`" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @keydown="key">
    <div class="short-seek-captions" aria-hidden="true"><i v-for="block in blocks" :key="block.id" :style="{ left: block.left, width: block.width }" /></div>
    <div class="short-seek-passages" aria-hidden="true"><i v-for="span in spans" :key="span.id" :style="{ left: span.left, width: span.width }" /><b v-for="gap in gaps" :key="gap.id" :style="{ left: gap.left, width: gap.width }" /></div>
    <span class="short-seek-head" :style="{ left: share(atMs) }" aria-hidden="true" />
  </div>
</template>
