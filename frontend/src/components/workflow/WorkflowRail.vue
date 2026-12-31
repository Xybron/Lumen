<script setup lang="ts">
import { computed } from 'vue';
import { Plus, Workflow as WorkflowIcon } from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { useWorkflowPage } from '@/composables/useWorkflowPage';
import type { WorkflowActions } from '@/composables/useWorkflowActions';
import { WORKFLOW_LIMITS } from '../../../../shared/workflows.js';
import type { Workflow } from '../../../../shared/workflows';
import WorkflowMini from './WorkflowMini.vue';
import WorkflowRowMenu from './WorkflowRowMenu.vue';

/** Every workflow of this station, as in the lists of the other tools. */
defineProps<{ actions: WorkflowActions }>();
const { client, editor, draft } = useWorkflowPage();
const menus = new Map<string, { open: () => void }>();
/** The open one as it is now, saved or not. */
const rows = computed(() => client.workflows.value.map(workflow => workflow.id === draft.value?.id ? draft.value : workflow));
function about({ id, cards }: Workflow) {
  const run = client.run.value;
  if (run?.workflowId === id && run.state !== 'done') return run.state === 'paused' ? 'Paused' : 'Running';
  return cards.length === 2 ? '1 card' : `${cards.length - 1} cards`;
}
</script>

<template>
  <aside class="workflow-rail panel" aria-label="Workflows">
    <header><WorkflowIcon :size="15" /><h2>Workflows</h2><span>{{ rows.length }}</span></header>
    <div class="workflow-rows">
      <div v-for="workflow in rows" :key="workflow.id" class="workflow-row" :class="{ active: workflow.id === draft?.id, running: ['Running', 'Paused'].includes(about(workflow)) }" @contextmenu.prevent="menus.get(workflow.id)?.open()">
        <button type="button" :aria-current="workflow.id === draft?.id ? 'true' : undefined" @click="editor.open(workflow.id)"><WorkflowMini :flow="workflow" /><span><strong>{{ workflow.name }}</strong><small>{{ about(workflow) }}</small></span></button>
        <WorkflowRowMenu :ref="menu => { if (menu) menus.set(workflow.id, menu as any); else menus.delete(workflow.id); }" :workflow="workflow" :actions="actions" />
      </div>
    </div>
    <footer><Button variant="default" size="md" class="w-full justify-start !text-xs" :disabled="rows.length >= WORKFLOW_LIMITS.workflows" @click="actions.create()"><Plus :size="14" />New workflow</Button></footer>
  </aside>
</template>
