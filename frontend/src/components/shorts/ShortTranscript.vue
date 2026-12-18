<script setup lang="ts">
import InfoTip from './InfoTip.vue';
import TranscriptText from '@/components/clips/TranscriptText.vue';
import type { Passage } from '@/lib/clip-text-edit';
import type { CaptionLink, TextSelection } from '@/lib/transcript-view';

// The short's words as spoken: the current one is lit while it plays; cut words and long pauses can go or come back.
defineProps<{ passages: readonly Passage[]; links: ReadonlyMap<string, CaptionLink>; selection: TextSelection | null; atMs: number; playing: boolean; pauses: number; disabled: boolean }>();
const emit = defineEmits<{ pick: [passage: string, index: number, extend: boolean]; pause: [passage: string, index: number] }>();
</script>

<template>
  <aside class="short-transcript" aria-label="Transcript">
    <div class="short-panel-head">
      <h2>Transcript</h2>
      <InfoTip label="About the transcript" text="Click a word to jump to it. Shift-click to choose more, then cut them. Cut words stay struck through, to put back." />
      <span v-if="pauses" class="short-pause-count">{{ pauses }} {{ pauses === 1 ? 'pause' : 'pauses' }}</span>
    </div>
    <TranscriptText class="short-words" :passages="passages" :links="links" :selection="selection" :at-ms="atMs" :playing="playing" :disabled="disabled"
      @pick="(passage, index, extend) => emit('pick', passage, index, extend)" @pause="(passage, index) => emit('pause', passage, index)" />
  </aside>
</template>
