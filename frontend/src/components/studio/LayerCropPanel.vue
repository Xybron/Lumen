<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown, Crop, RotateCcw, Square, Circle } from 'lucide-vue-next';
import { useStudioStore } from '@/stores/studio';
import StudioPropertyInput from './StudioPropertyInput.vue';
import {
  FRAME_ASPECT_PRESETS,
  isDefaultLayerCrop,
  isDefaultMediaFrame,
  normalizeLayerCrop,
  normalizeMediaFrame,
  type FrameAspectPreset,
} from '@/lib/studio/layer-crop';
import type { LayerCrop, LayerMaskShape, SceneLayer } from '../../../../shared/production';

const props = withDefaults(defineProps<{ layer: SceneLayer; sceneId: string; supportsMediaFraming?: boolean; defaultOpen?: boolean }>(), {
  supportsMediaFraming: false,
  defaultOpen: false,
});
const studio = useStudioStore();

const crop = computed(() => normalizeLayerCrop(props.layer.crop));
const frame = computed(() => normalizeMediaFrame(props.layer.mediaFrame));
const hasChanges = computed(() => !isDefaultLayerCrop(props.layer.crop) || (props.supportsMediaFraming && !isDefaultMediaFrame(props.layer.mediaFrame)));
const summaryLabel = computed(() => {
  if (crop.value.shape === 'ellipse') return 'Oval';
  if (!isDefaultLayerCrop(props.layer.crop)) return 'Masked';
  if (props.supportsMediaFraming) return !isDefaultMediaFrame(props.layer.mediaFrame) ? 'Framed' : props.layer.fit === 'cover' ? 'Fill' : 'Fit';
  return 'None';
});
const cropping = computed(() => studio.croppingLayerId === props.layer.id);
const identity = computed(() => `${props.sceneId}:${props.layer.id}`);

const currentRatio = computed(() => {
  const w = props.layer.width * 19.2;
  const h = props.layer.height * 10.8;
  return h > 0 ? w / h : 16 / 9;
});
const activePreset = computed<FrameAspectPreset | null>(() => {
  if (crop.value.top > 0 || crop.value.right > 0 || crop.value.bottom > 0 || crop.value.left > 0) return null;
  const match = FRAME_ASPECT_PRESETS.find(item => Math.abs(currentRatio.value - item.ratio) / item.ratio < 0.025);
  return match?.id ?? null;
});

const positions = [
  { x: 0, y: 0, label: 'Top left' }, { x: 0.5, y: 0, label: 'Top center' }, { x: 1, y: 0, label: 'Top right' },
  { x: 0, y: 0.5, label: 'Center left' }, { x: 0.5, y: 0.5, label: 'Center' }, { x: 1, y: 0.5, label: 'Center right' },
  { x: 0, y: 1, label: 'Bottom left' }, { x: 0.5, y: 1, label: 'Bottom center' }, { x: 1, y: 1, label: 'Bottom right' },
] as const;

const sides = [
  { key: 'top', label: 'Top' },
  { key: 'right', label: 'Right' },
  { key: 'bottom', label: 'Bottom' },
  { key: 'left', label: 'Left' },
] as const;

function toggleCropMode() {
  if (props.layer.locked) return;
  studio.croppingLayerId = cropping.value ? null : props.layer.id;
}

function setPreset(preset: FrameAspectPreset) {
  if (props.layer.locked) return;
  void studio.applyLayerFramePreset(props.layer.id, preset, props.sceneId, !props.supportsMediaFraming).catch(() => {});
}

function setShape(shape: LayerMaskShape) {
  if (props.layer.locked) return;
  void studio.updateLayerCrop(props.layer.id, { shape }, props.sceneId).catch(() => {});
}

function setFit(event: Event) {
  if (props.layer.locked) return;
  const fit = (event.target as HTMLSelectElement).value === 'contain' ? 'contain' : 'cover';
  void studio.updateLayer(props.layer.id, { fit }, props.sceneId).catch(() => {});
}

