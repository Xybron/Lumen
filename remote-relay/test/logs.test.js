import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signRelayChallenge } from '../../shared/remote-link.js';
import { TestStation, anyRoute, joinPhone, openPhone, secrets, startRelay, wait } from './helpers.js';

// Every test file checks at its end that the relay logged nothing. This one makes things fail.

test('an error ends one connection, and its log line says only where and what kind', async test => {
  const relay = await startRelay({ main: 'test/worker/broken.js', test }), station = await (await TestStation.create(relay)).connect();
  const well = await joinPhone(relay, station), ill = await openPhone(relay, station.route), { n } = await station.phone(2);
  well.wire.pinging(300); ill.pinging(300); ill.send(new Uint8Array(13));
  assert.deepEqual(await ill.closed, { code: 1011, reason: 'error' }); await station.sawClosed(n);
  assert.equal(await well.echo('one'), 'one');
  // The next one to arrive finds the door broken once.
  const { wire: breaking } = await joinPhone(relay, station); breaking.pinging(300); breaking.send(new Uint8Array(14)); await wait(50);
  const refused = await relay.upgrade(`/v1/phone/${station.route}`, { Origin: relay.origin });
  assert.deepEqual([refused.status, refused.body, refused.headers['retry-after'], refused.headers['cache-control']], [503, '{"error":"unavailable"}', '2', 'no-store']);
  assert.equal(await (await joinPhone(relay, station)).echo('two'), 'two');
  // An alarm that failed is set again: later ones still find the phone that says nothing any more.
  const lines = () => relay.harness.getLogs().map(({ message }) => message.trim());
  breaking.send(new Uint8Array(15)); while (!lines().some(line => line.includes('alarm'))) await wait(50);
  await breaking.mute(); assert.deepEqual(await breaking.closed, { code: 1001, reason: 'silent' });
  assert.equal(await well.echo('three'), 'three'); assert.equal(station.wire.ended, null);
  await station.close(); await wait(50);
  assert.deepEqual(lines(), ['relay object: message Error', 'relay object: door Error', 'relay object: alarm Error']);
  for (const secret of secrets) assert.ok(!lines().some(line => line.includes(secret)));
  // Rate limits that are out of order lock nobody out, and nobody hears about them.
  relay.harness.clearLogs();
  const route = await anyRoute(), late = { 'no-limits': '1' };
  assert.equal((await relay.upgrade(`/v1/phone/${route}`, { ...late, Origin: relay.origin })).status, 101);
  assert.equal((await relay.upgrade(`/v1/station/${route}`, { ...late, Authorization: `Bearer ${await relay.cloud.pass(route)}` })).status, 101);
  // And an error in front of the objects doesn't get out either: Cloudflare would log it beside the address.
  const failed = await relay.upgrade(`/v1/phone/${route}`, { 'no-objects': '1', Origin: relay.origin });
  assert.deepEqual([failed.status, failed.body, failed.headers['retry-after']], [503, '{"error":"unavailable"}', '2']);
  await wait(200); assert.deepEqual(lines(), []);
  // All of this counts only because the tests see an error that nobody caught.
  await relay.request('/v1/health', { headers: { 'not-caught': '1' } });
  while (!lines().some(line => line.startsWith('not caught: Error Too late for the relay. http'))) await wait(50);
  await wait(200); relay.harness.clearLogs();
  await relay.close();
});

test('whoever loses the network is no error', async test => {
  const relay = await startRelay({ test }), station = await (await TestStation.create(relay)).connect(), phone = await joinPhone(relay, station);
  // Before the answer, with it and after it: at a real station, and at an address nobody ever proved.
  const times = [0, 2, 5, 20, 100, 500]; await Promise.all(times.flatMap(ms => [relay.breakOff(station.route, ms), anyRoute().then(route => relay.breakOff(route, ms))]));
  assert.equal(await phone.echo('still here'), 'still here');
  await station.close(); await wait(1000); await relay.close();
});

/** A message from a browser, byte by byte. */
const frame = (kind, ...body) => Buffer.from([kind, 0x80 | body.length, 0, 0, 0, 0, ...body]), TEXT = frame(0x81, 97), BYTE = frame(0x82, 1);

