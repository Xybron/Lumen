<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { ArrowUp, ChevronDown, Play, Plus, X } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import SceneField from '@/components/studio/SceneField.vue';
import ScenePickerDialog from '@/components/studio/ScenePickerDialog.vue';
import WorkflowField from '@/components/workflow/WorkflowField.vue';
import { useOpenWorkflow } from '@/composables/useOpenWorkflow';
import { useTimerNames } from '@/composables/useTimerNames';
import { shortId } from '@/lib/ids';
import { changeLine, changeWords, screenLabel, sentence } from '@/lib/timer-actions';
import { useContentStore } from '@/stores/content';
import { useStudioStore } from '@/stores/studio';
import { FOLLOW_PROGRAM, timerAfter, withTimerAfter } from '../../../../shared/timers.js';
import type { TimerConfig, TimerStep } from '../../../../shared/timers';

// What follows a timer: which screens switch, to what, which workflow starts, and whether that depends on the timer being seen.
const config = defineModel<TimerConfig>({ required: true });
defineProps<{ open: boolean; canStudio: boolean }>();
const emit = defineEmits<{ toggle: []; change: [] }>();
const studio = useStudioStore(), content = useContentStore(), names = useTimerNames(), openWorkflows = useOpenWorkflow();
const after = computed(() => timerAfter(config.value)), steps = computed(() => after.value.steps);
const scenes = computed(() => names.value?.scenes ?? []), screens = computed(() => studio.state?.outputs ?? []);
const presentations = computed(() => content.channels.filter(channel => ['presentation', 'prayer', 'announcement', 'notes'].includes(channel.kind)));
const summary = computed(() => !steps.value.length ? 'No action' : !after.value.enabled ? 'Off' : `${steps.value.length} action${steps.value.length === 1 ? '' : 's'}`);
const titles = { scene: 'Show scene', presentation: 'Show presentation', wait: 'Wait', workflow: 'Run workflow' };
/** One at most, and always last: nothing of this timer comes after it. */
const workflow = computed(() => steps.value.find(step => step.type === 'workflow'));
const warned = computed(() => !workflow.value ? 'what will switch and can cancel it. Switching a screen yourself stops the rest for that screen.' : steps.value.length > 1 ? 'what will happen and can cancel it. Switching a screen yourself stops the rest for that screen.' : 'that it will start and can cancel it.');
const choices = [
  { value: 'always', title: 'Always', text: 'Even if nobody can see the timer.' },
  { value: 'on-screen', title: 'Only when it’s on a screen', text: 'On Program, or on a screen with its own scene.' },
] as const;

function save(patch: Partial<ReturnType<typeof timerAfter>>) {
  const next = { ...after.value, ...patch };
  config.value = withTimerAfter(config.value, { ...next, enabled: next.enabled && next.steps.length > 0 });
  emit('change');
}
const edit = (index: number, patch: Partial<TimerStep>) => save({ steps: steps.value.map((step, i) => i === index ? { ...step, ...patch } as TimerStep : step) });
const value = (event: Event) => (event.target as HTMLSelectElement | HTMLInputElement).value;
function showOn(index: number, outputId: string | null) {
  const step = steps.value[index]!;
  // Program itself has nothing to go back to.
  const scene = !outputId && step.type === 'scene' && step.sceneId === FOLLOW_PROGRAM ? { sceneId: scenes.value[0]?.id ?? step.sceneId } : {};
  edit(index, { outputId, ...scene });
}
/** A screen that follows Program now stops doing so. That is said before it surprises anyone. */
function staysThere(step: TimerStep, index: number) {
  if (step.type !== 'scene' && step.type !== 'presentation' || screens.value.find(output => output.id === step.outputId)?.mode !== 'program') return false;
  return !steps.value.slice(index).some(later => later.type === 'scene' && later.outputId === step.outputId && later.sceneId === FOLLOW_PROGRAM);
}

