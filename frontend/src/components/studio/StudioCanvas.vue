<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useMediaQuery, useResizeObserver } from '@vueuse/core';
import { Lock, RotateCcw, Check } from 'lucide-vue-next';
import ScenePoster from './ScenePoster.vue';
import StudioMonitor from './StudioMonitor.vue';
import LayerContextMenu from './LayerContextMenu.vue';
import { useStudioStore } from '@/stores/studio';
import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { subscribeTopics } from '@/lib/ws';
import { useAnimationPreview } from '@/composables/useAnimationPreview';
import { canvasSnapTargets, moveRect, resizeRect, type CanvasRect, type ResizeHandle, type SnapGuide } from '@/lib/studio/canvas-geometry';
import { dragCropHandle, dragPanInCrop, hasCropInsets, isCroppableSourceKind, isDefaultLayerCrop, isDefaultMediaFrame, normalizeLayerCrop, normalizeMediaFrame } from '@/lib/studio/layer-crop';
import { textPaddingForLayer } from '@/lib/studio/text-padding';
import type { LayerCrop, LayerMediaFrame, SceneLayer, StudioScene, StudioSource } from '../../../../shared/production';

const props = defineProps<{ scene: StudioScene | null; sources: StudioSource[]; engineRunning: boolean; monitorSuspended?: boolean }>();
const emit = defineEmits<{ inspect: [] }>();
const studio = useStudioStore();
const content = useContentStore(), engines = useEnginesStore();
const motion = useAnimationPreview();
const isAnimationPreview = computed(() => motion.sceneId.value === props.scene?.id && motion.elapsedMs.value !== null);
const frame = ref<HTMLElement | null>(null), previewReady = ref(false), menuOpen = ref(false);
const frameSize = ref({ width: 0, height: 0 }), coarsePointer = useMediaQuery('(pointer: coarse)');
const handleSize = computed(() => coarsePointer.value ? 12 : 8);
useResizeObserver(frame, entries => {
  const bounds = entries[0]?.contentRect;
  if (bounds) frameSize.value = { width: bounds.width, height: bounds.height };
});
interface Interaction {
  pointerId: number; sceneId: string; layerId: string; startX: number; startY: number;
  initial: CanvasRect; rect: CanvasRect; handle: ResizeHandle | null; moved: boolean;
}
interface CropInteraction {
  pointerId: number; sceneId: string; layerId: string; startX: number; startY: number;
  mode: 'pan' | ResizeHandle;
  initialRect: CanvasRect; initialCrop: Required<LayerCrop>; initialFrame: LayerMediaFrame;
  rect: CanvasRect; crop: LayerCrop | null; mediaFrame: LayerMediaFrame | null;
  moved: boolean;
}
const interaction = ref<Interaction | null>(null), cropInteraction = ref<CropInteraction | null>(null), guides = ref<SnapGuide[]>([]);
const handles: { key: ResizeHandle; label: string }[] = [
  { key: 'nw', label: 'Resize layer top left' }, { key: 'n', label: 'Resize layer top' },
  { key: 'ne', label: 'Resize layer top right' }, { key: 'e', label: 'Resize layer right' },
  { key: 'se', label: 'Resize layer' }, { key: 's', label: 'Resize layer bottom' },
  { key: 'sw', label: 'Resize layer bottom left' }, { key: 'w', label: 'Resize layer left' },
];
const cropHandles: { key: ResizeHandle; label: string }[] = [
  { key: 'nw', label: 'Crop top left' }, { key: 'n', label: 'Crop top edge' },
  { key: 'ne', label: 'Crop top right' }, { key: 'e', label: 'Crop right edge' },
  { key: 'se', label: 'Crop bottom right' }, { key: 's', label: 'Crop bottom edge' },
  { key: 'sw', label: 'Crop bottom left' }, { key: 'w', label: 'Crop left edge' },
];
function isMediaFramedLayer(layer: SceneLayer | null | undefined): boolean {
  if (!layer || layer.kind !== 'source' || !layer.sourceId) return false;
  return isCroppableSourceKind(props.sources.find(item => item.id === layer.sourceId)?.kind);
}
function canCropLayer(layer: SceneLayer | null | undefined): boolean {
  return !!layer && !layer.locked;
}
const draftScene = computed(() => {
  if (!props.scene) return null;
  if (cropInteraction.value) {
    const draft = cropInteraction.value;
    return {
      ...props.scene,
      layers: props.scene.layers.map(layer => layer.id === draft.layerId
        ? { ...layer, ...draft.rect, crop: draft.crop, mediaFrame: draft.mediaFrame } : layer),
    };
  }
  if (!interaction.value) return props.scene;
  const draft = interaction.value;
  return { ...props.scene, layers: props.scene.layers.map(layer => layer.id === draft.layerId ? { ...layer, ...draft.rect } : layer) };
});
const animationScene = computed(() => {
  const scene = draftScene.value, override = motion.override.value;
  if (!scene || !override || override.sceneId !== scene.id) return scene;
  return { ...scene, layers: scene.layers.map(layer => layer.id === override.layerId ? { ...layer, animation: override.animation } : layer) };
});
// Reuse the app's cue registry while the renderer is offline. Font and layout
// edits need real lyric text, without starting playback, decoding media, or
// publishing a cue merely to inspect its design.
const channelIds = computed(() => {
  const sourceIds = new Set(animationScene.value?.layers.filter(layer => layer.visible).map(layer => layer.sourceId));
  return props.sources.filter(source => sourceIds.has(source.id) && source.kind === 'channel' && source.channelId).map(source => source.channelId!);
});
watch(() => channelIds.value.filter(id => !!engines.engineFor(id)), ids => subscribeTopics(ids), { immediate: true });
const channels = computed(() => Object.fromEntries(channelIds.value.map(id => {
  const engine = engines.engineFor(id);
  return [id, { item: engine?.blanked.value ? undefined : engine?.current.value,
    notesChannel: content.channels.find(channel => channel.id === id)?.kind === 'notes',
    textChannel: ['scripture', 'lyrics'].includes(content.channels.find(channel => channel.id === id)?.kind ?? '') }];
})));
const layers = computed(() => props.scene?.layers.filter(layer => layer.visible) ?? []);
const selectedLayer = computed(() => props.scene?.layers.find(layer => layer.id === studio.selectedLayerId) ?? null);
const croppingLayer = computed(() => {
  const layer = selectedLayer.value;
  return layer && studio.croppingLayerId === layer.id && canCropLayer(layer) ? layer : null;
});
const isCropping = computed(() => !!croppingLayer.value && !isAnimationPreview.value);
const activeCrop = computed(() => {
  const layer = croppingLayer.value;
  if (!layer) return normalizeLayerCrop(null);
  return normalizeLayerCrop(cropInteraction.value?.layerId === layer.id ? cropInteraction.value.crop : layer.crop);
});
const activeFrame = computed(() => {
  const layer = croppingLayer.value;
  if (!layer) return normalizeMediaFrame(null);
  return normalizeMediaFrame(cropInteraction.value?.layerId === layer.id ? cropInteraction.value.mediaFrame : layer.mediaFrame);
});
const activeCropDirty = computed(() => {
  const layer = croppingLayer.value;
  if (!layer) return false;
  return !isDefaultLayerCrop(activeCrop.value) || !isDefaultMediaFrame(activeFrame.value);
});
const cropWindowStyle = computed(() => {
  const c = activeCrop.value, layer = croppingLayer.value;
  if (!layer) return {};
  const radius = c.shape === 'ellipse' ? '50%'
    : `${Math.min(layer.radius, layer.width * 19.2 / 2, layer.height * 10.8 / 2) / 19.2}cqw`;
  return {
    top: `${c.top}%`, right: `${c.right}%`, bottom: `${c.bottom}%`, left: `${c.left}%`,
    borderRadius: radius,
  };
});
const cropReadout = computed(() => {
  const draft = cropInteraction.value;
  if (!draft) return '';
  if (draft.mode === 'pan') {
    const f = normalizeMediaFrame(draft.mediaFrame);
    return `Focus ${Math.round(f.x * 100)}% · ${Math.round(f.y * 100)}%`;
  }
  const c = normalizeLayerCrop(draft.crop);
  return `T ${c.top}% · R ${c.right}% · B ${c.bottom}% · L ${c.left}%`;
});
function cropMaskGuideStyle(layer: SceneLayer) {
  if (!hasCropInsets(layer.crop) && layer.crop?.shape !== 'ellipse') return null;
  const c = normalizeLayerCrop(layer.crop);
  return {
    top: `${c.top}%`, right: `${c.right}%`, bottom: `${c.bottom}%`, left: `${c.left}%`,
    borderRadius: c.shape === 'ellipse' ? '50%' : undefined,
  };
}
const textAreaGuide = computed(() => {
  const layer = selectedLayer.value;
  if (!layer?.textPadding) return null;
  const source = props.sources.find(item => item.id === layer.sourceId);
  const isText = layer.kind === 'text' || (source?.kind === 'channel'
    && (layer.channelStyle === 'overlay' || channels.value[source.channelId ?? '']?.textChannel));
  if (!isText) return null;
  const rect = interaction.value?.layerId === layer.id ? { ...layer, ...interaction.value.rect } : layer;
  const padding = textPaddingForLayer(rect), width = rect.width * 19.2, height = rect.height * 10.8;
  return { top: `${padding.top / height * 100}%`, right: `${padding.right / width * 100}%`,
    bottom: `${padding.bottom / height * 100}%`, left: `${padding.left / width * 100}%` };
});
const dimensions = computed(() => {
  const rect = interaction.value?.rect ?? selectedLayer.value;
  return rect ? `${Math.round(rect.width * 19.2)} × ${Math.round(rect.height * 10.8)}` : '';
});

