<script setup lang="ts">
import { computed } from 'vue';
import TextEffects from '@/components/text/TextEffects.vue';
import { useStudioStore } from '@/stores/studio';
import type { SceneLayer } from '../../../../shared/production';

/** Outline and shadow for all of a layer's text. */
const props = defineProps<{ layer: SceneLayer; sceneId: string }>();
const studio = useStudioStore();
const identity = computed(() => `${props.sceneId}:${props.layer.id}`);
const DEFAULTS = { textStroke: { color: '#000000', width: 2 }, textShadow: { color: '#000000b3', blur: 6, offsetX: 0, offsetY: 2 } };
function turn(key: 'textStroke' | 'textShadow', on: boolean) { void studio.updateLayer(props.layer.id, { [key]: on ? DEFAULTS[key] : undefined }, props.sceneId).catch(() => {}); }
function change<K extends 'textStroke' | 'textShadow'>(key: K, value: Partial<NonNullable<SceneLayer[K]>>, target: string) {
  const [sceneId, layerId] = target.split(':');
  void studio.updateLayerTextEffect(layerId, key, value, sceneId).catch(() => {});
}
</script>

<template>
  <TextEffects :stroke="layer.textStroke" :shadow="layer.textShadow" :identity="identity" :pending="!!studio.saving" :disabled="layer.locked" @switch="turn" @stroke="(value, target) => change('textStroke', value, target)" @shadow="(value, target) => change('textShadow', value, target)" />
</template>
