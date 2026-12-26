import { notesRoot } from './notes-slides';
import type { Channel, Item, Playlist } from '../types';

/** The Notes editor that was open when the operator left a channel. */
export interface SuspendedNotesEditor { channelId: string; playlistId: string; itemId: string }

/**
 * Which Notes editor each channel should show again when the operator returns.
 * Keyed by the channel the operator left (the one the dock brings them back
 * to), which can differ from the channel that stores the note. Memory only:
 * quitting the app forgets every entry.
 */
export function createNotesEditorMemory() {
  const editors = new Map<string, SuspendedNotesEditor>();
  return {
    remember(home: string, editor: SuspendedNotesEditor) { editors.set(home, { ...editor }); },
    peek(home: string): SuspendedNotesEditor | undefined { const editor = editors.get(home); return editor && { ...editor }; },
    forget(home: string) { editors.delete(home); },
    clear() { editors.clear(); },
  };
}

/** The note to reopen, or null when it was deleted, moved or detached while away. */
export function resolveSuspendedNote(editor: SuspendedNotesEditor, channels: readonly Channel[], playlists: readonly Playlist[]): Item | null {
  const channel = channels.find(candidate => candidate.id === editor.channelId);
  if (!channel || channel.playlistId !== editor.playlistId) return null;
  const items = playlists.find(playlist => playlist.id === editor.playlistId)?.items ?? [];
  const item = items.find(candidate => candidate.id === editor.itemId && candidate.type === 'notes');
  return item && notesRoot(items, item).id === item.id ? item : null;
}
