import test from 'node:test';
import assert from 'node:assert/strict';
import type { StationMessage } from '../../shared/remote-control.js';
import type { RemoteDone, RemoteVisitor } from '../src/remote/types.js';
import { anyone, person, settle, testStation, until, type Line, type Phone } from './helpers/remote-fakes.js';

const take = (id: string, at: number, scene = 'wide') => ({ t: 'do', id, at, action: { do: 'take', scene, how: 'cut', saw: 'r1' } }) as const;
const kinds = (messages: StationMessage[]) => messages.map(message => message.t);
const states = (messages: StationMessage[]) => messages.filter((message): message is Extract<StationMessage, { t: 'state' }> => message.t === 'state');
/** What the phone has after a state. */
const haveOf = (state: Extract<StationMessage, { t: 'state' }>) => Object.fromEntries(Object.entries(state.set).map(([name, { v }]) => [name, v]));
/** An answer that comes when the test says so. */
function later<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }

// ── State ───────────────────────────────────────────────────────────────────
test('a phone sees what its link allows, and nothing else', async t => {
  const at = await testStation(t), link = await at.link({ areas: ['scripture'], until: 'today' }), phone = at.phone('Ruth', link), line = await phone.hello();
  const welcome = await line.next('welcome'), state = await line.next('state');
  assert.deepEqual(welcome, { t: 'welcome', v: 1, clock: at.time.at, phone: { id: welcome.phone.id, name: 'Ruth' }, features: [] }); assert.match(welcome.phone.id, /^[\w-]{12}$/);
  assert.equal(state.n, 1); assert.deepEqual(state.drop, []); assert.deepEqual(Object.keys(state.set).sort(), ['channel:bible', 'engine', 'hold:scripture', 'link', 'program', 'ready']);
  assert.deepEqual(state.set.link!.d, { name: 'Sunday team', station: 'Grace Chapel', areas: ['scripture'], endsAt: link.endsAt }); assert.deepEqual(state.set.ready!.d, { ok: true });
  const [known] = (await at.view()).links[0].phones; assert.equal(known.id, welcome.phone.id); assert.equal(JSON.stringify([welcome, state]).includes(phone.token), false);
});

test('only what changed is sent, soon and together', async t => {
  const at = await testStation(t), link = await at.link({ areas: ['scenes'] }), line = await at.phone('Ruth', link).join(); await line.send({ t: 'got', n: 1 }); await line.rest();
  at.desk.set('program', { sceneId: 'one' }); at.desk.set('program', { sceneId: 'two' }); at.desk.set('audio', { muted: true }, 'audio'); at.desk.set('hold:scenes', 'Ada', 'scenes');
  assert.deepEqual(await line.rest(), [], 'not yet');
  await at.time.forward(40); const [state, ...more] = states(await line.rest()); assert.equal(more.length, 0); assert.equal(state.n, 2);
  assert.deepEqual(Object.keys(state.set), ['program', 'hold:scenes']); assert.deepEqual(state.set.program!.d, { sceneId: 'two' });
  await line.send({ t: 'got', n: 2 }); at.desk.set('audio', { muted: false }, 'audio'); await at.time.forward(100); assert.deepEqual(await line.rest(), [], 'nothing it may see');
  at.desk.remove('hold:scenes'); await at.time.forward(40); assert.deepEqual(states(await line.rest()).map(({ set, drop }) => ({ set, drop })), [{ set: {}, drop: ['hold:scenes'] }]);
});

test('at most two states are on their way, and then only the newest of each', async t => {
  const at = await testStation(t), line = await at.phone('Ruth', await at.link()).join();
  for (let count = 1; count <= 5; count++) { at.desk.set('program', { count }); await at.time.forward(40); }
  const waiting = states(await line.rest()); assert.deepEqual(waiting.map(({ n, set }) => [n, (set.program!.d as any).count]), [[2, 1]], 'with the first one that makes two');
  await line.send({ t: 'got', n: 1 }); await line.rest(); await at.time.forward(40); assert.deepEqual(states(await line.rest()).map(({ n, set }) => [n, (set.program!.d as any).count]), [[3, 5]]);
  await line.send({ t: 'got', n: 99 }, { t: 'got', n: 0 }); await line.rest(); at.desk.set('program', { count: 6 }); await at.time.forward(40);
  assert.equal(states(await line.rest()).length, 0, 'an answer to something that was never sent counts for nothing');
  await line.send({ t: 'got', n: 3 }); await line.rest(); await at.time.forward(40); assert.equal(states(await line.rest()).length, 1);
});

test('a phone that comes back gets only what it missed', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link()), line = await phone.hello(); await line.next('welcome'); const have = haveOf(await line.next('state'));
  line.channel.close(); at.desk.set('program', { sceneId: 'new' }); at.desk.remove('hold:scripture');
  const back = await phone.hello({ have }); await back.next('welcome'); const state = await back.next('state'); assert.equal(state.n, 1); assert.deepEqual(Object.keys(state.set), ['program']);
  assert.deepEqual(state.drop, ['hold:scripture']);
  const same = await phone.hello({ have: { ...have, ...haveOf(state), 'hold:scripture': undefined } as any }); await same.next('welcome'); const empty = await same.next('state');
  assert.deepEqual([empty.set, empty.drop], [{}, []], 'always an answer');
  // Lumen was started again: every version has another start, so nothing old passes for new.
  await at.station.close(); const next = await testStation(t, { time: at.time, directory: at.directory }); const again = next.phone('Ruth', phone, phone.token); again.page = phone.page;
  again.n = phone.n;
  const line2 = await again.hello({ have }); await line2.next('welcome'); const { set } = await line2.next('state');
  assert.deepEqual(Object.keys(have).filter(name => !(name in set)), [], 'everything it had comes again'); assert.equal((set.link.d as any).name, 'Sunday team');
});

