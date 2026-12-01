<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import { useMediaQuery } from '@vueuse/core';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

import PlaylistRail from '@/components/dashboard/PlaylistRail.vue';
import TransportBar from '@/components/dashboard/TransportBar.vue';
import UpNextRail from '@/components/dashboard/UpNextRail.vue';
import NotesWorkspaceDialog from '@/components/channel/NotesWorkspaceDialog.vue';
import EditItemDialog from '@/components/dashboard/EditItemDialog.vue';
import SettingsDialog from '@/components/dashboard/SettingsDialog.vue';
import ChannelEditor from '@/components/channel/ChannelEditor.vue';
import MobileTransportStrip from '@/components/channel/MobileTransportStrip.vue';
import ShortcutsDialog from '@/components/channel/ShortcutsDialog.vue';

import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { useIdentityStore } from '@/stores/identity';
import { usePresenceStore } from '@/stores/presence';
import { useChannelKeyboard } from '@/composables/useChannelKeyboard';
import { workspaceNavigating } from '@/composables/useWorkspaceDock';
import { useNotesWorkspaceResume } from '@/composables/useNotesWorkspaceResume';
import { orderPresentationGroups } from '@/lib/presentation-groups';
import { notesRoot, notesSeries, replaceNotesSeries } from '@/lib/notes-slides';
import type { Item } from '@/types';

const content = useContentStore();
const engines = useEnginesStore();
const identity = useIdentityStore();
const presence = usePresenceStore();
const notesResume = useNotesWorkspaceResume();
const workspaceReady = ref(content.loaded);
const pendingResume = ref<string | null>(null);

// The focused channel drives the editor (kind, name, default new-slide type).
const channel = computed(() => content.channels.find((c) => c.id === engines.focusedChannelId) ?? null);

const editing = ref<Item | null>(null);
const editDestination = ref<{ channelId: string; playlistId: string } | null>(null);
const editOpen = ref(false);
const notesOpen = ref(false);
const editingChannel = computed(() => content.channels.find(c => c.id === editDestination.value?.channelId) ?? null);
const editingSeries = computed(() => {
  const items = content.playlists.find(playlist => playlist.id === editDestination.value?.playlistId)?.items;
  return editing.value && items ? notesSeries(items, editing.value) : [];
});
const shortcutsOpen = ref(false);
const settingsOpen = ref(false);

const playlistsSheetOpen = ref(false);
const upNextSheetOpen = ref(false);
const mdUp = useMediaQuery('(min-width: 768px)');
const lgUp = useMediaQuery('(min-width: 1024px)');
const playlistDesktop = ref<HTMLElement | null>(null), playlistMobile = ref<HTMLElement | null>(null), playlistParking = ref<HTMLElement | null>(null);
const upcomingDesktop = ref<HTMLElement | null>(null), upcomingMobile = ref<HTMLElement | null>(null), upcomingParking = ref<HTMLElement | null>(null);
// Move each existing rail into its mobile modal without remounting it or losing
// an in-progress name/editor when the viewport changes.
const playlistTarget = computed(() => (lgUp.value ? playlistDesktop.value : playlistsSheetOpen.value ? playlistMobile.value : null) ?? playlistParking.value);
const upcomingTarget = computed(() => (mdUp.value ? upcomingDesktop.value : upNextSheetOpen.value ? upcomingMobile.value : null) ?? upcomingParking.value);

watch([lgUp, mdUp], () => {
  // Breakpoint changes are immediate layout changes, not drawer gestures. A
  // resized desktop panel must never animate across the mobile workspace.
  playlistsSheetOpen.value = false;
  upNextSheetOpen.value = false;
});

function closeSheets() {
  playlistsSheetOpen.value = false;
  upNextSheetOpen.value = false;
}
function openPlaylists() { playlistsSheetOpen.value = true; }
function openUpNext() { upNextSheetOpen.value = true; }

function openEdit(item: Item) {
  if (!channel.value || !identity.can(channel.value.id, 'author') || presence.controlledByOther(channel.value.id)) return;
  const playlist = content.playlistForChannel(channel.value.id);
  if (!playlist?.items.some(slide => slide.id === item.id)) return;
  editing.value = item.type === 'notes' ? notesRoot(playlist.items, item) : item;
  editDestination.value = { channelId: channel.value.id, playlistId: channel.value.playlistId };
  if (item.type === 'notes') notesOpen.value = true; else editOpen.value = true;
}
async function saveEdit(item: Item) {
  const destination = editDestination.value;
  if (!destination || !identity.can(destination.channelId, 'author') || presence.controlledByOther(destination.channelId)) return;
  await content.updateItem(destination.playlistId, item.id, item);
}
async function commitNotes(items: Item[]): Promise<boolean> {
  const destination = editDestination.value;
  const rootId = editing.value?.id;
  if (!destination || !rootId || !items.length || !identity.can(destination.channelId, 'author') || presence.controlledByOther(destination.channelId)) return false;
  const saved = await content.save(draft => {
    // Saves are queued. Recheck the destination and access at execution time.
    if (!identity.can(destination.channelId, 'author') || presence.controlledByOther(destination.channelId)
      || !draft.channels.some(channel => channel.id === destination.channelId && channel.playlistId === destination.playlistId))
      throw new Error('This channel changed. Reopen the Note before updating.');
    const playlist = draft.playlists.find(p => p.id === destination.playlistId);
    if (!playlist) throw new Error('This channel no longer exists.');
    playlist.items = replaceNotesSeries(playlist.items, rootId, items);
    orderPresentationGroups(playlist);
  });
  if (saved && editing.value?.id === rootId && editDestination.value?.playlistId === destination.playlistId)
    editing.value = content.playlists.find(playlist => playlist.id === destination.playlistId)?.items.find(item => item.id === rootId) ?? editing.value;
  return saved;
}

