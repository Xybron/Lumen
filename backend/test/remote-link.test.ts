import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { acceptAsStation, checkRelayChallenge, connectAsPhone, createLinkSecret, createStationKey, decodeRelayFrame, decodeRemoteLink, encodeRelayFrame, encodeRemoteLink, fromBase64Url, isRemoteRoute, openStationKey, openTicket, RelayFrame, RemoteLinkError, RemotePipe, sealTicket, signRelayChallenge, ticketNameOf, toBase64Url } from '../../shared/remote-link.js';

type Tap = (bytes: Uint8Array, from: 'phone' | 'station') => Uint8Array[];
/** Two ends of one connection. The tap sees and can change everything, as a relay could. */
function connection(tap: Tap = bytes => [bytes]) {
  let phone!: RemotePipe, station!: RemotePipe;
  const later = (run: () => void) => { queueMicrotask(run); };
  phone = new RemotePipe({ send: bytes => later(() => tap(bytes, 'phone').forEach(value => station.received(value))), close: () => later(() => station.ended()) });
  station = new RemotePipe({ send: bytes => later(() => tap(bytes, 'station').forEach(value => phone.received(value))), close: () => later(() => phone.ended()) });
  return { phone, station };
}
const key = await openStationKey(await createStationKey());
const settle = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));
async function connected(tap?: Tap) {
  const pipes = connection(tap);
  const [phone, station] = await Promise.all([connectAsPhone(pipes.phone, { station: key.id }), acceptAsStation(pipes.station, { key })]);
  return { phone, station };
}
const code = (expected: string) => (error: unknown) => error instanceof RemoteLinkError && error.code === expected;

test('a link carries the station and its secret, and a damaged one is refused', () => {
  const secret = createLinkSecret(), link = encodeRemoteLink({ station: key.id, secret }), read = decodeRemoteLink(`#${link}`)!;
  assert.equal(link.length, 44);
  assert.deepEqual([...read.secret], [...secret]); assert.deepEqual([...read.station], [...key.id]);
  assert.equal(read.route, key.route); assert.ok(isRemoteRoute(read.route));
  for (const damaged of ['', '#', link.slice(0, 43), `${link}A`, `B${link.slice(1)}`, link.replace(/.$/, '='), 'x'.repeat(44), null, undefined]) assert.equal(decodeRemoteLink(damaged), null, String(damaged));
  for (const route of ['', 'short', `${read.route}A`, `${read.route.slice(0, 21)}B`, `../${read.route.slice(3)}`]) assert.equal(isRemoteRoute(route), false, route);
});

test('a link survives being put into a message', () => {
  // Android leaves a hyphen at the end of an address out of the link when text follows it.
  for (let count = 0; count < 4000; count++) assert.match(encodeRemoteLink({ station: key.id, secret: createLinkSecret() }), /[A-Za-z0-9]$/);
  const link = encodeRemoteLink({ station: key.id, secret: createLinkSecret() });
  for (const text of [link, `#${link}`, `#${link}.`, `#${link})`, `#${link}, see you Sunday`, `#${link}&utm_source=chat`, ` ${link}\n`]) assert.deepEqual([...decodeRemoteLink(text)!.station], [...key.id], text);
  // Links made before this rule still open.
  const old = crypto.getRandomValues(new Uint8Array(16)); old[15] |= 62;
  assert.deepEqual([...decodeRemoteLink(encodeRemoteLink({ station: key.id, secret: old }))!.secret], [...old]);
});

test('messages arrive in order, both ways, however long', async () => {
  const { phone, station } = await connected(), toStation: unknown[] = [], toPhone: unknown[] = [];
  station.listen(value => toStation.push(value)); phone.listen(value => toPhone.push(value));
  const long = { items: Array.from({ length: 6000 }, (_, index) => ({ index, text: `Slide ${index * 7919} · Ẹ̀kọ́ 恵み` })) }, noise = toBase64Url(crypto.getRandomValues(new Uint8Array(60_000)).slice()) + toBase64Url(crypto.getRandomValues(new Uint8Array(60_000)));
  for (let index = 0; index < 20; index++) void phone.send({ index });
  void station.send(long); void station.send({ noise }); await station.send({ after: true }); await settle(80);
  assert.deepEqual(toStation, Array.from({ length: 20 }, (_, index) => ({ index })));
  assert.deepEqual(toPhone, [long, { noise }, { after: true }]);
});