test('state stays on the connection the page chose', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link()), one = await phone.join(), two = await phone.join({ path: 'local', accept: at.local.wiring.accept, have: null });
  assert.deepEqual(kinds(await two.rest()), []);
  await one.send({ t: 'got', n: 1 }); await one.rest(); at.desk.set('program', { count: 1 }); await at.time.forward(40); assert.equal(states(await one.rest()).length, 1);
  assert.equal(states(await two.rest()).length, 0);
  await two.send({ t: 'use', n: ++phone.n, have: {} }); assert.equal((await two.next('state')).n, 1); at.desk.set('program', { count: 2 }); await at.time.forward(40);
  assert.equal(states(await one.rest()).length, 0); assert.equal(states(await two.rest()).length, 1);
  await one.send({ t: 'use', n: phone.n - 1, have: {} }); assert.equal(states(await one.rest()).length, 0, 'a message that was stuck somewhere moves nothing back');
  two.channel.close(); await settle(); at.desk.set('program', { count: 3 }); await at.time.forward(40); assert.equal(states(await one.rest()).length, 0, 'the station never moves it by itself');
  await one.send({ t: 'use', n: ++phone.n, have: {} }); assert.equal(((await one.next('state')).set.program!.d as any).count, 3);
});

test('narrowing a link takes away at once, and widening gives everything', async t => {
  const at = await testStation(t), link = await at.link(), phone = at.phone('Ruth', link), line = await phone.join(); await line.send({ t: 'got', n: 1 }, phone.view(['scenes', 'scripture']));
  await line.rest();
  await at.api('PATCH', `/${link.id}`, { areas: ['audio'] }); assert.deepEqual(at.desk.looks.at(-1)!.view, { visible: true, areas: [] }, 'the desk hears it before the phone');
  await at.time.forward(40); const [less] = states(await line.rest()); assert.deepEqual(less.drop.sort(), ['channel:bible', 'hold:scripture', 'scenes']);
  assert.deepEqual(Object.keys(less.set), ['link']); assert.deepEqual((less.set.link!.d as any).areas, ['audio']);
  await line.send({ t: 'got', n: less.n }); await line.rest(); await at.api('PATCH', `/${link.id}`, { areas: 'all' }); await at.time.forward(40); const [more] = states(await line.rest());
  assert.deepEqual(Object.keys(more.set).sort(), ['channel:bible', 'hold:scripture', 'link', 'scenes']);
  assert.deepEqual(at.desk.looks.at(-1)!.view, { visible: true, areas: ['scenes', 'scripture'] });
  await at.api('PATCH', `/${link.id}`, { areas: [] }); await at.time.forward(40); assert.equal(line.closed, false); assert.deepEqual((states(await line.rest())[0].set.link!.d as any).areas, []);
});

// ── Actions ─────────────────────────────────────────────────────────────────
test('what an action changed arrives before its answer, whatever else is on its way', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link()), line = await phone.join();
  at.desk.onact = (_visitor, action) => { at.desk.set('program', { sceneId: (action as any).scene }); return { ok: true }; };
  for (let count = 0; count < 4; count++) await line.send(take(`t${count}`, at.time.at, `s${count}`));
  assert.deepEqual((await line.rest()).map(message => message.t === 'state' ? (message.set.program!.d as any).sceneId : message.t === 'done' && [message.id, message.ok]),
    ['s0', ['t0', true], 's1', ['t1', true], 's2', ['t2', true], 's3', ['t3', true]]);
  const { phone: id, action, at: when } = at.desk.acted[0]; assert.deepEqual(action, { do: 'take', scene: 's0', how: 'cut', saw: 'r1' }); assert.equal(when, at.time.at);
  assert.equal(id, (await at.view()).links[0].phones[0].id);
});

test('the same tap never runs twice, and is answered wherever it was asked', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link()), one = await phone.join(), two = await phone.join({ path: 'local', accept: at.local.wiring.accept, have: null }),
    slow = later<RemoteDone>();
  at.desk.onact = () => slow.promise;
  await one.send(take('a', at.time.at), take('a', at.time.at)); await two.send(take('a', at.time.at)); await two.rest(); await one.rest(); assert.equal(at.desk.acted.length, 1);
  slow.resolve({ ok: false, why: 'held', message: 'Ada has Scenes.', by: 'Ada', area: 'scenes' });
  const done = { t: 'done', id: 'a', ok: false, why: 'held', message: 'Ada has Scenes.', by: 'Ada', area: 'scenes' }; assert.deepEqual(await one.next('done'), done);
  assert.deepEqual(await two.next('done'), done); assert.deepEqual(kinds(await one.rest()), [], 'once on each');
  // Much too late by now, but it did happen, and that is what the phone has to hear. Also on a new connection.
  await at.time.forward(30_000); one.channel.close(); two.channel.close(); const back = await phone.join(); await back.send(take('a', at.time.at - 30_000));
  assert.deepEqual(await back.next('done'), done);
  // And after the visit itself was over.
  back.channel.close(); await at.time.forward(60_000); assert.equal((await at.view()).links[0].phones[0].connected, false); const later2 = await phone.join();
  await later2.send(take('a', at.time.at - 90_000)); assert.deepEqual(await later2.next('done'), done); assert.equal(at.desk.acted.length, 1);
  // Another page, or another phone, that uses the same id means something else.
  const other = await at.phone('Ada', phone).join(), reloaded = await phone.reload().join(); await other.send(take('a', at.time.at)); await reloaded.send(take('a', at.time.at));
  await other.next('done'); await reloaded.next('done'); assert.equal(at.desk.acted.length, 3);
});

