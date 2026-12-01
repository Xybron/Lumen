<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { Plus, Clapperboard, GripVertical, ChevronsLeft, ChevronsRight, RotateCcw, Presentation, BookOpen, Music2, Grid2X2, Scissors, Images, NotebookPen, Timer } from 'lucide-vue-next';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { useIdentityStore } from '@/stores/identity';
import { usePresenceStore } from '@/stores/presence';
import { useWorshipStore } from '@/stores/worship';
import { useSharedListeningStore } from '@/stores/shared-listening';
import ChannelChip from './ChannelChip.vue';
import AccountMenu from './AccountMenu.vue';
import ConnectionStatus from './ConnectionStatus.vue';
import { openProjection } from '@/lib/tauri';
import type { ChannelKind } from '@/types';
import { useFloatingDock } from '@/composables/useFloatingDock';
import { useMultiview } from '@/composables/useMultiview';
import { useConfirmation } from '@/composables/useConfirmation';
import { navigateWorkspace, workspaceDockTarget, workspaceDockElement } from '@/composables/useWorkspaceDock';
import { sceneShortcutProblem } from '@/lib/studio/scene-shortcuts';

const props = defineProps<{ studio?: boolean; statusHeight?: number }>();
const { element: dock, style: dockStyle, collapsed, dragging, begin, move, finish, cancel, reset, keyboard, refresh: fitDock } = useFloatingDock({
  legacyStorageKeys: props.studio ? ['lumen.studio.toolbar.v1', 'lumen.present.toolbar.v1'] : ['lumen.present.toolbar.v1', 'lumen.studio.toolbar.v1'],
  bottomInset: () => props.studio ? (props.statusHeight ?? 44) + 12 : window.innerWidth < 768 ? 20 : 44,
});
watch([() => props.statusHeight, () => props.studio], fitDock, { flush: 'post' });
watch(dock, element => { workspaceDockElement.value = element; }, { flush: 'post' });
onUnmounted(() => { if (workspaceDockElement.value === dock.value) workspaceDockElement.value = null; });

const KINDS: { kind: ChannelKind; label: string }[] = [
  { kind: 'presentation', label: 'Presentation' },
  { kind: 'scripture', label: 'Scripture' },
  { kind: 'lyrics', label: 'Lyrics' },
  { kind: 'notes', label: 'Notes' },
  { kind: 'timer', label: 'Timer' },
];

// The floating operator nav, bottom-center. It IS the "now on air" view: every
// channel shows its live slide counter + play/blank state, who controls it, and
// a context menu (rename/delete). Plus add-channel and an account menu.
const router = useRouter();
const route = useRoute();
const multiview = useMultiview();
const { confirmAction } = useConfirmation();
function focus(id: string) { return navigateWorkspace(async () => { engines.focusChannel(id); if(route.path !== '/') await router.push('/'); }); }
function navigate(path: string) { return navigateWorkspace(() => router.push(path)); }
const content = useContentStore();
const engines = useEnginesStore();
const identity = useIdentityStore();
const presence = usePresenceStore();
const worship = useWorshipStore();
const sharedListening = useSharedListeningStore();
const focusedChannel = computed(() => content.channels.find(ch => ch.id === engines.focusedChannelId));
const dockLabel = computed(() => route.name === 'media' ? 'Media' : props.studio ? 'Studio' : focusedChannel.value?.name ?? 'Present');
const dockIcon = computed(() => route.name === 'media' ? Images : props.studio ? Clapperboard : focusedChannel.value?.kind === 'scripture' ? BookOpen : focusedChannel.value?.kind === 'lyrics' ? Music2 : focusedChannel.value?.kind === 'notes' ? NotebookPen : focusedChannel.value?.kind === 'timer' ? Timer : Presentation);
function toolbarKeys(event: KeyboardEvent) {
  // Dialogs host the dock inside their focus scope; Tab must reach that scope
  // so the last toolbar control wraps back into the dialog.
  if (event.key === 'Tab') return;
  if (event.key === 'Escape') {
    if (dragging.value) { cancel(); event.preventDefault(); event.stopPropagation(); }
    return;
  }
  // Keep search available without letting toolbar keys advance slides or Take.
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') return;
  if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'f') return;
  if (sceneShortcutProblem(event) === null) return;
  event.stopPropagation();
}

