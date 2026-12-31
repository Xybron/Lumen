<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { Plus } from 'lucide-vue-next';
import { Notice } from '@/components/ui/notice';
import ScenePickerDialog from '@/components/studio/ScenePickerDialog.vue';
import { useWorkflowActions } from '@/composables/useWorkflowActions';
import { provideWorkflowPage, type Choice } from '@/composables/useWorkflowPage';
import type { WorkflowInput, WorkflowShows } from '../../../../shared/workflows';
import WorkflowBar from './WorkflowBar.vue';
import WorkflowCanvas from './WorkflowCanvas.vue';
import WorkflowCardBar from './WorkflowCardBar.vue';
import WorkflowMenus from './WorkflowMenus.vue';
import WorkflowMini from './WorkflowMini.vue';
import WorkflowRail from './WorkflowRail.vue';
import WorkflowScreens from './WorkflowScreens.vue';
import WorkflowStrip from './WorkflowStrip.vue';
import WorkflowTools from './WorkflowTools.vue';

/** The workflows of this station: their list, the canvas, and what floats over it. */
const page = provideWorkflowPage(), actions = useWorkflowActions(page);
const { client, editor, rehearsal, draft, flow, run, locked, choice, picked, spoken, view } = page;
const none = computed(() => client.loaded.value && !client.workflows.value.length && !draft.value);
/** What the empty page shows: one picture, then another, and a second screen. */
const example: WorkflowInput = { name: '', cards: [{ id: 'a', kind: 'start', x: 0, y: 165 }, ...[[306, 0], [676, 0], [306, 206], [676, 206]].map(([x, y], i) => ({ id: `b${i}`, kind: 'show' as const, shows: { type: 'scene' as const, sceneId: '' }, outputId: null, x: x!, y: y! }))],
  lines: [['a', 'b0'], ['b0', 'b1'], ['a', 'b2'], ['b2', 'b3']].map(([from, to], i) => ({ id: `l${i}`, from: from!, to: to!, when: 'now' as const })) };

/** The window stays filled while it closes. */
const last = shallowRef<Choice | null>(null); let acted = false;
watch(choice, now => { if (now) { last.value = now; acted = false; } }, { flush: 'sync' });
function act(shows: WorkflowShows) { acted = true; last.value?.act(shows); }
/** After a choice the keyboard is with its card, ready for the next one. */
function closed(event: Event) {
  const card = acted && view.stage.value?.querySelector<HTMLElement>(`.workflow-card[data-card="${picked.value}"]`);
  if (card) { event.preventDefault(); card.focus({ preventScroll: true }); }
}
const slideId = computed(() => { const value = last.value?.value; return value?.type === 'slide' ? `${value.channelId}/${value.itemId}` : value?.sceneId; });
</script>

<template>
  <section class="workflow-page">
    <WorkflowRail :actions="actions" />
    <div class="workflow-room">
      <WorkflowCanvas v-if="flow" :key="draft?.id" :actions="actions" />
      <WorkflowTools v-if="draft" :actions="actions" />
      <WorkflowCardBar v-if="draft && !locked" :actions="actions" />
      <WorkflowScreens v-if="run" />
      <div v-if="none" class="workflow-none"><WorkflowMini :flow="example" /><h2>Let the service move on by itself</h2><p>Cards are what people see. Lines say when it moves on.</p><button type="button" class="workflow-push strong" @click="actions.create()"><Plus :size="15" />New workflow</button></div>
      <p v-else-if="!client.loaded.value && !client.error.value" class="workflow-loading" role="status">Loading workflows…</p>
      <Notice v-if="editor.failed.value" class="workflow-notice" title="Your last changes are not saved" :message="editor.failed.value"><template #actions><button type="button" class="lumen-notice-link" @click="editor.flush()">Try again</button></template></Notice>
      <Notice v-else-if="client.error.value" class="workflow-notice" title="The workflows could not be loaded" :message="client.error.value"><template #actions><button type="button" class="lumen-notice-link" @click="client.refresh()">Try again</button></template></Notice>
    </div>
    <WorkflowMenus :actions="actions" />
    <ScenePickerDialog :open="!!choice" :value="slideId" :description="last?.description ?? ''" :follow="last?.follow" slides @update:open="is => { if (!is) choice = null; }"
      @choose="sceneId => act({ type: 'scene', sceneId })" @slide="(channelId, itemId) => act({ type: 'slide', channelId, itemId })" @closed="closed" />
    <WorkflowBar />
    <WorkflowStrip v-if="rehearsal.run.value" :run="rehearsal.run.value" :now="rehearsal.now.value" rehearsal @command="rehearsal.command" />
    <p class="sr-only" aria-live="polite">{{ spoken }}</p>
  </section>
</template>
