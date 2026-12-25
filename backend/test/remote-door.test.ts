import test from 'node:test';
import assert from 'node:assert/strict';
import { REMOTE_ORIGIN } from '../../shared/remote-control.js';
import { createLinkSecret, encodeRemoteLink, decodeRemoteLink } from '../../shared/remote-link.js';
import { Line, pipes, random, settle, testStation, until, type Phone, type TestStation } from './helpers/remote-fakes.js';

const MINUTE = 60_000;
const cards = async (at: TestStation) => (await at.view()).requests;
/** What a phone hears first after its hello. */
async function first(phone: Phone, options: Parameters<Phone['hello']>[0] = {}) { const line = await phone.hello(options); return (await until('an answer', () => line.heard[0])) as any; }

// ── The order of the rules ──────────────────────────────────────────────────
test('a page that speaks other messages hears so before anything else', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link());
  for (const v of [2, 0, '1', undefined]) {
    const line = await phone.connect(); await line.send({ ...phone.greeting(), v, secret: 'nonsense', more: true });
    assert.deepEqual(await line.next('refused'), { t: 'refused', reason: 'version', again: null }); await at.gone(line); assert.equal(line.admitted, 0);
  }
});

test('the secret says which link is meant, and whether it still works', async t => {
  const at = await testStation(t), link = await at.link({ until: 'today' }), other = await at.link({ name: 'Lyrics team' }), phone = at.phone('Ruth', link);
  const unknown = `${REMOTE_ORIGIN}/#${encodeRemoteLink({ station: decodeRemoteLink(link.url.split('#')[1])!.station, secret: createLinkSecret() })}`;
  assert.deepEqual(await first(phone, { url: unknown }), { t: 'refused', reason: 'ended', again: null });
  assert.equal((await phone.join()).admitted, 1);
  await at.api('PATCH', `/${link.id}`, { on: false });
  const off = await phone.reload().hello(); assert.deepEqual(await off.next('refused'), { t: 'refused', reason: 'ended', again: null });
  assert.equal(off.closed, false, 'the phone needs a moment to read that'); await at.gone(off);
  await at.api('PATCH', `/${link.id}`, { on: true });
  assert.equal((await first(phone.reload())).t, 'welcome');
  at.said.notAllowed.add(at.me.id);
  assert.equal((await first(phone.reload())).reason, 'ended', 'whoever made it may no longer run this station');
  at.said.notAllowed.clear();
  at.time.day = (await at.view()).links[0].endsAt!;
  assert.deepEqual(await first(phone.reload()), { t: 'refused', reason: 'expired', again: null });
  assert.equal((await first(at.phone('Ada', other))).t, 'welcome', 'the other link goes on');
});

test('after Replace link the old address lets in only phones that joined and may stay', async t => {
  const at = await testStation(t), link = await at.link(), ruth = at.phone('Ruth', link), old = link.url;
  await ruth.join(); const waiting = at.phone('Nobody yet', link);
  for (let count = 0; count < 11; count++) {
    const now = (await at.api('POST', `/${link.id}/replace`, { phones: 'keep' })).links[0];
    assert.notEqual(now.url, old); assert.equal(now.phones.length, 1);
    if (count === 0) assert.equal((await first(ruth.reload())).t, 'welcome', 'with the address from the chat');
    if (count === 0) assert.equal((await first(waiting)).reason, 'ended');
    if (count === 0) assert.equal((await first(at.phone('New', now))).t, 'welcome');
    if (count === 0) await at.api('DELETE', `/${link.id}/phones/${(await at.view()).links[0].phones.find(phone => phone.name === 'New')!.id}`);
    if (count === 9) assert.equal((await first(ruth.reload())).t, 'welcome', 'the last ten are remembered');
  }
  assert.equal((await first(ruth.reload())).reason, 'ended', 'the eleventh is not');
});

