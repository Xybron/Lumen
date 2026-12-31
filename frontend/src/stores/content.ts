import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import { api, ApiError } from '@/lib/api';
import { useIdentityStore } from './identity';
import { broadcast } from '@/lib/broadcast';
import { subscribeWs } from '@/lib/ws';
import { shortId } from '@/lib/ids';
import { orderPresentationGroups, groupDescendants } from '@/lib/presentation-groups';
import { startingLook } from '@/lib/slide-start';
import { shareLook } from '@/lib/slide-text';
import { defaultTimerConfig } from '../../../shared/timers.js';
import { removeChannelsFromContent, restoreChannelsToContent, type RemovedChannels } from '@/lib/channel-removal';
import type { BroadcastMsg, Channel, ChannelKind, Content, Item, Playlist } from '@/types';

// Content is plain JSON by schema, but reactivity wraps it in Proxies that
// structuredClone can refuse to traverse. JSON round-trip is the simplest
// reliable deep-copy here.
function snapshotContent(c: Content): Content {
  return JSON.parse(JSON.stringify(c)) as Content;
}

const blank: Content = {
  version: 2,
  updatedAt: new Date().toISOString(),
  settings: {
    defaultDurationMs: 30000,
    warningAtMs: 300000,
    countdownAtMs: 10000,
    transitionMs: 600,
    fontFamily: 'Inter',
    globalFontScale: 1,
  },
  playlists: [],
  music: { mode: 'off', volume: 0.6, fadeInMs: 1500, fadeOutMs: 1500, queue: [] },
  channels: [],
  sources: [],
  destinations: [],
  routes: [],
  program: { programSourceId: null, previewSourceId: null },
};

