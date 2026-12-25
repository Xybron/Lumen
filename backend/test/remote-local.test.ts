import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { gzipSync } from 'node:zlib';
import { WebSocket } from 'ws';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { acceptAsStation, connectAsPhone, createStationKey, openStationKey, RemotePipe, type SecureChannel } from '../../shared/remote-link.js';
import type { RemoteLocalOptions } from '../src/remote/local.js';
import type { StationRemote } from '../src/station-remote.js';

process.env.LUMEN_DATA_DIR = await testTempDir('lumen-remote-local-');
const { createRemoteLocal, listenIssue } = await import('../src/remote/local.js');
const { remoteGatewayFromEnv } = await import('../src/remote/local-gateway.js');
const { LOCAL_RULES } = await import('../src/remote/local-server.js');
const { issueAuthority, issueServerCertificate } = await import('../src/local-certificates.js');
const { loadStationRemote, setupStationRemote, stationRemoteCertificate } = await import('../src/station-remote.js');

const key = await openStationKey(await createStationKey()), authority = issueAuthority({ name: 'Lumen Local Mobile CA (test)' });
const certificate = (addresses = ['127.0.0.1']) => {
  const { keyPem, certPem } = issueServerCertificate({ authority: { certPem: authority.certPem, key: createPrivateKey(authority.keyPem) }, addresses, dnsNames: ['localhost'] });
  return { key: Buffer.from(keyPem), cert: Buffer.from(certPem) };
};
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
async function until(check: () => unknown, what = 'it', ms = 4000) {
  for (const end = performance.now() + ms; !check();) { if (performance.now() > end) assert.fail(`Waited too long for ${what}.`); await pause(5); }
}
async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1'); await once(server, 'listening');
  const { port } = server.address() as AddressInfo; server.close(); await once(server, 'close');
  return port;
}
/** What a part writes to the log while something goes wrong on purpose. */
async function logged(t: TestContext, run: () => Promise<void>) {
  const lines: string[] = [], mocks = (['error', 'warn'] as const).map(name => t.mock.method(console, name, (...values: unknown[]) => { lines.push(values.map(String).join(' ')); }));
  try { await run(); } finally { for (const mock of mocks) mock.mock.restore(); }
  return lines;
}
interface Answer { status: number; headers: http.IncomingHttpHeaders; body: string }
interface Ask { method?: string; headers?: http.OutgoingHttpHeaders; body?: string | Buffer; path?: string; ca?: string }
const request = (origin: string, target = '/', { method = 'GET', headers, body, path: raw = target, ca = authority.certPem }: Ask = {}) => new Promise<Answer>((resolve, reject) => {
  const { hostname, port } = new URL(origin), given = Object.fromEntries(Object.entries(headers ?? {}).filter(([, value]) => value !== undefined));
  const asked = https.request({ hostname, port, path: raw, method, headers: given, ca, agent: false, servername: net.isIP(hostname) ? '' : hostname }, answer => { let text = ''; answer.on('data', chunk => { text += chunk; }); answer.once('end', () => resolve({ status: answer.statusCode!, headers: answer.headers, body: text })); });
  asked.once('error', reject); asked.end(body);
});
const PAGE = '<!doctype html>\n<html lang="en"><head><title>Lumen</title><script src="/check.js"></script><script type="module" src="/assets/index-1a2b.js"></script></head><body></body></html>';

async function fixture(t: TestContext, more: Partial<RemoteLocalOptions> = {}) {
  const folder = await testTempDir('lumen-phone-page-'), pages = path.join(folder, 'phone'), port = await freePort(), origin = `https://127.0.0.1:${port}`;
  for (const [name, text] of Object.entries({
    'phone/index.html': PAGE, 'phone/check.js': 'var ok = 1;', 'phone/icon.png': 'icon', 'phone/favicon.svg': '<svg/>', 'phone/assets/index-1a2b.js': 'export {};', 'phone/assets/index-1a2b.css': 'body {}', 'phone/assets/inter.woff2': 'font',
    'phone/assets/index-1a2b.js.map': 'not for everyone', 'phone/.env': 'not for everyone', 'phone/assets/.hidden.js': 'not for everyone', 'phone/notes.json': 'not for everyone', 'secret.js': 'not for everyone',
  })) { await fs.mkdir(path.dirname(path.join(folder, name)), { recursive: true }); await fs.writeFile(path.join(folder, name), text); }
  const ready: Extract<StationRemote, { status: 'ready' }> = { status: 'ready', port, networks: [{ address: '127.0.0.1', hotspot: false }], ...certificate(), fingerprint: new X509Certificate(authority.certPem).fingerprint256 };
  const station = { now: ready as StationRemote, loads: 0, setups: 0, async load() { station.loads++; return station.now; }, async setup() { station.setups++; return station.now = ready; }, certificate: async () => Buffer.from(authority.certPem) };
  const channels: SecureChannel[] = [], pipes: { pipe: RemotePipe; admit(): void }[] = [];
  const local = createRemoteLocal({ key, pages, source: station, times: { look: 40, away: 400, fresh: 0 }, accept: async (pipe, way, admit) => {
    assert.equal(way, 'local'); pipes.push({ pipe, admit });
    const channel = await acceptAsStation(pipe, { key }).catch(() => null);
    if (channel) { channels.push(channel); channel.listen(message => { admit(); void channel.send({ heard: message }); }); }
  }, ...more });
  t.after(() => local.close());
  return { folder, pages, port, origin, ready, station, local, channels, pipes };
}
/** A phone's socket. It is there once the station said its first text. */
async function connect(origin: string, { route = key.route, headers = { origin } as Record<string, string>, ca = authority.certPem } = {}) {
  const ws = new WebSocket(`${origin.replace('https', 'wss')}/v1/phone/${route}`, { ca, headers }), texts: string[] = [];
  const pipe = new RemotePipe({ send: bytes => ws.send(bytes), close: () => ws.close() });
  ws.on('message', (data: Buffer, binary) => { if (binary) pipe.received(new Uint8Array(data)); else texts.push(String(data)); });
  const ended = new Promise<string>(done => ws.on('close', (code, why) => { done(`${code} ${why}`.trim()); pipe.ended(); }));
  await once(ws, 'open'); await until(() => texts.length || ws.readyState === WebSocket.CLOSED, 'the first text'); assert.ok(texts.length, 'It was sent away without a word.');
  return { ws, texts, pipe, ended };
}
const talk = async (pipe: RemotePipe) => {
  const channel = await connectAsPhone(pipe, { station: key.id }), answer = new Promise(done => channel.listen(done));
  await channel.send({ t: 'hello' }); assert.deepEqual(await answer, { heard: { t: 'hello' } });
  return channel;
};

