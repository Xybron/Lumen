import type { Content, Item } from './schema.js';
import { ProductionError } from './production-store.js';

// Only identities remain after deletion. They prevent an older editor from
// putting a deleted note back and allow private-data cleanup after a restart.
export function deleteNote(content: Content, channelId: string, itemId: string, deletedAt: string) {
  const channel = content.channels.find(channel => channel.id === channelId);
  const playlist = content.playlists.find(playlist => playlist.id === channel?.playlistId);
  const root = playlist?.items.find(item => item.id === itemId && item.type === 'notes');
  if (!playlist || !root) throw new ProductionError(404, 'This note no longer exists. Refresh Notes.');
  if (root.notesSourceId && playlist.items.some(item => item.id === root.notesSourceId && item.type === 'notes' && !item.notesSourceId))
    throw new ProductionError(409, 'Delete the note from the Notes library, so all its slides are deleted together.');
  const owns = (item: Item) => item.id === root.id || item.type === 'notes' && item.notesSourceId === root.id;
  const deleted = { channelId, playlistId: playlist.id, itemIds: playlist.items.filter(owns).map(item => item.id), deletedAt };
  playlist.items = playlist.items.filter(item => !owns(item));
  content.deletedNotes = [...(content.deletedNotes ?? []), deleted];
  return deleted;
}

export function preserveNoteDeletions(current: Content, next: Content): string | null {
  next.deletedNotes = current.deletedNotes;
  for (const note of current.deletedNotes ?? []) {
    const currentPlaylist = next.channels.find(channel => channel.id === note.channelId)?.playlistId;
    if (next.playlists.some(playlist => (playlist.id === note.playlistId || playlist.id === currentPlaylist)
      && playlist.items.some(item => note.itemIds.includes(item.id))))
      return 'This note was deleted. Refresh Notes before saving.';
  }
  return null;
}
