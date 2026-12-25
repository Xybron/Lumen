import { DurableObject } from 'cloudflare:workers';

// TURN carries the pictures when a phone and the station can't reach each other directly. It is the only
// part of the relay that costs money by the gigabyte, so its passwords are short-lived, belong to one
// page on a phone, are counted, and are taken back when that page is gone.

const API = 'https://rtc.live.cloudflare.com/v1/turn/keys', SECONDS = 6 * 3600, DAY = 86_400_000;
/** Finds a phone's own public address. Free, and needs no password. */
export const STUN = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] }];
/** One for speed, one that gets through almost any network. Browsers slow down when they get Cloudflare's full list.
 * They go out without the part after the question mark, because Safari refuses an address that has one. Browsers then take UDP
 * for turn: and TLS over TCP for turns:, so only addresses that mean exactly this may be in here. */
const WANTED = [/^(turn:[^?]+:3478)(?:\?transport=udp)?$/, /^(turns:[^?]+:443)(?:\?transport=tcp)?$/];

/** Off switch, budget for everyone and secrets are all needed. @param {RelayEnv} env */
export const turnReady = env => env.TURN === 'on' && !!env.TURN_KEY_ID && !!env.TURN_KEY_API_TOKEN;
/** A limit that can't be read is no permission. @param {string | undefined} value */
export const limitOf = value => /^\d{1,7}$/.test(value ?? '') ? Number(value) : 0;
/** Days are counted in UTC, the same for every church. @param {number} now */
export const dayOf = now => Math.floor(now / DAY);
/** @param {number} now */
export const nextDay = now => (dayOf(now) + 1) * DAY;

/** What `read` makes of Cloudflare's answer, or null when none came in time.
 * @template T @param {RelayEnv} env @param {string} path @param {unknown} body @param {(answer: Response) => Promise<T>} read @returns {Promise<T | null>} */
async function ask(env, path, body, read) {
  // Not AbortSignal.timeout(): its timer goes on after the answer and keeps the object awake.
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 5000);
  try {
    return await read(await fetch(`${API}/${env.TURN_KEY_ID}/credentials/${path}`, {
      method: 'POST', redirect: 'manual', signal: stop.signal,
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }));
  } catch { return null; }
  finally { clearTimeout(timer); }
}
/** One set of addresses with its own password, or null. `label` lets the owner see which station uses a lot.
 * @param {RelayEnv} env @param {string} label */
export function makeSet(env, label) {
  const until = Date.now() + SECONDS * 1000;
  return ask(env, 'generate-ice-servers', { ttl: SECONDS, customIdentifier: label }, async answer => {
    if (!answer.ok) { await answer.body?.cancel(); return null; }
    /** @type {any} */
    const said = await answer.json(), server = said?.iceServers?.find((/** @type {any} */ entry) => entry?.username && entry.credential);
    if (typeof server?.username !== 'string' || typeof server.credential !== 'string' || !Array.isArray(server.urls)) return null;
    /** @type {string[]} */
    const urls = WANTED.flatMap(wanted => server.urls.map((/** @type {unknown} */ url) => typeof url === 'string' && wanted.exec(url)?.[1]).find(Boolean) ?? []);
    return urls.length ? { username: server.username, until, turn: [{ urls, username: server.username, credential: server.credential }] } : null;
  });
}
/** True when the password no longer works. @param {RelayEnv} env @param {string} username */
export async function takeBack(env, username) {
  return await ask(env, `${encodeURIComponent(username)}/revoke`, undefined, async answer => { await answer.body?.cancel(); return answer.ok || answer.status === 404; }) ?? false;
}

/** One object for all stations together: the owner's budget for a day. It is awake for moments only, so
 * turning TURN off reaches it at once, while a station's object may run the older version for hours. */
export class TurnBudget extends DurableObject {
  /** Takes one set out of today's budget. False when there is none left. */
  take() {
    const day = dayOf(Date.now()), used = this.ctx.storage.kv.get('used'), count = used?.day === day ? used.count : 0;
    if (!turnReady(this.env) || count >= limitOf(this.env.TURN_TOTAL)) return false;
    this.ctx.storage.kv.put('used', { day, count: count + 1 });
    return true;
  }
}