function run(operation: Promise<unknown>) { void operation.catch(() => {}); }
function geometry(layer: SceneLayer): CanvasRect { return { x: layer.x, y: layer.y, width: layer.width, height: layer.height }; }
function layerStyle(layer: SceneLayer) {
  const rect = cropInteraction.value?.layerId === layer.id ? cropInteraction.value.rect
    : interaction.value?.layerId === layer.id ? interaction.value.rect : layer;
  return { left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.width}%`, height: `${rect.height}%` };
}
function handleStyle(layer: SceneLayer, handle: ResizeHandle) {
  const rect = interaction.value?.layerId === layer.id ? interaction.value.rect : layer;
  const { width, height } = frameSize.value;
  if (!width || !height) return {};
  const x = rect.x * width / 100, y = rect.y * height / 100;
  const px = x + rect.width * width / 100 * (handle.includes('w') ? 0 : handle.includes('e') ? 1 : .5);
  const py = y + rect.height * height / 100 * (handle.includes('n') ? 0 : handle.includes('s') ? 1 : .5);
  // Do not invent crop-edge handles for an off-canvas anchor. Only genuine
  // canvas-edge handles are nudged inward so their full target remains usable.
  if (px < -.5 || px > width + .5 || py < -.5 || py > height + .5) return { visibility: 'hidden' as const };
  const inset = handleSize.value / 2 + 1;
  return { left: `${Math.max(inset, Math.min(width - inset, px)) - x}px`,
    top: `${Math.max(inset, Math.min(height - inset, py)) - y}px` };
}
function nameStyle(layer: SceneLayer) {
  const rect = interaction.value?.layerId === layer.id ? interaction.value.rect : layer;
  const { width, height } = frameSize.value;
  if (!width || !height) return {};
  const x = rect.x * width / 100, y = rect.y * height / 100;
  const right = x + rect.width * width / 100, bottom = y + rect.height * height / 100;
  if (right < 0 || bottom < 0 || x > width || y > height) return { visibility: 'hidden' as const };
  const left = Math.max(4, Math.min(width - 36, x));
  const top = Math.max(4, Math.min(height - 22, y >= 20 ? y - 20 : y + 4));
  return { left: `${left - x}px`, top: `${top - y}px`, maxWidth: `${Math.min(240, width - left - 4)}px` };
}
let lastLayerTap: { layerId: string; time: number; x: number; y: number } | null = null;
function select(layer: SceneLayer) { studio.selectedLayerId = layer.id; }
function enterCropMode(layer: SceneLayer) {
  if (!canCropLayer(layer)) return;
  lastLayerTap = null;
  cancel();
  studio.selectedLayerId = layer.id;
  studio.croppingLayerId = layer.id;
  frame.value?.focus({ preventScroll: true });
}
function exitCropMode() {
  cancelCrop();
  studio.croppingLayerId = null;
}
function beginCrop(event: PointerEvent, mode: 'pan' | ResizeHandle) {
  const layer = croppingLayer.value;
  if (event.button !== 0 || !event.isPrimary || menuOpen.value || !props.scene || !layer) return;
  event.preventDefault(); event.stopPropagation();
  frame.value?.focus({ preventScroll: true });
  cancelCrop();
  const initialRect = geometry(layer);
  const initialCrop = normalizeLayerCrop(layer.crop);
  const initialFrame = normalizeMediaFrame(layer.mediaFrame);
  cropInteraction.value = {
    pointerId: event.pointerId, sceneId: props.scene.id, layerId: layer.id,
    startX: event.clientX, startY: event.clientY, mode,
    initialRect, initialCrop, initialFrame,
    rect: initialRect,
    crop: isDefaultLayerCrop(initialCrop) ? null : initialCrop,
    mediaFrame: isDefaultMediaFrame(initialFrame) ? null : initialFrame,
    moved: false,
  };
  frame.value?.setPointerCapture(event.pointerId);
}
function begin(event: PointerEvent, layer: SceneLayer, handle: ResizeHandle | null = null) {
  if (event.button !== 0 || !event.isPrimary || menuOpen.value || !props.scene) return;
  event.preventDefault(); event.stopPropagation();
  select(layer);
  frame.value?.focus({ preventScroll: true });
  if (layer.locked) return;
  if (!handle && canCropLayer(layer)) {
    const now = performance.now();
    if (lastLayerTap && lastLayerTap.layerId === layer.id && now - lastLayerTap.time < 360
      && Math.hypot(event.clientX - lastLayerTap.x, event.clientY - lastLayerTap.y) < 10) {
      enterCropMode(layer);
      return;
    }
    lastLayerTap = { layerId: layer.id, time: now, x: event.clientX, y: event.clientY };
  } else {
    lastLayerTap = null;
  }
  cancel();
  const initial = geometry(layer);
  interaction.value = { pointerId: event.pointerId, sceneId: props.scene.id, layerId: layer.id,
    startX: event.clientX, startY: event.clientY, initial, rect: initial, handle, moved: false };
  frame.value?.setPointerCapture(event.pointerId);
}
function move(event: PointerEvent) {
  const bounds = frame.value?.getBoundingClientRect();
  if (!bounds?.width || !bounds.height) return;
  const cropDraft = cropInteraction.value;
  if (cropDraft && event.pointerId === cropDraft.pointerId) {
    event.preventDefault();
    if (!cropDraft.moved && Math.abs(event.clientX - cropDraft.startX) + Math.abs(event.clientY - cropDraft.startY) < 2) return;
    const dxCanvas = (event.clientX - cropDraft.startX) / bounds.width * 100;
    const dyCanvas = (event.clientY - cropDraft.startY) / bounds.height * 100;
    if (cropDraft.mode === 'pan') {
      const layer = croppingLayer.value;
      const allowFrame = isMediaFramedLayer(layer);
      const stream = allowFrame && layer?.sourceId ? studio.sourceStream(layer.sourceId) : null;
      const trackSettings = stream?.getVideoTracks()[0]?.getSettings();
      const aspect = trackSettings?.width && trackSettings?.height ? trackSettings.width / trackSettings.height : 16 / 9;
      const next = dragPanInCrop(
        { ...cropDraft.initialRect, fit: layer?.fit ?? 'cover' },
        cropDraft.initialCrop,
        cropDraft.initialFrame,
        dxCanvas,
        dyCanvas,
        aspect,
        allowFrame,
      );
      cropDraft.rect = next.rect;
      cropDraft.crop = next.crop;
      cropDraft.mediaFrame = next.mediaFrame;
    } else {
      const dxLayer = cropDraft.initialRect.width > 0 ? dxCanvas / cropDraft.initialRect.width * 100 : 0;
      const dyLayer = cropDraft.initialRect.height > 0 ? dyCanvas / cropDraft.initialRect.height * 100 : 0;
      const nextCrop = dragCropHandle(cropDraft.initialCrop, cropDraft.mode, dxLayer, dyLayer, !event.altKey);
      cropDraft.crop = isDefaultLayerCrop(nextCrop) ? null : nextCrop;
    }
    cropDraft.moved = true;
    return;
  }
  const current = interaction.value;
  if (!current || event.pointerId !== current.pointerId) return;
  event.preventDefault();
  const dx = (event.clientX - current.startX) / bounds.width * 100;
  const dy = (event.clientY - current.startY) / bounds.height * 100;
  if (!current.moved && Math.abs(event.clientX - current.startX) + Math.abs(event.clientY - current.startY) < 2) return;
  const options = { shift: event.shiftKey, snap: !event.altKey,
    targets: canvasSnapTargets(props.scene?.layers ?? [], current.layerId),
    tolerance: { x: 5 / bounds.width * 100, y: 5 / bounds.height * 100 } };
  const result = current.handle ? resizeRect(current.initial, dx, dy, current.handle, options) : moveRect(current.initial, dx, dy, options);
  current.rect = result.rect; current.moved = true; lastLayerTap = null; guides.value = result.guides;
}
function release(pointerId: number) {
  if (frame.value?.hasPointerCapture(pointerId)) frame.value.releasePointerCapture(pointerId);
}
function finish(event: PointerEvent) {
  const cropDraft = cropInteraction.value;
  if (cropDraft && cropDraft.pointerId === event.pointerId) {
    cropInteraction.value = null; release(cropDraft.pointerId);
    if (cropDraft.moved && cropDraft.sceneId === props.scene?.id && studio.selectedLayerId === cropDraft.layerId &&
      props.scene.layers.some(layer => layer.id === cropDraft.layerId && !layer.locked)) {
      run(studio.edit(draft => {
        const layer = draft.scenes.find(scene => scene.id === cropDraft.sceneId)?.layers.find(item => item.id === cropDraft.layerId);
        if (!layer || layer.locked) return;
        Object.assign(layer, cropDraft.rect);
        if (cropDraft.crop) layer.crop = cropDraft.crop; else delete layer.crop;
        if (cropDraft.mediaFrame) layer.mediaFrame = cropDraft.mediaFrame; else delete layer.mediaFrame;
      }));
    }
    return;
  }
  const current = interaction.value;
  if (!current || current.pointerId !== event.pointerId) return;
  // Clear the local draft before releasing capture: lostpointercapture is also
  // used for cancellation and must not discard a successful drop.
  interaction.value = null; guides.value = []; release(current.pointerId);
  if (current.moved && current.sceneId === props.scene?.id && studio.selectedLayerId === current.layerId &&
    props.scene.layers.some(layer => layer.id === current.layerId && !layer.locked) &&
    Object.keys(current.initial).some(key => current.initial[key as keyof CanvasRect] !== current.rect[key as keyof CanvasRect])) {
    run(studio.updateLayer(current.layerId, current.rect, current.sceneId));
  }
}
function cancelCrop() {
  const current = cropInteraction.value;
  cropInteraction.value = null;
  if (current) release(current.pointerId);
}
function cancel() {
  cancelCrop();
  const current = interaction.value;
  interaction.value = null; guides.value = [];
  if (current) release(current.pointerId);
}
function cancelPointer(event: PointerEvent) {
  if (cropInteraction.value?.pointerId === event.pointerId) cancelCrop();
  if (interaction.value?.pointerId === event.pointerId) cancel();
}
function clearSelection() { cancel(); studio.croppingLayerId = null; studio.selectedLayerId = null; frame.value?.focus({ preventScroll: true }); }
function opened(open: boolean) { menuOpen.value = open; if (open) cancel(); }
function keydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || menuOpen.value ||
    (event.target as HTMLElement).closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [data-studio-layer-menu]')) return;
  if (isAnimationPreview.value) {
    // Normal buttons keep their native Space/Enter behaviour during rehearsal.
    if ((event.target as HTMLElement).closest('button')) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); motion.stop(); }
    if (event.code === 'Space' && props.scene) {
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) {
        if (motion.playing.value) motion.pause();
        else motion.play(props.scene.id, motion.layerId.value, motion.durationMs.value);
      }
    }
    return;
  }
  if (cropInteraction.value) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelCrop(); }
    if (event.code === 'Space') { event.preventDefault(); event.stopPropagation(); }
    return;
  }
  if (isCropping.value) {
    if (event.key === 'Escape' || event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation(); exitCropMode();
      return;
    }
  }
  if (interaction.value) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
    // Never commit an old scene while the visible selection is still moving.
    if (event.code === 'Space') { event.preventDefault(); event.stopPropagation(); }
    return;
  }
  const layer = selectedLayer.value;
  if (!layer) return;
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); clearSelection(); return; }
  if (event.key === 'F2' && !event.repeat) { event.preventDefault(); event.stopPropagation(); emit('inspect'); return; }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'd') {
    event.preventDefault(); event.stopPropagation(); if (!event.repeat) run(studio.duplicateLayer(layer.id)); return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault(); event.stopPropagation(); if (!event.repeat && !layer.locked) run(studio.removeLayer(layer.id)); return;
  }
  const direction = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key];
  if (!direction) return;
  event.preventDefault(); event.stopPropagation();
  if (layer.locked) return;
  const step = event.shiftKey ? 10 : 1;
  const handle = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-handle]')?.dataset.handle as ResizeHandle | undefined;
  if (handle && props.scene) {
    const sceneId = props.scene.id, layerId = layer.id;
    // Compute against the queued document, not the last server response, so a
    // held arrow key cannot lose steps while a previous edit is being saved.
    // A burst of these resizes is one undo step.
    run(studio.edit(state => {
      const current = state.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === layerId);
      if (current && !current.locked) Object.assign(current, resizeRect(current, direction[0] * step / 19.2, direction[1] * step / 10.8, handle, { snap: false }).rect);
    }, undefined, `resize:${sceneId}:${layerId}:${handle}`));
  } else run(studio.nudgeLayer(layer.id, direction[0] * step, direction[1] * step));
}

watch(() => props.scene?.id, id => { cancel(); if (motion.sceneId.value && motion.sceneId.value !== id) { motion.stop(); motion.setOverride(null); } });
watch(() => studio.selectedLayerId, id => {
  if (interaction.value && interaction.value.layerId !== id) cancel();
  if (motion.layerId.value && motion.layerId.value !== id) { motion.stop(); motion.setOverride(null); }
});
watch(() => selectedLayer.value?.id, id => {
  if (!id && motion.layerId.value) { motion.stop(); motion.setOverride(null); }
});
watch(() => selectedLayer.value?.locked, locked => { if (locked) { cancel(); if (studio.croppingLayerId === selectedLayer.value?.id) studio.croppingLayerId = null; } });
watch(() => selectedLayer.value?.visible, visible => { if (!visible) { cancel(); if (studio.croppingLayerId === selectedLayer.value?.id) studio.croppingLayerId = null; } });
onBeforeUnmount(() => { cancel(); studio.croppingLayerId = null; motion.stop(); motion.setOverride(null); });
</script>

<template>
  <div ref="frame" class="monitor-frame preview-frame studio-canvas" tabindex="0" role="group" aria-label="Preview canvas"
    :class="{ 'is-interacting': !!interaction || !!cropInteraction, 'is-cropping': isCropping }" :style="{ '--canvas-handle-size': `${handleSize}px` }" @keydown="keydown" @pointermove="move" @pointerup="finish" @pointercancel="cancelPointer" @lostpointercapture="cancelPointer" @pointerdown.self="isCropping ? exitCropMode() : clearSelection()">
    <ScenePoster v-if="animationScene && (!previewReady || isAnimationPreview || !!cropInteraction)" :scene="animationScene" :sources="sources" :channels="channels"
      :animation-time="isAnimationPreview ? motion.elapsedMs.value : null" :animation-layer-id="motion.layerId.value"
      :preview-media="isAnimationPreview || !!cropInteraction" :stream-for-source="studio.sourceStream" :class="{ 'animation-preview': isAnimationPreview || !!cropInteraction }" :data-animation-preview="isAnimationPreview ? '' : undefined" />
    <StudioMonitor v-if="!monitorSuspended" output-id="preview" @ready="previewReady = $event" />
    <div v-if="isCropping && croppingLayer" class="crop-overlay" data-crop-mode @pointerdown.self="exitCropMode">
      <div class="crop-layer-box" :style="layerStyle(croppingLayer)">
        <div class="crop-scrim-clip" aria-hidden="true">
          <div class="crop-scrim-cutout" :style="cropWindowStyle" />
        </div>
        <div class="crop-window" :class="{ 'is-panning': cropInteraction?.mode === 'pan' }" :style="cropWindowStyle" role="button" tabindex="0" aria-label="Drag to reframe source inside mask" @pointerdown.stop="beginCrop($event, 'pan')">
          <button v-for="handle in cropHandles" :key="handle.key" type="button" :class="['crop-handle', `crop-handle-${handle.key}`]" :data-crop-handle="handle.key" :aria-label="handle.label" @pointerdown.stop="beginCrop($event, handle.key)" />
        </div>
        <span v-if="cropReadout" class="selection-dimensions">{{ cropReadout }}</span>
      </div>
    </div>
    <div v-show="!isAnimationPreview && !isCropping" class="canvas-selection" @pointerdown.self="clearSelection">
      <LayerContextMenu v-for="layer in layers" :key="layer.id" :layer-id="layer.id" @inspect="emit('inspect')" @rename="emit('inspect')" @crop="enterCropMode(layer)" @open-change="opened">
        <div :class="['layer-hitbox', { selected: studio.selectedLayerId === layer.id, locked: layer.locked }]" :style="layerStyle(layer)"
          role="button" tabindex="0" :aria-label="`Select ${layer.name}`" :aria-pressed="studio.selectedLayerId === layer.id" :data-layer-id="layer.id"
          @pointerdown="begin($event, layer)" @dblclick.stop="enterCropMode(layer)" @focus.self="select(layer)" @keydown.enter.prevent.stop="select(layer)">
          <template v-if="studio.selectedLayerId === layer.id">
            <span v-if="textAreaGuide" class="text-area-guide" :style="textAreaGuide" aria-hidden="true" />
            <span v-else-if="cropMaskGuideStyle(layer)" class="crop-mask-guide" :style="cropMaskGuideStyle(layer)!" aria-hidden="true" />
            <span class="selection-name" :style="nameStyle(layer)">{{ layer.name }}<Lock v-if="layer.locked" :size="9" /></span>
            <template v-if="!layer.locked"><button v-for="handle in handles" :key="handle.key" :class="['resize-handle', `handle-${handle.key}`]" :style="handleStyle(layer, handle.key)" :data-handle="handle.key" :aria-label="handle.label" @pointerdown.stop="begin($event, layer, handle.key)" /></template>
            <span v-if="interaction?.layerId === layer.id" class="selection-dimensions">{{ dimensions }}</span>
          </template>
        </div>
      </LayerContextMenu>
      <span v-for="(guide, index) in guides" :key="`${guide.axis}-${index}`" :class="['snap-guide', `guide-${guide.axis}`]" :data-axis="guide.axis" :data-value="guide.value"
        :style="guide.axis === 'x' ? { left: `${guide.value}%` } : { top: `${guide.value}%` }" aria-hidden="true" />
    </div>
    <div v-if="isCropping && croppingLayer" class="crop-mode-badge">
      <span>CROP &amp; FRAME · {{ isMediaFramedLayer(croppingLayer) ? 'Drag edges to mask, inside to pan' : 'Drag edges to mask' }}</span>
      <div class="crop-mode-actions">
        <button v-if="activeCropDirty" type="button" aria-label="Reset crop on canvas" @click="run(studio.resetLayerCropAndFrame(croppingLayer.id, props.scene?.id))"><RotateCcw :size="10" />Reset</button>
        <button type="button" class="crop-done-button" aria-label="Finish cropping" @click="exitCropMode"><Check :size="10" />Done</button>
      </div>
    </div>
    <div v-else-if="isAnimationPreview" class="animation-preview-badge"><span>LOCAL REHEARSAL</span><button aria-label="Stop animation preview" @click="motion.stop">Return to layout</button></div>
    <span v-else-if="!engineRunning" class="draft-badge">DESIGN PREVIEW</span>
  </div>
</template>

<style scoped>
.studio-canvas { outline: none; isolation: isolate; }
.studio-canvas:focus-visible { box-shadow: 0 0 0 3px #ddfb7330; }
.animation-preview { z-index: 1; pointer-events: none; }
.animation-preview-badge { position: absolute; bottom: 8px; left: 8px; right: 8px; z-index: 3; display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--accent); font-size: 8px; letter-spacing: .7px; }
.animation-preview-badge > span { padding: 4px 6px; background: #10242ee6; border-radius: 4px; }
.animation-preview-badge button { border: 1px solid #ddfb7333; border-radius: 5px; background: #10242eeb; color: var(--accent); padding: 5px 7px; font-size: 9px; letter-spacing: 0; }
.canvas-selection { position: absolute; inset: 0; touch-action: none; }
.layer-hitbox { position: absolute; touch-action: none; cursor: move; border: 1px solid transparent; outline: none; }
.layer-hitbox:hover { border-color: #ddfb7370; }
.layer-hitbox.selected { border-color: #ddfb73; }
.layer-hitbox:focus-visible { outline: 2px solid #ddfb73; outline-offset: 2px; }
.layer-hitbox.locked { cursor: default; }
.text-area-guide { position: absolute; border: 1px dashed #ddfb7370; pointer-events: none; }
.crop-mask-guide { position: absolute; border: 1px dashed #ddfb7388; pointer-events: none; }
.crop-overlay { position: absolute; inset: 0; z-index: 2; touch-action: none; container-type: inline-size; overflow: hidden; }
.crop-layer-box { position: absolute; border: 1px dashed #ffffff48; overflow: visible; }
.crop-scrim-clip { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.crop-scrim-cutout { position: absolute; box-shadow: 0 0 0 9999px #07090d96; }
.crop-window { position: absolute; border: 1.5px solid #ddfb73; cursor: grab; touch-action: none; outline: none; }
.crop-window.is-panning { cursor: grabbing; }
.crop-handle { position: absolute; z-index: 3; min-width: 0; padding: 0; margin: 0; border: 1px solid #10212c; background: #ddfb73; touch-action: none; transform: translate(-50%, -50%); }
.crop-handle:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.crop-handle-n, .crop-handle-s { left: 50%; width: 24px; height: 6px; border-radius: 3px; cursor: ns-resize; }
.crop-handle-n { top: 0; } .crop-handle-s { top: 100%; }
.crop-handle-e, .crop-handle-w { top: 50%; width: 6px; height: 24px; border-radius: 3px; cursor: ew-resize; }
.crop-handle-e { left: 100%; } .crop-handle-w { left: 0; }
.crop-handle-nw, .crop-handle-ne, .crop-handle-se, .crop-handle-sw { width: 10px; height: 10px; border-radius: 2px; }
.crop-handle-nw { left: 0; top: 0; cursor: nwse-resize; }
.crop-handle-ne { left: 100%; top: 0; cursor: nesw-resize; }
.crop-handle-se { left: 100%; top: 100%; cursor: nwse-resize; }
.crop-handle-sw { left: 0; top: 100%; cursor: nesw-resize; }
.crop-mode-badge { position: absolute; bottom: 8px; left: 8px; right: 8px; z-index: 4; display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--accent); font-size: 9px; letter-spacing: .3px; }
.crop-mode-badge > span { padding: 4px 7px; background: #10161de8; border: 1px solid #ffffff16; border-radius: 5px; color: #f4f4f5c8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crop-mode-actions { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
.crop-mode-actions button { display: inline-flex; align-items: center; gap: 4px; border: 1px solid #ffffff24; border-radius: 5px; background: #10161df0; color: #f4f4f5; padding: 4px 8px; font-size: 10px; }
.crop-mode-actions .crop-done-button { border-color: #ddfb7355; background: #ddfb73; color: #111518; font-weight: 500; }
.selection-name { position: absolute; top: -20px; left: -1px; display: flex; align-items: center; gap: 5px; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 2px 5px; border-radius: 3px 3px 0 0; background: #ddfb73; color: #10212c; font-size: 9px; line-height: 14px; pointer-events: none; }
.resize-handle { position: absolute; width: var(--canvas-handle-size, 8px); height: var(--canvas-handle-size, 8px); min-width: 0; padding: 0; margin: 0; border: 1px solid #16445b; border-radius: 1px; background: #dbf3ff; z-index: 2; touch-action: none; transform: translate(-50%, -50%); right: auto; bottom: auto; }
.resize-handle:focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
.handle-nw { left: 0; top: 0; cursor: nwse-resize !important; }
.handle-n { left: 50%; top: 0; cursor: ns-resize !important; }
.handle-ne { left: 100%; top: 0; cursor: nesw-resize !important; }
.handle-e { left: 100%; top: 50%; cursor: ew-resize !important; }
.handle-se { left: 100%; top: 100%; cursor: nwse-resize !important; }
.handle-s { left: 50%; top: 100%; cursor: ns-resize !important; }
.handle-sw { left: 0; top: 100%; cursor: nesw-resize !important; }
.handle-w { left: 0; top: 50%; cursor: ew-resize !important; }
.snap-guide { position: absolute; display: block; pointer-events: none; background: #f077d0; z-index: 4; box-shadow: 0 0 3px #f077d050; }
.guide-x { top: 0; bottom: 0; width: 1px; }
.guide-y { left: 0; right: 0; height: 1px; }
.selection-dimensions { position: absolute; left: 50%; bottom: -24px; transform: translateX(-50%); background: #182932; color: var(--accent); border: 1px solid #ddfb7355; border-radius: 4px; font-size: 9px; line-height: 18px; padding: 0 5px; white-space: nowrap; pointer-events: none; }
.is-interacting, .is-interacting * { user-select: none; }
</style>
