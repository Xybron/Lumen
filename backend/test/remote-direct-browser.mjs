// Phones connected straight to Studio's engine page, for real: the page's half in Chrome, the station's half in this
// process, and phones in Chrome and in Safari's engine. Canvases stand in for Program and the scenes. Takes a minute:
//   LUMEN_DATA_DIR=$(mktemp -d) node --import ./backend/node_modules/tsx/dist/loader.mjs backend/test/remote-direct-browser.mjs
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright-core';
import esbuild from '../../frontend/node_modules/esbuild/lib/main.js';
import { acceptAsStation, createStationKey, openStationKey } from '../../shared/remote-link.js';
import { ENGINE_CONTEXT, engineArguments } from '../src/engine-browser.js';
import { createRemoteDirect } from '../src/remote/direct.js';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend');
const executablePath = process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const safari = process.env.LUMEN_WEBKIT_PATH ?? path.join(os.homedir(), 'Library/Caches/ms-playwright/webkit-2336/pw_run.sh');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms)), started = performance.now();
const check = what => console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(5)} s  ${what}`);
async function until(what, ready, ms = 8000) {
  for (const end = Date.now() + ms; ;) { const value = await ready(); if (value) return value; if (Date.now() > end) throw new Error(`Still waiting for ${what}`); await wait(20); }
}

const ENGINE = `
import { RemotePeers } from './remote-peer';
const w = window, sizes = { 'program-monitor': [640, 360, 15], multiview: [640, 540, 7.5] }, captures = new Map(), busy = new WeakSet();
w.control = { fps: 30, live: false, broken: false }; w.log = { captured: [], released: [], changes: 0, overlaps: 0, closedAtWork: 0 }; w.connections = [];
w.RTCPeerConnection = class extends RTCPeerConnection {
  constructor(options) { super(options); w.connections.push(this); }
  // Not a word about it afterwards, or Chrome could never tidy it up.
  close() { if (this.getSenders().some(sender => sender.getParameters().encodings[0].active)) w.log.closedAtWork++; super.close(); w.connections = w.connections.filter(pc => pc !== this); }
};
const set = RTCRtpSender.prototype.setParameters;
RTCRtpSender.prototype.setParameters = async function (parameters) {
  w.log.changes++; if (busy.has(this)) w.log.overlaps++; busy.add(this);
  try { await set.call(this, parameters); } finally { busy.delete(this); }
};
function capture(output) {
  if (w.control.broken) throw new Error('on purpose');
  if (captures.has(output)) return captures.get(output).stream;
  const [width, height, fps] = sizes[output], canvas = Object.assign(document.createElement('canvas'), { width, height }), context = canvas.getContext('2d', { alpha: false });
  let frame = 0; const draw = () => { context.fillStyle = 'hsl(' + frame * 5 + ' 60% 40%)'; context.fillRect(0, 0, width, height); context.fillStyle = '#fff'; context.font = '60px sans-serif'; context.fillText(String(frame++), 40 + frame % 200, 120); };
  draw(); const stream = canvas.captureStream(fps), timer = setInterval(draw, 1000 / fps);
  captures.set(output, { stream, timer }); w.log.captured.push(output); return stream;
}
function release(output) { const { stream, timer } = captures.get(output); clearInterval(timer); stream.getTracks().forEach(track => track.stop()); captures.delete(output); w.log.released.push(output); }
w.start = () => { w.peers = new RemotePeers({ capture, release, fps: () => w.control.fps, live: () => w.control.live, kept: () => null, scenes: () => 4 }); };
w.start();`;

const PHONE = `
import { connectAsPhone, RemotePipe } from '../../../../shared/remote-link.js';
const w = window, phones = w.phones = new Map();
w.receive = (n, message) => { const phone = phones.get(n) ?? begin(n); phone.last = phone.last.then(() => handle(n, phone, message)).catch(error => { phone.errors.push(String(error)); }); };
function begin(n) {
  const pc = new RTCPeerConnection({ iceServers: [] }), phone = { pc, videos: [], errors: [], last: Promise.resolve(), heard: [] }; phones.set(n, phone);
  pc.onicecandidate = ({ candidate }) => { if (candidate) w.toStation(n, { t: 'ice', candidate: candidate.toJSON() }); };
  pc.ontrack = ({ track }) => { const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: new MediaStream([track]) }); document.body.append(video); video.play().catch(() => {}); phone.videos.push(video); };
  pc.ondatachannel = ({ channel }) => {
    phone.channel = channel; channel.binaryType = 'arraybuffer';
    phone.pipe = new RemotePipe({ send: bytes => channel.send(bytes), close: () => channel.close() });
    channel.onmessage = ({ data }) => phone.pipe.received(new Uint8Array(data)); channel.onclose = () => phone.pipe.ended();
  };
  return phone;
}
async function handle(n, { pc }, message) {
  if (message.t === 'ice') { await pc.addIceCandidate(message.candidate); return; }
  await pc.setRemoteDescription({ type: 'offer', sdp: message.sdp }); await pc.setLocalDescription();
  w.toStation(n, { t: 'answer', u: message.u, sdp: pc.localDescription.sdp });
}
w.talk = async (n, station) => { const phone = phones.get(n); phone.secure = await connectAsPhone(phone.pipe, { station: new Uint8Array(station) }); phone.secure.listen(value => { phone.heard.push(value.list?.length ?? value); }); };
w.pictures = async n => {
  const phone = phones.get(n), found = [];
  for (const transceiver of phone?.pc.getTransceivers() ?? []) {
    const stats = [...(await transceiver.receiver.getStats()).values()], video = stats.find(each => each.type === 'inbound-rtp') ?? {};
    found.push({ frames: video.framesDecoded ?? 0, size: video.frameWidth ? video.frameWidth + 'x' + video.frameHeight : null, codec: stats.find(each => each.id === video.codecId)?.mimeType ?? null });
  }
  return found;
};`;

const bundle = async contents => (await esbuild.build({ stdin: { contents, resolveDir: path.join(frontend, 'src/lib/studio'), loader: 'ts' }, absWorkingDir: frontend, tsconfig: path.join(frontend, 'tsconfig.json'), bundle: true, write: false, platform: 'browser', format: 'esm', target: 'es2022' })).outputFiles[0].text;
const [engineScript, phoneScript] = await Promise.all([bundle(ENGINE), bundle(PHONE)]);

const direct = createRemoteDirect({ isEngine: req => /(^|; )lumen_renderer=test(;|$)/.test(req.headers.cookie ?? '') });
const sockets = new Set(), server = http.createServer((req, res) => {
  const script = req.url === '/engine.js' ? engineScript : req.url === '/phone.js' ? phoneScript : null;
  res.setHeader('Content-Type', script ? 'text/javascript' : 'text/html');
  res.end(script ?? `<!doctype html><title>Lumen</title><link rel="icon" href="data:,"><body><script type="module" src="${req.url === '/engine' ? '/engine.js' : '/phone.js'}"></script>`);
});
server.on('upgrade', (req, socket, head) => { sockets.add(socket); direct.handleUpgrade(req, socket, head); });
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`, key = await openStationKey(await createStationKey());