test('without a name the phone is asked for one, and names are made safe', async t => {
  const at = await testStation(t), link = await at.link(), phone = at.phone('Ruth', link);
  const line = await phone.hello({ name: null });
  assert.deepEqual(await line.next('wait'), { t: 'wait', link: 'Sunday team', station: 'Grace Chapel', for: 'name' }); assert.equal(line.admitted, 0);
  await line.send({ t: 'name', name: ' \u200b\u202e \n' }); assert.equal((await line.next('wait')).for, 'name', 'nothing to see is no name');
  await line.send({ t: 'name', name: `  Ruth\n\u202eK ${'x'.repeat(60)}` });
  const { phone: me } = await line.next('welcome'); assert.equal(me.name, `Ruth K ${'x'.repeat(33)}`); assert.equal([...me.name].length, 40);
  phone.device = 'A very long name for a phone\u0000 indeed'; phone.reload(); await (await phone.hello()).next('welcome');
  const long = at.phone('Ada', link); long.device = '  Pixel\n9 Pro with a very long name'; await long.join();
  assert.equal((await at.view()).links[0].phones.find(phone => phone.name === 'Ada')!.device, 'Pixel 9 Pro with a very');
});

// ── Asking at the computer ──────────────────────────────────────────────────
test('a link that asks shows a card, and Allow lets the phone in', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), phone = at.phone('Ruth', link);
  const changed = at.said.changed, line = await phone.hello(), wait = await line.next('wait') as any;
  assert.equal(wait.for, 'approval'); assert.ok(wait.number >= 10 && wait.number <= 99); assert.equal(line.admitted, 1, 'it has a place now');
  assert.equal(at.said.changed, changed + 1, 'the computer hears at once');
  const [card] = await cards(at);
  assert.deepEqual(card, { id: card.id, linkId: link.id, link: 'Sunday team', name: 'Ruth', device: 'iPhone', number: wait.number, askedAt: at.time.day });
  assert.deepEqual((await at.answer(true)).requests, []);
  assert.equal((await line.next('welcome')).phone.name, 'Ruth'); await line.next('state'); assert.equal(line.admitted, 1);
  const [known] = (await at.view()).links[0].phones; assert.equal(known.letIn, 'operator'); assert.equal(known.connected, true);
  assert.equal((await first(phone.reload())).t, 'welcome', 'nobody is asked again');
});

test('a reload, a second tab and a lost connection go on with the same number', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), phone = at.phone('Ruth', link);
  const one = await phone.hello(), { number } = await one.next('wait') as any;
  one.channel.close(); await settle();
  const two = await phone.reload().hello({ name: 'Somebody else' }), three = await phone.reload().hello();
  assert.equal((await two.next('wait') as any).number, number); assert.equal((await three.next('wait') as any).number, number);
  const [card, ...more] = await cards(at); assert.equal(more.length, 0); assert.equal(card.name, 'Ruth', 'the name on the card is the one that was asked with');
  await at.answer(true); await two.next('welcome'); await three.next('welcome');
});

test('one phone that waits can’t open connections without end', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link({ ask: true })), lines: Line[] = [];
  for (let count = 0; count < 5; count++) { const line = await phone.reload().hello(); await line.next('wait'); lines.push(line); }
  await lines[1].gone(); assert.deepEqual(lines.map(line => line.closed), [true, true, false, false, false]); assert.equal((await cards(at)).length, 1);
  await at.answer(true); for (const line of lines.slice(2)) await line.next('welcome');
});

test('Allow works while the phone is away, and the first answer counts', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), phone = at.phone('Ruth', link), line = await phone.hello();
  await line.next('wait'); line.channel.close(); await settle();
  const [card] = await cards(at), allowed = await at.api('POST', `/requests/${card.id}`, { allow: true });
  assert.equal(allowed.links[0].phones[0].connected, false);
  const second = await at.ask('POST', `/requests/${card.id}`, { allow: false }); assert.equal(second.status, 409); assert.match((await second.json()).error, /isn’t waiting/);
  assert.equal((await at.ask('POST', '/requests/nothing', { allow: true })).status, 404);
  assert.equal((await first(phone.reload())).t, 'welcome');
});

