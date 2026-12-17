<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown } from 'lucide-vue-next';
import { useStudioStore } from '@/stores/studio';
import { VERTICAL_ALIGNMENTS } from '@/lib/studio/text-choices';
import StudioPropertyInput from './StudioPropertyInput.vue';
import StudioIconChoice from './StudioIconChoice.vue';
import type { SceneLayer, ScriptureLayerDesign, LyricsLayerDesign } from '../../../../shared/production';

/** How Scripture or Lyrics text is arranged in its layer: the order of the
 * elements, the space between them and where the group sits in the frame. */
const props = defineProps<{ layer: SceneLayer; sceneId: string; kind: 'scripture' | 'lyrics' }>();
const studio = useStudioStore();
const lyrics = computed(() => props.kind === 'lyrics');
const channelLabel = computed(() => lyrics.value ? 'Lyrics' : 'Scripture');
const design = computed(() => lyrics.value ? props.layer.lyrics : props.layer.scripture);
const layout = computed(() => design.value?.layout ?? 'stack');
const identity = computed(() => `${props.sceneId}:${props.layer.id}`);
// Miniature frames like Placement's: long bars are the main text, short faint
// bars the reference or song details. Positions are percentages of the frame.
type Bar = { left: string; top: string; width: string; height: string; faint?: boolean };
const text = (left: number, top: number, width: number): Bar => ({ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: '11%' });
const detail = (left: number, top: number, width: number): Bar => ({ ...text(left, top, width), height: '8%', faint: true });
const layouts = computed(() => [
  { value: 'stack', label: 'Stacked', short: 'Stacked', bars: [text(20, 24, 60), text(27, 42, 46), detail(36, 64, 28)] },
  { value: 'header', label: lyrics.value ? 'Title above' : 'Reference above', short: 'Above', bars: [detail(36, 22, 28), text(20, 40, 60), text(27, 58, 46)] },
  { value: 'split', label: lyrics.value ? 'Split details' : 'Split reference', short: 'Split', bars: [detail(10, 36, 22), detail(10, 52, 15), text(40, 30, 50), text(40, 48, 42)] },
] as const);
const layoutLabel = computed(() => layouts.value.find(option => option.value === layout.value)?.label);
function save(value: ScriptureLayerDesign | LyricsLayerDesign, target = identity.value) {
  const [sceneId, layerId] = target.split(':');
  void (lyrics.value ? studio.updateLayerLyrics(layerId, value, sceneId) : studio.updateLayerScripture(layerId, value, sceneId)).catch(() => {});
}
function vertical(verticalAlign: NonNullable<SceneLayer['verticalAlign']>) { void studio.updateLayer(props.layer.id, { verticalAlign }, props.sceneId).catch(() => {}); }
</script>

<template>
  <details class="inspector-group composition-settings">
    <summary><ChevronDown :size="12" /><span>Composition</span><small>{{ layoutLabel }}</small></summary>
    <div class="inspector-placement composition-layouts" role="group" :aria-label="`${channelLabel} composition`">
      <button v-for="option in layouts" :key="option.value" type="button" :aria-label="option.label" :title="option.label" :aria-pressed="layout === option.value" @click="save({ layout: option.value })">
        <span class="placement-glyph" aria-hidden="true"><i v-for="(bar, index) in option.bars" :key="index" :class="{ 'is-faint': bar.faint }" :style="{ left: bar.left, top: bar.top, width: bar.width, height: bar.height }" /></span>{{ option.short }}
      </button>
    </div>
    <label v-if="layout === 'split'" class="inspector-prop"><span>{{ lyrics ? 'Details' : 'Reference' }} width</span><span class="inspector-unit"><StudioPropertyInput :aria-label="lyrics ? 'Details column width' : 'Reference column width'" type="number" min="10" max="60" :value="lyrics ? layer.lyrics?.metadataWidth ?? 25 : layer.scripture?.referenceWidth ?? 24" :identity="`${identity}:width`" :pending="!!studio.saving" @commit="(value, target) => save(lyrics ? { metadataWidth: Number(value) } : { referenceWidth: Number(value) }, target)" /><i>%</i></span></label>
    <label class="inspector-prop"><span>Gap</span><span class="inspector-unit"><StudioPropertyInput :aria-label="`${channelLabel} element gap`" type="number" min="0" max="100" :value="design?.gap ?? 12" :identity="`${identity}:gap`" :pending="!!studio.saving" @commit="(value, target) => save({ gap: Number(value) }, target)" /><i>px</i></span></label>
    <div class="inspector-prop"><span>Vertical</span><StudioIconChoice :options="VERTICAL_ALIGNMENTS" :value="layer.verticalAlign ?? 'middle'" :label="`${channelLabel} vertical alignment`" @choose="vertical" /></div>
  </details>
</template>

<style scoped>
.composition-layouts { margin-bottom: 12px; }
.composition-settings { padding-bottom: 6px; }
</style>