const problems = [], browsers = [], phones = new Map(); let last = 0, slowest = 0;
async function open(browser, name, address, context = {}) {
  const made = await browser.newContext(context);
  if (address === '/engine') await made.addCookies([{ name: 'lumen_renderer', value: 'test', url: base, httpOnly: true, sameSite: 'Strict' }]);
  const page = await made.newPage(); page.on('pageerror', error => problems.push(`${name}: ${error.message}`));
  if (address !== '/engine') await page.exposeFunction('toStation', (n, message) => {
    const { peer, said } = phones.get(n); said.push(message);
    if (message.t === 'answer') peer.answer(message.u, message.sdp); else peer.candidate(message.candidate);
  });
  await page.goto(base + address); return page;
}
function ask(page, options = {}) {
  const n = ++last, phone = { n, page, offers: [], candidates: [], said: [], pipes: [], ends: [] }; phones.set(n, phone);
  const tell = message => { void page.evaluate(([n, message]) => window.receive(n, message), [n, message]).catch(() => {}); };
  phone.peer = direct.open({ tiles: true, pictures: { program: true, scenes: true }, via: 'any', ice: [], ...options,
    onoffer: offer => { phone.offers.push(offer); tell({ t: 'offer', ...offer }); }, oncandidate: candidate => { phone.candidates.push(candidate); tell({ t: 'ice', candidate }); },
    onpipe: pipe => { phone.pipes.push(pipe); }, onend: why => { phone.ends.push(why); } });
  return phone;
}
/** Safari's engine sometimes gives no answer at all on its first try after starting, and the phone's page then asks again.
 * Every other time that nothing comes is a fault, unless this computer has far too much else to do: then it takes long. */
