<script setup lang="ts">
import { computed } from 'vue';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { usePickerPopover } from '@/composables/usePickerPopover';
import StudioColorPicker from '@/components/studio/StudioColorPicker.vue';
import StudioPropertyInput from '@/components/studio/StudioPropertyInput.vue';
import { hexColor, typedColor } from '@/lib/hex-color';

/** A color the way design tools show it: its sample opens the picker, its code can be typed or pasted. */
const props = withDefaults(defineProps<{ label: string; value: string | null; identity: string; pending?: boolean; disabled?: boolean; empty?: string }>(), { empty: 'Mixed' });
const emit = defineEmits<{ change: [value: string, identity: string] }>();
const { trigger, open, place } = usePickerPopover(260);
const hex = computed(() => props.value === null ? null : hexColor(props.value));
function typed(value: string, identity: string) {
  const color = typedColor(value);
  if (color) emit('change', color, identity);
}
</script>

<template>
  <div class="inspector-unit color-field" data-field-group>
    <Popover v-model:open="open">
      <PopoverTrigger as-child><button ref="trigger" type="button" data-selection-swatch :aria-label="label" :title="label" :disabled="disabled" :class="{ 'is-mixed': !hex }"><span :style="hex ? { background: value! } : undefined" /></button></PopoverTrigger>
      <PopoverContent class="color-field-popover" align="start" v-bind="place"><StudioColorPicker :value="hex ?? '#ffffff'" :identity="identity" :pending="pending" @commit="(value, target) => emit('change', value, target)" /></PopoverContent>
    </Popover>
    <StudioPropertyInput :aria-label="`${label} code`" :value="hex?.slice(1).toUpperCase() ?? ''" :placeholder="hex ? undefined : empty" :identity="identity" :pending="pending" :disabled="disabled" maxlength="7" trim spellcheck="false" autocomplete="off" @commit="typed" />
  </div>
</template>

<style scoped>
.color-field > button { position: absolute; left: 6px; display: grid; width: 20px; height: 20px; padding: 0; border: 1px solid #ffffff2e; border-radius: 5px; overflow: hidden; cursor: pointer; }
.color-field > button:hover { border-color: #ffffff70; }
.color-field > button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.color-field > button.is-mixed { background: conic-gradient(#7dd3fc, #c5a0ff, #ed8c7b, #e3ff73, #7dd3fc); }
.color-field > button:disabled { opacity: .5; cursor: default; }
.color-field :deep(input) { padding-left: 34px; text-transform: uppercase; }
.color-field :deep(input)::placeholder { color: var(--text-muted); opacity: 1; text-transform: none; }
:global(.color-field-popover[data-slot=popover-content]) { width: 260px; padding: 16px; background: var(--overlay-surface); border: 1px solid var(--border-glow); border-radius: var(--radius-menu); box-shadow: var(--shadow-menu); }
@media (pointer: coarse) { .color-field > button { width: 28px; height: 28px; } .color-field :deep(input) { padding-left: 42px; } }
</style>
