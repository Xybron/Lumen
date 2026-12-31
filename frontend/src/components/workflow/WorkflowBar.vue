<script setup lang="ts">
import { ref } from 'vue';
import { toast } from 'vue-sonner';
import { useOpenWorkflow } from '@/composables/useOpenWorkflow';
import { useWorkflows } from '@/lib/workflow-client';
import type { WorkflowCommand } from '../../../../shared/workflows';
import WorkflowStrip from './WorkflowStrip.vue';

/** The workflow that is running, whichever one is open. Its buttons are only on this page: everywhere else its tab on the
 * dock says how it goes, and leads here. */
const { run, now, command: send } = useWorkflows(), openWorkflow = useOpenWorkflow(), busy = ref(false);
async function command(type: WorkflowCommand['type']) {
  busy.value = true;
  try { await send(type); } catch (error) { toast.error((error as Error).message); } finally { busy.value = false; }
}
</script>

<template><WorkflowStrip v-if="run" :key="run.id" :run="run" :now="now" :busy="busy" @command="command" @open="openWorkflow(run.workflowId)" /></template>
