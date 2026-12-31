<script setup lang="ts">
import { computed } from 'vue';
import { CARD_WIDTH, route } from '@/lib/workflow-geometry';
import { useWorkflowHands } from '@/composables/useWorkflowHands';
import { useWorkflowPage } from '@/composables/useWorkflowPage';
import type { WorkflowActions } from '@/composables/useWorkflowActions';
import WorkflowCard from './WorkflowCard.vue';
import WorkflowLines from './WorkflowLines.vue';
import WorkflowWhen from './WorkflowWhen.vue';

/** The canvas without end: cards, and the lines between them. */
const props = defineProps<{ actions: WorkflowActions }>();
const page = useWorkflowPage(), { flow, locked, view } = page, { stage, world } = view;
const { dragged, target, wire, over, grip } = useWorkflowHands(page, props.actions);
const lines = computed(() => {
  const { cards, lines } = flow.value!, by = new Map(cards.map(card => [card.id, card]));
  return lines.map(line => ({ line, way: route(by.get(line.from)!, by.get(line.to)!, cards) }));
});
/** Enter on the “+” button. Every other press of it is the canvas's own. */
function next(event: MouseEvent) {
  const id = event.detail === 0 && (event.target as Element).closest('.workflow-out') ? (event.target as Element).closest<HTMLElement>('.workflow-card')?.dataset.card : undefined;
  const card = flow.value!.cards.find(card => card.id === id);
  if (card) props.actions.addNext(card);
}
</script>

<template>
  <div ref="stage" class="workflow-canvas" :class="{ 'is-panning': grip === 'pan', 'is-wiring': grip === 'wire', 'is-locked': locked }" role="group" aria-label="Canvas" @click="next">
    <div ref="world" class="workflow-world">
      <WorkflowLines :lines="lines" :over="over" :wire="wire" />
      <WorkflowCard v-for="card in flow!.cards" :key="card.id" :card="card" :dragged="dragged === card.id" :target="target === card.id" />
      <WorkflowWhen v-for="{ line, way } in lines" :key="line.id" :line="line" :way="way" />
      <button v-if="flow!.cards.length === 1 && !locked" type="button" class="workflow-first" :style="{ left: `${flow!.cards[0]!.x + CARD_WIDTH + 32}px`, top: `${flow!.cards[0]!.y + 30}px` }" @click="actions.addNext(flow!.cards[0]!)">Choose the first picture</button>
    </div>
  </div>
</template>
