import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { TestStation, joinPhone, outside, startRelay, wait } from './helpers.js';

// TURN costs money, so who gets it, how often and for how long matters. The Cloudflare in here is a fake.

const secrets = { TURN_KEY_ID: 'key-id-of-the-test', TURN_KEY_API_TOKEN: 'api-token-of-the-test' }, HOUR = 3_600_000;
const API = `https://rtc.live.cloudflare.com/v1/turn/keys/${secrets.TURN_KEY_ID}/credentials`;
/** @type {import('./helpers.js').Relay} */
let off, on, fast, small;
before(async () => {
  [off, on, fast, small] = await Promise.all([
    startRelay({ secrets }), startRelay({ vars: { TURN: 'on' }, secrets }), startRelay({ vars: { TURN: 'on' }, secrets, main: 'test/worker/fast.js' }),
    startRelay({ vars: { TURN: 'on', TURN_DAILY: '3', TURN_TOTAL: '5' }, secrets }),
  ]);
});
after(() => Promise.all([off, on, fast, small].map(relay => relay.close())));

let made = 0, refuse = null;
const sets = () => outside.asked.filter(({ url }) => url.endsWith('/generate-ice-servers')), revoked = () => outside.asked.filter(({ url }) => url.endsWith('/revoke')).map(({ url }) => decodeURIComponent(url.slice(API.length + 1, -'/revoke'.length)));
/** Waits until that many were taken back. */
async function taken(count = 1) { for (let tries = 0; revoked().length < count; tries++) { assert.ok(tries < 3000, 'No password was taken back.'); await wait(10); } return revoked(); }
beforeEach(() => {
  outside.asked.length = 0; refuse = null;
  outside.answer = request => {
    if (refuse) return refuse(request);
    if (request.url.endsWith('/revoke')) return new Response(null, { status: 204 });
    const name = `user/${++made}`;
    // What Cloudflare really sends: far more addresses than a browser should get.
    return Response.json({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] }, { username: name, credential: `password-${made}`, urls: [
      'turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turn:turn.cloudflare.com:3478?transport=tcp', 'turn:turn.cloudflare.com:80?transport=tcp',
      'turns:turn.cloudflare.com:5349?transport=tcp', 'turns:turn.cloudflare.com:443?transport=tcp'] }] }, { status: 201 });
  };
});
const start = async (relay, options) => (await TestStation.create(relay, options)).connect();
let asks = 0;
/** Asks for one connection, and waits for its answer. */
async function ice(station, who) {
  const at = station.wire.texts.length; station.wire.send(who === undefined ? { t: 'ice' } : { t: 'ice', for: who }); asks++;
  return station.wire.until(({ texts }) => texts.slice(at).find(said => said.t === 'ice' && said.for === (who ?? 'engine')), 'ice');
}
const stun = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] }];

test('without TURN everybody gets STUN, and nobody is asked', async () => {
  const station = await start(off);
  assert.deepEqual(station.ready.stun, stun); assert.deepEqual(station.ready.turn, []); assert.ok(Number.isInteger(station.ready.until));
  const answer = await ice(station, 'phone-1');
  assert.deepEqual([answer.stun, answer.turn], [stun, []]); assert.ok(answer.until > Date.now() + HOUR);
  assert.deepEqual(outside.asked, []);
  await station.close();
});

test('each connection gets its own password, and the same one when it asks again', async () => {
  const station = await start(on); assert.deepEqual(station.ready.turn, []);
  const [engine, phone] = await Promise.all([ice(station), ice(station, 'phone-1')]);
  for (const { turn, until, stun: servers } of [engine, phone]) {
    // Safari takes no address that names its transport. Without one, turn: is UDP and turns: is TLS over TCP. So the address for plain
    // TCP can't be given to anybody: it would look the same as the one for UDP.
    assert.deepEqual(servers, stun); assert.deepEqual(turn[0].urls, ['turn:turn.cloudflare.com:3478', 'turns:turn.cloudflare.com:443']);
    assert.ok(turn[0].username && turn[0].credential); assert.ok(Math.abs(until - Date.now() - 6 * HOUR) < 10_000);
  }
  assert.notEqual(engine.turn[0].username, phone.turn[0].username);
  assert.equal(sets().length, 2);
  for (const { url, method, headers, body } of sets()) {
    assert.deepEqual([url, method, headers.authorization], [`${API}/generate-ice-servers`, 'POST', `Bearer ${secrets.TURN_KEY_API_TOKEN}`]);
    // Cloudflare's statistics show which station uses a lot, without its address.
    const { ttl, customIdentifier, ...more } = JSON.parse(body); assert.equal(ttl, 6 * 3600); assert.match(customIdentifier, /^[\w-]{16}$/); assert.deepEqual(more, {}); assert.ok(!body.includes(station.route));
  }
  assert.deepEqual(await ice(station, 'phone-1'), phone);
  await on.evict(station.route, 'hibernate');
  assert.deepEqual(await ice(station, 'phone-1'), phone);
  // Two questions at the same moment are one set.
  station.wire.send({ t: 'ice', for: 'phone-2' }); const [first] = await Promise.all([ice(station, 'phone-2'), wait(0)]);
  assert.equal(sets().length, 3); assert.notEqual(first.turn[0].username, phone.turn[0].username);
  await station.close();
});

