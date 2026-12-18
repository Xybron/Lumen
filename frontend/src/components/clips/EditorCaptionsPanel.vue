<script setup lang="ts">
import { computed } from 'vue';
import { Captions, RefreshCw, Trash2 } from 'lucide-vue-next';
import type { ClipCaptions, ClipTimeline, ClipTimelineItem, ClipTranscriptStatus } from '../../../../shared/clips';
import { captionItem, editSegmentText, mergeWithNext, removeSegment, splitSegment } from '@/lib/clip-captions';
import EditorTranscriptStatus from './EditorTranscriptStatus.vue';
import CaptionPhraseList from './CaptionPhraseList.vue';

// Captions start here: generate them from speech, then edit any phrase. Their look is set on the picture.
type Mutation = (captions: ClipCaptions, item: ClipTimelineItem) => void;
const props = defineProps<{ timeline: ClipTimeline; current: number; disabled: boolean; recordings: { id: string; name: string; status: ClipTranscriptStatus | null | undefined }[]; ready: boolean; requesting: boolean }>();
const emit = defineEmits<{ generate: [preset: string]; transcribe: [recordingId: string, retry: boolean]; edit: [mutation: Mutation]; seek: [ms: number]; remove: [] }>();
const item = computed(() => captionItem(props.timeline));
const missing = computed(() => props.recordings.filter(recording => recording.status?.status !== 'complete'));
</script>

<template>
  <div class="nle-bin-scroll nle-captions-panel">
    <section v-if="!item?.captions" class="nle-captions-start">
      <EditorTranscriptStatus v-for="recording in recordings" :key="recording.id" :status="recording.status" :name="recordings.length > 1 ? recording.name : undefined" :disabled="disabled" :requesting="requesting" @transcribe="retry => emit('transcribe', recording.id, retry)" />
      <p v-if="!recordings.length" class="nle-empty-note">Add a recording to the main track to caption its speech.</p>
      <button class="clip-button clip-button-primary nle-wide-button" :disabled="disabled || !ready || !recordings.length || missing.length > 0" data-testid="generate-captions" @click="emit('generate', 'bold')"><Captions :size="14" />Generate captions</button>
    </section>
    <template v-else>
      <CaptionPhraseList :segments="item.captions.segments" :offset-ms="item.startMs" :current="current" :disabled="disabled" @seek="emit('seek', $event)"
        @text="(id, text) => emit('edit', value => { const segment = value.segments.find(entry => entry.id === id); if (segment) editSegmentText(segment, text); })"
        @split="id => emit('edit', value => { splitSegment(value, id); })" @merge="id => emit('edit', value => { mergeWithNext(value, id); })" @remove="id => emit('edit', value => removeSegment(value, id))" />
      <div class="nle-panel-actions">
        <button class="clip-button clip-button-quiet" :disabled="disabled || !ready" title="Rebuild the captions from the speech in the current cut" @click="emit('generate', item.captions.style.preset)"><RefreshCw :size="13" />Rebuild</button>
        <button class="clip-button clip-button-quiet" :disabled="disabled" @click="emit('remove')"><Trash2 :size="13" />Remove</button>
      </div>
    </template>
  </div>
</template>