test('a denied phone waits half a minute, and the third time for good', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), other = await at.link({ ask: true, name: 'Other' }), phone = at.phone('Ruth', link);
  let line = await phone.hello(); const { number } = await line.next('wait') as any;
  await at.answer(false); assert.deepEqual(await line.next('refused'), { t: 'refused', reason: 'declined', again: 30_000 }); assert.equal(line.closed, false);
  await at.time.forward(10_000);
  await line.send({ t: 'again' }); assert.equal((await line.next('refused')).again, 20_000, 'too early');
  line = await phone.reload().hello(); assert.deepEqual(await line.next('refused'), { t: 'refused', reason: 'declined', again: 20_000 }, 'a reload makes no new card');
  assert.equal((await cards(at)).length, 0);
  await at.time.forward(20_000);
  assert.deepEqual(await first(phone.reload()), { t: 'refused', reason: 'declined', again: 0 }, 'only a tap asks again');
  // Let someone in between, so that the link isn't left alone after three.
  const allow = async (name: string) => { const friend = await at.phone(name, link).hello(); await friend.next('wait'); await at.answer(true, name); };
  line = await phone.reload().hello(); await line.next('refused'); await line.send({ t: 'again' });
  assert.notEqual((await line.next('wait') as any).number, number, 'a number isn’t shown again so soon');
  await allow('Ada'); await at.answer(false, 'Ruth'); assert.equal((await line.next('refused')).again, 30_000);
  await at.time.forward(30_000); await line.send({ t: 'again' }); await line.next('wait'); await allow('Bea'); await at.answer(false, 'Ruth');
  assert.deepEqual(await line.next('refused'), { t: 'refused', reason: 'declined', again: null }); await at.gone(line);
  assert.equal((await first(phone.reload())).again, null);
  assert.equal((await first(at.phone('Ruth', other, phone.token))).t, 'wait', 'another link knows nothing about that');
  await at.time.forward(10 * MINUTE, 10_000); assert.equal((await first(phone.reload())).for, 'approval', 'after ten minutes it is forgotten');
});

test('a request nobody answers ends after ten minutes', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), phone = at.phone('Ruth', link), line = await phone.hello();
  await line.next('wait'); await at.time.forward(10 * MINUTE - 1000, 10_000); assert.equal((await cards(at)).length, 1);
  const changed = at.said.changed; await at.time.forward(2000);
  assert.deepEqual(await line.next('refused'), { t: 'refused', reason: 'unanswered', again: 0 }); assert.ok(at.said.changed > changed);
  assert.equal((await cards(at)).length, 0); assert.equal((await first(phone.reload())).reason, 'unanswered');
  await line.send({ t: 'again' }); assert.equal((await line.next('wait')).for, 'approval'); assert.equal((await cards(at)).length, 1);
});

test('after three denials without an Allow a link is left alone for ten minutes', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), other = await at.link({ ask: true, name: 'Other' }), inside = at.phone('Inside', link);
  const here = await inside.hello(); await here.next('wait'); await at.answer(true); await here.next('welcome');
  const early = await at.phone('Early', link).hello(); await early.next('wait');
  const deny = async (name: string) => { await (await at.phone(name, link).hello()).next('wait'); await at.answer(false, name); };
  for (const name of ['One', 'Two', 'Three']) { assert.equal((await at.view()).links[0].quietUntil, null); await deny(name); }
  assert.equal((await at.view()).links[0].quietUntil, at.time.day + 10 * MINUTE);
  assert.deepEqual(await first(at.phone('Four', link)), { t: 'refused', reason: 'slow-down', again: 20_000 });
  assert.equal((await first(at.phone('Five', other))).for, 'approval', 'only this link');
  assert.equal((await first(inside.reload())).t, 'welcome', 'phones that are in don’t notice'); assert.ok((await cards(at)).some(card => card.name === 'Early'));
  const again = await at.api('PATCH', `/${link.id}`, { quiet: false }); assert.equal(again.links[0].quietUntil, null);
  assert.equal((await first(at.phone('Six', link))).for, 'approval');
  for (const name of ['A', 'B', 'C']) await deny(name); assert.equal((await first(at.phone('D', link))).reason, 'slow-down'); await at.time.forward(10 * MINUTE + 1000, 10_000);
  await deny('E'); assert.equal((await at.view()).links[0].quietUntil, null, 'it counts from the start again');
});

