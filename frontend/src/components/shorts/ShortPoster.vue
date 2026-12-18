<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { acquireTimelinePreview } from '@/lib/timeline-previews';

// A still from the recording, cropped like the short. The station makes it once and keeps it.
const props = defineProps<{ recordingId: string; atMs: number; position?: number }>();
const url = ref('');
let controller: AbortController | null = null;
watch(() => [props.recordingId, Math.floor(props.atMs / 100)], () => {
  controller?.abort(); url.value = '';
  const current = controller = new AbortController();
  void acquireTimelinePreview({ kind: 'recording', id: props.recordingId }, 'still', props.atMs, current.signal, state => { if (state.url && controller === current) url.value = state.url; })
    .then(lease => { if (lease.url && controller === current) url.value = lease.url; })
    .catch(() => { /* Released or unavailable: the card keeps its plain background. */ });
}, { immediate: true });
// Aborting releases the lease, so the shared cache may reuse its memory.
onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <img v-if="url" class="short-poster" :src="url" alt="" draggable="false" :style="{ objectPosition: `${(position ?? .5) * 100}% 50%` }" />
</template>

<style scoped>
.short-poster { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
</style>