function setPosition(x: number, y: number) {
  if (props.layer.locked) return;
  void studio.updateLayerMediaFrame(props.layer.id, { x, y }, props.sceneId).catch(() => {});
}

function commitPan(axis: 'x' | 'y', input: string, target: string) {
  const [sceneId, layerId] = target.split(':');
  const parsed = Number(input);
  if (!Number.isFinite(parsed)) return;
  void studio.updateLayerMediaFrame(layerId, { [axis]: Math.max(0, Math.min(100, parsed)) / 100 }, sceneId).catch(() => {});
}

function commitZoom(input: string, target: string) {
  const [sceneId, layerId] = target.split(':');
  const parsed = Number(input);
  if (!Number.isFinite(parsed)) return;
  void studio.updateLayerMediaFrame(layerId, { zoom: Math.max(100, Math.min(300, parsed)) / 100 }, sceneId).catch(() => {});
}

function sideLimit(side: 'top' | 'right' | 'bottom' | 'left') {
  const opposite = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' } as const;
  return Math.max(0, Math.round((95 - crop.value[opposite[side]]) * 10) / 10);
}

function commitSide(side: keyof Pick<LayerCrop, 'top' | 'right' | 'bottom' | 'left'>, input: string, target: string) {
  const [sceneId, layerId] = target.split(':');
  const parsed = Number(input);
  if (!Number.isFinite(parsed)) return;
  void studio.updateLayerCrop(layerId, { [side]: Math.max(0, Math.min(95, parsed)) }, sceneId).catch(() => {});
}

function resetAll() {
  if (props.layer.locked) return;
  void studio.resetLayerCropAndFrame(props.layer.id, props.sceneId).catch(() => {});
}

function isAnchorActive(x: number, y: number) {
  return Math.abs(frame.value.x - x) < 0.02 && Math.abs(frame.value.y - y) < 0.02;
}
</script>

