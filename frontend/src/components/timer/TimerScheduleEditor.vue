<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ChevronDown, Globe2 } from 'lucide-vue-next';
import { timerWallTime, timerWallTimeToInstant } from '../../../../shared/timers.js';
import type { TimerSchedule } from '../../../../shared/timers';
import { Notice } from '@/components/ui/notice';

const props = defineProps<{ modelValue: TimerSchedule; countdown: boolean; canStudio: boolean; error?: string }>();
const emit = defineEmits<{ 'update:modelValue': [value: TimerSchedule]; change: []; invalid: [value: boolean] }>();
const date = ref(''), time = ref(''), invalid = ref(false);
const editingZone = ref(false);
const zone = computed(() => props.modelValue.timeZone.replaceAll('_', ' '));
const zones = computed(() => [...new Set([props.modelValue.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone, 'UTC', 'Africa/Accra', 'Africa/Lagos', 'Africa/Johannesburg', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai', 'Asia/Singapore', 'Australia/Sydney'])]);
watch(() => [props.modelValue.at, props.modelValue.timeZone], () => {
  const wall = timerWallTime(Date.parse(props.modelValue.at), props.modelValue.timeZone);
  date.value = wall.slice(0, 10); time.value = wall.slice(11); invalid.value = false; emit('invalid', false);
}, { immediate: true });
function update(patch: Partial<TimerSchedule>, persist = true) { emit('update:modelValue', { ...props.modelValue, ...patch }); if (persist) emit('change'); }
function setWallTime() {
  const at = timerWallTimeToInstant(`${date.value}T${time.value}`, props.modelValue.timeZone);
  invalid.value = at === null; emit('invalid', invalid.value);
  if (at !== null) update({ at: new Date(at).toISOString() });
}
function setAnchor(anchor: TimerSchedule['anchor']) { update({ anchor }); }
const delayMinutes = computed({ get: () => Math.floor(props.modelValue.delayMs / 60000), set: value => update({ delayMs: Math.min(2678400000, Math.max(1000, Math.max(0, Number(value) || 0) * 60000 + props.modelValue.delayMs % 60000)) }, false) });
const delaySeconds = computed({ get: () => Math.floor(props.modelValue.delayMs % 60000 / 1000), set: value => update({ delayMs: Math.min(2678400000, Math.max(1000, Math.floor(props.modelValue.delayMs / 60000) * 60000 + Math.max(0, Math.min(59, Number(value) || 0)) * 1000)) }, false) });
</script>

<template>
  <section class="timer-schedule-editor" aria-label="Scheduled start settings">
    <div class="timer-schedule-fields">
      <h3>Start timer</h3>
      <div class="timer-schedule-modes" role="group" aria-label="Timer start method">
        <button v-for="mode in (['manual', 'at', 'delay'] as const)" :key="mode" type="button" :aria-pressed="modelValue.mode === mode" @click="update({ mode })">{{ { manual: 'Manual', at: 'At a time', delay: 'After a delay' }[mode] }}</button>
      </div>
      <template v-if="modelValue.mode === 'at'">
        <label v-if="countdown" class="timer-field">Schedule
          <select :value="modelValue.anchor" aria-label="Schedule time sets" @change="setAnchor(($event.target as HTMLSelectElement).value as TimerSchedule['anchor'])"><option value="start">Start at</option><option value="finish">Finish at</option></select>
        </label>
        <div class="timer-schedule-date-row">
          <label class="timer-field">Date<input v-model="date" type="date" aria-label="Scheduled date" @change="setWallTime" /></label>
          <label class="timer-field">Time<input v-model="time" type="time" step="1" aria-label="Scheduled time" @change="setWallTime" /></label>
        </div>
        <div class="timer-schedule-zone-line"><Globe2 :size="13" /><span>{{ zone }}</span><button type="button" class="timer-zone-change" :aria-expanded="editingZone" @click="editingZone = !editingZone">{{ editingZone ? 'Done' : 'Change' }}</button></div>
        <label v-if="editingZone" class="timer-field">Time zone<select :value="modelValue.timeZone" aria-label="Schedule time zone" @change="update({ timeZone: ($event.target as HTMLSelectElement).value })"><option v-for="item in zones" :key="item" :value="item">{{ item.replaceAll('_', ' ') }}</option></select></label>
        <Notice v-if="invalid" class="timer-error-text timer-help" :message="`Choose a valid, unambiguous time in ${zone}. This time is missing or occurs twice during a clock change.`" />
        <p v-else-if="error" class="timer-error-text timer-help" role="status">{{ error }}</p>
        <slot v-else name="summary" />
      </template>
      <template v-else-if="modelValue.mode === 'delay'">
        <span class="timer-field-label">Start after</span>
        <div class="timer-duration"><label data-field-group class="timer-unit-input"><input v-model="delayMinutes" type="number" min="0" max="44640" aria-label="Start delay minutes" @change="emit('change')" /><span>min</span></label><span class="timer-duration-sep">:</span><label data-field-group class="timer-unit-input"><input v-model="delaySeconds" type="number" min="0" max="59" aria-label="Start delay seconds" @change="emit('change')" /><span>sec</span></label></div>
        <p class="timer-help">The delay begins when you arm the timer.</p>
      </template>
      <p v-else class="timer-help">Use Start timer when you’re ready. Program behavior is in Timing.</p>
    </div>
  </section>
  <template v-if="modelValue.mode !== 'manual'">
    <details class="timer-detail timer-schedule-detail">
      <summary class="timer-detail-heading"><span>While waiting</span><small>{{ { timer: 'Show timer', message: 'Message', hidden: 'Hidden' }[modelValue.waiting] }}</small><ChevronDown :size="13" /></summary>
      <div class="timer-detail-content">
        <label class="timer-field">Audience sees<select :value="modelValue.waiting" aria-label="While waiting display" @change="update({ waiting: ($event.target as HTMLSelectElement).value as TimerSchedule['waiting'] })"><option value="timer">Prepared timer</option><option value="message">A holding message</option><option value="hidden">Nothing — hide timer</option></select></label>
        <label v-if="modelValue.waiting === 'message'" class="timer-field">Holding message<input :value="modelValue.waitingMessage" maxlength="160" @change="update({ waitingMessage: ($event.target as HTMLInputElement).value })" /></label>
      </div>
    </details>
    <div class="timer-schedule-output">
      <label class="timer-switch-row"><span>Show on Program at start</span><span class="timer-switch"><input :checked="modelValue.takeOnStart" type="checkbox" :disabled="!canStudio" @change="update({ takeOnStart: ($event.target as HTMLInputElement).checked })" /><span aria-hidden="true" /></span></label>
      <p class="timer-help">{{ modelValue.takeOnStart ? 'Automatically switches to this timer.' : 'Runs wherever you have placed it.' }}</p>
    </div>
  </template>
</template>
