import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import { once } from 'node:events';
import { WebSocketServer, type WebSocket } from 'ws';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { acceptAsStation, checkRelayChallenge, connectAsPhone, createStationKey, decodeRelayFrame, encodeRelayFrame, openStationKey, RelayFrame, RemotePipe, type SecureChannel, type StationKey } from '../../shared/remote-link.js';
import type { RemoteIssue } from '../../shared/remote-control.js';
import type { RemoteRelayOptions } from '../src/remote/relay.js';
import type { AcceptRemotePipe, RemoteRelay } from '../src/remote/types.js';

process.env.LUMEN_DATA_DIR = await testTempDir('lumen-relay-client-');
const { createRemoteRelay, RELAY_TIMES } = await import('../src/remote/relay.js');
const { createRelayIce } = await import('../src/remote/relay-ice.js');
const { createInternetFetch } = await import('../src/internet-fetch.js');
const { issueAuthority } = await import('../src/local-certificates.js');

const key = await openStationKey(await createStationKey());
const HOUR = 3_600_000, STUN = [{ urls: ['stun:stun.example.org:3478'] }], TURN = [{ urls: ['turn:turn.example.org:3478?transport=udp'], username: 'someone', credential: 'a password' }];
/** Short enough for a test, and far enough apart that a busy computer doesn't mix them up. */
const times: typeof RELAY_TIMES = { ...RELAY_TIMES, handshake: 1000, ready: 1200, ping: 50, silent: 600, late: 1000, check: 250, renew: 10_000, close: 150, lookup: 600, ice: 150, waits: [20, 40, 80], slow: 700, good: 200 };
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
async function until(check: () => unknown, what = 'it', ms = 4000) {
  for (const end = performance.now() + ms; !check();) { if (performance.now() > end) assert.fail(`Waited too long for ${what}.`); await pause(5); }
}
/** What a part writes to the log while something goes wrong on purpose. */
async function logged(t: TestContext, run: () => Promise<void> | void) {
  const lines: string[] = [], mocks = (['error', 'warn', 'log'] as const).map(name => t.mock.method(console, name, (...values: unknown[]) => { lines.push(values.map(String).join(' ')); }));
  try { await run(); } finally { for (const mock of mocks) mock.mock.restore(); }
  return lines;
}

type Said = Record<string, unknown>;
interface FakeRelay {
  origin: string; port: number;
  // What it saw.
  requests: { at: number; url?: string; headers: http.IncomingHttpHeaders }[]; texts: Said[]; frames: Uint8Array[]; boots: string[];
  pings: number; open: number; most: number; station?: WebSocket; phones: Map<number, RemotePipe>;
  // How it behaves.
  greet: 'challenge' | 'nothing' | 'nonsense'; pongs: boolean; /** Ms before it answers a ping. */ late: number; clock(): number;
  refuse?(pass: string): { status: number; headers?: string } | undefined; ready?(ws: WebSocket): void; ice?(who: string, ws: WebSocket): void; pinged?(): void;
  // What a test does with it.
  say(message: object): void; asked(what: string): Said[]; phone(number?: number): { number: number; pipe: RemotePipe }; close(): Promise<void>;
}
/** The relay's side of the conversation, as the design has it. */
async function fakeRelay(t: TestContext) {
  const server = http.createServer(), greeter = new WebSocketServer({ noServer: true });
  const relay: FakeRelay = {
    origin: '', port: 0, requests: [], texts: [], frames: [], boots: [], pings: 0, open: 0, most: 0, phones: new Map(), greet: 'challenge', pongs: true, late: 0, clock: Date.now,
    say(message) { relay.station!.send(JSON.stringify(message)); },
    asked: what => relay.texts.filter(text => text.t === what),
    phone(number = 1000 + relay.phones.size) {
      const station = relay.station!, pipe = new RemotePipe({ send: bytes => station.send(encodeRelayFrame(RelayFrame.DATA, number, bytes)), close: () => station.send(encodeRelayFrame(RelayFrame.CLOSE, number)) });
      relay.phones.set(number, pipe); station.send(encodeRelayFrame(RelayFrame.OPEN, number));
      return { number, pipe };
    },
    async close() { for (const ws of greeter.clients) ws.terminate(); server.closeAllConnections(); if (server.listening) { server.close(); await once(server, 'close'); } },
  };
  greeter.on('headers', headers => { headers.push(`Date: ${new Date(relay.clock()).toUTCString()}`); });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    relay.requests.push({ at: performance.now(), url: req.url, headers: req.headers });
    const no = relay.refuse?.(String(req.headers.authorization).replace('Bearer ', ''));
    if (no) { socket.end(`HTTP/1.1 ${no.status} No\r\n${no.headers ?? ''}Content-Length: 2\r\nConnection: close\r\n\r\n{}`); return; }
    greeter.handleUpgrade(req, socket, head, ws => {
      const nonce = `nonce-${relay.requests.length}`, route = req.url!.split('/').at(-1)!, host = req.headers.host!;
      relay.open++; relay.most = Math.max(relay.most, relay.open);
      ws.on('close', () => { relay.open--; if (relay.station === ws) { relay.station = undefined; relay.phones.clear(); } }); ws.on('error', () => {});
      ws.on('message', async (data: Buffer, binary: boolean) => {
        if (binary) {
          relay.frames.push(data); const { kind, phone, payload } = decodeRelayFrame(data)!, pipe = relay.phones.get(phone);
          if (kind === RelayFrame.DATA) pipe?.received(payload); else { relay.phones.delete(phone); pipe?.ended('ended'); }
          return;
        }
        const text = data.toString();
        if (text === 'ping') { relay.pings++; if (relay.late) setTimeout(() => ws.send('pong'), relay.late); else if (relay.pongs) ws.send('pong'); relay.pinged?.(); return; }
        const said = text === 'pong' ? { t: 'pong' } : JSON.parse(text); relay.texts.push(said);
        if (said.t === 'proof') {
          if (!await checkRelayChallenge({ host, route, nonce, ...said })) { ws.close(4003, 'proof'); return; }
          relay.boots.push(said.boot);
          if (relay.ready) { relay.ready(ws); return; }
          relay.station = ws; ws.send(JSON.stringify({ t: 'ready', stun: STUN, turn: [], until: relay.clock() }));
        } else if (said.t === 'ice') relay.ice?.(said.for, ws);
      });
      if (relay.greet === 'challenge') ws.send(JSON.stringify({ t: 'challenge', nonce }));
      if (relay.greet === 'nonsense') for (const nonsense of ['', '{', 'null', '[]', '"ready"', '{"t":7}', '{"t":"challenge"}', '{"t":"challenge","nonce":{}}', Buffer.from([1, 0, 0, 0, 7]), Buffer.from([9])]) ws.send(nonsense);
    });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  relay.port = (server.address() as AddressInfo).port; relay.origin = `http://127.0.0.1:${relay.port}`;
  t.after(relay.close);
  return relay;
}

