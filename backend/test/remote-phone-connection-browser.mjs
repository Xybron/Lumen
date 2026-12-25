// The phone page's connection, for real: Chrome and Safari's engine as phones, the real encryption, Studio's real half
// of a direct connection, and a station that answers what the test wants. The page's waits are a third of the real ones.
//   LUMEN_DATA_DIR=$(mktemp -d) node --import ./backend/node_modules/tsx/dist/loader.mjs backend/test/remote-phone-connection-browser.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright-core';
import { WebSocketServer } from 'ws';
import esbuild from '../../frontend/node_modules/esbuild/lib/main.js';
import { build, headersFor } from '../../remote-relay/scripts/build.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { acceptAsStation, createLinkSecret, createStationKey, encodeRemoteLink, openStationKey, RemotePipe, toBase64Url } from '../../shared/remote-link.js';
import { ENGINE_CONTEXT, engineArguments } from '../src/engine-browser.js';
import { createRemoteDirect } from '../src/remote/direct.js';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend'), temp = await testTempDir('remote-phone-');
const executablePath = process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const safari = process.env.LUMEN_WEBKIT_PATH ?? path.join(os.homedir(), 'Library/Caches/ms-playwright/webkit-2336/pw_run.sh');
const FACTOR = 3, wait = ms => new Promise(done => setTimeout(done, ms)), started = performance.now(), only = process.argv[2];
async function until(what, ready, ms = 10_000) {
  for (const end = Date.now() + ms; ;) { const value = await ready(); if (value) return value; if (Date.now() > end) throw new Error(`Still waiting for ${what}`); await wait(25); }
}

/** Something in the page that never ends would keep the whole test waiting without a word. */
const inTime = work => { let timer; return Promise.race([work, new Promise((_done, failed) => { timer = setTimeout(() => failed(new Error('It never came to an end')), 60_000); })]).finally(() => clearTimeout(timer)); };

// ── The page, and Studio's engine ───────────────────────────────────────────
const PAGE = `
import { watch } from 'vue';
import { createRemoteClient } from './client';
import { TIMES } from './times';
const shorter = value => Array.isArray(value) ? value.map(shorter) : value / ${FACTOR}, idle = new URLSearchParams(location.search).get('idle');
const times = Object.fromEntries(Object.entries(TIMES).map(([name, value]) => [name, shorter(value)]));
const client = window.client = createRemoteClient({ times: { ...times, ...idle && { idle: Number(idle) } } }), log = window.log = [];
document.getElementById('park').append(client.pictures.program, client.pictures.tiles);
watch(() => [client.stage.at, client.connection, client.path].join(' '), line => { log.push(line); }, { immediate: true, flush: 'sync' });
window.seen = () => { const { stage, title, me, sections, connection, path, inside, internet, level, asleep, pictures: { state, why, moving, blocked, nearby } } = client; return { stage, title, me, sections, connection, path, inside, internet, level, asleep, pictures: { state, why, moving, blocked, nearby } }; };
window.tap = async action => { const at = performance.now(), { later, ...first } = await client.act(action), ms = performance.now() - at; return { first, ms, later: later ? await later : null }; };`;
const ENGINE = `
import { RemotePeers } from './remote-peer';
const captures = new Map();
window.peers = new RemotePeers({ fps: () => 30, live: () => false, kept: () => null, scenes: () => 4,
  capture(output) { const [width, height, fps] = output === 'multiview' ? [640, 360, 7.5] : [640, 360, 15], canvas = Object.assign(document.createElement('canvas'), { width, height }), context = canvas.getContext('2d'); let frame = 0;
    const timer = setInterval(() => { context.fillStyle = 'hsl(' + frame * 5 + ' 60% 40%)'; context.fillRect(0, 0, width, height); context.fillStyle = '#fff'; context.font = '60px sans-serif'; context.fillText(String(frame++), 40, 120); }, 1000 / fps); captures.set(output, timer); return canvas.captureStream(fps); },
  release(output) { clearInterval(captures.get(output)); captures.delete(output); } });`;