test('a phone opens the page at this computer’s own address and talks to the station', async t => {
  const { local, origin, ready, port, channels } = await fixture(t);
  assert.deepEqual(await local.view(), { on: false, issue: null, canSetUp: false, fingerprint: ready.fingerprint, addresses: [] }, 'Set up, and nobody needs it.');
  await assert.rejects(request(origin), { code: 'ECONNREFUSED' });
  local.want(true);
  assert.deepEqual(await local.view(), { on: true, issue: null, canSetUp: false, fingerprint: ready.fingerprint, addresses: [{ address: '127.0.0.1', hotspot: false, origin }] });
  const page = await request(origin);
  assert.deepEqual([page.status, page.headers['content-type'], page.headers['cache-control'], page.body], [200, 'text/html; charset=utf-8', 'no-cache', PAGE.replace('<html ', '<html data-path="local" ')]);
  assert.equal((await request(origin, '/', { headers: { 'if-none-match': page.headers.etag } })).status, 304);

  const one = await connect(origin), two = await connect(origin);
  assert.deepEqual(one.texts, ['{"t":"station","on":true,"local":true}']);
  const channel = await talk(one.pipe); await talk(two.pipe);
  one.ws.send('ping'); await until(() => one.texts.length === 2, 'the answer to a ping'); assert.equal(one.texts[1], 'pong');
  channels[0].close('ended'); assert.equal(await one.ended, '4002 ended'); await until(() => channel.closed, 'the phone to hear it');
  assert.equal(two.ws.readyState, WebSocket.OPEN, 'The other phone stays.');
  // A phone that leaves is gone for the station as well.
  two.ws.close(); await until(() => channels[1].closed, 'the other to leave');
  local.want(false); await local.view(); await assert.rejects(request(origin), { code: 'ECONNREFUSED' }, `Nothing listens on ${port} when no link is on.`);
});