const good = (pass = 'first.pass') => ({ pass, expiresAt: Date.now() + 6 * HOUR, email: true });
function station(t: TestContext, origin: string, more: Partial<RemoteRelayOptions> = {}) {
  const states: string[] = [], pipes: { pipe: RemotePipe; admit(): void }[] = [];
  const accept: AcceptRemotePipe = (pipe, path, admit) => { assert.equal(path, 'internet'); pipes.push({ pipe, admit }); };
  const client = createRemoteRelay({ origin, version: '9.9.9', key, accept, cloud: { pass: async () => good() }, times, random: () => .5, ...more });
  client.subscribe(() => states.push(client.service.issue ?? client.service.state));
  t.after(() => client.close());
  return { client, states, pipes };
}
const on = (client: RemoteRelay) => until(() => client.service.state === 'on', 'the connection');
const issue = (client: RemoteRelay, value: RemoteIssue) => until(() => client.service.issue === value && client.service.state === 'offline', `the issue ${value}`);

test('a phone talks to the station through the relay, and the relay sees only sealed bytes', async t => {
  const relay = await fakeRelay(t), channels = new Map<unknown, SecureChannel>(), looked: unknown[] = [];
  const { client, states } = station(t, relay.origin, { resolveHost: async host => { looked.push(host, relay.requests.length); }, accept: async (pipe, _path, admit) => {
    const channel = await acceptAsStation(pipe, { key });
    channel.listen(message => { channels.set((message as Said).name, channel); admit(); void channel.send({ heard: message }); });
  } });
  assert.deepEqual(client.service, { state: 'idle', issue: null });
  client.want(true); assert.deepEqual(client.service, { state: 'connecting', issue: null });
  await on(client);
  assert.deepEqual(states, ['connecting', 'on']);
  assert.deepEqual(looked, ['127.0.0.1', 0], 'A name that hangs must hold up one lookup, not every file of the station.');
  const { url, headers } = relay.requests[0];
  assert.deepEqual([url, headers.authorization, headers['user-agent'], headers.origin, headers['sec-websocket-extensions']], [`/v1/station/${key.route}`, 'Bearer first.pass', 'Lumen-Station/9.9.9', undefined, undefined]);
  assert.match(relay.boots[0], /^[A-Za-z0-9_-]{16,64}$/, 'The key was proved for this relay’s own name and port.');

  const talk = async (name: string) => {
    const { pipe, number } = relay.phone(), channel = await connectAsPhone(pipe, { station: key.id });
    const answer = new Promise(done => channel.listen(done));
    await channel.send({ t: 'hello', name });
    assert.deepEqual(await answer, { heard: { t: 'hello', name } });
    return { number, channel };
  };
  const [a, b] = await Promise.all([talk('Ruth'), talk('Boaz')]);
  await until(() => relay.asked('in').length === 2, 'both phones to be let in');
  assert.deepEqual(relay.asked('in').map(({ phone }) => phone).sort(), [a.number, b.number].sort());
  assert.ok(relay.frames.length >= 4 && relay.frames.every(frame => !/Ruth|Boaz/.test(Buffer.from(frame).toString('latin1'))));
  // The station ends one phone. The other stays.
  const over = new Promise(done => a.channel.listen(() => {}, done));
  channels.get('Ruth')!.close('ended'); assert.equal(await over, 'ended');
  assert.deepEqual([[...relay.phones.keys()], b.channel.closed], [[b.number], false]);
});

