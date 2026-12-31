<script setup lang="ts">
import { keys as keyLabel } from '@/lib/platform-keys';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useEventListener } from '@vueuse/core';
import {
  Grid2X2,
  GripVertical,
  ArrowUpRight,
  Maximize2,
  Minimize2,
  Minus,
  RotateCcw,
  MoveDiagonal2,
  PanelLeft,
  PanelRight,
  PictureInPicture2,
} from 'lucide-vue-next';
import { useMultiview, useMultiviewWindow } from '@/composables/useMultiview';
import StudioMultiview from '@/components/studio/StudioMultiview.vue';
import { sceneShortcutProblem } from '@/lib/studio/scene-shortcuts';
import { workspaceDockTarget } from '@/composables/useWorkspaceDock';
import { useStudioStore } from '@/stores/studio';
import { useContentStore } from '@/stores/content';
import { MAX_DOCK_WIDTH, MIN_DOCK_WIDTH } from '@/lib/studio/multiview-window';

const multiview = useMultiview();
const studio = useStudioStore(), content = useContentStore();
// A restored window can be the first production surface after a reload on
// Media, Settings or Recordings. Load its read-only state independently.
watch(multiview.open, open => {
  if (open) { void studio.ensureLoaded(); void content.ensureLoaded(); }
}, { immediate: true });
const {
  element,
  style,
  dragging,
  resizing,
  dockResizing,
  dropTarget,
  begin,
  move,
  finish,
  cancel,
  reset,
  keyboard,
  dockResizeKeyboard,
} = useMultiviewWindow();
const activeDock = computed(() => multiview.activeDock.value);
const isFullscreen = ref(false);
watch(isFullscreen, value => multiview.setFullscreen(value), { immediate: true });
onBeforeUnmount(() => multiview.setFullscreen(false));
useEventListener(document, 'fullscreenchange', () => { isFullscreen.value = !!element.value && document.fullscreenElement === element.value; });
const board = ref<InstanceType<typeof StudioMultiview> | null>(null);
const dropZoneStyle = computed(() => ({
  top: `${multiview.dockTop.value + 8}px`,
  '--multiview-drop-width': `${Math.max(240, multiview.previewDockWidth.value - 12)}px`,
}));
async function toggleFullscreen() {
  try {
    if (isFullscreen.value) await document.exitFullscreen();
    else await element.value?.requestFullscreen();
    await nextTick();
    board.value?.focus();
  } catch { /* The current window may not support fullscreen. */ }
}
async function collapse() {
  if (element.value && document.fullscreenElement === element.value) await document.exitFullscreen().catch(() => {});
  multiview.collapse();
  await nextTick();
  document.querySelector<HTMLButtonElement>('[data-multiview-trigger]')?.focus({ preventScroll: true });
}
function keydown(event: KeyboardEvent) {
  const target = event.target instanceof Element ? event.target : null;
  const dialog = target?.closest('[role="dialog"]');
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.isComposing ||
    target?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="menu"]') ||
    (dialog && !dialog.contains(element.value))) return;
  if (event.key === 'Escape' && (dragging.value || resizing.value || dockResizing.value)) { event.preventDefault(); event.stopPropagation(); cancel(); }
  else if (event.key.toLowerCase() === 'f') { event.preventDefault(); event.stopPropagation(); void toggleFullscreen(); }
  else if (event.key === 'Escape' && !isFullscreen.value) { event.preventDefault(); event.stopPropagation(); void collapse(); }
}
function isolateKeys(event: KeyboardEvent) {
  if (event.key === 'Tab') return;
  // Header/root focus must not advance or publish a channel underneath this
  // window. Only explicit configured scene chords reach the global listener.
  if (sceneShortcutProblem(event) !== null) event.stopPropagation();
}
</script>
<template>
  <!-- Share the dock's active focus scope so a workspace can stay open while
       Multiview remains clickable, keyboard accessible and visible above it. -->
  <Teleport :to="workspaceDockTarget">
  <div v-if="multiview.open.value && dragging && !activeDock && multiview.canDock.value" class="multiview-drop-zones" aria-hidden="true">
    <div class="multiview-drop-zone is-left" :class="{ 'is-active': dropTarget === 'left' }" :style="dropZoneStyle" data-testid="multiview-drop-zone-left">
      <div class="multiview-drop-pill"><PanelLeft :size="15" /><span>Drop to dock left</span></div>
      <span class="multiview-drop-caption">Reflows workspace beside Multiview</span>
    </div>
    <div class="multiview-drop-zone is-right" :class="{ 'is-active': dropTarget === 'right' }" :style="dropZoneStyle" data-testid="multiview-drop-zone-right">
      <div class="multiview-drop-pill"><PanelRight :size="15" /><span>Drop to dock right</span></div>
      <span class="multiview-drop-caption">Reflows workspace beside Multiview</span>
    </div>
  </div>
  <section v-if="multiview.open.value" ref="element" class="floating-multiview"
    :class="{ 'is-docked': !!activeDock, 'is-docked-left': activeDock === 'left', 'is-docked-right': activeDock === 'right', 'is-dock-primed': dragging && !!dropTarget, 'multiview-dragging': dragging, 'multiview-resizing': resizing || dockResizing }"
    :data-multiview-dock="activeDock ?? 'float'"
    :style="style" role="region" :aria-label="activeDock ? 'Docked Multiview' : 'Floating Multiview'" aria-live="off" tabindex="-1" data-workspace-utility="multiview" data-testid="floating-multiview" @keydown.capture="keydown" @keydown="isolateKeys">
    <header class="multiview-window-header">
      <button class="multiview-window-title" aria-label="Move Multiview"
        :title="activeDock ? 'Drag away from edge to float · Double-click to reset' : multiview.canDock.value ? 'Drag to move or drop at left/right edge to dock · Arrow keys to nudge · Home to reset' : 'Drag to move · Arrow keys to nudge · Home to reset'"
        :disabled="isFullscreen" @pointerdown="begin($event)" @pointermove="move" @pointerup="finish" @pointercancel="cancel" @lostpointercapture="finish" @keydown="keyboard($event)" @dblclick="reset">
        <GripVertical :size="13" /><Grid2X2 :size="15" /><span>Multiview</span>
      </button>
      <span v-if="!activeDock" class="multiview-window-hint">Space · Cut<span>{{ keyLabel('shift+space') }} · Fade</span></span>
      <div v-if="multiview.canDock.value && !isFullscreen" class="multiview-dock-group" role="group" aria-label="Multiview placement">
        <button type="button" class="multiview-dock-button" :class="{ 'is-active': activeDock === 'left' }" aria-label="Dock Multiview left" :aria-pressed="activeDock === 'left'" title="Dock left" @click="multiview.setDock('left')"><PanelLeft :size="13" /></button>
        <button type="button" class="multiview-dock-button" :class="{ 'is-active': !activeDock }" aria-label="Float Multiview" :aria-pressed="!activeDock" title="Float window" @click="multiview.setDock('float')"><PictureInPicture2 :size="13" /></button>
        <button type="button" class="multiview-dock-button" :class="{ 'is-active': activeDock === 'right' }" aria-label="Dock Multiview right" :aria-pressed="activeDock === 'right'" title="Dock right" @click="multiview.setDock('right')"><PanelRight :size="13" /></button>
      </div>
      <button v-if="!activeDock" class="multiview-window-action" aria-label="Reset Multiview position" title="Reset position and size" @click="reset"><RotateCcw :size="13" /></button>
      <a class="multiview-window-action" href="/studio/multiview" target="_blank" rel="noopener" aria-label="Open Multiview in new window" title="Open separate view"><ArrowUpRight :size="15" /></a>
      <button class="multiview-window-action" :aria-label="isFullscreen ? 'Exit Multiview fullscreen' : 'Fullscreen Multiview'" title="Fullscreen · F" @click="toggleFullscreen"><Minimize2 v-if="isFullscreen" :size="14" /><Maximize2 v-else :size="14" /></button>
      <button class="multiview-window-action" aria-label="Collapse Multiview" title="Back to toolbar · Escape" @click="collapse()"><Minus :size="16" /></button>
    </header>
    <StudioMultiview ref="board" :standalone="isFullscreen" :docked="!!activeDock" />
    <button v-if="!isFullscreen && !activeDock" class="multiview-window-resize" aria-label="Resize Multiview" title="Drag to resize · Arrow keys to resize" @pointerdown="begin($event, 'resize')" @pointermove="move" @pointerup="finish" @pointercancel="cancel" @lostpointercapture="finish" @keydown="keyboard($event, true)"><MoveDiagonal2 :size="12" /></button>
    <button v-if="activeDock && !isFullscreen" type="button" class="multiview-dock-resize" :class="activeDock === 'left' ? 'is-right-edge' : 'is-left-edge'"
      role="separator" aria-orientation="vertical" aria-label="Resize docked Multiview" :aria-valuemin="MIN_DOCK_WIDTH" :aria-valuemax="MAX_DOCK_WIDTH" :aria-valuenow="multiview.activeDockWidth.value"
      title="Drag to resize · Arrow keys to adjust · Home to reset width" data-testid="multiview-dock-resize"
      @pointerdown="begin($event, 'dock-resize')" @pointermove="move" @pointerup="finish" @pointercancel="cancel" @lostpointercapture="finish" @keydown="dockResizeKeyboard($event)" @dblclick="multiview.setDockWidth(360)" />
  </section>
  </Teleport>
