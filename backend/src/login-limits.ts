import { isIPv6 } from 'node:net';

// Slows password guessing without ever locking an account: an operator who knows
// the password always gets in after a few seconds, even while someone is guessing.
const FREE_FAILURES = 5, FIRST_DELAY_MS = 500, MAX_DELAY_MS = 5000, FORGET_MS = 15 * 60_000;
const BUSY_FAILURES_A_MINUTE = 60, BUSY_DELAY_MS = 1000;
// Waiting costs only a timer (pw.ts checks two passwords at a time), so there are many places.
const MAX_WAITING = 200, MAX_WAITING_PER_ADDRESS = 8, MAX_NAMES = 500;

/** One home or phone connection has a whole IPv6 /64, so it counts as one address. */
export function addressGroup(address: string): string {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!isIPv6(plain)) return plain;
  const [head, tail] = plain.toLowerCase().split('%')[0].split('::'), start = head ? head.split(':') : [], end = tail ? tail.split(':') : [];
  const words = tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end];
  return `${words.slice(0, 4).map(word => word.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

export class SignInBusyError extends Error {
  constructor() { super('Too many sign-in attempts at once. Wait a few seconds and try again.'); }
}

export function createLoginLimiter({ now = Date.now, wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)), places = MAX_WAITING } = {}) {
  const names = new Map<string, { count: number; at: number }>();
  // Attempts waiting or being checked, by address. Each can be sent away while it waits.
  type Place = { leave: () => void; group: Set<Place> };
  const addresses = new Map<string, Set<Place>>(), everyone = new Set<Place>();
  let recent: number[] = [];

  /** Runs one password check. `check` resolves to a falsy value when it is wrong. */
  return async function limited<T>(username: string, from: string, check: () => Promise<T>): Promise<T> {
    const address = addressGroup(from), own = addresses.get(address) ?? new Set<Place>();
    if (own.size >= MAX_WAITING_PER_ADDRESS) throw new SignInBusyError();
    if (everyone.size >= places) {
      // Many addresses guessing together must not shut anyone out: the busiest
      // address gives up a place, or the attempt that has waited longest does.
      const busiest = [...addresses.values()].reduce((most, set) => set.size > most.size ? set : most, own);
      const [oldest] = busiest.size > own.size + 1 ? busiest : everyone;
      oldest.group.delete(oldest); everyone.delete(oldest); oldest.leave();
    }
    const at = now(), name = username.toLowerCase().slice(0, 254), previous = names.get(name);
    const failures = previous && at - previous.at < FORGET_MS ? previous.count : 0;
    recent = recent.filter(time => at - time < 60_000);
    const delay = Math.max(
      failures < FREE_FAILURES ? 0 : Math.min(FIRST_DELAY_MS * 2 ** (failures - FREE_FAILURES), MAX_DELAY_MS),
      recent.length < BUSY_FAILURES_A_MINUTE ? 0 : BUSY_DELAY_MS);
    // Counted before the answer is known, so guesses sent together also slow down.
    // Re-inserting keeps the map ordered by age for the clean-up below.
    names.delete(name); names.set(name, { count: failures + 1, at }); recent.push(at);
    for (const [key, entry] of names) { if (names.size <= MAX_NAMES && at - entry.at < FORGET_MS) break; names.delete(key); }
    let leave = () => {};
    const sentAway = new Promise<never>((_resolve, reject) => { leave = () => reject(new SignInBusyError()); });
    sentAway.catch(() => {});
    const place: Place = { leave, group: own }; own.add(place); everyone.add(place); addresses.set(address, own);
    try {
      if (delay) await Promise.race([wait(delay), sentAway]);
      const result = await check();
      if (result) { names.delete(name); const index = recent.indexOf(at); if (index >= 0) recent.splice(index, 1); }
      return result;
    } finally {
      own.delete(place); everyone.delete(place);
      if (!own.size && addresses.get(address) === own) addresses.delete(address);
    }
  };
}

/** Shared by every place that checks a local password. */
export const limitedPasswordCheck = createLoginLimiter();
