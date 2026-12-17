<script setup lang="ts">
import { computed } from 'vue';
import { Palette, SlidersHorizontal, Timer, LayoutTemplate } from 'lucide-vue-next';
import { useStudioStore } from '@/stores/studio';
import StudioPropertyInput from './StudioPropertyInput.vue';
import type { SceneLayer } from '../../../../shared/production';

/** One switch for how a channel layer looks: the channel's own design, or
 * this scene's styling. Notes, presentations and timers share it. */
const props = defineProps<{ layer: SceneLayer; sceneId: string; kind: 'notes' | 'timer' | 'presentation' }>();
const studio = useStudioStore();
type Style = NonNullable<SceneLayer['channelStyle']>;
const current = computed<Style>(() => props.layer.channelStyle === 'overlay' ? 'overlay' : 'slide');
const options = computed(() => props.kind === 'timer'
  ? [{ value: 'overlay' as const, label: 'Timer only', icon: Timer }, { value: 'slide' as const, label: 'Full design', icon: LayoutTemplate }]
  : [{ value: 'slide' as const, label: props.kind === 'notes' ? 'Notes design' : 'Slide design', icon: Palette },
      { value: 'overlay' as const, label: 'Custom', icon: SlidersHorizontal }]);
const groupLabel = computed(() => ({ notes: 'Notes look', timer: 'Timer source design', presentation: 'Channel presentation' })[props.kind]);
const note = computed(() => {
  const custom = current.value === 'overlay';
  if (props.kind === 'timer') return custom ? 'A transparent timer. Your scene supplies the rest.' : 'Includes the timer, headings and channel background.';
  if (props.kind === 'notes') return custom ? 'Uses this scene’s fill and text style below. The notes still update live.' : 'Follows Slide appearance in Notes and reflows to fit this layer.';
  return custom ? 'Uses this layer’s fill and text style. Clearing the channel shows the layers below.' : 'Uses the presentation’s own slide design.';
});
const identity = (field: string) => `${props.sceneId}:${props.layer.id}:${field}`;
function patch(value: Partial<SceneLayer>, target = identity('look')) {
  const [sceneId, layerId] = target.split(':');
  void studio.updateLayer(layerId, value, sceneId).catch(() => {});
}
function timerColor(color: string, target: string) {
  const [sceneId, layerId] = target.split(':');
  const previous = studio.state?.scenes.find(scene => scene.id === sceneId)?.layers.find(layer => layer.id === layerId)?.color ?? '';
  // Keep a deliberate partial alpha, but never leave a newly chosen color invisible.
  patch({ color: color + (previous.length === 9 && previous.slice(7).toLowerCase() !== '00' ? previous.slice(7) : '') }, target);
}
function choose(channelStyle: Style) {
  if (channelStyle === current.value) return;
  if (props.kind !== 'timer') { patch({ channelStyle }); return; }
  // Full design has the channel's 16:9 canvas; Timer only uses a compact strip.
  const height = Math.min(100, props.layer.width * (channelStyle === 'slide' ? 1 : 16 / 45));
  patch({ channelStyle, height, y: Math.min(props.layer.y, 100 - height) });
}
</script>

<template>
  <div class="inspector-look">
    <span class="inspector-control-label">Look</span>
    <div class="inspector-segmented" role="group" :aria-label="groupLabel">
      <button v-for="option in options" :key="option.value" type="button" :aria-pressed="current === option.value" @click="choose(option.value)">
        <component :is="option.icon" :size="13" aria-hidden="true" />{{ option.label }}
      </button>
    </div>
    <p class="inspector-channel-note">{{ note }}</p>
    <template v-if="kind === 'timer' && current === 'overlay'">
      <label class="studio-check"><input type="checkbox" :checked="layer.timerUseChannelStyle !== false" @change="patch({ timerUseChannelStyle: ($event.target as HTMLInputElement).checked })" />Use timer styling</label>
      <label v-if="layer.timerUseChannelStyle === false" class="studio-field color-field">Timer color<StudioPropertyInput type="color" live :identity="identity('color')" :pending="!!studio.saving" :value="layer.color.slice(0, 7)" @commit="timerColor" /></label>
    </template>
  </div>
</template>
