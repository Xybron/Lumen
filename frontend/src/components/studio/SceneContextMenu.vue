<script setup lang="ts">
import { ref } from 'vue';
import { ContextMenuRoot, ContextMenuTrigger, ContextMenuPortal, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuLabel } from 'reka-ui';
import { Pencil, Copy, Settings2, ArrowUpToLine, ArrowDownToLine, Trash2, Link2, Unlink } from 'lucide-vue-next';
import type { SceneProgramLink } from '@/lib/studio/channel-program';
import { useCachedOverlay } from '@/composables/useCachedOverlay';
import { useOverlayLayer } from '@/composables/useOverlayLayer';
import '@/styles/studio-context-menu.css';

// `channels`: what the scene shows, read when the menu opens.
const props = defineProps<{ name: string; disabled?: boolean; first: boolean; last: boolean; channels?: () => SceneProgramLink[] }>();
const emit = defineEmits<{ rename: []; duplicate: []; settings: []; move: [edge: 'top' | 'bottom']; delete: []; link: [channelId: string, linked: boolean] }>();
const open = ref(false), links = ref<SceneProgramLink[]>([]);
function toggle(value: boolean) { open.value = value; if (value) links.value = props.channels?.() ?? []; }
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
  <ContextMenuRoot v-if="active" @update:open="toggle">
    <ContextMenuTrigger as-child :disabled="disabled" @keydown="keyboardMenu"><slot /></ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent class="studio-layer-menu" data-studio-scene-menu :collision-padding="8" :prioritize-position="true" sticky="always" @pointerup.capture="($event.button !== 0) && $event.preventDefault()" :loop="true" :style="{ zIndex }" :inert="covered || undefined" :aria-hidden="covered ? true : undefined" @close-auto-focus="covered && $event.preventDefault()" @keydown="($event.key !== 'Escape') && $event.stopPropagation()">
        <ContextMenuLabel class="layer-menu-label">{{ name }}</ContextMenuLabel>
        <ContextMenuItem class="layer-menu-item" @select="emit('rename')"><Pencil :size="14" />Rename</ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" @select="emit('duplicate')"><Copy :size="14" />Duplicate</ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" @select="emit('settings')"><Settings2 :size="14" />Scene settings</ContextMenuItem>
        <template v-if="links.length">
          <ContextMenuSeparator class="layer-menu-separator" />
          <ContextMenuItem v-for="link in links" :key="link.channelId" class="layer-menu-item" @select="emit('link', link.channelId, !link.linked)">
            <component :is="link.linked ? Unlink : Link2" :size="14" />{{ link.linked ? `Stop using for ${link.name}’s Send to Program` : `Use for ${link.name}’s Send to Program` }}
          </ContextMenuItem>
        </template>
        <ContextMenuSeparator class="layer-menu-separator" />
        <ContextMenuItem class="layer-menu-item" :disabled="first" @select="emit('move', 'top')"><ArrowUpToLine :size="14" />Move to top</ContextMenuItem>
        <ContextMenuItem class="layer-menu-item" :disabled="last" @select="emit('move', 'bottom')"><ArrowDownToLine :size="14" />Move to bottom</ContextMenuItem>
        <ContextMenuSeparator class="layer-menu-separator" />
        <ContextMenuItem class="layer-menu-item layer-menu-danger" @select="emit('delete')"><Trash2 :size="14" />Delete scene</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
