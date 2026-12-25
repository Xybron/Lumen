import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { RelayFrame, encodeRelayFrame } from '../../shared/remote-link.js';
import { TestStation, config, joinPhone, openPhone, startRelay } from './helpers.js';

// What a phone or a station may do before its connection ends, and that nobody else notices when it does.

/** @type {import('./helpers.js').Relay} */
let relay;
// More phones than a minute allows, because that limit has its own test.
before(async () => { relay = await startRelay({ limits: { ROUTE: 1000 } }); });
after(() => relay.close());

const KB = 1024, start = async () => (await TestStation.create(relay, { greets: false })).connect();
async function arrive(station) { const nth = station.phones.size + 1, wire = await openPhone(relay, station.route); return { wire, n: (await station.phone(nth)).n }; }
/** What the station says is heard in order. So when the phone has this message, everything before it was done. */
async function settled(station, { wire, n }) { const at = wire.frames.length; station.wire.send(encodeRelayFrame(RelayFrame.DATA, n, new Uint8Array(1))); await wire.until(() => wire.frames.length > at, 'message from the station'); }
async function letIn(station) { const phone = await arrive(station); station.wire.send({ t: 'in', phone: phone.n }); await settled(station, phone); return phone; }

test('strangers have 24 places, and the oldest makes room', async () => {
  const station = await start(), known = await letIn(station), strangers = [];
  for (let count = 0; count < 24; count++) strangers.push(await arrive(station));
  assert.ok(strangers.every(({ wire }) => !wire.ended));
  await arrive(station);
  assert.deepEqual(await strangers[0].wire.closed, { code: 4010, reason: 'full' });
  await station.sawClosed(strangers[0].n);
  assert.ok(strangers.slice(1).every(({ wire }) => !wire.ended)); assert.equal(known.wire.ended, null);
  await station.close();
});

test('a stranger may send 20 messages and 16 KB in all', async () => {
  const station = await start(), many = await arrive(station), much = await arrive(station), one = await arrive(station);
  for (let sent = 0; sent < 20; sent++) many.wire.send(new Uint8Array([sent]));
  await station.wire.until(() => station.got(many.n).length === 20, 'twenty messages'); assert.equal(many.wire.ended, null);
  many.wire.send(new Uint8Array(1)); assert.deepEqual(await many.wire.closed, { code: 4008, reason: 'fast' });
  await station.sawClosed(many.n); assert.equal(station.got(many.n).length, 20);
  much.wire.send(new Uint8Array(10 * KB)); much.wire.send(new Uint8Array(6 * KB));
  await station.wire.until(() => station.got(much.n).length === 2, '16 KB'); assert.equal(much.wire.ended, null);
  much.wire.send(new Uint8Array(1)); assert.deepEqual(await much.wire.closed, { code: 4009, reason: 'big' });
  one.wire.send(new Uint8Array(16 * KB + 1)); assert.deepEqual(await one.wire.closed, { code: 4009, reason: 'big' });
  assert.equal(station.got(one.n).length, 0);
  await station.close();
});

test('forty phones can be in, the next one hears that it is full, and a place that gets free is given again', async () => {
  const station = await start(), phones = [];
  for (let count = 0; count < 40; count++) phones.push(await letIn(station));
  const next = await arrive(station); station.wire.send({ t: 'in', phone: next.n }); next.wire.send(new Uint8Array(1));
  assert.deepEqual(await next.wire.closed, { code: 4010, reason: 'full' });
  assert.ok(phones.every(({ wire }) => !wire.ended));
  await phones[7].wire.close(); await station.sawClosed(phones[7].n);
  const last = await letIn(station); await settled(station, phones[39]);
  assert.equal(last.wire.ended, null);
  // Saying it twice doesn't take a second place.
  station.wire.send({ t: 'in', phone: last.n }); await settled(station, last); assert.equal(last.wire.ended, null);
  await station.close();
});

test('a phone that is in may send 600 messages in ten seconds, and one that sends more goes alone', async () => {
  const station = await start(), wild = await letIn(station), calm = await letIn(station);
  for (let sent = 0; sent < 600; sent++) wild.wire.send(new Uint8Array([sent & 255]));
  await station.wire.until(() => station.got(wild.n).length === 600, '600 messages');
  assert.deepEqual(station.got(wild.n).map(([sent]) => sent), Array.from({ length: 600 }, (_, sent) => sent & 255));
  assert.equal(wild.wire.ended, null);
  wild.wire.send(new Uint8Array(1)); assert.deepEqual(await wild.wire.closed, { code: 4008, reason: 'fast' });
  await station.sawClosed(wild.n);
  calm.wire.send(new Uint8Array([7])); await station.wire.until(() => station.got(calm.n).length === 1, 'message'); assert.equal(calm.wire.ended, null);
  await station.close();
});

