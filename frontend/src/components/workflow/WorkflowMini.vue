<script setup lang="ts">
import { computed } from 'vue';
import { CARD_WIDTH, heightOf, route } from '@/lib/workflow-geometry';
import type { WorkflowFlow } from '../../../../shared/workflows';

/** A workflow by its shape, to tell it from the others at a glance. */
const props = defineProps<{ flow: WorkflowFlow }>();
const drawn = computed(() => {
  const { cards, lines } = props.flow, by = new Map(cards.map(card => [card.id, card])), edge = 60;
  const left = Math.min(...cards.map(({ x }) => x)) - edge, top = Math.min(...cards.map(({ y }) => y)) - edge;
  const width = Math.max(420, Math.max(...cards.map(({ x }) => x + CARD_WIDTH)) + edge - left), height = Math.max(280, Math.max(...cards.map(card => card.y + heightOf(card))) + edge - top);
  return { box: `${left} ${top} ${width} ${height}`, wide: Math.max(6, width / 110), ways: lines.map(({ id, from, to }) => ({ id, d: route(by.get(from)!, by.get(to)!, cards).d })) };
});
</script>

<template>
  <svg class="workflow-mini" :viewBox="drawn.box" aria-hidden="true">
    <path v-for="way in drawn.ways" :key="way.id" :d="way.d" :stroke-width="drawn.wide" />
    <rect v-for="card in flow.cards" :key="card.id" :x="card.x" :y="card.y" :width="CARD_WIDTH" :height="heightOf(card)" rx="26" />
  </svg>
</template>

<style scoped>
.workflow-mini { flex: none; width: 46px; height: 32px; border-radius: 6px; background: #ffffff08; }
.workflow-mini rect { fill: var(--mini-card, #ffffff52); }
.workflow-mini path { fill: none; stroke: var(--mini-line, #ffffff3d); }
</style>
