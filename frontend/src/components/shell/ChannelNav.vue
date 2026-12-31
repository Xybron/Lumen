<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { Plus, Clapperboard, GripVertical, ChevronsLeft, ChevronsRight, RotateCcw, Presentation, BookOpen, Music2, Grid2X2, Scissors, Images, NotebookPen, Timer, Workflow } from 'lucide-vue-next';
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
import ChannelGroupPicker from '@/components/channel/ChannelGroupPicker.vue';
import { CHANNEL_GROUPS } from '@/lib/channel-groups';
import { useChannelOperations } from '@/composables/useChannelOperations';
import { openNewChannel } from '@/composables/useNewChannel';
import AccountMenu from './AccountMenu.vue';
import ConnectionStatus from './ConnectionStatus.vue';
import { useFloatingDock } from '@/composables/useFloatingDock';
import { useMultiview } from '@/composables/useMultiview';
import { useOpenWorkflow } from '@/composables/useOpenWorkflow';
import { useWorkflowShows } from '@/composables/useWorkflowShows';
import { dockShortcutAria, dockShortcutTitle, useDockShortcuts } from '@/composables/useDockShortcuts';
import DockKey from './DockKey.vue';
import DockRunSign from './DockRunSign.vue';
import { navigateWorkspace, workspaceDockTarget, workspaceDockElement } from '@/composables/useWorkspaceDock';
import { dockRun } from '@/lib/dock-workflow';
import { sceneShortcutProblem } from '@/lib/studio/scene-shortcuts';
import { useWorkflows } from '@/lib/workflow-client';
const newChannelIcons = { presentation: Presentation, lyrics: Music2, timer: Timer };

const props = defineProps<{ studio?: boolean; statusHeight?: number }>();
const multiview = useMultiview();
const { element: dock, style: dockStyle, collapsed, dragging, begin, move, finish, cancel, reset, keyboard, refresh: fitDock } = useFloatingDock({
  legacyStorageKeys: props.studio ? ['lumen.studio.toolbar.v1', 'lumen.present.toolbar.v1'] : ['lumen.present.toolbar.v1', 'lumen.studio.toolbar.v1'],
  bottomInset: () => props.studio ? (props.statusHeight ?? 44) + 12 : window.innerWidth < 768 ? 20 : 44,
  horizontalInsets: () => multiview.dockInsets.value,
});
watch([() => props.statusHeight, () => props.studio, multiview.dockInsets], fitDock, { flush: 'post' });
// ⌥1–⌥9 and ⌥0 open the items below in order; holding ⌥ shows their numbers.
const { number: dockNumber } = useDockShortcuts(collapsed);
watch(dock, element => { workspaceDockElement.value = element; }, { flush: 'post' });
onUnmounted(() => { if (workspaceDockElement.value === dock.value) workspaceDockElement.value = null; });