test('the pass is renewed before it ends, and a cloud that is down changes nothing', async t => {
  const relay = await fakeRelay(t), asked: unknown[][] = [];
  let cloud: 'up' | 'down' = 'up';
  const { client, states } = station(t, relay.origin, { cloud: { pass: async (...values) => {
    asked.push(values);
    if (cloud === 'down') throw Object.assign(new Error('down'), { issue: 'internet', status: 503 });
    return { ...good(`pass${asked.length}.x`), expiresAt: Date.now() + times.renew + (asked.length === 1 ? 120 : HOUR) };
  } } });
  client.want(true); await on(client); cloud = 'down';
  await until(() => asked.length >= 4, 'several tries');
  assert.deepEqual(relay.asked('pass'), []); cloud = 'up';
  await until(() => relay.asked('pass').length, 'the new pass');
  const { length } = asked;
  assert.deepEqual(relay.asked('pass'), [{ t: 'pass', pass: `pass${length}.x` }]);
  await pause(200);
  assert.deepEqual([asked.length, relay.requests.length, states], [length, 1, ['connecting', 'on']], 'Nobody asks again, and the connection stayed.');
  assert.ok(asked.every(values => values[0] === key.route && values[1] === undefined));
});

test('a pass that the relay turns down is reported to the cloud', async t => {
  const relay = await fakeRelay(t), asked: unknown[] = [];
  relay.refuse = pass => pass === 'old.pass' ? { status: 401 } : undefined;
  const { client } = station(t, relay.origin, { cloud: { pass: async (_route, refused) => { asked.push(refused); return good(refused === 'old.pass' ? 'new.pass' : refused === 'new.pass' ? 'newest.pass' : 'old.pass'); } } });
  await logged(t, async () => {
    client.want(true); await on(client);
    assert.deepEqual([asked, relay.requests.map(({ headers }) => headers.authorization)], [[undefined, 'old.pass'], ['Bearer old.pass', 'Bearer new.pass']]);
    // It ran out while in use.
    relay.station!.close(4003, 'expired');
    await until(() => relay.requests.length === 3 && client.service.state === 'on', 'the third pass');
  });
  assert.deepEqual([asked.at(-1), relay.requests[2].headers.authorization, new Set(relay.boots).size], ['new.pass', 'Bearer newest.pass', 1]);
});

/** Whose passwords the relay was told to take back, each one once. */
const takenBack = (relay: FakeRelay) => [...new Set(relay.asked('ice-end').map(({ for: who }) => who))];

test('STUN and TURN: one question for all who ask, kept while good, and every password can be taken back', async t => {
  const relay = await fakeRelay(t), { client, pipes } = station(t, relay.origin), nothing = { stun: [], turn: [] };
  // Two hours ahead of this computer, which must not matter.
  relay.clock = () => Date.now() + 2 * HOUR;
  let left = 5 * HOUR, turn: unknown = TURN;
  relay.ice = (who, ws) => ws.send(JSON.stringify({ t: 'ice', for: who, stun: STUN, turn, until: relay.clock() + left }));
  assert.deepEqual(await client.ice('engine'), nothing, 'Without the relay the lists are empty, at once.');
  client.want(true); await on(client);
  const all = await Promise.all([client.ice('engine'), client.ice('engine'), client.ice('phone-1'), client.ice('engine')]);
  assert.deepEqual(all, Array(4).fill({ stun: STUN, turn: TURN }));
  await client.ice('engine');
  assert.deepEqual(relay.asked('ice').map(({ for: who }) => who), ['engine', 'phone-1']);

  // Less than a service has left: it is good for now, and next time there is a new one.
  left = 2 * HOUR - 5000; await client.ice('phone-2'); await client.ice('phone-2');
  assert.equal(relay.asked('ice').length, 4);
  // No TURN now: until when is what the relay says.
  turn = []; left = HOUR; assert.deepEqual([await client.ice('phone-3'), await client.ice('phone-3')], Array(2).fill({ stun: STUN, turn: [] }));
  assert.equal(relay.asked('ice').length, 5);

  client.forget('phone-1'); client.forget('phone-1'); client.forget('nobody');
  await until(() => relay.asked('ice-end').length, 'the first to be taken back');
  // The relay is away while two phones leave. It hears of it as soon as it is back.
  await logged(t, async () => {
    relay.refuse = () => ({ status: 503 }); relay.station!.terminate(); await issue(client, 'service');
    client.forget('phone-2'); client.forget('phone-3');
    assert.deepEqual([await client.ice('phone-9'), (await client.ice('engine')).turn], [nothing, TURN], 'What is still good can be used.');
    relay.refuse = undefined; await on(client);
  });
  await until(() => takenBack(relay).length === 3, 'the others');
  assert.deepEqual(takenBack(relay), ['phone-1', 'phone-2', 'phone-3']);
  turn = TURN; left = 5 * HOUR; await client.ice('engine'); await client.ice('engine');
  assert.equal(relay.asked('ice').length, 6, 'After a new connection everything is asked for once more.');
  // Phones that leave because the connection does are taken back as well.
  await logged(t, async () => {
    for (const [who, end] of [['phone-7', () => relay.station!.terminate()], ['phone-8', () => { client.want(false); client.want(true); }]] as const) {
      const phones = pipes.length;
      await client.ice(who); relay.phone(); await until(() => pipes.length > phones, 'the phone');
      pipes.at(-1)!.pipe.read(null, () => client.forget(who)); end();
      await until(() => takenBack(relay).includes(who), 'the password to be taken back'); await on(client);
    }
  });
});

