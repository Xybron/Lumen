<script setup lang="ts">
import { computed } from 'vue';
import { ArrowRightLeft, Play } from 'lucide-vue-next';
import type { ClipTimeline, ClipTimelineItem, ClipTimelineTrack, ClipTransition } from '../../../../shared/clips';
import { TRANSITION_PRESETS, transitionAtCut, transitionBulkSummary } from '@/lib/clip-transitions';

// The join between two clips: how the picture changes, and for how long.
const props = defineProps<{ timeline: ClipTimeline; track: ClipTimelineTrack; item: ClipTimelineItem; disabled: boolean; previewing: boolean }>();
const emit = defineEmits<{ apply: [transition: ClipTransition | null]; applyAll: [transition: ClipTransition]; preview: [] }>();
const LENGTHS = [250, 500, 1000];
const cut = computed(() => transitionAtCut(props.track, props.item.id));
const current = computed(() => props.item.transitionIn);
const enabled = computed(() => !props.disabled && cut.value.eligible);
const bulk = computed(() => current.value ? transitionBulkSummary(props.timeline, current.value) : null);
function choose(kind: ClipTransition['kind']) { if (enabled.value) emit('apply', { kind, durationMs: Math.min(current.value?.durationMs ?? 500, cut.value.maxDurationMs) }); }
</script>

<template>
  <div class="short-options">
    <p v-if="!cut.eligible" class="short-hint">{{ cut.reason }}</p>
    <div class="nle-transition-presets" role="group" aria-label="Transition style">
      <button type="button" :aria-pressed="!current" aria-label="No transition" :disabled="!enabled" @click="emit('apply', null)"><span class="nle-transition-demo" data-effect="cut"><i /></span><span>Cut</span></button>
      <button v-for="preset in TRANSITION_PRESETS" :key="preset.kind" type="button" :aria-pressed="current?.kind === preset.kind" :aria-label="`Apply ${preset.label} transition`" :title="preset.description" :disabled="!enabled" @click="choose(preset.kind)"><span class="nle-transition-demo" :data-effect="preset.kind"><i /><b /></span><span>{{ preset.label }}</span></button>
    </div>
    <div v-if="current" class="short-row"><span>Length</span>
      <div class="short-segments" role="group" aria-label="Transition length">
        <button v-for="ms in LENGTHS" :key="ms" type="button" :aria-pressed="current.durationMs === ms" :disabled="!enabled || ms > cut.maxDurationMs" @click="emit('apply', { ...current, durationMs: ms })">{{ ms / 1000 }} s</button>
      </div>
    </div>
    <div v-if="current" class="nle-buttons">
      <button type="button" class="clip-button" :aria-pressed="previewing" :disabled="!enabled" @click="emit('preview')"><Play :size="12" />Preview</button>
      <button type="button" class="clip-button clip-button-quiet" :disabled="!enabled || !bulk?.changed || !!bulk.reason" :title="bulk?.reason || `${bulk?.changed ?? 0} more ${bulk?.changed === 1 ? 'cut' : 'cuts'}`" @click="emit('applyAll', { ...current })"><ArrowRightLeft :size="12" />Apply to all cuts</button>
    </div>
  </div>
</template>
