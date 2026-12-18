<script setup lang="ts">
import { computed } from 'vue';
import { X } from 'lucide-vue-next';
import type { ClipFormat, ClipTimeline, ClipTimelineItem, ClipTimelineTrack, ClipTransition } from '../../../../shared/clips';
import { clock, type InspectorKind } from '@/lib/clip-editor';
import ShortCaptionOptions from '@/components/shorts/ShortCaptionOptions.vue';
import InfoTip from '@/components/shorts/InfoTip.vue';
import InspectorClip from './InspectorClip.vue';
import InspectorText from './InspectorText.vue';
import InspectorTransition from './InspectorTransition.vue';

// Settings for whatever is selected, and nothing else.
const props = defineProps<{ timeline: ClipTimeline; format: ClipFormat; item: ClipTimelineItem; track: ClipTimelineTrack; kind: InspectorKind; disabled: boolean; framing: { itemId: string; progress: number } | null; previewing: boolean }>();
const emit = defineEmits<{
  close: []; patch: [patch: Partial<ClipTimelineItem>]; live: [patch: Partial<ClipTimelineItem>]; settle: []; order: [direction: number]; follow: [on: boolean]; cancel: [];
  transition: [value: ClipTransition | null]; transitionAll: [value: ClipTransition]; preview: []; edit: [mutation: (timeline: ClipTimeline) => void];
}>();
const TITLES: Record<InspectorKind, string> = { clip: 'Clip', overlay: 'Overlay', audio: 'Audio', text: 'Text', captions: 'Captions', transition: 'Transition' };
const title = computed(() => props.item.kind === 'image' && props.kind !== 'transition' ? 'Image' : TITLES[props.kind]);
const detail = computed(() => {
  const item = props.item;
  if (props.kind === 'transition') return `At ${clock(item.startMs)}`;
  if (props.kind === 'captions') return `${item.captions?.segments.length ?? 0} phrases`;
  return item.kind === 'video' || item.kind === 'audio' ? `${clock(item.inMs)} – ${clock(item.inMs + item.durationMs)}` : `${(item.durationMs / 1000).toFixed(1)} s`;
});
const index = computed(() => props.timeline.tracks.indexOf(props.track));
const layer = computed(() => ({ back: index.value >= 2, forward: index.value > 0 && index.value < props.timeline.tracks.length - 1 }));
</script>

<template>
  <aside class="nle-inspector short-inspector" aria-label="Properties">
    <header class="short-panel-head">
      <h2>{{ title }}</h2><small class="nle-inspector-detail">{{ detail }}</small>
      <InfoTip v-if="kind === 'captions'" label="About captions" text="Drag the captions on the picture to move them, or pull the corner to resize. Edit the words in the Captions panel." />
      <button type="button" class="clip-icon-button" aria-label="Close properties" title="Close · Esc" @click="emit('close')"><X :size="15" /></button>
    </header>
    <InspectorTransition v-if="kind === 'transition'" :timeline="timeline" :track="track" :item="item" :disabled="disabled" :previewing="previewing" @apply="emit('transition', $event)" @apply-all="emit('transitionAll', $event)" @preview="emit('preview')" />
    <ShortCaptionOptions v-else-if="kind === 'captions'" :item="item" :format="format" :disabled="disabled" @edit="emit('edit', $event)" />
    <InspectorText v-else-if="kind === 'text'" :item="item" :disabled="disabled" @patch="emit('patch', $event)" @live="emit('live', $event)" @settle="emit('settle')" />
    <InspectorClip v-else :item="item" :kind="kind" :format="format" :disabled="disabled" :framing="framing" :layer="layer" @patch="emit('patch', $event)" @live="emit('live', $event)" @settle="emit('settle')" @order="emit('order', $event)" @follow="emit('follow', $event)" @cancel="emit('cancel')" />
  </aside>
</template>
