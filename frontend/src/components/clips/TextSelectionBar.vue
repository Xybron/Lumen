<script setup lang="ts">
import { computed } from 'vue';
import { RotateCcw, Scissors } from 'lucide-vue-next';
import type { SelectionSummary } from '@/lib/transcript-view';

// Words chosen in the transcript: how many, how long they are heard, and Cut or, once they are all cut, Restore.
const props = defineProps<{ summary: SelectionSummary; disabled: boolean }>();
const emit = defineEmits<{ toggle: [] }>();
const detail = computed(() => {
  const count = props.summary.words.length, words = `${count} ${count === 1 ? 'word' : 'words'}`;
  return props.summary.cut ? `${words} · cut` : `${words} · ${(props.summary.heardMs / 1000).toFixed(1)} s`;
});
</script>

<template>
  <div class="text-selection-bar">
    <span>{{ detail }}</span>
    <button type="button" class="clip-button" :disabled="disabled" :title="summary.cut ? 'Put these words back' : 'Cut · Delete'" @click="emit('toggle')">
      <RotateCcw v-if="summary.cut" :size="14" /><Scissors v-else :size="14" />{{ summary.cut ? 'Restore' : 'Cut' }}
    </button>
  </div>
</template>
