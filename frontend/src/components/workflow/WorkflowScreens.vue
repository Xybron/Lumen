<script setup lang="ts">
import { computed } from 'vue';
import SceneThumbnail from '@/components/studio/SceneThumbnail.vue';
import { useStudioStore } from '@/stores/studio';
import { useWorkflowPage } from '@/composables/useWorkflowPage';
import { FOLLOW_PROGRAM } from '../../../../shared/timers.js';
import { cardOf, placeOf, PROGRAM } from '../../../../shared/workflows.js';

/** What people see while it runs: Program, and the screens it changes. In a rehearsal it is what they would see. */
const { live, run, flow, shows, view } = useWorkflowPage(), { screens } = view, studio = useStudioStore();
const outputs = computed(() => { const used = new Set(flow.value?.cards.map(placeOf)); return (studio.state?.outputs ?? []).filter(({ id }) => used.has(id)); });
type Seen = { name: string; picture: Pick<ReturnType<typeof shows.shown>, 'scene' | 'sources' | 'items'> | null };
function seen(place: string): Seen {
  const id = live.value ? undefined : run.value?.path.on[place], card = id ? cardOf(run.value!.flow, id) : undefined, all = studio.state?.sources ?? [];
  if (card?.kind === 'show') {
    if (card.shows.type === 'scene' && card.shows.sceneId === FOLLOW_PROGRAM) return { name: 'Follows Program', picture: seen(PROGRAM).picture };
    const shown = shows.shown(card.shows);
    return { name: shown.name, picture: shown };
  }
  const program = studio.state?.program ?? null;
  if (place === PROGRAM) return { name: program?.name ?? '', picture: { scene: program, sources: all } };
  const output = studio.state?.outputs.find(({ id }) => id === place);
  if (output?.blanked) return { name: 'Blanked', picture: null };
  return output?.mode === 'scene' ? { name: output.scene?.name ?? '', picture: { scene: output.scene, sources: all } } : { name: 'Follows Program', picture: seen(PROGRAM).picture };
}
const rows = computed(() => [{ id: PROGRAM, place: 'Program', hue: 0 }, ...outputs.value.slice(0, 3).map(({ id }) => ({ id, place: shows.screenName(id), hue: 1 + (shows.screens.value.findIndex(screen => screen.id === id) + 3) % 4 }))].map(row => ({ ...row, ...seen(row.id) })));
</script>

<template>
  <aside ref="screens" class="workflow-float workflow-screens" :aria-label="live ? 'What people see' : 'Rehearsal'">
    <h3>{{ live ? 'What people see' : 'Rehearsal, no screen changes' }}</h3>
    <div v-for="row in rows" :key="row.id">
      <span class="workflow-picture" aria-hidden="true"><SceneThumbnail v-if="row.picture?.scene" :key="row.picture.scene.id" :scene="row.picture.scene" :sources="row.picture.sources" :items="row.picture.items" /></span>
      <p><span class="workflow-screen" :data-hue="row.hue">{{ row.place }}</span><span>{{ row.name }}</span></p>
    </div>
  </aside>
</template>
