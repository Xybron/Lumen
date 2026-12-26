import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const appName = /^Lumen-before-\d{4}-\d{2}-\d{2}T[\d.-]+Z\.app$/;
// To the Trash, not deleted: until it is emptied, the old app can still be put back.
const toTrash = app => execFileSync('/usr/bin/trash', [app]);
export async function trashAppBackups(directory, move = toTrash) {
  const trashed = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    // Never follow links or move notes, station snapshots, media, archives,
    // or arbitrary directories just because they happen to live here.
    if (!appName.test(entry.name) || !entry.isDirectory() || entry.isSymbolicLink()) continue;
    await move(path.join(directory, entry.name)); trashed.push(entry.name);
  }
  return trashed;
}
