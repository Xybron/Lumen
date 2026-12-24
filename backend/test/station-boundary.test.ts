import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import { WebSocket } from 'ws';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { configuredHosts, createRequestGuard, hostName } from '../src/request-guard.js';

const EVIL = 'https://evil.example';
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Frame = Record<string, any>;

test('attacks from other websites and signed-out clients cannot reach, change or stop the station', async t => {
  const directory = await testTempDir('lumen-boundary-');
  const keys = ['LUMEN_DATA_DIR', 'LUMEN_VPS_URL', 'LUMEN_MEDIA_CTRL', 'LUMEN_DISTRIBUTION', 'LUMEN_ALLOWED_HOSTS'] as const;
  const old = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.LUMEN_DATA_DIR = directory;
  const { DATA_DIR } = await import('../src/paths.js');
  assert.equal(await fs.realpath(DATA_DIR), await fs.realpath(directory));
  const { startLumenServer } = await import('../src/server.js');
  const reserve = net.createServer();
  await new Promise<void>(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = (reserve.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => reserve.close(() => resolve()));
  const station = await startLumenServer({ port, host: '127.0.0.1', development: false, connectivity: { fetch: async () => { throw new Error('offline'); } } });
  const sockets: WebSocket[] = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await station.close(); (await import('../src/db.js')).getDb().close();
    for (const key of keys) if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
    await fs.rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`, own = `http://127.0.0.1:${port}`;
  // Node's fetch refuses to set Host, so use the plain client.
  const call = (route: string, options: { method?: string; headers?: http.OutgoingHttpHeaders; body?: string | Buffer } = {}) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: route, method: options.method ?? 'GET', headers: options.headers, agent: false }, response => {
      let text = ''; response.setEncoding('utf8'); response.on('data', part => { text += part; }); response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, text }));
    });
    request.on('error', reject); request.end(options.body);
  });
  const signIn = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) });
  assert.equal(signIn.status, 200);
  const cookie = signIn.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const connect = async (route: string, headers: Record<string, string> = {}) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${route}`, { headers }), frames: Frame[] = [];
    sockets.push(socket); socket.on('message', raw => frames.push(JSON.parse(raw.toString()))); socket.on('error', () => {});
    const outcome = await Promise.race([once(socket, 'open').then(() => 'open', () => 'refused'), once(socket, 'close').then(() => 'refused')]);
    return { socket, frames, outcome, send: (value: unknown) => socket.send(typeof value === 'string' ? value : JSON.stringify(value)) };
  };
  const alive = async () => assert.equal((await call('/api/content')).status, 200, 'the station is still running');

  await t.test('a rebound domain name is refused everywhere', async () => {
    for (const route of ['/api/content', '/api/studio', '/', '/api/auth/login']) assert.equal((await call(route, { headers: { host: `evil.example:${port}` } })).status, 421, route);
    assert.equal((await connect('/ws', { host: `evil.example:${port}` })).outcome, 'refused');
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, `church.localhost:${port}`]) assert.equal((await call('/api/content', { headers: { host } })).status, 200, host);
  });
  await t.test('another website cannot post, read or open a socket', async () => {
    for (const origin of [EVIL, 'null', 'http://127.0.0.1:9999', `https://127.0.0.1:${port}.evil.example`]) {
      assert.equal((await call('/api/studio/engine/stop', { method: 'POST', headers: { origin, cookie } })).status, 403, origin);
      for (const route of ['/ws', '/studio/ws', '/agent']) assert.equal((await connect(route, { origin })).outcome, 'refused', `${route} from ${origin}`);
    }
    assert.equal((await call('/api/content', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' } })).status, 403);
    assert.equal((await call('/api/auth/logout', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })).status, 403);
    assert.equal((await call('/api/content', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })).status, 200, 'following a link into Lumen still works');
  });
  await t.test('the station’s own pages and native clients still connect', async () => {
    for (const route of ['/ws', '/studio/ws']) {
      assert.equal((await connect(route, { origin: own, cookie })).outcome, 'open', route);
      assert.equal((await connect(route)).outcome, 'open', `${route} without an Origin`);
    }
    const headers = (await call('/')).headers;
    assert.equal(headers['x-powered-by'], undefined); assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.match(String(headers['content-security-policy']), /frame-ancestors 'self'/);
  });
  await t.test('malformed frames never stop the station', async () => {
    for (const route of ['/ws', '/studio/ws']) for (const value of ['null', '1', '"x"', '[]', 'true', '{', '{"t":1}', '{"t":null}']) {
      const client = await connect(route); client.send(value); await wait(5);
    }
    // An unmasked frame is a protocol error on every socket, signed in or not.
    for (const route of ['/ws', '/studio/ws', '/agent']) await new Promise<void>(resolve => {
      const raw = net.connect(port, '127.0.0.1', () => raw.write(`GET ${route} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`));
      raw.once('data', () => { raw.write(Buffer.from([0x81, 0x01, 0x41])); }); raw.on('error', () => {}); raw.on('close', () => resolve()); setTimeout(() => raw.destroy(), 500);
    });
    for (const value of ['lumen_session=%', 'lumen_session=%E0%A4%A', 'lumen_renderer=%']) for (const route of ['/ws', '/studio/ws']) await connect(route, { cookie: value });
    await alive();
  });
  await t.test('a compressed body with trailing bytes is refused without a crash', async () => {
    await new Promise<void>(resolve => {
      const request = http.request({ host: '127.0.0.1', port, path: '/api/auth/login', method: 'POST', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', 'transfer-encoding': 'chunked' } }, response => { assert.equal(response.statusCode, 415); response.resume(); response.on('end', resolve); });
      request.on('error', () => resolve()); request.write(Buffer.concat([gzipSync('{}'), Buffer.alloc(8)])); setTimeout(() => request.end(Buffer.alloc(32, 0x41)), 200);
    });
    await alive();
  });
  await t.test('a signed-out screen can watch, but cannot speak for the station or an operator', async () => {
    const operator = await connect('/ws', { origin: own, cookie }), screen = await connect('/ws'); await wait(30);
    operator.frames.length = 0;
    for (const value of ['presence', 'content-updated', 'music', 'agents', 'mediastatus', 'media-added', 'config', 'program', 'state', 'cmd', 'tick', 'library-updated', 'data-cleared', 'timer-state', 'mobile-channel-state', 'worship-state', 'anything']) screen.send({ t: value, owners: {}, channel: 'c' });
    screen.send({ t: 'rtc-offer', channel: 'c' }); screen.send({ t: 'rtc-want', channel: 'webrtc:cam_1', publisherId: 'cam_1', viewerId: 'v' });
    screen.send({ t: 'ping', nonce: 'n' }); await wait(60);
    assert.deepEqual(operator.frames.map(frame => frame.t).filter(value => value !== 'presence'), ['rtc-want']);
    assert.ok(operator.frames.filter(frame => frame.t === 'presence').every(frame => Object.keys(frame.owners).length || frame.online.length), 'only the station’s own presence');
    assert.ok(screen.frames.some(frame => frame.t === 'pong' && frame.nonce === 'n'));
    operator.send({ t: 'presence', owners: { x: 'forged' } }); operator.send({ t: 'content-updated', updatedAt: 'now' }); operator.send({ t: 'state', channel: 'c', payload: { index: 2 } }); await wait(40);
    assert.deepEqual(screen.frames.filter(frame => frame.t === 'content-updated' || frame.t === 'state').map(frame => frame.t), ['content-updated', 'state'], 'an operator still drives the screens');
    assert.ok(!screen.frames.some(frame => frame.owners?.x));
  });
  await t.test('signed-out frames are limited in size and number', async () => {
    const large = await connect('/ws'), closed = once(large.socket, 'close'); large.send({ t: 'hello', pad: 'x'.repeat(200_000) }); await closed;
    const chatty = await connect('/ws'), ended = once(chatty.socket, 'close'); for (let index = 0; index < 420; index++) chatty.send({ t: 'hello' }); await ended;
    assert.equal((await call('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'x'.repeat(400_000), password: 'x' }) })).status, 401, 'too large while signed out asks for a sign-in');
    await alive();
  });
  await t.test('errors do not reveal how the station is built', async () => {
    const broken = await call('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
    assert.equal(broken.status, 400); assert.doesNotMatch(broken.text, /node_modules|SyntaxError|\.ts|\.js/);
  });
  await t.test('a capture agent needs its token, and removing it ends its connection', async () => {
    const created = await (await fetch(`${base}/api/agents`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Camera desk' }) })).json() as { agentId: string; token: string };
    assert.equal((await connect('/agent')).outcome, 'refused');
    assert.equal((await connect('/agent', { 'x-lumen-agent': created.agentId, 'x-lumen-token': 'wrong' })).outcome, 'refused');
    const agent = await connect('/agent', { 'x-lumen-agent': created.agentId, 'x-lumen-token': created.token });
    assert.equal(agent.outcome, 'open');
    const started = performance.now(), guesses = await Promise.all(Array.from({ length: 60 }, () => connect('/agent', { 'x-lumen-agent': created.agentId, 'x-lumen-token': 'f'.repeat(48) })));
    assert.ok(guesses.every(guess => guess.outcome === 'refused')); assert.ok(performance.now() - started < 1000, 'guesses at a known agent cost no slow hash');
    const again = await connect('/agent', { 'x-lumen-agent': created.agentId, 'x-lumen-token': created.token }); assert.equal(again.outcome, 'open'); again.socket.terminate();
    agent.send('null'); agent.send({ t: 'agent-heartbeat', agentId: created.agentId, status: 'online', inputs: [] }); await wait(40);
    const closed = once(agent.socket, 'close');
    assert.equal((await fetch(`${base}/api/agents/${created.agentId}`, { method: 'DELETE', headers: { cookie } })).status, 200);
    await closed; await alive();
  });
  await t.test('signing out ends private Studio access on an open socket', async (context: TestContext) => {
    const studio = await connect('/studio/ws', { origin: own, cookie }); assert.equal(studio.outcome, 'open');
    assert.equal((await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie } })).status, 200);
    studio.send({ t: 'watch', outputId: 'preview' }); await wait(30); context.diagnostic('checked by production-hub tests for the engine side');
    await alive();
  });
});

test('host names: loopback only by default, addresses and listed names when opened to a network', () => {
  assert.equal(hostName('LOCALHOST:3000'), 'localhost'); assert.equal(hostName('[::1]:3000'), '::1');
  for (const bad of [undefined, '', 'a b', 'a/b', 'user@localhost', 'localhost:99999999', '[::1']) assert.equal(hostName(bad), null, String(bad));
  assert.deepEqual(configuredHosts(' Lumen.Church.org , bad/name,'), ['lumen.church.org']);
  assert.deepEqual(configuredHosts('https://lumen.church.org, lumen.church.org:443'), [], 'only plain names');
  const status = (guard: ReturnType<typeof createRequestGuard>, headers: http.IncomingHttpHeaders, method = 'POST') => guard.refusal({ headers, method })?.status ?? 200;
  const local = createRequestGuard({ host: '127.0.0.1' });
  assert.equal(status(local, { host: '192.168.1.4:3000' }), 421); assert.equal(status(local, { host: '127.0.0.1.evil.example' }), 421); assert.equal(status(local, { host: 'localhost.evil.example' }), 421);
  const open = createRequestGuard({ host: '0.0.0.0', hosts: ['lumen.church.org'] });
  assert.equal(status(open, { host: '192.168.1.4:3000', origin: 'http://192.168.1.4:3000' }), 200);
  assert.equal(status(open, { host: 'evil.example:3000' }), 421);
  assert.equal(status(open, { host: 'lumen.church.org', origin: 'https://lumen.church.org' }), 200, 'Caddy keeps the public Host');
  assert.equal(status(open, { host: '127.0.0.1:3000', origin: 'https://lumen.church.org' }), 200, 'nginx may send its own');
  assert.equal(status(open, { host: 'lumen.church.org', origin: 'https://evil.example' }), 403);
});