test('STUN and TURN: a password is taken back although the relay could not hear it the first time', async t => {
  const relay = await fakeRelay(t), { client } = station(t, relay.origin);
  relay.ice = (who, ws) => ws.send(JSON.stringify({ t: 'ice', for: who, stun: STUN, turn: TURN, until: Date.now() + 5 * HOUR }));
  await logged(t, async () => {
    client.want(true); await on(client); await client.ice('phone-1');
    // The church's router starts again. For half a minute the connection looks as good as before.
    relay.station!.removeAllListeners('message'); client.forget('phone-1');
    await until(() => takenBack(relay).length, 'the password to be taken back'); await on(client);
  });
  // Only what may have been lost is said again.
  const said: string[] = [], ice = createRelayIce({ say: message => { said.push(`${(message as Said).t} ${(message as Said).for}`); }, wait: 20, unsure: 60 });
  const again = () => { said.length = 0; ice.off(); ice.on({}, Date.now); return said; };
  ice.on({}, Date.now); for (const who of ['a', 'b']) void ice.ask(who);
  ice.forget('a'); assert.deepEqual(again(), ['ice-end a']); await pause(70); ice.off(); ice.forget('b');
  assert.deepEqual([again(), again()], [['ice-end b'], ['ice-end b']]); await pause(70); assert.deepEqual(again(), []);
  void ice.ask('c'); ice.forget('c'); ice.off(); said.length = 0; await pause(70); ice.on({}, Date.now);
  assert.deepEqual(said, ['ice-end c'], 'However long it takes until the relay is back.');
});

test('STUN and TURN: no answer, a late one, nonsense, and someone who left before it came', async t => {
  const relay = await fakeRelay(t), { client } = station(t, relay.origin);
  client.want(true); await on(client);
  const began = performance.now();
  assert.deepEqual(await client.ice('late'), { stun: STUN, turn: [] }, 'What the relay said at the start is used.');
  assert.ok(performance.now() - began < times.ice + 300);
  relay.say({ t: 'ice', for: 'late', stun: STUN, turn: TURN, until: Date.now() + 5 * HOUR }); await pause(50);
  assert.deepEqual((await client.ice('late')).turn, TURN, 'It came for the next attempt.');
  assert.equal(relay.asked('ice').length, 1);

  relay.ice = () => {};
  const gone = client.ice('gone'); client.forget('gone');
  assert.deepEqual(await gone, { stun: STUN, turn: [] });
  relay.say({ t: 'ice', for: 'gone', stun: STUN, turn: TURN, until: Date.now() + 5 * HOUR });
  // Whatever a browser would refuse is left out.
  const odd = [null, 7, 'turn:x', { urls: 'http://example.org' }, { urls: ['turn:one', 5, ' turn:two'], username: 'u', credential: 'c' }, { urls: 'turn:no-password' }];
  relay.ice = (who, ws) => ws.send(JSON.stringify({ t: 'ice', for: who, stun: 'none', turn: who === 'odd' ? odd.slice(2) : who === 'more' ? 'none' : null }));
  assert.deepEqual(await client.ice('odd'), { stun: STUN, turn: [{ urls: ['turn:one'], username: 'u', credential: 'c' }] });
  assert.deepEqual(await client.ice('more'), { stun: STUN, turn: [] });
  for (const nonsense of [{ t: 'ice' }, { t: 'ice', for: {} }, { t: 'ice', for: 'odd', stun: odd, turn: odd, until: 'soon' }]) relay.say(nonsense);
  await pause(50);
  assert.deepEqual(await client.ice('odd'), { stun: STUN, turn: [{ urls: ['turn:one'], username: 'u', credential: 'c' }] });
  assert.equal(client.service.state, 'on');
});

test('a connection that says nothing any more is replaced, and one that still answers is not', async t => {
  const relay = await fakeRelay(t), { client, states } = station(t, relay.origin);
  client.want(true); await on(client);
  await until(() => relay.pings >= 8, 'pings'); assert.equal(relay.requests.length, 1);
  // Any message is a sign of life.
  relay.pongs = false; const { pings } = relay, alive = setInterval(() => relay.station?.send('something else'), 60);
  await until(() => relay.pings >= pings + 8, 'more pings'); clearInterval(alive);
  assert.equal(relay.requests.length, 1);
  // The relay may ask as well.
  relay.station!.send('ping'); await until(() => relay.asked('pong').length, 'the answer to its ping');

  const lines = await logged(t, async () => {
    const began = performance.now();
    await until(() => relay.requests.length === 2, 'a new connection');
    assert.ok(performance.now() - began > times.silent - times.ping - 20, 'Not after the first ping without an answer.');
    relay.pongs = true; await on(client);
  });
  assert.deepEqual([states, relay.boots.length, new Set(relay.boots).size], [['connecting', 'on', 'connecting', 'on'], 2, 1]);
  assert.ok(lines.length <= 2 && lines.every(line => line.startsWith('[remote] ') && !line.includes(key.route) && !line.includes('pass')), lines.join('\n'));
});

