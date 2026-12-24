import fs from 'node:fs/promises';
import path from 'node:path';
import { getDb } from './db.js';
import { INCOMING_DIR } from './paths.js';

// Data access for the media_staging table — pending phone/contributor uploads.

export interface StagingRow {
  id: string;
  filename: string;
  orig_name: string;
  mime: string | null;
  size: number | null;
  target_kind: string;
  contributor: string | null;
  thumbnail: string | null;
  status: string;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
}

export function addPending(row: {
  id: string;
  filename: string;
  origName: string;
  mime: string | null;
  size: number | null;
  targetKind: string;
  contributor: string | null;
  thumbnail: string | null;
}) {
  getDb()
    .prepare(
      `INSERT INTO media_staging (id, filename, orig_name, mime, size, target_kind, contributor, thumbnail, status, created_at)
       VALUES (?,?,?,?,?,?,?,?,'pending',?)`,
    )
    .run(
      row.id,
      row.filename,
      row.origName,
      row.mime,
      row.size,
      row.targetKind,
      row.contributor,
      row.thumbnail,
      new Date().toISOString(),
    );
}

export function listPending(): StagingRow[] {
  return getDb()
    .prepare("SELECT * FROM media_staging WHERE status = 'pending' ORDER BY created_at DESC")
    .all() as StagingRow[];
}

export function getPending(id: string): StagingRow | undefined {
  return getDb().prepare('SELECT * FROM media_staging WHERE id = ?').get(id) as StagingRow | undefined;
}

export function markDecided(id: string, status: 'approved' | 'rejected', userId: string) {
  getDb()
    .prepare('UPDATE media_staging SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?')
    .run(status, new Date().toISOString(), userId, id);
}

export function countPending(): number {
  return (getDb().prepare("SELECT COUNT(*) AS n FROM media_staging WHERE status = 'pending'").get() as { n: number }).n;
}

async function incomingFiles() {
  const entries = await fs.readdir(INCOMING_DIR, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  const files = await Promise.all(entries.filter(entry => entry.isFile()).map(async entry => {
    const stat = await fs.lstat(path.join(INCOMING_DIR, entry.name)).catch(() => null); // Decided or finished meanwhile.
    return stat && { name: entry.name, size: stat.size, modifiedAt: stat.mtimeMs };
  }));
  return files.filter(file => file !== null);
}

export async function incomingBytes(): Promise<number> {
  return (await incomingFiles()).reduce((sum, file) => sum + file.size, 0);
}

/** Removes uploads that were cut off by a crash or restart. They have no staging
 * row, so no operator can ever see or reject them. Only names this station gave
 * its own uploads are touched, and only a day after the last byte arrived. */
export async function sweepStaleIncoming(now = Date.now()): Promise<number> {
  const rows = getDb().prepare('SELECT filename, thumbnail FROM media_staging').all() as Array<{ filename: string; thumbnail: string | null }>;
  const known = new Set(rows.flatMap(row => [row.filename, row.thumbnail]));
  let removed = 0;
  for (const file of await incomingFiles()) {
    if (known.has(file.name) || !/^\d{13}-[0-9a-f]{6}-/.test(file.name) || now - file.modifiedAt < 24 * 60 * 60 * 1000) continue;
    await fs.unlink(path.join(INCOMING_DIR, file.name)).then(() => { removed++; }, () => {});
  }
  return removed;
}
