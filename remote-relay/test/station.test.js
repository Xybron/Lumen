import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { TestStation, joinPhone, openPhone, startRelay, wait } from './helpers.js';

// Who the station is: the same start of Lumen coming back, a computer after a crash, a second computer with
// the same key, and one that went away without a word.

/** @type {import('./helpers.js').Relay} */
let relay, fast;
before(async () => { [relay, fast] = await Promise.all([startRelay(), startRelay({ main: 'test/worker/fast.js' })]); });
after(() => Promise.all([relay.close(), fast.close()]));

// Each has a station of its own, and most of them wait for something. So they run at the same time.
describe('who the station is', { concurrency: true }, () => {
  test('the same start of Lumen takes its place back at once', async () => {
    const old = await (await TestStation.create(relay, { alive: false })).connect(), talking = await joinPhone(relay, old), quiet = await openPhone(relay, old.route);
    await quiet.hear('station');
    const back = await old.again().connect();
    assert.deepEqual(await old.wire.closed, { code: 4004, reason: 'newer' });
    // Nobody asked the old one whether it was still there.
    assert.ok(!old.wire.texts.includes('ping'));
    // Both phones were introduced to the old connection.
    for (const wire of [talking.wire, quiet]) assert.deepEqual(await wire.closed, { code: 4001, reason: 'left' });
    assert.equal(await (await joinPhone(relay, back)).echo('here'), 'here');
    await back.close();
  });

  test('a second computer with the same key is told so at once, and changes nothing', async () => {
    const first = await (await TestStation.create(fast)).connect(), phone = await joinPhone(fast, first); first.wire.pinging(300); phone.wire.pinging(300);
    for (const boot of ['start-2', 'start-3']) {
      const second = first.again({ boot }); await second.open(); await second.prove();
      assert.deepEqual(await second.wire.closed, { code: 4005, reason: 'other' });
      assert.deepEqual(second.wire.texts.map(({ t }) => t), ['challenge']);
    }
    assert.equal(first.wire.ended, null); assert.equal(await phone.echo('same as before'), 'same as before');
    await first.close();
  });

  test('a computer that comes back after a crash waits three seconds for the old connection, also asleep', async () => {
    const run = async sleeps => {
      const old = await (await TestStation.create(relay, { alive: false })).connect(), quiet = await openPhone(relay, old.route); await quiet.hear('station');
      const back = old.again({ boot: 'start-2', alive: true }); await back.open();
      const started = Date.now(); await back.prove(); await old.wire.until(({ texts }) => texts.includes('ping'), 'ping');
      if (sleeps) await relay.evict(old.route, 'hibernate');
      await back.wire.hear('ready');
      assert.ok(Date.now() - started >= 3000);
      assert.deepEqual(await old.wire.closed, { code: 4004, reason: 'newer' });
      assert.deepEqual(await quiet.closed, { code: 4001, reason: 'left' });
      assert.equal(await (await joinPhone(relay, back)).echo('back'), 'back');
      await back.close();
    };
    await Promise.all([run(false), run(true)]);
  });

  test('an older connection that only pings is alive too, and of several newcomers the last one waits', async () => {
    const first = await (await TestStation.create(relay, { alive: false })).connect(); first.wire.pinging(100);
    const second = first.again({ boot: 'start-2' }), third = first.again({ boot: 'start-3' });
    await Promise.all([second.open(), third.open()]); await third.wire.hear('challenge');
    await second.prove(); await first.wire.until(({ texts }) => texts.includes('ping'), 'ping'); await third.prove();
    assert.deepEqual(await second.wire.closed, { code: 4005, reason: 'other' });
    assert.deepEqual(await third.wire.closed, { code: 4005, reason: 'other' });
    assert.equal(first.wire.ended, null);
    await first.close();
  });

  test('when several newcomers wait for a place that nobody has any more, the last one gets it, and no later than the first would have', async () => {
    const gone = await (await TestStation.create(relay, { alive: false })).connect(), [first, last] = ['start-2', 'start-3'].map(boot => gone.again({ boot, alive: true })); await Promise.all([first.open(), last.open()]);
    const started = Date.now(); await first.prove(); await gone.wire.until(({ texts }) => texts.includes('ping'), 'ping'); await wait(1500); await last.prove();
    assert.deepEqual(await first.wire.closed, { code: 4005, reason: 'other' }); assert.ok(Date.now() - started < 3000);
    await last.wire.hear('ready'); assert.ok(Date.now() - started >= 3000 && Date.now() - started < 4400, `${Date.now() - started} ms`);
    assert.deepEqual(await gone.wire.closed, { code: 4004, reason: 'newer' }); await last.close();
  });

  test('when the older connection ends while somebody waits for its place, nobody waits any longer', async () => {
    const first = await (await TestStation.create(fast, { alive: false })).connect(), next = first.again({ boot: 'start-2', alive: true }); first.wire.pinging(300);
    await next.open(); await next.prove(); await first.wire.until(({ texts }) => texts.includes('ping'), 'ping'); assert.deepEqual(next.wire.texts.map(({ t }) => t), ['challenge']);
    await first.close(); await next.wire.hear('ready');
    await next.close();
  });

  test('a station that went away without a word is noticed when a phone needs it', async () => {
    const station = await (await TestStation.create(fast)).connect(); station.wire.pinging(300);
    const phone = await joinPhone(fast, station); phone.wire.pinging(300);
    // Pings keep it, though it says nothing else and the object may sleep.
    await wait(4500); await fast.evict(station.route, 'hibernate'); await wait(4500);
    assert.equal(await phone.echo('still there'), 'still there');
    const quiet = await openPhone(fast, station.route); quiet.pinging(300); await quiet.hear('station');
    // Its computer loses the network: the socket still looks open.
    await station.wire.mute(); await wait(8500);
    await phone.channel.send({ echo: 'anyone?' }).catch(() => {});
    assert.deepEqual(await phone.wire.closed, { code: 4001, reason: 'left' });
    assert.deepEqual(await quiet.closed, { code: 4001, reason: 'left' }); assert.deepEqual(quiet.texts, [{ t: 'station', on: true }]);
    assert.deepEqual(await station.wire.closed, { code: 1001, reason: 'silent' });
    // A phone that comes now isn't told that anybody is there.
    const late = await openPhone(fast, station.route); assert.deepEqual(await late.hear('station'), { t: 'station', on: false });
    late.close();
  });

  test('a phone that comes long after the station went away without a word hears that nobody is there', async () => {
    const station = await (await TestStation.create(fast)).connect(); station.wire.pinging(300);
    // No phone is here, so after the time for the proof nothing looks at the station by itself any more.
    await wait(6500); await station.wire.mute(); await wait(8500);
    const phone = await openPhone(fast, station.route);
    assert.deepEqual(await phone.hear('station'), { t: 'station', on: false });
    assert.deepEqual(await station.wire.closed, { code: 1001, reason: 'silent' });
    assert.equal(phone.ended, null); phone.close();
  });

  test('a phone that went away without a word is forgotten, and the station hears so', async () => {
    // It doesn't greet, because the station's own patience with a phone that says nothing is shorter.
    const station = await (await TestStation.create(fast, { greets: false })).connect(); station.wire.pinging(300);
    const gone = await openPhone(fast, station.route), here = await openPhone(fast, station.route); here.pinging(300); await gone.mute();
    const { n } = await station.phone(1);
    await wait(3000); await fast.evict(station.route, 'hibernate');
    await station.sawClosed(n);
    assert.deepEqual(await gone.closed, { code: 1001, reason: 'silent' }); assert.equal(here.ended, null);
    await station.close(); here.close();
  });

  test('a station that never proves itself has ten seconds', async () => {
    const station = await TestStation.create(fast), started = Date.now(); await station.open();
    assert.deepEqual(await station.wire.closed, { code: 4003, reason: 'proof' });
    assert.ok(Date.now() - started >= 6000);
  });

  test('a pass can be renewed inside the connection, and without that the connection ends with it', async () => {
    const start = async options => { const station = await (await TestStation.create(fast, { seconds: 18, ...options })).connect(); station.wire.pinging(300); return station; };
    const [short, renewed, alone] = await Promise.all([start({ greets: false }), start(), start()]), other = await TestStation.create(fast);
    const quiet = await openPhone(fast, short.route), talking = await joinPhone(fast, renewed); quiet.pinging(300); talking.wire.pinging(300); await quiet.hear('station');
    // None of these is a better pass, so none of them changes anything, not even one that is good but ends sooner.
    const { cloud } = fast;
    for (const pass of [undefined, 7, 'abc', await cloud.pass(other.route), await cloud.pass(short.route, { seconds: 3 }), `${await cloud.pass(short.route)}x`]) short.wire.send({ t: 'pass', pass });
    renewed.wire.send({ t: 'pass', pass: await cloud.pass(renewed.route) });
    await wait(4500); assert.equal(short.wire.ended, null);
    // The phone has to come back. A station that nobody uses ends as well, or its operator would think that links work.
    for (const { wire } of [short, alone]) assert.deepEqual(await wire.closed, { code: 4003, reason: 'expired' });
    assert.deepEqual(await quiet.closed, { code: 4001, reason: 'left' });
    await wait(1500);
    assert.equal(renewed.wire.ended, null); assert.equal(await talking.echo('still on'), 'still on');
    await renewed.close();
  });
});
