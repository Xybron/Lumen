import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { TestStation, anyRoute, joinPhone, openPhone, outside, startRelay, wait } from './helpers.js';

// Cloudflare puts a quiet object to sleep and keeps its sockets, and sometimes it starts an object again
// without them. Both can happen between any two messages.

/** @type {import('./helpers.js').Relay} */
let relay;
before(async () => { relay = await startRelay(); });
after(() => relay.close());

test('sleep between any two steps changes nothing for phones and station', async () => {
  const station = await TestStation.create(relay), sleep = () => relay.evict(station.route, 'hibernate');
  await station.open(); await station.wire.hear('challenge'); await sleep();
  await station.prove(); await station.wire.hear('ready'); await sleep();
  const first = await openPhone(relay, station.route); await first.hear('station'); await sleep();
  const anna = await joinPhone(relay, station, { wire: first }); await sleep();
  assert.equal(await anna.echo('one'), 'one'); await sleep();
  const ben = await joinPhone(relay, station); await sleep();
  assert.deepEqual(await Promise.all([anna.echo('two'), ben.echo('three')]), ['two', 'three']);
  const { n } = await station.phone(1), numbers = [...station.phones.keys()];
  assert.equal(new Set(numbers).size, 2);
  await sleep(); await anna.wire.close(); await station.sawClosed(n); await sleep();
  assert.equal(await ben.echo('four'), 'four'); await sleep();
  // Answered by Cloudflare itself, awake or asleep.
  ben.wire.send('ping'); await ben.wire.until(({ pongs }) => pongs === 2, 'pong');
  await station.close();
  assert.deepEqual(await ben.wire.closed, { code: 4001, reason: 'left' });
});

test('a phone waits for its station through sleep', async () => {
  const station = await (await TestStation.create(relay)).connect(); await station.close();
  const phone = await openPhone(relay, station.route); await phone.hear('station');
  await relay.evict(station.route, 'hibernate');
  const back = await station.again({ boot: 'start-2' }).connect();
  await relay.evict(station.route, 'hibernate');
  assert.equal(await (await joinPhone(relay, back, { wire: phone })).echo('awake'), 'awake');
  await back.close();
});

test('after a restart that drops every socket, both sides come back and carry on', async () => {
  const station = await (await TestStation.create(relay)).connect(), phone = await joinPhone(relay, station), quiet = await openPhone(relay, station.route);
  await quiet.hear('station');
  await relay.evict(station.route, 'close');
  await Promise.all([station.wire.closed, phone.wire.closed, quiet.closed]);
  // The phones are faster. The relay still knows that this station exists, so they wait for it.
  const waiting = await openPhone(relay, station.route);
  assert.deepEqual(await waiting.hear('station'), { t: 'station', on: false });
  const back = await station.again().connect();
  assert.equal(await (await joinPhone(relay, back, { wire: waiting })).echo('back'), 'back');
  assert.equal(await (await joinPhone(relay, back)).echo('me too'), 'me too');
  await back.close();
});

test('what a phone may still send is remembered through sleep', async () => {
  const station = await (await TestStation.create(relay, { greets: false })).connect(), sleep = () => relay.evict(station.route, 'hibernate');
  const stranger = await openPhone(relay, station.route), { n } = await station.phone(1);
  // Only an object that is awake can be sent to sleep, so a message from after the last sleep has to be there. The others
  // may still be on their way.
  for (let sent = 0, slept = -1; sent < 20; sent++) {
    stranger.send(new Uint8Array([sent])); if (sent % 7) continue;
    await station.wire.until(() => station.got(n).some(([at]) => at > slept), 'message'); slept = sent; await sleep();
  }
  await station.wire.until(() => station.got(n).length === 20, 'twenty messages');
  assert.deepEqual(station.got(n).map(([sent]) => sent), Array.from({ length: 20 }, (_, sent) => sent));
  assert.equal(stranger.ended, null);
  await sleep(); stranger.send(new Uint8Array(1));
  assert.deepEqual(await stranger.closed, { code: 4008, reason: 'fast' });
  const known = await openPhone(relay, station.route), second = await station.phone(2);
  second.admit(); await wait(50); await sleep();
  for (let sent = 0; sent < 30; sent++) known.send(new Uint8Array(1));
  await station.wire.until(() => station.got(second.n).length === 30, 'thirty messages');
  assert.equal(known.ended, null);
  await station.close();
});

test('a quiet object goes to sleep by itself, whatever happened before', async test => {
  // An object that stays awake is paid for all week, and nothing else would show it: everything still works.
  const lives = await startRelay({ main: 'test/worker/lives.js', vars: { TURN: 'on' }, secrets: { TURN_KEY_ID: 'key-id', TURN_KEY_API_TOKEN: 'api-token' }, test });
  outside.answer = ({ url }) => url.endsWith('/revoke') ? new Response(null, { status: 204 }) : Response.json({ iceServers: [{ urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'user', credential: 'password' }] }, { status: 201 });
  // Nobody has these addresses, so there is no station to ask. But an object that sleeps can't be sent to sleep. One that
  // is awake can, so each try needs a new address.
  const empty = [async route => { await (await openPhone(lives, route)).closed; }, route => lives.breakOff(route, 0), route => lives.breakOff(route, 300)].map(async visit => {
    for (let tried = 1; ; tried++) {
      const route = await anyRoute(); await visit(route); await wait(23_000);
      if (await lives.evict(route, 'hibernate').then(() => false, error => /not currently running/.test(error.message))) return;
      assert.ok(tried < 4, 'the object of an address nobody has stays awake');
    }
  });
  await Promise.all([...empty, ...Object.entries({
    'only pings': async () => {},
    'a TURN password came and went': async station => { station.wire.send({ t: 'ice', for: 'phone-1' }); await station.wire.hear('ice'); station.wire.send({ t: 'ice-end', for: 'phone-1' }); },
    'a second computer was turned away': async station => { const second = station.again({ boot: 'start-2' }); await second.open(); await second.prove(); await second.wire.closed; },
    'a phone was sent away': async station => { const loud = await openPhone(lives, station.route); loud.send('hello'); await loud.closed; },
    'someone without the key knocked': async station => { const stranger = station.again(); await stranger.open(); await stranger.prove({ publicKey: 'x' }); await stranger.wire.closed; },
  }).map(async ([what, happens]) => {
    const station = await (await TestStation.create(lives)).connect(), phone = await joinPhone(lives, station); station.wire.pinging(3000); phone.wire.pinging(3000);
    await happens(station); assert.equal(await phone.echo('good night'), 'good night');
    let asked = 0;
    const life = async () => { station.wire.send('life'); return (await station.wire.hear('life', ++asked)).life; }, first = await life();
    // This runtime looks every ten seconds, so it takes up to twenty. A busy computer gets another chance.
    while (await wait(23_000), await life() === first) assert.ok(asked < 4, `${what}: it stays awake`);
    assert.equal(await phone.echo('good morning'), 'good morning'); assert.equal(station.wire.ended, null);
    await station.close();
  })]);
  await lives.close();
});
