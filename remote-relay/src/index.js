import { isRemoteRoute } from '../../shared/remote-link.js';
import { REMOTE_MESSAGES } from '../../shared/remote-control.js';
import { passEnds, passKeys } from './pass.js';

export { Station } from './station.js';
export { TurnBudget } from './turn.js';

// The public address of shared remote links. It serves the phone page, and it is where phones and
// stations meet. Every station has one object (station.js), and every call to an object costs money and
// can create one, so whatever can be turned away is turned away here.

const TICKET_BYTES = 1024, YEAR_AND_MORE = 34_560_000;
const TICKET_NAME = /^[A-Za-z0-9_-]{12}$/, TICKET = /^[A-Za-z0-9_-]{0,400}$/;
/** The files get theirs from dist/_headers, which Cloudflare doesn't apply to answers from here. */
const guarded = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};
/** @param {unknown} body @param {number} [status] @param {Record<string, string>} [headers] */
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { ...guarded, 'Content-Type': 'application/json', ...headers } });
/** @param {number} status @param {string} error @param {Record<string, string>} [headers] */
const refuse = (status, error, headers) => json({ error }, status, headers);

export default {
  /** @param {Request} request @param {RelayEnv} env */
  async fetch(request, env) {
    // An error that gets out is logged beside the address, and the address names the station.
    try { return await answer(request, env); }
    catch { return refuse(503, 'unavailable', { 'Retry-After': '2' }); }
  },
};

/** @param {Request} request @param {RelayEnv} env */
async function answer(request, env) {
  const url = new URL(request.url), [, version, kind, route, ...more] = url.pathname.split('/');
  if (version !== 'v1') return file(request, env);
  // Passes and tickets are secrets. Plain http is for tests on one's own computer.
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return refuse(403, 'https_only');
  if (kind === 'health' && route === undefined) return request.method === 'GET' ? json({ service: 'lumen-remote-relay', messages: REMOTE_MESSAGES }) : refuse(405, 'method', { Allow: 'GET' });
  if (kind === 'ticket' && route === undefined) return request.method === 'POST' ? ticket(request, url) : refuse(405, 'method', { Allow: 'POST' });
  if (kind !== 'station' && kind !== 'phone' || more.length || !isRemoteRoute(route)) return refuse(404, 'not_found');
  return meet(request, env, url, kind, route);
}

/** @param {Request} request @param {RelayEnv} env @param {URL} url @param {'station' | 'phone'} kind @param {string} route */
async function meet(request, env, url, kind, route) {
  const origin = request.headers.get('origin');
  // Browsers always say where a page came from. So no page can pose as a station, and only ours can be a phone.
  if (kind === 'station' ? origin !== null : origin !== url.origin) return refuse(403, 'origin');
  if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return refuse(426, 'websocket_only');
  // Without a key the relay would be open to everyone, so then it is closed.
  if (kind === 'station' && !passKeys(env.PASS_KEYS).length) return refuse(503, 'no_pass_keys');
  const until = kind === 'station' ? await passEnds(request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1], route, env.PASS_KEYS) : 0;
  if (kind === 'station' && !until) return refuse(401, 'pass');
  // The limit that matters is for one address at one route. If it were for the route alone, anyone with an old link could use it
  // up for the whole church, and any activated computer could do that to the station. The other two are wide: everyone in a church
  // shares one address, and so do many phones on a mobile network. A station with a good pass is never judged by its address alone.
  // One after the other, because a call that is refused must not use up a place in the next.
  const from = network(request.headers.get('cf-connecting-ip') ?? ''), here = `${kind}:${route}`;
  if (!await allows(env.ROUTE, `${here}:${from}`) || kind === 'phone' && !await allows(env.ADDRESS, from) || !await allows(env.ADDRESS, here)) return refuse(429, 'slow_down', { 'Retry-After': '30' });
  // A new request, so the object never sees an address, a cookie or a pass. It knows its route by its own name.
  const met = await env.STATION.getByName(route).fetch(new Request('https://station/', { headers: { Upgrade: 'websocket', 'lumen-kind': kind, 'lumen-host': url.host, 'lumen-until': String(until) } }));
  return met.status === 101 ? met : refuse(503, 'unavailable', { 'Retry-After': '2' });
}
/** The limits are against abuse. When one is out of order, a church must not be locked out by it.
 * @param {RelayEnv['ROUTE']} limiter @param {string} key */
const allows = async (limiter, key) => { try { return (await limiter.limit({ key })).success; } catch { return true; } };
/** The caller's address. One IPv6 connection has billions of them, all in the same /64. @param {string} address */
function network(address) {
  if (!address.includes(':')) return address;
  const [head, tail = []] = address.split('::').map(part => part.split(':').filter(Boolean));
  return [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail].slice(0, 4).join(':');
}

/** Keeps what the phone page sealed for itself in a cookie, because phones forget what a page stores.
 * Only a cookie from the server lasts longer than a week in Safari. Nothing is stored here.
 * @param {Request} request @param {URL} url */
async function ticket(request, url) {
  if (request.headers.get('origin') !== url.origin) return refuse(403, 'origin');
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return refuse(415, 'json_only');
  const text = await short(request.body, TICKET_BYTES);
  if (text === null) return refuse(413, 'too_big');
  let said;
  try { said = JSON.parse(text); } catch { return refuse(400, 'invalid'); }
  if (typeof said?.name !== 'string' || !TICKET_NAME.test(said.name) || typeof said.ticket !== 'string' || !TICKET.test(said.ticket)) return refuse(400, 'invalid');
  // Readable by the page, which has to open it.
  const cookie = `__Host-lumen-${said.name}=${said.ticket}; Path=/; Max-Age=${said.ticket ? YEAR_AND_MORE : 0}; Secure; SameSite=Strict`;
  return new Response(null, { status: 204, headers: { ...guarded, 'Set-Cookie': cookie } });
}
/** Null when it is longer. The rest is never read. @param {ReadableStream<Uint8Array> | null} body @param {number} most */
async function short(body, most) {
  const reader = body?.getReader(), decoder = new TextDecoder();
  let text = '', size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > most) { await reader.cancel(); return null; }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/** Files that exist are served before the Worker runs, so this is mostly for addresses that don't.
 * @param {Request} request @param {RelayEnv} env */
async function file(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405, 'method', { Allow: 'GET, HEAD' });
  const found = await env.ASSETS.fetch(request);
  if (found.status !== 404) return found;
  return new Response('Nothing is here. Open the link you were sent again.\n', { status: 404, headers: { ...guarded, 'Content-Type': 'text/plain; charset=utf-8' } });
}