test('the last sixty-four taps of a page are remembered', async t => {
  const at = await testStation(t), line = await at.phone('Ruth', await at.link()).join();
  for (let count = 0; count < 65; count++) { await line.send(take(`t${count}`, at.time.at)); await line.next('done'); }
  await line.send(take('t1', at.time.at)); await line.next('done'); assert.equal(at.desk.acted.length, 65); await line.send(take('t0', at.time.at)); await line.next('done');
  assert.equal(at.desk.acted.length, 66);
});

test('actions of one page run one after another, and eight may wait', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link()), line = await phone.join(), other = await at.phone('Ada', phone).join(),
    answers: ReturnType<typeof later<RemoteDone>>[] = [];
  at.desk.onact = () => { const answer = later<RemoteDone>(); answers.push(answer); return answer.promise; };
  for (let count = 0; count < 9; count++) await line.send(take(`t${count}`, at.time.at)); await other.send(take('x', at.time.at));
  const busy = await line.next('done'); assert.deepEqual([busy.id, busy.ok, (busy as any).why], ['t8', false, 'busy']); await other.rest();
  assert.deepEqual(at.desk.acted.map(({ name }) => name).sort(), ['Ada', 'Ruth'], 'others don’t wait for it');
  for (let count = 0; count < 9; count++) { answers[count].resolve({ ok: true }); await settle(); }
  assert.deepEqual((await line.rest()).filter(message => message.t === 'done').map(message => (message as any).id), Array.from({ length: 8 }, (_, count) => `t${count}`));
  await line.send(take('t8', at.time.at)); assert.equal((await line.next('done') as any).why, 'busy', 'it keeps the answer it had');
});

test('four questions may wait, among the eight', async t => {
  const at = await testStation(t), line = await at.phone('Ruth', await at.link()).join(), waits: ReturnType<typeof later<unknown>>[] = [];
  at.desk.onask = () => { const wait = later<unknown>(); waits.push(wait); return wait.promise; };
  const ask = (id: string, question: object = { ask: 'versions' }) => line.send({ t: 'ask', id, question });
  for (let count = 0; count < 5; count++) await ask(`q${count}`);
  assert.deepEqual(await line.next('answer'), { t: 'answer', id: 'q4', ok: false, message: 'Lumen is still working on the last taps. Try again in a moment.' });
  waits[1].resolve([{ id: 'kjv' }]); assert.deepEqual(await line.next('answer'), { t: 'answer', id: 'q1', ok: true, value: [{ id: 'kjv' }] }); for (const wait of waits) wait.resolve([]);
  await line.rest();
  at.desk.onask = () => { throw new Error('a bug'); }; const errors = t.mock.method(console, 'error', () => {}); await ask('bad'); const failed = await line.next('answer');
  assert.equal(failed.ok, false); assert.equal((failed as any).message.includes('bug'), false); assert.equal(errors.mock.callCount(), 1);
  const { ProductionError } = await import('./helpers/remote-fakes.js'); at.desk.onask = () => { throw new ProductionError(403, 'This link doesn’t include Lyrics.'); }; await ask('no');
  assert.equal((await line.next('answer') as any).message, 'This link doesn’t include Lyrics.'); assert.equal(errors.mock.callCount(), 1);
  let asked = 0; at.desk.onask = () => { asked++; return []; };
  for (const question of [null, 'versions', { ask: 'everything' }, { ask: 'search', channel: 'bible' }, { ask: 'chapter', channel: 'bible', versionId: 'kjv', book: 67, chapter: 1 },
    { ask: '__proto__' }]) {
    await ask('x', question as object); assert.equal((await line.next('answer')).ok, false);
  }
  assert.equal(asked, 0);
});

test('Lumen can be paused between two actions', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link()), line = await phone.join(), slow = later<RemoteDone>(); at.desk.onact = () => slow.promise;
  await line.send({ t: 'got', n: 1 }, take('one', at.time.at), take('two', at.time.at)); await line.rest(); at.said.ready = { ok: false, reason: 'plan', message: 'The remote is paused.' };
  slow.resolve({ ok: true });
  assert.equal((await line.next('done')).ok, true);
  const { set } = await line.next('state'); assert.deepEqual(Object.keys(set), ['ready']); assert.deepEqual(set.ready.d, at.said.ready);
  assert.deepEqual(await line.next('done'), { t: 'done', id: 'two', ok: false, why: 'paused', message: 'The remote is paused.' }); assert.equal(at.desk.acted.length, 1);
  at.said.ready = { ok: true }; assert.equal(states(await line.rest()).length, 0); await at.time.forward(1000);
  assert.deepEqual(states(await line.rest()).map(({ set }) => set.ready!.d), [{ ok: true }], 'it looks once a second');
});