async function join(page, options, cold = false) {
  const phone = ask(page, options), at = performance.now();
  try { await until('a connection', () => phone.pipes.length === 1, cold ? 8000 : 25_000); slowest = Math.max(slowest, performance.now() - at); return phone; }
  catch (error) {
    if (cold && !phone.said.length) { phone.peer.close(); phone.ends.push('given up'); console.log('        no answer from Safari’s engine yet, starting again'); return join(page, options); }
    throw new Error(`No connection, after ${await story(phone)}`, { cause: error });
  }
}
/** How far a phone got. */
async function story({ page, n, offers, said, candidates, ends }) {
  const there = await page.evaluate(n => { const phone = window.phones.get(n); return phone && [phone.pc.signalingState, phone.pc.iceGatheringState, phone.pc.connectionState, phone.errors]; }, n);
  return JSON.stringify({ offers: offers.length, said: said.map(message => message.t), candidates: candidates.length, ends, there });
}
const pictures = phone => phone.page.evaluate(n => window.pictures(n), phone.n);
/** Frames a second of each picture, over a few seconds. */
async function rates(phone, seconds) {
  const before = await pictures(phone), at = performance.now(); await wait(seconds * 1000);
  const after = await pictures(phone), passed = (performance.now() - at) / 1000;
  return after.map((picture, i) => (picture.frames - (before[i]?.frames ?? 0)) / passed);
}
/** Until they are what they should be. Other work on this computer can hold a picture up for a moment, never for ten seconds. */
async function steady(phone, what, ...wanted) {
  let seen; for (let i = 0; i < 5; i++) { seen = await rates(phone, 2); if (wanted.every((rate, index) => Math.abs(seen[index] - rate) <= rate * .2)) return seen.map(rate => rate.toFixed(1)).join(' and '); }
  throw new Error(`${what}: ${seen.map(rate => rate.toFixed(1))} frames a second instead of ${wanted}`);
}
const moving = async (phone, index) => { const { frames } = (await pictures(phone))[index] ?? { frames: 0 }; const at = performance.now(); await until('a new frame', async () => ((await pictures(phone))[index]?.frames ?? 0) > frames); return Math.round(performance.now() - at); };
const encodings = page => page.evaluate(() => window.connections.filter(pc => pc.connectionState === 'connected').map(pc => pc.getSenders().map(sender => { const [encoding] = sender.getParameters().encodings; return encoding.active ? encoding.maxBitrate : 0; })));
/** Both pictures of all eight phones that have some may use this many bits a second. */
const share = (page, bits, what) => until(what, async () => JSON.stringify((await encodings(page)).filter(each => each.length)) === JSON.stringify(Array(8).fill([bits, bits])));