test('ten can wait for one link, and twenty for this computer', async t => {
  const at = await testStation(t), links = [await at.link({ ask: true }), await at.link({ ask: true }), await at.link({ ask: true })], waiting: Line[] = [];
  const more = async (link: number, name: string) => {
    await at.time.forward(200); const line = await at.phone(name, links[link]).hello(); waiting.push(line); return until('an answer', () => line.heard[0]) as Promise<any>;
  };
  for (let count = 0; count < 10; count++) assert.equal((await more(0, `A${count}`)).for, 'approval');
  assert.deepEqual(await more(0, 'late'), { t: 'refused', reason: 'slow-down', again: 20_000 });
  for (let count = 0; count < 10; count++) assert.equal((await more(1, `B${count}`)).for, 'approval');
  assert.equal((await more(2, 'late')).reason, 'slow-down');
  const all = await cards(at); assert.equal(new Set(all.map(card => card.number)).size, 20); assert.deepEqual(all.map(card => card.askedAt), all.map(card => card.askedAt).sort());
  await at.answer(true, 'A3'); await waiting[10].send({ t: 'again' }); assert.equal((await waiting[10].next('wait')).for, 'approval');
});

test('a phone that leaves while it waits takes its card with it, and can’t make cards without end', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), phone = at.phone('Ruth', link);
  const one = await phone.hello(), two = await phone.reload().hello(), { number } = await one.next('wait') as any; await two.next('wait');
  await one.send({ t: 'leave' }); await one.gone(); assert.equal((await cards(at)).length, 1, 'the other tab still waits');
  await two.send({ t: 'leave' }); await two.gone(); assert.equal((await cards(at)).length, 0);
  const three = await phone.reload().hello(); assert.equal((await three.next('wait') as any).number, number); await three.send({ t: 'leave' }); await three.gone();
  for (let count = 0; count < 9; count++) { await at.time.forward(200); const line = await at.phone(`X${count}`, link).hello(); await line.next('wait'); await line.send({ t: 'leave' }); }
  assert.equal((await first(at.phone('One more', link))).reason, 'slow-down');
});

// ── A link for anyone ───────────────────────────────────────────────────────
test('twenty new phones in ten minutes, and a phone that was removed, are asked about after all', async t => {
  const at = await testStation(t), link = await at.link(), all: Phone[] = [];
  for (let count = 0; count < 20; count++) {
    const phone = at.phone(`P${count}`, link), line = await phone.join(); all.push(phone); await line.send({ t: 'leave' }); await line.gone(); await at.time.forward(1000);
  }
  assert.equal((await first(at.phone('One more', link))).for, 'approval');
  await at.time.forward(10 * MINUTE, 10_000); assert.equal((await first(at.phone('Later', link))).t, 'welcome');
  const removed = at.phone('Removed', link), line = await removed.join(), { id } = (await at.view()).links[0].phones.find(phone => phone.name === 'Removed')!;
  await at.api('DELETE', `/${link.id}/phones/${id}`); assert.deepEqual(await line.next('bye'), { t: 'bye', reason: 'removed' }); await at.gone(line);
  assert.equal((await first(removed.reload())).for, 'approval'); await at.answer(true, 'Removed');
  assert.equal((await first(removed.reload())).t, 'welcome'); assert.equal((await first(removed.reload())).t, 'welcome');
});