function resumeNotesOnEntry() {
  if (!workspaceReady.value || workspaceNavigating.value || !identity.ready || !identity.isAuthenticated) return;
  const channelId = pendingResume.value;
  if (!channelId || channel.value?.id !== channelId) return;
  // Consume this entry even when there is no suspended editor. Closing Notes
  // explicitly, or a later content refresh, must not open it again.
  pendingResume.value = null;
  const saved = notesResume.peek(channelId);
  if (!saved) return;
  const playlist = content.playlistForChannel(channelId);
  const item = playlist?.items.find(slide => slide.id === saved.itemId && slide.type === 'notes');
  if (!identity.can(channelId, 'author') || presence.controlledByOther(channelId)
    || !playlist || playlist.id !== saved.playlistId || !item || notesRoot(playlist.items, item).id !== saved.itemId) {
    notesResume.clear(channelId);
    return;
  }
  if (!notesOpen.value && !editOpen.value) openEdit(item);
}

watch(() => channel.value?.id, id => {
  pendingResume.value = id ?? null;
  resumeNotesOnEntry();
}, { immediate: true, flush: 'post' });
// The dock first closes the outgoing panels, then changes channel/route. Wait
// until that transaction ends so its close pass cannot dismiss the resumed note.
watch([workspaceNavigating, workspaceReady, () => identity.ready, () => identity.isAuthenticated], resumeNotesOnEntry, { flush: 'post' });

useChannelKeyboard({ onToggleShortcuts: () => (shortcutsOpen.value = !shortcutsOpen.value) });

onMounted(async () => {
  await content.ensureLoaded();
  workspaceReady.value = content.loaded;
});
</script>

<template>
  <div
    class="presentation-workspace"
  >
    <div class="presentation-transport">
      <TransportBar @open-playlists="openPlaylists" @open-upnext="openUpNext" />
    </div>

    <div v-if="lgUp" ref="playlistDesktop" class="min-h-0 min-w-0 flex flex-col" />

    <!-- Keep the editor and its mobile controls in one grid column. -->
    <div class="presentation-center flex flex-col gap-2 sm:gap-3 min-h-0 min-w-0">
      <MobileTransportStrip />
      <ChannelEditor :channel="channel" @edit="openEdit" @open-shortcuts="shortcutsOpen = true" />
    </div>

    <div v-if="mdUp" ref="upcomingDesktop" class="min-h-0 min-w-0 flex flex-col" />

    <Dialog :open="!lgUp && playlistsSheetOpen" @update:open="playlistsSheetOpen = $event">
      <DialogContent position="left" :show-close-button="false">
        <div class="flex items-center justify-between gap-3"><DialogTitle>Playlists</DialogTitle><button type="button" class="channel-rail-close" aria-label="Close playlists" @click="playlistsSheetOpen = false"><X :size="16" /></button></div>
        <div ref="playlistMobile" class="min-h-0 flex-1 flex flex-col" />
      </DialogContent>
    </Dialog>
    <Dialog :open="!mdUp && upNextSheetOpen" @update:open="upNextSheetOpen = $event">
      <DialogContent position="right" :show-close-button="false">
        <div class="flex items-center justify-between gap-3"><DialogTitle>Up next</DialogTitle><button type="button" class="channel-rail-close" aria-label="Close upcoming slides" @click="upNextSheetOpen = false"><X :size="16" /></button></div>
        <div ref="upcomingMobile" class="min-h-0 flex-1 flex flex-col" />
      </DialogContent>
    </Dialog>
    <div ref="playlistParking" hidden /><div ref="upcomingParking" hidden />
    <Teleport v-if="playlistTarget" :to="playlistTarget"><PlaylistRail @open-settings="settingsOpen = true; closeSheets()" /></Teleport>
    <Teleport v-if="upcomingTarget" :to="upcomingTarget"><UpNextRail /></Teleport>

    <EditItemDialog v-model:open="editOpen" :item="editing" :playlist-id="editDestination?.playlistId" @save="saveEdit" />
    <NotesWorkspaceDialog v-model:open="notesOpen" :channel="editingChannel" :item="editing" :series="editingSeries" :commit="commitNotes" />
    <SettingsDialog v-model:open="settingsOpen" />
    <ShortcutsDialog v-model:open="shortcutsOpen" />

  </div>
</template>

<style scoped>
.channel-rail-close{display:grid;place-items:center;flex-shrink:0;width:32px;height:32px;border-radius:7px;color:var(--text-muted);background:var(--surface-2)}
.channel-rail-close:hover{color:var(--text-primary);background:var(--bg-hover)}
.channel-rail-close:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.presentation-workspace {
  height: 100%;
  width: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  gap: 10px;
  padding: 12px;
  background: var(--bg-base);
  color: var(--text-primary);
}
.presentation-transport { grid-column: 1 / -1; min-width: 0; }
@media (min-width: 768px) {
  .presentation-workspace { grid-template-columns: minmax(0, 1fr) 270px; }
}
@media (min-width: 1024px) {
  .presentation-workspace { grid-template-columns: 200px minmax(0, 1fr) 280px; }
}
@media (min-width: 1500px) {
  .presentation-workspace { grid-template-columns: 216px minmax(0, 1fr) 310px; }
}
@media (max-width: 767px) {
  .presentation-workspace { padding: 8px; gap: 8px; }
}
</style>