test('who breaks the rules of WebSocket itself, or ignores that it was sent away, gets no further', async test => {
  const relay = await startRelay({ test }), station = await (await TestStation.create(relay)).connect(), well = await joinPhone(relay, station), sockets = [];
  const says = (...frames) => ({ open: socket => { sockets.push(socket); for (const part of frames) socket.write(part); } });
  // A kind of message that doesn't exist, one that goes on with nothing, and one that says it is 4 GB long.
  const broken = [frame(0x83, 1), frame(0x80, 1), Buffer.from([0x82, 0xff, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1])];
  for (const bytes of broken) for (const route of [station.route, await anyRoute()]) relay.bare(route, says(bytes));
  for (let nth = 2; nth < 2 + broken.length; nth++) await station.sawClosed((await station.phone(nth)).n);
  // Sent away for a text, and it goes on for a while as if it hadn't heard.
  relay.bare(station.route, says(TEXT, ...Array(2000).fill(BYTE))); relay.bare(await anyRoute(), says(TEXT, ...Array(19).fill(BYTE)));
  const { n } = await station.phone(2 + broken.length); await station.sawClosed(n); await wait(500);
  assert.equal(await well.echo('still here'), 'still here'); assert.deepEqual(station.got(n), []); assert.equal(station.wire.ended, null);
  // The runtime itself has something to say about broken messages. Nobody's address is in it, and no error of ours.
  const lines = relay.harness.getLogs().map(({ message }) => message.trim()); assert.ok(lines.length);
  for (const line of lines) { assert.match(line, /^(?:Uncaught exception: kj|NOSENTRY)/); for (const secret of secrets) assert.ok(!line.includes(secret)); }
  relay.harness.clearLogs(); for (const socket of sockets) socket.destroy();
  await station.close(); await relay.close();
});

test('a flood after that is cut off, everybody at this station is back at once, and nobody else notices', async test => {
  const relay = await startRelay({ test }), lines = () => relay.harness.getLogs().map(({ message }) => message.trim()), made = await TestStation.create(relay);
  const other = await (await TestStation.create(relay)).connect(), elsewhere = await joinPhone(relay, other);
  // An address that nobody has takes no link to find, so there it ends sooner, with the 21st message.
  const started = Date.now(); await relay.bare(await anyRoute(), { open: socket => { for (const part of [TEXT, ...Array(20).fill(BYTE)]) socket.write(part); setTimeout(() => socket.destroy(), 20_000).unref(); } });
  assert.ok(Date.now() - started < 15_000);
  // Any activated computer can get a pass for this address. Without the key it is as much a stranger as a phone.
  for (const [who, pass] of [['a phone', ''], ['a computer without the key', await relay.cloud.pass(made.route)]]) {
    const station = await made.again().connect(), phone = await joinPhone(relay, station); let sent = 0;
    await relay.bare(station.route, { pass, open: async socket => { for (socket.write(TEXT); sent < 1_000_000 && !socket.destroyed; sent += 100) { socket.write(Buffer.concat(Array(100).fill(BYTE))); await wait(1); } socket.destroy(); } });
    assert.ok(sent > 5000 && sent < 1_000_000, `${who}: ${sent} messages`); assert.deepEqual([(await station.wire.closed).code, (await phone.wire.closed).code], [1006, 1006]);
    const back = await station.again().connect(); assert.equal(await (await joinPhone(relay, back)).echo('back'), 'back'); await back.close();
  }
  assert.equal(await elsewhere.echo('what flood?'), 'what flood?'); assert.deepEqual([other.wire.ended, elsewhere.wire.ended], [null, null]);
  await other.close(); await wait(200);
  assert.deepEqual([...new Set(lines())], ['not caught: Error flood']); relay.harness.clearLogs(); await relay.close();
});

test('what is still on its way from a station whose place was taken costs nobody anything', async test => {
  // It proved its key, so it is no stranger, and after a bad moment in its network that can be a lot.
  const relay = await startRelay({ test }), old = await TestStation.create(relay), pass = await relay.cloud.pass(old.route), socket = await new Promise(ready => {
    let heard = '', asked = false; relay.bare(old.route, { pass, open: socket => socket.on('data', async part => {
      const nonce = /"nonce":"([^"]+)"/.exec(heard += part.toString('latin1'))?.[1]; if (heard.includes('"ready"')) ready(socket); if (!nonce || asked) return; asked = true;
      const proof = Buffer.from(JSON.stringify({ t: 'proof', publicKey: old.saved.publicKey, signature: await signRelayChallenge(old.key, relay.host, nonce), boot: old.boot }));
      socket.write(Buffer.concat([Buffer.from([0x81, 0xfe, proof.length >> 8, proof.length & 255, 0, 0, 0, 0]), proof]));
    }) });
  });
  const now = await old.again().connect(), phone = await joinPhone(relay, now); socket.write(Buffer.concat(Array(12_000).fill(BYTE)));
  for (let turn = 0; turn < 5; turn++) { await wait(300); assert.equal(await phone.echo('still here'), 'still here'); }
  assert.deepEqual([now.wire.ended, phone.wire.ended], [null, null]); socket.destroy(); await now.close(); await relay.close();
});
