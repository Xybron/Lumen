import assert from 'node:assert/strict';
import { request as ask } from 'node:http';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RelayFrame, RemotePipe, acceptAsStation, connectAsPhone, createLinkSecret, createStationKey, decodeRelayFrame, decodeRemoteLink,
  encodeRelayFrame, encodeRemoteLink, openStationKey, signRelayChallenge, toBase64Url,
} from '../../shared/remote-link.js';
import { testTempDir, testTempDirSync } from '../../scripts/test-temp.mjs';
import { build } from '../scripts/build.mjs';

// The real Worker in Cloudflare's own runtime, on this computer. Before wrangler loads: no update check, no
// statistics, no question about where we are, and its own log goes with the tests. Nothing leaves the computer.
const logs = testTempDirSync('lumen-relay-logs-');
Object.assign(process.env, {
  CLOUDFLARE_CF_FETCH_ENABLED: 'false', CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false', WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_SEND_ERROR_REPORTS: 'false', WRANGLER_LOG_PATH: logs,
});
const { createTestHarness, experimental_readRawConfig } = await import('wrangler');
export const root = fileURLToPath(new URL('../', import.meta.url));
export const { rawConfig: config } = experimental_readRawConfig({ config: path.join(root, 'wrangler.jsonc') });

/** What the relay asks other servers arrives here instead. A test puts its own answer in. */
export const outside = { asked: /** @type {any[]} */ ([]), answer: /** @type {(request: Request) => Response | Promise<Response>} */ (() => { throw new Error('Nothing may leave this computer.'); }) };
globalThis.fetch = async (input, init) => {
  const request = new Request(input, /** @type {any} */ (init)), body = request.method === 'POST' ? await request.clone().text() : '';
  outside.asked.push({ url: request.url, method: request.method, headers: Object.fromEntries(request.headers), body });
  return outside.answer(request);
};

/** Everything the tests made that must never be in a log line. */
export const secrets = new Set();
const secret = value => { secrets.add(value); return value; };

const encoder = new TextEncoder();
export const wait = ms => new Promise(done => setTimeout(done, ms));
export const bytes = value => encoder.encode(value);
/** What a request says that wants to become a socket. */
const upgrading = { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' };
/** An address a station could have. Nobody has it. */
export const anyRoute = async () => secret((await openStationKey(await createStationKey())).route);

/** Lumen's cloud, as far as the relay knows it. */
export async function createCloud() {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const sign = async value => toBase64Url(new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, encoder.encode(value))));
  return {
    publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), sign,
    async pass(route, { seconds = 6 * 3600, ...change } = {}) {
      const iat = Math.floor(Date.now() / 1000), payload = toBase64Url(encoder.encode(JSON.stringify({ v: 1, route, iat, exp: iat + seconds, ...change })));
      return secret(`${payload}.${await sign(payload)}`);
    },
  };
}

/** What a build of the phone page looks like, with things that must not be published. */
export async function writePage(folder, files = {}) {
  for (const [name, content] of Object.entries({
    'index.html': '<!doctype html><title>Lumen</title><link rel="stylesheet" href="/assets/index-1a2b.css"><script src="/check.js"></script><script type="module" src="/assets/index-1a2b.js"></script><div id="app"></div>',
    'check.js': 'var ok = 1;', 'assets/index-1a2b.js': 'document.title = "Ready";', 'assets/index-1a2b.css': 'body { color: red }', ...files,
  })) if (content !== null) { await mkdir(path.dirname(path.join(folder, name)), { recursive: true }); await writeFile(path.join(folder, name), content); }
}

/** Starts the relay with its real settings. `main` can be a version of it that only has shorter times, and
 * `limits` other numbers for its rate limits. One that belongs to a single `test` also stops when that test fails, or the
 * whole run would wait for it. */
