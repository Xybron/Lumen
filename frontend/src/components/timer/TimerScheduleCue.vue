<script setup lang="ts">
import { computed } from 'vue';
import { Clock3 } from 'lucide-vue-next';

const props = defineProps<{ label: string; at?: number | null; timeZone: string; text?: string }>();
const valid = computed(() => props.at != null && Number.isFinite(props.at));
const date = computed(() => valid.value ? new Intl.DateTimeFormat(undefined, { timeZone: props.timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(props.at!) : '');
const time = computed(() => valid.value ? new Intl.DateTimeFormat(undefined, { timeZone: props.timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(props.at!) : '');
</script>

<template>
  <div class="timer-schedule-cue">
    <span class="timer-schedule-cue-icon"><Clock3 :size="18" aria-hidden="true" /></span>
    <div class="timer-schedule-cue-copy">
      <span>{{ label }}</span>
      <div v-if="valid" class="timer-schedule-cue-value"><small>{{ date }}</small><strong>{{ time }}</strong></div>
      <strong v-else class="timer-schedule-cue-text">{{ text }}</strong>
    </div>
  </div>
</template>