test('a computer that was busy for too long reads what has come before it gives up', async t => {
  const relay = await fakeRelay(t), { client } = station(t, relay.origin, { times: { ...times, silent: 100 } }); let busy = 0;
  client.want(true); await on(client);
  // The answer is there, and then everything stands still for longer than an answer may take.
  relay.pinged = () => { if (busy++ < 3) for (const end = performance.now() + 150; performance.now() < end;); };
  await until(() => busy > 6, 'more pings'); assert.equal(relay.requests.length, 1);
});

test('after the computer slept, or when asked, a dead connection is found within moments and a live one stays', async t => {
  const relay = await fakeRelay(t); let slept = 0, asked = 0;
  const { client } = station(t, relay.origin, { now: () => Date.now() + slept, times: { ...times, silent: 30_000 }, cloud: { pass: async () => { asked++; return good(); } } });
  client.want(true); await on(client); assert.equal(asked, 1);
  slept += HOUR; await pause(200); client.nudge(); await pause(200);
  assert.deepEqual([relay.requests.length, asked], [1, 2], 'It answers, so it is kept. Its pass may be old by now.');
  await logged(t, async () => {
    for (const doubt of [() => { slept += 8 * HOUR; }, () => { slept -= HOUR; }, () => { client.nudge(); client.nudge(); }]) {
      const { length } = relay.requests;
      relay.pongs = false; await pause(3 * times.ping); assert.equal(relay.requests.length, length, 'Nothing was in doubt yet.');
      const began = performance.now(); doubt();
      await until(() => relay.requests.length === length + 1, 'a new connection');
      assert.ok(performance.now() - began < 1500); relay.pongs = true; await on(client);
    }
  });
  assert.deepEqual(relay.asked('pass'), [], 'Each time it got the one the relay has.');
});

test('a full upload makes every answer late, and nobody at the computer ends the connection by looking', async t => {
  // The real limits, ten times as fast, and an answer that takes five seconds.
  const quick = Object.fromEntries(Object.entries(RELAY_TIMES).map(([what, ms]) => [what, typeof ms === 'number' ? ms / 10 : ms.map(wait => wait / 10)])) as typeof RELAY_TIMES;
  const relay = await fakeRelay(t), { client } = station(t, relay.origin, { times: { ...quick, late: 5000, close: 150 } }); relay.late = 500;
  client.want(true); await on(client);
  for (let i = 0; i < 3; i++) { client.nudge(); await pause(700); }
  assert.deepEqual([relay.requests.length, client.service.state], [1, 'on']);
});

test('the internet is only looked at when it may be down, and links that end meanwhile stay ended', async t => {
  const relay = await fakeRelay(t); let looks = 0, known = (_: boolean) => {};
  const online = () => { looks++; return new Promise<boolean>(resolve => { known = resolve; }); };
  const said = (issue: RemoteIssue) => ({ cloud: { pass: async () => { throw Object.assign(new Error('No.'), { issue, status: 503 }); } }, online });
  await logged(t, async () => {
    const service = station(t, relay.origin, said('service')); service.client.want(true); await issue(service.client, 'service'); assert.equal(looks, 0);
    const { client, states } = station(t, relay.origin, said('internet')); client.want(true); await until(() => looks === 1, 'the look');
    assert.deepEqual([client.service, states], [{ state: 'connecting', issue: null }, ['connecting']], 'Nothing is said before it is known.');
    client.want(false); known(true); await pause(200);
    assert.deepEqual([client.service, looks], [{ state: 'idle', issue: null }, 1], 'It doesn’t try again by itself.');
  });
});