/** One phone from the first offer to a new way, with what a person does in between. */
async function visit(name, page, engine) {
  const phone = await join(page, {}, name === 'Safari');
  assert.deepEqual([phone.offers.length, phone.offers[0].u, phone.offers[0].pictures, phone.offers[0].full], [1, 1, { program: true, scenes: true }, false]);
  assert.deepEqual([...phone.offers[0].sdp.matchAll(/^a=rtpmap:\d+ ([\w-]+)/gm)].map(found => found[1]).filter(codec => codec !== 'VP8' && codec !== 'rtx'), [], 'Only VP8 is offered');
  await until('both pictures', async () => (await pictures(phone)).filter(picture => picture.frames > 5).length === 2);
  const seen = (await pictures(phone)).map(({ size, codec }) => ({ size, codec }));
  assert.deepEqual(seen, [{ size: '640x360', codec: 'video/VP8' }, { size: '640x540', codec: 'video/VP8' }]);
  check(`${name}: both pictures at full size, ${await steady(phone, name, 15, 7.5)} frames a second`);

  const [, secure] = await Promise.all([page.evaluate(([n, station]) => window.talk(n, station), [phone.n, [...key.id]]), acceptAsStation(phone.pipes[0], { key })]);
  const heard = []; secure.listen(value => { heard.push(value); });
  await page.evaluate(n => window.phones.get(n).secure.send({ t: 'hello', from: 'ü' }), phone.n); await secure.send({ list: 'x'.repeat(300_000) });
  await until('a message each way', async () => heard.length && await page.evaluate(n => window.phones.get(n).heard.length, phone.n));
  assert.deepEqual([heard, await page.evaluate(n => window.phones.get(n).heard, phone.n)], [[{ t: 'hello', from: 'ü' }], [300_000]]);
  check(`${name}: the private handshake, and 300 KB in one message`);

  phone.peer.show({ program: true, scenes: false }); await wait(700);
  await steady(phone, `${name}, Program alone`, 15, 0);
  phone.peer.show({ program: true, scenes: true }); const back = await moving(phone, 1);
  assert.equal(phone.offers.length, 1, 'Another page of the remote needs no new offer');
  check(`${name}: scenes off, and back after ${back} ms, without a new offer`);

  const passwords = sdp => sdp.match(/^a=ice-ufrag:(.+)$/m)[1].trim(); phone.peer.restart();
  await until('the new way', () => phone.offers.length === 2 && phone.said.filter(message => message.t === 'answer').length === 2);
  assert.notEqual(passwords(phone.offers[1].sdp), passwords(phone.offers[0].sdp)); assert.equal(phone.offers[1].u, 2);
  await wait(500); await moving(phone, 0); await moving(phone, 1);
  await page.evaluate(n => window.phones.get(n).secure.send({ t: 'still here' }), phone.n); await until('the same channel', () => heard.length === 2);
  const { state, errors } = await page.evaluate(n => ({ state: window.phones.get(n).pc.connectionState, errors: window.phones.get(n).errors }), phone.n);
  assert.deepEqual([state, errors, phone.ends, phone.pipes.length], ['connected', [], [], 1]);
  assert.deepEqual([...new Set(phone.candidates.map(candidate => candidate.sdpMid))], ['0'], 'One way for pictures and channel together');
  check(`${name}: looked for a way again, and pictures and channel went on`);
  assert.equal(await engine.evaluate(() => window.log.overlaps), 0);
  return phone;
}