test('one message from a phone is at most 64 KB, and never text', async () => {
  const station = await start(), full = await letIn(station);
  full.wire.send(new Uint8Array(64 * KB).fill(9)); await station.wire.until(() => station.got(full.n)[0]?.length === 64 * KB, '64 KB'); assert.equal(full.wire.ended, null);
  full.wire.send(new Uint8Array(64 * KB + 1)); assert.deepEqual(await full.wire.closed, { code: 4009, reason: 'big' });
  const huge = await letIn(station); huge.wire.send(new Uint8Array(1024 * KB)); assert.deepEqual(await huge.wire.closed, { code: 4009, reason: 'big' });
  for (const words of ['hello', '', 'ping ', '{"t":"in","phone":1}', 'x'.repeat(1024 * KB)]) {
    const phone = await letIn(station); phone.wire.send(words);
    assert.deepEqual(await phone.wire.closed, { code: 4008, reason: 'text' }); await station.sawClosed(phone.n); assert.equal(station.got(phone.n).length, 0);
  }
  // 'ping' is answered by Cloudflare and never reaches the station.
  const polite = await letIn(station); polite.wire.send('ping'); await polite.wire.until(({ pongs }) => pongs === 2, 'pong'); await settled(station, polite);
  assert.equal(polite.wire.ended, null); assert.equal(station.got(polite.n).length, 0);
  await station.close();
});

test('nobody may compress: 32 KB could be 32 MB here, before anything looks at its size', () => {
  // Only the setting can be tested. In here every connection goes through wrangler's own proxy, which agrees to compress by itself.
  for (const { compatibility_flags: flags = config.compatibility_flags } of [config, config.env.staging, config.env.production]) assert.ok(flags?.includes('no_web_socket_compression'));
});

test('one message from the station is at most 128 KB', async () => {
  const station = await start(), phone = await letIn(station);
  station.wire.send(encodeRelayFrame(RelayFrame.DATA, phone.n, new Uint8Array(128 * KB - 5))); await phone.wire.until(({ frames }) => frames.at(-1).length === 128 * KB - 5, '128 KB');
  station.wire.send(encodeRelayFrame(RelayFrame.DATA, phone.n, new Uint8Array(128 * KB - 4)));
  assert.deepEqual(await station.wire.closed, { code: 4009, reason: 'big' });
  assert.deepEqual(await phone.wire.closed, { code: 4001, reason: 'left' });
});

test('nonsense from a station changes nothing', async () => {
  const station = await (await TestStation.create(relay)).connect(), phone = await joinPhone(relay, station), { n } = await station.phone(1), stranger = (n % 0xffffffff) + 1;
  for (const nonsense of ['', 'hello', 'null', '7', '[]', '{}', '{"t":"proof"}', '{"t":"station","on":false}', '{"t":"in"}', `{"t":"in","phone":${stranger}}`, '{"t":"in","phone":"1"}', '{"t":"in","phone":{"length":300}}', '{"t":"in","phone":1.5}', `{"t":"in","phone":"${'9'.repeat(300)}"}`,
    '{"t":"pass"}', '{"t":"ice","for":7}', '{"t":"ice","for":"a b"}', `{"t":"ice","for":"${'x'.repeat(65)}"}`, '{"t":"ice-end"}', '{"t":"ice-end","for":"nobody"}', '{"t":"ice-end","for":{}}', '{"t":"__proto__"}', '{"t":"pass","pass":{"length":5}}',
    new Uint8Array(0), new Uint8Array(4), new Uint8Array(5), new Uint8Array([9, 0, 0, 0, 1]), encodeRelayFrame(RelayFrame.OPEN, n), encodeRelayFrame(RelayFrame.DATA, stranger, new Uint8Array(3)), encodeRelayFrame(RelayFrame.CLOSE, stranger)]) station.wire.send(nonsense);
  assert.equal(await phone.echo('and still'), 'and still');
  assert.equal(station.wire.ended, null); assert.deepEqual(station.wire.texts.map(({ t }) => t), ['challenge', 'ready']);
  await station.close();
});
