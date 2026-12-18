<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useResizeObserver } from '@vueuse/core';
import { Film } from 'lucide-vue-next';
import CaptionCanvas from '@/components/shorts/CaptionCanvas.vue';
import TitleCanvas from '@/components/shorts/TitleCanvas.vue';
import type { ClipFormat, ClipTimeline, ClipTimelineItem } from '../../../../shared/clips';
import { clamp } from '@/lib/clip-timeline';
import { audioFadeGain, orderedTransitionItems, transitionVisual } from '@/lib/clip-transitions';
import { framedPositionX } from '@/lib/clip-reframe';

// The picture. Anything on it can be selected, dragged, resized and nudged with the arrow keys.
const props = defineProps<{ timeline: ClipTimeline; format: ClipFormat; current: number; playing: boolean; muted: boolean; selectedId: string | null; disabled: boolean; zones: boolean; sourceUrl: (item: ClipTimelineItem) => string }>();
const emit = defineEmits<{ select: [id: string | null]; begin: []; end: []; patch: [id: string, patch: Partial<ClipTimelineItem>]; nudge: [id: string, dx: number, dy: number]; text: [id: string]; error: [message: string] }>();
const aspects = reactive(new Map<string, number>()), guides = reactive({ x: false, y: false }), dragging = ref(false);
function remember(item: ClipTimelineItem, event: Event) { const video = event.target as HTMLVideoElement; if (video.videoWidth && video.videoHeight) aspects.set(item.id, video.videoWidth / video.videoHeight); sync(); }
// The speaker-framing path moves the crop; without one, the manual crop applies.
function objectPosition(item: ClipTimelineItem) { if (item.fit === 'contain') return '50% 50%'; const x = item.reframe?.keyframes.length ? framedPositionX(item, props.format, aspects.get(item.id) ?? 16 / 9, props.current) : item.positionX; return `${x * 100}% ${item.positionY * 100}%`; }
const stage = ref<HTMLElement | null>(null), frame = ref<HTMLElement | null>(null), size = reactive({ width: 640, height: 360 });
const media = new Map<string, HTMLMediaElement>();
const mediaCallbacks = new Map<string, (element: unknown) => void>();
useResizeObserver(stage, entries => { const rect = entries[0]?.contentRect; if (rect) { size.width = Math.max(0, rect.width); size.height = Math.max(0, rect.height); } });
const frameSize = computed(() => { const [w, h] = props.format.split(':').map(Number), aspect = w! / h!, width = Math.min(size.width, size.height * aspect); return { width: `${width}px`, height: `${width / aspect}px` }; });
const active = computed(() => props.timeline.tracks.flatMap(track => orderedTransitionItems(track).filter(item => props.current >= item.startMs && props.current < item.startMs + item.durationMs).map(item => ({ item, track }))));
// Warm the next source before its cut. It stays paused, hidden and silent.
const rendered = computed(() => {
  const rows = props.timeline.tracks.map(track => ({ track, items: orderedTransitionItems(track) }));
  const next = rows.flatMap(({ track, items }) => { const item = items.find(value => value.kind !== 'text' && value.startMs > props.current && value.startMs <= props.current + 2000); return item ? [{ item, track }] : []; }).sort((a, b) => a.item.startMs - b.item.startMs).slice(0, 4);
  const warm = new Set(next.map(value => value.item.id));
  return rows.flatMap(({ track, items }) => items.filter(item => warm.has(item.id) || props.current >= item.startMs && props.current < item.startMs + item.durationMs).map(item => ({ item, track })));
});
const frameHeight = computed(() => Number.parseFloat(frameSize.value.height));
let drag: { id: string; pointerX: number; pointerY: number; item: ClipTimelineItem; width: number; height: number; resize: boolean; overflowX: number; overflowY: number; crop: boolean; element: HTMLElement } | null = null;

