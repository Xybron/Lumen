import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { once } from 'node:events';
import sharp from 'sharp';
import { WebSocket, WebSocketServer } from 'ws';
import type { RemoteChannel, RemoteLinkInfo, RemoteLinks } from '../../shared/remote-control.js';
import { checkRelayChallenge, decodeRelayFrame, encodeRelayFrame, RelayFrame, RemotePipe } from '../../shared/remote-link.js';

// The whole station as it starts on a church's computer, with links made by a signed-in window and phones that come
// through a relay. Only the relay, Lumen's cloud and Studio's engine are played.
for (const key of ['LUMEN_VPS_URL', 'LUMEN_MEDIA_CTRL', 'LUMEN_DISTRIBUTION', 'LUMEN_ALLOWED_HOSTS', 'LUMEN_MOBILE_ORIGIN', 'LUMEN_MOBILE_PORT', 'LUMEN_MOBILE_HOST', 'LUMEN_MOBILE_TLS_KEY', 'LUMEN_MOBILE_TLS_CERT']) delete process.env[key];
// Gives this file a data folder of its own, before the station's modules look for one.
const { Phone, random, until } = await import('./helpers/remote-fakes.js'), directory = process.env.LUMEN_DATA_DIR!;
const { startLumenServer } = await import('../src/server.js');
const { getDb } = await import('../src/db.js'); getDb().close();

await fs.writeFile(path.join(directory, 'content.json'), JSON.stringify({ version: 2, updatedAt: 'now', settings: {}, music: {},
  channels: [{ id: 'verses', name: 'Scripture', kind: 'scripture', playlistId: 'verses' }, { id: 'songs', name: 'Songs', kind: 'lyrics', playlistId: 'songs' }], playlists: [] }));

