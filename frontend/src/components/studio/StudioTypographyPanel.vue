<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown } from 'lucide-vue-next';
import TextSettings from '@/components/text/TextSettings.vue';
import type { LookValues } from '@/lib/slide-text';
import { useStudioStore } from '@/stores/studio';
import StudioTextEffects from './StudioTextEffects.vue';
import type { SceneLayer } from '../../../../shared/production';

const props = defineProps<{ layer: SceneLayer; sceneId: string; effectsOnly?: boolean }>();
const studio = useStudioStore();
const identity = computed(() => `${props.sceneId}:${props.layer.id}`);
const effectsSummary = computed(() => [props.layer.textStroke?.width && 'Outline', props.layer.textShadow && 'Shadow'].filter(Boolean).join(' · ') || 'None');
const look = computed<LookValues>(() => {
  const { fontFamily = 'system', fontSize, fontWeight, italic = false, underline = false, lineHeight = 1.24, letterSpacing = 0, textTransform = 'none', color, align } = props.layer;
  return { fontFamily, fontSize, fontWeight, italic, underline, lineHeight, letterSpacing, textTransform, color, align };
});
function patch(value: Partial<SceneLayer>, target = identity.value) {
  const [sceneId, layerId] = target.split(':');
  if (value.color) {
    // A text's own see-through color keeps that, unless it could not be seen at all.
    const current = studio.state?.scenes.find(scene => scene.id === sceneId)?.layers.find(layer => layer.id === layerId)?.color ?? '';
    if (current.length === 9 && current.slice(7).toLowerCase() !== '00') value = { ...value, color: value.color + current.slice(7) };
  }
  void studio.updateLayer(layerId, value, sceneId).catch(() => {});
}
function toggle(key: 'italic' | 'underline') {
  const sceneId = props.sceneId, layerId = props.layer.id;
  void studio.edit(draft => {
    const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === layerId);
    if (layer && !layer.locked) layer[key] = !layer[key];
  }).catch(() => {});
}
</script>

<template>
  <details class="inspector-group typography-panel" :open="!effectsOnly">
    <summary><ChevronDown :size="12" /><span>{{ effectsOnly ? 'Shared text effects' : 'Text style' }}</span><small v-if="effectsOnly">{{ effectsSummary }}</small></summary>
    <TextSettings v-if="!effectsOnly" :look="look" :identity="identity" :pending="!!studio.saving" :disabled="layer.locked" :vertical="layer.verticalAlign ?? 'middle'" @change="patch" @toggle="toggle" @vertical="verticalAlign => patch({ verticalAlign })" />
    <StudioTextEffects :layer="layer" :scene-id="sceneId" />
  </details>
</template>

<style scoped>
.typography-panel { min-width: 0; }
.typography-panel > .text-settings { margin-bottom: 6px; }
</style>
