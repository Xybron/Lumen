import { createHash } from 'node:crypto';
import type { PersonAvatar } from '../../shared/avatar.js';
import type { SessionUser } from './auth.js';
import { getDb } from './db.js';
import sharp from './safe-sharp.js';

// The picture of everyone who signs in here. A photo is kept in the station's own
// database; without one, the seed is all that is needed to draw a person's default
// picture. The seed comes from the username, so it is the same on every computer.

/** Twice the largest size a picture is shown at. */
const SIZE = 320;

export class PhotoError extends Error {}

const versionOf = (image: Buffer) => createHash('sha256').update(image).digest('hex').slice(0, 16);
export const avatarSeed = (username: string) => createHash('sha256').update(`lumen-avatar\0${username.trim().toLowerCase()}`).digest('hex').slice(0, 24);

/** A photo in the one form Lumen keeps: a small square WebP without the camera's details, such as where it was taken. */
export async function normalizePhoto(input: Buffer): Promise<Buffer> {
  try {
    return await sharp(input, { limitInputPixels: 40_000_000, animated: false }).rotate()
      .resize({ width: SIZE, height: SIZE, fit: 'cover' }).flatten({ background: '#24262a' }).webp({ quality: 84 }).toBuffer();
  } catch { throw new PhotoError('This picture could not be opened. Choose a PNG, JPG or WebP photo.'); }
}

/** A photo from someone's account. Lumen made it, so it goes in as it is; anything else is made again. */
export async function keptPhoto(image: Buffer): Promise<Buffer> {
  const kept = sharp(image, { limitInputPixels: 40_000_000, animated: false });
  const ours = await kept.metadata().then(async ({ format, width, height }) => format === 'webp' && width === SIZE && height === SIZE && !!await kept.stats()).catch(() => false);
  return ours ? image : normalizePhoto(image);
}

export function photoOf(userId: string): { image: Buffer; version: string } | null {
  return getDb().prepare('SELECT image, version FROM user_photos WHERE user_id = ?').get(userId) as { image: Buffer; version: string } | undefined ?? null;
}

/** Keeps a normalized photo, or removes it. */
export function setPhoto(userId: string, image: Buffer | null) {
  if (!image) { getDb().prepare('DELETE FROM user_photos WHERE user_id = ?').run(userId); return; }
  getDb().prepare('INSERT INTO user_photos (user_id, image, version, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET image = excluded.image, version = excluded.version, updated_at = excluded.updated_at')
    .run(userId, image, versionOf(image), new Date().toISOString());
}

export function avatarOf(user: { id: string; username: string }): PersonAvatar {
  const photo = getDb().prepare('SELECT version FROM user_photos WHERE user_id = ?').get(user.id) as { version: string } | undefined;
  return { seed: avatarSeed(user.username), photo: photo ? `/api/people/${user.id}/photo/${photo.version}` : null };
}

/** What the app shows of someone: who they are, and their picture. */
export const publicUser = <T extends SessionUser>(user: T): T & { avatar: PersonAvatar } => ({ ...user, avatar: avatarOf(user) });