const adding = ref<TimerStep['type']>('scene');
const append = (step: TimerStep) => save({ steps: [...steps.value.filter(item => item !== workflow.value), step, ...(workflow.value ? [workflow.value] : [])] });
function add() {
  const id = shortId('action'), channel = presentations.value[0];
  if (adding.value === 'scene') { if (scenes.value.length) pickScene(''); else toast.info('Create a scene in Studio first.'); return; }
  if (adding.value === 'presentation' && !channel) { toast.info('Create a presentation first.'); return; }
  if (adding.value === 'workflow') {
    const first = names.value?.workflows?.[0];
    if (!first) toast.info('Create a workflow first.', { action: { label: 'Open Workflows', onClick: () => { void openWorkflows(); } } });
    else { save({ steps: [...steps.value, { id: 'workflow', type: 'workflow', workflowId: first.id, outputId: null }] }); adding.value = 'scene'; }
    return;
  }
  append(adding.value === 'presentation' ? { id, type: 'presentation', channelId: channel!.id, outputId: null } : { id, type: 'wait', seconds: 5 });
}

/** The window with every scene serves the action with this id. Without one it is for a new action, which is added once its scene is chosen. */
const picking = ref(''), pickerOpen = ref(false);
const picked = computed(() => steps.value.find((step): step is Extract<TimerStep, { type: 'scene' }> => step.id === picking.value && step.type === 'scene'));
const pickerText = computed(() => {
  const where = picked.value && names.value ? changeWords(picked.value, names.value).where : 'Program';
  return where ? `${sentence(where)} switches to it after this timer.` : 'For after this timer.';
});
function pickScene(id: string) { picking.value = id; pickerOpen.value = true; }
function chooseScene(sceneId: string) {
  if (!picking.value) append({ id: shortId('action'), type: 'scene', sceneId, outputId: null });
  else if (picked.value && picked.value.sceneId !== sceneId) edit(steps.value.indexOf(picked.value), { sceneId });
}
function moveUp(index: number) {
  const moved = [...steps.value]; moved.splice(index - 1, 0, ...moved.splice(index, 1));
  save({ steps: moved });
}

const rehearsal = ref(''), rehearsing = ref(false), activeStep = ref(-1);
let rehearsalToken = 0;
onUnmounted(() => { rehearsalToken++; });
const stepLine = (step: TimerStep) => step.type === 'wait' ? `Wait ${step.seconds} second${step.seconds === 1 ? '' : 's'}` : names.value ? changeLine(changeWords(step, names.value)) : titles[step.type];
async function rehearse() {
  if (rehearsing.value) { rehearsalToken++; rehearsing.value = false; activeStep.value = -1; rehearsal.value = 'Rehearsal stopped.'; return; }
  const token = ++rehearsalToken, planned = [...steps.value];
  rehearsing.value = true;
  for (const [index, step] of planned.entries()) {
    activeStep.value = index; rehearsal.value = stepLine(step);
    await new Promise(resolve => setTimeout(resolve, step.type === 'wait' ? step.seconds * 1000 : 1000));
    if (token !== rehearsalToken) return;
  }
  rehearsing.value = false; activeStep.value = -1; rehearsal.value = 'Rehearsal complete. Nothing was switched.';
}
</script>