test('a link that ends or gets less while an action waits', async t => {
  const at = await testStation(t), { ProductionError } = await import('./helpers/remote-fakes.js');
  const cases: [string, (id: string, phone: string) => Promise<unknown>, (visitor: RemoteVisitor) => void, string | null][] = [
    ['narrowed', id => at.api('PATCH', `/${id}`, { areas: ['lyrics'] }), visitor => { visitor.check(); assert.deepEqual([...visitor.areas()], ['lyrics']); }, null],
    ['turned off', id => at.api('PATCH', `/${id}`, { on: false }), visitor => assert.throws(() => visitor.check(), ProductionError),
      'ended'], ['deleted', id => at.api('DELETE', `/${id}`), visitor => assert.throws(() => visitor.check(), ProductionError), 'ended'],
    ['replaced, without the phone', id => at.api('POST', `/${id}/replace`, { phones: 'remove' }), visitor => assert.throws(() => visitor.check(), ProductionError),
      'removed'], ['replaced, with the phone', id => at.api('POST', `/${id}/replace`, { phones: 'keep' }), visitor => visitor.check(), null],
    ['removed', (id, phone) => at.api('DELETE', `/${id}/phones/${phone}`), visitor => assert.throws(() => visitor.check(), ProductionError), 'removed'],
    ['over', async () => { at.time.day = (await at.view()).links.at(-1)!.endsAt!; }, visitor => assert.throws(() => visitor.check(), ProductionError), 'expired'],
  ];
  for (const [name, change, check, reason] of cases) {
    const link = await at.link({ name, until: 'today' }), line = await at.phone('Ruth', link).join(), slow = later<RemoteDone>(); let visitor!: RemoteVisitor; at.desk.acted.length = 0;
    at.desk.onact = one => { visitor = one; return slow.promise; };
    await line.send(take('one', at.time.at), take('two', at.time.at)); await line.rest(); await change(link.id, visitor.phone); check(visitor);
    if (reason === 'expired') await at.time.forward(1000); slow.resolve({ ok: true }); await settle(10);
    if (reason) {
      assert.equal((await line.next('bye')).reason, reason, name); await at.gone(line); assert.equal(at.desk.acted.length, 1, `${name}: the second never ran`);
    } else { await until('both', () => at.desk.acted.length === 2); assert.equal(line.closed, false, name); }
  }
});

test('an action that isn’t one is refused, and one that fails says so', async t => {
  const at = await testStation(t), line = await at.phone('Ruth', await at.link()).join(), errors = t.mock.method(console, 'error', () => {}); let count = 0;
  const bad = [null, 'take', {}, { do: 'take' }, { do: 'take', scene: '', how: 'cut', saw: '' }, { do: 'take', scene: 'x'.repeat(201), how: 'cut', saw: '' },
    { do: 'take', scene: 'a', how: 'wipe', saw: '' }, { do: 'step', channel: 'a', by: 2, from: '' }, { do: 'hold', area: 'everything', take: true }, { do: 'audio', source: 'a', volume: 1.1 },
    { do: 'audio', source: 'a', volume: null }, { do: 'show', channel: 'a', item: { kind: 'song' } },
    { do: 'show', channel: 'a', item: { kind: 'scripture', versionId: 'kjv', bookId: 1, chapter: -1, verseStart: 1, verseEnd: 1 } }, { do: '__proto__' }, { do: 'constructor' }];
  for (const action of bad) { await line.send({ t: 'do', id: `b${count++}`, at: at.time.at, action }); assert.equal((await line.next('done') as any).why, 'error', JSON.stringify(action)); }
  assert.equal(at.desk.acted.length, 0);
  await line.send({ t: 'do', id: 'fade', at: at.time.at, action: { do: 'take', scene: 'a', how: 'fade', ms: 1e9, saw: '', more: 'x' } }); await line.next('done');
  assert.deepEqual(at.desk.acted[0].action, { do: 'take', scene: 'a', how: 'fade', ms: 3000, saw: '' });
  at.desk.broken.add('act'); await line.send(take('broken', at.time.at)); const failed = await line.next('done') as any; assert.equal(failed.why, 'error');
  assert.equal(/fake|fell/.test(failed.message), false); assert.equal(errors.mock.callCount(), 1); at.desk.broken.clear();
  await line.send({ t: 'do', id: 'x'.repeat(201), at: 1, action: {} }, { t: 'do', id: 'late', at: 'now', action: {} }, { t: 'do', at: 1 }, { t: 'nothing' }, { t: 'got' }, { t: 'use', n: 1 },
    { t: 'view', n: 9 }, { t: 'code', code: '1' }, { t: 'again' });
  assert.deepEqual(await line.rest(), [], 'what it can’t read it leaves out');
  await line.send(take('after', at.time.at)); assert.equal((await line.next('done')).ok, true);
});

// ── Who is looking ──────────────────────────────────────────────────────────
test('the desk hears one view for each phone, over all its pages and links', async t => {
  const at = await testStation(t), link = await at.link({ areas: ['scenes'] }), other = await at.link({ areas: ['lyrics', 'audio'] }), phone = at.phone('Ruth', link),
    second = at.phone('Ruth', other, phone.token), looks = at.desk.looks, last = () => looks.at(-1)!.view;
  const one = await phone.join(); assert.deepEqual(last(), { visible: false, areas: [] }); await one.send(phone.view(['scenes', 'lyrics'])); await one.rest();
  assert.deepEqual(last(), { visible: true, areas: ['scenes'] }, 'Lyrics isn’t in this link');
  const two = await second.join(); await two.send(second.view(['lyrics', 'audio'])); await two.rest(); assert.deepEqual(last(), { visible: true, areas: ['scenes', 'lyrics', 'audio'] });
  assert.equal(new Set(looks.map(({ phone }) => phone)).size, 1);
  const count = looks.length; await two.send(second.view(['lyrics', 'audio'])); await two.rest(); assert.equal(looks.length, count, 'only news');
  await one.send(phone.view(['scenes'], {}, false)); await one.rest(); assert.deepEqual(last(), { visible: true, areas: ['lyrics', 'audio'] }); await one.send({ ...phone.view(['scenes']), n: 1 });
  await one.rest(); assert.deepEqual(last(), { visible: true, areas: ['lyrics', 'audio'] }, 'an old message changes nothing');
  two.channel.close(); await settle(); assert.deepEqual(last(), { visible: false, areas: [] }, 'a phone without a connection sees nothing'); await second.join();
  assert.deepEqual(last(), { visible: true, areas: ['lyrics', 'audio'] }, 'and goes on where it was');
  await one.send({ t: 'leave' }); await one.gone(); assert.deepEqual(last(), { visible: true, areas: ['lyrics', 'audio'] }); await at.api('PATCH', `/${other.id}`, { on: false });
  assert.equal(last(), null); assert.equal(looks.filter(({ view }) => !view).length, 1);
});