const bundle = async (contents, folder) => (await esbuild.build({ stdin: { contents, resolveDir: path.join(frontend, 'src', folder), loader: 'ts' }, absWorkingDir: frontend, tsconfig: path.join(frontend, 'tsconfig.json'), bundle: true, write: false, platform: 'browser', format: 'esm', target: ['safari15.4', 'chrome93'], define: { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'false', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' } })).outputFiles[0].text;
/** Runs before the page's own scripts: what a test can't do in a browser without a person. */
const PERSON = () => {
  let hidden = false;
  Object.defineProperty(document, 'hidden', { get: () => hidden }); Object.defineProperty(document, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible' });
  const locks = window.locks = { asked: 0, held: [] };
  Object.defineProperty(navigator, 'wakeLock', { value: { async request() { const lock = { released: false, async release() { lock.released = true; locks.held = locks.held.filter(held => held !== lock); } }; locks.asked++; locks.held.push(lock); return lock; } } });
  const Real = window.WebSocket; window.dials = 0; window.WebSocket = class extends Real { constructor(...all) { window.dials++; super(...all); } };
  window.hide = on => { hidden = on; if (on) for (const lock of locks.held) lock.release(); document.dispatchEvent(new Event('visibilitychange')); };
};

// ── The station ─────────────────────────────────────────────────────────────
/** What browsers may do with the page at its public address. */
const policy = host => /Content-Security-Policy: (.+)/.exec(headersFor(`https://${host}`))[1];
const AREAS = ['scenes', 'scripture', 'audio'];
class Station {
  /** Who gets in: open, name, ask, people, or a refusal. `down`: the internet. `deaf`: taps get no answer. `slow`: how long every
   * message takes, on every connection. */
  door = 'open'; down = false; deaf = false; slow = 0; engine = false; known = new Map(); hellos = []; heard = []; ran = []; asked = 0; sockets = new Set(); connections = new Set(); opened = 0; hang = 0; called = new Map(); ignored = 0;
  constructor(key, direct) { this.key = key; this.direct = direct; this.link = { station: key.id, secret: createLinkSecret() }; this.begin(); }
  get hash() { return `#${encodeRemoteLink(this.link)}`; }
  get clock() { return Math.round(performance.now() + this.base); }
  /** Lumen starts: another clock, other versions, and nobody is in. */
  begin() {
    this.base = 1e6 + Math.random() * 1e8; this.start = toBase64Url(randomBytes(6)); this.count = 0; this.visits = new Map(); this.sections = new Map();
    this.say({ link: { name: 'Sunday team', station: 'Grace Church', areas: AREAS, endsAt: null }, ready: { ok: true }, engine: this.studio, program: { sceneId: 'a', name: 'Camera', run: 'r0' }, 'hold:scenes': null });
  }
  get studio() { return { state: this.engine ? 'on' : 'off', recording: false, streaming: false, rest: null }; }
  say(news) { for (const [name, d] of Object.entries(news)) this.sections.set(name, { v: `${this.start}.${++this.count}`, d }); for (const visit of this.visits.values()) this.push(visit); }
  push({ carrier: to }, always = false) {
    if (!to) return;
    const set = Object.fromEntries([...this.sections].filter(([name, { v }]) => to.known[name] !== v)), drop = Object.keys(to.known).filter(name => !this.sections.has(name));
    for (const name of drop) delete to.known[name]; for (const [name, { v }] of Object.entries(set)) to.known[name] = v;
    if (always || drop.length || Object.keys(set).length) to.send({ t: 'state', n: ++to.n, set, drop });
  }
  /** Every message on this path from now on: `frozen` loses it, `held` keeps it until release(), `delay` for a while, `twice` repeats
   * one. Later connections are fine. */
  trouble(where, kind) { for (const { path: at, switches } of this.connections) if (at === where) Object.assign(switches, kind); }
  release(where) { for (const { path: at, switches } of this.connections) if (at === where) { const { held } = switches; switches.held = null; for (const run of held) run(); } }
  /** One socket or data channel. The switches sit between it and the station. */
  accept(outer, at, switches = {}) {
    switches.delay ??= this.slow;
    const through = run => { if (switches.frozen) return; if (switches.held) { switches.held.push(run); return; } const go = () => { run(); if (switches.twice) { switches.twice = false; run(); } }; if (switches.delay) setTimeout(go, switches.delay); else go(); };
    const pipe = new RemotePipe({ send: bytes => through(() => outer.send(bytes)), close: reason => outer.close(reason) });
    const connection = { path: at, switches, known: {}, n: 0, visit: null, close: () => pipe.close(), send: () => {} }; this.connections.add(connection);
    outer.read(bytes => through(() => pipe.received(bytes)), reason => pipe.ended(reason));
    acceptAsStation(pipe, { key: this.key, timeoutMs: 5000 }).then(channel => {
      connection.send = message => { void channel.send(message); }; connection.close = () => channel.close();
      channel.listen(message => this.hear(connection, message), () => { this.connections.delete(connection); const { visit } = connection; if (visit?.carrier === connection) visit.carrier = null; if (visit?.paths[at] === connection) { delete visit.paths[at]; if (at === 'direct') this.off(visit, 'error'); } });
    }, () => this.connections.delete(connection));
  }
  hear(connection, message) {
    this.heard.push({ path: connection.path, ...message });
    const { visit } = connection, { t } = message;
    if (t === 'hello') { this.hellos.push({ path: connection.path, ...message }); connection.hello = message; this.greet(connection); return; }
    if (!visit) { if (t !== 'ping') this.answer(connection, message); return; }
    if (t === 'ping') connection.send({ t: 'pong', at: message.at, clock: this.clock });
    else if (t === 'use') { if (message.n >= visit.used) this.use(connection, message); }
    else if (t === 'view') { if (message.n >= visit.viewed) { visit.viewed = message.n; visit.view = message; visit.peer?.show({ program: message.visible && message.pictures.program, scenes: message.visible && message.pictures.scenes }); } }
    else if (t === 'do') {
      if (!visit.taps.has(message.id)) { visit.taps.set(message.id, Math.abs(this.clock - message.at) > 5000 / FACTOR ? { ok: false, why: 'late', message: '' } : { ok: true }); if (visit.taps.get(message.id).ok) this.ran.push(message.action); }
      if (!this.deaf) connection.send({ t: 'done', id: message.id, ...visit.taps.get(message.id) });
    } else if (t === 'ask') { this.asked++; connection.send({ t: 'answer', id: message.id, ok: true, value: [{ id: 'kjv', name: 'KJV' }] }); }
    else if (t === 'leave') { this.known.delete(visit.token); this.visits.delete(visit.key); for (const each of Object.values(visit.paths)) each.close(); }
    else if (t.startsWith('rtc-')) this.direction(connection, visit, message);
  }
  greet(connection) {
    const { hello } = connection, { door } = this, wait = more => connection.send({ t: 'wait', link: 'Sunday team', station: 'Grace Church', ...more });
    if (hello.secret !== toBase64Url(this.link.secret)) connection.send({ t: 'refused', reason: 'ended', again: null });
    else if (door === 'open' || this.known.get(hello.token)?.in) this.welcome(connection);
    else if (typeof door === 'object') connection.send({ t: 'refused', ...door });
    else if (door === 'people') { const asking = this.known.get(hello.token); wait(asking?.desk ? { for: 'approval', number: 57 } : asking ? { for: 'code', address: asking.address, resend: 60_000 } : { for: 'email' }); }
    else if (!hello.name) wait({ for: 'name' });
    else if (door === 'ask') { connection.waits = true; wait({ for: 'approval', number: 42 }); }
    else this.welcome(connection);
  }
  answer(connection, message) {
    const { hello } = connection, { token } = hello;
    if (message.t === 'name') hello.name = message.name;
    if (message.t === 'email') this.known.set(token, { address: message.address });
    if (message.t === 'desk') this.known.get(token).desk = true;
    if (message.t === 'code') { if (message.code !== '123456') { connection.send({ t: 'wait', for: 'code', link: 'Sunday team', station: 'Grace Church', address: this.known.get(token).address, resend: 0, problem: 'code' }); return; } this.known.get(token).in = true; }
    this.greet(connection);
  }
  allow() { for (const connection of this.connections) if (connection.waits) this.welcome(connection); }
  welcome(connection) {
    const { hello, path: at } = connection, key = `${hello.token} ${hello.page}`; connection.waits = false; this.known.set(hello.token, { in: true });
    const visit = this.visits.get(key) ?? { key, token: hello.token, paths: {}, taps: new Map(), used: 0, viewed: 0 };
    this.visits.set(key, visit); visit.paths[at]?.close(); visit.paths[at] = connection; connection.visit = visit;
    connection.send({ t: 'welcome', v: 1, clock: this.clock, phone: { id: 'phone-1', name: hello.name ? `${hello.name} 2` : 'Phone' }, features: [] });
    if (hello.have) this.use(connection, hello);
  }
  use(connection, { n, have }) { const { visit } = connection; visit.used = n; visit.carrier = connection; connection.known = { ...have }; this.push(visit, true); }
  tell(visit, said) { (visit.paths.internet ?? visit.paths.local ?? visit.paths.direct)?.send(said); }
  off(visit, why) { const { peer, n } = visit; if (peer) { visit.peer = null; this.tell(visit, { t: 'rtc-off', n, why }); peer.close(); } }
  /** The real one listens to calls for a connection only every 2 seconds, for all pages of a phone together, and says nothing about the others. */
  listens({ token }) { const now = performance.now(), listens = now - (this.called.get(token) ?? -Infinity) >= 2000 / FACTOR; if (listens) this.called.set(token, now); else this.ignored++; return listens; }
  direction(connection, visit, message) {
    const { n, t } = message, tell = said => this.tell(visit, said);
    if (t === 'rtc-start') {
      if (!this.listens(visit)) return; visit.peer?.close(); visit.n = n; visit.via = message.via; if (this.engine === 'silent') { visit.peer = null; return; }
      visit.peer = this.direct.open({ tiles: true, pictures: { program: true, scenes: !!visit.view?.pictures.scenes }, via: message.via, ice: [], onoffer: ({ full, ...offer }) => tell({ t: 'rtc-offer', n, ice: [], ...offer, ...full && { full } }), oncandidate: candidate => tell({ t: 'rtc-ice', n, candidate }), onpipe: pipe => this.accept(pipe, 'direct'), onend: why => this.off(visit, why) });
    } else if (n !== visit.n || !visit.peer) return;
    else if (t === 'rtc-answer') visit.peer.answer(message.u, message.sdp); else if (t === 'rtc-ice') visit.peer.candidate(message.candidate); else if (t === 'rtc-restart') { if (this.listens(visit)) visit.peer.restart(); } else if (t === 'rtc-end') { visit.peer.close(); visit.peer = null; }
  }
  bye(reason) { for (const visit of this.visits.values()) for (const each of Object.values(visit.paths)) each.send({ t: 'bye', reason }); this.visits.clear(); this.known.clear(); }
  /** The internet, or the way to the relay, goes away. */
  cut() { this.down = true; for (const socket of this.sockets) socket.terminate(); }

  async serve(tls, files) {
    const wss = new WebSocketServer({ noServer: true }), server = this.server = https.createServer(tls, (req, res) => {
      const { pathname } = new URL(req.url, 'https://x'); if (this.down) { req.socket.destroy(); return; }
      if (req.method === 'POST') { let body = ''; req.on('data', part => { body += part; }).on('end', () => { const { name, ticket } = JSON.parse(body); res.writeHead(204, { 'Set-Cookie': `__Host-lumen-${name}=${ticket}; Path=/; Max-Age=${ticket ? 34_560_000 : 0}; Secure; SameSite=Strict` }).end(); }); return; }
      const file = files(pathname); res.setHeader('Content-Security-Policy', policy(req.headers.host)); res.setHeader('Cache-Control', 'no-store');
      if (!file) { res.writeHead(404).end(); return; } res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(pathname)] ?? 'text/html'); res.end(file);
    });
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => {}); if (this.hang > 0) { this.hang--; return; }
      if (this.down || req.url !== `/v1/phone/${toBase64Url(this.link.station)}`) { socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, ws => {
        const switches = {}, local = !!this.local; let pipe = null; this.opened++; this.sockets.add(ws); ws.on('error', () => {});
        const come = () => { pipe = new RemotePipe({ send: bytes => { if (ws.readyState === 1) ws.send(bytes); }, close: () => ws.close(4002) }); ws.send(JSON.stringify({ t: 'station', on: true, ...local && { local } })); this.accept(pipe, local ? 'local' : 'internet', switches); };
        ws.on('message', (data, binary) => { if (binary) pipe?.received(new Uint8Array(data)); else if (!switches.frozen && !switches.held) ws.send('pong'); }); ws.on('close', () => { this.sockets.delete(ws); pipe?.ended('closed'); });
        ws.come = come; if (this.away) ws.send('{"t":"station","on":false}'); else come();
      });
    });
    await new Promise(done => server.listen(0, 'localhost', done)); return this;
  }
  get port() { return this.server.address().port; }
}

