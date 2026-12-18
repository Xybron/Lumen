<script setup lang="ts">
import { keys as keyLabel } from '@/lib/platform-keys';
import { computed, ref } from 'vue';
import '@/styles/studio-context-menu.css';
import { ContextMenuRoot, ContextMenuTrigger, ContextMenuPortal, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubTrigger, ContextMenuSubContent, ContextMenuLabel } from 'reka-ui';
import { ChevronRight, SlidersHorizontal, Pencil, Copy, CopyPlus, ClipboardPaste, Eye, EyeOff, Lock, Unlock, Trash2, Layers, AlignHorizontalJustifyCenter, LayoutTemplate, Crop } from 'lucide-vue-next';
import { useStudioStore } from '@/stores/studio';
import { useCachedOverlay } from '@/composables/useCachedOverlay';
import { useOverlayLayer } from '@/composables/useOverlayLayer';
import { preserveSubmenuPointerFocus } from '@/lib/menu-pointer';
import type { LayerAlignment, LayerArrangeAction, LayerPreset } from '@/lib/studio/layer-layout';

const props = defineProps<{ layerId: string | null }>();
const emit = defineEmits<{ inspect: []; rename: []; crop: []; 'open-change': [open: boolean] }>();
const studio = useStudioStore();
const open = ref(false), arrangeOpen = ref(false), alignOpen = ref(false), presetOpen = ref(false);
const active = useCachedOverlay(() => onOpen(false));
const { zIndex, covered } = useOverlayLayer(() => active.value && open.value);
const { zIndex: arrangeZIndex, covered: arrangeCovered } = useOverlayLayer(() => active.value && open.value && arrangeOpen.value);
const { zIndex: alignZIndex, covered: alignCovered } = useOverlayLayer(() => active.value && open.value && alignOpen.value);
const { zIndex: presetZIndex, covered: presetCovered } = useOverlayLayer(() => active.value && open.value && presetOpen.value);
const layer = computed(() => studio.selectedScene?.layers.find(item => item.id === props.layerId) ?? null);
const index = computed(() => studio.selectedScene?.layers.findIndex(item => item.id === props.layerId) ?? -1);
const atFront = computed(() => index.value === (studio.selectedScene?.layers.length ?? 0) - 1);
const atBack = computed(() => index.value === 0);
const canCrop = computed(() => !!layer.value && !layer.value.locked);
const alignments: { value: LayerAlignment; label: string }[] = [
  { value: 'left', label: 'Align left' }, { value: 'center', label: 'Align center' }, { value: 'right', label: 'Align right' },
  { value: 'top', label: 'Align top' }, { value: 'middle', label: 'Align middle' }, { value: 'bottom', label: 'Align bottom' },
];
const presets: { value: LayerPreset; label: string }[] = [
  { value: 'center', label: 'Center on canvas' }, { value: 'full', label: 'Fill canvas' }, { value: 'lower-third', label: 'Lower third' },
  { value: 'upper-third', label: 'Upper third' },
];
function run(operation: Promise<unknown>) { void operation.catch(() => {}); }
function menuKeydown(event: KeyboardEvent) {
  // Reka dismisses the menu from its document Escape listener. Other keys
  // stay inside this menu instead of triggering Studio actions.
  if (event.key !== 'Escape') event.stopPropagation();
}
function onOpen(value: boolean) {
  open.value = value;
  if (!value) { arrangeOpen.value = false; alignOpen.value = false; presetOpen.value = false; }
  if (value && layer.value) studio.selectedLayerId = layer.value.id;
  emit('open-change', value);
}
function arrange(action: LayerArrangeAction) { if (layer.value) run(studio.arrangeLayer(layer.value.id, action)); }
</script>

