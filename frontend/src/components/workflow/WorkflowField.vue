<script setup lang="ts">
import { computed } from 'vue';
import { ArrowUpRight } from 'lucide-vue-next';
import { useOpenWorkflow } from '@/composables/useOpenWorkflow';
import { useWorkflows } from '@/lib/workflow-client';
import WorkflowMini from './WorkflowMini.vue';

/** The chosen workflow by its shape and its name, to choose another one or to open it. */
const props = defineProps<{ label: string; value: string }>();
const emit = defineEmits<{ choose: [id: string] }>();
const { workflows, loaded } = useWorkflows(), open = useOpenWorkflow();
const chosen = computed(() => workflows.value.find(({ id }) => id === props.value));
</script>

<template>
  <div class="workflow-field">
    <WorkflowMini v-if="chosen" :flow="chosen" />
    <select :value="value" :aria-label="label" :disabled="!loaded" @change="emit('choose', ($event.target as HTMLSelectElement).value)">
      <option v-if="!chosen" :value="value">{{ loaded ? 'Missing workflow' : 'A workflow' }}</option>
      <option v-for="workflow in workflows" :key="workflow.id" :value="workflow.id">{{ workflow.name }}</option>
    </select>
    <button v-if="chosen" type="button" class="workflow-field-open" :title="`Open ${chosen.name}`" :aria-label="`Open ${chosen.name}`" @click="open(chosen.id)"><ArrowUpRight :size="15" /></button>
  </div>
</template>

<style scoped>
.workflow-field { display: flex; align-items: center; gap: 8px; min-width: 0; }
.workflow-field select { flex: 1; min-width: 0; }
.workflow-field-open { display: grid; flex: none; place-items: center; width: 28px; height: 30px; margin: 0 -4px 0 -2px; border-radius: 6px; color: var(--text-muted); }
.workflow-field-open:hover { background: #ffffff0a; color: var(--text-primary); }
.workflow-field-open:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
</style>
