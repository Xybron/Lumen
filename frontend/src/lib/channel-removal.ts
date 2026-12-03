import type { Channel, Content, Playlist, Route, Source } from '@/types';

type Positioned<T> = { value: T; index: number };
export interface RemovedChannels {
  channels: Positioned<Channel>[];
  playlists: Positioned<Playlist>[];
  sources: Positioned<Source>[];
  routes: Positioned<Route>[];
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function pick<T>(items: T[], include: (item: T) => boolean): Positioned<T>[] {
  return items.flatMap((value, index) => include(value) ? [{ value: copy(value), index }] : []);
}
export function removeChannelsFromContent(draft: Content, channelIds: string[]): RemovedChannels {
  const ids = new Set(channelIds);
  const channels = pick(draft.channels, channel => ids.has(channel.id));
  const playlistIds = new Set(channels.map(({ value }) => value.playlistId));
  const playlists = pick(draft.playlists, playlist => playlistIds.has(playlist.id));
  draft.channels = draft.channels.filter(channel => !ids.has(channel.id));
  // A backing playlist may still belong to a channel outside this group.
  for (const channel of draft.channels) playlistIds.delete(channel.playlistId);
  const sources = pick(draft.sources, source => source.kind === 'channel' && ids.has(source.ref));
  const sourceIds = new Set(sources.map(({ value }) => value.id));
  const routes = pick(draft.routes, route => sourceIds.has(route.sourceId));
  draft.playlists = draft.playlists.filter(playlist => !playlistIds.has(playlist.id));
  draft.sources = draft.sources.filter(source => !sourceIds.has(source.id));
  draft.routes = draft.routes.filter(route => !sourceIds.has(route.sourceId));
  if (draft.program.programSourceId && sourceIds.has(draft.program.programSourceId)) draft.program.programSourceId = null;
  if (draft.program.previewSourceId && sourceIds.has(draft.program.previewSourceId)) draft.program.previewSourceId = null;
  return { channels, playlists, sources, routes };
}
export function restoreChannelsToContent(draft: Content, removed: RemovedChannels) {
  if (removed.channels.some(({ value }) => draft.channels.some(channel => channel.id === value.id)))
    throw new Error('One of these channels already exists. Refresh before restoring.');
  function restore<T extends { id: string }>(items: T[], saved: Positioned<T>[]) {
    for (const { value, index } of saved) {
      if (items.some(item => item.id === value.id)) continue;
      items.splice(Math.min(index, items.length), 0, copy(value));
    }
  }
  restore(draft.playlists, removed.playlists);
  restore(draft.channels, removed.channels);
  restore(draft.sources, removed.sources);
  restore(draft.routes, removed.routes.filter(({ value }) => draft.destinations.some(destination => destination.id === value.destinationId)));
  // Undo restores content and connections, never overwrites a newer Program.
}
