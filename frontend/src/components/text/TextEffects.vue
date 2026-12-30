<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { SlidersHorizontal } from 'lucide-vue-next';
import type { LayerTextShadow, LayerTextStroke } from '../../../../shared/production';
import ColorField from './ColorField.vue';
import NumberField from './NumberField.vue';

/** Outline and shadow. Each is a switch, with its settings underneath while it is on. `soft` says that
 * the shadow is the layout's own, which keeps its settings behind a button until someone wants another. */
const props = defineProps<{ stroke?: LayerTextStroke; shadow?: LayerTextShadow; soft?: boolean; identity: string; pending?: boolean; disabled?: boolean }>();
const emit = defineEmits<{ switch: [effect: 'textStroke' | 'textShadow', on: boolean]; stroke: [patch: Partial<LayerTextStroke>, identity: string]; shadow: [patch: Partial<LayerTextShadow>, identity: string] }>();
const id = useId(), adjusting = ref(false), outline = computed(() => props.stroke?.width ? props.stroke : undefined);
const settings = computed(() => props.shadow && (!props.soft || adjusting.value) ? props.shadow : undefined);
const checked = (event: Event) => (event.target as HTMLInputElement).checked;
</script>

<template>
  <div class="text-effects">
    <label class="inspector-toggle-row"><span>Outline</span><input type="checkbox" role="switch" class="inspector-switch" aria-label="Text outline" :checked="!!outline" :disabled="disabled" @change="emit('switch', 'textStroke', checked($event))" /></label>
    <div v-if="outline" class="inspector-pair">
      <NumberField label="Outline width" sign="W" :value="outline.width" :identity="identity" :pending="pending" :disabled="disabled" :min="0" :max="10" :step=".5" unit="px" @change="(width, target) => emit('stroke', { width }, target)" />
      <ColorField label="Outline color" :value="outline.color" :identity="identity" :pending="pending" :disabled="disabled" @change="(color, target) => emit('stroke', { color }, target)" />
    </div>
    <div class="inspector-toggle-row">
      <label :for="id">Shadow</label>
      <button v-if="shadow && soft" type="button" class="text-effect-adjust" aria-label="Adjust shadow" title="Adjust shadow" :aria-expanded="adjusting" :disabled="disabled" @click="adjusting = !adjusting"><SlidersHorizontal :size="13" /></button>
      <input :id="id" type="checkbox" role="switch" class="inspector-switch" aria-label="Text shadow" :checked="!!shadow" :disabled="disabled" @change="emit('switch', 'textShadow', checked($event))" />
    </div>
    <div v-if="settings" class="text-effect-shadow">
      <div class="inspector-pair">
        <NumberField label="Horizontal shadow offset" sign="X" :value="settings.offsetX" :identity="identity" :pending="pending" :disabled="disabled" :min="-30" :max="30" unit="px" @change="(offsetX, target) => emit('shadow', { offsetX }, target)" />
        <NumberField label="Vertical shadow offset" sign="Y" :value="settings.offsetY" :identity="identity" :pending="pending" :disabled="disabled" :min="-30" :max="30" unit="px" @change="(offsetY, target) => emit('shadow', { offsetY }, target)" />
      </div>
      <div class="inspector-pair">
        <NumberField label="Shadow blur" sign="B" :value="settings.blur" :identity="identity" :pending="pending" :disabled="disabled" :min="0" :max="30" unit="px" @change="(blur, target) => emit('shadow', { blur }, target)" />
        <ColorField label="Shadow color" :value="settings.color" :identity="identity" :pending="pending" :disabled="disabled" @change="(color, target) => emit('shadow', { color }, target)" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.text-effects, .text-effect-shadow { display: grid; min-width: 0; }
.text-effect-shadow { gap: 6px; }
.text-effects > .inspector-pair, .text-effect-shadow { padding: 0 0 8px; }
.inspector-toggle-row > label { flex: 1; cursor: pointer; }
.text-effect-adjust { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 6px; color: var(--text-muted); }
.text-effect-adjust:hover, .text-effect-adjust[aria-expanded="true"] { color: var(--text-primary); background: var(--bg-hover); }
</style>
