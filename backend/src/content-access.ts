import type { Content } from './schema.js';

type Row = { id: string };
/** IDs that were added, removed, edited or moved. */
function changedIds(before: Row[], after: Row[]): Set<string> {
  const rows = (list: Row[]) => new Map(list.map(row => [row.id, JSON.stringify(row)]));
  const old = rows(before), now = rows(after), changed = new Set<string>();
  for (const id of new Set([...old.keys(), ...now.keys()])) if (old.get(id) !== now.get(id)) changed.add(id);
  // Compare positions too. A repeated ID moves the rows after it, so it cannot
  // hide a second copy behind an unchanged one.
  for (let i = 0; i < Math.max(before.length, after.length); i++)
    if (before[i]?.id !== after[i]?.id) for (const row of [before[i], after[i]]) if (row) changed.add(row.id);
  return changed;
}

/** Whether someone who may only edit certain channels may save `next`. They can
 * change those channels and the slides in them; everything shared by the station
 * needs access to all channels. Both documents must already be normalised, or
 * filled-in defaults would look like edits. */
export function mayEditOnly(current: Content, next: Content, canEdit: (channelId: string) => boolean): boolean {
  const shared = (Object.keys({ ...current, ...next }) as Array<keyof Content>).filter(key => !['channels', 'playlists', 'updatedAt', 'version'].includes(key));
  if (shared.some(key => JSON.stringify(current[key]) !== JSON.stringify(next[key]))) return false;
  for (const id of changedIds(current.channels, next.channels)) {
    const before = current.channels.find(channel => channel.id === id), after = next.channels.find(channel => channel.id === id);
    // Pointing a channel at another playlist would give access to its slides.
    if (!before || !after || before.kind !== after.kind || before.playlistId !== after.playlistId || !canEdit(id)) return false;
  }
  for (const id of changedIds(current.playlists, next.playlists))
    if (![current, next].every(content => content.playlists.some(playlist => playlist.id === id))
      || !current.channels.some(channel => channel.playlistId === id && canEdit(channel.id))) return false;
  return true;
}