try {
  browsers.push(await chromium.launch({ headless: true, executablePath, args: engineArguments() }), await chromium.launch({ headless: true, executablePath }), await webkit.launch({ headless: true, executablePath: safari }));
  const [studio, chrome, apple] = browsers, engine = await open(studio, 'engine', '/engine', ENGINE_CONTEXT);
  await until('the engine page', () => direct.ready);
  const pages = [await open(chrome, 'Chrome', '/phone', { viewport: { width: 390, height: 700 } }), await open(apple, 'Safari', '/phone', { viewport: { width: 390, height: 700 } })];
  const [one, two] = await Promise.all([visit('Chrome', pages[0], engine), visit('Safari', pages[1], engine)]);
  assert.deepEqual((await engine.evaluate(() => window.log)).captured, ['program-monitor', 'multiview'], 'Everyone shares two captures');

  // Eight phones have pictures. The ninth has the channel, and a place as soon as one leaves.
  const more = []; for (let i = 0; i < 6; i++) more.push(await join(pages[0]));
  const ninth = await join(pages[0]), eight = [one, two, ...more];
  assert.deepEqual([ninth.offers[0].full, ninth.offers[0].pictures, eight.map(phone => phone.offers[0].full)], [true, { program: false, scenes: false }, Array(8).fill(false)]);
  assert.ok(!/^m=video/m.test(ninth.offers[0].sdp)); for (const phone of eight) await moving(phone, 0);
  await share(engine, 125_000, 'all of them to share 2 Mbit/s');
  for (const phone of eight) phone.peer.inside(true); await share(engine, 750_000, 'phones inside the building to share 12');
  await engine.evaluate(() => { window.control.live = true; }); await share(engine, 500_000, 'them to share 8 while a stream is live');
  const { changes } = await engine.evaluate(() => window.log); await wait(2200); assert.equal((await engine.evaluate(() => window.log)).changes, changes, 'Nothing is said while nothing changes');
  check('eight phones with pictures share what there is, the ninth has its buttons');
  more[0].peer.close(); await until('its place', () => ninth.offers.length === 2);
  assert.deepEqual([ninth.offers[1].u, ninth.offers[1].full, ninth.offers[1].pictures], [2, false, { program: true, scenes: true }]);
  await until('its pictures', async () => (await pictures(ninth)).filter(picture => picture.frames > 3).length === 2);
  check('someone left, and the ninth got the place');

  // A phone that sends too much, too long or something else is out before the station hears it.
  for (const [what, act] of [
    ['too long', n => window.phones.get(n).channel.send(new Uint8Array(64 * 1024 + 1))], ['text', n => window.phones.get(n).channel.send('hello')],
    ['too many', n => { for (let i = 0; i < 700; i++) window.phones.get(n).channel.send(new Uint8Array(4)); }], ['a channel of its own', n => { window.phones.get(n).pc.createDataChannel('more'); }],
  ]) {
    const phone = more.at(-1).ends.length ? await join(pages[0]) : more.at(-1); let got = 0; phone.pipes[0].read(() => { got++; }, null);
    await pages[0].evaluate(([act, n]) => (0, eval)(`(${act})`)(n), [String(act), phone.n]); await until(what, () => phone.ends.length);
    assert.deepEqual([phone.ends, got], [['error'], what === 'too many' ? 600 : 0], what);
  }
  const broken = await join(pages[0], { pictures: { program: false, scenes: false } }); await engine.evaluate(() => { window.control.broken = true; });
  broken.peer.show({ program: true, scenes: false }); await until('its end', () => broken.ends.length); await engine.evaluate(() => { window.control.broken = false; });
  for (const phone of [one, two, ninth]) { await moving(phone, 0); assert.deepEqual(phone.ends, []); }
  for (const page of pages) { const leaving = await join(page); await page.evaluate(n => window.phones.get(n).pc.close(), leaving.n); await until('the station to notice', () => leaving.ends.length, 2000); }
  check('phones that send nonsense, one whose picture fails and two that leave end alone');

  // Phones that start over and over: Chrome allows the page 500 connections, closed ones included, and Studio's screens need some.
  for (let i = 0; i < 600; i++) direct.open({ tiles: true, pictures: { program: true, scenes: true }, via: 'any', ice: [], onoffer() {}, oncandidate() {}, onpipe() {}, onend() {} }).close();
  const refused = ask(pages[0]); await until('its end', () => refused.ends.length); assert.deepEqual([refused.ends, refused.offers], [['error'], []]);
  await engine.evaluate(() => { new RTCPeerConnection().close(); }); for (const phone of [one, two, ninth]) await moving(phone, 0);
  check('six hundred starts, and Studio’s own screens can still connect');

  // The engine falls behind: half the frames, then no scenes and nobody draws them, then no pictures. The channel stays.
  await engine.evaluate(() => { window.control.fps = 20; window.log.released = []; });
  await until('half the frames', async () => await engine.evaluate(() => window.connections.find(pc => pc.connectionState === 'connected').getSenders().map(sender => sender.getParameters().encodings[0].maxFramerate).join()) === '8,4'); assert.equal(direct.rest, null);
  await until('scenes to stop', () => direct.rest === 'scenes'); assert.deepEqual((await engine.evaluate(() => window.log)).released, ['multiview']);
  await until('all to stop', () => direct.rest === 'all'); await until('the last picture', async () => !(await rates(two, 1)).some(rate => rate));
  assert.deepEqual((await engine.evaluate(() => window.log)).released, ['multiview', 'program-monitor']);
  assert.deepEqual([one.ends, two.ends, one.offers.length, two.offers.length], [[], [], 2, 2]);
  await engine.evaluate(() => { window.control.fps = 30; }); await until('Program to come back', () => direct.rest === 'scenes', 17_000); await steady(one, 'Program at half', 8, 0);
  await until('scenes to come back', () => direct.rest === null, 17_000); const half = await steady(two, 'both at half', 8, 4);
  check(`a busy engine: half the frames, no scenes, nothing; and all of it back, 15 seconds a step, at ${half} frames a second`);
  await (await engine.context().newCDPSession(engine)).send('HeapProfiler.collectGarbage'); const fresh = await join(pages[0]); fresh.peer.close(); fresh.ends.push('left'); check('Chrome tidied up, and phones can start again');

  // Nobody looks: the capture stays for ten seconds, in case someone comes back.
  const looking = [...phones.values()].filter(phone => !phone.ends.length && phone !== more[0]); await engine.evaluate(() => { window.log.released = []; });
  for (const phone of looking) phone.peer.show({ program: false, scenes: false }); const away = performance.now();
  // Meanwhile: the way over the internet, on a computer and a phone without any, names no address at all.
  const far = ask(pages[1], { via: 'internet' }); await until('its answer', () => far.said.some(message => message.t === 'answer') && far.said.filter(message => message.t === 'ice').length).catch(async error => { throw new Error(`No answer, after ${await story(far)}`, { cause: error }); });
  await wait(1500); const told = far.said.find(message => message.t === 'answer');
  assert.ok(far.said.some(message => / typ host/.test(message.candidate?.candidate ?? ''))); assert.deepEqual([far.candidates, /typ host/.test(far.offers[0].sdp), far.pipes.length], [[], false, 0]);
  const applied = await engine.evaluate(() => window.connections.at(-1).remoteDescription.sdp); assert.ok(told && !/a=candidate/.test(applied)); far.peer.close();
  await until('the captures to go', async () => (await engine.evaluate(() => window.log)).released.length, 12_000); assert.ok(performance.now() - away > 9000);
  await wait(1200); assert.deepEqual((await engine.evaluate(() => [window.log.released.sort(), window.peers.uses('program-monitor'), window.peers.uses('multiview')])), [['multiview', 'program-monitor'], false, false]);
  check('nobody looked, and both captures were released, once');

  // The station's socket drops: its phones' connections end, and the page is back at once.
  for (const socket of sockets) socket.destroy(); await until('the end', () => looking.every(phone => phone.ends.length));
  assert.ok(looking.every(phone => phone.ends.join() === 'engine')); await until('the page to be back', () => direct.ready, 2000);
  await until('the phones to notice', () => pages[0].evaluate(n => window.phones.get(n).channel.readyState === 'closed', one.n)); const again = await join(pages[0]); await moving(again, 0);
  // A newer engine page takes over, and the older one stays away.
  const newer = await open(studio, 'newer engine', '/engine', ENGINE_CONTEXT); await until('the newer page', () => again.ends.length); assert.deepEqual(again.ends, ['engine']);
  await wait(1200); assert.deepEqual([await engine.evaluate(() => window.peers.diagnostic.station), await newer.evaluate(() => window.peers.diagnostic.station), direct.ready], [false, true, true]);
  const moved = await join(pages[0]); await moving(moved, 0); await newer.evaluate(() => window.peers.close()); await until('the end', () => moved.ends.length && !direct.ready);
  assert.deepEqual((await newer.evaluate(() => [window.log.captured.sort(), window.log.released.sort(), window.log.overlaps])), [['multiview', 'program-monitor'], ['multiview', 'program-monitor'], 0]);
  await until('both pages to close every connection', async () => (await Promise.all([engine, newer].map(page => page.evaluate(() => window.connections.every(pc => pc.connectionState === 'closed'))))).every(Boolean));
  check('a lost socket, a newer engine page, and an engine page that closes');
  assert.deepEqual([problems, await Promise.all([engine, newer].map(page => page.evaluate(() => [window.log.overlaps, window.log.closedAtWork])))], [[], [[0, 0], [0, 0]]], 'No encoder was at work when its connection closed');
  check(`passed; the slowest connection took ${Math.round(slowest)} ms`);
} finally {
  await Promise.all(browsers.map(browser => browser.close())); direct.close(); server.close(); server.closeAllConnections();
}
