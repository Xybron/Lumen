import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { toBase64Url } from '../../shared/remote-link.js';
import { TestStation, anyRoute, bytes, config, createCloud, startRelay, withinOneMinute } from './helpers.js';

// What the Worker turns away before it wakes a station's object, and what the object turns away before it
// believes a station.

/** @type {import('./helpers.js').Relay} */
let relay, route;
before(async () => { relay = await startRelay(); route = await anyRoute(); });
after(() => relay.close());
const said = ({ status, body }) => [status, JSON.parse(body).error];

test('only a good pass for this very route lets a station in', async () => {
  const knock = async (pass, scheme = 'Bearer') => said(await relay.upgrade(`/v1/station/${route}`, pass === undefined ? {} : { Authorization: `${scheme} ${pass}` }));
  const now = Math.floor(Date.now() / 1000), good = await relay.cloud.pass(route), [payload, signature] = good.split('.');
  const other = await anyRoute(), stranger = await createCloud();
  const longer = toBase64Url(bytes(JSON.stringify({ v: 1, route, iat: now, exp: now + 7 * 3600 })));
  assert.equal((await relay.upgrade(`/v1/station/${route}`, { Authorization: `Bearer ${good}` })).status, 101);
  assert.equal((await relay.upgrade(`/v1/station/${route}`, { Authorization: `bearer ${good}` })).status, 101);
  for (const [what, pass] of Object.entries({
    missing: undefined, empty: '', nonsense: 'abc', 'without a signature': payload, 'with a third part': `${good}.x`,
    'for another route': await relay.cloud.pass(other), 'signed by someone else': await stranger.pass(route),
    expired: await relay.cloud.pass(route, { iat: now - 7 * 3600, exp: now - 1 }), 'expiring now': await relay.cloud.pass(route, { exp: now }),
    'from the future': await relay.cloud.pass(route, { iat: now + 3600, exp: now + 7200 }), 'in milliseconds': await relay.cloud.pass(route, { iat: now, exp: Date.now() }),
    'of another version': await relay.cloud.pass(route, { v: 2 }), 'without an end': await relay.cloud.pass(route, { exp: undefined }), 'with an end in words': await relay.cloud.pass(route, { exp: `${now + 60}` }),
    'with a longer life written in': `${longer}.${signature}`, 'with one changed letter': `${payload}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`,
    'that is signed but no object': `${toBase64Url(bytes('null'))}.${await relay.cloud.sign(toBase64Url(bytes('null')))}`,
  })) assert.deepEqual(await knock(pass), [401, 'pass'], `a pass ${what}`);
  assert.deepEqual(await knock(good, 'Basic'), [401, 'pass']);
});

test('two keys work while they are being changed, a damaged one stops nothing, and without any the relay is closed to stations', async test => {
  const next = await createCloud(), both = await startRelay({ vars: { PASS_KEYS: `damaged, ${toBase64Url(new Uint8Array(31))},${relay.cloud.publicKey} , ${next.publicKey},` }, test }), none = await startRelay({ vars: { PASS_KEYS: ' , ' }, test });
  for (const cloud of [relay.cloud, next]) assert.equal((await both.upgrade(`/v1/station/${route}`, { Authorization: `Bearer ${await cloud.pass(route)}` })).status, 101);
  assert.equal((await both.upgrade(`/v1/station/${route}`, { Authorization: `Bearer ${await both.cloud.pass(route)}` })).status, 401);
  assert.deepEqual(said(await none.upgrade(`/v1/station/${route}`, { Authorization: `Bearer ${await none.cloud.pass(route)}` })), [503, 'no_pass_keys']);
  assert.equal((await none.upgrade(`/v1/phone/${route}`, { Origin: none.origin })).status, 101);
  await Promise.all([both.close(), none.close()]);
});

test('no web page can pose as a station, and only our page can be a phone', async () => {
  const pass = { Authorization: `Bearer ${await relay.cloud.pass(route)}` };
  for (const origin of [relay.origin, 'https://example.com', 'null']) assert.deepEqual(said(await relay.upgrade(`/v1/station/${route}`, { ...pass, Origin: origin })), [403, 'origin']);
  for (const origin of [undefined, 'https://example.com', 'null', `${relay.origin}.example.com`, `http://${relay.url.hostname}`]) {
    assert.deepEqual(said(await relay.upgrade(`/v1/phone/${route}`, origin === undefined ? {} : { Origin: origin })), [403, 'origin'], `${origin}`);
  }
  assert.equal((await relay.upgrade(`/v1/phone/${route}`, { Origin: relay.origin })).status, 101);
  // The same name without encryption is another origin. (Wrangler's own proxy rewrites that header, so this goes past it.)
  const past = async origin => (await relay.harness.getWorker().fetch(`https://relay.example.com/v1/phone/${route}`, { headers: { Upgrade: 'websocket', Origin: origin } })).status;
  assert.deepEqual([await past('http://relay.example.com'), await past('https://relay.example.com')], [403, 101]);
});

