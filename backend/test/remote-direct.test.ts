import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type os from 'node:os';
import { WebSocket } from 'ws';
import type { RemoteDirectOptions, RemoteDirectPeer } from '../src/remote/types.js';
import { createRemoteDirect } from '../src/remote/direct.js';
import { acceptAsStation, connectAsPhone, createStationKey, decodeRelayFrame, encodeRelayFrame, openStationKey, RelayFrame, RemotePipe, type RelayFrameKind } from '../../shared/remote-link.js';

// The station's half of direct connections, with a scripted page in the place of Studio's engine.

const adapter = (...addresses: string[]) => addresses.map(address => ({ address, internal: false, family: address.includes(':') ? 'IPv6' : 'IPv4' }) as os.NetworkInterfaceInfo);
const ADAPTERS = {
  lo0: [{ address: '127.0.0.1', internal: true, family: 'IPv4' } as os.NetworkInterfaceInfo],
  en0: adapter('192.168.1.20', 'fd00::20', '2001:db8:1::20'), bridge100: adapter('192.168.2.1'),
  utun4: adapter('10.8.0.2', '2001:db8:9::2'), en7: adapter('2001:db8:7::7'),
};
const line = (address: string, type = 'host', protocol = 'udp') => `candidate:1 1 ${protocol} 2122260223 ${address} 50000 typ ${type} generation 0 ufrag abcd`;
const until = async (what: string, ready: () => unknown) => {
  for (const end = Date.now() + 3000; !ready();) { assert.ok(Date.now() < end, `still waiting for ${what}`); await new Promise(resolve => setTimeout(resolve, 2)); }
};

