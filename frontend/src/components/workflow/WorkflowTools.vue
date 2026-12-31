<script setup lang="ts">
import { ArrowUpRight, ChevronDown, Maximize, Minus, Play, Plus, Redo2, Undo2, VolumeX, WandSparkles, Workflow as WorkflowIcon } from 'lucide-vue-next';
import { computed } from 'vue';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { keys } from '@/lib/platform-keys';
import { useWorkflowPage } from '@/composables/useWorkflowPage';
import type { WorkflowActions } from '@/composables/useWorkflowActions';
import WorkflowRowMenu from './WorkflowRowMenu.vue';

/** What floats over the canvas: adding, undoing and tidying on the left, starting on the right, zooming below. */
const props = defineProps<{ actions: WorkflowActions }>();
const { client, editor, draft, locked, run, view, starting, startable, start, rehearse } = useWorkflowPage();
const busy = computed(() => !!client.run.value && client.run.value.state !== 'done');
const percent = computed(() => `${Math.round(view.view.value.z * 100)}%`);
const undo = () => { if (editor.canUndo.value) editor.undo(); }, redo = () => { if (editor.canRedo.value) editor.redo(); };
const tidy = () => props.actions.tidyUp();
</script>

<template>
  <div class="workflow-float workflow-tools" :class="{ 'is-locked': locked }" role="toolbar" aria-label="Workflow">
    <DropdownMenu>
      <DropdownMenuTrigger as-child><button type="button" class="workflow-tool strong workflow-narrow workflow-which"><span>{{ draft?.name }}</span><ChevronDown :size="13" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="start" :side-offset="8" class="w-60">
        <DropdownMenuItem v-for="workflow in client.workflows.value" :key="workflow.id" :class="{ 'text-accent': workflow.id === draft?.id }" @select="editor.open(workflow.id)"><WorkflowIcon :size="14" />{{ workflow.id === draft?.id ? draft.name : workflow.name }}</DropdownMenuItem>
        <DropdownMenuSeparator /><DropdownMenuItem @select="actions.create()"><Plus :size="14" />New workflow</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <span v-if="draft" class="workflow-narrow"><WorkflowRowMenu :workflow="draft" :actions="actions" /></span>
    <template v-if="!locked">
      <span class="workflow-divider workflow-narrow" />
      <button type="button" class="workflow-tool strong" title="Add a scene or a slide" aria-label="Scene or slide" @click="actions.addShow()"><Plus :size="16" /><span class="workflow-word">Scene or slide</span></button>
      <button type="button" class="workflow-tool" title="Fade the background music out" aria-label="Music" @click="actions.addMusic()"><VolumeX :size="16" /><span class="workflow-word">Music</span></button>
      <span class="workflow-divider" />
      <button type="button" class="workflow-tool icon" :title="`Undo · ${keys('mod+z')}`" aria-label="Undo" :aria-disabled="!editor.canUndo.value" @click="undo"><Undo2 :size="16" /></button>
      <button type="button" class="workflow-tool icon" :title="`Redo · ${keys('mod+shift+z')}`" aria-label="Redo" :aria-disabled="!editor.canRedo.value" @click="redo"><Redo2 :size="16" /></button>
      <button type="button" class="workflow-tool" title="Put the cards in order" aria-label="Tidy up" @click="tidy"><WandSparkles :size="16" /><span class="workflow-word">Tidy up</span></button>
    </template>
  </div>
  <div v-if="!locked" class="workflow-go">
    <button type="button" class="workflow-push" :aria-disabled="!startable || busy" :title="busy ? 'Not while a workflow is running' : 'Play it through here, without switching a screen'" aria-label="Rehearse" @click="startable && !busy && rehearse()"><Play :size="14" /><span class="workflow-word">Rehearse</span></button>
    <button type="button" class="workflow-push live" :aria-disabled="!startable || starting" :title="startable ? 'Start it on the screens' : 'Add a scene or a slide first'" @click="startable && start()"><ArrowUpRight :size="15" />Start</button>
  </div>
  <div class="workflow-float workflow-zoom" :class="{ 'is-running': !!run }" role="toolbar" aria-label="Zoom">
    <button type="button" class="workflow-tool icon" title="Zoom out" aria-label="Zoom out" @click="view.zoom(.8, undefined, true)"><Minus :size="15" /></button>
    <button type="button" class="workflow-tool percent" title="Zoom to 100%" :aria-label="`Zoom ${percent}. Back to 100%`" @click="view.zoom(1 / view.view.value.z, undefined, true)">{{ percent }}</button>
    <button type="button" class="workflow-tool icon" title="Zoom in" aria-label="Zoom in" @click="view.zoom(1.25, undefined, true)"><Plus :size="15" /></button>
    <button type="button" class="workflow-tool icon" title="Show everything" aria-label="Show everything" @click="view.fit()"><Maximize :size="15" /></button>
  </div>
</template>
