<script setup lang="ts">
import { ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { toast } from 'vue-sonner';
import { useOpenWorkflow } from '@/composables/useOpenWorkflow';
import { useWorkflows, workflowNow } from '@/lib/workflow-client';
import { useMusicStore } from '@/stores/music';
import type { WorkflowCommand } from '../../../../shared/workflows';
import WorkflowStrip from './WorkflowStrip.vue';

/** The workflow that is running, on every page, and what this window does for it. */
const { run, now, news, command: send } = useWorkflows(), openWorkflow = useOpenWorkflow(), busy = ref(false);
async function command(type: WorkflowCommand['type']) {
  busy.value = true;
  try { await send(type); } catch (error) { toast.error((error as Error).message); } finally { busy.value = false; }
}

/** The lists keep the room for the strip at their end until another page opens: without it their last lines would move away
 * from under a finger. */
const route = useRoute();
watch(() => route.fullPath, () => { if (!run.value) document.documentElement.style.removeProperty('--strip-room'); }, { flush: 'post' });

/** Background music belongs to the window that plays it, so that one fades it. Not for a fade from long ago. */
const FRESH_MS = 10_000;
watch(() => news.value?.music ?? 0, at => { if (at && workflowNow() - at < FRESH_MS) { const music = useMusicStore(); if (music.playing || music.starting) music.pause(); } });
</script>

<template><WorkflowStrip v-if="run" :key="run.id" :run="run" :now="now" :busy="busy" @command="command" @open="openWorkflow(run.workflowId)" /></template>