test('each way it can go wrong has its own issue, and the next step that fits', async t => {
  const relay = await fakeRelay(t), quiet = net.createServer(socket => { socket.on('error', () => {}); }).listen(0, '127.0.0.1');
  await once(quiet, 'listening'); t.after(() => quiet.close());
  const taken = net.createServer().listen(0, '127.0.0.1'); await once(taken, 'listening');
  const empty = (taken.address() as AddressInfo).port; taken.close(); await once(taken, 'close');
  // The Wi-Fi of a hotel that wants a click first answers in everyone's place, with its own certificate.
  const { keyPem, certPem } = issueAuthority({ name: 'Free Wi-Fi' }), portal = https.createServer({ key: keyPem, cert: certPem }).listen(0, '127.0.0.1');
  await once(portal, 'listening'); t.after(() => { portal.closeAllConnections(); portal.close(); });
  const never = () => new Promise<never>(() => {}), said = (value: RemoteIssue, status: number) => ({ cloud: { pass: async () => { throw Object.assign(new Error('No.'), { issue: value, status }); } } });
  const cases: [string, RemoteIssue, string, Partial<RemoteRelayOptions>][] = [
    ['no internet', 'internet', relay.origin, { resolveHost: createInternetFetch({ lookup: async () => { throw Object.assign(new Error('no'), { code: 'ENOTFOUND' }); } }).resolveHost }],
    ['a lookup that hangs', 'internet', 'http://relay.invalid', { resolveHost: createInternetFetch({ lookup: never }).resolveHost }],
    ['someone else answers', 'internet', `https://127.0.0.1:${(portal.address() as AddressInfo).port}`, {}],
    ['the cloud can’t be reached', 'internet', relay.origin, said('internet', 503)],
    ['a filter hides just the relay', 'service', 'http://relay.invalid', { resolveHost: createInternetFetch({ lookup: async () => { throw Object.assign(new Error('no'), { code: 'ENOTFOUND' }); } }).resolveHost, online: async () => true }],
    ['a filter hides just the cloud', 'service', relay.origin, { ...said('internet', 503), online: async () => true }],
    ['nobody knows whether there is internet', 'internet', relay.origin, { ...said('internet', 503), online: async () => { throw new Error('no'); } }],
    ['the cloud doesn’t have it yet', 'service', relay.origin, said('service', 503)],
    ['the cloud doesn’t know this computer', 'activation', relay.origin, said('activation', 403)],
    ['the cloud fails in a new way', 'service', relay.origin, { cloud: { pass: async () => { throw undefined; } } }],
    ['the pass is no pass', 'service', relay.origin, { cloud: { pass: async () => good('two\r\nlines') } }],
    ['nobody listens there', 'service', `http://127.0.0.1:${empty}`, {}],
    ['it takes the connection and says nothing', 'service', `http://127.0.0.1:${(quiet.address() as AddressInfo).port}`, { times: { ...times, handshake: 300, ready: 60_000 } }],
  ];
  const lines = await logged(t, () => Promise.all(cases.map(async ([what, value, origin, more]) => {
    // Names are looked up only when the relay has one.
    const { client, states } = station(t, more.resolveHost ? 'http://relay.invalid' : origin, more);
    client.want(true); await issue(client, value).catch(() => assert.fail(`${what}: ${JSON.stringify(client.service)}`));
    await pause(300);
    assert.deepEqual([what, states], [what, ['connecting', value]], 'It says so once, and not again with every try.');
    client.want(false); assert.deepEqual(client.service, { state: 'idle', issue: null });
  })).then(() => {}));
  assert.deepEqual([relay.requests.length, lines.length], [0, cases.length], 'The log hears of it once as well, not every 20 seconds.');

  await logged(t, async () => {
    for (const greet of ['nothing', 'nonsense'] as const) {
      relay.greet = greet; const { client, pipes } = station(t, relay.origin);
      client.want(true); await issue(client, 'service'); await client.close(); assert.equal(pipes.length, 0);
    }
    relay.greet = 'challenge';
    for (const status of [200, 301, 401, 403, 404, 426, 429, 500, 503]) {
      relay.refuse = () => ({ status }); const { client } = station(t, relay.origin);
      client.want(true); await issue(client, 'service');
      relay.refuse = undefined; await on(client); await client.close();
    }
  });
});

test('close codes: the connection comes back, unless another computer has this key', async t => {
  const relay = await fakeRelay(t);
  await logged(t, async () => {
    const { client, states } = station(t, relay.origin); client.want(true); await on(client);
    for (const code of [1000, 1001, 1011, 4001, 4002, 4003, 4004, 4008, 4009, 4010]) {
      const { length } = relay.requests; states.length = 0;
      relay.station!.close(code, 'why'); await until(() => relay.requests.length > length, `a try after ${code}`); await on(client);
      assert.deepEqual([code, states, relay.open], [code, ['connecting', 'on'], 1]);
    }
    // It found another start of Lumen in our place, which answered.
    relay.ready = ws => ws.close(4005, 'other'); states.length = 0;
    relay.station!.close(4004, 'newer'); await issue(client, 'other-computer');
    assert.deepEqual(states, ['connecting', 'other-computer']);
    // Someone has to do something about it, so after the first tries it asks less often.
    await until(() => relay.requests.length === 11 + 4, 'the first tries'); await pause(times.waits.at(-1)! * 3);
    assert.equal(relay.requests.length, 15);
    relay.ready = undefined; await on(client);
    assert.deepEqual([states.at(-1), client.service.issue], ['on', null], 'The other computer is gone.');
  });
});