<template>
  <ContextMenuRoot v-if="active" @update:open="onOpen">
    <ContextMenuTrigger as-child :disabled="!layer"><slot /></ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent v-if="layer" class="studio-layer-menu" data-studio-layer-menu @pointerleave.capture="preserveSubmenuPointerFocus" :collision-padding="8" :prioritize-position="true" sticky="always" @pointerup.capture="($event.button !== 0) && $event.preventDefault()" :loop="true" :style="{ zIndex }" :inert="covered || undefined" :aria-hidden="covered ? true : undefined" @close-auto-focus="covered && $event.preventDefault()" @keydown="menuKeydown">
        <ContextMenuLabel class="layer-menu-label">{{ layer.name }}</ContextMenuLabel>
        <ContextMenuItem class="layer-menu-item" @select="emit('inspect')"><SlidersHorizontal :size="13" />Edit properties</ContextMenuItem>
        <ContextMenuItem v-if="canCrop" class="layer-menu-item" @select="emit('crop')"><Crop :size="13" />Crop &amp; frame</ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" @select="emit('rename')"><Pencil :size="13" />Rename<kbd>F2</kbd></ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" @select="run(studio.copyLayer(layer.id))"><Copy :size="13" />Copy layer<kbd>{{ keyLabel('mod+c') }}</kbd></ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" :disabled="!studio.canPasteLayer" @select="run(studio.pasteLayer())"><ClipboardPaste :size="13" />Paste layer<kbd>{{ keyLabel('mod+v') }}</kbd></ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" @select="run(studio.duplicateLayer(layer.id))"><CopyPlus :size="13" />Duplicate<kbd>{{ keyLabel('mod+d') }}</kbd></ContextMenuItem>
        <ContextMenuSeparator class="layer-menu-separator" />
        <ContextMenuSub v-model:open="arrangeOpen">
          <ContextMenuSubTrigger class="layer-menu-item" :disabled="layer.locked"><Layers :size="13" />Arrange<ChevronRight class="layer-menu-chevron" :size="13" /></ContextMenuSubTrigger>
          <ContextMenuPortal><ContextMenuSubContent class="studio-layer-menu" data-studio-layer-menu @pointerleave.capture="preserveSubmenuPointerFocus" :side-offset="4" :collision-padding="8" :prioritize-position="true" sticky="always" @pointerup.capture="($event.button !== 0) && $event.preventDefault()" :style="{ zIndex: arrangeZIndex }" :inert="arrangeCovered || undefined" :aria-hidden="arrangeCovered ? true : undefined" @keydown="menuKeydown">
            <ContextMenuItem class="layer-menu-item" :disabled="atFront" @select="arrange('forward')">Bring forward</ContextMenuItem>
            <ContextMenuItem class="layer-menu-item" :disabled="atBack" @select="arrange('backward')">Send backward</ContextMenuItem>
            <ContextMenuSeparator class="layer-menu-separator" />
            <ContextMenuItem class="layer-menu-item" :disabled="atFront" @select="arrange('front')">Bring to front</ContextMenuItem>
            <ContextMenuItem class="layer-menu-item" :disabled="atBack" @select="arrange('back')">Send to back</ContextMenuItem>
          </ContextMenuSubContent></ContextMenuPortal>
        </ContextMenuSub>
        <ContextMenuSub v-model:open="alignOpen">
          <ContextMenuSubTrigger class="layer-menu-item" :disabled="layer.locked"><AlignHorizontalJustifyCenter :size="13" />Align to canvas<ChevronRight class="layer-menu-chevron" :size="13" /></ContextMenuSubTrigger>
          <ContextMenuPortal><ContextMenuSubContent class="studio-layer-menu" data-studio-layer-menu @pointerleave.capture="preserveSubmenuPointerFocus" :side-offset="4" :collision-padding="8" :prioritize-position="true" sticky="always" @pointerup.capture="($event.button !== 0) && $event.preventDefault()" :style="{ zIndex: alignZIndex }" :inert="alignCovered || undefined" :aria-hidden="alignCovered ? true : undefined" @keydown="menuKeydown">
            <ContextMenuItem v-for="alignment in alignments" :key="alignment.value" class="layer-menu-item" @select="run(studio.alignLayer(layer.id, alignment.value))">{{ alignment.label }}</ContextMenuItem>
          </ContextMenuSubContent></ContextMenuPortal>
        </ContextMenuSub>
        <ContextMenuSub v-model:open="presetOpen">
          <ContextMenuSubTrigger class="layer-menu-item" :disabled="layer.locked"><LayoutTemplate :size="13" />Placement presets<ChevronRight class="layer-menu-chevron" :size="13" /></ContextMenuSubTrigger>
          <ContextMenuPortal><ContextMenuSubContent class="studio-layer-menu" data-studio-layer-menu @pointerleave.capture="preserveSubmenuPointerFocus" :side-offset="4" :collision-padding="8" :prioritize-position="true" sticky="always" @pointerup.capture="($event.button !== 0) && $event.preventDefault()" :style="{ zIndex: presetZIndex }" :inert="presetCovered || undefined" :aria-hidden="presetCovered ? true : undefined" @keydown="menuKeydown">
            <ContextMenuItem v-for="preset in presets" :key="preset.value" class="layer-menu-item" @select="run(studio.presetLayer(layer.id, preset.value))">{{ preset.label }}</ContextMenuItem>
          </ContextMenuSubContent></ContextMenuPortal>
        </ContextMenuSub>
        <ContextMenuSeparator class="layer-menu-separator" />
        <ContextMenuItem class="layer-menu-item" @select="run(studio.updateLayer(layer.id, { visible: !layer.visible }))"><Eye v-if="layer.visible" :size="13" /><EyeOff v-else :size="13" />{{ layer.visible ? 'Hide layer' : 'Show layer' }}</ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" @select="run(studio.updateLayer(layer.id, { locked: !layer.locked }))"><Lock v-if="layer.locked" :size="13" /><Unlock v-else :size="13" />{{ layer.locked ? 'Unlock layer' : 'Lock layer' }}</ContextMenuItem>
        <ContextMenuSeparator class="layer-menu-separator" />
        <ContextMenuItem class="layer-menu-item layer-menu-danger" :disabled="layer.locked" @select="run(studio.removeLayer(layer.id))"><Trash2 :size="13" />Delete<kbd>{{ keyLabel('delete') }}</kbd></ContextMenuItem>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