// ── A phone ─────────────────────────────────────────────────────────────────
const problems = [];
class Phone {
  static async open(browser, station, { search = '', before = [], hash = station.hash } = {}) {
    const made = await browser.newContext({ viewport: { width: 390, height: 700 }, ignoreHTTPSErrors: true }), page = await made.newPage(), phone = new Phone(); Object.assign(phone, { context: made, page, station });
    page.on('pageerror', error => problems.push(`${station.name}: ${error.message}`)); page.on('console', message => { if (/Content Security Policy|Vue warn/i.test(message.text())) problems.push(`${station.name}: ${message.text()}`); });
    for (const script of [PERSON, ...before]) await page.addInitScript(script);
    await page.goto(`https://localhost:${station.port}/${search}${hash}`); return phone;
  }
  do(run, ...args) { return this.page.evaluate(run, ...args); }
  seen() { return this.do(() => window.seen?.()).catch(() => null); }
  async until(what, test, ms) { let last; return until(what, async () => { last = await this.seen(); return last && test(last) ? last : null; }, ms).catch(async error => { throw new Error(`${error.message}\n${JSON.stringify(last)}\n${(await this.do(() => window.log)).join(' | ')}`); }); }
  at(stage) { return this.until(`the stage ${stage}`, ({ stage: { at } }) => at === stage); }
  on(ms) { return this.until('a working connection', ({ stage: { at }, connection, sections: { link } }) => at === 'in' && connection === 'on' && !!link, ms); }
  /** Pictures and taps over the direct connection. */
  direct(ms = 25_000) { return this.until('a direct connection with a picture', ({ path, connection, pictures }) => path === 'direct' && connection === 'on' && pictures.state === 'on' && pictures.moving.program, ms); }
  /** The phone does this and then sleeps for a minute, as far as anyone can tell. */
  async sleep(run = () => window.hide(true)) { await this.do(run); this.station.base += 60_000; await this.do(() => { const { now } = Date; Date.now = () => now.call(Date) + 60_000; window.log.length = 0; }); }
  tap(action = { do: 'take', scene: 'b', how: 'cut', saw: 'r0' }) { return this.do(action => window.tap(action), action); }
  close() { return this.context.close(); }
}
const FINE = { ok: true };