<template>
  <details class="inspector-group crop-frame-group" :open="defaultOpen || hasChanges || cropping">
    <summary>
      <ChevronDown :size="12" />
      <span>Crop &amp; frame</span>
      <small>{{ summaryLabel }}</small>
    </summary>

    <div class="crop-toolbar">
      <button type="button" class="s-button crop-canvas-toggle" :aria-pressed="cropping" aria-label="Crop on canvas" title="Drag crop edges or pan subject directly on canvas (double-click layer)" @click="toggleCropMode">
        <Crop :size="12" />
        <span>{{ cropping ? 'Done cropping' : 'Crop on canvas' }}</span>
      </button>
      <button type="button" class="s-icon" aria-label="Reset crop and framing" title="Reset crop and framing" :disabled="!hasChanges" @click="resetAll">
        <RotateCcw :size="12" />
      </button>
    </div>

    <div class="crop-section-row">
      <span class="crop-sublabel">Frame ratio</span>
      <div class="crop-segmented" role="group" aria-label="Frame aspect ratio">
        <button v-for="preset in FRAME_ASPECT_PRESETS" :key="preset.id" type="button" :aria-pressed="activePreset === preset.id" :aria-label="`Frame ratio ${preset.label}`" @click="setPreset(preset.id)">{{ preset.label }}</button>
      </div>
    </div>

    <div class="crop-section-row">
      <span class="crop-sublabel">Mask shape</span>
      <div class="crop-segmented crop-shape-toggle" role="group" aria-label="Mask shape">
        <button type="button" :aria-pressed="crop.shape === 'rect'" aria-label="Rectangle mask" @click="setShape('rect')"><Square :size="11" />Rectangle</button>
        <button type="button" :aria-pressed="crop.shape === 'ellipse'" aria-label="Oval mask" @click="setShape('ellipse')"><Circle :size="11" />Oval</button>
      </div>
    </div>

    <template v-if="supportsMediaFraming">
      <div class="crop-framing-row">
        <label class="crop-scale-field">
          <span>Scale</span>
          <select aria-label="Image fit" :value="layer.fit" @change="setFit">
            <option value="cover">Fill frame (crop)</option>
            <option value="contain">Fit inside frame</option>
          </select>
        </label>
        <div class="crop-position-block">
          <span>Focus</span>
          <div class="crop-position-grid" role="group" aria-label="Source focus position">
            <button v-for="pos in positions" :key="pos.label" type="button" :aria-label="`Focus ${pos.label.toLowerCase()}`" :aria-pressed="isAnchorActive(pos.x, pos.y)" @click="setPosition(pos.x, pos.y)"><i /></button>
          </div>
        </div>
      </div>

      <label class="studio-field crop-zoom-field">
        Zoom <span>{{ Math.round(frame.zoom * 100) }}%</span>
        <StudioPropertyInput type="range" live min="100" max="300" step="1" aria-label="Source zoom" :identity="identity" :pending="!!studio.saving" :value="Math.round(frame.zoom * 100)" @commit="commitZoom" />
      </label>

      <div class="field-grid crop-pan-grid">
        <label class="studio-field">
          Focus X · %
          <StudioPropertyInput type="number" aria-label="Focus X" min="0" max="100" step="1" :identity="`${identity}:panx`" :pending="!!studio.saving" :value="Math.round(frame.x * 100)" @commit="(value, target) => commitPan('x', value, target)" />
        </label>
        <label class="studio-field">
          Focus Y · %
          <StudioPropertyInput type="number" aria-label="Focus Y" min="0" max="100" step="1" :identity="`${identity}:pany`" :pending="!!studio.saving" :value="Math.round(frame.y * 100)" @commit="(value, target) => commitPan('y', value, target)" />
        </label>
      </div>
    </template>

    <section class="edge-crop" aria-label="Edge crop">
      <div class="edge-crop-heading">
        <span>Edge crop</span>
        <span class="edge-crop-unit">%</span>
      </div>
      <div class="crop-map">
        <div class="crop-map-outline" :class="{ 'is-ellipse': crop.shape === 'ellipse' }" aria-hidden="true" />
        <label v-for="side in sides" :key="side.key" :class="['crop-side', `crop-${side.key}`]">
          <span>{{ side.label }}</span>
          <StudioPropertyInput type="number" :aria-label="`Crop ${side.label.toLowerCase()}`" :identity="`${identity}:${side.key}`" :pending="!!studio.saving" :value="crop[side.key]" min="0" :max="sideLimit(side.key)" step="0.5" @commit="(value, target) => commitSide(side.key, value, target)" />
        </label>
        <div class="crop-map-center" aria-hidden="true">
          <div class="crop-map-window" :class="{ 'is-ellipse': crop.shape === 'ellipse' }" :style="{ inset: `${crop.top * 0.42}% ${crop.right * 0.42}% ${crop.bottom * 0.42}% ${crop.left * 0.42}%` }" />
        </div>
      </div>
      <p class="crop-help">Applies to this scene only. Double-click the canvas to drag edges or reframe.</p>
    </section>
  </details>
</template>