test('a visit waits 45 seconds for its phone', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link()), line = await phone.join(); await line.send(phone.view(['scenes'])); await line.rest(); line.channel.close();
  await settle();
  await at.time.forward(44_000); assert.notEqual(at.desk.looks.at(-1)!.view, null); assert.equal((await at.view()).links[0].phones[0].connected, false); await at.time.forward(2000);
  assert.equal(at.desk.looks.at(-1)!.view, null);
  assert.equal((await phone.join()).heard[0].t, 'welcome');
});

test('Pro time counts while someone looks, and only then', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link()), other = at.phone('Ada', phone), line = await phone.join(); await other.join(); await at.time.forward(120_000);
  assert.equal(at.said.used, 0, 'an open connection costs nothing');
  await line.send(phone.view(['scenes'])); await line.rest(); assert.equal(at.said.used, 1); let before = 1;
  for (let count = 0; count < 8; count++) { await at.time.forward(45_000); assert.ok(at.said.used > before, 'at least every 45 seconds'); before = at.said.used; }
  assert.ok(before <= 14, `${before} times in six minutes`); await line.send(phone.view(['scenes'], {}, false)); await line.rest(); await at.time.forward(120_000); assert.equal(at.said.used, before);
  await line.send(phone.view(['scenes'])); await line.rest(); assert.equal(at.said.used, before + 1); line.channel.close(); await at.time.forward(120_000); assert.equal(at.said.used, before + 1);
});

test('people with the same name get a number for as long as they are both in', async t => {
  const at = await testStation(t), link = await at.link(), named = async (name: string, phone = at.phone(name, link)) => {
    const line = await phone.hello(); return { phone, line, name: (await line.next('welcome')).phone.name };
  };
  const one = await named('Daniel'), two = await named('daniel'), three = await named('Daniel'), fourth = await named('Daniel 2');
  assert.deepEqual([one.name, two.name, three.name, fourth.name], ['Daniel', 'daniel 2', 'Daniel 3', 'Daniel 2 2']);
  assert.equal((await named('', one.phone.reload())).name, 'Daniel', 'a second page of the first');
  assert.deepEqual((await at.view()).links[0].phones.map(({ name }) => name).sort(), ['Daniel', 'Daniel', 'Daniel 2', 'daniel'], 'as they typed it');
  await two.line.send({ t: 'leave' }); await two.line.gone(); assert.equal((await named('Daniel')).name, 'Daniel 2', 'the number is free again');
  assert.equal(at.desk.looks.find(({ name }) => name === 'Daniel 3')!.phone.length, 12);
});

test('three pages of one phone, the newest win', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link()), lines: Line[] = []; for (let count = 0; count < 4; count++) lines.push(await phone.reload().join());
  assert.deepEqual(await lines[0].next('bye'), { t: 'bye', reason: 'full' }); await at.gone(lines[0]); assert.deepEqual(lines.map(line => line.closed), [true, false, false, false]);
  const again = await phone.hello(); await again.next('welcome'); await lines[3].gone();
  assert.deepEqual(lines.map(line => line.closed), [true, false, false, true], 'the same page over a new connection');
});

test('a link that can’t be checked keeps nobody in on another one', async t => {
  t.mock.method(console, 'error', () => {}); let broken = ''; const other = person();
  const at = await testStation(t, { allowed: id => { if (id === broken) throw new Error('no such table'); return true; } }), today = await at.link({ until: 'today' });
  await at.ask('POST', '', { ...anyone, name: 'Theirs' }, other.cookie); const theirs = (await at.view()).links[1];
  const ruth = await at.phone('Ruth', today).join(), ada = await at.phone('Ada', theirs).join();
  broken = other.id; at.time.day = today.endsAt!; await at.time.forward(1000); assert.equal((await ruth.next('bye')).reason, 'expired'); await ada.gone();
});

test('leaving makes the station forget the phone', async t => {
  const at = await testStation(t), link = await at.link(), phone = at.phone('Ruth', link), one = await phone.join(), two = await phone.reload().join(), other = await at.phone('Ada', link).join();
  await two.send({ t: 'leave' }); await two.gone(); assert.deepEqual(await one.next('bye'), { t: 'bye', reason: 'removed' });
  assert.deepEqual((await at.view()).links[0].phones.map(({ name }) => name), ['Ada']); assert.equal(other.closed, false);
  assert.equal((await (await phone.reload().hello({ name: null })).next('wait')).for, 'name', 'it is someone new');
});

test('the level of Main audio goes only where it is seen, and never through the relay', async t => {
  const at = await testStation(t), phone = at.phone('Ruth', await at.link()), relay = await phone.join(), local = await phone.join({ path: 'local', accept: at.local.wiring.accept, have: null });
  await at.time.forward(1000, 200); assert.equal(at.desk.levels, 0);
  await relay.send(phone.view(['audio'])); await relay.rest(); at.desk.loud = .123456; await at.time.forward(1000, 200);
  assert.deepEqual((await local.rest()).filter(message => message.t === 'level'), Array(5).fill({ t: 'level', level: .123 })); assert.equal(kinds(await relay.rest()).includes('level'), false);
  at.desk.loud = null; await at.time.forward(1000, 200); assert.equal((await local.rest()).length, 0); at.desk.loud = 1; const { levels } = at.desk; local.channel.close(); await settle();
  await at.time.forward(1000, 200); assert.equal(at.desk.levels, levels, 'over the relay alone nobody measures');
  const back = await phone.join({ path: 'local', accept: at.local.wiring.accept, have: null }); await relay.send(phone.view(['scenes'])); await relay.rest(); await at.time.forward(1000, 200);
  assert.equal((await back.rest()).length, 0); assert.equal(at.desk.levels, levels);
});

