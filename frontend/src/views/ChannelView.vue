<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import { useRoute } from 'vue-router';
import { useMediaQuery } from '@vueuse/core';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

import PlaylistRail from '@/components/dashboard/PlaylistRail.vue';
import TransportBar from '@/components/dashboard/TransportBar.vue';
import UpNextRail from '@/components/dashboard/UpNextRail.vue';
import NotesWorkspaceDialog from '@/components/channel/NotesWorkspaceDialog.vue';
import EditItemDialog from '@/components/dashboard/EditItemDialog.vue';
import SettingsDialog from '@/components/dashboard/SettingsDialog.vue';
import ChannelEditor from '@/components/channel/ChannelEditor.vue';
import NotesLibrary from '@/components/channel/NotesLibrary.vue';
import MobileTransportStrip from '@/components/channel/MobileTransportStrip.vue';

import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { useIdentityStore } from '@/stores/identity';
import { usePresenceStore } from '@/stores/presence';
import { useNotesEditorStore } from '@/stores/notes-editor';
import { useChannelKeyboard } from '@/composables/useChannelKeyboard';
import { openKeyboardShortcuts } from '@/composables/useKeyboardShortcuts';
import { workspaceNavigating } from '@/composables/useWorkspaceDock';
import { orderPresentationGroups } from '@/lib/presentation-groups';
import { startingLook } from '@/lib/slide-start';
import { notesRoot, notesSeries, replaceNotesSeries } from '@/lib/notes-slides';
import { resolveSuspendedNote } from '@/lib/notes-editor-memory';
import type { Item } from '@/types';

const content = useContentStore();
const engines = useEnginesStore();
const identity = useIdentityStore();
const presence = usePresenceStore();
const notesEditors = useNotesEditorStore();
const route = useRoute();

// The focused channel drives the editor (kind, name, default new-slide type).
const channel = computed(() => content.channels.find((c) => c.id === engines.focusedChannelId) ?? null);
const notesMode = computed(() => channel.value?.kind === 'notes');
// Preserve legacy channel/item IDs: the library unifies navigation, not storage.
const notesSources = computed(() => content.channels.filter(c => c.kind === 'notes' && identity.can(c.id, 'author')).map(channel => ({channel, items:content.playlistForChannel(channel.id)?.items ?? []})));
const notesDestination = computed(() => notesSources.value.find(source => !presence.controlledByOther(source.channel.id))?.channel);
const creatingNote = ref(false);

const editing = ref<Item | null>(null);
const editDestination = ref<{ channelId: string; playlistId: string } | null>(null);
const editOpen = ref(false), creatingSlide = ref(false);
const notesOpen = ref(false), notesRefreshKey = ref(0);
// The channel the open Notes editor returns to; the note may live in another Notes channel.
const notesHome = ref<string | null>(null);
watch(notesOpen, open => { if (!open) notesRefreshKey.value++; });
function setNotesOpen(open: boolean) {
  notesOpen.value = open;
  // Leaving through the dock closes every dialog; only a close the operator chose forgets the editor.
  if (!open && !workspaceNavigating.value && notesHome.value) notesEditors.forget(notesHome.value);
}
const editingChannel = computed(() => content.channels.find(c => c.id === editDestination.value?.channelId) ?? null);
const editingSeries = computed(() => {
  const items = content.playlists.find(playlist => playlist.id === editDestination.value?.playlistId)?.items;
  return editing.value && items ? notesSeries(items, editing.value) : [];
});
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