<style scoped>
.crop-frame-group { min-width: 0; }
.crop-toolbar { display: flex; align-items: center; gap: 6px; margin-bottom: 13px; }
.crop-canvas-toggle { flex: 1; justify-content: center; gap: 6px; min-height: 30px; padding: 6px 8px; font-size: 10px; border-radius: 6px; }
.crop-canvas-toggle[aria-pressed="true"] { color: var(--accent); border-color: #ddfb7366; background: #ddfb7314; }
.crop-toolbar .s-icon { width: 30px; height: 30px; flex-shrink: 0; }
.crop-section-row { display: grid; gap: 6px; margin-bottom: 12px; }
.crop-sublabel { font-size: 9px; color: #f4f4f580; }
.crop-segmented { display: flex; gap: 3px; padding: 3px; border-radius: 6px; background: var(--surface-0, #111215); border: 1px solid var(--border-hair); }
.crop-segmented button { flex: 1; min-width: 0; display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 25px; padding: 4px 5px; border-radius: 4px; font-size: 10px; color: var(--text-muted); }
.crop-segmented button:hover { color: var(--text-primary); }
.crop-segmented button[aria-pressed="true"] { color: var(--accent); background: #ddfb7316; }
.crop-framing-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; margin: 14px 0 12px; }
.crop-scale-field { display: flex; flex-direction: column; gap: 6px; font-size: 10px; color: #9aabb1; min-width: 0; }
.crop-scale-field select { width: 100%; min-width: 0; padding: 7px 8px; border: 1px solid #ffffff14; border-radius: 5px; background: #ffffff05; color: #f4f4f5; font-size: 11px; }
.crop-position-block { display: flex; flex-direction: column; align-items: flex-end; gap: 5px; font-size: 9px; color: #f4f4f580; }
.crop-position-grid { display: grid; grid-template-columns: repeat(3, 18px); gap: 1px; padding: 4px; background: var(--surface-2, #202226); border: 1px solid var(--border-hair); border-radius: 6px; }
.crop-position-grid button { height: 17px; display: grid; place-items: center; border-radius: 3px; }
.crop-position-grid i { width: 3px; height: 3px; border-radius: 50%; background: var(--text-subtle, #7c828c); }
.crop-position-grid button[aria-pressed="true"] { background: color-mix(in srgb, var(--accent) 16%, transparent); }
.crop-position-grid button[aria-pressed="true"] i { width: 5px; height: 5px; background: var(--accent); }
.crop-zoom-field { margin-bottom: 12px; }
.crop-pan-grid { margin-bottom: 4px; }
.edge-crop { margin-top: 12px; padding-top: 12px; border-top: 1px solid #ffffff0c; }
.edge-crop-heading { display: flex; align-items: center; justify-content: space-between; font-size: 10px; color: #f4f4f5a6; margin-bottom: 10px; }
.edge-crop-unit { font-size: 9px; color: #f4f4f566; }
.crop-map { position: relative; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: repeat(3, auto); gap: 7px; align-items: center; }
.crop-map-outline { position: absolute; inset: 20px 24px; border: 1px dashed #ddfb7330; border-radius: 8px; pointer-events: none; }
.crop-map-outline.is-ellipse { border-radius: 50%; }
.crop-side { position: relative; display: flex; flex-direction: column; gap: 4px; min-width: 0; color: #f4f4f580; font-size: 9px; text-align: center; }
.crop-side :deep(input) { width: 100%; min-width: 0; height: 30px; padding: 4px 3px; border: 1px solid #ffffff0e; border-radius: 6px; background: #202224; color: #f4f4f5; text-align: center; font: inherit; font-size: 11px; font-variant-numeric: tabular-nums; outline: none; appearance: textfield; -moz-appearance: textfield; }
.crop-side :deep(input:focus-visible) { border-color: #ddfb73; box-shadow: 0 0 0 2px #ddfb7315; }
.crop-top { grid-area: 1 / 2; }
.crop-right { grid-area: 2 / 3; }
.crop-bottom { grid-area: 3 / 2; }
.crop-left { grid-area: 2 / 1; }
.crop-map-center { position: relative; grid-area: 2 / 2; justify-self: center; width: 34px; height: 24px; margin-top: 14px; border: 1px solid #ffffff1a; border-radius: 4px; background: #16181b; overflow: hidden; }
.crop-map-window { position: absolute; background: #ddfb7326; border: 1px solid #ddfb73aa; border-radius: 2px; }
.crop-map-window.is-ellipse { border-radius: 50%; }
.crop-help { margin: 10px 0 0; color: #f4f4f566; font-size: 9px; line-height: 1.6; }
</style>