const router = useRouter();
const route = useRoute();
const ops = useChannelOperations();
function navigate(path: string) { return navigateWorkspace(() => router.push(path)); }
const content = useContentStore();
const engines = useEnginesStore();
const identity = useIdentityStore();
const presence = usePresenceStore();
const worship = useWorshipStore();
const sharedListening = useSharedListeningStore();
/** While a workflow runs, its tab says when the next change comes, or that it waits for someone. Its buttons are on its page. */
const { run, now } = useWorkflows(), { screenName } = useWorkflowShows(), openWorkflow = useOpenWorkflow();
const running = computed(() => dockRun(run.value, now.value, screenName));
const focusedChannel = computed(() => content.channels.find(ch => ch.id === engines.focusedChannelId));
const dockLabel = computed(() => route.name === 'media' ? 'Media' : route.name === 'workflows' ? 'Workflows' : props.studio ? 'Studio' : focusedChannel.value?.kind === 'scripture' ? 'Scripture' : focusedChannel.value?.kind === 'notes' ? 'Notes' : focusedChannel.value?.name ?? 'Present');
const dockIcon = computed(() => route.name === 'media' ? Images : route.name === 'workflows' ? Workflow : props.studio ? Clapperboard : focusedChannel.value?.kind === 'scripture' ? BookOpen : focusedChannel.value?.kind === 'lyrics' ? Music2 : focusedChannel.value?.kind === 'notes' ? NotebookPen : focusedChannel.value?.kind === 'timer' ? Timer : Presentation);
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
  // The tab of a running workflow stays in view at either end, over whatever scrolls past it.
  const room = running.value && !target.matches('.is-running') ? 110 : 0;
  if (button.left < viewport.left + room) items.scrollLeft += button.left - viewport.left - room;
  else if (button.right > viewport.right - room) items.scrollLeft += button.right - viewport.right + room;
}
function revealCurrentUtility() {
  revealUtility(dock.value?.querySelector<HTMLElement>('.dock-utility[aria-current="page"], .channel-group-main[aria-pressed="true"]') ?? null);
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
watch([() => route.name, () => engines.focusedChannelId, collapsed, () => content.channels.length, () => !!running.value], revealCurrentUtility, { flush: 'post' });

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
      <button v-if="running" class="dock-summary-run" aria-label="Open the running workflow" :title="running.title" @click="openWorkflow()"><DockRunSign :running="running" /></button>
    </div>
    <div v-show="!collapsed" id="channel-toolbar-items" class="dock-items no-scrollbar" @transitionend="revealFocusedUtility">
    <ChannelGroupPicker v-for="group in CHANNEL_GROUPS" :key="group.kind" :kind="group.kind" :shortcut="dockNumber(group.kind)" />

    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <button
          class="dock-tool dock-utility"
          :disabled="ops.busy.value || !identity.can('*', 'author')"
          title="Add channel"
          aria-label="Add channel"
        >
          <Plus :size="16" class="dock-tool-icon" aria-hidden="true" /><span class="dock-tool-label" aria-hidden="true">Add channel</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" :side-offset="8" class="w-40">
        <div class="px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-white/35">New channel</div>
        <DropdownMenuItem v-for="k in CHANNEL_GROUPS.filter(group => !['scripture','notes'].includes(group.kind))" :key="k.kind" @select="openNewChannel(k.kind)">
          <component :is="newChannelIcons[k.kind as keyof typeof newChannelIcons]" :size="14" aria-hidden="true" />{{ k.label }}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>

    <!-- Studio lives alongside the channels, not in a second workspace switch. -->
    <button
      class="dock-tool dock-utility"
      :title="dockShortcutTitle('Production Studio — scenes, audio & recording', dockNumber('studio'))"
      aria-label="Open Production Studio" :aria-keyshortcuts="dockShortcutAria(dockNumber('studio'))"
      :aria-current="route.path === '/studio' ? 'page' : undefined"
      @click="navigate('/studio')"
    >
      <Clapperboard :size="17" :stroke-width="1.7" class="dock-tool-icon" aria-hidden="true" /><DockKey :number="dockNumber('studio')" /><span class="dock-tool-label" aria-hidden="true">Studio</span>
    </button>
    <button v-if="identity.can('*', 'author')" class="dock-tool dock-utility"
      aria-label="Open Multiview" :title="dockShortcutTitle('Multiview — Preview, Program & scenes', dockNumber('multiview'))" :aria-keyshortcuts="dockShortcutAria(dockNumber('multiview'))" data-multiview-trigger :aria-expanded="multiview.open.value"
      @click="multiview.toggle()"><Grid2X2 :size="17" :stroke-width="1.7" class="dock-tool-icon" aria-hidden="true" /><DockKey :number="dockNumber('multiview')" /><span class="dock-tool-label" aria-hidden="true">Multiview</span></button>

    <a v-if="identity.can('*', 'author')" href="/workflows" @click.prevent="openWorkflow()" class="dock-tool dock-utility" :class="{ 'is-running': running }"
      :aria-current="route.name === 'workflows' ? 'page' : undefined"
      aria-label="Open Workflows" :title="dockShortcutTitle(running?.title ?? 'Workflows — let the service move on by itself', dockNumber('workflows'))" :aria-keyshortcuts="dockShortcutAria(dockNumber('workflows'))">
      <Workflow :size="17" :stroke-width="1.7" class="dock-tool-icon" aria-hidden="true" /><DockKey :number="dockNumber('workflows')" /><span class="dock-tool-label" aria-hidden="true">Workflows<DockRunSign v-if="running" :running="running" /></span>
    </a>

    <a href="/recordings" target="_blank" rel="noopener" class="dock-tool dock-utility" aria-label="Open Recordings and Clips" :title="dockShortcutTitle('Recordings & clips — opens in a new tab', dockNumber('recordings'))" :aria-keyshortcuts="dockShortcutAria(dockNumber('recordings'))"
      :aria-current="['recordings', 'clip-editor', 'shorts-studio', 'short-editor'].includes(String(route.name)) ? 'page' : undefined">
      <Scissors :size="17" :stroke-width="1.7" class="dock-tool-icon" aria-hidden="true" /><DockKey :number="dockNumber('recordings')" /><span class="dock-tool-label" aria-hidden="true">Recordings &amp; Clips</span>
    </a>

    <a v-if="identity.can('*', 'author')" href="/media" @click.prevent="navigate('/media')" class="dock-tool dock-utility"
      :aria-current="route.name === 'media' ? 'page' : undefined"
      aria-label="Open Media library" :title="dockShortcutTitle('Media library — files and where they are used', dockNumber('media'))" :aria-keyshortcuts="dockShortcutAria(dockNumber('media'))">
      <Images :size="17" :stroke-width="1.7" class="dock-tool-icon" aria-hidden="true" /><DockKey :number="dockNumber('media')" /><span class="dock-tool-label" aria-hidden="true">Media</span>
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
.dock-control { width: 28px; height: 38px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; border-radius: 7px; color: var(--text-muted); transition: color 140ms, background-color 140ms; }
.dock-control:where(:hover:not(:disabled)), .dock-tool:where(:hover:not(:disabled)) { color: var(--text-primary); background: #ffffff0a; }
.dock-control:focus-visible, .dock-tool:focus-visible,
.floating-dock :deep(.account-trigger-dock:focus-visible),
.floating-dock :deep(.connection-status:focus-visible) { outline: none; box-shadow: inset 0 -2px 0 var(--accent); }
.dock-tool { position: relative; display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: 36px; height: 38px; border-radius: 7px; color: var(--text-muted); transition: color 140ms, background-color 140ms; }
.dock-tool:disabled { opacity: .4; cursor: not-allowed; }
.dock-tool.dock-utility { width: auto; min-width: 38px; padding: 0 10px; font-size: 12px; isolation: isolate; }
.dock-tool-icon { width: 17px; height: 17px; flex: 0 0 17px; transition: transform 180ms cubic-bezier(.2,.7,.2,1); }
.dock-tool-label { display: block; min-width: 0; max-width: 0; margin-inline-start: 0; overflow: hidden; white-space: nowrap; opacity: 0; transform: translateX(-3px); pointer-events: none; transition: max-width 200ms cubic-bezier(.2,.7,.2,1), margin-inline-start 200ms cubic-bezier(.2,.7,.2,1), opacity 140ms ease, transform 180ms cubic-bezier(.2,.7,.2,1); }
.dock-utility:is(:focus-visible, [aria-current="page"], [aria-expanded="true"], [data-state="open"]) .dock-tool-label { max-width: 140px; margin-inline-start: 7px; opacity: 1; transform: translateX(0); }
.dock-utility:focus-visible .dock-tool-icon { transform: translateY(-1px) scale(1.06); }
.dock-utility.is-running .dock-tool-label { display: flex; flex-direction: column; gap: 1px; max-width: 140px; margin-inline-start: 7px; opacity: 1; transform: none; font-weight: 500; line-height: 1.2; text-align: left; }
@media (hover: hover) and (pointer: fine) {
  .dock-utility:hover:not(:disabled) .dock-tool-label { max-width: 140px; margin-inline-start: 7px; opacity: 1; transform: translateX(0); }
  .dock-utility:hover:not(:disabled) .dock-tool-icon { transform: translateY(-1px) scale(1.06); }
}
.dock-utility:active:not(:disabled) .dock-tool-icon { transform: translateY(0) scale(.94); }
.dock-tool:is([aria-current="page"], [aria-expanded="true"], [data-state="open"]),
.floating-dock :deep(.account-trigger-dock[data-state="open"]) { color: var(--accent); background: var(--accent-soft); }
.floating-dock :deep(.account-trigger-dock) { transition: color 140ms, background-color 140ms; }
.floating-dock :deep(.connection-status) { border-color: transparent; border-radius: 7px; }
.floating-dock .dock-grip { width: 24px; cursor: grab; touch-action: none; user-select: none; }
.floating-dock.dock-dragging, .floating-dock.dock-dragging .dock-grip { cursor: grabbing; user-select: none; }
/* Of a running workflow. Where the dock scrolls, it stays in view at the end that it would leave by. */
.dock-utility.is-running { position: sticky; inset-inline: 0; z-index: 1; background: linear-gradient(var(--tint, transparent) 0 0) var(--overlay-surface); }
.dock-utility.is-running:hover { --tint: #ffffff0a; }
.dock-utility.is-running[aria-current="page"] { --tint: var(--accent-soft); }
.dock-divider { height: 22px; width: 1px; background: var(--border-hair); flex-shrink: 0; }
.dock-summary { display: flex; align-items: center; gap: 8px; padding: 0 7px; color: var(--text-primary); font-size: 12px; }
.dock-summary > svg { color: var(--accent); }
.dock-summary > span:not(.dock-listening) { max-width: 140px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dock-summary-run { display: flex; align-items: center; justify-content: center; min-width: 66px; height: 28px; padding: 0 6px; border-radius: 7px; background: #ffffff0a; }
.dock-summary-run:hover { background: #ffffff14; }
.dock-summary-run:focus-visible { outline: none; box-shadow: inset 0 -2px 0 var(--accent); }
.dock-listening { width: 5px; height: 5px; border-radius: 50%; background: var(--accent); }
.dock-collapsed .dock-reset { display: none; }
@media (pointer: coarse) {
  .dock-control, .dock-tool.dock-utility { min-width: 44px; min-height: 44px; }
  .floating-dock .dock-grip { min-width: 32px; }
}
@media (prefers-reduced-motion: reduce) {
  .dock-control, .dock-tool, .dock-tool-icon, .dock-tool-label,
  .floating-dock :deep(.account-trigger-dock) { transition: none; }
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