const SCENARIOS = {
  async 'a link that asks: a name, the person at the computer, and nothing at all the next time'(browser, station) {
    station.door = 'ask'; const phone = await Phone.open(browser, station), { title } = await phone.at('name'); assert.deepEqual(title, { link: 'Sunday team', station: 'Grace Church' });
    await phone.do(() => window.client.join('  Ruth ')); const { stage } = await phone.at('approval'); assert.equal(stage.number, 42);
    await phone.page.reload(); await phone.at('approval'); const [first] = station.hellos, again = station.hellos.at(-1);
    assert.equal(again.token, first.token, 'a reload is still the same phone'); assert.notEqual(again.page, first.page); assert.equal(again.name, 'Ruth'); assert.ok(!(await phone.do(() => window.log)).some(line => line.startsWith('name')), 'and isn’t asked again');
    station.allow(); const { me } = await phone.on(); assert.deepEqual(me, { id: 'phone-1', name: 'Ruth 2' }); station.door = 'people';
    await phone.page.reload(); await phone.on(); assert.deepEqual((await phone.do(() => window.log)).map(line => line.split(' ')[0]).filter((at, index, all) => at !== all[index - 1]), ['connecting', 'in']);
    await until('the ticket', async () => (await phone.do(() => document.cookie)).includes('__Host-lumen-')); await phone.do(() => localStorage.clear()); await phone.page.reload(); await phone.on();
    assert.equal(station.hellos.at(-1).token, first.token, 'the ticket brings back what the phone forgot'); assert.equal(station.hellos.at(-1).name, 'Ruth', 'as it was typed'); await phone.close();
  },
  async 'a link for chosen people: an address, a wrong code, the right one, and the computer instead'(browser, station) {
    station.door = 'people'; const phone = await Phone.open(browser, station); await phone.at('email'); await phone.do(() => window.client.email('Ruth', 'ruth@example.org'));
    const { stage } = await phone.at('code'); assert.equal(stage.address, 'ruth@example.org'); assert.ok(Math.abs(stage.resendAt - Date.now() - 60_000) < 2000);
    await phone.do(() => window.client.code('000000')); await phone.until('the wrong code', ({ stage: { problem, busy } }) => problem === 'code' && !busy); await phone.do(() => window.client.code('123456')); await phone.on(); await phone.close();
    const other = await Phone.open(browser, station); await other.at('email'); await other.do(() => window.client.email('Daniel', 'd@example.org')); await other.at('code'); await other.do(() => window.client.askComputer()); assert.equal((await other.at('approval')).stage.number, 57); await other.close();
  },
  async 'refusals: ask again, or be asked to wait a moment'(browser, station) {
    station.door = { reason: 'slow-down', again: 700 }; const phone = await Phone.open(browser, station), { stage } = await phone.at('refused'); assert.equal(stage.reason, 'slow-down'); assert.ok(stage.againAt > Date.now() - 700);
    station.door = 'open'; await phone.on(); assert.ok(station.heard.some(({ t }) => t === 'again'), 'the page asked by itself'); await phone.close();
    station.door = { reason: 'declined', again: 0 }; const other = await Phone.open(browser, station); assert.equal((await other.at('refused')).stage.reason, 'declined'); station.door = 'ask'; await wait(400); assert.equal((await other.seen()).stage.at, 'refused');
    await other.do(() => window.client.again()); await other.at('name'); await other.close();
  },
  async 'a link that ends, and is turned on again'(browser, station) {
    const phone = await Phone.open(browser, station); await phone.on(); station.door = { reason: 'ended', again: null }; station.bye('ended'); const { stage, sections } = await phone.at('refused'); assert.deepEqual([stage, sections], [{ at: 'refused', reason: 'ended', againAt: null }, {}]);
    const { length } = station.hellos; await wait(1500); assert.equal(station.hellos.length, length, 'nobody keeps knocking'); assert.equal(station.sockets.size, 0);
    await phone.do(() => { window.hide(true); window.hide(false); }); await until('a quiet question', () => station.hellos.length === length + 1); await wait(200); assert.equal((await phone.seen()).stage.reason, 'ended');
    station.door = 'open'; await phone.do(() => { window.hide(true); window.hide(false); }); await phone.on(); await phone.close();
  },
  async 'another computer behind the same address is no station, and nothing is forgotten'(browser, station) {
    const phone = await Phone.open(browser, station); await phone.on(); const kept = await phone.do(() => JSON.stringify(localStorage)), { key } = station; station.key = await openStationKey(await createStationKey());
    await phone.page.reload(); assert.deepEqual((await phone.at('refused')).stage, { at: 'refused', reason: 'ended', againAt: null }); assert.equal(await phone.do(() => JSON.stringify(localStorage)), kept); station.key = key; await phone.page.reload(); await phone.on(); await phone.close();
  },
  async 'a browser that stores nothing'(browser, station) {
    station.door = 'ask'; const refuse = () => { for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { get() { throw new DOMException('no', 'SecurityError'); } }); Object.defineProperty(document, 'cookie', { get: () => '', set() {} }); };
    const phone = await Phone.open(browser, station, { before: [refuse] }); await phone.at('name'); await phone.do(() => window.client.join('Ruth')); await phone.at('approval'); station.allow(); await phone.on(); assert.deepEqual((await phone.tap()).first, FINE); await phone.close();
  },
  async 'a tap whose answer is lost: nobody knows, and later the station says it'(browser, station) {
    const phone = await Phone.open(browser, station); await phone.on(); assert.deepEqual((await phone.tap()).first, FINE); station.deaf = true; const tapping = phone.tap(); await wait(2000); station.deaf = false;
    for (const each of station.connections) each.close(); const { first, ms, later } = await tapping; assert.equal(first.why, 'unknown'); assert.ok(ms > 5000 / FACTOR - 50 && ms < 5000 / FACTOR + 500, `${ms}`); assert.deepEqual(later, FINE); assert.equal(station.ran.length, 2, 'it ran once');
    const taps = station.heard.filter(({ t }) => t === 'do').map(({ id, at }) => `${id} ${at}`); assert.deepEqual([...new Set(taps)].length, 2); assert.ok(taps.length > 2); await phone.close();
  },
  async 'a socket that dies without a word, in the middle of a tap'(browser, station) {
    const phone = await Phone.open(browser, station); await phone.on(); station.trouble('internet', { frozen: true }); const { first, ms } = await phone.tap(); assert.deepEqual(first, FINE); assert.ok(ms < 1600, `${ms}`); assert.equal(station.ran.length, 1); assert.equal(station.hellos.length, 2);
    await phone.on(); station.trouble('internet', { delay: 350 }); assert.deepEqual((await phone.tap()).first, FINE); assert.equal(station.ran.length, 2); await phone.on();
    const { length } = station.hellos; station.trouble('internet', { twice: true }); await phone.do(() => window.client.look({ areas: ['scenes'], scenes: true })); await until('a new connection', () => station.hellos.length > length); await phone.on(); assert.deepEqual((await phone.tap()).first, FINE); assert.equal(station.ran.length, 3); await phone.close();
  },
  async 'a slow network: every tap arrives, and nobody throws a connection away for the next one'(browser, station) {
    // An answer takes a second and a half, and someone taps once a second.
    station.slow = 250; const phone = await Phone.open(browser, station); await phone.on(); assert.equal(station.opened, 1); await phone.do(() => { window.log.length = 0; });
    const outcomes = await phone.do(async () => { const taps = []; for (let n = 0; n < 12; n++) { taps.push(window.client.act({ do: 'take', scene: `s${n}`, how: 'cut', saw: 'r0' })); await new Promise(done => setTimeout(done, 330)); } return Promise.all(taps); });
    assert.deepEqual(outcomes, Array(12).fill(FINE)); assert.deepEqual(station.ran.map(({ scene }) => scene), outcomes.map((_outcome, n) => `s${n}`)); assert.deepEqual(await phone.do(() => window.log), [], 'the buttons were there all the time');
    assert.deepEqual([station.opened, station.hellos.length, station.sockets.size], [2, 1, 1], 'one more socket, which turned out to be no faster'); await phone.close();
  },
  async 'Lumen starts again'(browser, station) {
    const phone = await Phone.open(browser, station); await phone.on(); await phone.tap(); const old = station.start; station.begin(); station.say({ program: { sceneId: 'b', name: 'Scripture', run: 'r1' } }); for (const socket of station.sockets) socket.close(4001, 'left');
    await phone.until('the new state', ({ sections, connection }) => sections.program?.run === 'r1' && connection === 'on'); assert.ok(Object.values(station.hellos.at(-1).have).every(version => version.startsWith(old))); assert.deepEqual((await phone.tap()).first, FINE);
    assert.ok(!(await phone.do(() => window.log)).some(line => /reconnecting|lost/.test(line)), 'nobody noticed'); const { sections } = await phone.seen(); station.say({ 'hold:scenes': { phone: 'phone-2', name: 'Daniel' } }); await phone.until('the holder', ({ sections: now }) => now['hold:scenes']?.name === 'Daniel'); assert.equal(sections['hold:scenes'], null); await phone.close();
  },
  async 'the station is away, and the phone is offline'(browser, station) {
    station.away = true; const phone = await Phone.open(browser, station); assert.equal((await phone.at('away')).stage.who, 'station'); station.away = false; for (const socket of station.sockets) socket.come(); await phone.on();
    station.cut(); await phone.until('the break', ({ connection }) => connection === 'reconnecting'); assert.deepEqual((await phone.tap()).first.why, 'offline'); await phone.until('that it is lost', ({ connection }) => connection === 'lost'); assert.equal((await phone.seen()).internet, false); station.down = false; await phone.on(); assert.equal((await phone.seen()).internet, true); await phone.close();
    station.down = false; const other = await Phone.open(browser, station, { before: [() => { const Real = window.WebSocket; window.WebSocket = function (url) { return new Real(window.online ? url : url.replace('/v1/', '/nowhere/')); }; Object.assign(window.WebSocket, { OPEN: 1 }); }] });
    assert.equal((await other.at('away')).stage.who, 'phone'); await other.do(() => { window.online = true; window.client.retry(); }); await other.on(); await other.close();
  },
  async 'someone looks away and comes back'(browser, station) {
    const phone = await Phone.open(browser, station); await phone.on(); await phone.do(() => window.client.look({ areas: ['scenes'], scenes: true })); const views = () => station.heard.filter(({ t }) => t === 'view'), pings = () => station.heard.filter(({ t }) => t === 'ping').length;
    await until('the view', () => views().at(-1)?.areas.length === 1); assert.deepEqual((await phone.do(() => [window.locks.asked, window.locks.held.length])), [1, 1]); await phone.do(() => window.hide(true)); await until('hidden', () => views().at(-1).visible === false); assert.deepEqual(views().at(-1).pictures, { program: false, scenes: false });
    const before = pings(); await wait(1200); assert.equal(pings(), before); assert.equal((await phone.seen()).connection, 'quiet'); assert.equal((await phone.tap()).first.why, 'offline');
    await phone.do(() => window.hide(false)); await phone.on(); assert.deepEqual([views().at(-1).visible, views().at(-1).areas], [true, ['scenes']]); assert.deepEqual(await phone.do(() => [window.locks.asked, window.locks.held.length]), [2, 1]); assert.equal(station.hellos.length, 1, 'the connection was fine');
    await phone.do(() => window.hide(true)); station.trouble('internet', { frozen: true }); await phone.do(() => window.hide(false)); await phone.on(); assert.equal(station.hellos.length, 2, 'this one was dead');
    await phone.sleep(); station.trouble('internet', { frozen: true }); assert.equal(await phone.do(() => { const before = window.dials; window.hide(false); return window.dials - before; }), 1, 'after a minute nobody waits for an old connection'); await phone.on(); assert.deepEqual([station.hellos.length, station.opened], [3, 3]);
    assert.ok(!(await phone.do(() => window.log)).some(line => /reconnecting/.test(line)));
    const count = station.heard.length; await phone.sleep(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); }); await until('closed', () => !station.sockets.size); assert.equal(station.heard.length, count, 'nothing is said on the way out');
    await phone.do(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))); await phone.on(); assert.equal(Object.keys(station.hellos.at(-1).have).length, 5); assert.equal(station.opened, 4); assert.ok((await phone.do(() => window.log)).every(line => line.startsWith('in ')), 'what was on the screen stayed'); await phone.close();
  },
  async 'nobody touches it for an hour'(browser, station) {
    const phone = await Phone.open(browser, station, { search: '?idle=1500' }); await phone.on(); await phone.page.mouse.click(200, 300); await phone.until('sleep', ({ asleep }) => asleep, 4000); await until('the station to know', () => station.heard.filter(({ t }) => t === 'view').at(-1).visible === false);
    assert.equal(await phone.do(() => window.locks.held.length), 0); await phone.page.mouse.click(200, 300); assert.equal((await phone.seen()).asleep, true, 'only the cover wakes it'); await phone.do(() => window.client.wake()); assert.equal((await phone.on()).asleep, false); assert.equal(await phone.do(() => window.locks.held.length), 1); await phone.close();
  },
  async 'someone leaves, and a different link is opened in the same page'(browser, station) {
    station.door = 'name'; const phone = await Phone.open(browser, station); await phone.at('name'); await phone.do(() => window.client.join('Ruth')); await phone.on(); const [{ token }] = station.hellos; await phone.do(() => window.client.leave()); await phone.at('name'); assert.ok(station.heard.some(({ t }) => t === 'leave')); assert.equal(station.known.has(token), false);
    assert.notEqual(station.hellos.at(-1).token, token); assert.equal(station.hellos.at(-1).name, undefined); const { page } = station.hellos.at(-1); station.link = { ...station.link, secret: createLinkSecret() }; station.door = 'open';
    await phone.do(hash => { location.hash = hash; }, station.hash); await until('a new page', () => station.hellos.at(-1).page !== page); await phone.on(); await phone.do(() => { location.hash = '#cut-short'; }); await wait(300); await phone.on(); await phone.close();
    const none = await Phone.open(browser, station, { hash: '#cut-short' }); assert.deepEqual((await none.seen()).stage, { at: 'link', icon: false }); assert.equal((await none.tap()).first.why, 'offline'); await none.close();
  },
  async 'pictures and taps go straight to the computer, whatever happens to the internet'(browser, station) {
    station.engine = true; station.say({ engine: station.studio }); const phone = await Phone.open(browser, station);
    const first = await phone.direct(); assert.equal(first.inside, true); assert.equal(first.pictures.moving.tiles, false); await phone.do(() => window.client.look({ areas: ['scenes'], scenes: true })); await phone.until('the scenes', ({ pictures }) => pictures.moving.tiles);
    await until('the station to know it stays inside', () => station.heard.some(({ t, inside }) => t === 'rtc-path' && inside)); assert.deepEqual((await phone.tap()).first, FINE); assert.equal(station.heard.findLast(({ t }) => t === 'do').path, 'direct');
    await phone.do(() => { window.log.length = 0; }); station.cut(); await phone.until('that the internet is down', ({ internet }) => !internet); assert.deepEqual((await phone.tap()).first, FINE); const alone = await phone.seen(); assert.deepEqual([alone.connection, alone.path, alone.pictures.moving.program], ['on', 'direct', true]);
    station.down = false; await phone.until('the internet', ({ internet }) => internet); assert.deepEqual(await phone.do(() => window.log), [], 'nobody noticed anything');
    station.trouble('direct', { held: [] }); const { first: outcome, ms } = await phone.tap(); assert.deepEqual(outcome, FINE); assert.ok(ms < 900, `${ms}`); await phone.until('the relay to carry on', ({ path, connection }) => path === 'internet' && connection === 'on'); assert.equal((await phone.seen()).pictures.moving.program, true, 'the pictures never stopped');
    station.release('direct'); assert.equal(station.ran.length, 3, 'what arrives late doesn’t run again'); await phone.direct(); station.trouble('direct', { delay: 500 }); assert.deepEqual((await phone.tap()).first, FINE); station.trouble('direct', { delay: 0 }); await phone.direct();
    const starts = () => station.heard.filter(({ t }) => t === 'rtc-start').length, before = starts(); assert.ok(before === 1, 'one connection for all of this'); await phone.do(() => { window.log.length = 0; });
    station.trouble('direct', { twice: true }); await phone.do(() => window.client.look({ areas: ['audio'], scenes: true })); await phone.until('the relay', ({ path, connection }) => path === 'internet' && connection === 'on'); await phone.direct(); assert.equal(starts(), before + 1); assert.ok(!(await phone.do(() => window.log)).some(line => /reconnecting/.test(line)));
    station.engine = false; station.say({ engine: station.studio }); await phone.until('that pictures are off', ({ pictures }) => pictures.state === 'off'); assert.deepEqual((await phone.tap()).first, FINE); await phone.do(() => window.client.close()); await until('silence', () => !station.sockets.size);
    const { length } = station.heard; assert.equal((await phone.tap()).first.why, 'offline'); await wait(700); assert.deepEqual([station.heard.length, station.sockets.size], [length, 0]); await phone.close();
  },
  async 'another network, a short look away, and a minute in a pocket'(browser, station) {
    station.engine = true; station.say({ engine: station.studio }); const phone = await Phone.open(browser, station), heard = what => station.heard.filter(({ t }) => t === what).length; await phone.direct(); await wait(2100);
    await phone.do(() => { window.log.length = 0; window.dispatchEvent(new Event('online')); }); await until('a repair', () => heard('rtc-restart') === 1); await until('its answer', () => station.heard.some(({ t, u }) => t === 'rtc-answer' && u === 2)); await until('a second socket', () => station.opened === 2); await wait(500); await phone.direct(); assert.deepEqual(await phone.do(() => window.log), [], 'nobody noticed');
    await phone.do(() => window.hide(true)); assert.deepEqual((await phone.seen()).pictures.moving, { program: false, tiles: false }, 'what is on the screen is old now'); await wait(1500); await phone.do(() => window.hide(false)); await phone.direct(); await wait(1500); await phone.direct(); assert.deepEqual([heard('rtc-start'), heard('rtc-restart'), station.opened], [1, 1, 2], 'it was all still there');
    await phone.sleep(); for (const where of ['internet', 'direct']) station.trouble(where, { frozen: true }); station.visits.clear();
    const at = performance.now(), passed = () => Math.round(performance.now() - at); await phone.do(() => window.hide(false)); await phone.on(); const taps = passed(); assert.deepEqual((await phone.tap()).first, FINE); await phone.direct(); const pictures = passed();
    const note = `buttons ${taps} ms and pictures ${pictures} ms after the minute`; assert.ok(taps < 700 && pictures < 3500, note); assert.deepEqual([heard('rtc-start'), heard('rtc-restart')], [2, 1]); await phone.close(); return note;
  },
  async 'a page that is loaded again as soon as its first picture is there'(browser, station) {
    station.engine = true; station.say({ engine: station.studio }); const phone = await Phone.open(browser, station); await phone.direct(); await phone.page.reload();
    const at = performance.now(); await phone.direct(); const ms = Math.round(performance.now() - at); assert.ok(ms < 2000, `${ms}`); assert.equal(station.heard.filter(({ t }) => t === 'rtc-start').length, 2); await phone.close(); return `pictures after ${ms} ms`;
  },
  async 'no way to the computer: every button still works, and the page says why there is no picture'(browser, station) {
    station.engine = 'silent'; station.say({ engine: { ...station.studio, state: 'on' } }); const phone = await Phone.open(browser, station), { pictures } = await phone.until('both ways to fail', ({ pictures: { state } }) => state === 'none', 15_000); assert.equal(pictures.why, 'network'); assert.deepEqual((await phone.tap()).first, FINE);
    assert.deepEqual(station.heard.filter(({ t }) => t === 'rtc-start').map(({ n, via }) => `${n} ${via}`), ['1 any', '2 internet']); assert.ok(station.heard.some(({ t, n }) => t === 'rtc-end' && n === 1)); await phone.do(() => window.client.pictures.retry()); await until('another try', () => station.heard.some(({ t, n }) => t === 'rtc-start' && n === 3)); await phone.close();
    for (const lock of [() => { delete window.RTCPeerConnection; }, () => { window.RTCPeerConnection = class { constructor() { throw new Error('Lockdown'); } }; }]) {
      station.engine = true; station.say({ engine: station.studio }); const locked = await Phone.open(browser, station, { before: [lock] }); await locked.on(); const none = await locked.until('that it can’t', ({ pictures: { state } }) => state === 'none'); assert.equal(none.pictures.why, 'browser'); assert.deepEqual((await locked.tap()).first, FINE); await locked.close();
    }
  },
  async 'a phone that wants a tap before it plays, and one that Android keeps from the building'(browser, station) {
    station.engine = true; station.say({ engine: station.studio }); const refuse = () => { const { play } = HTMLMediaElement.prototype; HTMLMediaElement.prototype.play = function () { return window.touched ? play.call(this) : Promise.reject(new DOMException('no', 'NotAllowedError')); }; };
    const phone = await Phone.open(browser, station, { before: [refuse] }); await phone.until('that it is blocked', ({ pictures }) => pictures.blocked, 25_000); await phone.do(() => { window.touched = true; }); await phone.page.mouse.click(200, 300); await phone.until('the picture', ({ pictures }) => !pictures.blocked && pictures.moving.program, 25_000);
    await phone.do(() => window.client.pictures.program.pause()); await phone.until('a picture that nobody may pause', () => true); await until('the picture again', () => phone.do(() => !window.client.pictures.program.paused)); await phone.close();
    const android = () => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 10; K) Chrome/150.0' }); Object.defineProperty(navigator, 'userAgentData', { get: () => ({ getHighEntropyValues: async () => ({ model: 'Pixel 9', platformVersion: '17.0.0' }) }) });
      const { fetch } = window; window.calls = []; window.fetch = (url, options) => { if (!String(url).startsWith('http://')) return fetch(url, options); window.calls.push([url, options]); return Promise.reject(new TypeError('no')); };
      const Real = window.RTCPeerConnection; window.RTCPeerConnection = class extends Real { async addIceCandidate() {} set onicecandidate(_run) {} }; };
    const pixel = await Phone.open(browser, station, { before: [android] }); await pixel.until('the question about nearby devices', ({ pictures }) => pictures.nearby, 25_000); assert.equal(station.hellos.at(-1).device, 'Pixel 9'); const starts = () => station.heard.filter(({ t }) => t === 'rtc-start').length, before = starts();
    await pixel.do(() => window.client.pictures.allowNearby()); await until('a new try', () => starts() > before); assert.equal(station.heard.findLast(({ t }) => t === 'rtc-start').via, 'any'); const [[url, options]] = await pixel.do(() => window.calls); assert.match(url, /^http:\/\/(?:10|172|192|169)\.[\d.]+\/$/); assert.deepEqual(options, { mode: 'no-cors', targetAddressSpace: 'local' }); assert.equal((await pixel.seen()).pictures.nearby, false); await pixel.close();
  },
  async 'at the computer’s own address, also when sockets hang: the first one, and every one after the phone was away'(browser, station) {
    let loads = 0; station.local = true; station.hang = 1; const phone = await Phone.open(browser, station); phone.page.on('load', () => { loads++; station.hang = 0; });
    const { path: at, inside, internet } = await phone.on(15_000); assert.deepEqual([at, inside, internet, loads], ['local', true, true, 1]); assert.deepEqual((await phone.tap()).first, FINE);
    assert.deepEqual(await phone.do(() => window.client.ask({ ask: 'versions' })), [{ id: 'kjv', name: 'KJV' }]);
    await phone.sleep(); station.cut(); station.hang = Infinity; await phone.do(() => window.hide(false)); await wait(4000); assert.equal(loads, 1, 'with the computer gone there would be no page any more'); station.down = false; await phone.on(15_000); assert.equal(loads, 2); assert.deepEqual((await phone.tap()).first, FINE); await phone.close();
  },
};