</template>
<style scoped>
.multiview-drop-zones { position: fixed; inset: 0; z-index: 56; pointer-events: none; }
.multiview-drop-zone {
  position: fixed;
  bottom: 8px;
  width: 10px;
  border-radius: 10px;
  border: 1px solid rgba(221, 251, 115, 0.28);
  background: rgba(221, 251, 115, 0.08);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  overflow: hidden;
  opacity: 0.72;
  transition: width 160ms cubic-bezier(.2, .8, .2, 1), background-color 140ms ease, border-color 140ms ease, opacity 140ms ease, box-shadow 160ms ease;
}
.multiview-drop-zone.is-left { left: 8px; }
.multiview-drop-zone.is-right { right: 8px; }
.multiview-drop-zone.is-active {
  width: var(--multiview-drop-width, 348px);
  opacity: 1;
  border: 1.5px dashed rgba(221, 251, 115, 0.78);
  background: rgba(221, 251, 115, 0.09);
  backdrop-filter: blur(12px) saturate(140%);
  box-shadow: inset 0 0 36px rgba(221, 251, 115, 0.14), 0 18px 48px rgba(0, 0, 0, 0.45);
}
.multiview-drop-pill, .multiview-drop-caption { opacity: 0; transform: scale(0.95); transition: opacity 120ms ease, transform 160ms cubic-bezier(.2, .8, .2, 1); white-space: nowrap; }
.multiview-drop-zone.is-active .multiview-drop-pill,
.multiview-drop-zone.is-active .multiview-drop-caption { opacity: 1; transform: scale(1); }
.multiview-drop-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 7px 14px;
  border-radius: 999px;
  background: rgba(20, 21, 24, 0.92);
  border: 1px solid rgba(221, 251, 115, 0.55);
  color: var(--accent, #ddfb73);
  font-size: 12px;
  font-weight: 600;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}