test('pauses grow, vary, listen to the relay, and end at once when there is a reason to try', async t => {
  const relay = await fakeRelay(t), gaps = () => relay.requests.slice(1).map(({ at }, index) => at - relay.requests[index].at);
  relay.refuse = () => ({ status: 503 });
  await logged(t, async () => {
    const waits = [60, 120, 240];
    for (const [chance, share] of [[0, .5], [.99, 1.49]]) {
      relay.requests.length = 0;
      const { client } = station(t, relay.origin, { random: () => chance, times: { ...times, waits, slow: 60_000 } });
      client.want(true); await until(() => relay.requests.length === 5, 'five tries'); await client.close();
      assert.ok(gaps().every((gap, index) => gap >= waits[Math.min(index, 2)] * share - 2), `${share}: ${gaps()}`);
      assert.ok(gaps()[0] < gaps()[2]);
    }
    relay.requests.length = 0; relay.refuse = () => ({ status: 429, headers: 'Retry-After: 0.4\r\n' });
    const { client } = station(t, relay.origin); client.want(true);
    await until(() => relay.requests.length === 2, 'the second try'); assert.ok(gaps()[0] >= 398, `${gaps()}`);

    // A long pause, and then a reason: a link was made, or the internet is back.
    relay.requests.length = 0; relay.refuse = () => ({ status: 429, headers: 'Retry-After: 1000000\r\n' });
    const { mock } = t.mock.method(globalThis, 'setTimeout');
    await until(() => relay.requests.length === 1, 'one more'); await pause(150); assert.equal(relay.requests.length, 1);
    assert.equal(Math.max(...mock.calls.map(({ arguments: [, ms] }) => ms ?? 0)), 60_000, 'Never longer than a minute.'); mock.restore();
    relay.refuse = undefined; client.nudge(); await on(client);
    assert.equal(relay.requests.length, 2);
    // It wasn't back after all. The next pause is a short one again.
    relay.requests.length = 0; relay.refuse = () => ({ status: 503 });
    const { client: hasty } = station(t, relay.origin, { times: { ...times, waits: [50, 60, 5000] } }); hasty.want(true);
    await until(() => relay.requests.length === 3, 'the third try'); hasty.nudge(); await until(() => relay.requests.length === 5, 'the one after the next', 2000); await hasty.close(); relay.refuse = undefined;

    // A connection that ends as soon as it is there is no better than none. After one that lasted it begins again.
    relay.requests.length = 0; relay.ready = ws => { ws.send('{"t":"ready"}'); ws.close(1011, 'why'); };
    const { client: shaky } = station(t, relay.origin, { times: { ...times, waits: [10, 1000], good: 100 } });
    shaky.want(true); await until(() => relay.requests.length === 3, 'the third try'); assert.ok(gaps()[1] >= 998, `${gaps()}`);
    relay.ready = undefined; await on(shaky); await pause(150);
    const { length } = relay.requests; relay.station!.terminate(); await until(() => relay.requests.length > length, 'the next one', 800);
  });
});

test('there is never a second connection by accident', async t => {
  const relay = await fakeRelay(t); let give!: () => void;
  const gate = () => new Promise<void>(done => { give = done; });
  let waiting = gate();
  await logged(t, async () => {
    const { client } = station(t, relay.origin, { cloud: { pass: async () => { await waiting; return good(); } } });
    client.want(true); client.want(true); for (let i = 0; i < 5; i++) client.nudge();
    await pause(50); assert.equal(relay.requests.length, 0); give();
    await on(client); client.want(true); client.nudge(); await pause(100);
    assert.deepEqual([relay.requests.length, relay.most], [1, 1]);

    // Not wanted any more while the pass is on its way, and wanted again before it came.
    client.want(false); waiting = gate(); client.want(true); client.want(false); await pause(20); give(); await pause(100);
    assert.deepEqual([relay.requests.length, relay.open, client.service.state], [1, 0, 'idle']);
    waiting = gate(); client.want(true); client.want(false); client.want(true); await pause(20); give(); await on(client); await pause(100);
    assert.deepEqual([relay.requests.length, relay.open], [2, 1]);
    // Off and on in one go: the old one says goodbye while the new one comes.
    waiting = Promise.resolve(); client.want(false); client.want(true); await on(client); await until(() => relay.open === 1, 'the old one to go');
    // Drops and reasons to try at the same time.
    for (let i = 0; i < 5; i++) { relay.station?.terminate(); client.nudge(); await pause(5); client.nudge(); await on(client); client.nudge(); }
    await pause(200); assert.equal(relay.open, 1);
    client.nudge(); client.want(false); client.nudge(); await until(() => relay.open === 0, 'the end'); await pause(150);
    assert.deepEqual([relay.open, client.service.state], [0, 'idle']);

    // Whoever hears of it can change their mind at once.
    const { client: other } = station(t, relay.origin); let minds = 0; relay.requests.length = 0;
    other.subscribe(() => { if (other.service.state === 'connecting' && minds++ < 2) { other.want(false); if (minds === 1) other.want(true); } });
    other.want(true); await pause(100); assert.deepEqual([minds, relay.requests.length, other.service.state], [2, 0, 'idle']);
    other.want(true); await on(other); await pause(50); assert.deepEqual([relay.requests.length, relay.open], [1, 1]);
  });
});