/** A relay that lets one station in and passes frames on, as the real one does. */
async function playedRelay(t: TestContext) {
  const server = http.createServer(), greeter = new WebSocketServer({ noServer: true }), pipes = new Map<number, RemotePipe>();
  let station: WebSocket | undefined, count = 0;
  server.on('upgrade', (request, socket, head) => greeter.handleUpgrade(request, socket, head, ws => {
    const nonce = random(16), route = request.url!.split('/').at(-1)!; ws.on('error', () => {});
    ws.on('close', () => { if (station === ws) { station = undefined; for (const pipe of pipes.values()) pipe.ended(); pipes.clear(); } });
    ws.on('message', async (data: Buffer, binary: boolean) => {
      if (binary) { const { kind, phone, payload } = decodeRelayFrame(data)!, pipe = pipes.get(phone); if (kind === RelayFrame.DATA) pipe?.received(payload); else { pipes.delete(phone); pipe?.ended(); } return; }
      if (String(data) === 'ping') { ws.send('pong'); return; }
      const said = JSON.parse(String(data));
      if (said.t !== 'proof') return;
      assert.ok(await checkRelayChallenge({ host: request.headers.host!, route, nonce, ...said }), 'the station has the key its address is made from');
      station = ws; ws.send(JSON.stringify({ t: 'ready', stun: [], turn: [], until: 0 }));
    });
    ws.send(JSON.stringify({ t: 'challenge', nonce }));
  }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { for (const ws of greeter.clients) ws.terminate(); server.closeAllConnections(); server.close(); await once(server, 'close'); });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, get on() { return !!station; },
    /** What a phone says hello with, once it opened its socket. */
    open() {
      const number = ++count, to = station!, say = (kind: number, payload?: Uint8Array) => to.send(encodeRelayFrame(kind, number, payload));
      const pipe = new RemotePipe({ send: bytes => say(RelayFrame.DATA, bytes), close: () => say(RelayFrame.CLOSE) });
      pipes.set(number, pipe); say(RelayFrame.OPEN); return { pipe, accept: () => {} };
    },
  };
}
/** What Lumen's cloud answers. The played relay doesn't look at the signature. */
function pass(route: unknown) {
  const iat = Math.floor(Date.now() / 1000), exp = iat + 6 * 3600;
  return { pass: `${Buffer.from(JSON.stringify({ v: 1, route, iat, exp })).toString('base64url')}.signature`, expiresAt: exp * 1000, email: false };
}
async function start(origin: string) {
  const reserve = net.createServer(); reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening');
  const { port } = reserve.address() as AddressInfo; reserve.close(); await once(reserve, 'close');
  const asked: [string, unknown][] = [], base = `http://127.0.0.1:${port}`;
  const station = await startLumenServer({ port, host: '127.0.0.1', development: false, connectivity: { fetch: async () => { throw new Error('offline'); } },
    remote: { origin, request: async (action, body) => { asked.push([action, body]); return pass(body.route); } } });
  const signIn = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) });
  const cookie = signIn.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const call = (to: string, method = 'GET', body?: unknown, headers: Record<string, string> = { cookie }) => fetch(`${base}/api${to}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const links = async (to = '', method = 'GET', body?: unknown): Promise<RemoteLinks> => { const answer = await call(`/remote-links${to}`, method, body), text = await answer.text(); assert.equal(answer.status, 200, text); return JSON.parse(text); };
  const socket = (to: string, signedIn = true) => { const ws = new WebSocket(`${base.replace('http', 'ws')}${to}`, { headers: signedIn ? { cookie } : {} }), heard: any[] = []; ws.on('error', () => {}); ws.on('message', data => heard.push(JSON.parse(String(data)))); return { ws, heard }; };
  return { ...station, asked, call, links, socket };
}
const input = { name: 'Sunday team', areas: ['scripture'], who: 'link', people: [], ask: true, until: 'off' };

test('a link made in Lumen lets a phone in, and what it shows is live in every window, also after Lumen starts again', async t => {
  const relay = await playedRelay(t); let station = await start(relay.origin), closed = false; t.after(async () => { if (!closed) await station.close(); });
  assert.equal((await station.call('/remote-links', 'GET', undefined, {})).status, 401, 'only for people who are signed in');
  const first = await station.links(); assert.deepEqual([first.links, first.service, first.areas.includes('scripture')], [[], { state: 'idle', issue: null }, true]);
  assert.deepEqual(station.asked, [], 'nobody asked for a link, so Lumen’s cloud and the relay hear nothing');

  const window = station.socket('/ws'), screen = station.socket('/ws?surface=output', false); await Promise.all([once(window.ws, 'open'), once(screen.ws, 'open')]);
  const [link] = (await station.links('', 'POST', input)).links; assert.match(link.url, new RegExp(`^${relay.origin}/#|^https://remote\\.lumenlive\\.app/#`));
  await until('the relay', () => relay.on); await until('the windows', () => window.heard.some(({ t }) => t === 'remote-links'));
  assert.equal(station.asked[0][0], 'pass'); assert.ok(!screen.heard.some(({ t }) => t === 'remote-links'), 'a projector has nothing to do with links');

  // Someone opens it, and is let in at the computer.
  const ruth = new Phone({ relay: null as never }, 'Ruth', link.url), line = await ruth.hello(relay.open()), wait = await line.next('wait');
  assert.deepEqual([wait.for, wait.link, wait.station, wait.logo], ['approval', 'Sunday team', 'Lumen', undefined]);
  const { requests: [card] } = await station.links(); assert.deepEqual([card.name, card.number], ['Ruth', (wait as { number: number }).number]);
  await station.links(`/requests/${card.id}`, 'POST', { allow: true }); const { clock } = await line.next('welcome'), { set } = await line.next('state');
  assert.ok(set['channel:verses'] && set.engine && set.program && !set.scenes && !set['channel:songs'], 'only what this link allows');

  // A verse goes live.
  await line.send(ruth.view(['scripture']), { t: 'ask', id: 'a', question: { ask: 'chapter', channel: 'verses', versionId: 'KJV', book: 43, chapter: 3 } });
  const answer = await line.next('answer') as { value: { cues: { title: string; selection: unknown }[] } }, cue = answer.value.cues[15];
  await line.send({ t: 'do', id: 'b', at: clock + 1, action: { do: 'show', channel: 'verses', item: cue.selection } });
  const shown = await line.next('state'), done = await line.next('done'); assert.equal(done.ok, true, JSON.stringify(done));
  assert.match((shown.set['channel:verses'].d as RemoteChannel).live!.text, /God so loved the world/);
  await until('the screen', () => screen.heard.some(message => /so loved the world/.test(JSON.stringify(message))));
  await line.send({ t: 'do', id: 'c', at: clock + 2, action: { do: 'take', scene: 'any', how: 'cut', saw: '' } }); assert.deepEqual({ ...await line.next('done'), message: '' }, { t: 'done', id: 'c', ok: false, why: 'area', message: '' });

  // The engine's own socket is not for phones or windows.
  await assert.rejects(once(station.socket('/studio/remote').ws, 'open'), /401/);

  // Lumen starts again. The same phone comes back without asking.
  const before = await station.links(); assert.equal(before.links[0].phones[0].connected, true);
  // The church gets its name and logo meanwhile. A phone that comes back shows both.
  const mark = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#12603c' } }).png().toBuffer(), { workspace } = await (await station.call('/settings/workspace')).json();
  assert.equal((await station.call('/settings/workspace', 'PATCH', { revision: workspace.revision, name: 'Grace Community Church', location: 'Accra', logo: `data:image/png;base64,${mark.toString('base64')}` })).status, 200);
  const began = performance.now(); await station.close(); closed = true; assert.ok(performance.now() - began < 4000, 'closing doesn’t wait for phones'); getDb().close();
  station = await start(relay.origin); closed = false; await until('the relay again', () => relay.on);
  const again = await ruth.reload().hello(relay.open()); assert.equal((await again.next('welcome')).phone.name, 'Ruth');
  const { station: church, logo } = (await again.next('state')).set.link!.d as RemoteLinkInfo; assert.equal(church, 'Grace Community Church'); assert.equal(logo!.tile, '#12603c');
  assert.equal((await sharp(Buffer.from(logo!.image.split(',')[1], 'base64')).metadata()).width, 132);
  await station.links(`/${link.id}`, 'PATCH', { on: false }); assert.equal((await again.next('bye')).reason, 'ended');
  await station.links(`/${link.id}`, 'DELETE'); assert.deepEqual((await station.links()).links, []);
  if (process.platform !== 'win32') assert.equal((await fs.stat(path.join(directory, 'remote-links'))).mode & 0o777, 0o700);
  await station.close(); closed = true; getDb().close();
});

test('Lumen starts and runs a service when the folder for links can’t be used', async t => {
  const relay = await playedRelay(t), folder = path.join(directory, 'remote-links'); t.mock.method(console, 'error', () => {});
  await fs.rm(folder, { recursive: true, force: true }); await fs.writeFile(folder, 'not a folder');
  const station = await start(relay.origin);
  try {
    assert.equal((await station.call('/content')).status, 200); assert.equal((await station.call('/studio')).status, 200);
    assert.equal((await station.links()).service.issue, 'storage');
    const refused = await station.call('/remote-links', 'POST', input); assert.equal(refused.status, 503); assert.match((await refused.json()).error, /can’t|damaged/);
    // Someone puts it right, without starting Lumen again.
    await fs.rm(folder); assert.equal((await station.links('', 'POST', input)).links.length, 1); await until('the relay', () => relay.on);
  } finally { await station.close(); getDb().close(); }
});