<template>
  <section class="timer-detail">
    <button type="button" class="timer-detail-heading" :aria-expanded="open" aria-controls="timer-after-settings" @click="emit('toggle')">
      <span>After timer</span>
      <small>{{ summary }}</small>
      <ChevronDown :size="13" />
    </button>
    <div v-if="open" id="timer-after-settings" class="timer-detail-content">
      <p v-if="!steps.length" class="timer-help">Choose what follows this timer.</p>
      <div v-for="(step, index) in steps" :key="step.id" class="timer-cue" :class="{ 'is-active': activeStep === index }">
        <header>
          <span>{{ index + 1 }}. {{ titles[step.type] }}</span>
          <button v-if="step.type !== 'workflow'" type="button" class="timer-icon" :disabled="index === 0 || rehearsing" :aria-label="`Move action ${index + 1} up`" @click="moveUp(index)"><ArrowUp :size="13" /></button>
          <button type="button" class="timer-icon" :disabled="rehearsing" :aria-label="`Remove action ${index + 1}`" @click="save({ steps: steps.filter(item => item !== step) })"><X :size="13" /></button>
        </header>
        <label v-if="step.type === 'wait'" class="timer-field timer-field-row"><span>Seconds</span><input :value="step.seconds" type="number" min="1" max="3600" :aria-label="`Wait seconds for action ${index + 1}`" @change="edit(index, { seconds: Math.max(1, Math.min(3600, Math.round(Number(value($event)) || 1))) })" /></label>
        <WorkflowField v-else-if="step.type === 'workflow'" :label="`Workflow for action ${index + 1}`" :value="step.workflowId" @choose="workflowId => edit(index, { workflowId })" />
        <template v-else>
          <SceneField v-if="step.type === 'scene'" :label="`Scene for action ${index + 1}`" :value="step.sceneId" :follow="!!step.outputId" @click="pickScene(step.id)" />
          <select v-else :value="step.channelId" :aria-label="`Presentation for action ${index + 1}`" @change="edit(index, { channelId: value($event) })">
            <option v-if="!presentations.some(channel => channel.id === step.channelId)" :value="step.channelId">Missing presentation</option>
            <option v-for="presentation in presentations" :key="presentation.id" :value="presentation.id">{{ presentation.name }}</option>
          </select>
          <label class="timer-field timer-field-row"><span>Show on</span>
            <select :value="step.outputId ?? ''" :aria-label="`Screen for action ${index + 1}`" @change="showOn(index, value($event) || null)">
              <option value="">Program</option>
              <option v-if="step.outputId && !screens.some(output => output.id === step.outputId)" :value="step.outputId">Missing screen</option>
              <optgroup label="Screens"><option v-for="output in screens" :key="output.id" :value="output.id">{{ screenLabel(output.name) }}</option></optgroup>
            </select>
          </label>
          <p v-if="staysThere(step, index)" class="timer-help">This screen follows Program now. After this it keeps its own scene until you set it back.</p>
        </template>
      </div>
      <div class="timer-add-action">
        <select v-model="adding" aria-label="New action type">
          <option value="scene">Scene</option>
          <option value="presentation">Presentation</option>
          <option value="wait">Wait</option>
          <option v-if="canStudio && !workflow" value="workflow">Workflow</option>
        </select>
        <button type="button" class="timer-add-action-btn" aria-label="Add after-timer action" :disabled="steps.length >= 20 || rehearsing" @click="add"><Plus :size="14" />Add</button>
      </div>
      <label class="timer-switch-row">
        <span>Run when this timer ends</span>
        <span class="timer-switch"><input :checked="after.enabled" type="checkbox" :disabled="!steps.length || !canStudio" @change="save({ enabled: ($event.target as HTMLInputElement).checked })" /><span aria-hidden="true" /></span>
      </label>
      <template v-if="after.enabled">
        <div class="timer-radio-group" role="radiogroup" aria-label="When to run them">
          <label v-for="choice in choices" :key="choice.value" class="timer-radio" :class="{ 'is-selected': after.when === choice.value }">
            <input type="radio" name="timer-after-when" :value="choice.value" :checked="after.when === choice.value" @change="save({ when: choice.value })" />
            <span><strong>{{ choice.title }}</strong><small>{{ choice.text }}</small></span>
          </label>
        </div>
        <p class="timer-help">10 seconds before, every operator sees {{ warned }}</p>
      </template>
      <button type="button" class="timer-button timer-rehearse-btn" :disabled="!steps.length" @click="rehearse"><Play :size="12" />{{ rehearsing ? 'Stop rehearsal' : 'Rehearse' }}</button>
      <p v-if="rehearsal" class="timer-help" role="status">{{ rehearsal }}</p>
    </div>
    <ScenePickerDialog v-model:open="pickerOpen" :value="picked?.sceneId" :follow="!!picked?.outputId" :description="pickerText" @choose="chooseScene" />
  </section>
</template>
