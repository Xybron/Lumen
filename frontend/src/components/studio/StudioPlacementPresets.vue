<script setup lang="ts">
import { computed } from 'vue';
import { useStudioStore } from '@/stores/studio';
import { layerPreset, matchingLayerPreset, type LayerPreset } from '@/lib/studio/layer-layout';
import { notesLayerPreset } from '@/lib/studio/notes-layout';
import type { SceneLayer } from '../../../../shared/production';

/** One-click placements drawn as miniature frames, so the operator sees where
 * the layer will go before choosing. The chosen placement stays highlighted. */
const props = defineProps<{ layer: SceneLayer; notes?: boolean; label: string }>();
const studio = useStudioStore();
const presets = [
  { value: 'full', label: 'Full screen' }, { value: 'lower-third', label: 'Lower third' }, { value: 'upper-third', label: 'Upper third' },
] as const satisfies readonly { value: LayerPreset; label: string }[];
const geometry = (preset: LayerPreset) => props.notes ? notesLayerPreset(props.layer, preset) : layerPreset(props.layer, preset);
const current = computed(() => matchingLayerPreset(props.layer, presets.map(preset => preset.value), geometry));
const options = computed(() => presets.map(preset => {
  const frame = { ...props.layer, ...geometry(preset.value) };
  return { ...preset, frame: { left: `${frame.x}%`, top: `${frame.y}%`, width: `${frame.width}%`, height: `${frame.height}%` } };
}));
function place(preset: LayerPreset) { void studio.presetLayer(props.layer.id, preset).catch(() => {}); }
</script>

<template>
  <div class="inspector-placement-field">
    <span class="inspector-control-label">Placement</span>
    <div class="inspector-placement" role="group" :aria-label="label">
      <button v-for="option in options" :key="option.value" type="button" :aria-pressed="current === option.value" @click="place(option.value)">
        <span class="placement-glyph" aria-hidden="true"><i :style="option.frame" /></span>{{ option.label }}
      </button>
    </div>
  </div>
</template>
