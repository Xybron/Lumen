<script setup lang="ts">
import { computed, ref, type Component } from 'vue';
import StudioPropertyInput from '@/components/studio/StudioPropertyInput.vue';

/** A number the way design tools show it: a sign in front that can be dragged to change it, and
 * the unit behind. Shift makes every step ten times as large. */
const props = withDefaults(defineProps<{
  label: string; value: number | null; identity: string; min: number; max: number; step?: number; digits?: number;
  icon?: Component; sign?: string; unit?: string; pending?: boolean; disabled?: boolean; empty?: string;
}>(), { step: 1, digits: 2, empty: 'Mixed' });
const emit = defineEmits<{ change: [value: number, identity: string] }>();
const field = ref<HTMLElement | null>(null), dragging = ref(false);
const shown = computed(() => props.value === null ? '' : Number(props.value.toFixed(props.digits)));
let from = 0, start = 0;

/** Every way to change the number goes through the field, which keeps an unfinished edit to itself. */
function set(value: number) {
  const input = field.value?.querySelector('input');
  if (!input || input.disabled) return;
  input.value = String(Number(Math.min(props.max, Math.max(props.min, value)).toFixed(props.digits)));
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('change'));
}
function keydown(event: KeyboardEvent) {
  if (!event.shiftKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  const typed = Number((event.target as HTMLInputElement).value);
  if (Number.isFinite(typed)) set(typed + (event.key === 'ArrowUp' ? 10 : -10) * props.step);
}
function press(event: PointerEvent) {
  if (event.button !== 0 || props.value === null || props.disabled) return;
  dragging.value = true; from = Number(shown.value); start = event.clientX;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function drag(event: PointerEvent) {
  if (dragging.value) set(from + Math.round((event.clientX - start) / 3) * props.step * (event.shiftKey ? 10 : 1));
}
const select = (event: FocusEvent) => { const input = event.target as HTMLInputElement; requestAnimationFrame(() => { if (document.activeElement === input) input.select(); }); };
</script>

<template>
  <label ref="field" class="inspector-unit number-field" :class="{ 'has-prefix': icon || sign, 'is-dragging': dragging }" :title="label" data-field-group @keydown.capture="keydown">
    <b v-if="icon || sign" @pointerdown="press" @pointermove="drag" @pointerup="dragging = false" @pointercancel="dragging = false" @lostpointercapture="dragging = false"><component :is="icon" v-if="icon" :size="14" /><template v-else>{{ sign }}</template></b>
    <StudioPropertyInput type="number" :aria-label="label" :min="min" :max="max" :step="step" :value="shown" :placeholder="value === null ? empty : undefined" :identity="identity" :pending="pending" :disabled="disabled" @focus="select" @commit="(value, target) => emit('change', Number(value), target)" />
    <i v-if="unit">{{ unit }}</i>
  </label>
</template>

<style scoped>
.number-field > b { display: grid; place-items: center; left: 2px; width: 24px; height: 24px; pointer-events: auto; cursor: ew-resize; touch-action: none; user-select: none; }
.number-field > b:hover, .number-field.is-dragging > b { color: var(--text-primary); }
.number-field.has-prefix :deep(input) { padding-left: 27px; }
.number-field:has(input:disabled) { opacity: .5; }
.number-field :deep(input)::placeholder { color: var(--text-muted); opacity: 1; }
</style>
