<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ClipTimeline, ClipTimelineItem } from '../../../../shared/clips';
import CaptionCanvas from './CaptionCanvas.vue';
import TitleCanvas from './TitleCanvas.vue';
import { clipsApi } from '@/lib/clips';
import { HOOK_NAME } from '@/lib/clip-shorts';
import { cardReference, isScriptureCard } from '@/lib/clip-scripture';
import type { ShortSelection } from '@/composables/useShortEditor';

// The 9:16 picture: captions, the hook title and verse cards can be selected, dragged and nudged with the arrow keys.
const props = defineProps<{ timeline: ClipTimeline; atMs: number; selection: ShortSelection; zones: boolean; editable: boolean }>();
const emit = defineEmits<{ select: [value: ShortSelection]; begin: []; move: [id: string, x: number, y: number]; end: [] }>();
const stage = ref<HTMLElement | null>(null), dragging = ref(false), snapped = ref(false);
const items = computed(() => props.timeline.tracks.slice(1).flatMap(track => track.items));
const shown = (item: ClipTimelineItem) => props.atMs >= item.startMs && props.atMs < item.startMs + item.durationMs;
const logos = computed(() => items.value.filter(item => item.kind === 'image' && item.source?.kind === 'asset' && shown(item)));
const caption = computed(() => items.value.find(item => item.captions));
const hook = computed(() => items.value.find(item => item.kind === 'text' && item.name === HOOK_NAME));
const cards = computed(() => items.value.filter(isScriptureCard));
type Box = Exclude<NonNullable<ShortSelection>, { kind: 'text' }>;
const key = (value: ShortSelection) => value?.kind === 'scripture' ? `scripture:${value.id}` : value?.kind === 'captions' || value?.kind === 'hook' ? value.kind : null;
const picked = computed(() => key(props.selection));
const box = (item: ClipTimelineItem) => ({ left: `${item.x * 100}%`, top: `${item.y * 100}%`, width: `${item.width * 100}%`, height: `${item.height * 100}%` });
const clamp = (value: number, max: number) => Math.round(Math.min(Math.max(0, value), Math.max(0, max)) * 1000) / 1000;

let drag: { pointer: number; x: number; y: number; item: ClipTimelineItem; startX: number; startY: number; moved: boolean } | null = null;
function down(event: PointerEvent, item: ClipTimelineItem, value: Box) {
  event.stopPropagation();
  if (picked.value !== key(value)) emit('select', value);
  if (!props.editable || event.button !== 0) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, item, startX: item.x, startY: item.y, moved: false };
}
function move(event: PointerEvent) {
  const rect = stage.value?.getBoundingClientRect();
  if (!drag || drag.pointer !== event.pointerId || !rect) return;
  if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 3) return;
  if (!drag.moved) { drag.moved = true; dragging.value = true; emit('begin'); }
  let x = clamp(drag.startX + (event.clientX - drag.x) / rect.width, 1 - drag.item.width);
  // The middle of the frame pulls a box into line within 2%.
  snapped.value = Math.abs(x + drag.item.width / 2 - .5) < .02;
  if (snapped.value) x = clamp(.5 - drag.item.width / 2, 1 - drag.item.width);
  emit('move', drag.item.id, x, clamp(drag.startY + (event.clientY - drag.y) / rect.height, 1 - drag.item.height));
}
function up(event: PointerEvent) {
  if (!drag || drag.pointer !== event.pointerId) return;
  if (drag.moved) emit('end');
  drag = null; dragging.value = false; snapped.value = false;
}
function nudge(event: KeyboardEvent, item: ClipTimelineItem) {
  const step = event.shiftKey ? .05 : .01, delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
  if (!delta || !props.editable) return;
  event.preventDefault(); event.stopPropagation();
  emit('begin'); emit('move', item.id, clamp(item.x + delta[0]!, 1 - item.width), clamp(item.y + delta[1]!, 1 - item.height)); emit('end');
}
</script>

<template>
  <div ref="stage" class="short-stage" @pointerdown="emit('select', null)">
    <slot />
    <img v-for="logo in logos" :key="logo.id" class="short-stage-logo" :src="clipsApi.asset(logo.source!.id)" :style="{ ...box(logo), opacity: logo.opacity }" alt="" draggable="false" />
    <div v-if="zones || dragging" class="short-zones" aria-hidden="true"><i class="top" /><i class="side" /><i class="bottom" /></div>
    <i v-if="snapped" class="short-snap" aria-hidden="true" />
    <button v-if="hook && (shown(hook) || picked === 'hook')" type="button" class="short-box" :class="{ 'is-picked': picked === 'hook' }" :style="box(hook)" aria-label="Hook title"
      @pointerdown="down($event, hook, { kind: 'hook' })" @pointermove="move" @pointerup="up" @pointercancel="up" @keydown="nudge($event, hook)">
      <TitleCanvas :item="hook" format="9:16" :width="hook.width" :height="hook.height" />
    </button>
    <button v-for="card in cards" v-show="shown(card) || picked === `scripture:${card.id}`" :key="card.id" type="button" class="short-box" :class="{ 'is-picked': picked === `scripture:${card.id}` }" :style="box(card)"
      :aria-label="`Verse card, ${cardReference(card)}`" @pointerdown="down($event, card, { kind: 'scripture', id: card.id })" @pointermove="move" @pointerup="up" @pointercancel="up" @keydown="nudge($event, card)">
      <TitleCanvas :item="card" format="9:16" :width="card.width" :height="card.height" />
    </button>
    <button v-if="caption?.captions" type="button" class="short-box" :class="{ 'is-picked': picked === 'captions' }" :style="box(caption)" aria-label="Captions"
      @pointerdown="down($event, caption, { kind: 'captions' })" @pointermove="move" @pointerup="up" @pointercancel="up" @keydown="nudge($event, caption)">
      <CaptionCanvas :captions="caption.captions" :local-ms="atMs - caption.startMs" format="9:16" :width="caption.width" :height="caption.height" />
    </button>
  </div>
</template>