.multiview-drop-caption { font-size: 11px; color: #d6d9e0; text-shadow: 0 1px 6px rgba(0, 0, 0, 0.75); }

.floating-multiview { position: fixed; z-index: 55; pointer-events: auto; display: flex; flex-direction: column; min-width: 0; overflow: hidden; background: #151619; border: 1px solid #ffffff24; border-radius: 12px; box-shadow: 0 20px 64px #0009, 0 2px 8px #0006; outline: none; transition: opacity 120ms ease; }
.floating-multiview.is-dock-primed { opacity: 0.52; }
.floating-multiview.is-docked { z-index: 48; border-radius: 0; border-width: 0; box-shadow: none; background: var(--bg-base, #111214); overflow: visible; }
.floating-multiview.is-docked-left { border-right: 1px solid var(--border-glow, rgba(255, 255, 255, 0.14)); }
.floating-multiview.is-docked-right { border-left: 1px solid var(--border-glow, rgba(255, 255, 255, 0.14)); }
.floating-multiview.is-docked:focus-within { box-shadow: inset 0 2px 0 color-mix(in srgb, var(--accent, #ddfb73) 65%, transparent); }
.floating-multiview:focus-visible { border-color: var(--accent, #ddfb73); }
.floating-multiview:fullscreen { inset: 0 !important; width: 100vw !important; height: 100vh !important; border: 0; border-radius: 0; background: #101113; overflow: hidden; }
.floating-multiview > :deep(.studio-multiview) { flex: 1; overflow: hidden; }
.floating-multiview :deep(.multiview-scenes-scroll) { flex: 1; }
.multiview-window-header { display: flex; align-items: center; gap: 2px; min-height: 40px; flex-shrink: 0; padding: 0 7px; border-bottom: 1px solid #ffffff0d; background: #151619; container-type: inline-size; container-name: multiview-header; }
.floating-multiview.is-docked .multiview-window-header { padding: 0 8px; }
/* As tall as the top bar of Multiview’s own page: a running workflow has its buttons here. */
.floating-multiview:fullscreen .multiview-window-header { min-height: 68px; padding: 0 16px; }
.multiview-window-title { display: flex; align-items: center; gap: 7px; flex-shrink: 0; white-space: nowrap; color: #e8e9eb; font-size: 12px; font-weight: 600; touch-action: none; cursor: grab; padding: 9px 4px; }
.floating-multiview.is-docked .multiview-window-title { gap: 5px; margin-right: auto; }
.multiview-window-title > svg { flex-shrink: 0; }
.multiview-window-title > svg:first-child { color: #74777e; }
.multiview-window-title:disabled { cursor: default; }
.multiview-dragging, .multiview-dragging .multiview-window-title { cursor: grabbing; user-select: none; }
.multiview-window-hint { margin: 0 auto 0 10px; display: flex; gap: 10px; flex-shrink: 0; font-size: 9px; color: #73767d; white-space: nowrap; }
.multiview-dock-group { display: inline-flex; align-items: center; gap: 1px; padding: 2px; margin-right: 4px; border-radius: 6px; border: 1px solid #ffffff12; background: #101114; flex-shrink: 0; }
.floating-multiview.is-docked .multiview-dock-group { margin-right: 2px; }
.multiview-dock-button { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 4px; color: #8c9099; transition: background-color 120ms ease, color 120ms ease; }
.multiview-dock-button:hover { background: #ffffff0c; color: #eef0f3; }
.multiview-dock-button.is-active { background: var(--selection-fill, rgba(221, 251, 115, 0.12)); color: var(--accent, #ddfb73); }
.multiview-window-action { display: grid; place-items: center; width: 28px; height: 28px; flex-shrink: 0; border-radius: 5px; color: #a7aab1; }
.floating-multiview.is-docked .multiview-window-action { width: 26px; height: 26px; }
.multiview-window-action:hover { background: #ffffff0b; color: #eef0f3; }
.multiview-window-title:focus-visible, .multiview-window-action:focus-visible, .multiview-dock-button:focus-visible, .multiview-window-resize:focus-visible { outline: 2px solid var(--accent, #ddfb73); outline-offset: -2px; }
.multiview-window-resize { position: absolute; right: 0; bottom: 0; display: grid; place-items: center; width: 18px; height: 18px; color: #777b83; cursor: nwse-resize; touch-action: none; background: #1c1e22c9; border-radius: 5px 0 0; }
.multiview-dock-resize { position: absolute; top: 0; bottom: 0; width: 9px; padding: 0; border: 0; background: transparent; cursor: col-resize; touch-action: none; z-index: 4; outline: none; }
.multiview-dock-resize.is-right-edge { right: -5px; }
.multiview-dock-resize.is-left-edge { left: -5px; }
.multiview-dock-resize::after { content: ''; position: absolute; top: 0; bottom: 0; left: 50%; width: 2px; transform: translateX(-50%); background: transparent; transition: background-color 120ms ease; }
.multiview-dock-resize:hover::after,
.multiview-dock-resize:focus-visible::after,
.multiview-resizing .multiview-dock-resize::after { background: var(--accent, #ddfb73); }
.multiview-resizing { user-select: none; }
@container multiview-header (max-width: 490px) {
  .multiview-window-hint { display: none; }
  .multiview-window-title { margin-right: auto; }
}
@media (prefers-reduced-motion: reduce) {
  .multiview-drop-zone, .multiview-drop-pill, .multiview-drop-caption, .multiview-dock-button, .multiview-dock-resize::after { transition: none; }
}
</style>