test('sixteen phones at a time: nobody asked for makes room for someone who was', async t => {
  const at = await testStation(t), link = await at.link(), asking = await at.link({ ask: true, name: 'Asks' }), lines: Line[] = [], phones: Phone[] = [];
  for (let count = 0; count < 16; count++) { const phone = at.phone(`P${count}`, link); phones.push(phone); lines.push(await phone.join()); await at.time.forward(1000); }
  const late = await at.phone('Late', link).hello(); assert.deepEqual(await late.next('refused'), { t: 'refused', reason: 'full', again: 20_000 });
  assert.equal((await at.view()).links[0].phones.length, 16, 'it isn’t remembered either');
  assert.equal((await first(phones[5].reload())).t, 'welcome', 'a second page of one that is in');
  await lines[0].send(phones[0].view(['scenes']));
  const ruth = at.phone('Ruth', asking), line = await ruth.hello(); await line.next('wait'); await at.answer(true); await line.next('welcome');
  assert.deepEqual(await lines[1].next('bye'), { t: 'bye', reason: 'full' }, 'the one that did nothing for the longest'); assert.equal(lines[0].closed, false);
  await late.send({ t: 'again' }); assert.equal((await late.next('refused')).reason, 'full'); assert.equal((await first(phones[1].reload())).reason, 'full', 'also when it is known');
  await lines[2].send({ t: 'leave' }); await lines[2].gone(); await late.send({ t: 'again' }); await late.next('welcome');
});

test('whoever was let in at the computer never makes room', async t => {
  const at = await testStation(t), link = await at.link(), asking = await at.link({ ask: true, name: 'Asks' }), open: Line[] = [], asked: Line[] = [];
  const letIn = async (name: string) => {
    const line = await at.phone(name, asking).hello(); await line.next('wait'); await at.answer(true); await line.next('welcome'); asked.push(line); await at.time.forward(1000);
  };
  await letIn('Ruth'); for (let count = 0; count < 15; count++) { open.push(await at.phone(`P${count}`, link).join()); await at.time.forward(1000); }
  for (let count = 0; count < 15; count++) { await letIn(`A${count}`); assert.equal((await open[count].next('bye')).reason, 'full', 'though Ruth did nothing for longer'); }
  await letIn('Ada'); assert.equal(asked.length, 17); assert.ok(asked.every(line => !line.closed && !line.heard.some(({ t }) => t === 'bye')), 'also when there are more of them than places');
  assert.equal((await first(at.phone('Late', link))).reason, 'full');
});

test('a phone has a moment to read the last message before its connection closes', async t => {
  const at = await testStation(t), link = await at.link(), line = await at.phone('Ruth', link).join(); await at.time.forward(950, 50);
  await at.api('PATCH', `/${link.id}`, { on: false }); assert.equal((await line.next('bye')).reason, 'ended'); const refused = await at.phone('Ada', link).hello(); await refused.next('refused');
  // The look around that comes once a second is due now, and leaves them alone.
  await at.time.forward(50, 50); assert.deepEqual([line.closed, refused.closed], [false, false]); await at.time.forward(1000, 50); assert.deepEqual([line.closed, refused.closed], [true, true]);
});

test('changing a link moves on whoever is waiting at it', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), waiting = await at.phone('Ruth', link).hello(), naming = await at.phone('', link).hello({ name: null });
  await waiting.next('wait'); await naming.next('wait');
  await at.api('PATCH', `/${link.id}`, { who: 'people', people: ['ruth@example.com'] });
  assert.equal((await naming.next('wait')).for, 'email'); assert.deepEqual((await waiting.rest()), [], 'a card stays what it is');
  await at.api('PATCH', `/${link.id}`, { who: 'link' }); assert.equal((await naming.next('wait')).for, 'name');
  await at.api('PATCH', `/${link.id}`, { on: false });
  for (const line of [waiting, naming]) assert.deepEqual(await line.next('refused'), { t: 'refused', reason: 'ended', again: null });
  await at.gone(waiting, naming);
  assert.equal((await cards(at)).length, 0);
  const next = await at.link({ ask: true, until: 'today' }), line = await at.phone('Ada', next).hello(); await line.next('wait');
  at.time.day = next.endsAt! - 500; await at.time.forward(1000);
  assert.equal((await line.next('refused')).reason, 'expired'); assert.equal((await cards(at)).length, 0);
});

