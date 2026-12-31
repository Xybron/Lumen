<script setup lang="ts">
import { computed, watch } from 'vue';
import { useWorkflowShows } from '@/composables/useWorkflowShows';
import { useWorkflows, workflowNow } from '@/lib/workflow-client';
import { runWords } from '@/lib/workflow-words';
import { useMusicStore } from '@/stores/music';

/** What a running workflow does on every page without anything to see: its tab on the dock says the rest. */
const { news, run, now } = useWorkflows(), { screenName } = useWorkflowShows();
const spoken = computed(() => { const words = run.value && runWords(run.value, now.value, screenName); return words ? `${words.title}. ${words.text}` : ''; });

/** Background music belongs to the window that plays it, so that one fades it. Not for a fade from long ago. */
const FRESH_MS = 10_000;
watch(() => news.value?.music ?? 0, at => { if (at && workflowNow() - at < FRESH_MS) { const music = useMusicStore(); if (music.playing || music.starting) music.pause(); } });
</script>

<template><Teleport to="body"><p class="sr-only" aria-live="polite">{{ spoken }}</p></Teleport></template>
