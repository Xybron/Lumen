<script setup lang="ts">
import { ref } from 'vue';
import { ContextMenuRoot, ContextMenuTrigger, ContextMenuPortal, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuLabel } from 'reka-ui';
import { Pencil, Copy, Settings2, ArrowUpToLine, ArrowDownToLine, Trash2 } from 'lucide-vue-next';
import { useCachedOverlay } from '@/composables/useCachedOverlay';
import { useOverlayLayer } from '@/composables/useOverlayLayer';
import '@/styles/studio-context-menu.css';

defineProps<{ name: string; disabled?: boolean; first: boolean; last: boolean }>();
const emit = defineEmits<{ rename: []; duplicate: []; settings: []; move: [edge: 'top' | 'bottom']; delete: [] }>();
const open = ref(false);
const active = useCachedOverlay(() => { open.value = false; });
const { zIndex, covered } = useOverlayLayer(() => active.value && open.value);
function keyboardMenu(event: KeyboardEvent) {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
  event.preventDefault(); event.stopPropagation();
  const button = event.currentTarget as HTMLElement, rect = button.getBoundingClientRect();
  button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 24, clientY: rect.top + 24 }));
}
</script>

<template>
  <ContextMenuRoot v-if="active" @update:open="open = $event">
    <ContextMenuTrigger as-child :disabled="disabled" @keydown="keyboardMenu"><slot /></ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent class="studio-layer-menu" data-studio-scene-menu :collision-padding="8" :prioritize-position="true" sticky="always" @pointerup.capture="($event.button !== 0) && $event.preventDefault()" :loop="true" :style="{ zIndex }" :inert="covered || undefined" :aria-hidden="covered ? true : undefined" @close-auto-focus="covered && $event.preventDefault()" @keydown="($event.key !== 'Escape') && $event.stopPropagation()">
        <ContextMenuLabel class="layer-menu-label">{{ name }}</ContextMenuLabel>
        <ContextMenuItem class="layer-menu-item" @select="emit('rename')"><Pencil :size="14" />Rename</ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" @select="emit('duplicate')"><Copy :size="14" />Duplicate</ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" @select="emit('settings')"><Settings2 :size="14" />Scene settings</ContextMenuItem>
        <ContextMenuSeparator class="layer-menu-separator" />
        <ContextMenuItem class="layer-menu-item" :disabled="first" @select="emit('move', 'top')"><ArrowUpToLine :size="14" />Move to top</ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" :disabled="last" @select="emit('move', 'bottom')"><ArrowDownToLine :size="14" />Move to bottom</ContextMenuItem>
        <ContextMenuSeparator class="layer-menu-separator" />
        <ContextMenuItem class="layer-menu-item layer-menu-danger" @select="emit('delete')"><Trash2 :size="14" />Delete scene</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