export async function startRelay({ vars = {}, secrets = {}, limits = {}, main = 'src/index.js', test = undefined } = {}) {
  const folder = await testTempDir('lumen-relay-test-'), cloud = await createCloud();
  await writePage(path.join(folder, 'page')); await build({ origin: 'https://remote.lumenlive.app', from: path.join(folder, 'page'), to: path.join(folder, 'dist') });
  await writeFile(path.join(folder, 'wrangler.json'), JSON.stringify({
    ...config, $schema: undefined, main: path.join(root, main), assets: { ...config.assets, directory: path.join(folder, 'dist') },
    ratelimits: config.ratelimits.map(entry => ({ ...entry, simple: { ...entry.simple, limit: limits[entry.name] ?? entry.simple.limit } })), tail_consumers: [{ service: 'watch' }],
  }));
  await writeFile(path.join(folder, 'watch.json'), JSON.stringify({ name: 'watch', main: path.join(root, 'test/worker/watch.js'), compatibility_date: config.compatibility_date }));
  const harness = createTestHarness({ root: folder, workers: [{ configPath: 'wrangler.json', vars: { PASS_KEYS: cloud.publicKey, ...vars }, secrets }, { configPath: 'watch.json' }] });
  let stopped; const stop = () => stopped ??= harness.close().then(() => rm(folder, { recursive: true, force: true })); test?.after(stop);
  const { url } = await harness.listen();
  let caller = 0;
  return {
    harness, cloud, url, origin: url.origin, host: url.host,
    /** Every caller has its own address, or the tests would share one limit. */
    address: () => `198.51.${++caller >> 8}.${caller & 255}`,
    /** A plain request, also one that asks for a socket and is refused. */
    request(target, { method = 'GET', headers = {}, body } = {}) {
      return new Promise((resolve, reject) => {
        const sent = ask({ host: url.hostname, port: url.port, path: target, method, headers }, answer => {
          const parts = []; answer.on('data', part => parts.push(part)); answer.on('end', () => resolve({ status: answer.statusCode, headers: answer.headers, body: Buffer.concat(parts).toString() }));
        });
        sent.on('upgrade', (answer, socket) => { socket.destroy(); resolve({ status: answer.statusCode, headers: answer.headers, body: '' }); });
        sent.on('error', reject); sent.end(body);
      });
    },
    upgrade(target, headers = {}) {
      return this.request(target, { headers: { ...upgrading, 'CF-Connecting-IP': this.address(), ...headers } });
    },
    /** A phone without a WebSocket library, for what none of them would do, or a station when it has a pass. `early` gets its
     * bare connection at once, `open` when the relay has answered. Resolves when the connection is over. */
    bare(route, { pass = '', early = _socket => {}, open = _socket => {} }) {
      return new Promise(done => {
        const headers = { ...upgrading, 'CF-Connecting-IP': this.address(), ...pass ? { Authorization: `Bearer ${pass}` } : { Origin: this.origin } };
        const sent = ask({ host: url.hostname, port: url.port, path: `/v1/${pass ? 'station' : 'phone'}/${route}`, headers, agent: false });
        sent.on('error', () => {}); sent.on('socket', socket => { socket.on('error', () => {}); socket.once('close', done); socket.once('connect', () => early(socket)); });
        // What came with the answer belongs to the connection too.
        sent.on('upgrade', (_answer, socket, first) => { if (first.length) socket.unshift(first); socket.resume(); open(socket); }); sent.end();
      });
    },
    /** A phone whose network is gone after so many ms, without a goodbye. */
    breakOff(route, ms) { return this.bare(route, { early: socket => setTimeout(() => socket.resetAndDestroy(), ms) }); },
    evict: (route, webSockets) => harness.getWorker().evictDurableObject('STATION', { name: route, webSockets }),
    /** The relay has nothing to say while everything works, so any line it logged is a mistake. What nobody caught
     * comes a moment later. */
    async close() {
      await wait(200); const logs = harness.getLogs(); await stop();
      assert.deepEqual(logs, []);
    },
  };
}
/** @typedef {Awaited<ReturnType<typeof startRelay>>} Relay */