async function station(t: TestContext) {
  let time = 1_000_000;
  const direct = createRemoteDirect({
    isEngine: req => { if (req.headers.cookie === 'broken') throw new Error('no database'); return req.headers.cookie === 'engine'; },
    networks: () => ADAPTERS, clock: () => time,
  });
  const server = http.createServer(); server.on('upgrade', (req, socket, head) => direct.handleUpgrade(req, socket, head));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/studio/remote`;
  t.after(() => { direct.close(); server.close(); server.closeAllConnections(); });
  const page = async () => {
    const socket = new WebSocket(address, { headers: { cookie: 'engine' } }), got: Record<string, unknown>[] = [], frames: { kind: number; phone: number; payload: Uint8Array }[] = [];
    let closed = 0; socket.on('close', code => { closed = code; }); socket.on('error', () => {});
    socket.on('message', (data: Buffer, binary) => { if (binary) frames.push(decodeRelayFrame(data)!); else got.push(JSON.parse(String(data))); });
    await once(socket, 'open');
    return {
      socket, got, frames, get closed() { return closed; },
      say: (message: unknown) => socket.send(typeof message === 'string' ? message : JSON.stringify(message)),
      frame: (kind: RelayFrameKind, phone: number, payload?: Uint8Array) => socket.send(encodeRelayFrame(kind, phone, payload)),
      offer: (phone: number, u = 1, sdp = 'v=0\r\n') => socket.send(JSON.stringify({ t: 'offer', phone, u, sdp, pictures: { program: true, scenes: true }, full: false })),
    };
  };
  /** What the door gives and hears about one phone. */
  const phone = (change: Partial<RemoteDirectOptions> = {}) => {
    const log = { offers: [] as { u: number; sdp: string }[], candidates: [] as string[], pipes: [] as RemotePipe[], ends: [] as string[] };
    const peer = direct.open({
      tiles: true, pictures: { program: true, scenes: false }, via: 'any', ice: [],
      onoffer: offer => { log.offers.push(offer); }, oncandidate: candidate => { log.candidates.push(candidate.candidate!); },
      onpipe: pipe => { log.pipes.push(pipe); }, onend: why => { log.ends.push(why); }, ...change,
    });
    return { ...log, peer: peer as RemoteDirectPeer };
  };
  return { direct, address, page, phone, later: (ms: number) => { time += ms; } };
}

test('only Studio’s engine page gets in, and the newest one wins', async t => {
  t.mock.method(console, 'error', () => {});
  const { direct, address, page, phone } = await station(t);
  assert.deepEqual([direct.ready, direct.rest, phone().peer], [false, null, null]);
  for (const cookie of ['', 'someone']) {
    const stranger = new WebSocket(address, { headers: { cookie } }); stranger.on('error', () => {});
    const [, answer] = await once(stranger, 'unexpected-response'); assert.equal(answer.statusCode, 401);
  }
  // A question that fails refuses, and the station goes on.
  const broken = new WebSocket(address, { headers: { cookie: 'broken' } }); await once(broken, 'error');
  // The older page still says something at the moment it is replaced: nobody listens to it any more.
  let news = 0; const stop = direct.subscribe(() => { if (++news === 3) first.say({ t: 'rest', rest: 'all' }); });
  const first = await page();
  await until('the engine', () => direct.ready); assert.equal(news, 1);
  first.say({ t: 'rest', rest: 'scenes' }); await until('rest', () => direct.rest === 'scenes');
  first.say({ t: 'rest', rest: 'scenes' }); first.say({ t: 'rest', rest: 'some' });
  const old = phone(); await until('the order', () => first.got.length === 1);
  const second = await page();
  await until('the older page’s goodbye', () => first.closed);
  assert.deepEqual([first.closed, old.ends, direct.ready, direct.rest, news], [4001, ['engine'], true, null, 3]);
  const fresh = phone(); await until('the newer page’s order', () => second.got.length === 1);
  second.offer(second.got[0].phone as number); await until('its offer', () => fresh.offers.length === 1);
  assert.deepEqual([old.offers.length, old.ends], [0, ['engine']], 'The older connection is over, once');
  stop(); second.socket.terminate(); await until('the engine to leave', () => !direct.ready); assert.equal(news, 3);
});

test('offers and answers pass once, and each side only hears of addresses that can work', async t => {
  const { page, phone } = await station(t), engine = await page();
  const ice = [{ urls: 'stun:example.test' }], any = phone({ ice });
  await until('the order', () => engine.got.length === 1);
  const id = engine.got[0].phone as number;
  assert.deepEqual(engine.got, [{ t: 'open', phone: id, tiles: true, pictures: { program: true, scenes: false }, ice }]);
  any.peer.answer(1, 'too early');
  const mixed = `v=0\r\na=${line('192.168.1.20')}\r\na=${line('10.8.0.2')}\r\na=ice-ufrag:abcd\r\n`;
  engine.offer(id, 1, mixed); await until('the offer', () => any.offers.length === 1);
  assert.deepEqual(any.offers, [{ u: 1, sdp: `v=0\r\na=${line('192.168.1.20')}\r\na=ice-ufrag:abcd\r\n`, pictures: { program: true, scenes: true }, full: false }]);
  const own = [line('192.168.1.20'), line('fd00::20'), line('2001:db8:1::20'), line('192.168.2.1'), line('203.0.113.9', 'srflx'), line('198.51.100.4', 'relay')];
  const useless = [line('10.8.0.2'), line('2001:db8:9::2'), line('2001:db8:7::7'), line('127.0.0.1'), line('192.168.1.20', 'host', 'tcp'), 'candidate:nonsense', ''];
  for (const candidate of [...useless, ...own]) engine.say({ t: 'ice', phone: id, candidate: { candidate, sdpMid: '0', sdpMLineIndex: 0 } });
  await until('its addresses', () => any.candidates.length === own.length); assert.deepEqual(any.candidates, own);
  // The phone answers each offer once. Its addresses all pass, except TCP, and so do the names that browsers hide them behind.
  any.peer.answer(2, 'another'); any.peer.answer(1, 'x'.repeat(33 * 1024));
  any.peer.answer(1, `v=0\r\na=${line('192.168.1.55')}\r\na=${line('192.168.1.55', 'host', 'tcp')}\r\n`); any.peer.answer(1, 'again');
  const phones = [line('192.168.1.55'), line('b8f0c0de.local', 'host', 'UDP'), line('203.0.113.77', 'srflx')];
  // Any other name would be looked up on the internet, for someone who only wants to know that it was.
  for (const candidate of [line('192.168.1.55', 'host', 'TCP'), line('printer'), line('b8f0c0de.local.example.com', 'srflx'), `${line('192.168.1.55')} ${'x'.repeat(1100)}`, ...phones]) any.peer.candidate({ candidate, sdpMid: '0' });
  any.peer.candidate({ candidate: 5 } as never); any.peer.show({ program: false, scenes: true }); any.peer.inside(true);
  await until('all of it', () => engine.got.length === 7);
  assert.deepEqual(engine.got.slice(1), [
    { t: 'answer', phone: id, u: 1, sdp: `v=0\r\na=${line('192.168.1.55')}\r\n` },
    ...phones.map(candidate => ({ t: 'ice', phone: id, candidate: { candidate, sdpMid: '0' } })),
    { t: 'show', phone: id, pictures: { program: false, scenes: true } }, { t: 'inside', phone: id, inside: true },
  ]);
  // At most 40 addresses after each offer. Eight came already.
  for (let i = 0; i < 60; i++) any.peer.candidate({ candidate: line('192.168.1.55') });
  engine.offer(id, 2); await until('the next offer', () => any.offers.length === 2);
  any.peer.answer(1, 'late'); any.peer.candidate({ candidate: phones[0] });
  await until('the rest', () => engine.got.length === 7 + 32 + 1);
  assert.ok(engine.got.slice(7).every(message => message.t === 'ice'));
  // Addresses inside an answer count too.
  any.peer.answer(2, `v=0\r\n${`a=${phones[0]}\r\n`.repeat(60)}`); any.peer.candidate({ candidate: phones[0] }); any.peer.show({ program: true, scenes: true });
  await until('the second answer', () => engine.got.at(-1)!.t === 'show'); assert.deepEqual(engine.got.slice(7 + 32 + 1, -1), [{ t: 'answer', phone: id, u: 2, sdp: `v=0\r\n${`a=${phones[0]}\r\n`.repeat(39)}` }]);
});

test('the way over the internet never names an address of either side’s own network', async t => {
  const { page, phone } = await station(t), engine = await page(), far = phone({ via: 'internet' });
  await until('the order', () => engine.got.length === 1);
  const id = engine.got[0].phone as number, own = [line('192.168.1.20'), line('fd00::20'), line('2001:db8:1::20'), line('b8f0c0de.local')], wide = [line('203.0.113.9', 'srflx'), line('2001:db8:1::20', 'relay')];
  const sdp = ['v=0', ...[...own, ...wide].map(each => `a=${each}`), 'a=end-of-candidates', ''].join('\r\n'), cleaned = ['v=0', ...wide.map(each => `a=${each}`), 'a=end-of-candidates', ''].join('\r\n');
  engine.offer(id, 1, sdp);
  for (const candidate of [...own, ...wide]) engine.say({ t: 'ice', phone: id, candidate: { candidate } });
  await until('its addresses', () => far.candidates.length === 2);
  far.peer.answer(1, sdp); for (const candidate of [...own, ...wide]) far.peer.candidate({ candidate });
  await until('the phone’s', () => engine.got.length === 4);
  assert.deepEqual([far.offers[0].sdp, far.candidates, engine.got[1].sdp, engine.got.slice(2).map(message => (message.candidate as RTCIceCandidateInit).candidate)], [cleaned, wide, cleaned, wide]);
});

test('a phone and the station speak privately through the engine page', async t => {
  const logged = t.mock.method(console, 'error', () => {}), { page, phone } = await station(t), engine = await page(), key = await openStationKey(await createStationKey()), door = phone();
  await until('the order', () => engine.got.length === 1);
  const id = engine.got[0].phone as number;
  // Nonsense, and phones nobody asked for, change nothing.
  for (const noise of ['{', '[]', '{"t":"ice"}', { t: 'offer', phone: id, u: 0, sdp: '', full: false }, { t: 'end', phone: id }]) engine.say(noise);
  engine.socket.send(Uint8Array.of(9, 9)); engine.frame(RelayFrame.OPEN, id + 5); engine.frame(RelayFrame.DATA, id, Uint8Array.of(1));
  engine.frame(RelayFrame.OPEN, id); await until('the pipe', () => door.pipes.length === 1);
  const pipe = new RemotePipe({ send: bytes => engine.frame(RelayFrame.DATA, id, bytes), close: () => {} });
  engine.socket.on('message', (data: Buffer, binary) => { const frame = binary && decodeRelayFrame(data); if (frame && frame.kind === RelayFrame.DATA) pipe.received(frame.payload); });
  const [there, here] = await Promise.all([connectAsPhone(pipe, { station: key.id }), acceptAsStation(door.pipes[0], { key })]);
  const heard: unknown[] = []; here.listen(value => { heard.push(value); void here.send({ echo: value, list: 'é'.repeat(70_000) }); }); there.listen(value => { heard.push((value as { list: string }).list.length); });
  await there.send({ t: 'hello' }); await until('an answer', () => heard.length === 2);
  assert.deepEqual(heard, [{ t: 'hello' }, 70_000]);
  // The channel closed in the engine page.
  engine.frame(RelayFrame.CLOSE, id); await until('the end', () => door.ends.length); engine.frame(RelayFrame.CLOSE, id); engine.frame(RelayFrame.OPEN, id);
  const after = phone(); await until('another phone', () => engine.got.length === 2);
  assert.deepEqual([door.ends, here.closed, door.pipes.length, after.ends, logged.mock.callCount()], [['error'], true, 1, [], 0]);
});

test('either side can end a connection, and the door hears of it once unless it did so itself', async t => {
  const { page, phone } = await station(t), engine = await page();
  const doors = ['a', 'b', 'c', 'd', 'e'].map(() => phone());
  await until('the orders', () => engine.got.length === 5);
  const ids = engine.got.map(order => order.phone as number), got: number[] = [], closes = () => engine.frames.filter(frame => frame.kind === RelayFrame.CLOSE).map(frame => frame.phone);
  for (const id of ids) engine.frame(RelayFrame.OPEN, id);
  await until('the pipes', () => doors.every(door => door.pipes.length));
  const [longer, twice, pipeOnly, both, never] = doors;
  for (const door of doors) door.pipes[0].read(bytes => { got.push(bytes.length); }, null);
  engine.frame(RelayFrame.DATA, ids[0], new Uint8Array(64 * 1024)); engine.frame(RelayFrame.DATA, ids[0], new Uint8Array(64 * 1024 + 1)); engine.frame(RelayFrame.OPEN, ids[1]);
  await until('both', () => twice.ends.length); assert.deepEqual([longer.ends, twice.ends, got], [['error'], ['error'], [65536]], 'The one that is too long was never passed on');
  pipeOnly.pipes[0].close('damaged'); assert.deepEqual(pipeOnly.ends, [], 'Not while the door is still at it');
  both.pipes[0].close('ended'); both.peer.close(); both.peer.close(); never.peer.close();
  await until('the closes', () => closes().length >= 5);
  assert.deepEqual([pipeOnly.ends, both.ends, never.ends, never.pipes[0].closed, closes().sort()], [['error'], [], [], true, [...ids].sort()]);
  for (const door of doors) { door.peer.show({ program: true, scenes: true }); door.peer.restart(); door.peer.candidate({ candidate: line('192.168.1.55') }); door.peer.answer(1, 'x'); }
  phone(); await until('the next phone', () => engine.got.length === 6); assert.equal(engine.got[5].t, 'open', 'Nothing more was said about connections that are over');
});

test('a phone may look for a way again every 2 seconds, and 30 times in 10 minutes', async t => {
  const { page, phone, later } = await station(t), engine = await page(), { peer } = phone(), restarts = () => engine.got.filter(message => message.t === 'restart').length;
  const settled = async () => { const shows = engine.got.length; peer.show({ program: true, scenes: true }); await until('the marker', () => engine.got.length > shows && engine.got.at(-1)!.t === 'show'); return restarts(); };
  // Not counted from its start: the phone asked for that earlier, and the door counts it from then.
  peer.restart(); later(1999); peer.restart(); assert.equal(await settled(), 1);
  later(1); peer.restart(); peer.restart(); assert.equal(await settled(), 2);
  for (let i = 0; i < 40; i++) { later(2000); peer.restart(); } assert.equal(await settled(), 30);
  later(10 * 60_000); peer.restart(); assert.equal(await settled(), 31);
});

test('an error anywhere ends that phone’s connection and nothing else', async t => {
  const logged = t.mock.method(console, 'error', () => {}), { direct, page, phone } = await station(t), fail = () => { throw new Error('on purpose'); };
  direct.subscribe(fail); const engine = await page(); await until('the engine', () => direct.ready);
  const steady = phone(), ends: string[] = [], onend = (why: string) => { ends.push(why); throw new Error('on purpose'); };
  // At once, and later in a promise that nobody waits for.
  for (const way of [fail, (async () => fail()) as never]) { phone({ onoffer: way, onend }); phone({ oncandidate: way, onend }); phone({ onpipe: way, onend }); }
  const reading = phone({ onend });
  await until('the orders', () => engine.got.length === 8);
  const ids = engine.got.map(order => order.phone as number);
  for (const id of ids) {
    engine.frame(RelayFrame.OPEN, id);
    if (id === ids[7]) { await until('its pipe', () => reading.pipes.length); reading.pipes[0].read(fail, fail); }
    engine.offer(id); engine.say({ t: 'ice', phone: id, candidate: { candidate: line('192.168.1.20') } }); engine.frame(RelayFrame.DATA, id, Uint8Array.of(7));
  }
  await until('seven ends', () => ends.length === 7);
  assert.deepEqual(ends, Array(7).fill('error'));
  assert.ok(logged.mock.callCount() >= 15, 'Each error, the ones while ending included, and the listener’s');
  engine.say({ t: 'rest', rest: 'all' }); await until('the station to go on', () => direct.rest === 'all');
  const bytes: number[] = []; steady.pipes[0].read(data => { bytes.push(...data); }, null); steady.pipes[0].send(Uint8Array.of(8));
  await until('the steady phone', () => engine.frames.some(frame => frame.kind === RelayFrame.DATA));
  assert.deepEqual([bytes, steady.ends, steady.offers.length, steady.candidates.length], [[7], [], 1, 1]);
});

test('when the engine page goes, so do its phones’ connections, until another page comes', async t => {
  t.mock.method(console, 'error', () => {});
  const { direct, address, page, phone } = await station(t), engine = await page(), door = phone(), ends: string[] = [];
  phone({ onend: why => { ends.push(why, String(phone().peer)); throw new Error('on purpose'); } }); const last = phone();
  await until('the orders', () => engine.got.length === 3);
  engine.say({ t: 'rest', rest: 'all' }); engine.frame(RelayFrame.OPEN, engine.got[0].phone as number); await until('the pipe', () => door.pipes.length === 1 && direct.rest);
  // Far too long for this socket: it ends, as if the page had crashed.
  engine.socket.send(new Uint8Array(200 * 1024));
  await until('the end', () => !direct.ready);
  assert.deepEqual([door.ends, last.ends, ends, door.pipes[0].closed, direct.rest], [['engine'], ['engine'], ['engine', 'null'], true, null]);
  const next = await page(), again = phone(); await until('the new page', () => next.got.length === 1);
  direct.close(); await until('everything to end', () => next.closed); assert.deepEqual([again.ends, direct.ready], [['engine'], false]);
  const late = new WebSocket(address, { headers: { cookie: 'engine' } }); late.on('error', () => {});
  const [, answer] = await once(late, 'unexpected-response'); assert.equal(answer.statusCode, 503);
});