test('what is sent right behind the handshake waits for its reader', async () => {
  // Both frames of the first message can land in the same moment as the station's answer.
  const held: Uint8Array[] = []; let release: (() => void) | undefined;
  const pipes = connection((bytes, from) => { if (from === 'phone') return [bytes]; held.push(bytes); if (held.length === 3) release?.(); return []; });
  const all = new Promise<void>(resolve => { release = resolve; });
  const joining = connectAsPhone(pipes.phone, { station: key.id }), station = await acceptAsStation(pipes.station, { key });
  void station.send({ first: 1 }); void station.send({ second: 2 }); await all;
  for (const bytes of held) pipes.phone.received(bytes);
  const phone = await joining, got: unknown[] = []; await settle();
  phone.listen(value => got.push(value));
  assert.deepEqual(got, [{ first: 1 }, { second: 2 }]);
});

test('the relay sees no text, and never the link secret', async () => {
  const seen: Uint8Array[] = [], secret = toBase64Url(createLinkSecret());
  const { phone, station } = await connected(bytes => { seen.push(bytes); return [bytes]; });
  station.listen(() => {}); phone.listen(() => {});
  await phone.send({ t: 'join', secret, name: 'Grace' }); await station.send({ t: 'state', scene: 'Wide camera' }); await settle();
  const everything = Buffer.concat(seen).toString('latin1');
  for (const text of [secret, 'Grace', 'Wide camera', 'join']) assert.ok(!everything.includes(text), text);
});

test('someone between the phone and the station cannot pose as the station', async () => {
  const impostor = await openStationKey(await createStationKey());
  const pipes = connection();
  const posing = acceptAsStation(pipes.station, { key: impostor }).catch(() => null);
  await assert.rejects(connectAsPhone(pipes.phone, { station: key.id }), code('station-mismatch')); await posing;
  // Showing the real station's public key does not help without its private half.
  const stolen = connection(); const forged = acceptAsStation(stolen.station, { key: { ...impostor, publicKey: key.publicKey } }).catch(() => null);
  await assert.rejects(connectAsPhone(stolen.phone, { station: key.id }), code('station-mismatch')); await forged;
  // Swapping either side's fresh key breaks the signature.
  for (const target of ['phone', 'station'] as const) {
    const fresh = new Uint8Array(await crypto.subtle.exportKey('raw', (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])).publicKey)); let first = true;
    const swapped = connection((bytes, from) => { if (from !== target || !first) return [bytes]; first = false; const changed = bytes.slice(); changed.set(fresh, target === 'phone' ? 3 : 2); return [changed]; });
    const answering = acceptAsStation(swapped.station, { key }).catch(() => null);
    await assert.rejects(connectAsPhone(swapped.phone, { station: key.id }), code('station-mismatch'), target); await answering;
  }
});

test('an altered, repeated, missing or reordered message ends the connection', async () => {
  const cases: Record<string, (records: Uint8Array[]) => Uint8Array[]> = {
    altered: ([one, two]) => { const changed = one.slice(); changed[changed.length - 1] ^= 1; return [changed, two]; },
    repeated: ([one, two]) => [one, one, two], missing: ([, two]) => [two], reordered: ([one, two]) => [two, one],
  };
  for (const [name, change] of Object.entries(cases)) {
    let handshake = true; const records: Uint8Array[] = [];
    const { phone, station } = await connected((bytes, from) => { if (handshake || from === 'station') return [bytes]; records.push(bytes); return records.length === 2 ? change(records) : []; });
    handshake = false;
    const got: { n: number }[] = []; let ended = '';
    station.listen(value => got.push(value as { n: number }), reason => { ended = reason; });
    void phone.send({ n: 1 }); await phone.send({ n: 2 }); await settle();
    assert.equal(ended, 'damaged', name); assert.ok(station.closed, name);
    assert.deepEqual(got, name === 'repeated' ? [{ n: 1 }] : [], name);
    assert.equal(await station.send({ late: true }), false, name);
  }
});