test('too much from one phone ends that connection', async t => {
  const at = await testStation(t), link = await at.link(), phone = at.phone('Ruth', link), line = await phone.join(), other = await at.phone('Ada', link).join();
  for (let count = 0; count < 640 && !line.closed; count++) { void line.send({ t: 'got', n: 1 }); if (count % 40 === 39) await settle(1); } await line.gone(); assert.equal(other.closed, false);
  const back = await phone.join();
  for (let round = 0; round < 3; round++) {
    for (let count = 0; count < 500; count++) { void back.send({ t: 'got', n: 1 }); if (count % 40 === 39) await settle(1); } await back.rest(); await at.time.forward(10_000);
  }
  assert.equal(back.closed, false, 'a lot over a long time is fine');
  await back.send({ t: 'view', n: 1, visible: true, areas: ['x'.repeat(70_000)], pictures: {} }); await back.gone(); assert.equal((await phone.join()).heard[0].t, 'welcome');
});

test('another page’s number opens nothing without the token', async t => {
  const at = await testStation(t), link = await at.link(), ruth = at.phone('Ruth', link), line = await ruth.join(); await line.send(ruth.view(['scenes'])); await line.rest();
  const eve = at.phone('Eve', link); eve.page = ruth.page; const other = await eve.join(); assert.equal(line.closed, false); await other.send(take('a', at.time.at)); await other.next('done');
  assert.equal(at.desk.acted[0].name, 'Eve'); await line.send(take('a', at.time.at)); await line.next('done'); assert.equal(at.desk.acted.length, 2);
});

// ── Direct connections ──────────────────────────────────────────────────────
const offer = (u = 1) => ({ u, sdp: `offer ${u}`, pictures: { program: true, scenes: false }, full: false });
/** A phone that is in, asked for a direct connection and has one. */
async function direct(t: Parameters<typeof testStation>[0], { via = 'any', path = 'internet', areas = 'all' }: { via?: 'any' | 'internet'; path?: 'internet' | 'local'; areas?: 'all' | [] } = {}) {
  const at = await testStation(t), link = await at.link({ areas }), phone = at.phone('Ruth', link), line = await phone.join({ path, accept: path === 'local' ? at.local.wiring.accept : undefined });
  await line.send(phone.view(['scenes', 'audio'], { program: true, scenes: true }), { t: 'rtc-start', n: 1, via }); await line.rest();
  const peer = await until('a peer', () => at.direct.peers[0]), open = async (n?: number) => phone.join({ pipe: peer.open(), have: null, ...(n && { n }) });
  return { at, link, phone, line, peer, open };
}

test('a direct connection is made for the page that asked, and carries everything', async t => {
  const { at, phone, line, peer, open } = await direct(t); assert.equal(peer.options.via, 'any'); assert.equal(peer.options.tiles, true);
  assert.deepEqual(peer.options.pictures, { program: true, scenes: true });
  peer.options.onoffer(offer());
  assert.deepEqual(await line.next('rtc-offer'), { t: 'rtc-offer', n: 1, u: 1, sdp: 'offer 1', ice: [{ urls: 'stun:one' }], pictures: { program: true, scenes: false } });
  peer.options.onoffer({ ...offer(2), full: true }); assert.equal((await line.next('rtc-offer')).full, true);
  peer.options.oncandidate({ candidate: 'a', sdpMid: '0' }); assert.deepEqual(await line.next('rtc-ice'), { t: 'rtc-ice', n: 1, candidate: { candidate: 'a', sdpMid: '0' } });
  await line.send({ t: 'rtc-answer', n: 1, u: 2, sdp: 'answer' }, { t: 'rtc-ice', n: 1, candidate: { candidate: 'b', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null } }); await line.rest();
  assert.deepEqual(peer.did, [['answer', 2, 'answer'], ['candidate', { candidate: 'b', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null }]]);
  const own = await open(); assert.equal((await at.view()).links[0].phones[0].network, 'internet'); await own.send({ t: 'rtc-path', n: 1, inside: true }, { t: 'rtc-path', n: 1, inside: true });
  await own.rest(); assert.deepEqual(peer.did.slice(2), [['inside', true]]); assert.equal((await at.view()).links[0].phones[0].network, 'same');
  await own.send({ t: 'use', n: ++phone.n, have: {} }); await own.next('state'); await own.send(take('a', at.time.at)); await own.next('done'); await at.time.forward(400, 200);
  assert.ok((await own.rest()).some(message => message.t === 'level')); assert.equal((await line.rest()).length, 0);
  // The relay goes away. Nobody notices.
  line.channel.close(); await at.time.forward(120_000, 10_000); assert.equal(own.closed, false); assert.equal(peer.over, false); await own.send(take('b', at.time.at));
  assert.equal((await own.next('done')).ok, true);
  await own.send({ t: 'rtc-start', n: 2, via: 'any' }); await until('another', () => at.direct.peers[1]); await own.gone(); assert.equal(peer.over, true, 'a new one takes the place of the old one');
});