function revealUtility(target: HTMLElement | null) {
  const items = dock.value?.querySelector<HTMLElement>('.dock-items');
  if (!items || !target || collapsed.value) return;
  const viewport = items.getBoundingClientRect(), button = target.getBoundingClientRect();
  if (button.left < viewport.left) items.scrollLeft += button.left - viewport.left;
  else if (button.right > viewport.right) items.scrollLeft += button.right - viewport.right;
}
function revealCurrentUtility() {
  revealUtility(dock.value?.querySelector<HTMLElement>('.dock-utility[aria-current="page"]') ?? null);
}
function revealFocusedUtility(event: TransitionEvent) {
  // A keyboard-focused label can grow beyond the scroll viewport after focus.
  // Keep its full hit area visible without moving a pointer-hovered button.
  if (event.propertyName !== 'max-width' || !(event.target instanceof HTMLElement)) return;
  const target = event.target.closest<HTMLElement>('.dock-utility');
  if (target?.matches(':focus-visible, [aria-current="page"]')) revealUtility(target);
}
onMounted(() => { revealCurrentUtility(); window.addEventListener('resize', revealCurrentUtility); });
onUnmounted(() => window.removeEventListener('resize', revealCurrentUtility));
watch([() => route.name, collapsed, () => content.channels.length], revealCurrentUtility, { flush: 'post' });

const channels = computed(() => {
  const byId = new Map(engines.allEngines.map((e) => [e.channelId, e]));
  return content.channels.map((ch) => {
    const e = byId.get(ch.id);
    const byOther = presence.controlledByOther(ch.id);
    return {
      id: ch.id,
      name: ch.name,
      kind: ch.kind,
      listening: sharedListening.session?.linkedChannels?.find(link => link.channelId === ch.id)?.mode ?? (sharedListening.isLinked(ch.id) ? 'assisted' as const : worship.listening[ch.id]?.session?.provider === 'local' ? worship.listening[ch.id]?.session?.mode ?? null : null),
      focused: route.path === '/' && ch.id === engines.focusedChannelId,
      index: e?.index.value ?? 0,
      total: e?.items.value.length ?? 0,
      playing: e?.playing.value ?? false,
      blanked: e?.blanked.value ?? false,
      byOther,
      controllerName: byOther ? presence.userName(presence.controllerOf(ch.id)) : null,
    };
  });
});

const adding = ref(false);
async function addChannel(kind: ChannelKind) {
  if (adding.value) return;
  adding.value = true;
  try {
    await navigateWorkspace(async () => {
      const name = KINDS.find((k) => k.kind === kind)?.label ?? 'Channel';
      const { channelId } = await content.addChannel(name, kind);
      engines.focusChannel(channelId);
      if (route.path !== '/') await router.push('/');
    });
  } finally {
    adding.value = false;
  }
}

function openLive(id: string) {
  openProjection(id);
}

async function takeover(id: string, name: string | null) {
  const channel = content.channels.find(item => item.id === id);
  if (!channel || !identity.can(id, 'author')) return;
  const channelName = channel.name;
  const controllerId = presence.controllerOf(id);
  if (!await confirmAction({
    title: 'Take control?',
    description: `You will control “${channelName}”${name ? ` instead of ${name}` : ''}.`,
    confirmLabel: 'Take control',
  })) return;
  // A different operator may have taken over while the dialog was open.
  if (!identity.can(id, 'author') || !content.channels.some(item => item.id === id) || presence.controllerOf(id) !== controllerId) return;
  presence.takeover(id);
  await focus(id);
}

async function deleteChannel(id: string, name: string) {
  if (!identity.can(id, 'author') || presence.controlledByOther(id)) return;
  if (!await confirmAction({
    title: 'Delete channel?',
    description: content.channels.find(channel => channel.id === id)?.kind === 'timer'
      ? `“${name}” and its after-timer actions will be removed. Scenes using this timer will stop showing it.`
      : `“${name}” and its playlist and slides will be removed.`,
    confirmLabel: 'Delete channel',
    tone: 'danger',
  })) return;
  if (identity.can(id, 'author') && !presence.controlledByOther(id) && content.channels.some(item => item.id === id)) await content.removeChannel(id);
}

</script>