test('a station has to prove its key', async () => {
  const real = await TestStation.create(relay), other = await TestStation.create(relay), refused = { code: 4003, reason: 'proof' };
  // A pass alone is not enough: the key behind the address has to sign this relay's own question.
  for (const wrong of [{ key: other.key }, { key: other.key, publicKey: other.saved.publicKey }, { host: 'relay.example.com' }, { publicKey: 'x' }, { boot: '' }, { boot: 'a b' }, { boot: 7 }, { boot: 'x'.repeat(65) }]) {
    const station = real.again(); await station.open(); await station.prove(wrong);
    assert.deepEqual(await station.wire.closed, refused, JSON.stringify(Object.keys(wrong)));
    assert.deepEqual(station.wire.texts.map(({ t }) => t), ['challenge']);
  }
  // One question, one answer. And an answer to an older question is worth nothing.
  const first = real.again(), second = real.again(); await first.open(); await second.open();
  const { nonce } = await first.wire.hear('challenge'); await second.wire.hear('challenge');
  assert.match(nonce, /^[A-Za-z0-9_-]{22,}$/);
  second.wire.texts[0].nonce = nonce; await second.prove();
  assert.deepEqual(await second.wire.closed, refused);
  // Anything else it says before that is not heard, and it can't send much.
  first.wire.send({ t: 'ice' }); first.wire.send({ t: 'in', phone: 1 }); first.wire.send(new Uint8Array([2, 0, 0, 0, 1, 1]));
  await Promise.all([first.prove(), first.prove()]); await first.wire.hear('ready');
  assert.deepEqual(first.wire.texts.map(({ t }) => t), ['challenge', 'ready']);
  await first.close();
  const loud = real.again(), wordy = real.again(); await loud.open(); loud.wire.send('x'.repeat(2049));
  assert.deepEqual(await loud.wire.closed, { code: 4009, reason: 'big' });
  // Nor often. It can be any activated computer, for nobody knows yet whether it has the key.
  await wordy.open(); for (let sent = 0; sent < 21; sent++) wordy.wire.send('x'); assert.deepEqual(await wordy.wire.closed, { code: 4008, reason: 'fast' });
});

test('at most three stations wait to prove themselves, and the oldest makes room', async () => {
  const real = await TestStation.create(relay), waiting = [];
  for (let count = 0; count < 4; count++) { const station = real.again(); await station.open(); waiting.push(station); }
  assert.deepEqual(await waiting[0].wire.closed, { code: 4004, reason: 'newer' });
  assert.deepEqual(waiting.slice(1).map(({ wire }) => wire.ended), [null, null, null]);
  await waiting[1].prove(); await waiting[1].wire.hear('ready');
  await waiting[1].close();
});

test('addresses that mean nothing are refused without waking anything', async () => {
  for (const target of ['/v1', '/v1/', '/v1/phone', '/v1/phone/', '/v1/station/', `/v1/phone/${route}/`, `/v1/phone/${route}/more`, `/v1/phone/${route.slice(1)}`, `/v1/phone/${route.slice(0, 21)}B`, `/v1/phone/${'.'.repeat(22)}`,
    `/v1/watch/${route}`, '/v1/health/', '/v1/health/x', '/v1/ticket/x', '/v1/%70hone']) assert.deepEqual(said(await relay.upgrade(target, { Origin: relay.origin })), [404, 'not_found'], target);
  for (const target of ['/v2/health', '/nothing', '/index.php', `/${route}`, '/_headers', '/assets/']) {
    const answer = await relay.request(target);
    assert.equal(answer.status, 404, target); assert.match(answer.headers['content-type'], /^text\/plain/);
  }
  const plain = await relay.request(`/v1/phone/${route}`, { headers: { Origin: relay.origin } });
  assert.deepEqual(said(plain), [426, 'websocket_only']);
  assert.deepEqual(said(await relay.request(`/v1/phone/${route}`, { method: 'POST', headers: { Origin: relay.origin } })), [426, 'websocket_only']);
  for (const [target, method, allow] of [['/v1/health', 'POST', 'GET'], ['/v1/ticket', 'GET', 'POST'], ['/nothing', 'POST', 'GET, HEAD']]) {
    const answer = await relay.request(target, { method });
    assert.deepEqual([...said(answer), answer.headers.allow], [405, 'method', allow]);
  }
  // Passes and tickets never travel in the open. This computer is the exception, for these tests.
  const open = await relay.harness.getWorker().fetch('http://relay.example.com/v1/health');
  assert.deepEqual([open.status, (await open.json()).error], [403, 'https_only']);
  assert.equal((await relay.harness.getWorker().fetch('https://relay.example.com/v1/health')).status, 200);
});

test('the health answer is what the deploy guard looks for, and every answer is guarded', async () => {
  const health = await relay.request('/v1/health');
  assert.deepEqual([health.status, health.body], [200, '{"service":"lumen-remote-relay","messages":1}']);
  for (const answer of [health, await relay.request('/nothing'), await relay.request('/v1/nothing'), await relay.request('/v1/ticket', { method: 'POST' })]) {
    assert.equal(answer.headers['cache-control'], 'no-store'); assert.equal(answer.headers['x-content-type-options'], 'nosniff'); assert.equal(answer.headers['referrer-policy'], 'no-referrer');
    assert.equal(answer.headers['content-security-policy'], "default-src 'none'; frame-ancestors 'none'");
    assert.equal(answer.headers['access-control-allow-origin'], undefined);
  }
});

