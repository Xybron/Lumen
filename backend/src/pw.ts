import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';

export interface PasswordRecord { hash: string; salt: string }

// Password hashing with scrypt (built into node:crypto — no external dep). Each
// password gets a random salt; verification is constant-time.
export function hashPassword(password: string): PasswordRecord {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

const matches = (test: Buffer, hash: string) => {
  const known = Buffer.from(hash, 'hex');
  return test.length === known.length && timingSafeEqual(test, known);
};

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  return matches(scryptSync(password, salt, 64), hash);
}

// Requests use the versions below. Hashing is slow on purpose, so it runs away
// from the thread that serves timers, cues and Studio signalling, and only two at
// a time: the same small pool also does the station's file work.
const MAX_HASHING = 2;
const waiting: Array<() => void> = [];
let hashing = 0;
async function derive(password: string, salt: string): Promise<Buffer> {
  if (hashing >= MAX_HASHING) await new Promise<void>(resolve => waiting.push(resolve)); else hashing++;
  try { return await new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key))); }
  finally { const next = waiting.shift(); if (next) next(); else hashing--; }
}

export async function hashPasswordAsync(password: string): Promise<PasswordRecord> {
  const salt = randomBytes(16).toString('hex');
  return { hash: (await derive(password, salt)).toString('hex'), salt };
}

// Checked when there is no such account, so that takes as long as a wrong password.
const nobody: PasswordRecord = { hash: randomBytes(64).toString('hex'), salt: randomBytes(16).toString('hex') };
export async function verifyPasswordAsync(password: string, record: PasswordRecord | null): Promise<boolean> {
  const { hash, salt } = record ?? nobody;
  return matches(await derive(password, salt), hash) && !!record;
}

/** How a session is stored. The browser holds the only copy of the session ID
 * itself, so a copy of the database cannot be used to act as an operator. */
export function sessionKey(sessionId: string): string {
  return createHash('sha256').update(sessionId).digest('hex');
}
