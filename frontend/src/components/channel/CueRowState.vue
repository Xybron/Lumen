<script setup lang="ts">
import { ArrowRight } from 'lucide-vue-next';

// The one place in a verse or section row that says what it is right now.
defineProps<{ live: boolean; prepared: boolean }>();
</script>

<template>
  <span v-if="live || prepared" class="cue-row-state" :class="live ? 'is-live' : 'is-prepared'">{{ live ? 'Live' : 'Prepared' }}</span>
  <span v-else class="cue-row-state is-hint" aria-hidden="true">Prepare<ArrowRight :size="12" /></span>
</template>

<style scoped>
.cue-row-state { display: inline-flex; align-items: center; gap: 4px; flex: none; margin-left: auto; font-size: 10px; font-weight: 500; line-height: 18px; color: var(--text-muted); }
.cue-row-state.is-live { color: var(--status-live); }
.cue-row-state.is-prepared { color: var(--accent); }
.cue-row-state.is-hint { opacity: 0; }
:is(button:hover, button:focus-visible) .cue-row-state.is-hint { opacity: 1; }
</style>
