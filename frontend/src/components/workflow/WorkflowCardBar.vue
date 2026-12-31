<script setup lang="ts">
import { computed, ref } from 'vue';
import { useElementSize } from '@vueuse/core';
import { ChevronDown, Image, Play, Timer, Trash2, TriangleAlert } from 'lucide-vue-next';
import { CARD_WIDTH, clamp, heightOf } from '@/lib/workflow-geometry';
import { useWorkflowPage } from '@/composables/useWorkflowPage';
import type { WorkflowActions } from '@/composables/useWorkflowActions';

/** What can be done with the chosen card. It stays with the card, and always at a size one can read. */
defineProps<{ actions: WorkflowActions }>();
const { view, chosen, remarks, ask, nameOf } = useWorkflowPage(), { stage, gliding } = view;
const bar = ref<HTMLElement>(), size = useElementSize(bar, undefined, { box: 'border-box' }), room = useElementSize(stage);
const place = computed(() => {
  const card = chosen.value, { x, y, z } = view.view.value, width = room.width.value, height = room.height.value;
  if (!card || !width) return null;
  const top = y + card.y * z, bottom = top + heightOf(card) * z, middle = x + (card.x + CARD_WIDTH / 2) * z, wing = CARD_WIDTH / 2 * z, half = size.width.value / 2 + 8;
  // Above the card, unless the toolbar is there.
  const under = top - 11 - size.height.value < 62;
  return { left: `${clamp(half, middle, Math.max(half, width - half))}px`, top: `${under ? bottom + 11 : top - 11}px`, transform: `translate(-50%, ${under ? 0 : -100}%)`,
    visibility: middle + wing < 20 || middle - wing > width - 20 || bottom < 20 || top > height - 20 ? 'hidden' as const : undefined };
});
const remark = computed(() => { const found = chosen.value && remarks.value.get(chosen.value.id); return found?.loose ? undefined : found?.words; });
const anchor = (event: MouseEvent) => event.currentTarget as HTMLElement;
</script>

<template>
  <div v-if="chosen && place" ref="bar" class="workflow-float workflow-card-bar" :class="{ gliding }" :style="place" role="toolbar" :aria-label="nameOf(chosen)">
    <div>
      <button v-if="chosen.kind === 'show'" type="button" class="workflow-tool strong" @click="actions.change(chosen)"><Image :size="15" />Change</button>
      <button v-if="chosen.kind === 'start'" type="button" class="workflow-tool strong" @click="ask('starter', chosen.id, anchor($event))"><Timer :size="15" />What starts it<ChevronDown :size="12" /></button>
      <template v-else>
        <button type="button" class="workflow-tool" @click="ask('from', chosen.id, anchor($event))"><Play :size="14" />From here<ChevronDown :size="12" /></button>
        <button type="button" class="workflow-tool icon" title="Remove" aria-label="Remove" @click="actions.remove(chosen.id)"><Trash2 :size="15" /></button>
      </template>
    </div>
    <p v-if="remark"><TriangleAlert :size="13" />{{ remark }}</p>
  </div>
</template>
