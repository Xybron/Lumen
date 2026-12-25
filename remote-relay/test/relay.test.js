import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { RelayFrame, encodeRelayFrame } from '../../shared/remote-link.js';
import { TestStation, bytes, joinPhone, openPhone, startRelay, wait } from './helpers.js';

/** @type {import('./helpers.js').Relay} */
let relay;
before(async () => { relay = await startRelay(); });
after(() => relay.close());

test('a phone and a station talk privately through the relay', async () => {
  const station = await (await TestStation.create(relay)).connect(), phone = await joinPhone(relay, station);
  assert.deepEqual(phone.wire.texts, [{ t: 'station', on: true }]);
  assert.equal(await phone.echo('Übung 🎹'), 'Übung 🎹');
  // Longer than one message may be, so it travels in pieces.
  const long = Array.from(crypto.getRandomValues(new Uint32Array(16_000))), there = await (await station.phone()).channel;
  await there.send({ long });
  await phone.wire.until(() => phone.heard.at(-1)?.long, 'long message');
  assert.deepEqual(phone.heard.at(-1).long, long);
  assert.equal(await phone.echo('still here'), 'still here');
  // Nothing readable passes through, on either side.
  for (const frame of [...phone.wire.frames, ...station.frames.map(({ payload }) => payload)]) assert.ok(!Buffer.from(frame).includes('echo'));
  await station.close();
});

test('two phones stay apart, and one that ends leaves the other alone', async () => {
  const station = await (await TestStation.create(relay)).connect();
  const anna = await joinPhone(relay, station), ben = await joinPhone(relay, station);
  const [first, second] = [await station.phone(1), await station.phone(2)];
  assert.notEqual(first.n, second.n);
  assert.deepEqual(await Promise.all([anna.echo('anna'), ben.echo('ben')]), ['anna', 'ben']);
  await (await first.channel).send({ only: 'anna' });
  await anna.wire.until(() => anna.heard.find(({ only }) => only), 'message for Anna');
  assert.ok(!ben.heard.some(({ only }) => only));
  await anna.wire.close();
  await station.sawClosed(first.n);
  assert.equal(await ben.echo('alone'), 'alone');
  // The station ends one phone. That phone hears so, and the station doesn't hear its own word back.
  const before = station.frames.length;
  (await second.channel).close();
  assert.deepEqual(await ben.wire.closed, { code: 4002, reason: 'ended' });
  await wait(100);
  assert.equal(station.frames.length, before);
  await station.close();
});

test('whoever says something and closes at once is still heard, also when the relay was asleep', async () => {
  // A phone says that it leaves, a station says goodbye, and neither waits for an answer.
  const words = Array.from({ length: 12 }, (_, n) => `word ${n}`), read = frames => frames.map(frame => Buffer.from(frame).toString());
  for (const asleep of [false, true]) {
    const station = await (await TestStation.create(relay, { greets: false })).connect(), night = async () => { if (asleep) await relay.evict(station.route, 'hibernate'); };
    const leaving = await openPhone(relay, station.route), ended = await openPhone(relay, station.route), last = await openPhone(relay, station.route);
    const [one, two, three] = [(await station.phone(1)).n, (await station.phone(2)).n, (await station.phone(3)).n], tell = n => { for (const word of words) station.wire.send(encodeRelayFrame(RelayFrame.DATA, n, bytes(word))); };
    await night(); for (const word of words) leaving.send(bytes(word)); leaving.ws.close(1000);
    await station.sawClosed(one); assert.deepEqual(read(station.got(one)), words); assert.deepEqual(station.frames.at(-1), { kind: RelayFrame.CLOSE, phone: one, payload: new Uint8Array() });
    await night(); tell(two); station.wire.send(encodeRelayFrame(RelayFrame.CLOSE, two));
    assert.deepEqual(await ended.closed, { code: 4002, reason: 'ended' }); assert.deepEqual(read(ended.frames), words);
    last.send(bytes('hello')); await station.wire.until(() => station.got(three).length, 'hello');
    await night(); tell(three); station.wire.ws.close(1000);
    assert.deepEqual(await last.closed, { code: 4001, reason: 'left' }); assert.deepEqual(read(last.frames), words);
  }
});

test('a phone that opened first gets its station later', async () => {
  const station = await TestStation.create(relay), storage = () => relay.harness.getWorker().getDurableObjectStorage('STATION', { name: station.route });
  /** The table for whatever an object keeps. It is made with the first thing. */
  const keeps = async () => (await (await storage()).exec('SELECT name FROM sqlite_master')).some(({ name }) => name === '_cf_KV');
  // Nobody ever proved to be this station. The phone hears so at once and isn't kept waiting, and nothing is kept of it.
  const early = await openPhone(relay, station.route);
  assert.deepEqual(await early.closed, { code: 4001, reason: 'unknown' });
  assert.deepEqual(early.texts, [{ t: 'station', on: false }]); assert.equal(await keeps(), false);
  await station.connect(); assert.equal(await keeps(), true); await station.close();
  const phone = await openPhone(relay, station.route);
  assert.deepEqual(await phone.hear('station'), { t: 'station', on: false });
  const back = await station.again().connect(), joined = await joinPhone(relay, back, { wire: phone });
  assert.deepEqual(phone.texts, [{ t: 'station', on: false }, { t: 'station', on: true }]);
  assert.equal(await joined.echo('late but fine'), 'late but fine');
  await back.close();
});

test('when the station leaves, every phone it knew starts again', async () => {
  const station = await (await TestStation.create(relay)).connect();
  const talking = await joinPhone(relay, station), quiet = await openPhone(relay, station.route);
  await quiet.hear('station');
  await station.close();
  // One that said nothing yet, too: its greeting may be on its way, and is not for the next station.
  for (const wire of [talking.wire, quiet]) assert.deepEqual(await wire.closed, { code: 4001, reason: 'left' });
  assert.deepEqual(quiet.texts, [{ t: 'station', on: true }]);
  // They wait for the next one.
  const waiting = await openPhone(relay, station.route); assert.deepEqual(await waiting.hear('station'), { t: 'station', on: false });
  const back = await station.again({ boot: 'start-2' }).connect();
  assert.equal(await (await joinPhone(relay, back, { wire: waiting })).echo('again'), 'again');
  assert.deepEqual(waiting.texts, [{ t: 'station', on: false }, { t: 'station', on: true }]); assert.equal(back.phones.size, 1);
  await back.close();
});
