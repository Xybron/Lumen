<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ClipFormat, ClipTimeline, ClipTimelineItem, ClipTranscriptStatus } from '../../../../shared/clips';
import EditorTranscriptStatus from './EditorTranscriptStatus.vue';
import TextSelectionBar from './TextSelectionBar.vue';
import TranscriptSuggestions from './TranscriptSuggestions.vue';
import TranscriptText from './TranscriptText.vue';
import { useTextEditing } from '@/composables/useTextEditing';
import { useScriptureCards } from '@/composables/useScriptureCards';
import type { Transcript } from '@/lib/clip-text-edit';
import type { TextSelection } from '@/lib/transcript-view';

// Edit by text: the main track's speech as words. Cutting words cuts the picture under them; captions and layers follow.
const props = defineProps<{
  timeline: ClipTimeline; format: ClipFormat; current: number; disabled: boolean; requesting: boolean; playing: boolean;
  recordings: { id: string; name: string; status: ClipTranscriptStatus | null | undefined }[];
  transcript: Transcript; sourceDuration: (item: ClipTimelineItem) => number;
  /** Runs one undoable change; true when it changed the project. */
  apply: (change: (timeline: ClipTimeline) => boolean) => boolean;
}>();
const emit = defineEmits<{ seek: [ms: number]; pause: []; select: [id: string]; transcribe: [recordingId: string, retry: boolean] }>();
const selection = ref<TextSelection | null>(null);
const text = useTextEditing({
  timeline: () => props.timeline, transcript: id => props.transcript(id), sourceDuration: item => props.sourceDuration(item), selection,
  apply: change => props.apply(change), at: () => props.current, seek: ms => emit('seek', ms), pause: () => emit('pause'),
});
const verses = useScriptureCards({
  timeline: () => props.timeline, recordings: () => props.recordings.filter(recording => recording.status?.status === 'complete').map(recording => recording.id),
  format: () => props.format, apply: change => props.apply(change), select: id => emit('select', id), seek: ms => emit('seek', ms),
});
const suggestions = computed(() => [...verses.suggestions.value, ...text.suggestions.value]);
const missing = computed(() => props.recordings.filter(recording => recording.status?.status !== 'complete'));
// Delete cuts the words chosen; it never reaches the timeline from here.
function keydown(event: KeyboardEvent) {
  if (event.metaKey || event.ctrlKey || event.altKey || !(event.target as HTMLElement | null)?.closest('.transcript-word')) return;
  if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); if (!props.disabled) text.cut(); }
  else if (event.key === 'Escape' && selection.value) { event.preventDefault(); selection.value = null; }
}
</script>

<template>
  <div class="nle-bin-scroll nle-transcript-panel" @keydown="keydown">
    <EditorTranscriptStatus v-for="recording in missing" :key="recording.id" :status="recording.status" :name="recordings.length > 1 ? recording.name : undefined" :disabled="disabled" :requesting="requesting"
      @transcribe="retry => emit('transcribe', recording.id, retry)" />
    <p v-if="!recordings.length" class="nle-empty-note">Add a recording to the main track to edit it by its words.</p>
    <TranscriptSuggestions :items="suggestions" :disabled="disabled" />
    <TranscriptText v-if="text.passages.value.length" :passages="text.passages.value" :links="text.links.value" :selection="selection" :at-ms="current" :playing="playing" :disabled="disabled"
      @pick="text.pick" @pause="text.togglePause" />
  </div>
  <div v-if="text.summary.value" class="nle-transcript-actions"><TextSelectionBar :summary="text.summary.value" :disabled="disabled" @toggle="text.toggle" /></div>
</template>
