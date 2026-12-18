<script setup lang="ts">
import { computed } from 'vue';
import { AudioLines, CheckCircle2, Clock3, RotateCcw } from 'lucide-vue-next';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import type { ClipTranscriptStatus } from '../../../../shared/clips';

const props = defineProps<{ status: ClipTranscriptStatus | null | undefined; name?: string; disabled: boolean; requesting?: boolean }>();
const emit = defineEmits<{ transcribe: [retry: boolean] }>();
const label = computed(() => {
  const status = props.status;
  if (!status) return 'Not transcribed yet';
  if (status.status === 'complete') return status.improving !== undefined ? `Improving transcript · ${Math.round(status.improving * 100)}%` : `Transcribed · ${status.wordCount?.toLocaleString() ?? 0} words`;
  if (status.status === 'transcribing') return `Transcribing · ${Math.round(status.progress * 100)}%`;
  if (status.status === 'waiting-live') return 'Waiting for Studio to be idle';
  if (status.status === 'queued') return 'Queued on this station';
  return 'Transcription stopped';
});
// A finished transcript stays usable while a more accurate model redoes it.
const progress = computed(() => props.status?.improving ?? props.status?.progress ?? 0);
const working = computed(() => props.status?.status === 'transcribing' || props.status?.improving !== undefined);
</script>

<template>
  <div class="nle-transcript-status" :data-status="status?.status ?? 'none'">
    <div class="nle-transcript-line">
      <CheckCircle2 v-if="status?.status === 'complete'" :size="14" class="is-ready" />
      <SkeletonIndicator v-else-if="status?.status === 'transcribing' || status?.status === 'queued'" />
      <Clock3 v-else-if="status?.status === 'waiting-live'" :size="14" />
      <AudioLines v-else :size="14" />
      <div><strong>{{ label }}</strong><small v-if="name">{{ name }}</small></div>
      <button v-if="!status" class="clip-button clip-button-primary" :disabled="disabled || requesting" @click="emit('transcribe', false)">Transcribe</button>
      <button v-else-if="status.status === 'error'" class="clip-button" :disabled="disabled || requesting" @click="emit('transcribe', true)"><RotateCcw :size="12" />Retry</button>
    </div>
    <div v-if="working" class="nle-progress" role="progressbar" aria-label="Transcription progress" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${Math.max(3, progress * 100)}%` }" /></div>
    <p v-if="status?.status === 'waiting-live' || status?.status === 'error'" class="clips-subtle">{{ status.status === 'error' ? status.error : status.waitMessage || 'Transcription starts automatically when live production ends.' }}</p>
    <p v-else-if="!status" class="clips-subtle">Runs privately on this station and starts when Studio is idle. A 40-minute sermon takes a few minutes.</p>
  </div>
</template>