test('a stranger cannot make the station hold or unpack something huge', async () => {
  const { phone, station } = await connected(); let ended = '';
  station.listen(() => assert.fail('Too long to deliver.'), reason => { ended = reason; });
  await phone.send({ text: 'x'.repeat(70_000) }); await settle();
  assert.equal(ended, 'damaged');
  // Nobody reads yet: the pipe holds a few messages, then ends.
  const flooded = connection(); for (let index = 0; index < 65; index++) flooded.station.received(new Uint8Array(10));
  assert.ok(flooded.station.closed);
});

/** A phone written by hand, so it can send what Lumen's own page never would. It needs no link. */
async function stranger() {
  const { subtle } = crypto, bytes = (...parts: (Uint8Array | number[] | string)[]) => new Uint8Array(Buffer.concat(parts.map(part => Buffer.from(part as Uint8Array))));
  const toPhone: Uint8Array[] = [], pipe = new RemotePipe({ send: value => { toPhone.push(value); }, close: () => {} });
  const own = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const hello = bytes([1, 1, 1], new Uint8Array(await subtle.exportKey('raw', own.publicKey)), crypto.getRandomValues(new Uint8Array(16)));
  pipe.received(hello);
  const station = await acceptAsStation(pipe, { key }), open = toPhone[0].slice(0, 2 + 65 + 16 + 65);
  const salt = await subtle.digest('SHA-256', bytes('lumen-remote/1 handshake\n', hello, open));
  const theirs = await subtle.importKey('raw', open.slice(2, 67), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await subtle.importKey('raw', await subtle.deriveBits({ name: 'ECDH', public: theirs }, own.privateKey, 256), 'HKDF', false, ['deriveKey']);
  const sealing = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: Buffer.from('lumen-remote/1 phone to station') }, shared, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  let count = 0;
  const seal = async (...plain: (number[] | string)[]) => { const iv = Buffer.alloc(12); iv.writeUInt32BE(count++, 8); return bytes([3], new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, sealing, bytes(...plain)))); };
  const got: unknown[] = []; const seen = { got, ended: '' }; station.listen(value => got.push(value), reason => { seen.ended = reason; });
  return { pipe, station, seal, seen };
}

test('a stranger cannot fill the station with empty pieces, a flood, or things that are not messages', async () => {
  // "More to come", with nothing in it: never a message, so nothing would ever count it.
  const empty = await stranger();
  empty.pipe.received(await empty.seal([2])); await settle();
  assert.equal(empty.seen.ended, 'damaged', 'A piece that promises more has to be full.');
  // More than the station can open meanwhile.
  const flood = await stranger(), frames: Uint8Array[] = [];
  for (let index = 0; index < 5000; index++) frames.push(await flood.seal([0], '{"t":"got","n":1}'));
  for (const frame of frames) flood.pipe.received(frame);
  assert.ok(flood.station.closed); await settle(); assert.ok(flood.seen.got.length < 100, `${flood.seen.got.length} read`);
  // What a phone sends in one go after a break is no flood.
  const back = await stranger(), burst: Uint8Array[] = [];
  for (let index = 0; index < 40; index++) burst.push(await back.seal([0], `{"t":"got","n":${index}}`));
  for (const frame of burst) back.pipe.received(frame);
  await settle(); assert.equal(back.seen.got.length, 40); assert.equal(back.station.closed, false);
  for (const text of ['null', '7', '"text"', '[{"t":"hello"}]', 'true']) {
    const odd = await stranger(); odd.pipe.received(await odd.seal([0], text)); await settle();
    assert.deepEqual(odd.seen, { got: [], ended: 'damaged' }, text);
  }
  // Before the handshake: a few large messages are as bad as many small ones.
  const heavy = connection(); for (let index = 0; index < 12; index++) heavy.station.received(new Uint8Array(60_000));
  assert.ok(heavy.station.closed);
});

test('a silent, closed or newer other side is reported, not waited for', async () => {
  const silent = connection(() => []);
  await assert.rejects(connectAsPhone(silent.phone, { station: key.id, timeoutMs: 20 }), code('timeout')); assert.ok(silent.phone.closed);
  const closing = connection(() => []), waiting = connectAsPhone(closing.phone, { station: key.id }); closing.phone.ended('station-offline');
  await assert.rejects(waiting, (error: RemoteLinkError) => error.code === 'closed' && error.message === 'station-offline');
});

