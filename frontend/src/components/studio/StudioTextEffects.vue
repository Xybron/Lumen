<script setup lang="ts">
import { computed } from 'vue';
import { useStudioStore } from '@/stores/studio';
import StudioPropertyInput from './StudioPropertyInput.vue';
import type { SceneLayer } from '../../../../shared/production';

/** Outline and shadow for all of a layer's text. Each effect is a switch;
 * its settings appear underneath while it is on. */
const props = defineProps<{ layer: SceneLayer; sceneId: string }>();
const studio = useStudioStore();
const identity = computed(() => `${props.sceneId}:${props.layer.id}`);
const stroke = computed(() => props.layer.textStroke?.width ? props.layer.textStroke : undefined);
const shadow = computed(() => props.layer.textShadow);
function patch(value: Partial<SceneLayer>) { void studio.updateLayer(props.layer.id, value, props.sceneId).catch(() => {}); }
function effect<K extends 'textStroke' | 'textShadow'>(key: K, value: Partial<NonNullable<SceneLayer[K]>>, target: string) {
  const [sceneId, layerId] = target.split(':');
  void studio.updateLayerTextEffect(layerId, key, value, sceneId).catch(() => {});
}
const checked = (event: Event) => (event.target as HTMLInputElement).checked;
const hex = (color: string) => color.slice(0, 7).toUpperCase();
</script>

<template>
  <div class="text-effects">
    <label class="inspector-toggle-row"><span>Outline</span><input type="checkbox" role="switch" class="inspector-switch" aria-label="Text outline" :checked="!!stroke" @change="patch({ textStroke: checked($event) ? { color: '#000000', width: 2 } : undefined })" /></label>
    <div v-if="stroke" class="text-effect-settings">
      <label class="inspector-prop"><span>Width</span><span class="inspector-unit"><StudioPropertyInput aria-label="Outline width" type="number" min="0" max="10" step="0.5" :identity="identity" :pending="!!studio.saving" :value="stroke.width" @commit="(value, target) => effect('textStroke', { width: Number(value) }, target)" /><i>px</i></span></label>
      <label class="inspector-prop"><span>Color</span><span class="inspector-swatch"><StudioPropertyInput aria-label="Outline color" type="color" live :identity="identity" :pending="!!studio.saving" :value="stroke.color.slice(0, 7)" @commit="(value, target) => effect('textStroke', { color: value }, target)" /><code>{{ hex(stroke.color) }}</code></span></label>
    </div>
    <label class="inspector-toggle-row"><span>Shadow</span><input type="checkbox" role="switch" class="inspector-switch" aria-label="Text shadow" :checked="!!shadow" @change="patch({ textShadow: checked($event) ? { color: '#000000b3', blur: 6, offsetX: 0, offsetY: 2 } : undefined })" /></label>
    <div v-if="shadow" class="text-effect-settings">
      <label class="inspector-prop"><span>Blur</span><span class="inspector-unit"><StudioPropertyInput aria-label="Shadow blur" type="number" min="0" max="30" :identity="identity" :pending="!!studio.saving" :value="shadow.blur" @commit="(value, target) => effect('textShadow', { blur: Number(value) }, target)" /><i>px</i></span></label>
      <label class="inspector-prop"><span>Color</span><span class="inspector-swatch"><StudioPropertyInput aria-label="Shadow color" type="color" live :identity="identity" :pending="!!studio.saving" :value="shadow.color.slice(0, 7)" @commit="(value, target) => effect('textShadow', { color: value }, target)" /><code>{{ hex(shadow.color) }}</code></span></label>
      <div class="inspector-prop"><span>Offset</span><span class="inspector-pair">
        <label class="inspector-unit has-prefix" title="Horizontal offset"><b>X</b><StudioPropertyInput aria-label="Horizontal shadow offset" type="number" min="-30" max="30" :identity="identity" :pending="!!studio.saving" :value="shadow.offsetX" @commit="(value, target) => effect('textShadow', { offsetX: Number(value) }, target)" /><i>px</i></label>
        <label class="inspector-unit has-prefix" title="Vertical offset"><b>Y</b><StudioPropertyInput aria-label="Vertical shadow offset" type="number" min="-30" max="30" :identity="identity" :pending="!!studio.saving" :value="shadow.offsetY" @commit="(value, target) => effect('textShadow', { offsetY: Number(value) }, target)" /><i>px</i></label>
      </span></div>
    </div>
  </div>
</template>

<style scoped>
.text-effects { display: grid; min-width: 0; padding-bottom: 4px; }
.text-effect-settings { padding: 2px 0 6px; }
.text-effect-settings > .inspector-prop:last-child { margin-bottom: 0; }
</style>
