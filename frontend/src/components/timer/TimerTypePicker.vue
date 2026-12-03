<script setup lang="ts">
import { useId } from 'vue';
import { Check } from 'lucide-vue-next';
import type { TimerConfig } from '../../../../shared/timers';

const model = defineModel<TimerConfig['mode']>({ required: true });
const emit = defineEmits<{ change: [] }>();
const id = useId();
const choices = [
  { value: 'countdown', label: 'Countdown', description: 'Count down from a duration.' },
  { value: 'date', label: 'Date & time', description: 'Count down to a specific date and time.' },
  { value: 'elapsed', label: 'Count up', description: 'Measure elapsed time from zero.' },
  { value: 'clock', label: 'Clock', description: 'Show the current time in a chosen time zone.' },
] as const;
</script>

<template>
  <fieldset class="timer-type-picker">
    <legend>Timer type</legend>
    <div class="timer-type-grid">
      <label v-for="choice in choices" :key="choice.value" class="timer-type-option" :title="choice.description">
        <input v-model="model" type="radio" :name="id" :value="choice.value" :aria-label="choice.label" :aria-describedby="`${id}-${choice.value}`" @change="emit('change')" />
        <span class="timer-type-card">
          <Check v-if="model === choice.value" class="timer-type-check" :size="12" aria-hidden="true" />
          <svg class="timer-type-art" viewBox="0 0 120 48" fill="none" aria-hidden="true">
            <template v-if="choice.value === 'countdown' || choice.value === 'elapsed'">
              <circle cx="21" cy="24" r="12" stroke="currentColor" opacity=".16" stroke-width="2" />
              <path d="M21 12a12 12 0 1 1-11 17" stroke="currentColor" stroke-width="2" stroke-linecap="round" :transform="choice.value === 'elapsed' ? 'rotate(180 21 24)' : undefined" />
              <path :d="choice.value === 'countdown' ? 'M21 18v12m-4-4 4 4 4-4' : 'M21 30V18m-4 4 4-4 4 4'" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              <text x="42" y="31" fill="currentColor" font-size="22" font-weight="450" letter-spacing="-1">{{ choice.value === 'countdown' ? '05:00' : '00:42' }}</text>
            </template>
            <template v-else-if="choice.value === 'date'">
              <rect x="10" y="10" width="26" height="29" rx="5" stroke="currentColor" opacity=".7" />
              <path d="M10 19h26M18 7v7m10-7v7" stroke="currentColor" stroke-linecap="round" />
              <text x="23" y="33" text-anchor="middle" fill="currentColor" font-size="12">31</text>
              <text x="46" y="28" fill="currentColor" font-size="19" letter-spacing="-.6">03:12</text>
              <text x="47" y="39" fill="currentColor" opacity=".55" font-size="6" letter-spacing="1.1">DAYS · HRS</text>
            </template>
            <template v-else>
              <circle cx="24" cy="24" r="16" stroke="currentColor" opacity=".65" />
              <path d="M24 10v2m14 12h-2M24 38v-2M10 24h2M24 24l-6-5m6 5 8-6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
              <circle cx="24" cy="24" r="1.8" fill="currentColor" />
              <text x="48" y="31" fill="currentColor" font-size="22" letter-spacing="-1">10:10</text>
            </template>
          </svg>
          <span class="timer-type-label">{{ choice.label }}</span>
        </span>
        <span :id="`${id}-${choice.value}`" class="sr-only">{{ choice.description }}</span>
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.timer-type-picker { min-width: 0; border: 0; padding: 0; margin: 0; }
.timer-type-picker legend { margin-bottom: 8px; padding: 0; color: var(--text-muted); font-size: 11px; }
.timer-type-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; max-width: 380px; }
.timer-type-option { position: relative; min-width: 0; cursor: pointer; }
.timer-type-option input { position: absolute; width: 1px; height: 1px; opacity: 0; }
.timer-type-card { position: relative; display: grid; justify-items: center; gap: 2px; padding: 6px 7px 9px; background: var(--surface-1); color: var(--text-muted); border: 1px solid var(--border-hair); border-radius: 8px; transition: background-color 140ms, border-color 140ms, color 140ms; }
.timer-type-art { width: 100%; max-width: 120px; height: 42px; color: var(--text-primary); font-family: Inter, Arial, sans-serif; font-variant-numeric: tabular-nums; }
.timer-type-label { font-size: 11px; font-weight: 500; line-height: 16px; }
.timer-type-check { position: absolute; top: 5px; right: 5px; color: var(--accent); }
.timer-type-option:hover input:not(:disabled):not(:checked) + .timer-type-card { border-color: var(--border-glow); background: var(--surface-3); }
.timer-type-option input:checked + .timer-type-card { border-color: var(--selection-border); background: var(--selection-fill); color: var(--accent); }
.timer-type-option input:focus-visible + .timer-type-card { outline: 2px solid var(--accent); outline-offset: 2px; }
.timer-type-option:has(input:disabled) { cursor: not-allowed; opacity: .5; }
@media (prefers-reduced-motion: reduce) { .timer-type-card { transition: none; } }
</style>
