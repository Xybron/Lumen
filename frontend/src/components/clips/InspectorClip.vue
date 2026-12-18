<script setup lang="ts">
import { computed } from 'vue';
import { BringToFront, SendToBack, Volume2, VolumeX } from 'lucide-vue-next';
import InfoTip from '@/components/shorts/InfoTip.vue';
import type { ClipFormat, ClipTimelineItem } from '../../../../shared/clips';
import { fadeChoice, fadePatch, type FadeChoice, type InspectorKind } from '@/lib/clip-editor';
import { canReframe } from '@/lib/clip-reframe';

// A video, image or sound clip. Sliders preview live and settle as one undo step.
const props = defineProps<{ item: ClipTimelineItem; kind: InspectorKind; format: ClipFormat; disabled: boolean; framing: { itemId: string; progress: number } | null; layer: { back: boolean; forward: boolean } }>();
const emit = defineEmits<{ patch: [patch: Partial<ClipTimelineItem>]; live: [patch: Partial<ClipTimelineItem>]; settle: []; order: [direction: number]; follow: [on: boolean]; cancel: [] }>();
const FADES: { id: FadeChoice; label: string }[] = [{ id: 'none', label: 'None' }, { id: 'in', label: 'In' }, { id: 'out', label: 'Out' }, { id: 'both', label: 'Both' }];
const visual = computed(() => props.item.kind === 'video' || props.item.kind === 'image');
const sound = computed(() => props.item.kind === 'video' || props.item.kind === 'audio');
const following = computed(() => !!props.item.reframe?.keyframes.length);
const followable = computed(() => props.item.kind === 'video' && props.item.fit === 'cover' && (following.value || canReframe(props.item, props.format)));
const progress = computed(() => props.framing?.itemId === props.item.id ? props.framing.progress : null);
const moved = computed(() => props.item.x !== 0 || props.item.y !== 0 || props.item.width !== 1 || props.item.height !== 1 || props.item.positionX !== .5 || props.item.positionY !== .5);
const value = (event: Event) => Number((event.target as HTMLInputElement).value);
</script>

<template>
  <div class="short-options">
    <div v-if="visual" class="short-row"><span>Frame</span>
      <div class="short-segments" role="group" aria-label="Frame fit">
        <button type="button" :aria-pressed="item.fit === 'cover'" :disabled="disabled" title="Fill the frame, cropping the edges" @click="emit('patch', { fit: 'cover' })">Fill</button>
        <button type="button" :aria-pressed="item.fit === 'contain'" :disabled="disabled" title="Show the whole picture" @click="emit('patch', { fit: 'contain' })">Fit</button>
      </div>
    </div>
    <div v-if="followable" class="inspector-toggle-row">
      <span>Follow speaker<InfoTip label="About Follow speaker" text="Pans the crop to keep the speaker in the middle of the picture, even when they walk." /></span>
      <input type="checkbox" role="switch" class="inspector-switch" aria-label="Follow speaker" :checked="following || progress !== null" :disabled="disabled || (!!framing && progress === null)" @change="progress !== null ? emit('cancel') : emit('follow', !following)" />
    </div>
    <div v-if="progress !== null" class="nle-progress" role="progressbar" aria-label="Finding the speaker" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${Math.max(3, progress * 100)}%` }" /></div>
    <div v-if="sound" class="short-row"><span>Volume</span>
      <div class="nle-slider">
        <button type="button" class="clip-icon-button" :aria-pressed="item.muted" :aria-label="item.muted ? 'Unmute clip' : 'Mute clip'" :disabled="disabled" @click="emit('patch', { muted: !item.muted })"><VolumeX v-if="item.muted" :size="14" /><Volume2 v-else :size="14" /></button>
        <input type="range" min="0" max="1" step="0.01" :value="item.volume" aria-label="Clip volume" :disabled="disabled || item.muted" @input="emit('live', { volume: value($event) })" @change="emit('settle')" />
        <output>{{ Math.round(item.volume * 100) }}%</output>
      </div>
    </div>
    <div v-if="sound" class="short-row"><span>Fade</span>
      <div class="short-segments" role="group" aria-label="Sound fade">
        <button v-for="fade in FADES" :key="fade.id" type="button" :aria-pressed="fadeChoice(item) === fade.id" :disabled="disabled" @click="emit('patch', fadePatch(item, fade.id))">{{ fade.label }}</button>
      </div>
    </div>
    <div v-if="kind === 'overlay'" class="short-row"><span>Opacity</span>
      <div class="nle-slider">
        <input type="range" min="0" max="1" step="0.01" :value="item.opacity" aria-label="Element opacity" :disabled="disabled" @input="emit('live', { opacity: value($event) })" @change="emit('settle')" />
        <output>{{ Math.round(item.opacity * 100) }}%</output>
      </div>
    </div>
    <div v-if="kind === 'overlay'" class="short-row"><span>Layer</span>
      <div class="nle-buttons">
        <button type="button" class="clip-button clip-button-quiet" :disabled="disabled || !layer.back" @click="emit('order', -1)"><SendToBack :size="13" />Back</button>
        <button type="button" class="clip-button clip-button-quiet" :disabled="disabled || !layer.forward" @click="emit('order', 1)"><BringToFront :size="13" />Forward</button>
      </div>
    </div>
    <button v-if="visual && moved && !following" type="button" class="clip-link nle-reset" :disabled="disabled" @click="emit('patch', { x: 0, y: 0, width: 1, height: 1, positionX: .5, positionY: .5 })">Reset position</button>
  </div>
</template>
