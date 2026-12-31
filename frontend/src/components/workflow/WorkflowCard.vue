<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown, Play, Plus, Timer, TriangleAlert, VolumeX } from 'lucide-vue-next';
import { cardMark } from '@/lib/workflow-marks';
import { clockWords } from '@/lib/workflow-words';
import { useWorkflowPage } from '@/composables/useWorkflowPage';
import type { WorkflowCard } from '../../../../shared/workflows';
import WorkflowPicture from './WorkflowPicture.vue';

/** One card. The canvas around it moves, joins and opens it. */
const props = defineProps<{ card: WorkflowCard; dragged: boolean; target: boolean }>();
const { run, now, locked, picked, draft, shows, starters, remarks, nameOf, ask, pick } = useWorkflowPage();
const mark = computed(() => run.value ? cardMark(run.value, props.card.id, now.value) : null);
const remark = computed(() => {
  const passed = run.value?.passed;
  return run.value ? passed?.card === props.card.id ? { words: passed.message, loose: false } : undefined : remarks.value.get(props.card.id);
});
const name = computed(() => run.value?.names[props.card.id] ?? nameOf(props.card));
const place = computed(() => props.card.kind === 'show' ? shows.screenName(props.card.outputId) : '');
/** The screen's colour: Program is what is live, and the others can be told apart. */
const hue = computed(() => props.card.kind === 'show' && props.card.outputId ? 1 + (shows.screens.value.findIndex(({ id }) => id === (props.card as { outputId: string }).outputId) + 3) % 4 : 0);

/** What starts it is kept by the timers. The first one stands for all of them. */
const start = computed(() => {
  if (props.card.kind !== 'start') return null;
  const timers = starters.of(draft.value?.id ?? ''), [first] = timers;
  if (!first) return { name: 'Start button', text: 'When I press it', off: false };
  const end = first.on ? starters.endOf(first.id) : null, left = end === null ? 0 : end - starters.now.value;
  return { name: timers.length > 1 ? `${first.name} and ${timers.length - 1} more` : first.name, off: !first.on || !first.ends,
    text: !first.on ? 'Switched off in its timer' : !first.ends ? 'This timer never ends' : left > 0 ? `Ends in ${clockWords(left)}` : 'When it ends' };
});
const label = computed(() => start.value ? `Starts with ${start.value.name}` : props.card.kind === 'music' ? 'Music fades out' : `${name.value} on ${place.value}`);
function choosePlace(event: MouseEvent) { pick(props.card.id); ask('screen', props.card.id, event.currentTarget as HTMLElement); }
</script>

<template>
  <article class="workflow-card" :data-card="card.id" tabindex="0" :aria-label="[label, remark?.words].filter(Boolean).join('. ')" :title="remark?.words" :style="{ left: `${card.x}px`, top: `${card.y}px`, '--part': mark?.part ?? 0 }"
    :class="{ small: card.kind !== 'show', 'is-start': card.kind === 'start', 'is-picked': picked === card.id && !locked, 'is-dragged': dragged, 'is-target': target, 'is-live': mark?.live, 'is-ahead': mark && !mark.live && !mark.reached, 'is-loose': remark?.loose }">
    <span v-if="card.kind !== 'start'" class="workflow-in" aria-hidden="true" />
    <template v-if="card.kind === 'show'">
      <span class="workflow-card-top">
        <button type="button" class="workflow-screen" :data-hue="hue" :aria-label="`${place}. Choose the screen`" :aria-disabled="locked" @click="choosePlace"><span>{{ place }}</span><ChevronDown v-if="!locked" :size="11" /></button>
        <span v-if="mark?.time" class="workflow-time">{{ mark.time }}</span>
        <TriangleAlert v-else-if="remark && !remark.loose" class="workflow-remark" :size="14" aria-hidden="true" />
      </span>
      <WorkflowPicture :shows="card.shows"><span class="workflow-picture-bar" /></WorkflowPicture>
      <span class="workflow-card-name"><span>{{ name }}</span></span>
    </template>
    <template v-else-if="start"><span class="workflow-badge" aria-hidden="true"><Play v-if="start.name === 'Start button'" :size="17" /><Timer v-else :size="17" /></span><span class="workflow-card-words"><span>{{ start.name }}</span><small :class="{ off: start.off }">{{ start.text }}</small></span></template>
    <template v-else><span class="workflow-badge" aria-hidden="true"><VolumeX :size="17" /></span><span class="workflow-card-words"><span>Music</span><small>Fades out</small></span></template>
    <button v-if="!locked" type="button" class="workflow-out" :aria-label="`Add what comes after ${name}`" title="Click for the next card, or drag to a card" data-out><Plus :size="14" /></button>
  </article>
</template>
