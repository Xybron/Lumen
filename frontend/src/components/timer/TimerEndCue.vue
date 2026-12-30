<script setup lang="ts">
import { computed, onUnmounted, watchEffect } from 'vue';
import { CornerDownRight } from 'lucide-vue-next';
import { Notice } from '@/components/ui/notice';
import { useTimerNames } from '@/composables/useTimerNames';
import { changeLine, changeWords, list, noChange, sentence } from '@/lib/timer-actions';
import { openTimer } from '@/lib/timer-end-notices';
import { nextChanges, timerAfter, timerEnd } from '../../../../shared/timers.js';
import type { TimerChange, TimerConfig, TimerSnapshot } from '../../../../shared/timers';

// What switches when this timer ends, before it ends, and what happened afterwards.
// An action that will not run says so while there is still time to do something about it.
const props = defineProps<{ config: TimerConfig; timer?: TimerSnapshot; canEdit: boolean; canStudio: boolean; busy: boolean }>();
const emit = defineEmits<{ edit: []; enable: []; stop: []; restore: [] }>();
const names = useTimerNames();

watchEffect(() => { openTimer.value = props.timer?.channelId ?? null; });
onUnmounted(() => { openTimer.value = null; });
const after = computed(() => timerAfter(props.config));
const words = (changes: TimerChange[]) => names.value ? changes.map(change => changeWords(change, names.value!)) : [];
const changes = computed(() => words(nextChanges(after.value.steps)?.changes ?? []));
const missing = computed(() => words(after.value.steps.filter(step => step.type !== 'wait')).find(change => change.missing)?.missing);
type Fix = 'enable' | 'edit' | 'stop' | 'restore';
interface Cue { text: string; problem?: boolean; fix?: Fix }
/** What the station said about the last run. With several screens it also needs the name of the one that failed. */
function result({ config, runtime, next }: TimerSnapshot): Cue {
  const failed = timerAfter(config).steps.find(step => step.id === runtime.actionFailed), where = failed && failed.type !== 'wait' && failed.outputId ? words([failed])[0]?.where : '';
  return { text: `${where ? `${sentence(where)}: ` : ''}${runtime.actionMessage}`, problem: ['skipped', 'error'].includes(runtime.actionStatus), fix: next && runtime.fired ? 'stop' : undefined };
}
const cue = computed<Cue | null>(() => {
  const { timer } = props;
  if (!timer) return null;
  const { runtime } = timer, not = noChange(changes.value);
  if (runtime.actionsCancelled && !runtime.fired) return changes.value.length ? { text: `Cancelled this time, so ${not}.`, fix: 'restore' } : null;
  if (runtime.actionStatus !== 'idle') return result(timer);
  if (!['countdown', 'date'].includes(props.config.mode) || !changes.value.length) return null;
  if (missing.value) return { text: `${missing.value}, so it won’t switch.`, problem: true, fix: 'edit' };
  if (!after.value.enabled) return { text: `After timer is off, so ${not}.`, fix: 'enable' };
  const will = list(changes.value.map(changeLine)), seen = after.value.when === 'always' || timer.onScreen || runtime.schedule?.status === 'armed' && props.config.schedule?.takeOnStart;
  if (seen) return { text: `When it ends, ${will}.` };
  return timerEnd(props.config, runtime) === null ? { text: `When it ends on a screen, ${will}.` } : { text: `Not on a screen, so ${not} when it ends.`, problem: true };
});
const fixes: Record<Fix, string> = { enable: 'Turn on', edit: 'Choose again', stop: 'Stop actions', restore: 'Undo' };
function fix() {
  const what = cue.value?.fix;
  if (what === 'enable') emit('enable');
  else if (what === 'edit') emit('edit');
  else if (what === 'stop') emit('stop');
  else emit('restore');
}
</script>

<template>
  <component :is="cue.problem ? Notice : 'div'" v-if="cue" v-bind="cue.problem ? { tone: 'warning' } : { role: 'status' }" class="timer-end-cue" :class="{ 'is-quiet': !cue.problem }" data-testid="timer-end-cue">
    <CornerDownRight v-if="!cue.problem" :size="14" aria-hidden="true" />
    <span class="timer-end-cue-text">{{ cue.text }}</span>
    <button v-if="cue.fix" type="button" class="timer-text-button" :disabled="busy || !canEdit || ['enable', 'edit'].includes(cue.fix) && !canStudio" @click="fix">{{ fixes[cue.fix] }}</button>
  </component>
</template>