test('a church with 40 phones behind one address can come back three times in a minute, and whoever goes on holds up nobody else', async () => {
  const phone = { Origin: relay.origin }, one = { 'CF-Connecting-IP': '203.0.113.9' }, { busy, answers, last } = await withinOneMinute(async () => {
    const busy = await anyRoute(), answers = await Promise.all(Array.from({ length: 3 * 40 }, () => relay.upgrade(`/v1/phone/${busy}`, { ...phone, ...one })));
    return { busy, answers, last: await relay.upgrade(`/v1/phone/${busy}`, { ...phone, ...one }) };
  });
  assert.deepEqual([...new Set(answers.map(({ status }) => status))], [101]);
  assert.deepEqual([...said(last), last.headers['retry-after']], [429, 'slow_down', '30']);
  // Whoever has an old link could otherwise keep a church's own phones out with a call or two a second.
  assert.equal((await relay.upgrade(`/v1/phone/${busy}`, phone)).status, 101);
  assert.equal((await relay.upgrade(`/v1/phone/${route}`, { ...phone, ...one })).status, 101);
  assert.equal((await relay.upgrade(`/v1/station/${busy}`, { ...one, Authorization: `Bearer ${await relay.cloud.pass(busy)}` })).status, 101);
});

test('a computer that has a pass but not the key can’t use up the station’s own tries', async test => {
  const few = await startRelay({ limits: { ROUTE: 3 }, test }), route = await anyRoute(), pass = { Authorization: `Bearer ${await few.cloud.pass(route)}` };
  const knock = async address => (await few.upgrade(`/v1/station/${route}`, { ...pass, 'CF-Connecting-IP': address })).status;
  assert.deepEqual(await withinOneMinute(async () => { const statuses = []; for (const address of ['203.0.113.9', '203.0.113.9', '203.0.113.9', '203.0.113.9', '198.51.100.7']) statuses.push(await knock(address)); return statuses; }), [101, 101, 101, 429, 101]);
  await few.close();
});

test('many addresses together open only so many at one route, and one that was refused doesn’t count', async test => {
  const few = await startRelay({ limits: { ADDRESS: 4, ROUTE: 2 }, test });
  const statuses = await withinOneMinute(async () => {
    const route = await anyRoute(), statuses = [];
    // The third and the fourth are too many for one address, and leave the others their places.
    for (const address of ['203.0.113.1', '203.0.113.1', '203.0.113.1', '203.0.113.1', '203.0.113.2', '203.0.113.3', '203.0.113.4']) statuses.push((await few.upgrade(`/v1/phone/${route}`, { Origin: few.origin, 'CF-Connecting-IP': address })).status);
    return statuses;
  });
  assert.deepEqual(statuses, [101, 101, 429, 429, 101, 101, 429]);
  await few.close();
});

test('an address may open only so many phones, but a station with a good pass is never judged by its address', async test => {
  const few = await startRelay({ limits: { ADDRESS: 3 }, test });
  // One IPv6 connection has billions of addresses, all in the same /64, and more than one way to write each.
  const knock = async (address, route) => (await few.upgrade(`/v1/phone/${route}`, { Origin: few.origin, 'CF-Connecting-IP': address })).status;
  const run = (...addresses) => withinOneMinute(async () => {
    const first = crypto.getRandomValues(new Uint16Array(1))[0].toString(16), statuses = [];
    for (const address of addresses) statuses.push(await knock(address.replace('X', first), await anyRoute()));
    return statuses;
  });
  assert.deepEqual(await run('2001:db8:X:2::1', '2001:db8:X:2:aaaa:bbbb:cccc:dddd', '2001:db8:X:2::', '2001:db8:X:2::3', '2001:db8:X:3::1'), [101, 101, 101, 429, 101]);
  assert.deepEqual(await run('2001:X::1', '2001:X:0:0:5::', '2001:X::7:8', '2001:X:0:0::'), [101, 101, 101, 429]);
  assert.deepEqual(await run('203.0.113.7', '203.0.113.7', '203.0.113.7', '203.0.113.7', '203.0.113.8'), [101, 101, 101, 429, 101]);
  for (let tries = 0; tries < 5; tries++) { const route = await anyRoute(); assert.equal((await few.upgrade(`/v1/station/${route}`, { 'CF-Connecting-IP': '203.0.113.7', Authorization: `Bearer ${await few.cloud.pass(route)}` })).status, 101); }
  await few.close();
  for (const { ratelimits } of [config, config.env.staging, config.env.production]) assert.deepEqual(ratelimits.map(({ name, simple }) => [name, simple.limit, simple.period]), [['ADDRESS', 300, 60], ['ROUTE', 120, 60]]);
});