/** A socket that remembers what it heard, so a test can ask for it before or after it came. */
export class Wire {
  texts = []; frames = []; pongs = 0; onframe = null; ontext = null; ended = null; #asks = new Set(); #pings; #pinged = 0;
  constructor(url, headers) {
    this.ws = new WebSocket(url, /** @type {any} */ ({ headers })); this.ws.binaryType = 'arraybuffer';
    this.opened = new Promise((resolve, reject) => { this.ws.addEventListener('open', () => resolve(this)); this.ws.addEventListener('error', () => reject(new Error('The socket did not open.'))); });
    this.opened.catch(() => {});
    this.over = new Promise(resolve => this.ws.addEventListener('close', ({ code, reason }) => { this.ended = { code, reason }; resolve(this.ended); this.look(); }));
    this.ws.addEventListener('message', ({ data }) => {
      if (data === 'pong') this.pongs++;
      else if (typeof data !== 'string') { const frame = new Uint8Array(data); this.frames.push(frame); this.onframe?.(frame); }
      else { let said; try { said = JSON.parse(data); } catch { said = data; } this.texts.push(said); this.ontext?.(said); }
      this.look();
    });
  }
  /** Decrypting takes a moment, so whoever does it says when there is something new. */
  look() { for (const look of this.#asks) look(); }
  /** Resolves as soon as `find` returns something. The limit is only for what never comes, so a busy computer doesn't reach it. */
  until(find, what = 'message', ms = 30_000) {
    return new Promise((resolve, reject) => {
      const look = () => { const found = find(this); if (!found) return false; clearTimeout(timer); this.#asks.delete(look); resolve(found); return true; };
      const timer = setTimeout(() => { this.#asks.delete(look); reject(new Error(`No ${what} came. Heard: ${JSON.stringify(this.texts)}, ${this.frames.length} frames, ended: ${JSON.stringify(this.ended)}`)); }, ms);
      this.#asks.add(look); look();
    });
  }
  /** How it ended. */
  get closed() { return this.until(({ ended }) => ended, 'end'); }
  /** The nth text with this t. */
  hear(t, nth = 1) { return this.until(({ texts }) => texts.filter(said => said?.t === t)[nth - 1], `"${t}"`); }
  /** What every real page and station does. Cloudflare answers. */
  pinging(ms) { clearInterval(this.#pings); this.send('ping'); this.#pings = setInterval(() => this.send('ping'), ms); this.over.then(() => clearInterval(this.#pings)); return this; }
  /** Its network is gone: nothing more arrives from it, and nobody is told. Resolves when the relay has heard the last of it. */
  async mute() { clearInterval(this.#pings); this.ontext = this.onframe = null; await this.until(({ pongs, ended }) => ended || pongs >= this.#pinged, 'pong'); }
  send(data) { if (data === 'ping') this.#pinged++; this.ws.send(typeof data === 'string' || data instanceof Uint8Array ? data : JSON.stringify(data)); }
  close(code = 1000) { this.ws.close(code); return this.closed; }
}

/** The station's side, with the real key, frames and encryption. */
export class TestStation {
  /** Phones by number, in the order they came. */
  phones = new Map(); frames = []; channels = [];
  static async create(relay, options) { const saved = await createStationKey(); return new TestStation(relay, saved, await openStationKey(saved), options); }
  /** `alive` pings and answers the relay's ping. `greets` makes the private connection; without it a phone can send anything. */
  constructor(relay, saved, key, { boot = 'start-1', alive = true, greets = true, seconds = undefined } = {}) { Object.assign(this, { relay, saved, key, boot, alive, greets, seconds }); this.route = secret(key.route); }
  /** The same computer again, or another one with its key. */
  again(options = {}) { return new TestStation(this.relay, this.saved, this.key, { boot: this.boot, greets: this.greets, ...options }); }
  async open(headers = {}) {
    this.wire = new Wire(`ws://${this.relay.host}/v1/station/${this.route}`, { Authorization: `Bearer ${await this.relay.cloud.pass(this.route, { seconds: this.seconds })}`, 'CF-Connecting-IP': this.relay.address(), ...headers });
    this.wire.ontext = said => { if (said === 'ping' && this.alive) this.wire.send('pong'); };
    this.wire.onframe = frame => this.#frame(decodeRelayFrame(frame));
    this.wire.over.then(() => { for (const { pipe } of this.phones.values()) pipe.ended('closed'); });
    await this.wire.opened; if (this.alive) this.wire.pinging(5000); else this.wire.send('ping');
  }
  async prove({ host = this.relay.host, key = this.key, publicKey = this.saved.publicKey, boot = this.boot } = {}) {
    const { nonce } = await this.wire.hear('challenge');
    this.wire.send({ t: 'proof', publicKey, signature: await signRelayChallenge(key, host, nonce), boot });
  }
  /** Connected and proven. */
  async connect() { await this.open(); await this.prove(); this.ready = await this.wire.hear('ready'); return this; }
  #frame({ kind, phone, payload }) {
    this.frames.push({ kind, phone, payload });
    if (kind === RelayFrame.OPEN) this.#meet(phone);
    else if (!this.greets) return;
    else if (kind === RelayFrame.DATA) this.phones.get(phone)?.pipe.received(payload);
    else this.phones.get(phone)?.pipe.ended('closed');
  }
  #meet(n) {
    const pipe = new RemotePipe({ send: data => this.wire.send(encodeRelayFrame(RelayFrame.DATA, n, data)), close: () => this.wire.send(encodeRelayFrame(RelayFrame.CLOSE, n)) });
    const channel = !this.greets ? Promise.resolve(null) : acceptAsStation(pipe, { key: this.key }).then(secure => { const heard = []; secure.listen(value => { heard.push(value); if (value.echo) secure.send({ echoed: value.echo }); this.wire.look(); }); return Object.assign(secure, { heard }); });
    channel.catch(() => {});
    this.phones.set(n, { n, pipe, channel, admit: () => this.wire.send({ t: 'in', phone: n }) });
  }
  /** The nth phone that came. */
  async phone(nth = 1) { await this.wire.until(() => this.phones.size >= nth, `phone ${nth}`); return [...this.phones.values()][nth - 1]; }
  /** What a phone sent, still sealed. */
  got(n) { return this.frames.filter(({ kind, phone }) => kind === RelayFrame.DATA && phone === n).map(({ payload }) => payload); }
  sawClosed(n) { return this.wire.until(() => this.frames.some(({ kind, phone }) => kind === RelayFrame.CLOSE && phone === n), `CLOSE for a phone`); }
  close() { return this.wire.close(); }
}

/** The relay counts from one full minute to the next. A run that a new minute began in proves nothing, so it runs again. */
export async function withinOneMinute(run) {
  for (;;) { const minute = Math.floor(Date.now() / 60_000), result = await run(); if (Math.floor(Date.now() / 60_000) === minute) return result; }
}

/** A phone without encryption, for everything that is only about the relay. It pings at once, because Cloudflare's
 * runtime takes ten seconds to end a closed connection that never said anything. */
export async function openPhone(relay, route, headers = {}) {
  const wire = new Wire(`ws://${relay.host}/v1/phone/${route}`, { Origin: relay.origin, 'CF-Connecting-IP': relay.address(), ...headers });
  await wire.opened; return wire.pinging(20_000);
}
/** A phone's page: opens the link, waits for the station and makes the private connection. */
export async function joinPhone(relay, station, { wire } = {}) {
  const link = decodeRemoteLink(encodeRemoteLink({ station: station.key.id, secret: createLinkSecret() })), phone = wire ?? await openPhone(relay, link.route);
  await phone.until(({ texts }) => texts.findLast(said => said?.t === 'station')?.on, 'station');
  const pipe = new RemotePipe({ send: data => phone.send(data), close: () => phone.close() }), heard = [];
  phone.onframe = frame => pipe.received(frame);
  phone.over.then(() => pipe.ended('closed'));
  const channel = await connectAsPhone(pipe, { station: link.station });
  channel.listen(value => { heard.push(value); phone.look(); });
  return { wire: phone, channel, heard, async echo(value) { const at = heard.length; await channel.send({ echo: value }); await phone.until(() => heard.length > at, 'echo'); return heard.at(-1).echoed; } };
}