function openEdit(item: Item, channelId = channel.value?.id): boolean {
  const destination = content.channels.find(c => c.id === channelId);
  if (!destination || !identity.can(destination.id, 'author') || presence.controlledByOther(destination.id)) return false;
  const playlist = content.playlistForChannel(destination.id);
  if (!playlist?.items.some(slide => slide.id === item.id)) return false;
  editing.value = item.type === 'notes' ? notesRoot(playlist.items, item) : item;
  editDestination.value = { channelId: destination.id, playlistId: destination.playlistId };
  creatingSlide.value = false;
  if (item.type !== 'notes') { editOpen.value = true; return true; }
  notesHome.value = channel.value?.id ?? null;
  if (notesHome.value) notesEditors.remember(notesHome.value, { channelId: destination.id, playlistId: destination.playlistId, itemId: editing.value.id });
  notesOpen.value = true;
  return true;
}
/** Show the Notes editor that was open when the operator left this channel. */
function resumeNotes() {
  // Wait for the dock's close pass to end, or it would dismiss the reopened editor.
  if (workspaceNavigating.value || !content.loaded || !identity.ready || !identity.isAuthenticated) return;
  // Media opens an exact slide or channel; the note left open must not cover it.
  if (route.query.channel || route.query.slide) return;
  const home = channel.value?.id;
  const saved = home ? notesEditors.peek(home) : undefined;
  if (!home || !saved || notesOpen.value || editOpen.value) return;
  const item = resolveSuspendedNote(saved, content.channels, content.playlists);
  if (!item || !openEdit(item, saved.channelId)) notesEditors.forget(home);
}
watch([() => channel.value?.id, workspaceNavigating, () => content.loaded, () => identity.ready, () => identity.isAuthenticated], resumeNotes, { immediate: true, flush: 'post' });
/** A new slide opens as a draft and is only added when the operator saves it. */
function openCreate(draft: Item, channelId = channel.value?.id) {
  const destination = content.channels.find(c => c.id === channelId);
  if (!destination || !identity.can(destination.id, 'author') || presence.controlledByOther(destination.id)) return;
  editing.value = draft;
  editDestination.value = { channelId: destination.id, playlistId: destination.playlistId };
  creatingSlide.value = true;
  editOpen.value = true;
}
async function saveEdit(item: Item, everySlide: boolean) {
  const destination = editDestination.value;
  if (!destination || !identity.can(destination.channelId, 'author') || presence.controlledByOther(destination.channelId)) return;
  if (!creatingSlide.value) { await content.updateItem(destination.playlistId, item.id, item, everySlide); return; }
  const added = await content.addItem(destination.playlistId, item, everySlide);
  // Keep the operator's work if the save failed: reopen the same draft.
  if (!added) openCreate(item, destination.channelId);
}
async function newNotesCreation() {
  const destination=notesDestination.value;
  if(!destination||creatingNote.value)return;
  creatingNote.value=true;
  try {
    const item=await content.addItem(destination.playlistId,{type:'notes',title:'Untitled notes',body:'',layout:'key-points',background:{kind:'gradient',gradient:'linear-gradient(135deg, #182b45 0%, #0b111e 100%)',overlayOpacity:0},typography:startingLook(content.content.settings,content.playlists.find(playlist=>playlist.id===destination.playlistId)?.items,{align:'left',lineUp:true})});
    if(item)openEdit(item,destination.id);
  } finally { creatingNote.value=false; }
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

useChannelKeyboard({ enabled: () => !notesMode.value });

onMounted(async () => {
  await content.ensureLoaded();
});
</script>

<template>
  <div
    class="presentation-workspace" :class="{'notes-home':notesMode}"
  >
    <div v-if="!notesMode" class="presentation-transport">
      <TransportBar @open-playlists="openPlaylists" @open-upnext="openUpNext" />
    </div>

    <div v-if="!notesMode && lgUp" ref="playlistDesktop" class="min-h-0 min-w-0 flex flex-col" />

    <!-- Keep the editor and its mobile controls in one grid column. -->
    <div class="presentation-center flex flex-col gap-2 sm:gap-3 min-h-0 min-w-0">
      <MobileTransportStrip v-if="!notesMode" />
      <NotesLibrary v-if="notesMode && channel" :channel="channel" :items="[]" :sources="notesSources" :can-edit="notesSources.length > 0" :can-create="!!notesDestination" :creating="creatingNote" :refresh-key="notesRefreshKey" @create="newNotesCreation" @edit="openEdit" />
      <ChannelEditor v-else :channel="channel" :notes-refresh-key="notesRefreshKey" @edit="openEdit" @create="openCreate" @open-shortcuts="openKeyboardShortcuts('presentation')" />
    </div>

    <div v-if="!notesMode && mdUp" ref="upcomingDesktop" class="min-h-0 min-w-0 flex flex-col" />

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
    <Teleport v-if="!notesMode && playlistTarget" :to="playlistTarget"><PlaylistRail @open-settings="settingsOpen = true; closeSheets()" /></Teleport>
    <Teleport v-if="!notesMode && upcomingTarget" :to="upcomingTarget"><UpNextRail /></Teleport>

    <EditItemDialog v-model:open="editOpen" :item="editing" :playlist-id="editDestination?.playlistId" :creating="creatingSlide" @save="saveEdit" />
    <NotesWorkspaceDialog :open="notesOpen" :channel="editingChannel" :item="editing" :series="editingSeries" :commit="commitNotes" @update:open="setNotesOpen" />
    <SettingsDialog v-model:open="settingsOpen" />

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
.presentation-workspace.notes-home{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr)}
@container channel-workspace (max-width: 1160px) {
  :global(.has-multiview-dock) .presentation-workspace:not(.notes-home) { grid-template-columns: 176px minmax(0, 1fr) 240px; gap: 8px; padding: 10px; }
}
@container channel-workspace (max-width: 860px) {
  :global(.has-multiview-dock) .presentation-workspace:not(.notes-home) { grid-template-columns: 156px minmax(0, 1fr) 212px; gap: 8px; padding: 8px; }
}
</style>
