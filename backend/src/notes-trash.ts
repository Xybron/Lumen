import type { Content, Item } from './schema.js';
import { ProductionError } from './production-store.js';

/** Published slides move within the same atomic manifest. Private notes,
 * transcripts, creative sets and media stay in their original stores. */
export function trashNote(content: Content, channelId: string, itemId: string, deletedAt: string) {
  const channel = content.channels.find(channel => channel.id === channelId);
  const playlist = content.playlists.find(playlist => playlist.id === channel?.playlistId);
  const root = playlist?.items.find(item => item.id === itemId && item.type === 'notes');
  if (!playlist || !root) throw new ProductionError(404, 'This note no longer exists. Refresh Notes.');
  if (root.notesSourceId && playlist.items.some(item => item.id === root.notesSourceId && item.type === 'notes' && !item.notesSourceId))
    throw new ProductionError(409, 'Delete the note from the Notes library, so all its slides stay together.');
  const owns = (item: Item) => item.id === root.id || item.type === 'notes' && item.notesSourceId === root.id;
  const saved = { channelId, itemId, playlistId: playlist.id, deletedAt,
    slides: playlist.items.flatMap((item, index) => owns(item) ? [{ item, index }] : []) };
  content.notesTrash = [...(content.notesTrash ?? []), saved];
  playlist.items = playlist.items.filter(item => !owns(item));
  return saved;
}

export function restoreNote(content: Content, channelId: string, itemId: string, deletedAt: string) {
  const saved = content.notesTrash?.find(note => note.channelId === channelId && note.itemId === itemId);
  if (!saved || saved.deletedAt !== deletedAt) throw new ProductionError(409, 'Trash changed. Refresh Notes before restoring.');
  const channel = content.channels.find(channel => channel.id === channelId);
  const playlist = content.playlists.find(playlist => playlist.id === channel?.playlistId);
  if (!playlist || playlist.id !== saved.playlistId) throw new ProductionError(409, 'The original Notes destination changed. Restore it before restoring this note.');
  if (saved.slides.some(({ item }) => playlist.items.some(existing => existing.id === item.id)))
    throw new ProductionError(409, 'A slide with this identity already exists. Nothing was replaced.');
  for (const { item, index } of [...saved.slides].sort((a, b) => a.index - b.index)) {
    const restored = { ...item };
    if (restored.groupId && !playlist.groups?.some(group => group.id === restored.groupId)) delete restored.groupId;
    playlist.items.splice(Math.min(index, playlist.items.length), 0, restored);
  }
  content.notesTrash = content.notesTrash!.filter(note => note !== saved);
}

/** An older editor cannot resurrect deleted slides or overwrite Trash. */
export function preserveNotesTrash(current: Content, next: Content): string | null {
  next.notesTrash = current.notesTrash;
  for (const note of current.notesTrash ?? []) {
    const playlist = next.playlists.find(playlist => playlist.id === note.playlistId);
    if (note.slides.some(({ item }) => playlist?.items.some(existing => existing.id === item.id)))
      return 'This note is in Trash. Refresh Notes and restore it from Trash before editing.';
  }
  return null;
}