// ── The page as it is built ─────────────────────────────────────────────────
async function builtPage(browser, station) {
  station.built = true; const phone = await Phone.open(browser, station), text = () => phone.do(() => document.getElementById('app').innerText), where = await phone.do(() => [document.title, document.querySelectorAll('script[type=module]').length, document.querySelectorAll('link[rel=stylesheet]').length, !!document.querySelector('link[rel=manifest],link[rel=canonical],meta[property="og:url"]')]);
  assert.deepEqual(where, ['Lumen remote', 1, 1, false]); await until('the page', () => station.hellos.length); await until('its screens', async () => (await text()).length > 10); await phone.close();
  const old = await Phone.open(browser, station, { before: [() => { delete Object.hasOwn; }] }); await until('the sentence', async () => /can’t open the remote/.test(await old.do(() => document.body.innerText))); await old.close();
  const half = await browser.newContext({ ignoreHTTPSErrors: true }), page = await half.newPage(); await page.route('**/assets/*.js', route => route.abort()); await page.goto(`https://localhost:${station.port}/${station.hash}`); await until('the other sentence', async () => /didn’t load completely/.test(await page.evaluate(() => document.body.innerText))); await half.close();
}

const browsers = [], servers = [];
try {
  const dist = path.join(temp, 'phone'); if (!only || only === 'built') execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.phone.config.ts', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], { cwd: frontend, stdio: 'inherit' });
  if (fs.existsSync(dist)) await build({ origin: 'https://remote.example.org', from: dist, to: path.join(temp, 'relay') });
  execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-addext', 'extendedKeyUsage=serverAuth', '-addext', 'basicConstraints=critical,CA:FALSE', '-keyout', path.join(temp, 'key.pem'), '-out', path.join(temp, 'cert.pem')], { stdio: 'ignore' });
  const tls = { key: fs.readFileSync(path.join(temp, 'key.pem')), cert: fs.readFileSync(path.join(temp, 'cert.pem')) }, [page, engine] = await Promise.all([bundle(PAGE, 'remote/lib'), bundle(ENGINE, 'lib/studio')]);
  const direct = createRemoteDirect({ isEngine: () => true }), studio = http.createServer((req, res) => { res.setHeader('Content-Type', req.url === '/engine.js' ? 'text/javascript' : 'text/html'); res.end(req.url === '/engine.js' ? engine : '<!doctype html><title>Studio</title><link rel="icon" href="data:,"><script type="module" src="/engine.js"></script>'); });
  servers.push(studio); studio.on('upgrade', (req, socket, head) => direct.handleUpgrade(req, socket, head)); await new Promise(done => studio.listen(0, '127.0.0.1', done));
  browsers.push(await chromium.launch({ headless: true, executablePath, args: engineArguments() }), await chromium.launch({ headless: true, executablePath, args: ['--autoplay-policy=no-user-gesture-required'] }), await webkit.launch({ headless: true, executablePath: safari }));
  await (await (await browsers[0].newContext(ENGINE_CONTEXT)).newPage()).goto(`http://127.0.0.1:${studio.address().port}/`); await until('the engine page', () => direct.ready);
  const files = station => name => station.built ? fs.existsSync(path.join(dist, name)) && fs.readFileSync(path.join(dist, name === '/' ? 'index.html' : name)) : name === '/client.js' ? page : name === '/' ? `<!doctype html><html lang="en"${station.local ? ' data-path="local"' : ''}><title>Phone</title><link rel="icon" href="data:,"><div id="park"></div><script type="module" src="/client.js"></script></html>` : null;
  const run = async (name, browser) => {
    for (const [what, scenario] of [...Object.entries(SCENARIOS), ['the page as it is built', builtPage]]) {
      if (only && (only === 'built') !== (scenario === builtPage) || only && only !== 'built' && !what.includes(only)) continue;
      const at = performance.now(), station = new Station(await openStationKey(await createStationKey()), direct); station.name = name; await station.serve(tls, files(station)); servers.push(station.server);
      let failed = null, note; try { note = await inTime(scenario(browser, station)); assert.equal(station.ignored, 0, 'the phone called before the station listens again'); } catch (error) { failed = error; problems.push(`${name}, ${what}`); }
      for (const context of browser.contexts()) await context.close(); if (failed) console.log(`        FAILED ${name}: ${what}\n${failed.stack}`); else console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(5)} s  ${name}: ${what} (${((performance.now() - at) / 1000).toFixed(1)} s${note ? `, ${note}` : ''})`);
    }
  };
  await Promise.all([run('Chrome', browsers[1]), run('Safari', browsers[2])]); assert.deepEqual(problems, []);
  console.log('Everything a phone goes through works in both engines.');
} finally { await Promise.all(browsers.map(browser => browser.close())); for (const server of servers) { server.closeAllConnections(); server.close(); } }
process.exit(0);
