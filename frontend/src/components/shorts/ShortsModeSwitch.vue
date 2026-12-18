<script setup lang="ts">
import { computed } from 'vue';
import type { LocationQueryRaw } from 'vue-router';

// One recording, two ways to work on it: the full editor or the Shorts studio.
const props = defineProps<{ recordingId: string; current: 'edit' | 'shorts'; returnTo?: string | null }>();
const query = computed<LocationQueryRaw>(() => props.returnTo ? { returnTo: props.returnTo } : {});
</script>

<template>
  <nav class="clips-mode" aria-label="Mode">
    <RouterLink :to="{ name: 'clip-editor', params: { recordingId }, query }" :aria-current="current === 'edit' ? 'page' : undefined">Edit</RouterLink>
    <RouterLink :to="{ name: 'shorts-studio', params: { recordingId }, query }" :aria-current="current === 'shorts' ? 'page' : undefined">Shorts</RouterLink>
  </nav>
</template>