test('a password is taken back when its connection is over, and the others keep theirs', async () => {
  const station = await start(on), [phone, other] = [await ice(station, 'phone-1'), await ice(station, 'phone-2')];
  station.wire.send({ t: 'ice-end', for: 'phone-1' });
  assert.deepEqual(await taken(), [phone.turn[0].username]);
  assert.equal(outside.asked.at(-1).headers.authorization, `Bearer ${secrets.TURN_KEY_API_TOKEN}`);
  assert.deepEqual(await ice(station, 'phone-2'), other);
  assert.notEqual((await ice(station, 'phone-1')).turn[0].username, phone.turn[0].username);
  // Given up before Cloudflare answered: nobody gets it, and it is taken back.
  outside.asked.length = 0; const real = outside.answer; let release; const held = new Promise(done => { release = done; });
  outside.answer = async request => { if (request.url.endsWith('/generate-ice-servers')) await held; return real(request); };
  const at = station.wire.texts.length; station.wire.send({ t: 'ice', for: 'phone-3' }); while (!sets().length) await wait(10);
  station.wire.send({ t: 'ice-end', for: 'phone-3' }); await wait(50); release();
  assert.deepEqual((await station.wire.until(({ texts }) => texts.slice(at).find(said => said.for === 'phone-3'), 'ice')).turn, []);
  await station.close();
  await taken(); await wait(100); assert.equal(revoked().length, 1);
});

test('passwords outlive the station’s connection for an hour, and end with an older start of Lumen', async () => {
  // Back in time: they stay.
  const station = await start(fast), first = await ice(station, 'phone-1'); await station.close(); await wait(200);
  const back = await station.again().connect(); await wait(3500);
  assert.deepEqual(revoked(), []); assert.deepEqual(await ice(back, 'phone-1'), first);
  // Another start of Lumen knows nothing of those phones.
  await back.close(); const other = await back.again({ boot: 'start-2' }).connect();
  assert.deepEqual(await taken(), [first.turn[0].username]);
  // Gone for good. And Cloudflare doesn't answer the first time.
  const last = await ice(other, 'phone-2'); outside.asked.length = 0; refuse = () => new Response(null, { status: 500 }); await other.close();
  await taken(); refuse = null; outside.asked.length = 0;
  assert.deepEqual(await taken(), [last.turn[0].username]);
  await wait(1500); assert.equal(revoked().length, 1);
});

test('a station has a daily number, and all stations together have one', async () => {
  const [first, second, midnight] = [await start(small), await start(small), Math.floor(Date.now() / 86_400_000 + 1) * 86_400_000];
  for (const who of ['a', 'b', 'c']) assert.equal((await ice(first, who)).turn.length, 1);
  await small.evict(first.route, 'hibernate');
  const fourth = await ice(first, 'd'); assert.deepEqual([fourth.turn, fourth.until, fourth.stun], [[], midnight, stun]);
  // The ones it has keep working.
  assert.equal((await ice(first, 'a')).turn.length, 1);
  for (const who of ['a', 'b']) assert.equal((await ice(second, who)).turn.length, 1);
  assert.deepEqual((await ice(second, 'c')).turn, []);
  assert.equal(sets().length, 5);
  await Promise.all([first.close(), second.close()]);
});

test('when Cloudflare has no TURN for us, everything else goes on', async () => {
  const station = await start(on), phone = await joinPhone(on, station);
  for (const answer of [() => new Response('no', { status: 403 }), () => new Response('{"iceServers":[]}', { status: 201 }), () => new Response('<html>', { status: 201 }), () => { throw new Error('down'); },
    // The last two would become addresses that promise something else.
    () => Response.json({ iceServers: [{ urls: ['turn:turn.cloudflare.com:53?transport=udp', 'turn:turn.cloudflare.com:3478?transport=tcp', 'turns:turn.cloudflare.com:443?transport=udp'], username: 'u', credential: 'c' }] }, { status: 201 }),
    () => new Response(null, { status: 302, headers: { Location: 'https://example.com/' } })]) {
    refuse = answer; const got = await ice(station, `phone-${asks}`);
    assert.deepEqual(got.turn, []); assert.ok(got.until > Date.now() && got.until < Date.now() + HOUR);
  }
  assert.ok(outside.asked.every(({ url }) => url.startsWith(API)));
  assert.equal(await phone.echo('fine'), 'fine');
  await station.close();
});

test('nobody gets TURN before the proof, or when a secret is missing', async test => {
  const early = await TestStation.create(on); await early.open(); await early.wire.hear('challenge'); early.wire.send({ t: 'ice', for: 'phone-1' }); await early.prove(); await early.wire.hear('ready');
  assert.deepEqual(early.wire.texts.map(({ t }) => t), ['challenge', 'ready']); await early.close();
  const half = await startRelay({ vars: { TURN: 'on' }, secrets: { TURN_KEY_ID: secrets.TURN_KEY_ID }, test });
  const station = await start(half); assert.deepEqual((await ice(station, 'phone-1')).turn, []); await station.close(); await half.close();
  assert.deepEqual(outside.asked, []);
});
