<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown, Italic, Underline, AlignLeft, AlignCenter, AlignRight } from 'lucide-vue-next';
import { useStudioStore } from '@/stores/studio';
import { FONT_FAMILIES } from '@/lib/studio/text-style';
import { TEXT_CASES, VERTICAL_ALIGNMENTS } from '@/lib/studio/text-choices';
import StudioPropertyInput from './StudioPropertyInput.vue';
import StudioIconChoice from './StudioIconChoice.vue';
import StudioTextEffects from './StudioTextEffects.vue';
import type { SceneLayer } from '../../../../shared/production';

const props = defineProps<{ layer: SceneLayer; sceneId: string; effectsOnly?: boolean }>();
const studio = useStudioStore();
const identity = computed(() => `${props.sceneId}:${props.layer.id}`);
const effectsSummary = computed(() => [props.layer.textStroke?.width && 'Outline', props.layer.textShadow && 'Shadow'].filter(Boolean).join(' · ') || 'None');
const alignments = [
  { value: 'left', label: 'Align text left', icon: AlignLeft },
  { value: 'center', label: 'Align text center', icon: AlignCenter },
  { value: 'right', label: 'Align text right', icon: AlignRight },
] as const;
const weights = [[400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold'], [800, 'Extra bold'], [900, 'Black']] as const;
function patch(value: Partial<SceneLayer>, target = identity.value) {
  const [sceneId, layerId] = target.split(':');
  void studio.updateLayer(layerId, value, sceneId).catch(() => {});
}
function toggle(key: 'italic' | 'underline') {
  const sceneId = props.sceneId, layerId = props.layer.id;
  void studio.edit(draft => {
    const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === layerId);
    if (layer && !layer.locked) layer[key] = !layer[key];
  }).catch(() => {});
}
function textColor(value: string, target: string) {
  const [sceneId, layerId] = target.split(':');
  const current = studio.state?.scenes.find(scene => scene.id === sceneId)?.layers.find(layer => layer.id === layerId)?.color ?? '';
  patch({ color: value + (current.length === 9 && current.slice(7).toLowerCase() !== '00' ? current.slice(7) : '') }, target);
}
</script>

<template>
  <details class="inspector-group typography-panel" :open="!effectsOnly">
    <summary><ChevronDown :size="12" /><span>{{ effectsOnly ? 'Shared text effects' : 'Text style' }}</span><small v-if="effectsOnly">{{ effectsSummary }}</small></summary>
    <StudioTextEffects v-if="effectsOnly" :layer="layer" :scene-id="sceneId" />
    <template v-else>
    <label class="studio-field">Font
      <select aria-label="Font family" :value="layer.fontFamily ?? 'system'" @change="patch({ fontFamily: ($event.target as HTMLSelectElement).value as SceneLayer['fontFamily'] })">
        <option v-for="font in FONT_FAMILIES" :key="font.value" :value="font.value" :style="{ fontFamily: font.css }">{{ font.label }}</option>
      </select>
    </label>
    <div class="field-grid">
      <label class="studio-field">Size<StudioPropertyInput type="number" min="12" max="300" :identity="identity" :pending="!!studio.saving" :value="layer.fontSize" @commit="(value, target) => patch({ fontSize: Number(value) }, target)" /></label>
      <label class="studio-field">Weight<select aria-label="Weight" :value="layer.fontWeight" @change="patch({ fontWeight: Number(($event.target as HTMLSelectElement).value) })"><option v-if="!weights.some(([weight]) => weight === layer.fontWeight)" :value="layer.fontWeight">{{ layer.fontWeight }}</option><option v-for="[value, label] in weights" :key="value" :value="value">{{ label }}</option></select></label>
    </div>
    <div class="typography-style-row">
      <div class="inspector-segmented is-icons" role="group" aria-label="Text style">
        <button type="button" aria-label="Italic" title="Italic" :aria-pressed="!!layer.italic" @click="toggle('italic')"><Italic :size="15" /></button>
        <button type="button" aria-label="Underline" title="Underline" :aria-pressed="!!layer.underline" @click="toggle('underline')"><Underline :size="15" /></button>
      </div>
      <StudioIconChoice :options="TEXT_CASES" :value="layer.textTransform ?? 'none'" label="Text case" @choose="textTransform => patch({ textTransform })" />
    </div>
    <div class="field-grid typography-alignment">
      <div class="studio-field">Alignment<div class="inspector-segmented is-icons" role="group" aria-label="Text alignment"><button v-for="alignment in alignments" :key="alignment.value" type="button" :aria-label="alignment.label" :title="alignment.label" :aria-pressed="layer.align === alignment.value" @click="patch({ align: alignment.value })"><component :is="alignment.icon" :size="15" /></button></div></div>
      <div class="studio-field">Vertical<StudioIconChoice :options="VERTICAL_ALIGNMENTS" :value="layer.verticalAlign ?? 'middle'" label="Vertical text alignment" @choose="verticalAlign => patch({ verticalAlign })" /></div>
    </div>
    <div class="field-grid">
      <label class="studio-field" title="Multiple of the font size">Line height · ×<StudioPropertyInput aria-label="Line height" type="number" min="0.8" max="2.5" step="0.05" :identity="identity" :pending="!!studio.saving" :value="layer.lineHeight ?? 1.24" @commit="(value, target) => patch({ lineHeight: Number(value) }, target)" /></label>
      <label class="studio-field">Spacing · px<StudioPropertyInput aria-label="Letter spacing" type="number" min="-5" max="20" step="0.5" :identity="identity" :pending="!!studio.saving" :value="layer.letterSpacing ?? 0" @commit="(value, target) => patch({ letterSpacing: Number(value) }, target)" /></label>
    </div>
    <label class="studio-field color-field">Text color<StudioPropertyInput aria-label="Text color" type="color" live :identity="identity" :pending="!!studio.saving" :value="layer.color.slice(0, 7)" @commit="textColor" /><code>{{ layer.color }}</code></label>
    <details class="typography-effects">
      <summary><ChevronDown :size="12" /><span>Text effects</span><small>{{ effectsSummary }}</small></summary>
      <StudioTextEffects :layer="layer" :scene-id="sceneId" />
    </details>
    </template>
  </details>
</template>

<style scoped>
.typography-panel{min-width:0}.studio-field,.typography-effects{min-width:0;max-width:100%}
.field-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
/* Italic/underline and case share one row; every icon button ends up the same width. */
.typography-style-row{display:flex;align-items:center;gap:8px;margin-bottom:12px;min-width:0}
.typography-style-row>.inspector-segmented{flex:2 1 0;min-width:0;margin:0}.typography-style-row>.inspector-segmented:last-child{flex-grow:3}
.studio-field>.inspector-segmented{margin:0}
.typography-effects{border-top:1px solid var(--border-hair);margin-top:4px;padding-top:12px}
.typography-effects>summary{display:flex;align-items:center;gap:6px;cursor:pointer;font-size:11px;color:var(--text-muted);list-style:none;margin-bottom:8px}
.typography-effects>summary::-webkit-details-marker{display:none}.typography-effects>summary>svg{transform:rotate(-90deg)}.typography-effects[open]>summary>svg{transform:none}.typography-effects small{margin-left:auto;color:var(--text-subtle);font-size:10px}
</style>