test('who gets which servers', async t => {
  const stun = { urls: 'stun:one' }, turn = (who: string) => ({ urls: 'turn:one', username: who, credential: 'x' });
  await t.test('any: a TURN server for the engine only', async t => {
    const { at, line, peer } = await direct(t); peer.options.onoffer(offer()); assert.deepEqual((await line.next('rtc-offer')).ice, [stun]);
    assert.deepEqual(peer.options.ice, [stun, turn('engine')]); assert.deepEqual(at.relay.asked, ['engine']); await line.send({ t: 'rtc-end', n: 1 }); await line.rest();
    assert.equal(peer.over, true); assert.deepEqual(at.relay.forgotten, []);
  });
  await t.test('internet: one for both, and the phone has its own password', async t => {
    const { at, line, peer } = await direct(t, { via: 'internet' }), [, who] = at.relay.asked; peer.options.onoffer(offer()); assert.deepEqual((await line.next('rtc-offer')).ice, [stun, turn(who)]);
    assert.deepEqual(peer.options.ice, [stun, turn('engine')]); assert.match(who, /^[\w-]{12}$/);
    await at.time.forward(2000); await line.send({ t: 'rtc-start', n: 2, via: 'internet' }); await until('another', () => at.direct.peers[1]);
    assert.deepEqual(at.relay.asked, ['engine', who, 'engine', who], 'the same for every try: there are only so many a day');
    await line.send({ t: 'rtc-end', n: 2 }); await line.rest(); assert.deepEqual([at.direct.peers[1].over, at.relay.forgotten], [true, []]); await line.send({ t: 'leave' }); await line.gone();
    assert.deepEqual(at.relay.forgotten, [who], 'taken back with the page, whether or not it is connected');
  });
  await t.test('at this computer’s own address none', async t => {
    const { at, line, peer } = await direct(t, { path: 'local' }); peer.options.onoffer(offer()); assert.deepEqual((await line.next('rtc-offer')).ice, []); assert.deepEqual(peer.options.ice, []);
    assert.deepEqual(at.relay.asked, []);
  });
  await t.test('without Scenes there are no tiles', async t => {
    const { peer } = await direct(t, { areas: [] }); assert.equal(peer.options.tiles, false); assert.deepEqual(peer.options.pictures, { program: true, scenes: false });
  });
});

test('pictures follow the screen and the link', async t => {
  const { at, link, phone, line, peer } = await direct(t), shown = () => peer.did.filter(([what]) => what === 'show').map(([, pictures]) => pictures), look = async (...values: Parameters<Phone['view']>) => {
    await line.send(phone.view(...values)); await line.rest();
  };
  await look(['scenes'], { program: true, scenes: true }); assert.deepEqual(shown(), [], 'as it was'); await look(['lyrics'], { program: true }); await look(['lyrics'], { program: true }, false);
  await look(['scenes'], { program: true, scenes: true });
  assert.deepEqual(shown().splice(0), [{ program: true, scenes: false }, { program: false, scenes: false }, { program: true, scenes: true }]);
  await at.api('PATCH', `/${link.id}`, { areas: ['lyrics'] }); assert.deepEqual(shown().at(-1), { program: true, scenes: false }, 'at once');
});

test('one phone can’t start connections without end', async t => {
  const { at, phone, line, peer } = await direct(t), { peers } = at.direct, tab = await phone.reload().join(), start = async (on: Line, n: number) => {
    await on.send({ t: 'rtc-start', n, via: 'any' }); await on.rest(); await settle();
  };
  await start(line, 2); await start(tab, 1); assert.equal(peers.length, 1, 'too soon, also for another page of it'); await at.time.forward(2000); await start(line, 1);
  assert.equal(peers.length, 1, 'an old number'); await start(line, 2); assert.equal(peers.length, 2); assert.equal(peer.over, true);
  // Looking for a new way counts as well: thirty of both in ten minutes.
  let n = 2; const restarts = () => peers.flatMap(({ did }) => did).filter(([what]) => what === 'restart').length;
  for (let count = 0; count < 40; count++) {
    await at.time.forward(2000);
    if (count % 2) { await line.send({ t: 'rtc-restart', n }); await line.rest(); } else { const { length } = peers; await start(line, n + 1); if (peers.length > length) n++; }
  }
  assert.equal(peers.length + restarts(), 30); assert.equal(restarts(), 14);
  await at.time.forward(600_000, 10_000); const { length } = peers; await start(line, 100); assert.equal(peers.length, length + 1);
  const other = await at.phone('Ada', phone).join(); await start(other, 1); assert.equal(peers.length, length + 2, 'others have their own');
});

test('answers and candidates are counted and measured', async t => {
  const { line, peer } = await direct(t), did = (what: string) => peer.did.filter(([name]) => name === what).length, answer = (u: number, sdp = 'x', n = 1) => ({ t: 'rtc-answer', n, u, sdp }),
    candidate = (text = 'c', n = 1) => ({ t: 'rtc-ice', n, candidate: { candidate: text, sdpMid: '0' } });
  await line.send(answer(1)); await line.rest(); assert.equal(did('answer'), 0, 'nothing was offered yet'); peer.options.onoffer(offer());
  await line.send(answer(1, 'x'.repeat(32 * 1024 + 1)), answer(2), answer(1, 'x', 2), answer(1), answer(1)); await line.rest(); assert.equal(did('answer'), 1); peer.options.onoffer(offer(2));
  await line.send(answer(1), answer(2)); await line.rest(); assert.equal(did('answer'), 2);
  await line.send(candidate('x'.repeat(1025)), candidate('c', 2), { t: 'rtc-ice', n: 1, candidate: null }, { t: 'rtc-ice', n: 1, candidate: { sdpMid: '0' } });
  for (let count = 0; count < 50; count++) await line.send(candidate()); await line.rest(); assert.equal(did('candidate'), 40); peer.options.onoffer(offer(3)); await line.send(candidate());
  await line.rest(); assert.equal(did('candidate'), 41, 'a new offer brings new ones');
});

