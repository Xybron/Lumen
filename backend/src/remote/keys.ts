import fs from 'node:fs/promises';
import { z } from 'zod';
import { createStationKey, openStationKey, type StationKey } from '../../../shared/remote-link.js';
import { readPrivate, setAside, writePrivate } from './files.js';

// This computer's long-term key. Every link carries its fingerprint, so a new one ends all of them:
// it is only made when there are no links yet, or when a person asks for it.

const saved = z.object({ version: z.literal(1), privateKey: z.string(), publicKey: z.string() });

/** Null when there is none. A damaged one is set aside, and then there is none either. */
export async function readStationKey(file: string): Promise<StationKey | null> {
  const text = await readPrivate(file);
  if (text === null) return null;
  try { return await openStationKey(saved.parse(JSON.parse(text))); }
  catch { await setAside(file); console.error('[remote] The key for remote links was damaged. It was set aside.'); return null; }
}
/** Whatever happens next, addresses made with it are over. */
export const dropStationKey = (file: string) => fs.rm(file, { force: true });
export async function makeStationKey(file: string): Promise<StationKey> {
  const key = await createStationKey();
  await writePrivate(file, JSON.stringify({ version: 1, ...key }, null, 2));
  return openStationKey(key);
}
