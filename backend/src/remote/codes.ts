import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

// Codes that show an email address belongs to whoever typed it. Kept in memory, and only as a hash. An address
// that isn't on the list gets one too, which is never sent: nobody can find out here who was chosen.

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const LASTS_MS = 10 * MINUTE, TRIES = 5;
/** Emails to one address, whichever link they are for. */
const PAUSE_MS = MINUTE, AN_HOUR = 5, A_DAY = 10;
/** Addresses nobody chose that are remembered. Anyone with a link can type as many as they like. */
const STRANGERS = 1000;

/** One plain address, by the rules Lumen's cloud has as well. Null for anything else. */
export function remoteAddress(typed: string): string | null {
  const address = typed.trim().toLowerCase();
  return address.length <= 254 && /^(?=.{1,64}@)[a-z0-9_'+-]+(?:\.[a-z0-9_'+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(address) ? address : null;
}

interface Code { hash: Buffer; salt: Buffer; until: number; tries: number }
const hashOf = (code: string, salt: Buffer) => createHash('sha256').update(salt).update(code).digest();

export class JoinCodes {
  /** By link and address, so that it works in whichever browser of theirs someone types it. */
  private readonly codes = new Map<string, Code>();
  private readonly sent = new Map<string, { times: number[]; listed: boolean }>();
  constructor(private readonly clock: () => number) {}
  /** The code to send now. Null when it is too early for another one, and 'limit' when this address had too many. */
  make(link: string, address: string, listed: boolean): string | null | 'limit' {
    const now = this.clock(), times = (this.sent.get(address)?.times ?? []).filter(at => now - at < DAY);
    if (this.pause(address)) return null;
    if (times.length >= A_DAY || times.filter(at => now - at < HOUR).length >= AN_HOUR) return 'limit';
    this.sent.delete(address); this.sent.set(address, { times: [...times, now], listed });
    this.tidy(now);
    const code = String(randomInt(1_000_000)).padStart(6, '0'), salt = randomBytes(16);
    this.codes.set(`${link} ${address}`, { hash: hashOf(code, salt), salt, until: now + LASTS_MS, tries: TRIES });
    return code;
  }
  /** Milliseconds until another code may be asked for. */
  pause(address: string) { return Math.max(0, (this.sent.get(address)?.times.at(-1) ?? -Infinity) + PAUSE_MS - this.clock()); }
  /** There is a code that can still be typed. */
  waits(link: string, address: string) { return this.clock() < (this.codes.get(`${link} ${address}`)?.until ?? 0); }
  /** Used up by the right answer, or by five wrong ones. */
  try(link: string, address: string, typed: string, listed: boolean): 'right' | 'code' | 'expired' {
    const key = `${link} ${address}`, code = this.codes.get(key);
    if (!code || !this.waits(link, address)) return 'expired';
    const right = timingSafeEqual(hashOf(typed.replace(/\s/g, ''), code.salt), code.hash) && listed;
    if (right || --code.tries < 1) this.codes.delete(key);
    return right ? 'right' : code.tries < 1 ? 'expired' : 'code';
  }
  private tidy(now: number) {
    for (const [key, { until }] of this.codes) if (now >= until) this.codes.delete(key);
    for (const [address, { times }] of this.sent) if (now - times.at(-1)! >= DAY) this.sent.delete(address);
    const strangers = [...this.sent].filter(([, { listed }]) => !listed);
    for (const [address] of strangers.slice(0, Math.max(0, strangers.length - STRANGERS))) this.sent.delete(address);
  }
}