test('it serves the phone page’s files and nothing else', async t => {
  const { local, origin, folder, pages } = await fixture(t); local.want(true); await local.view();
  for (const [name, type, caching] of [
    ['/check.js', 'application/javascript; charset=UTF-8', 'no-cache'], ['/icon.png', 'image/png', 'no-cache'], ['/favicon.svg', 'image/svg+xml', 'no-cache'],
    ['/assets/index-1a2b.js', 'application/javascript; charset=UTF-8', 'public, max-age=31536000, immutable'], ['/assets/index-1a2b.css', 'text/css; charset=UTF-8', 'public, max-age=31536000, immutable'], ['/assets/inter.woff2', 'font/woff2', 'public, max-age=31536000, immutable'],
  ]) {
    const { status, headers } = await request(origin, name);
    assert.deepEqual([name, status, headers['content-type'], headers['cache-control'], headers['x-content-type-options']], [name, 200, type, caching, 'nosniff']);
  }
  const { headers } = await request(origin, '/', { method: 'HEAD' });
  assert.deepEqual([headers['x-frame-options'], headers['referrer-policy'], headers['x-powered-by'], headers['permissions-policy']], ['DENY', 'no-referrer', undefined, 'camera=(), microphone=(), display-capture=(), geolocation=()']);
  const policy = String(headers['content-security-policy']);
  assert.ok(policy.startsWith("default-src 'none'; script-src 'self'; style-src 'self';") && policy.includes(`connect-src 'self' ${origin.replace('https', 'wss')};`) && policy.includes("frame-ancestors 'none'") && !policy.includes('unsafe'), policy);

  await fs.writeFile(path.join(pages, '..', 'phone-secret.js'), 'not for everyone');
  for (const name of ['/assets/index-1a2b.js.map', '/.env', '/assets/.hidden.js', '/notes.json', '/index.html', '/assets/gone.js', '/assets/', '/assets', '/api/remote-links', '/ws', '/../secret.js', '/assets/../../secret.js', '/%2e%2e/secret.js', '/..%2fsecret.js', '/assets/..%5c..%5csecret.js', `/${path.join(folder, 'secret.js')}`, '//example.org/x.js', '/check.js/', '/check.js%00.png']) {
    const answer = await request(origin, '/', { path: name });
    assert.ok(answer.status === 404 && !answer.body.includes('not for everyone') && !answer.body.includes(folder) && answer.headers['cache-control'] === 'no-store', `${name}: ${answer.status}`);
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.equal((await request(origin, '/', { method, headers: { origin } })).status, 404, method);
  const old = await request(origin, '/remote');
  assert.equal(old.status, 200); assert.match(old.body, /Remote control has changed\. Ask for the new link at the computer\./);

  await fs.rename(pages, `${pages}-gone`);
  const missing = await request(origin);
  assert.deepEqual([missing.status, missing.headers['cache-control']], [503, 'no-store']); assert.match(missing.body, /The phone page is missing\./); assert.ok(!missing.body.includes(folder));
  assert.equal((await request(origin, '/check.js')).status, 404);
  await fs.rename(`${pages}-gone`, pages); assert.equal((await request(origin)).status, 200, 'It is back without a restart.');
});

test('only its own addresses, and only its own page may ask for more than to be opened', async t => {
  const { local, origin, port, pipes } = await fixture(t); local.want(true); await local.view();
  const status = async (headers: http.OutgoingHttpHeaders, target = '/', method = 'GET') => (await request(origin, target, { headers, method })).status;
  // Another name for this address, as in an attack that points a website at it.
  for (const host of [`evil.example:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`, `localhost:${port}`, `127.0.0.1:${port}.evil.example`, 'null']) assert.equal(await status({ host }), 421, host);
  for (const other of ['https://evil.example', `http://127.0.0.1:${port}`, 'https://127.0.0.1', `https://localhost:${port}`, 'null']) for (const target of ['/', '/check.js']) assert.equal(await status({ origin: other }, target), 403, other);
  assert.equal(await status({ origin }), 200);
  const site = (value: string, mode: string) => ({ 'sec-fetch-site': value, 'sec-fetch-mode': mode });
  assert.deepEqual([await status(site('cross-site', 'navigate')), await status(site('none', 'navigate')), await status(site('same-origin', 'cors'))], [200, 200, 200], 'A link in a message or on another page can be opened.');
  assert.deepEqual([await status(site('cross-site', 'no-cors'), '/check.js'), await status(site('same-site', 'no-cors'), '/icon.png'), await status({ ...site('cross-site', 'navigate'), origin: 'null' }, '/v1/ticket', 'POST')], [403, 403, 403]);

  const refused = async (what: string, headers: Record<string, string>, route = key.route, tail = '') => {
    const ws = new WebSocket(`${origin.replace('https', 'wss')}/v1/phone/${route}${tail}`, { ca: authority.certPem, headers });
    await assert.rejects(once(ws, 'open'), { code: 'ECONNRESET' }, what);
  };
  await refused('no origin', {}); await refused('another page', { origin: 'https://evil.example' }); await refused('a file on the phone', { origin: 'null' });
  await refused('another name', { origin, host: `evil.example:${port}` }); await refused('both', { origin: `https://evil.example:${port}`, host: `evil.example:${port}` });
  await refused('no address', { origin }, 'short'); await refused('more behind it', { origin }, key.route, '/more');
  assert.equal(pipes.length, 0); await connect(origin); assert.equal(pipes.length, 1);
  // Not every browser finds that https and wss belong together. The origin says enough.
  await connect(origin, { headers: { origin, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'websocket' } }); assert.equal(pipes.length, 2);
});

test('the ticket cookie', async t => {
  const { local, origin } = await fixture(t); local.want(true); await local.view();
  const post = (body: string | Buffer, headers: http.OutgoingHttpHeaders = {}) => request(origin, '/v1/ticket', { method: 'POST', body, headers: { origin, 'Content-Type': 'application/json', ...headers } });
  const name = 'abcDEF123-_x', ticket = 'a'.repeat(400), saved = await post(JSON.stringify({ name, ticket }));
  assert.deepEqual([saved.status, saved.headers['set-cookie'], saved.headers['cache-control']], [204, [`__Host-lumen-${name}=${ticket}; Path=/; Max-Age=34560000; Secure; SameSite=Strict`], 'no-store']);
  assert.deepEqual((await post(JSON.stringify({ name, ticket: '' }))).headers['set-cookie'], [`__Host-lumen-${name}=; Path=/; Max-Age=0; Secure; SameSite=Strict`]);
  for (const [status, body, headers] of [
    [403, '{}', { origin: 'https://evil.example' }], [403, '{}', { origin: undefined }], [415, 'name=x', { 'Content-Type': 'application/x-www-form-urlencoded' }], [415, '{}', { 'Content-Type': 'text/plain' }], [415, gzipSync('{}'), { 'Content-Encoding': 'gzip' }],
    [413, JSON.stringify({ name, ticket: 'a'.repeat(9000) }), {}], [400, '{', {}], [400, 'null', {}], [400, '[]', {}], [400, '{}', {}], [400, JSON.stringify({ name: 'short', ticket }), {}], [400, JSON.stringify({ name, ticket: `${ticket}a` }), {}],
    [400, JSON.stringify({ name, ticket: 'a; Domain=example.org' }), {}], [400, JSON.stringify({ name: 'a\r\nb: c\r\nd: e', ticket }), {}], [400, JSON.stringify({ name, ticket: { toString: 'x' } }), {}],
  ] as [number, string | Buffer, http.OutgoingHttpHeaders][]) {
    const answer = await post(body, headers);
    assert.deepEqual([body.toString().slice(0, 40), answer.status, answer.headers['set-cookie'], answer.body], [body.toString().slice(0, 40), status, undefined, '']);
  }
  const broken = await post(gzipSync('{}').subarray(0, 12), { 'Content-Encoding': 'gzip' }); assert.equal(broken.status, 415);
  assert.equal((await request(origin)).status, 200);
});

test('a phone may do what the public relay allows, and hears the same when it does more', async t => {
  const rules = { ...LOCAL_RULES, silentMs: 300, windowMs: 400, frames: 60, backlog: 300_000, closeMs: 100 }, { local, origin, pipes } = await fixture(t, { rules, accept: (pipe, _way, admit) => { pipes.push({ pipe, admit }); pipe.read(() => {}, () => {}); } });
  local.want(true); await local.view();
  const bytes = (length: number) => new Uint8Array(length), next = async () => { const phone = await connect(origin), alive = setInterval(() => phone.ws.send('ping'), 60); phone.ws.on('close', () => clearInterval(alive)); return { ...phone, admit: pipes.at(-1)!.admit, station: pipes.at(-1)!.pipe }; };
  const text = await next(); text.ws.send('{"t":"hello"}'); assert.equal(await text.ended, '4008 text');
  // Someone who takes a minute to type a name pings all the while. That is no reason to send them away, a flood is.
  const typing = await next(); for (let i = 0; i < 30; i++) typing.ws.send('ping'); typing.ws.send(bytes(10)); typing.ws.send('ping');
  await until(() => typing.texts.length > 31, 'every answer'); assert.equal(typing.ws.readyState, WebSocket.OPEN);
  for (let i = 0; i < 60; i++) typing.ws.send('ping'); assert.equal(await typing.ended, '4008 fast');
  await assert.rejects(connect(origin), 'Nobody floods twice in a row.'); await pause(rules.windowMs);
  const many = await next(); for (let i = 0; i < 21; i++) many.ws.send(bytes(10)); assert.equal(await many.ended, '4008 fast');
  const much = await next(); much.ws.send(bytes(10_000)); much.ws.send(bytes(7000)); assert.equal(await much.ended, '4009 big');
  const big = await next(); big.admit(); big.ws.send(bytes(65_536)); big.ws.send(bytes(65_537)); assert.equal(await big.ended, '4009 big');
  const huge = await next(); huge.admit(); huge.ws.send(bytes(200_000)); assert.match(await huge.ended, /^1009/);

  // One that was let in has room for a whole service, but not all of it at once.
  const inside = await next(); inside.admit();
  for (let round = 0; round < 3; round++) { for (let i = 0; i < 45; i++) inside.ws.send(bytes(400)); await pause(450); }
  assert.equal(inside.ws.readyState, WebSocket.OPEN); for (let i = 0; i < 70; i++) inside.ws.send(bytes(1)); assert.equal(await inside.ended, '4008 fast'); await pause(rules.windowMs);

  const silent = await connect(origin), began = performance.now(); assert.equal(await silent.ended, '1001 silent'); assert.ok(performance.now() - began > 250);
  // It stopped reading. What waits for it must not grow for ever.
  const slow = await next(); slow.admit(); (slow.ws as unknown as { _socket: net.Socket })._socket.pause();
  let sent = 0; while (!slow.station.closed && sent < 500) { slow.station.send(bytes(60_000)); if (++sent % 10 === 0) await pause(1); }
  assert.ok(slow.station.closed && sent > 5, `${sent}`); slow.ws.terminate();
  // Links from before the key was replaced.
  const old = await connect(origin, { route: (await openStationKey(await createStationKey())).route });
  assert.deepEqual([old.texts, await old.ended], [['{"t":"station","on":false,"local":true}'], '4001 unknown']);
});

test('it follows the computer’s networks and certificates', async t => {
  const { local, origin, port, ready, station } = await fixture(t); local.want(true); await local.view();
  const phone = await connect(origin);
  // The computer’s own hotspot was turned on. The first phone stays connected.
  const both = certificate(['127.0.0.1', '192.168.2.1']), hotspot = `https://localhost:${port}`;
  station.now = { ...ready, ...both, networks: [...ready.networks, { address: 'localhost', hotspot: true }] };
  assert.deepEqual((await local.view()).addresses, [{ address: '127.0.0.1', hotspot: false, origin }, { address: 'localhost', hotspot: true, origin: hotspot }]);
  assert.deepEqual([(await request(origin)).status, (await request(hotspot)).status, phone.ws.readyState], [200, 200, WebSocket.OPEN]);
  assert.equal((await request(origin, '/', { headers: { origin: hotspot } })).status, 403, 'Each address is a page of its own.');
  const socket = tls.connect({ host: '127.0.0.1', port, ca: authority.certPem }); await once(socket, 'secureConnect');
  assert.equal(socket.getPeerX509Certificate()!.checkIP('192.168.2.1'), '192.168.2.1', 'New connections get the new certificate.'); socket.destroy();

  // The Wi-Fi drops for a moment. It isn’t offered then, and the phone notices nothing.
  const only = (networks: typeof ready.networks) => { station.now = networks.length ? { ...ready, ...both, networks } : { status: 'off', reason: 'no-network' }; };
  only([{ address: 'localhost', hotspot: true }]); assert.deepEqual((await local.view()).addresses.map(({ address }) => address), ['localhost']);
  only([]); await logged(t, async () => { const { on, issue, addresses } = await local.view(); assert.deepEqual([on, issue, addresses], [false, 'no-network', []]); });
  only(ready.networks); assert.equal((await local.view()).on, true); await pause(100); await talk(phone.pipe);
  // It is really gone, and nobody had to look for that.
  only([{ address: 'localhost', hotspot: true }]); assert.equal(await phone.ended, '4001 left'); await assert.rejects(request(origin), { code: 'ECONNREFUSED' });
  assert.equal((await request(hotspot)).status, 200);
  // Another port.
  const other = await freePort(); station.now = { ...ready, port: other };
  assert.deepEqual((await local.view()).addresses.map(({ origin: value }) => value), [`https://127.0.0.1:${other}`]); await assert.rejects(request(hotspot), { code: 'ECONNREFUSED' });
  const { loads } = station; await until(() => station.loads > loads + 1, 'another look');
  local.want(false); await local.view(); const quiet = station.loads; await pause(150); assert.equal(station.loads, quiet, 'Nobody needs it, so nothing is looked at.');
  // Many windows that ask after every change cost one look.
  const { local: busy, station: asked } = await fixture(t, { times: { look: 60_000, away: 60_000, fresh: 200 } });
  for (let i = 0; i < 20; i++) await busy.view(); assert.equal(asked.loads, 1);
  busy.want(true); assert.deepEqual([(await busy.view()).on, asked.loads], [true, 2], 'What changed here counts at once.');
  await pause(220); await Promise.all([busy.view(), busy.view(), busy.view()]); assert.equal(asked.loads, 3, 'Also when they ask in the same moment.');
});

test('it says when phones can find this computer somewhere else, also when nobody asks', async t => {
  const { local, ready, station } = await fixture(t); let news = 0; const stop = local.subscribe(() => { news++; });
  local.want(true); await until(() => news === 1, 'its address'); await pause(150); assert.equal(news, 1, 'Looking again and finding the same is no news.');
  // Someone turns on the computer’s own hotspot while Share remote is open.
  station.now = { ...ready, networks: [...ready.networks, { address: 'localhost', hotspot: true }] }; await until(() => news === 2, 'the hotspot');
  assert.deepEqual((await local.view()).addresses.map(({ hotspot }) => hotspot), [false, true]);
  await logged(t, async () => { station.now = { status: 'off', reason: 'no-network' }; await until(() => news === 3, 'the end of every network'); });
  assert.deepEqual([(await local.view()).on, (await local.view()).issue, news], [false, 'no-network', 3]);
  stop(); station.now = ready; await until(async () => (await local.view()).on); await pause(100); assert.equal(news, 3);
});

test('every reason why it isn’t there, and setting it up', async t => {
  const { local, origin, port, ready, station } = await fixture(t);
  const lines = await logged(t, async () => {
    for (const [reason, canSetUp] of [['not-set-up', true], ['no-network', false], ['address-changed', true], ['expired', true], ['replaced', true], ['damaged', true]] as const) {
      station.now = { status: 'off', reason };
      assert.deepEqual(await local.view(), { on: false, issue: reason, canSetUp, fingerprint: null, addresses: [] });
    }
    local.want(true); await local.view(); await assert.rejects(request(origin), { code: 'ECONNREFUSED' });
    await local.setUp(); assert.deepEqual([station.setups, (await local.view()).on, (await request(origin)).status], [1, true, 200]);
    assert.equal(String(await local.certificate()), authority.certPem);

    local.want(false); await local.view();
    const taken = http.createServer().listen(port, '127.0.0.1'); await once(taken, 'listening'); local.want(true);
    const busy = await local.view(); assert.deepEqual([busy.on, busy.issue, busy.canSetUp, busy.fingerprint], [false, 'port-busy', false, ready.fingerprint]);
    // 192.0.2.1 is no address of any computer, like that of a hotspot that was just turned off.
    station.now = { ...ready, networks: [...ready.networks, { address: '192.0.2.1', hotspot: true }] }; assert.equal((await local.view()).issue, 'port-busy');
    station.now = { ...ready, networks: [{ address: '192.0.2.1', hotspot: true }] }; assert.equal((await local.view()).issue, 'no-network');
    station.now = ready; taken.close(); await once(taken, 'close'); await until(async () => (await local.view()).on, 'the free port');
    // One of two is enough.
    station.now = { ...ready, networks: [...ready.networks, { address: '192.0.2.1', hotspot: true }] }; assert.deepEqual([(await local.view()).on, (await local.view()).issue], [true, null]);

    for (const broken of [{ cert: Buffer.from('no certificate') }, { key: Buffer.from('no key') }, { key: certificate().key }]) {
      local.want(false); await local.view(); station.now = { ...ready, ...broken }; local.want(true);
      assert.deepEqual([(await local.view()).on, (await local.view()).issue], [false, 'damaged']);
    }
  });
  assert.ok(lines.length > 5 && lines.every(line => line.startsWith('[remote] ') && !line.includes('127.0.0.1')), lines.join('\n'));
  assert.deepEqual(['EADDRINUSE', 'EACCES', 'EPERM', 'EADDRNOTAVAIL', undefined].map(code => listenIssue(code)), ['port-busy', 'port-reserved', 'port-reserved', 'no-network', 'port-busy'], 'Windows refuses the ports it keeps for itself with EACCES.');
});

test('setting up can fail, and says so in words for the operator', async t => {
  const { ProductionError } = await import('../src/production-store.js');
  const { local, station } = await fixture(t);
  station.setup = async () => { throw new ProductionError(409, 'Connect this computer to a network.'); };
  await assert.rejects(local.setUp(), { status: 409, message: 'Connect this computer to a network.' });
  station.setup = async () => { throw Object.assign(new Error('EACCES: /Users/someone/secret'), { code: 'EACCES' }); };
  await logged(t, () => assert.rejects(local.setUp(), (error: Error & { status: number }) => error.status === 503 && !error.message.includes('someone')));
  station.load = async () => { throw new Error('unreadable'); };
  local.want(true); assert.equal((await local.view()).on, false, 'Looking never fails.');
});

test('with the station’s real certificates: trust once, and it goes on working on another network', async t => {
  const folder = await testTempDir('lumen-remote-station-'), port = await freePort(), origin = `https://127.0.0.1:${port}`;
  let address = '192.168.50.4';
  const interfaces = () => ({ en0: [{ address, netmask: '255.255.255.0', family: 'IPv4' as const, mac: '', internal: false, cidr: `${address}/24` }] });
  // Certificates always cover 127.0.0.1 too, so the test can use them without a network.
  const here = (remote: StationRemote): StationRemote => remote.status === 'off' ? remote : { ...remote, port, networks: [{ address: '127.0.0.1', hotspot: false }] };
  const { local } = await fixture(t, { source: {
    load: async () => here(await loadStationRemote(folder, { interfaces: interfaces() })), setup: async () => here(await setupStationRemote(folder, { interfaces: interfaces() })), certificate: () => stationRemoteCertificate(folder),
  } });
  local.want(true); const before = await local.view(); assert.deepEqual([before.on, before.issue, before.canSetUp, await local.certificate()], [false, 'not-set-up', true, null]);
  await local.setUp(); const { on, fingerprint } = await local.view(), ca = String(await local.certificate());
  assert.ok(on && !ca.includes('PRIVATE')); assert.equal(fingerprint, new X509Certificate(ca).fingerprint256);
  await talk((await connect(origin, { ca })).pipe);
  address = '10.0.0.7'; assert.equal((await local.view()).fingerprint, fingerprint);
  const socket = tls.connect({ host: '127.0.0.1', port, ca }); await once(socket, 'secureConnect');
  assert.equal(socket.getPeerX509Certificate()!.checkIP('10.0.0.7'), '10.0.0.7'); socket.destroy();
  await talk((await connect(origin, { ca })).pipe);
});

test('an administrator’s own address: always on, with the same page and the same conversation', async t => {
  const folder = await testTempDir('lumen-remote-gateway-'), port = await freePort(), files = { key: path.join(folder, 'key.pem'), cert: path.join(folder, 'cert.pem') }, pair = certificate();
  await fs.writeFile(files.key, pair.key, { mode: 0o600 }); await fs.writeFile(files.cert, pair.cert);
  const env = { LUMEN_MOBILE_ORIGIN: `https://localhost:${port}`, LUMEN_MOBILE_HOST: '127.0.0.1', LUMEN_MOBILE_PORT: String(port), LUMEN_MOBILE_TLS_KEY: files.key, LUMEN_MOBILE_TLS_CERT: files.cert };
  const gateway = await remoteGatewayFromEnv(env), { local } = await fixture(t, { source: gateway! });
  // It is wanted by nobody, and still there.
  assert.deepEqual(await local.view(), { on: true, issue: null, canSetUp: false, fingerprint: null, addresses: [{ address: 'localhost', hotspot: false, origin: `https://localhost:${port}` }] });
  local.want(false); await local.view();
  const ask = (host: string) => new Promise<number>((done, no) => { https.get({ host: '127.0.0.1', port, servername: 'localhost', headers: { host }, ca: authority.certPem, agent: false }, answer => { answer.resume(); done(answer.statusCode!); }).once('error', no); });
  assert.deepEqual([await ask(`localhost:${port}`), await ask(`127.0.0.1:${port}`)], [200, 421]);
  const ws = new WebSocket(`wss://127.0.0.1:${port}/v1/phone/${key.route}`, { ca: authority.certPem, servername: 'localhost', headers: { host: `localhost:${port}`, origin: `https://localhost:${port}` } } as object);
  const pipe = new RemotePipe({ send: bytes => ws.send(bytes), close: () => ws.close() }), [first] = await once(ws, 'message'); assert.equal(String(first), '{"t":"station","on":true,"local":true}');
  ws.on('message', (data: Buffer, binary) => { if (binary) pipe.received(new Uint8Array(data)); }); await talk(pipe);
  await assert.rejects(local.setUp(), { status: 409, message: 'This computer’s own address for phones is set up by its administrator.' }); assert.equal(await local.certificate(), null);

  // Its certificate doesn’t belong to its key. The station runs all the same.
  await local.close(); await logged(t, async () => {
    const { local: broken } = await fixture(t, { source: { ...gateway!, key: certificate().key } }), { on, issue, canSetUp } = await broken.view();
    assert.deepEqual([on, issue, canSetUp], [false, 'damaged', false]);
  });
  // The port is free again later: nobody has to restart Lumen for it.
  const taken = net.createServer().listen(port, '127.0.0.1'); await once(taken, 'listening');
  await logged(t, async () => { const { local: second } = await fixture(t, { source: gateway! }); assert.equal((await second.view()).issue, 'port-busy'); taken.close(); await until(async () => (await second.view()).on, 'the port'); });

  assert.equal(await remoteGatewayFromEnv({}), undefined);
  assert.equal((await remoteGatewayFromEnv({ ...env, LUMEN_MOBILE_ORIGIN: 'https://station.example.org', LUMEN_MOBILE_PORT: '443', LUMEN_MOBILE_HOST: undefined }))!.host, '0.0.0.0');
  for (const wrong of [{ LUMEN_MOBILE_TLS_KEY: undefined }, { LUMEN_MOBILE_ORIGIN: `http://localhost:${port}` }, { LUMEN_MOBILE_ORIGIN: `https://localhost:${port}/remote` }, { LUMEN_MOBILE_ORIGIN: `https://someone@localhost:${port}` }, { LUMEN_MOBILE_ORIGIN: 'https://localhost' }, { LUMEN_MOBILE_PORT: '0' }, { LUMEN_MOBILE_PORT: 'x' }, { LUMEN_MOBILE_TLS_CERT: path.join(folder, 'gone.pem') }]) await assert.rejects(remoteGatewayFromEnv({ ...env, ...wrong }), JSON.stringify(wrong));
  await assert.rejects(remoteGatewayFromEnv({ LUMEN_MOBILE_PORT: '4433' }), /HTTPS origin/);
  if (process.platform !== 'win32') { await fs.chmod(files.key, 0o644); await assert.rejects(remoteGatewayFromEnv(env), /mode 600/); }
});

test('an error in what handles a phone ends that phone, and the others and the server go on', async t => {
  let bad = ''; const pipes: RemotePipe[] = [], breaks = (what: string) => { if (bad === what) throw new Error(`${what} failed`); };
  const rules = { ...LOCAL_RULES, get waiting() { breaks('request'); return LOCAL_RULES.waiting; }, get mostEach() { breaks('connection'); return LOCAL_RULES.mostEach; }, get silentMs() { breaks('greeting'); return LOCAL_RULES.silentMs; } };
  const { local, origin, port } = await fixture(t, { rules, accept: (pipe, _way, admit) => {
    if (bad === 'accept') throw new Error('accept failed');
    if (bad === 'promise') return Promise.reject(new Error('accept failed later'));
    const mine = bad; pipes.push(pipe); admit(); pipe.read(bytes => { if (mine === 'message') throw new Error('reader failed'); pipe.send(bytes); }, () => { if (mine === 'end') throw new Error('closer failed'); });
  } });
  const lines = await logged(t, async () => {
    local.want(true); await local.view(); const good = await connect(origin);
    const echo = async (value: number) => { const answer = new Promise(done => good.pipe.read(bytes => done(bytes[0]), null)); good.pipe.send(Uint8Array.of(value)); assert.equal(await answer, value); };
    for (bad of ['accept', 'promise']) assert.equal(await (await connect(origin)).ended, '4002 ended', bad);
    for (bad of ['request', 'connection']) await assert.rejects(request(origin), { code: 'ECONNRESET' }, bad);
    bad = 'greeting'; await assert.rejects(connect(origin), bad); bad = '';
    bad = 'message'; const reader = await connect(origin); reader.ws.send(Uint8Array.of(1)); assert.equal(await reader.ended, '4002 ended');
    bad = 'end'; const [closer, leaver] = [await connect(origin), await connect(origin)]; closer.ws.terminate(); leaver.ws.send('nonsense'); assert.equal(await leaver.ended, '4008 text'); await echo(7);
    // Sockets that break off at every step, before and after they agreed on the encryption.
    const raw = async (text: string, how: 'destroy' | 'resetAndDestroy', plain = false) => {
      const socket = net.connect(port, '127.0.0.1'); socket.on('error', () => {}); await once(socket, 'connect');
      const inner = plain ? socket : tls.connect({ socket, ca: authority.certPem, servername: '' }); inner.on('error', () => {}); if (!plain) await once(inner, 'secureConnect');
      if (text) inner.write(text, 'latin1'); await pause(10); socket[how]();
    };
    for (const text of ['', 'GET / HTTP/1.1\r\n\r\n', '\x16\x03\x01\x02\x00\x01\x00\x01\xfc\x03\x03', '\x16\x03\x01\x00\x05hello']) for (const how of ['destroy', 'resetAndDestroy'] as const) await raw(text, how, true);
    const upgrade = (route: string) => `GET /v1/phone/${route} HTTP/1.1\r\nHost: ${new URL(origin).host}\r\nOrigin: ${origin}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`;
    for (const text of ['', 'GET / HT', 'nonsense\r\n\r\n', `GET / HTTP/1.1\r\nHost: ${new URL(origin).host}\r\n\r\n`, upgrade('short'), upgrade(key.route), `${upgrade(key.route)}\x81\x05hello`, `${upgrade(key.route)}\xff\xff\xff\xff\xff\xff`, upgrade(key.route).replace('13', '99')]) for (const how of ['destroy', 'resetAndDestroy'] as const) await raw(text, how);
    await pause(100); await echo(8); assert.equal((await request(origin)).status, 200);
    // Everyone leaves at once, and those that fail on the way out don't keep the rest from hearing it.
    const last = await connect(origin); bad = ''; const other = await connect(origin); local.want(false);
    assert.deepEqual(await Promise.all([good.ended, last.ended, other.ended]), ['4001 left', '4001 left', '4001 left']);
  });
  for (const what of ['accept failed', 'accept failed later', 'request failed', 'connection failed', 'greeting failed', 'reader failed', 'closer failed']) assert.ok(lines.some(line => line.startsWith('[remote] ') && line.includes(what)), what);
});

test('a server that can’t take a connection goes on with the ones it has', async t => {
  const servers: https.Server[] = [], create = https.createServer.bind(https);
  t.mock.method(https, 'createServer', (...values: Parameters<typeof https.createServer>) => { const server = create(...values); servers.push(server); return server; });
  const { origin, local } = await fixture(t); await local.view(); assert.equal(servers.length, 0, 'Nobody needs it yet.');
  local.want(true); await local.view(); const phone = await connect(origin);
  // Too many open files, for example.
  servers[0].emit('error', Object.assign(new Error('accept'), { code: 'EMFILE' })); servers[0].emit('clientError', new Error('nonsense'), new net.Socket());
  await pause(100); await talk(phone.pipe); assert.deepEqual([servers.length, (await request(origin)).status], [1, 200]);
});

test('close() is done in time, with phones, half-open and silent connections', async t => {
  const { local, origin, port, channels } = await fixture(t); local.want(true); await local.view();
  const phones = [await connect(origin), await connect(origin)]; for (const phone of phones) await talk(phone.pipe);
  const silent = net.connect(port, '127.0.0.1'); silent.on('error', () => {}); await once(silent, 'connect'); const hanging = await connect(origin); (hanging.ws as unknown as { _socket: net.Socket })._socket.pause();
  const waiting = tls.connect({ host: '127.0.0.1', port, ca: authority.certPem }); waiting.on('error', () => {}); await once(waiting, 'secureConnect'); waiting.write('POST /v1/ticket HTTP/1.1\r\n');
  const began = performance.now(); await Promise.all([local.close(), local.close()]);
  assert.ok(performance.now() - began < 500, `${performance.now() - began} ms`);
  assert.deepEqual([await phones[0].ended, await phones[1].ended, channels.every(channel => channel.closed)], ['4001 left', '4001 left', true]);
  await assert.rejects(request(origin), { code: 'ECONNREFUSED' });
  local.want(true); assert.equal((await local.view()).on, false); await pause(100); await assert.rejects(request(origin), { code: 'ECONNREFUSED' }); hanging.ws.terminate();
});

test('nobody in the building can use up the station’s connections', async t => {
  const { local, origin, port } = await fixture(t, { rules: { ...LOCAL_RULES, greetMs: 1000, requestMs: 1500, checkMs: 200 } }); local.want(true); await local.view();
  // They connect and say nothing, or agree on the encryption and say nothing, or begin to ask and stop there.
  const sockets = Array.from({ length: 140 }, (_, i) => { const socket = net.connect(port, '127.0.0.1'); socket.on('error', () => {}); if (i % 3) tls.connect({ socket, ca: authority.certPem, servername: '' }, function (this: tls.TLSSocket) { if (i % 3 === 2) this.write('POST /v1/ticket HTTP/1.1\r\nHost: '); }).resume().on('error', () => {}); return socket; });
  t.after(() => { for (const socket of sockets) socket.destroy(); });
  let open = sockets.length; for (const socket of sockets) socket.on('close', () => { open--; });
  await until(() => open <= 128, 'the limit'); await pause(200); assert.equal(open, 128, 'One address holds at most 128 connections.');
  await assert.rejects(request(origin));
  await until(() => open === 0, 'the silent ones to be closed', 6000);
  assert.equal((await request(origin)).status, 200);
  // One letter at a time is never silent, and never done.
  const slow = tls.connect({ host: '127.0.0.1', port, ca: authority.certPem }), began = performance.now(); slow.resume().on('error', () => {}); await once(slow, 'secureConnect');
  slow.write('GET / HTTP/1.1\r\nX: '); const letters = setInterval(() => slow.write('x'), 100); await new Promise(done => slow.once('close', done)); clearInterval(letters);
  assert.ok(performance.now() - began < 3000);
});

/** A client that isn't a browser: it says exactly this, and hears how it ends. */
async function raw(origin: string, text: string | Buffer, { ms = 1500, crumbs = 0 } = {}) {
  const socket = tls.connect({ host: '127.0.0.1', port: Number(new URL(origin).port), ca: authority.certPem }), began = performance.now(); let said = '', open = true;
  socket.on('error', () => {}); socket.on('data', chunk => { said += chunk.toString('latin1'); }); socket.on('close', () => { open = false; });
  await once(socket, 'secureConnect'); socket.write(text);
  // Each byte sealed by itself.
  for (let i = 0; i < crumbs && open; i++) await new Promise(done => socket.write(Buffer.alloc(1), done));
  while (open && performance.now() - began < ms) await pause(5);
  socket.destroy(); return { said, open, answers: said.split('HTTP/1.1 ').length - 1 };
}
const greeting = (origin: string, route = key.route) => `GET /v1/phone/${route} HTTP/1.1\r\nHost: ${new URL(origin).host}\r\nOrigin: ${origin}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`;
/** A frame the way a phone sends it, masked with zeros. */
const frame = (first: number, bytes: Buffer) => Buffer.concat([Buffer.from(bytes.length < 126 ? [first, 128 | bytes.length] : [first, 254, bytes.length >> 8, bytes.length & 255]), Buffer.alloc(4), bytes]);

test('requests: a flood ends with the connection it came on, and so do bodies that nobody wants', async t => {
  const rules = { ...LOCAL_RULES, asks: 60, windowMs: 400 }, { local, origin } = await fixture(t, { rules }); local.want(true); await local.view();
  const ask = (more = '') => `GET / HTTP/1.1\r\nHost: ${new URL(origin).host}\r\n${more}\r\n`, again = async () => { await pause(rules.windowMs + 20); assert.equal((await request(origin)).status, 200, 'It is over with the window.'); };
  // Some browsers ask for a few things in one go.
  assert.deepEqual(await raw(origin, ask().repeat(8) + ask('Connection: close\r\n')).then(({ open, answers }) => [open, answers]), [false, 9]);
  for (const flood of [ask().repeat(3000), ask('Expect: more\r\n').repeat(3000), ask().replace('GET / ', 'GET /x ').repeat(3000), 'GET / HTTP/1.0\r\nConnection: keep-alive\r\n\r\n'.repeat(3000)]) {
    const { open, answers } = await raw(origin, flood); assert.ok(!open && answers <= 16, `${flood.slice(0, 60)}: ${answers} answers, ${open}`);
    await assert.rejects(request(origin), 'Whoever floods has nothing left for a while.'); await again();
  }
  // One after the other, as fast as it goes.
  const agent = new https.Agent({ keepAlive: true, maxSockets: 1, ca: authority.certPem }); let answered = 0;
  const next = () => new Promise<void>((done, no) => { https.get(origin, { agent }, answer => { answered++; answer.resume(); answer.once('end', done); }).once('error', no); });
  await assert.rejects((async () => { for (let i = 0; i < 2000; i++) await next(); })()); agent.destroy();
  assert.ok(answered > 40 && answered <= 2 * rules.asks, `${answered}`); await again();
  // Nobody wants this, so nobody reads it.
  for (const method of ['POST /x', 'GET /', 'POST /v1/ticket']) {
    const { open, answers } = await raw(origin, `${method} HTTP/1.1\r\nHost: ${new URL(origin).host}\r\nContent-Length: 1000000000\r\n\r\n${'x'.repeat(100_000)}`); assert.deepEqual([method, open, answers], [method, false, 1]);
  }
  await again();
});

test('a whole team can open the page within a few seconds, also when a router makes them all look like one phone', async t => {
  const { local, origin } = await fixture(t); local.want(true); await local.view();
  // What Chrome does: six connections for the page’s files, and one more for its socket.
  const files = ['/', '/check.js', '/icon.png', '/favicon.svg', '/assets/index-1a2b.js', '/assets/index-1a2b.css', '/assets/inter.woff2', '/remote'], began = performance.now();
  for (let wave = 0; wave < 3; wave++) await Promise.all(Array.from({ length: 16 }, async () => {
    const agent = new https.Agent({ keepAlive: true, maxSockets: 6, ca: authority.certPem });
    const statuses = await Promise.all(files.map(name => new Promise<number>((done, no) => { https.get(`${origin}${name}`, { agent }, answer => { answer.resume(); answer.once('end', () => done(answer.statusCode!)); }).once('error', no); })));
    agent.destroy(); assert.ok(statuses.every(status => status === 200), `${statuses}`);
    const { ws } = await connect(origin); ws.close(); await once(ws, 'close');
  }));
  assert.ok(performance.now() - began < LOCAL_RULES.windowMs, 'All of them had to share one share.');
});

test('sockets: everything a phone sends counts, in pieces or whole, also after it was sent away', async t => {
  const rules = { ...LOCAL_RULES, closeMs: 100, frames: 100, windowMs: 200 }, { local, origin } = await fixture(t, { rules, accept: (pipe, _way, admit) => { admit(); pipe.read(bytes => pipe.send(bytes), () => {}); } });
  local.want(true); await local.view();
  // What the station’s sockets had to handle.
  let handled = 0; const emit = WebSocket.prototype.emit;
  t.mock.method(WebSocket.prototype, 'emit', function (this: WebSocket, ...values: Parameters<typeof emit>) { if ((this as unknown as { _isServer: boolean })._isServer && ['message', 'ping', 'pong'].includes(String(values[0]))) handled++; return emit.apply(this, values); });
  const flood = async (what: string, route: string, ...frames: Buffer[]) => {
    handled = 0; const { said, open } = await raw(origin, Buffer.concat([Buffer.from(greeting(origin, route)), ...frames]));
    assert.ok(!open, `${what}: it is still connected.`);
    // Only what is here already is still looked at: 128 KB of more than a megabyte.
    assert.ok(handled < 25_000, `${what}: ${handled}`); await pause(rules.windowMs); return said;
  };
  const many = (one: Buffer) => Buffer.concat(Array(200_000).fill(one)), message = frame(0x82, Buffer.from([1])), text = frame(0x81, Buffer.from('x'));
  // It never answers the goodbye, and that takes nobody 30 seconds.
  for (const [what, one] of [['messages', message], ['answers to no question', frame(0x8a, Buffer.alloc(0))], ['pings', frame(0x89, Buffer.alloc(0))]] as const) {
    if (what !== 'pings') assert.match(await flood(what, key.route, many(one)), /\x0f\xa8fast$/); else await flood(what, key.route, many(one));
    assert.match(await flood(`${what} after a goodbye`, key.route, text, many(one)), /\x0f\xa8text$/);
    assert.match(await flood(`${what} at another address`, 'A'.repeat(22), many(one)), /"on":false,"local":true\}\x88\x09\x0f\xa1unknown$/);
  }
  // Networks and browsers cut messages into a few pieces, never into thousands.
  const whole = await connect(origin), answer = new Promise<number>(done => whole.pipe.read(bytes => done(bytes.length), null));
  for (let i = 0; i < 40; i++) whole.ws.send(Buffer.alloc(1600), { fin: i === 39 }); assert.equal(await answer, 64_000);
  await flood('a message in pieces', key.route, frame(0x02, Buffer.alloc(0)), Buffer.concat(Array(15_000).fill(frame(0x00, Buffer.alloc(0)))));
  const start = Buffer.from([0x82, 0xfe, 0xff, 0xff, 0, 0, 0, 0]);
  assert.equal((await raw(origin, Buffer.concat([Buffer.from(greeting(origin)), start]), { crumbs: 100, ms: 300 })).open, true);
  assert.equal((await raw(origin, Buffer.concat([Buffer.from(greeting(origin)), start]), { crumbs: 2000 })).open, false);
  whole.ws.close();
});
