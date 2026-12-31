<script setup lang="ts">
import { ref } from 'vue';
import { Copy, MoreHorizontal, Pencil, Trash2 } from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { WorkflowActions } from '@/composables/useWorkflowActions';
import { WORKFLOW_LIMITS } from '../../../../shared/workflows.js';
import type { Workflow } from '../../../../shared/workflows';

/** Rename, duplicate and delete, for one workflow of the list. */
const props = defineProps<{ workflow: Workflow; actions: WorkflowActions }>();
const open = ref(false), renaming = ref(false), saving = ref(false), name = ref('');
function rename() { name.value = props.workflow.name; renaming.value = true; }
async function save() {
  const wanted = name.value.trim();
  if (!wanted || saving.value) return;
  saving.value = true;
  try { if (wanted === props.workflow.name || await props.actions.rename(props.workflow, wanted)) renaming.value = false; } finally { saving.value = false; }
}
defineExpose({ open: () => { open.value = true; }, rename });
</script>

<template>
  <DropdownMenu v-model:open="open">
    <DropdownMenuTrigger as-child><button type="button" class="workflow-more" :aria-label="`Options for ${workflow.name}`" :title="`Options for ${workflow.name}`"><MoreHorizontal :size="15" /></button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" side="right" :side-offset="6" class="w-44">
      <DropdownMenuItem @select="rename"><Pencil :size="14" />Rename</DropdownMenuItem>
      <DropdownMenuItem @select="actions.duplicate(workflow)"><Copy :size="14" />Duplicate</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem class="text-red-300" @select="actions.destroy(workflow)"><Trash2 :size="14" />Delete workflow</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
  <Dialog v-model:open="renaming"><DialogContent class="sm:max-w-sm"><DialogHeader><DialogTitle>Rename workflow</DialogTitle><DialogDescription>Use a name that is easy to recognise during a service.</DialogDescription></DialogHeader>
    <form class="grid gap-4" @submit.prevent="save"><input v-model="name" aria-label="Workflow name" :maxlength="WORKFLOW_LIMITS.name" class="workflow-name-field" autofocus :disabled="saving" /><DialogFooter><Button type="button" variant="ghost" @click="renaming = false">Cancel</Button><Button type="submit" variant="accent" :disabled="!name.trim() || saving">Save name</Button></DialogFooter></form></DialogContent></Dialog>
</template>

<style scoped>
.workflow-more { display: flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 30px; border-radius: 6px; color: var(--text-muted); }
.workflow-more:hover, .workflow-more[data-state="open"] { background: #ffffff0a; color: var(--text-primary); }
.workflow-more:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.workflow-name-field { width: 100%; height: 36px; padding: 0 10px; border: 1px solid var(--border-glow); border-radius: 7px; background: var(--surface-2); }
.workflow-name-field:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