<template>
  <Teleport :to="workspaceDockTarget">
  <div
    ref="dock"
    :style="[dockStyle, { '--studio-footer-height': `${statusHeight ?? 44}px` }]"
    :class="{ 'dock-collapsed': collapsed, 'dock-dragging': dragging, 'dock-above-status': studio }"
    role="navigation"
    aria-label="Channel toolbar"
    aria-live="off"
    @keydown="toolbarKeys"
    class="channel-nav floating-dock"
  >
    <button class="dock-grip dock-control" aria-label="Move toolbar" title="Drag to move · Arrow keys to nudge · Home to reset"
      aria-describedby="dock-move-help" @pointerdown="begin" @pointermove="move" @pointerup="finish" @pointercancel="cancel" @lostpointercapture="finish" @keydown="keyboard" @dblclick="reset">
      <GripVertical :size="16" />
    </button>
    <span id="dock-move-help" class="sr-only">Drag to reposition, or use arrow keys. Hold Shift for larger steps. Home resets position. Escape cancels a drag.</span>
    <div v-if="collapsed" class="dock-summary">
      <component :is="dockIcon" :size="15" /><span :title="dockLabel">{{ dockLabel }}</span>
      <span v-if="channels.some(ch => ch.listening)" class="dock-listening" title="AI listening active" aria-label="AI listening active" />
    </div>
    <div v-show="!collapsed" id="channel-toolbar-items" class="dock-items no-scrollbar" @transitionend="revealFocusedUtility">
    <ChannelChip
      v-for="ch in channels"
      :key="ch.id"
      :ch="ch"
      @focus="focus(ch.id)"
      @takeover="takeover(ch.id, ch.controllerName)"
      @open-live="openLive(ch.id)"
      @rename="(name) => content.renameChannel(ch.id, name)"
      @delete="deleteChannel(ch.id, ch.name)"
    />

    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <button
          class="dock-tool dock-utility"
          :disabled="adding"
          title="Add channel"
          aria-label="Add channel"
        >
          <Plus :size="16" class="dock-tool-icon" aria-hidden="true" /><span class="dock-tool-label" aria-hidden="true">Add channel</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" :side-offset="8" class="w-40">
        <div class="px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-white/35">New channel</div>
        <DropdownMenuItem v-for="k in KINDS" :key="k.kind" @select="addChannel(k.kind)">
          {{ k.label }}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>

    <!-- Studio lives alongside the channels, not in a second workspace switch. -->
    <button
      class="dock-tool dock-utility"
      :class="{ 'dock-studio-current': route.path === '/studio' }"
      title="Production Studio — scenes, audio & recording"
      aria-label="Open Production Studio"
      :aria-current="route.path === '/studio' ? 'page' : undefined"
      @click="navigate('/studio')"
    >
      <Clapperboard :size="17" :stroke-width="1.7" class="dock-tool-icon" aria-hidden="true" /><span class="dock-tool-label" aria-hidden="true">Studio</span>
    </button>
    <button v-if="identity.can('*', 'author')" class="dock-tool dock-utility" :class="{ 'dock-studio-current': multiview.open.value }"
      aria-label="Open Multiview" title="Multiview — Preview, Program & scenes" data-multiview-trigger :aria-expanded="multiview.open.value"
      @click="multiview.toggle()"><Grid2X2 :size="17" :stroke-width="1.7" class="dock-tool-icon" aria-hidden="true" /><span class="dock-tool-label" aria-hidden="true">Multiview</span></button>

    <a href="/recordings" target="_blank" rel="noopener" class="dock-tool dock-utility" aria-label="Open Recordings and Clips" title="Recordings & clips — opens in a new tab"
      :class="{ 'dock-studio-current': route.name === 'recordings' || route.name === 'clip-editor' }"
      :aria-current="route.name === 'recordings' || route.name === 'clip-editor' ? 'page' : undefined">
      <Scissors :size="17" :stroke-width="1.7" class="dock-tool-icon" aria-hidden="true" /><span class="dock-tool-label" aria-hidden="true">Recordings &amp; Clips</span>
    </a>

    <a v-if="identity.can('*', 'author')" href="/media" @click.prevent="navigate('/media')" class="dock-tool dock-utility"
      :class="{ 'dock-studio-current': route.name === 'media' }" :aria-current="route.name === 'media' ? 'page' : undefined"
      aria-label="Open Media library" title="Media library — files and where they are used">
      <Images :size="17" :stroke-width="1.7" class="dock-tool-icon" aria-hidden="true" /><span class="dock-tool-label" aria-hidden="true">Media</span>
    </a>

    <!-- account / admin menu -->
    <div class="w-px h-6 bg-hair mx-0.5 shrink-0" />
    <AccountMenu />
    </div>
    <ConnectionStatus :compact="collapsed" />
    <div class="dock-divider" />
    <button class="dock-control dock-reset" aria-label="Reset toolbar position" title="Reset toolbar position" @click="reset"><RotateCcw :size="13" /></button>
    <button class="dock-control" :aria-label="collapsed ? 'Expand toolbar' : 'Collapse toolbar'" :title="collapsed ? 'Expand toolbar' : 'Collapse toolbar'"
      :aria-expanded="!collapsed" aria-controls="channel-toolbar-items" @click="collapsed = !collapsed">
      <ChevronsRight v-if="collapsed" :size="16" /><ChevronsLeft v-else :size="16" />
    </button>
  </div>
  </Teleport>