function style(item: ClipTimelineItem) { const effect = transitionVisual(item, props.current); return { left: `${item.x * 100}%`, top: `${item.y * 100}%`, width: `${item.width * 100}%`, height: `${item.height * 100}%`, opacity: item.opacity * effect.opacityMultiplier, transform: effect.translateXFraction ? `translateX(${effect.translateXFraction * 100}%)` : undefined, clipPath: effect.clipInsetLeft || effect.clipInsetRight ? `inset(0 ${effect.clipInsetRight * 100}% 0 ${effect.clipInsetLeft * 100}%)` : undefined }; }
function textStyle(item: ClipTimelineItem) { return { color: item.color, background: item.font ? undefined : item.background, fontFamily: 'Arial, sans-serif', fontSize: `${item.fontSize * frameHeight.value / 1080}px`, fontWeight: item.fontWeight, textAlign: item.align, justifyContent: item.align === 'left' ? 'flex-start' : item.align === 'right' ? 'flex-end' : 'center' }; }
function setMedia(id: string, element: unknown) { if (element instanceof HTMLMediaElement) { media.set(id, element); void nextTick(() => sync()); } else { media.get(id)?.pause(); media.delete(id); } }
function mediaRef(id: string) { let callback = mediaCallbacks.get(id); if (!callback) { callback = element => setMedia(id, element); mediaCallbacks.set(id, callback); } return callback; }
function sync() {
  for (const { item, track } of rendered.value) {
    const element = media.get(item.id); if (!element) continue;
    const showing = props.current >= item.startMs;
    element.muted = props.muted || track.muted || item.muted; element.volume = clamp(item.volume * audioFadeGain(item, props.current), 0, 1);
    const time = (item.inMs + Math.max(0, props.current - item.startMs)) / 1000;
    if (element.readyState > 0 && (!props.playing || Math.abs(element.currentTime - time) > .14)) {
      try { element.currentTime = time; } catch { /* Metadata is still loading. */ }
    }
    if (props.playing && showing && element.paused) void element.play().catch(() => {}); else if ((!props.playing || !showing) && !element.paused) element.pause();
  }
}
watch(() => [props.current, props.playing, props.muted, props.timeline], () => { void nextTick(sync); }, { deep: true });
watch(() => props.timeline.tracks.flatMap(track => track.items.map(item => item.id)), ids => { const available = new Set(ids); for (const id of mediaCallbacks.keys()) if (!available.has(id)) mediaCallbacks.delete(id); });
function begin(event: PointerEvent, item: ClipTimelineItem, resize = false) {
  event.stopPropagation(); emit('select', item.id);
  // Keep the arrow keys on this item after a click; the drag below cancels the native focus.
  (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-preview-item]')?.focus({ preventScroll: true });
  const track = props.timeline.tracks.find(value => value.items.some(i => i.id === item.id));
  if (props.disabled || track?.locked || !frame.value || event.button !== 0) return;
  event.preventDefault(); const rect = frame.value.getBoundingClientRect();
  const video = media.get(item.id), image = (event.currentTarget as HTMLElement).querySelector('img'), sourceWidth = video instanceof HTMLVideoElement ? video.videoWidth : image?.naturalWidth ?? 0, sourceHeight = video instanceof HTMLVideoElement ? video.videoHeight : image?.naturalHeight ?? 0;
  const scale = sourceWidth && sourceHeight ? Math.max(rect.width / sourceWidth, rect.height / sourceHeight) : 1;
  const overflowX = Math.max(0, sourceWidth * scale - rect.width), overflowY = Math.max(0, sourceHeight * scale - rect.height);
  const crop = !resize && item.fit === 'cover' && item.kind !== 'text' && item.width === 1 && item.height === 1 && (overflowX > 1 || overflowY > 1);
  drag = { id: item.id, pointerX: event.clientX, pointerY: event.clientY, item: { ...item }, width: rect.width, height: rect.height, resize, overflowX, overflowY, crop, element: event.currentTarget as HTMLElement };
  emit('begin'); dragging.value = !resize && !crop; drag.element.setPointerCapture(event.pointerId);
}
function move(event: PointerEvent) {
  if (!drag) return;
  const dx = (event.clientX - drag.pointerX) / drag.width, dy = (event.clientY - drag.pointerY) / drag.height;
  if (drag.crop && drag.item.reframe?.keyframes.length && drag.overflowX > 1) { const shift = -(event.clientX - drag.pointerX) / (drag.width + drag.overflowX); emit('patch', drag.id, { positionY: drag.overflowY > 1 ? Math.round(clamp(drag.item.positionY - (event.clientY - drag.pointerY) / drag.overflowY, 0, 1) * 1000) / 1000 : drag.item.positionY, reframe: { mode: 'speaker', keyframes: drag.item.reframe.keyframes.map(frame => ({ atMs: frame.atMs, x: Math.round(clamp(frame.x + shift, 0, 1) * 10000) / 10000 })) } }); }
  else if (drag.crop) emit('patch', drag.id, { positionX: drag.overflowX > 1 ? Math.round(clamp(drag.item.positionX - (event.clientX - drag.pointerX) / drag.overflowX, 0, 1) * 1000) / 1000 : drag.item.positionX, positionY: drag.overflowY > 1 ? Math.round(clamp(drag.item.positionY - (event.clientY - drag.pointerY) / drag.overflowY, 0, 1) * 1000) / 1000 : drag.item.positionY });
  else if (drag.resize) emit('patch', drag.id, { width: Math.round(clamp(drag.item.width + dx, .02, 1 - drag.item.x) * 1000) / 1000, height: Math.round(clamp(drag.item.height + dy, .02, 1 - drag.item.y) * 1000) / 1000 });
  else {
    // The middle of the frame pulls a box into line within 2%.
    let x = clamp(drag.item.x + dx, 0, 1 - drag.item.width), y = clamp(drag.item.y + dy, 0, 1 - drag.item.height);
    guides.x = Math.abs(x + drag.item.width / 2 - .5) < .02; guides.y = Math.abs(y + drag.item.height / 2 - .5) < .02;
    if (guides.x) x = clamp(.5 - drag.item.width / 2, 0, 1 - drag.item.width);
    if (guides.y) y = clamp(.5 - drag.item.height / 2, 0, 1 - drag.item.height);
    emit('patch', drag.id, { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 });
  }
}
function end() { guides.x = guides.y = false; dragging.value = false; if (drag) { drag = null; emit('end'); } }
function nudge(event: KeyboardEvent, item: ClipTimelineItem) {
  const step = event.shiftKey ? .05 : .01, delta = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[event.key];
  if (!delta || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault(); event.stopPropagation();
  if (!props.disabled) emit('nudge', item.id, delta[0]!, delta[1]!);
}
const label = (item: ClipTimelineItem) => item.captions ? 'Captions' : item.kind === 'text' ? `Text ${item.text?.slice(0, 40) ?? ''}` : item.name;
onBeforeUnmount(() => { for (const element of media.values()) element.pause(); media.clear(); });
</script>

<template>
  <section ref="stage" class="nle-preview-stage" aria-label="Video preview" @pointerdown.self="emit('select', null)">
    <div ref="frame" class="nle-preview-frame" :style="{ ...frameSize, background: timeline.background }" data-testid="clip-preview" @pointerdown.self="emit('select', null)">
      <template v-for="{ item, track } in rendered" :key="item.id">
        <audio v-if="item.kind === 'audio'" :ref="mediaRef(item.id)" :src="sourceUrl(item)" :muted="muted || item.muted || track.muted" preload="auto" @loadedmetadata="sync" @error="emit('error', `Could not play ${item.name}. The original media is unchanged.`)" />
        <div v-else class="nle-visual-item" :class="{ 'nle-text-item': item.kind === 'text', 'is-picked': selectedId === item.id }" :style="{ ...style(item), ...(item.kind === 'text' ? textStyle(item) : {}), visibility: track.hidden || current < item.startMs ? 'hidden' : 'visible', cursor: disabled || track.locked ? 'default' : 'move' }"
          :data-preview-item="item.id" role="button" :tabindex="track.hidden ? -1 : 0" :aria-label="label(item)" :aria-pressed="selectedId === item.id"
          @pointerdown="begin($event, item)" @pointermove="move" @pointerup="end" @pointercancel="end" @lostpointercapture="end" @keydown="nudge($event, item)" @focus="selectedId !== item.id && emit('select', item.id)" @dblclick="item.kind === 'text' && !item.captions && emit('text', item.id)">
          <video v-if="item.kind === 'video'" :ref="mediaRef(item.id)" :src="sourceUrl(item)" :muted="muted || item.muted || track.muted" playsinline preload="auto" :style="{ objectFit: item.fit, objectPosition: objectPosition(item) }" @loadedmetadata="remember(item, $event)" @error="emit('error', `Could not play ${item.name}. Try a Chromium browser or download the original.`)" />
          <img v-else-if="item.kind === 'image'" :src="sourceUrl(item)" alt="" draggable="false" :style="{ objectFit: item.fit, objectPosition: item.fit === 'contain' ? '50% 50%' : `${item.positionX * 100}% ${item.positionY * 100}%` }" />
          <CaptionCanvas v-else-if="item.captions" :captions="item.captions" :local-ms="current - item.startMs" :format="format" :width="item.width" :height="item.height" />
          <TitleCanvas v-else-if="item.font" :item="item" :format="format" :width="item.width" :height="item.height" />
          <span v-else style="width: 100%; overflow-wrap: break-word">{{ item.text }}</span>
          <div v-if="selectedId === item.id && !disabled && !track.locked" class="nle-selection"><button tabindex="-1" aria-label="Resize selected element" @pointerdown="begin($event, item, true)" @pointermove="move" @pointerup="end" @pointercancel="end" @lostpointercapture="end" /></div>
        </div>
      </template>
      <span v-if="!active.length" class="nle-blank-frame" aria-label="No clip at playhead"><Film :size="22" /></span>
      <i v-if="guides.x" class="nle-guide nle-guide-x" aria-hidden="true" /><i v-if="guides.y" class="nle-guide nle-guide-y" aria-hidden="true" />
      <div v-if="zones || dragging" class="nle-safe-zones" :data-format="format" aria-hidden="true"><i class="top" /><i class="bottom" /><i class="side" /></div>
    </div>
  </section>
</template>