test('close() is done in time whatever is going on, and nothing starts again', async t => {
  const relay = await fakeRelay(t), quiet = net.createServer(socket => { socket.on('error', () => {}); }).listen(0, '127.0.0.1');
  await once(quiet, 'listening'); t.after(() => quiet.close());
  const never = () => new Promise<never>(() => {}), deaf = (ws: WebSocket) => { (ws as unknown as { _socket: net.Socket })._socket.pause(); };
  const moments: [string, string, Partial<RemoteRelayOptions>, (client: RemoteRelay) => Promise<unknown> | void, (() => void)?][] = [
    ['idle', relay.origin, {}, () => {}],
    ['asking for a pass', relay.origin, { cloud: { pass: never } }, client => client.want(true)],
    ['looking up the name', 'http://relay.invalid', { resolveHost: createInternetFetch({ lookup: never }).resolveHost }, client => { client.want(true); return pause(20); }],
    ['connecting', `http://127.0.0.1:${(quiet.address() as AddressInfo).port}`, {}, client => { client.want(true); return pause(30); }],
    ['waiting for ready', relay.origin, {}, client => { relay.greet = 'nothing'; client.want(true); return until(() => relay.open === 1); }, () => { relay.greet = 'challenge'; }],
    ['connected', relay.origin, {}, client => { client.want(true); return on(client); }],
    ['connected to a relay that hangs', relay.origin, {}, async client => { client.want(true); await on(client); deaf(relay.station!); }],
    ['pausing', relay.origin, {}, client => { relay.refuse = () => ({ status: 503 }); client.want(true); return issue(client, 'service'); }, () => { relay.refuse = undefined; }],
  ];
  await logged(t, async () => {
    for (const [what, origin, more, begin, after] of moments) {
      const { client, states, pipes } = station(t, origin, more); await begin(client);
      const ends: string[] = [], asked = what === 'connected' ? client.ice('someone') : undefined;
      if (what === 'connected') { relay.phone(); await until(() => pipes.length); pipes[0].pipe.read(null, reason => ends.push(reason)); }
      const { station: theirs } = relay, began = performance.now(), { length } = states;
      await Promise.all([client.close(), client.close()]);
      assert.ok(performance.now() - began < 500, `${what}: ${performance.now() - began} ms`);
      if (what === 'connected') assert.notEqual(theirs!.readyState, theirs!.OPEN, 'The relay heard it, so that phones know at once.');
      after?.(); const { length: requests } = relay.requests;
      if (asked) { assert.deepEqual([ends, await asked], [['closed'], { stun: STUN, turn: [] }]); }
      client.want(true); client.nudge(); client.forget('someone'); await pause(120);
      assert.deepEqual([what, client.service, states.length, relay.requests.length], [what, { state: 'idle', issue: null }, length, requests]);
      assert.deepEqual(await client.ice('someone else'), { stun: [], turn: [] });
    }
  });
});

test('an error in what handles a phone ends that phone, and the others and the connection go on', async t => {
  const relay = await fakeRelay(t), pipes: RemotePipe[] = []; let bad = '', badNews = 0;
  const { client } = station(t, relay.origin, { accept: (pipe, _path, admit) => {
    if (bad === 'accept') throw new Error('accept failed');
    if (bad === 'promise') return Promise.reject(new Error('accept failed later'));
    const mine = bad; pipes.push(pipe); admit();
    pipe.read(bytes => { if (mine === 'message') throw new Error('reader failed'); pipe.send(bytes); }, () => { if (mine === 'end') throw new Error('closer failed'); });
  } });
  client.subscribe(() => { badNews++; throw new Error('listener failed'); });
  let news = 0; client.subscribe(() => { news++; });
  const talk = async (pipe: RemotePipe, value: number) => { const answer = new Promise<number>((done, no) => pipe.read(bytes => done(bytes[0]), no)); pipe.send(Uint8Array.of(value)); return answer; };
  const lines = await logged(t, async () => {
    client.want(true); await on(client);
    const first = relay.phone().pipe; assert.equal(await talk(first, 1), 1);
    for (bad of ['accept', 'promise', 'message']) await assert.rejects(talk(relay.phone().pipe, 2), reason => reason === 'ended', bad);
    bad = 'end'; const ending = relay.phone(), last = relay.phone(); await until(() => pipes.length === 4, 'the last two');
    relay.station!.send(encodeRelayFrame(RelayFrame.CLOSE, ending.number));
    assert.deepEqual([await talk(last.pipe, 3), await talk(first, 4), relay.requests.length], [3, 4, 1]);
    // The connection goes. The one that fails on the way out doesn't keep the others from hearing it.
    const ends: string[] = []; pipes[0].read(null, reason => ends.push(reason)); pipes[3].read(null, () => { throw new Error('closer failed'); });
    bad = ''; const { number } = relay.phone(); await until(() => pipes.length === 5); pipes[4].read(null, reason => ends.push(reason)); assert.ok(number);
    relay.station!.terminate(); await until(() => ends.length === 2, 'both to hear of the end'); await on(client);
    assert.equal(await talk(relay.phone().pipe, 5), 5);
  });
  assert.ok(badNews >= 4 && news === badNews);
  for (const what of ['accept failed', 'accept failed later', 'reader failed', 'closer failed', 'listener failed']) assert.ok(lines.some(line => line.startsWith('[remote] ') && line.includes(what)), what);
});

test('a relay that sends far too much, or more phones than there is room for, is cut off', async t => {
  const relay = await fakeRelay(t), { client, pipes } = station(t, relay.origin);
  await logged(t, async () => {
    client.want(true); await on(client);
    for (let phone = 1; phone <= 80; phone++) relay.phone(phone);
    await until(() => relay.frames.length === 16, 'the refusals'); assert.equal(pipes.length, 64);
    const { length } = relay.requests;
    relay.station!.send(new Uint8Array(200_000)); await until(() => relay.requests.length > length, 'a new connection'); await on(client);
    assert.ok(pipes.every(({ pipe }) => pipe.closed));
  });
});