</template>

<style scoped>
.dock-items { display: flex; align-items: center; gap: 3px; min-width: 0; overflow-x: auto; overscroll-behavior-x: contain; }
.floating-dock { position: fixed; left: 50%; transform: translateX(-50%); z-index: 60; pointer-events: auto; display: flex; align-items: center; gap: 4px; padding: 5px; border: 1px solid var(--border-glow); border-radius: var(--radius-dialog); bottom: calc(20px + env(safe-area-inset-bottom, 0px)); width: max-content; max-width: calc(100vw - 24px); background: var(--overlay-surface); box-shadow: var(--shadow-menu); backdrop-filter: none; }
@media (min-width: 768px) { .floating-dock { bottom: calc(44px + env(safe-area-inset-bottom, 0px)); } }
.floating-dock.dock-above-status { bottom: calc(var(--studio-footer-height, 44px) + 12px + env(safe-area-inset-bottom, 0px)); }
.dock-control { width: 28px; height: 38px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; border-radius: 6px; color: var(--text-muted); transition: color 120ms, background-color 120ms; }
.dock-control:hover, .dock-tool:hover { color: var(--text-primary); background: #ffffff0a; }
.dock-control:focus-visible, .dock-tool:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.dock-tool { position: relative; display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: 36px; height: 38px; border-radius: 6px; color: var(--text-muted); transition: color 120ms, background-color 120ms; }
.dock-tool:disabled { opacity: .4; cursor: not-allowed; }
.dock-tool.dock-utility { width: auto; min-width: 38px; padding: 0 10px; font-size: 12px; isolation: isolate; }
.dock-tool-icon { width: 17px; height: 17px; flex: 0 0 17px; transition: transform 180ms cubic-bezier(.2,.7,.2,1); }
.dock-tool-label { display: block; min-width: 0; max-width: 0; margin-inline-start: 0; overflow: hidden; white-space: nowrap; opacity: 0; transform: translateX(-3px); pointer-events: none; transition: max-width 200ms cubic-bezier(.2,.7,.2,1), margin-inline-start 200ms cubic-bezier(.2,.7,.2,1), opacity 140ms ease, transform 180ms cubic-bezier(.2,.7,.2,1); }
.dock-utility:is(:focus-visible, [aria-current="page"], [aria-expanded="true"], [data-state="open"]) .dock-tool-label { max-width: 140px; margin-inline-start: 7px; opacity: 1; transform: translateX(0); }
.dock-utility:focus-visible .dock-tool-icon { transform: translateY(-1px) scale(1.06); }
@media (hover: hover) and (pointer: fine) {
  .dock-utility:hover:not(:disabled) .dock-tool-label { max-width: 140px; margin-inline-start: 7px; opacity: 1; transform: translateX(0); }
  .dock-utility:hover:not(:disabled) .dock-tool-icon { transform: translateY(-1px) scale(1.06); }
}
.dock-utility:active:not(:disabled) .dock-tool-icon { transform: translateY(0) scale(.94); }
.dock-tool.dock-studio-current { color: var(--accent); background: var(--accent-soft); box-shadow: inset 0 0 0 1px #ddfb731f; }
.floating-dock .dock-grip { width: 24px; cursor: grab; touch-action: none; user-select: none; }
.floating-dock.dock-dragging, .floating-dock.dock-dragging .dock-grip { cursor: grabbing; user-select: none; }
.dock-divider { height: 22px; width: 1px; background: var(--border-hair); flex-shrink: 0; }
.dock-summary { display: flex; align-items: center; gap: 8px; padding: 0 7px; color: var(--text-primary); font-size: 12px; }
.dock-summary > svg { color: var(--accent); }
.dock-summary > span:not(.dock-listening) { max-width: 140px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dock-listening { width: 5px; height: 5px; border-radius: 50%; background: var(--accent); }
.dock-collapsed .dock-reset { display: none; }
@media (pointer: coarse) {
  .dock-control, .dock-tool.dock-utility { min-width: 44px; min-height: 44px; }
  .floating-dock .dock-grip { min-width: 32px; }
}
@media (prefers-reduced-motion: reduce) {
  .dock-tool, .dock-tool-icon, .dock-tool-label { transition: none; }
  .dock-utility:is(:hover, :focus-visible, :active):not(:disabled) .dock-tool-icon { transform: none; }
}
.no-scrollbar::-webkit-scrollbar {
  display: none;
}
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