test('a page and a station of different versions tell each other, and nobody in between can pretend it', async () => {
  // Two versions of the module, as a phone and a computer that were not updated at the same time.
  const versioned = async (version: number) => {
    const source = (await readFile(new URL('../../shared/remote-link.js', import.meta.url), 'utf8')).replace('REMOTE_PROTOCOL = 1', `REMOTE_PROTOCOL = ${version}`);
    return await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`) as typeof import('../../shared/remote-link.js');
  };
  const [older, newer] = [await versioned(1), await versioned(2)];
  for (const [page, station, theirs, ours] of [[newer, older, 1, 2], [older, newer, 2, 1]] as const) {
    const pipes = connection(), stationKey = await station.openStationKey(await station.createStationKey());
    const accepting = station.acceptAsStation(pipes.station, { key: stationKey }).catch(error => error), joining = page.connectAsPhone(pipes.phone, { station: stationKey.id }).catch(error => error);
    assert.deepEqual([(await joining).code, (await joining).version, (await accepting).code, (await accepting).version], ['version', theirs, 'version', ours]);
  }
  // The relay invents the answer, reuses one, or changes its number: the page doesn't believe it.
  const forged = [
    (_real: Uint8Array) => Uint8Array.from([2, 9]),
    (_real: Uint8Array) => { const noise = new Uint8Array(2 + 65 + 64).fill(9); noise[0] = 2; return noise; },
    (real: Uint8Array) => { const changed = real.slice(); changed[1] = 9; return changed; },
  ];
  let real!: Uint8Array;
  const once = connection((bytes, from) => { if (from === 'station') { real = bytes.slice(); return [bytes]; } const changed = bytes.slice(); changed[1] = 9; return [changed]; });
  void acceptAsStation(once.station, { key }).catch(() => {}); await connectAsPhone(once.phone, { station: key.id }).catch(() => {});
  assert.equal(real.length, 2 + 65 + 64);
  forged.push(() => { const replay = real.slice(); replay[1] = 9; return replay; });
  for (const [index, change] of forged.entries()) {
    const pipes = connection((bytes, from) => from === 'station' ? [change(bytes)] : [bytes]);
    void acceptAsStation(pipes.station, { key }).catch(() => {});
    await assert.rejects(connectAsPhone(pipes.phone, { station: key.id }), code('station-mismatch'), `forgery ${index}`);
  }
});

test('a phone can keep its token in a ticket that only its link opens', async () => {
  const link = { station: key.id, secret: createLinkSecret() }, other = { station: key.id, secret: createLinkSecret() }, elsewhere = { station: createLinkSecret(), secret: link.secret };
  const mine = { id: 'phone_1', token: 'x'.repeat(43) }, ticket = await sealTicket(link, mine);
  assert.deepEqual(await openTicket(link, ticket), mine);
  assert.match(ticket, /^[A-Za-z0-9_-]+$/); assert.ok(ticket.length < 200); assert.ok(!Buffer.from(ticket, 'base64url').toString('latin1').includes('phone_1'));
  assert.notEqual(await sealTicket(link, mine), ticket, 'Two tickets never look alike.');
  const bent = Buffer.from(ticket, 'base64url'); bent[bent.length - 1] ^= 1;
  for (const [text, from] of [[ticket, other], [ticket, elsewhere], [bent.toString('base64url'), link], ['', link], ['%%%', link], ['AAAA', link]] as const) assert.equal(await openTicket(from, text), null);
  const names = await Promise.all([link, { ...link }, other, elsewhere].map(ticketNameOf));
  assert.match(names[0], /^[A-Za-z0-9_-]{12}$/); assert.equal(names[1], names[0]); assert.equal(new Set(names).size, 3);
  assert.ok(![toBase64Url(link.secret), key.route].some(part => part.includes(names[0]) || names[0].includes(part.slice(0, 6))));
});

test('a reader that fails ends its own connection and nothing else', async t => {
  const errors: unknown[] = [], consoleError = console.error; console.error = (...values) => { errors.push(values); }; t.after(() => { console.error = consoleError; });
  const healthy = await connected(), heard: unknown[] = []; healthy.station.listen(value => { heard.push(value); });
  const readers: ((value: unknown) => void)[] = [() => { throw new Error('a bug'); }, async () => { await settle(1); throw new Error('a late bug'); }];
  for (const reader of readers) {
    const { phone, station } = await connected(), ends: string[] = [];
    station.listen(reader, reason => { ends.push(reason); throw new Error('a bug while closing'); });
    await phone.send({ t: 'hello' }); await settle();
    assert.deepEqual(ends, ['error']); assert.ok(station.closed && phone.closed);
  }
  // Two messages that waited for their reader: the second is not read once the first has failed.
  const early = await connected(), read: unknown[] = []; await early.phone.send({ n: 1 }); await early.phone.send({ n: 2 }); await settle();
  let ended = 0; early.station.listen(value => { read.push(value); throw new Error('a bug'); }, () => { ended++; });
  assert.deepEqual([read, ended], [[{ n: 1 }], 1]);
  await healthy.phone.send({ t: 'ping' }); await settle(); assert.deepEqual(heard, [{ t: 'ping' }]); assert.equal(errors.length, 5);
});

test('what was sent right before the connection closed is still read', async () => {
  const { phone, station } = await connected(), got: unknown[] = [];
  station.listen(value => got.push(value), reason => got.push(reason));
  void phone.send({ t: 'view' }); await phone.send({ t: 'leave' }); phone.close();
  await settle();
  assert.deepEqual(got, [{ t: 'view' }, { t: 'leave' }, 'closed']);
});

test('closing one side ends the other, once', async () => {
  const { phone, station } = await connected(), ends: string[] = [];
  station.listen(() => {}, reason => ends.push(reason)); phone.close(); phone.close(); await settle();
  assert.equal(ends.length, 1); assert.ok(phone.closed && station.closed);
  const late: string[] = []; station.listen(() => {}, reason => late.push(reason)); assert.equal(late.length, 1, 'A late listener still learns that it ended.');
});

test('only the holder of the station key can answer the relay, and only on that relay', async () => {
  const host = 'relay.test', nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(24))), publicKey = toBase64Url(key.publicKey);
  const proof = { host, route: key.route, nonce, publicKey, signature: await signRelayChallenge(key, host, nonce) };
  assert.equal(await checkRelayChallenge(proof), true);
  const other = await openStationKey(await createStationKey());
  for (const [name, change] of Object.entries({ 'another relay': { host: 'evil.test' }, 'another challenge': { nonce: 'x' }, 'another route': { route: other.route }, 'another key': { publicKey: toBase64Url(other.publicKey) },
    'no signature': { signature: '' }, 'their signature': { signature: await signRelayChallenge(other, host, nonce) }, rubbish: { publicKey: '%%%' } })) assert.equal(await checkRelayChallenge({ ...proof, ...change }), false, name);
});

test('a saved station key opens again, and a mismatched pair does not', async () => {
  const saved = await createStationKey(), other = await createStationKey();
  assert.equal((await openStationKey(JSON.parse(JSON.stringify(saved)))).route, (await openStationKey(saved)).route);
  await assert.rejects(openStationKey({ privateKey: saved.privateKey, publicKey: other.publicKey }), code('invalid'));
  assert.throws(() => fromBase64Url('a+b/'), code('invalid'));
});

test('relay frames keep each phone apart', () => {
  const payload = Uint8Array.from([9, 8, 7]), frame = encodeRelayFrame(RelayFrame.DATA, 4_000_000_000, payload), read = decodeRelayFrame(frame)!;
  assert.equal(read.phone, 4_000_000_000); assert.equal(read.kind, RelayFrame.DATA); assert.deepEqual([...read.payload], [9, 8, 7]);
  assert.equal(decodeRelayFrame(encodeRelayFrame(RelayFrame.CLOSE, 1).buffer as ArrayBuffer)!.payload.length, 0);
  assert.equal(decodeRelayFrame(new Uint8Array(4)), null); assert.equal(decodeRelayFrame(Uint8Array.from([9, 0, 0, 0, 1])), null);
});