export const useContentStore = defineStore('content', () => {
  const content = ref<Content>(snapshotContent(blank));
  const loading = ref(false), loaded = ref(false), loadError = ref('');
  const identity = useIdentityStore();
  let epoch = 0, revision = 0, checkedAt = 0, pendingRead: Promise<void> | undefined;
  watch(() => identity.me?.id, () => {
    epoch++; revision++; checkedAt = 0; pendingRead = undefined;
    content.value = snapshotContent(blank); loaded.value = false; loading.value = false;
    loadError.value = ''; activePlaylistId.value = null;
  }, { flush: 'sync' });
  const activePlaylistId = ref<string | null>(null);
  const saving = ref(false);

  const playlists = computed(() => content.value.playlists);
  const channels = computed<Channel[]>(() => content.value.channels);
  const activePlaylist = computed<Playlist | null>(
    () => playlists.value.find((p) => p.id === activePlaylistId.value) ?? null,
  );

  // Resolve a channel's backing playlist. Channels reference playlists by id, so
  // this is the join the per-channel engines read their items through.
  function playlistForChannel(channelId: string): Playlist | null {
    const ch = channels.value.find((c) => c.id === channelId);
    if (!ch) return null;
    return playlists.value.find((p) => p.id === ch.playlistId) ?? null;
  }

  function load(options: { force?: boolean } = {}): Promise<void> {
    if (pendingRead) return options.force ? pendingRead.then(() => load()) : pendingRead;
    const token = epoch, before = revision;
    loading.value = true; loadError.value = '';
    const request = (async () => {
      try {
        const value = await api.getContent();
        // A late refresh must not overwrite a newer local edit or another account.
        if (token !== epoch || before !== revision) return;
        content.value = value; loaded.value = true; checkedAt = Date.now();
        if (!activePlaylistId.value && playlists.value.length) activePlaylistId.value = playlists.value[0].id;
      } catch (cause) {
        if (token === epoch && before === revision) loadError.value = cause instanceof Error ? cause.message : 'Could not reach the station.';
      } finally { if (token === epoch) loading.value = false; }
    })().finally(() => { if (pendingRead === request) pendingRead = undefined; });
    pendingRead = request; return request;
  }
  function ensureLoaded(): Promise<void> {
    if (!loaded.value) return load();
    if (Date.now() - checkedAt > 30000) void load();
    return Promise.resolve();
  }

  // Optimistic save: mutate locally, then PUT. On failure, restore the snapshot.
  // Returns true on success so callers can branch (e.g. defer side effects).
  let saveChain: Promise<unknown> = Promise.resolve();
  let pendingSaves = 0;
  function save(mutator: (draft: Content) => void): Promise<boolean> {
    pendingSaves++; saving.value = true;
    // Apply each queued edit to the latest acknowledged version, so rapid
    // slider inputs and edits from this window do not conflict with themselves.
    const token = epoch;
    const run = saveChain.then(() => token === epoch ? saveNow(mutator) : false);
    saveChain = run.catch(() => {});
    return run.finally(() => { pendingSaves--; saving.value = pendingSaves > 0; });
  }

  async function saveNow(mutator: (draft: Content) => void): Promise<boolean> {
    const token = epoch; revision++;
    const snapshot = snapshotContent(content.value);
    mutator(content.value);
    try {
      const value = await api.putContent(content.value);
      if (token !== epoch) return false;
      revision++; content.value = value; loaded.value = true; checkedAt = Date.now();
      broadcast({ t: 'content-updated', updatedAt: content.value.updatedAt });
      return true;
    } catch (e) {
      if (token !== epoch) return false;
      revision++; content.value = snapshot;
      if (e instanceof ApiError && e.status === 409) await load({ force: true });
      if (token !== epoch) return false;
      toast.error(`Save failed: ${(e as Error).message}`);
      return false;
    }
  }

  function setActive(id: string) {
    if (playlists.value.find((p) => p.id === id)) activePlaylistId.value = id;
  }

  // Reload when the manifest changed elsewhere (a capture agent projecting
  // sources, or another operator/device) so the next optimistic save doesn't
  // clobber those writes. Our own save's content-updated is excluded by the
  // updatedAt match (and the relay never echoes a sender its own frame).
  subscribeWs((msg: BroadcastMsg) => {
    if (msg.t === 'content-updated' && !saving.value && msg.updatedAt !== content.value.updatedAt) {
      revision++;
      void load({ force: true });
    }
  });

  async function addPlaylist(name: string) {
    const p: Playlist = { id: shortId('plst'), name, items: [] };
    await save((d) => {
      d.playlists.push(p);
    });
    activePlaylistId.value = p.id;
  }

  async function renamePlaylist(id: string, name: string) {
    await save((d) => {
      const p = d.playlists.find((x) => x.id === id);
      if (p) p.name = name;
    });
  }

  async function removePlaylist(id: string) {
    await save((d) => {
      d.playlists = d.playlists.filter((p) => p.id !== id);
    });
    if (activePlaylistId.value === id) {
      activePlaylistId.value = playlists.value[0]?.id ?? null;
    }
  }

  // ── Channels ────────────────────────────────────────────────────────────
  // A channel is a presentation lane backed by its own playlist. Creating one
  // adds the playlist, the channel, and its routing-matrix source together.
  async function addChannel(name: string, kind: ChannelKind = 'presentation') {
    // The dock is there a moment before the contents are. Until then this window has an empty copy:
    // Notes and Scripture seem to be missing in it, and the station refuses whatever is added to it.
    while (!loaded.value) {
      await load();
      if (loadError.value) throw new Error(loadError.value);
    }
    if (kind === 'scripture' || kind === 'notes') {
      const existing = channels.value.find(channel => channel.kind === kind);
      if (existing) return { channelId: existing.id, playlistId: existing.playlistId };
      name = kind === 'notes' ? 'Notes' : 'Scripture';
    }
    let playlistId = shortId('plst');
    let channelId = shortId('chnl');
    const saved = await save((d) => {
      const existing = ['scripture','notes'].includes(kind) && d.channels.find(channel => channel.kind === kind);
      if (existing) { channelId = existing.id; playlistId = existing.playlistId; return; }
      d.playlists.push({ id: playlistId, name, items: [] });
      d.channels.push({ id: channelId, name, kind, playlistId, defaultMode: 'manual', ...(kind === 'timer' ? { timer: defaultTimerConfig() } : {}) });
      d.sources.push({ id: shortId('src'), kind: 'channel', ref: channelId });
    });
    if (!saved) throw new Error('Channel could not be saved.');
    activePlaylistId.value = playlistId;
    return { channelId, playlistId };
  }

  // An explicit operator action upgrades a legacy playlist into a presentation
  // channel without copying/removing any slides or starting automatic playback.
  async function createChannelForPlaylist(playlistId: string) {
    const existing = channels.value.find(channel => channel.playlistId === playlistId);
    if (existing) return { channelId: existing.id, playlistId };
    const playlist = playlists.value.find(item => item.id === playlistId);
    if (!playlist) throw new Error('This playlist is no longer available.');
    const channelId = shortId('chnl');
    const saved = await save(draft => {
      draft.channels.push({ id: channelId, name: playlist.name, kind: 'presentation', playlistId, defaultMode: 'manual' });
      draft.sources.push({ id: shortId('src'), kind: 'channel', ref: channelId });
    });
    if (!saved) throw new Error('Presentation channel could not be created.');
    activePlaylistId.value = playlistId;
    return { channelId, playlistId };
  }

  async function renameChannel(channelId: string, name: string) {
    return save((d) => {
      const ch = d.channels.find((c) => c.id === channelId);
      if (!ch || ['scripture','notes'].includes(ch.kind)) return;
      ch.name = name;
      // Keep the backing playlist's name in step so the editor header matches.
      const pl = d.playlists.find((p) => p.id === ch.playlistId);
      if (pl) pl.name = name;
    });
  }

  async function removeChannel(channelId: string) {
    return removeChannels([channelId]);
  }
  async function removeChannels(ids: string[]) {
    if (channels.value.some(channel => ['scripture','notes'].includes(channel.kind) && ids.includes(channel.id))) throw new Error('Scripture and Notes are permanent shared channels.');
    let removed: RemovedChannels | undefined;
    const saved = await save(draft => { removed = removeChannelsFromContent(draft, ids); });
    if (!saved || !removed) return null;
    if (!playlists.value.some(playlist => playlist.id === activePlaylistId.value)) activePlaylistId.value = playlists.value[0]?.id ?? null;
    return removed;
  }
  async function restoreChannels(removed: RemovedChannels) {
    await load({ force: true });
    if (loadError.value) throw new Error('Could not refresh the station. Please try again.');
    return save(draft => restoreChannelsToContent(draft, removed));
  }
  async function duplicateChannel(id: string) {
    const source = channels.value.find(channel => channel.id === id);
    if (source && ['scripture','notes'].includes(source.kind)) throw new Error('Scripture and Notes each have one shared channel.');
    const playlist = source && playlistForChannel(id);
    if (!source || !playlist) throw new Error('This channel is no longer available.');
    const channelId = shortId('chnl'), playlistId = shortId('plst');
    const channel: Channel = JSON.parse(JSON.stringify(source));
    const copied: Playlist = JSON.parse(JSON.stringify(playlist));
    const itemIds = new Map(copied.items.map(item => [item.id, shortId('itm')]));
    const groupIds = new Map((copied.groups ?? []).map(group => [group.id, shortId('grp')]));
    channel.id = channelId; channel.playlistId = playlistId; channel.name = `${source.name.slice(0, 90)} copy`;
    copied.id = playlistId; copied.name = channel.name;
    for (const item of copied.items) {
      item.id = itemIds.get(item.id)!;
      if (item.notesSourceId) item.notesSourceId = itemIds.get(item.notesSourceId);
      if (item.groupId) item.groupId = groupIds.get(item.groupId);
    }
    for (const group of copied.groups ?? []) { group.id = groupIds.get(group.id)!; if (group.parentId) group.parentId = groupIds.get(group.parentId); }
    const saved = await save(draft => {
      const index = draft.channels.findIndex(item => item.id === id);
      if (index < 0) throw new Error('This channel is no longer available.');
      draft.channels.splice(index + 1, 0, channel); draft.playlists.push(copied);
      draft.sources.push({ id: shortId('src'), kind: 'channel', ref: channelId });
    });
    if (!saved) throw new Error('Channel could not be duplicated.');
    return channelId;
  }
  function moveChannel(id: string, targetId: string, after = false) {
    return save(draft => {
      const from = draft.channels.findIndex(channel => channel.id === id);
      if (from < 0 || id === targetId || !draft.channels.some(channel => channel.id === targetId)) return;
      const [channel] = draft.channels.splice(from, 1);
      const to = draft.channels.findIndex(channel => channel.id === targetId);
      draft.channels.splice(to + (after ? 1 : 0), 0, channel);
    });
  }

  /** `everySlide` gives its text settings to all slides of the presentation. */
  async function addItem(playlistId: string, item: Partial<Item>, everySlide = false) {
    const next: Item = {
      id: shortId('itm'),
      type: 'prayer',
      title: '',
      body: '',
      reference: '',
      durationMs: content.value.settings.defaultDurationMs,
      typography: startingLook(content.value.settings, content.value.playlists.find(p => p.id === playlistId)?.items),
      ...item,
    };
    const saved = await save((d) => {
      const playlist = d.playlists.find((p) => p.id === playlistId);
      if (playlist) { playlist.items.push(next); if (everySlide) shareLook(playlist.items, next.typography); orderPresentationGroups(playlist); }
    });
    return saved ? next : null;
  }

  async function updateItem(playlistId: string, itemId: string, patch: Partial<Item>, everySlide = false) {
    return await save((d) => {
      const p = d.playlists.find((x) => x.id === playlistId);
      if (!p) return;
      const i = p.items.findIndex((x) => x.id === itemId);
      if (i >= 0) { p.items[i] = { ...p.items[i], ...patch }; if (everySlide) shareLook(p.items, p.items[i].typography); orderPresentationGroups(p); }
    });
  }

  async function removeItem(playlistId: string, itemId: string) {
    await save((d) => {
      const p = d.playlists.find((x) => x.id === playlistId);
      if (!p) return;
      p.items = p.items.filter((x) => x.id !== itemId);
    });
  }

  async function duplicateItem(playlistId: string, itemId: string) {
    await save((d) => {
      const p = d.playlists.find((x) => x.id === playlistId);
      if (!p) return;
      const i = p.items.findIndex((x) => x.id === itemId);
      if (i < 0) return;
      const copy: Item = { ...JSON.parse(JSON.stringify(p.items[i])) as Item, id: shortId('itm') };
      // A duplicated slide is independent of its original Note's generated set.
      delete copy.notesSourceId;
      p.items.splice(i + 1, 0, copy);
    });
  }

  async function reorderItems(playlistId: string, fromIdx: number, toIdx: number) {
    return await save((d) => {
      const p = d.playlists.find((x) => x.id === playlistId);
      if (!p) return;
      const targetGroupId = p.items[toIdx]?.groupId;
      const [moved] = p.items.splice(fromIdx, 1);
      if (moved) { moved.groupId = targetGroupId; p.items.splice(toIdx, 0, moved); orderPresentationGroups(p); }
    });
  }

  async function addGroup(playlistId: string, name: string, parentId?: string) {
    const id = shortId('grp');
    const ok = await save(draft => {
      const playlist = draft.playlists.find(p => p.id === playlistId);
      if (!playlist) return;
      (playlist.groups ??= []).push({ id, name: name.trim().slice(0, 100) || 'Untitled group', parentId });
    });
    return ok ? id : null;
  }
  async function updateGroup(playlistId: string, groupId: string, name: string, parentId?: string) {
    return save(draft => {
      const playlist = draft.playlists.find(p => p.id === playlistId);
      const group = playlist?.groups?.find(g => g.id === groupId);
      if (!playlist || !group || (parentId && groupDescendants(playlist.groups ?? [], groupId).has(parentId))) return;
      group.name = name.trim().slice(0, 100) || group.name; group.parentId = parentId;
      orderPresentationGroups(playlist);
    });
  }
  async function removeGroup(playlistId: string, groupId: string) {
    return save(draft => {
      const playlist = draft.playlists.find(p => p.id === playlistId);
      const group = playlist?.groups?.find(g => g.id === groupId);
      if (!playlist || !group) return;
      for (const item of playlist.items) if (item.groupId === groupId) item.groupId = group.parentId;
      for (const child of playlist.groups ?? []) if (child.parentId === groupId) child.parentId = group.parentId;
      playlist.groups = playlist.groups?.filter(g => g.id !== groupId);
      orderPresentationGroups(playlist);
    });
  }

  async function updateMusic(patch: Partial<Content['music']>) {
    await save((d) => {
      d.music = { ...d.music, ...patch };
    });
  }

  async function updateSettings(patch: Partial<Content['settings']>) {
    return save((d) => {
      d.settings = { ...d.settings, ...patch };
    });
  }

  return {
    content,
    loading, loaded, loadError, ensureLoaded,
    saving,
    playlists,
    channels,
    activePlaylist,
    activePlaylistId,
    playlistForChannel,
    load,
    save,
    setActive,
    addPlaylist,
    renamePlaylist,
    removePlaylist,
    addChannel,
    createChannelForPlaylist,
    renameChannel,
    removeChannel,
    removeChannels, restoreChannels, duplicateChannel, moveChannel,
    addItem,
    updateItem,
    removeItem,
    duplicateItem,
    reorderItems,
    addGroup,
    updateGroup,
    removeGroup,
    updateMusic,
    updateSettings,
  };
});