// ── Strangers ───────────────────────────────────────────────────────────────
test('strangers get few places, and the quietest one makes room', async t => {
  const at = await testStation(t), link = await at.link(), lines: Line[] = [];
  const asks = await at.link({ ask: true }), waits = await at.phone('Waits', asks).hello(), inside = await at.phone('Inside', link).join(); await waits.next('wait');
  for (let count = 0; count < 20; count++) { lines.push(await at.phone('', link).hello({ name: null })); await lines.at(-1)!.next('wait'); await at.time.forward(500); }
  await lines[0].send({ t: 'ping', at: 1 }); await lines[0].next('pong');
  const next = await at.phone('', link).hello({ name: null }); await next.next('wait');
  await lines[1].gone(); assert.equal(lines.filter(line => line.closed).length, 1); assert.equal(waits.closed || inside.closed, false, 'phones that are in or waiting don’t count');
  const local = await at.phone('', link).hello({ name: null, path: 'local', accept: at.local.wiring.accept }); await local.next('wait');
  assert.equal(lines.filter(line => line.closed).length, 1, 'each path has its own places');
});

test('ten new connections a second, and forty at once', async t => {
  const at = await testStation(t); await at.link();
  const knock = () => { const pair = pipes(); at.relay.wiring.accept(pair.station, 'internet', () => assert.fail('nobody is in')); return pair.phone; };
  const burst = Array.from({ length: 60 }, knock); await settle();
  // Twenty have a place and wait for the handshake. The others made room, or came too fast to be looked at.
  assert.equal(burst.filter(pipe => !pipe.closed).length, 20); assert.ok(burst.slice(20, 40).every(pipe => !pipe.closed)); assert.ok(burst.slice(40).every(pipe => pipe.closed));
  at.time.at += 1000; const next = Array.from({ length: 12 }, knock); await settle(); assert.deepEqual(next.map(pipe => pipe.closed), [...Array(10).fill(false), true, true]);
});

test('five seconds for the handshake and ten for hello', async t => {
  const at = await testStation(t), link = await at.link(), silent = pipes(), phone = at.phone('Ruth', link);
  at.relay.wiring.accept(silent.station, 'internet', () => {}); const line = await phone.connect();
  await at.time.forward(4000); assert.equal(silent.phone.closed, false); await at.time.forward(2000); assert.equal(silent.phone.closed, true);
  await at.time.forward(3000); assert.equal(line.closed, false); await at.time.forward(2000); await line.gone();
  const slow = await phone.connect(); await at.time.forward(9000); await slow.send(phone.greeting()); await slow.next('welcome');
  await at.time.forward(30_000); assert.equal(slow.closed, false);
});

