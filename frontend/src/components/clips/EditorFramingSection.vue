<script setup lang="ts">
import { computed } from 'vue';
import { Crosshair, RotateCcw, X } from 'lucide-vue-next';
import type { ClipFormat, ClipTimelineItem } from '../../../../shared/clips';
import { canReframe } from '@/lib/clip-reframe';

const props = defineProps<{ item: ClipTimelineItem; format: ClipFormat; disabled: boolean; progress: number | null }>();
const emit = defineEmits<{ analyse: []; clear: []; cancel: []; format: [value: ClipFormat] }>();
const following = computed(() => !!props.item.reframe?.keyframes.length);
const possible = computed(() => canReframe(props.item, props.format));
</script>

<template>
  <div class="nle-inspector-section nle-framing" data-testid="speaker-framing">
    <h3><span><Crosshair :size="12" />Speaker framing</span><span v-if="following" class="nle-live-chip">Following</span></h3>
    <template v-if="progress !== null">
      <div class="nle-progress" role="progressbar" aria-label="Finding the speaker" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${Math.max(3, progress * 100)}%` }" /></div>
      <p class="clips-subtle">Finding the speaker · {{ Math.round(progress * 100) }}%</p>
      <button class="clip-link" @click="emit('cancel')">Cancel</button>
    </template>
    <template v-else-if="following">
      <p class="clips-subtle">The crop pans smoothly to keep the speaker in the middle of this clip.</p>
      <div class="nle-toggle-row"><button class="clip-button" :disabled="disabled" @click="emit('analyse')"><RotateCcw :size="12" />Re-analyse</button><button class="clip-button clip-button-quiet" :disabled="disabled" @click="emit('clear')"><X :size="12" />Turn off</button></div>
    </template>
    <template v-else-if="possible">
      <p class="clips-subtle">Track the preacher through this clip and keep them centred, even when they walk.</p>
      <button class="clip-button clip-button-primary nle-wide-button" :disabled="disabled || item.fit !== 'cover'" data-testid="keep-speaker-centred" @click="emit('analyse')"><Crosshair :size="13" />Keep speaker centred</button>
      <p v-if="item.fit !== 'cover'" class="clips-subtle">Choose Fill frame to reframe.</p>
    </template>
    <template v-else>
      <p class="clips-subtle">This clip already shows the full width. Switch to a portrait or square frame to follow the speaker.</p>
      <div class="nle-toggle-row"><button class="clip-button clip-button-quiet" :disabled="disabled" @click="emit('format', '9:16')">Use 9:16</button><button class="clip-button clip-button-quiet" :disabled="disabled" @click="emit('format', '1:1')">Use 1:1</button></div>
    </template>
  </div>
</template>