test('a direct connection opens only for its own page', async t => {
  const { at, link, phone, line, peer } = await direct(t), eve = at.phone('Eve', link); const hers = await eve.join(); assert.equal(hers.closed, false);
  const wrong = await eve.hello({ pipe: peer.open() }); await wrong.gone(); assert.deepEqual(wrong.heard, []); assert.deepEqual(await line.next('rtc-off'), { t: 'rtc-off', n: 1, why: 'error' });
  await at.time.forward(2000); await line.send({ t: 'rtc-start', n: 2, via: 'any' });
  const second = await until('another', () => at.direct.peers[1]), page = phone.page, other = await phone.reload().hello({ pipe: second.open() }); await other.gone();
  assert.equal((await line.next('rtc-off')).n, 2); phone.page = page;
  await at.time.forward(2000); await line.send({ t: 'rtc-start', n: 3, via: 'any' });
  const third = await until('another', () => at.direct.peers[2]), stranger = at.phone('New', link), nobody = await stranger.hello({ pipe: third.open() }); await nobody.gone();
  assert.deepEqual(nobody.heard, []); assert.equal((await at.view()).links[0].phones.length, 2, 'nobody joins that way'); assert.equal((await line.next('rtc-off')).n, 3);
  await at.time.forward(2000); await line.send({ t: 'rtc-start', n: 4, via: 'any' }); const silent = (await until('another', () => at.direct.peers[3])).open(); silent.close();
  assert.equal((await line.next('rtc-off')).n, 4, 'also when it closes before a word');
});

test('the page hears why a direct connection ended', async t => {
  const { at, line, peer, open } = await direct(t); const own = await open(); peer.end('engine'); await own.gone();
  assert.deepEqual(await line.next('rtc-off'), { t: 'rtc-off', n: 1, why: 'engine' }); assert.deepEqual((await line.rest()).filter(({ t }) => t === 'rtc-off'), [], 'once');
  assert.equal((await at.view()).links[0].phones[0].connected, true);
  await at.time.forward(2000); at.direct.ready = false; await line.send({ t: 'rtc-start', n: 2, via: 'any' }); assert.deepEqual(await line.next('rtc-off'), { t: 'rtc-off', n: 2, why: 'engine' });
  at.direct.ready = true;
  await at.time.forward(2000); await line.send({ t: 'rtc-start', n: 3, via: 'any' }); (await until('another', () => at.direct.peers[1])).end('error');
  assert.deepEqual(await line.next('rtc-off'), { t: 'rtc-off', n: 3, why: 'error' }); assert.deepEqual(peer.did.filter(([what]) => what === 'close'), []);
});

test('when access ends the pictures stop at once, and the last word still arrives', async t => {
  const { at, link, line, peer, open } = await direct(t, { via: 'internet' }), own = await open(); await at.api('PATCH', `/${link.id}`, { on: false });
  assert.deepEqual(peer.did.at(-1), ['show', { program: false, scenes: false }]);
  assert.deepEqual(await own.next('bye'), { t: 'bye', reason: 'ended' }); assert.deepEqual(await line.next('bye'), { t: 'bye', reason: 'ended' }); assert.equal(peer.over, false);
  await at.gone(own, line); assert.equal(peer.over, true); assert.deepEqual(at.relay.forgotten, [at.relay.asked[1]]);
  await t.test('also one that isn’t open yet', async t => {
    const { at, link, line, peer } = await direct(t); await at.api('PATCH', `/${link.id}`, { on: false }); assert.equal(peer.over, true); peer.options.onoffer(offer()); await line.next('bye');
    await at.gone(line); assert.equal(line.heard.at(-1)!.t, 'bye');
  });
});

test('a direct connection that falls over costs only itself', async t => {
  const errors = t.mock.method(console, 'error', () => {}), { at, phone, line } = await direct(t); let n = 1;
  const start = async () => {
    await at.time.forward(2000); await line.send({ t: 'rtc-start', n: ++n, via: 'any' }); await line.rest(); await settle(); return at.direct.peers.at(-1)!;
  }, off = async (what: string) => assert.deepEqual(await line.next('rtc-off'), { t: 'rtc-off', n, why: 'error' }, what);
  for (const [name, part] of [['open', at.direct], ['ice', at.relay]] as const) {
    part.broken.add(name); const before = at.direct.peers.length; await at.time.forward(2000); await line.send({ t: 'rtc-start', n: ++n, via: 'any' }); await off(name);
    assert.equal(at.direct.peers.length, before); part.broken.clear();
  }
  for (const [name, message] of [['show', () => phone.view(['lyrics'], { program: n % 2 === 0 })], ['inside', () => ({ t: 'rtc-path', n, inside: true })],
    ['answer', () => ({ t: 'rtc-answer', n, u: 1, sdp: 'x' })], ['candidate', () => ({ t: 'rtc-ice', n, candidate: { candidate: 'x' } })], ['restart', () => ({ t: 'rtc-restart', n })]] as const) {
    const peer = await start(); peer.options.onoffer(offer()); await line.next('rtc-offer'); await at.time.forward(2000); peer.broken.add(name).add('close'); const { length } = errors.mock.calls;
    await line.send(message()); await off(name); assert.equal(peer.over, true); assert.ok(errors.mock.calls.length > length);
  }
  assert.equal(line.closed, false, 'the phone goes on over the other one'); await line.send(take('z', at.time.at)); assert.equal((await line.next('done')).ok, true);
});