test('whatever a stranger sends costs that stranger’s connection at most', async t => {
  const at = await testStation(t), link = await at.link(), phone = at.phone('Ruth', link), errors = t.mock.method(console, 'error', () => {});
  const good = phone.greeting(), bad: Record<string, unknown>[] = [
    { t: 'use', n: 1, have: {} }, { t: 'do', id: 'a', at: 1, action: { do: 'hide', channel: 'bible', hidden: true } }, { t: 'nothing like it' }, {}, { t: 'hello', v: 1 }, { t: ['hello'], v: 1 },
    { ...good,
      secret: 5 }, { ...good,
        secret: 'x'.repeat(60_000) }, { ...good,
          token: '' }, { ...good, token: 'short' }, { ...good, token: null }, { ...good, page: { toString: 1 } }, { ...good, page: '../../etc' }, { ...good, n: -1 }, { ...good, n: 'one' },
    { ...good, n: 1e300 }, { ...good, device: 7 }, { ...good, name: ['Ruth'] }, { ...good, have: 'all' }, { ...good, have: { link: 5 } }, { ...good, have: [1] },
  ];
  for (const message of bad) {
    const line = await phone.connect(); await line.send(message); await line.gone(); assert.deepEqual(line.heard, [], JSON.stringify(message).slice(0, 80)); await at.time.forward(200);
  }
  for (const raw of [[], [9], [1, 1], [1, 9, 9], Array(200).fill(1), [1, 1, 1, ...Array(81).fill(4)]]) {
    const pair = pipes(); at.relay.wiring.accept(pair.station, 'internet', () => {}); pair.phone.send(Uint8Array.from(raw)); await until('the end', () => pair.phone.closed);
    await at.time.forward(200);
  }
  // Nothing of it stays: not in the lists, and not in every object.
  const evil = await phone.connect();
  await evil.send(JSON.parse(`{"t":"hello","v":1,"n":1,"secret":"${(good as any).secret}","page":"${random(16)}","token":"${random(32)}","device":"","name":"__proto__","have":{"__proto__":"x","constructor":"y"},"__proto__":{"admin":true}}`));
  assert.equal((await evil.next('welcome')).phone.name, '__proto__'); assert.equal(({} as any).admin, undefined);
  assert.deepEqual((await evil.next('state')).drop, ['constructor'], 'names it says it has that it may not see');
  assert.equal((await at.view()).links[0].phones.length, 1); assert.equal(errors.mock.callCount(), 0, 'and strangers don’t fill the log');
});

test('a second hello, and nonsense while waiting, change nothing', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), phone = at.phone('Ruth', link), line = await phone.hello(); await line.next('wait');
  await line.send({ t: 'name', name: 'Mallory' }, { t: 'email', name: 'M', address: 'm@example.com' }, { t: 'code', code: '123456' }, { t: 'desk' }, { t: 'resend' }, { t: 'again' },
    { t: 'got', n: 4 }, phone.view(['scenes']), { t: 'rtc-start', n: 1, via: 'any' }, { t: 'what' }, { t: 'do', id: 'x', at: 1, action: { do: 'hide', channel: 'bible', hidden: true } });
  assert.deepEqual(await line.rest(), []); assert.equal((await cards(at))[0].name, 'Ruth'); assert.equal(at.desk.acted.length, 0); assert.equal(at.direct.peers.length, 0);
  await line.send(phone.greeting()); await line.gone(); assert.equal((await cards(at)).length, 1);
});

test('what fails inside the door ends one connection, and the next phone comes in', async t => {
  const errors = t.mock.method(console, 'error', () => {}), at = await testStation(t, { allowed: () => { if (broken) throw new Error('no such table'); return true; } }); let broken = false;
  const link = await at.link(), phone = at.phone('Ruth', link), here = await at.phone('Here', link).join();
  broken = true; const line = await phone.hello(); await line.gone(); broken = false; assert.equal(here.closed, false);
  const pair = pipes(); at.relay.wiring.accept(pair.station, 'internet', () => { throw new Error('the relay fell over'); }); const second = await phone.hello({ pipe: pair.phone });
  await second.gone();
  assert.ok(errors.mock.callCount() >= 2); assert.equal((await first(phone.reload())).t, 'welcome');
});

test('two people never look at the same number', async t => {
  const at = await testStation(t), link = await at.link({ ask: true });
  const seen = new Set<number>();
  for (let count = 0; count < 30; count++) {
    await at.time.forward(1000); const line = await at.phone(`N${count}`, link).hello(); const { number } = await line.next('wait') as any; assert.equal(seen.has(number), false); seen.add(number);
    await at.answer(true, `N${count}`); await line.next('welcome'); await line.send({ t: 'leave' });
  }
});
