import test from 'node:test';
import assert from 'node:assert/strict';
import { REMOTE_ORIGIN } from '../../shared/remote-control.js';
import { decodeRemoteLink } from '../../shared/remote-link.js';
import { anyone, FakeDesk, FakeRelay, person, pipes, settle, testStation, testTime, until } from './helpers/remote-fakes.js';

const MINUTE = 60_000;
const word = async (answer: Response) => (await answer.json()).error as string;

test('only signed-in people who may run the whole station get anything', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), nobody = '', guest = person(undefined, [['*', 'viewer']]),
    one = person(undefined, [['bible', 'author'], ['worship', 'author']]);
  await (await at.phone('Ruth', link).hello()).next('wait'); const [card] = (await at.view()).requests;
  const calls: [string, string, unknown?][] = [['GET', ''], ['POST', '', anyone], ['PATCH', `/${link.id}`, { on: false }], ['POST', `/${link.id}/replace`, {}], ['DELETE', `/${link.id}`],
    ['DELETE', `/${link.id}/phones/x`], ['POST', `/requests/${card.id}`, { allow: true }], ['POST', '/check'], ['POST', '/new-key'], ['POST', '/local'], ['GET', '/local/certificate']];
  for (const [method, to, body] of calls) for (const [cookie, status] of [[nobody, 401], [guest.cookie, 403], [one.cookie, 403], ['lumen_session=made-up', 401]] as const) {
    const answer = await at.ask(method, to, body, cookie), text = await answer.text(); assert.equal(answer.status, status, `${method} ${to}`);
    assert.equal(answer.headers.get('cache-control'), 'private, no-store'); assert.equal(text.includes(link.id) || text.includes('Ruth') || text.includes(link.url), false);
  }
  const view = await at.view(); assert.equal(view.links.length, 1); assert.equal(view.links[0].state, 'on'); assert.equal(view.requests.length, 1); assert.equal(at.reach.checks, 0);
  assert.equal(at.local.ready, false);
  assert.equal((await at.ask('GET')).headers.get('cache-control'), 'private, no-store');
});

test('the answer is exactly what the dialog needs', async t => {
  const at = await testStation(t);
  assert.deepEqual(await at.view(),
    { links: [], requests: [], service: { state: 'idle', issue: null }, areas: ['scenes', 'scripture', 'audio'], email: null, direct: { issue: null },
      local: { on: false, issue: 'not-set-up', canSetUp: true, fingerprint: null, addresses: [] } });
  const first = await at.api('POST', '',
    { ...anyone, name: '  Sunday \n team ', areas: ['lyrics', 'scenes', 'lyrics'], until: 'today', people: [' Ruth@Example.com', 'ruth@example.com', 'ada@example.com'] }),
    [link] = first.links;
  assert.deepEqual(link,
    { id: link.id, name: 'Sunday team', areas: ['scenes', 'lyrics'], who: 'link', people: ['ruth@example.com', 'ada@example.com'], ask: false, until: 'today', url: link.url, state: 'on',
      endsAt: link.endsAt, createdAt: at.time.day, usedAt: null, quietUntil: null, phones: [] });
  assert.ok(link.url.startsWith(`${REMOTE_ORIGIN}/#`)); assert.equal(decodeRemoteLink(link.url.split('#')[1])!.route, at.relay.wiring.key.route); assert.equal(first.service.state, 'on');
  await until('the cloud was asked', () => at.cloud.passes); await settle(); assert.equal((await at.view()).email, true);
  // Two more, and who is here comes before who was here.
  at.time.day += 1000; await at.link({ name: 'Second' }); at.time.day += 1000; await at.link({ name: 'Third' });
  const phones = ['One', 'Two', 'Three', 'Four'].map(name => at.phone(name, link)), lines = [];
  for (const phone of phones) { lines.push(await phone.join(phone.name === 'Four' ? { path: 'local', accept: at.local.wiring.accept } : {})); await at.time.forward(1000); }
  const joined = at.time.day; lines[1].channel.close(); await settle(); await at.time.forward(1000); lines[2].channel.close(); await settle(); await at.time.forward(1000);
  at.desk.held.set((await at.view()).links[0].phones.find(({ name }) => name === 'One')!.id, ['scenes']);
  const view = await at.view(), away = { connected: false, network: null, areas: [] }; assert.deepEqual(view.links.map(({ name }) => name), ['Sunday team', 'Second', 'Third']);
  assert.deepEqual(view.links[0].phones, [
    { name: 'One', connected: true, network: 'internet', areas: ['scenes'], joinedAt: joined - 4000, seenAt: at.time.day },
    { name: 'Four', connected: true, network: 'same', areas: [], joinedAt: joined - 1000, seenAt: at.time.day },
    { name: 'Three', ...away, joinedAt: joined - 2000, seenAt: joined + 1000 }, { name: 'Two', ...away, joinedAt: joined - 3000, seenAt: joined },
  ].map((phone, index) => ({ id: view.links[0].phones[index].id, device: 'iPhone', letIn: 'open', ...phone })));
  assert.equal(view.links[0].usedAt, at.time.day); const text = JSON.stringify(view); for (const phone of phones) assert.equal(text.includes(phone.token), false);
});

test('a link that goes while the answer is put together takes its requests along', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }); await (await at.phone('Ruth', link).hello()).next('wait');
  // The desk takes its time, and meanwhile another window deletes the link.
  let go!: () => void; const { available } = at.desk, slow = new Promise<void>(done => { go = done; });
  at.desk.available = () => slow.then(() => available.call(at.desk)); const asked = at.view(); await settle(20); at.desk.available = available;
  await at.api('DELETE', `/${link.id}`); go();
  const { links, requests } = await asked; assert.deepEqual([links, requests], [[], []]);
});

test('two people with one name who ask are pointed out', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), open = await at.link(),
    ask = async (name: string, to = link) => (await at.phone(name, to).hello()).next(to === link ? 'wait' : 'welcome');
  await ask('Ruth'); assert.equal((await at.view()).requests[0].twin, undefined); at.time.day += 1000; await ask('ruth'); await ask('Ada');
  assert.deepEqual((await at.view()).requests.map(({ name, twin }) => [name, twin]), [['Ruth', true], ['ruth', true], ['Ada', undefined]]);
  await ask('Ada', open); assert.deepEqual((await at.view()).requests.map(({ name, twin }) => [name, twin]), [['Ruth', true], ['ruth', true], ['Ada', true]], 'someone who is in');
});

test('what a link can’t be is said, and nothing is made', async t => {
  const at = await testStation(t), link = await at.link(), many = Array.from({ length: 31 }, (_, count) => `p${count}@example.com`);
  const bad: [unknown, RegExp][] = [[undefined, /Check/], [[], /Check/], [{}, /Check/], [{ ...anyone, name: ' \u200b ' }, /name/], [{ ...anyone, name: 5 }, /Check/],
    [{ ...anyone, areas: ['everything'] }, /Check/], [{ ...anyone, areas: 'some' }, /Check/], [{ ...anyone, who: 'people', people: ['ruth'] }, /email address/],
    [{ ...anyone, people: many }, /30 people/], [{ ...anyone, ask: 'no' }, /Check/], [{ ...anyone, until: 'never' }, /Check/], [{ ...anyone, maker: 'me' }, /Check/],
    [{ ...anyone, on: false }, /Check/], [JSON.parse('{"name":"A","areas":"all","who":"link","people":[],"ask":false,"until":"off","__proto__":{"on":false}}'), /Check/]];
  for (const [body, message] of bad) { const answer = await at.ask('POST', '', body); assert.equal(answer.status, 422, JSON.stringify(body)); assert.match(await word(answer), message); }
  for (const body of [{ on: 'yes' }, { phones: 'all' }, { quiet: true }, { url: 'x' }, { state: 'on' }, { endsAt: 5 }, { secret: 'x' },
    { phones: [] }]) assert.equal((await at.ask('PATCH', `/${link.id}`, body)).status, 422, JSON.stringify(body));
  for (const body of [undefined, {}, { allow: 1 }, { allow: true, more: 1 }]) assert.equal((await at.ask('POST', '/requests/x', body)).status, 422);
  assert.equal((await at.ask('POST', `/${link.id}/replace`, { phones: 'some' })).status, 422); assert.equal((await at.view()).links.length, 1);
  for (const [method, to, body] of [['PATCH', '/nothing', { on: false }], ['POST', '/nothing/replace', {}], ['DELETE', '/nothing'], ['DELETE', '/nothing/phones/x'],
    ['DELETE', `/${link.id}/phones/x`], ['POST', '/requests/nothing', { allow: true }], ['DELETE', '/__proto__'], ['GET', '/local/certificate']] as const) {
    const answer = await at.ask(method, to, body); assert.equal(answer.status, 404, `${method} ${to}`); assert.match(await word(answer), /[a-z]\.$/);
  }
  const cleaned = await at.api('PATCH', `/${link.id}`, { name: 'x'.repeat(100), areas: [] }); assert.equal(cleaned.links[0].name.length, 40); assert.deepEqual(cleaned.links[0].areas, []);
});

test('phones nobody was asked about are never put out without a word', async t => {
  const at = await testStation(t);
  for (const [change, back] of [[['POST', '/replace', {}], null], [['PATCH', '', { who: 'people', people: ['a@b.co'] }], { who: 'link' }]] as const) for (const phones of ['keep', 'remove'] as const) {
    const link = await at.link(), ruth = at.phone('Ruth', link), line = await ruth.join(), [method, to, body] = change, before = (await at.view()).links.at(-1)!;
    const asked = await at.ask(method, `/${link.id}${to}`, body); assert.equal(asked.status, 409); assert.match(await word(asked), /without being asked/);
    const same = (await at.view()).links.at(-1)!; assert.deepEqual([same.url, same.who, same.phones.length], [before.url, before.who, 1], 'nothing changed'); assert.equal(line.closed, false);
    const now = (await at.api(method, `/${link.id}${to}`, { ...body, phones })).links.at(-1)!; if (to) assert.notEqual(now.url, link.url);
    if (phones === 'keep') {
      assert.deepEqual(now.phones.map(({ letIn }) => letIn), ['operator']); assert.deepEqual(await line.rest().then(all => all.filter(({ t }) => t !== 'state')), []);
      assert.equal((await at.ask(method, `/${link.id}${to}`, body)).status, 200, 'asked once');
    }
    else {
      assert.deepEqual(now.phones, []); assert.equal((await line.next('bye')).reason, 'removed'); if (back) await at.api('PATCH', `/${link.id}`, back); ruth.url = now.url;
      assert.equal((await (await ruth.reload().hello()).next('wait')).for, 'approval', 'it has to be allowed again');
    }
  }
});

test('the plan is asked for what gives access, and never for what takes it away', async t => {
  const at = await testStation(t), link = await at.link({ ask: true, areas: ['scenes'] }), ruth = at.phone('Ruth', link), line = await ruth.hello(); await line.next('wait'); await at.answer(true);
  await line.next('welcome'); await (await at.phone('Ada', link).hello()).next('wait');
  at.said.plan = false; const [card] = (await at.view()).requests, [known] = (await at.view()).links[0].phones;
  for (const [method, to, body] of [['POST', '', anyone], ['PATCH', `/${link.id}`, { areas: 'all' }], ['PATCH', `/${link.id}`, { ask: false }], ['POST', `/requests/${card.id}`, { allow: true }],
    ['POST', '/local']] as const) {
    const answer = await at.ask(method, to, body); assert.equal(answer.status, 402, `${method} ${to}`); assert.equal(await word(answer), 'Remote Control requires Lumen Pro.');
  }
  assert.equal((await at.view()).requests.length, 1, 'the card is still there'); assert.equal((await at.view()).links.length, 1); assert.equal(at.local.ready, false);
  await at.api('POST', `/requests/${card.id}`, { allow: false }); await at.api('PATCH', `/${link.id}`, { areas: [] }); await at.api('DELETE', `/${link.id}/phones/${known.id}`);
  await at.api('POST', `/${link.id}/replace`, {}); await at.api('PATCH', `/${link.id}`, { on: false }); assert.equal((await at.ask('PATCH', `/${link.id}`, { on: true })).status, 402);
  await at.api('DELETE', `/${link.id}`); assert.deepEqual((await at.view()).links, []);
});

test('the windows hear about changes at most four times a second, and about a new request at once', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }); await at.time.forward(1000, 50); let { changed } = at.said;
  const news = () => { const more = at.said.changed - changed; changed = at.said.changed; return more; };
  for (let count = 0; count < 5; count++) await at.api('PATCH', `/${link.id}`, { name: `Team ${count}` }); assert.equal(news(), 1, 'the first at once'); await at.time.forward(200, 50);
  assert.equal(news(), 0); await at.time.forward(100, 50); assert.equal(news(), 1, 'the rest together'); await at.time.forward(2000); assert.equal(news(), 0);
  await at.api('PATCH', `/${link.id}`, { name: 'New' }); assert.equal(news(), 1); const line = await at.phone('Ruth', link).hello(); await line.next('wait');
  assert.equal(news(), 1, 'this one can’t wait'); await at.time.forward(1000, 50); assert.equal(news(), 0);
  await at.answer(true); await line.next('welcome'); await at.time.forward(1000, 50); assert.ok(news() >= 1); at.desk.set('program', {});
  at.desk.set('hold:lyrics', { phone: 'x', name: 'Ruth' }, 'lyrics');
  await at.time.forward(1000, 50); assert.equal(news(), 1); at.desk.set('hold:lyrics', null, 'lyrics'); await at.time.forward(1000, 50); assert.equal(news(), 1); at.desk.set('program', {});
  await at.time.forward(1000, 50); assert.equal(news(), 0, 'only who has what is shown there');
  at.relay.set({ issue: 'internet', state: 'offline' }); assert.equal(news(), 1); line.channel.close(); await settle(); await at.time.forward(1000, 50); assert.equal(news(), 1);
  const today = await at.link({ until: 'today' }); await at.time.forward(1000); news(); at.time.day = today.endsAt!; await at.time.forward(1000); assert.ok(news() >= 1);
  assert.deepEqual((await at.view()).links.map(({ state }) => state), ['on', 'expired']);
});

test('one reason why links don’t work, and only while one is on', async t => {
  const at = await testStation(t), issue = async () => (await at.view()).service.issue; at.said.ready = { ok: false, reason: 'plan', message: 'x' }; at.relay.set({ issue: 'internet' });
  assert.equal(await issue(), null, 'nobody has a link yet');
  const link = await at.link(); at.relay.set({ issue: null });
  for (const [reason, shown] of [['plan', 'plan'], ['update', 'update'], ['closed', 'activation'], ['release', 'activation']] as const) {
    at.said.ready = { ok: false, reason, message: 'x' }; assert.equal(await issue(), shown);
  }
  at.relay.set({ issue: 'other-computer' }); assert.equal(await issue(), 'other-computer', 'nothing else can be put right before that'); at.said.ready = { ok: true };
  at.relay.set({ issue: 'service', state: 'offline' }); assert.equal(await issue(), 'service'); await at.api('PATCH', `/${link.id}`, { on: false }); assert.equal(await issue(), null);
});

test('this computer’s own address', async t => {
  const at = await testStation(t); await at.link(); assert.deepEqual(at.local.wants, [true]); const view = await at.api('POST', '/local'); assert.equal(view.local!.on, true);
  const file = await at.ask('GET', '/local/certificate'); assert.equal(file.headers.get('content-type'), 'application/x-x509-ca-cert');
  assert.equal(file.headers.get('content-disposition'), 'attachment; filename="Lumen phone access.crt"'); assert.equal(file.headers.get('cache-control'), 'private, no-store');
  assert.equal(await file.text(), 'certificate');
  await t.test('not on every station', async t => {
    const at = await testStation(t, { noLocal: true }); await at.link(); assert.equal((await at.view()).local, null); assert.equal((await at.ask('POST', '/local')).status, 404);
    assert.equal((await at.ask('GET', '/local/certificate')).status, 404);
  });
});

test('the relay is there while someone may open a link, and for two weeks after', async t => {
  const at = await testStation(t, { started: false }); assert.deepEqual(at.relay.wants, []); const link = await at.link(); assert.deepEqual(at.relay.wants, [], 'not before the station listens');
  at.station.start(); assert.deepEqual([at.relay.wants, at.local.wants], [[true], [true]]); assert.ok(at.cloud.passes >= 1);
  await at.api('PATCH', `/${link.id}`, { on: false }); await at.time.forward(5000); assert.deepEqual(at.relay.wants, [true]); at.time.day += 14 * 86_400_000; await at.time.forward(1000);
  assert.deepEqual([at.relay.wants, at.local.wants], [[true, false], [true, false]]);
  const { nudges } = at.relay; await at.api('PATCH', `/${link.id}`, { on: true }); assert.deepEqual(at.relay.wants, [true, false, true]); assert.equal(at.relay.nudges, nudges + 1);
  await at.api('POST', '/check'); assert.equal(at.relay.nudges, nudges + 2); assert.equal(at.reach.checks, 1);
  at.station.nudge(); assert.equal(at.relay.nudges, nudges + 3, 'the internet is back');
  const { passes } = at.cloud; await at.time.forward(30 * MINUTE, 10_000); assert.ok(at.cloud.passes - passes >= 2, 'what the cloud says may change');
  const again = await testStation(t, { time: at.time }); assert.deepEqual(again.relay.wants, [], 'a station without links never connects');
});

test('an open dialog hears when phones can reach this computer in another way, or not any more', async t => {
  const at = await testStation(t); await at.link(); await at.time.forward(5000);
  let { changed } = at.said; const news = () => { const more = at.said.changed - changed; changed = at.said.changed; return more; };
  await at.time.forward(5000); assert.equal(news(), 0, 'nothing changed');
  at.local.moved(); assert.equal(news(), 1, 'another Wi-Fi, a cable, or its own hotspot');
  await at.time.forward(1000); at.reach.issue = 'mac-permission'; await at.time.forward(1000); assert.equal(news(), 1); assert.equal((await at.view()).direct.issue, 'mac-permission');
  await at.time.forward(10_000); assert.equal(news(), 0, 'once is enough'); at.reach.issue = null; await at.time.forward(1000); assert.equal(news(), 1, 'someone allowed it in System Settings');
  // A new key brings new ways in, and they are heard too.
  await at.time.during(at.api('POST', '/new-key')); await at.time.forward(2000); news(); at.local.moved(); assert.equal(news(), 1);
});

test('phones have to be allowed again when the cloud says so', async t => {
  const at = await testStation(t), link = await at.link(), ruth = at.phone('Ruth', link), line = await ruth.join(); await at.time.forward(1000);
  at.cloud.askAgainBefore = at.time.day; await at.api('POST', '/check'); assert.equal((await line.next('bye')).reason, 'removed'); const back = await ruth.reload().hello();
  assert.equal((await back.next('wait')).for, 'approval', 'also on a link that asks nobody'); await at.answer(true); await back.next('welcome'); await at.time.forward(20 * MINUTE, 10_000);
  assert.equal(back.closed, false); assert.equal((await at.phone('New', link).join()).heard[0].t, 'welcome');
});

// ── The account ─────────────────────────────────────────────────────────────
test('an emailed password reset turns links off and remembers phones', async t => {
  const at = await testStation(t), link = await at.link(), ruth = at.phone('Ruth', link), line = await ruth.join(); await at.station.released('reset');
  assert.equal((await line.next('bye')).reason, 'ended'); const view = await at.view(); assert.equal(view.links[0].state, 'off'); assert.equal(view.links[0].phones.length, 1);
  assert.equal(at.relays.length, 1);
  await at.api('PATCH', `/${link.id}`, { on: true }); assert.equal((await ruth.reload().join()).heard[0].t, 'welcome'); await at.station.released('reset'); await at.station.released('reset');
});

test('whoever says that the computer was released never hears of a problem here', async t => {
  t.mock.method(console, 'error', () => {}); let relays = 0;
  const at = await testStation(t, { relay: wiring => { if (relays++) throw new Error('no relay'); return new FakeRelay(wiring); }, local: () => null });
  await at.link(); await at.time.during(at.station.released('release')); await at.station.released('reset'); assert.deepEqual((await at.view()).links, []);
});

test('releasing the computer ends everything, and so does starting again', async t => {
  for (const how of ['released', 'ended'] as const) await t.test(how, async t => {
    const at = await testStation(t), link = await at.link(), asks = await at.link({ ask: true }), ruth = at.phone('Ruth', link), line = await ruth.join(),
      local = await ruth.join({ path: 'local', accept: at.local.wiring.accept, have: null }), waiting = await at.phone('Ada', asks).hello(), old = at.relay, oldLocal = at.local;
    await waiting.next('wait');
    const reading = (async () => { const said = [(await line.next('bye')).reason, (await local.next('bye')).reason, (await waiting.next('refused')).reason]; return [said, old.closed]; })();
    await at.time.during<unknown>(how === 'released' ? at.station.released('release') : at.api('POST', '/new-key'));
    assert.deepEqual(await reading, [[how, how, how], false], 'they hear it before the way there is closed'); assert.ok(line.closed && local.closed && waiting.closed);
    assert.ok(old.closed && oldLocal.closed); assert.equal(at.relays.length, 2);
    const view = await at.view(); assert.deepEqual([view.links, view.requests, view.service.issue], [[], [], null]); const next = await at.link();
    assert.notEqual(decodeRemoteLink(next.url.split('#')[1])!.route, old.wiring.key.route);
    assert.equal((await at.phone('Ruth', next, ruth.token).hello({ name: null }).then(line => line.next('wait'))).for, 'name', 'nobody is remembered'); assert.deepEqual(at.relay.wants, [true]);
  });
});

test('two people who start again at once, and one who makes a link meanwhile', async t => {
  const at = await testStation(t); await at.link();
  await at.time.during(Promise.all([at.api('POST', '/new-key'), at.station.released('release'), at.api('POST', '/new-key'), at.api('POST', '', { ...anyone, name: 'Meanwhile' }).catch(() => {}),
    at.api('POST', '/check'), at.view().then(view => assert.equal(view.service.issue, null, 'no false alarm while it happens'))]));
  assert.deepEqual(at.relays.map(relay => relay.closed), [true, true, true, false]); const [link] = (await at.view()).links;
  assert.equal(decodeRemoteLink(link.url.split('#')[1])!.route, at.relay.wiring.key.route); assert.equal((await at.phone('Ruth', link).join()).heard[0].t, 'welcome');
});

test('whoever comes while the key is being replaced is sent away', async t => {
  const errors = t.mock.method(console, 'error', () => {}), at = await testStation(t), old = at.relay; await at.link();
  let closed: (() => void) | undefined; old.close = () => new Promise(resolve => { closed = resolve; });
  const replaced = at.api('POST', '/new-key'); await until('the old relay closes', async () => { await at.time.forward(50); return closed; });
  const { phone, station } = pipes(); let ended = false; phone.read(() => {}, () => { ended = true; }); old.wiring.accept(station, 'internet', () => assert.fail('nobody gets in'));
  await until('its end', () => ended);
  const view = at.view(); await settle(20); closed!(); await at.time.during(replaced); assert.equal((await view).service.issue, null, 'the dialog never shows a problem that isn’t one');
  assert.equal(errors.mock.callCount(), 0); assert.equal((await at.phone('Ruth', await at.link()).join()).heard[0].t, 'welcome');
});

// ── Ending, and what fails ──────────────────────────────────────────────────
test('closing is quick with phones there, and leaves nothing behind', async t => {
  const time = testTime(t), at = await testStation(t, { time }), link = await at.link(), asks = await at.link({ ask: true }),
    lines = await Promise.all(['A', 'B', 'C'].map(name => at.phone(name, link).join()));
  lines.push(await at.phone('D', asks).hello(), await at.phone('', link).hello({ name: null }));
  const looking = at.phone('E', link), last = await looking.join({ path: 'local', accept: at.local.wiring.accept }); await last.send(looking.view(['audio'])); await last.rest(); lines.push(last);
  at.desk.set('program', {}); await at.api('PATCH', `/${link.id}`, { name: 'x' }); await at.api('PATCH', `/${link.id}`, { name: 'y' }); assert.ok(time.left() >= 4, `${time.left()} timers`);
  const from = performance.now(); await at.station.close(); assert.ok(performance.now() - from < 300); assert.equal(time.left(), 0); for (const line of lines) await line.gone();
  assert.ok(at.relay.closed && at.local.closed); assert.equal(at.desk.watched, 0); assert.equal(at.desk.closed, false, 'whoever made it closes it'); const { changed } = at.said;
  at.relay.set({ issue: 'service' }); await time.forward(10_000); assert.equal(at.said.changed, changed); await at.station.close();
  const next = await testStation(t, { time, directory: at.directory }); assert.equal((await next.view()).links.length, 2);
});

test('a way in that hangs while closing doesn’t hold up the station', async t => {
  const at = await testStation(t); await at.link(); at.relay.close = () => new Promise(() => {}); await at.time.during(at.station.close());
});

test('whatever part falls over, phones and the station go on', async t => {
  const errors = t.mock.method(console, 'error', () => {}), at = await testStation(t), link = await at.link(), phone = at.phone('Ruth', link), line = await phone.join();
  const parts: [string, { broken: Set<string> }, string[]][] = [['desk', at.desk, ['look', 'level']], ['relay', at.relay, ['want', 'nudge', 'ice', 'forget']], ['local', at.local, ['want', 'close']],
    ['cloud', at.cloud, ['pass', 'emailCode']], ['reach', at.reach, ['check']]];
  for (const [, part, names] of parts) for (const name of names) part.broken.add(name);
  await line.send(phone.view(['audio', 'scenes'])); await at.time.forward(2000); await at.ask('POST', '/check');
  assert.equal((await at.ask('POST', '', anyone)).status, 200, 'a link is made all the same'); await at.ask('PATCH', `/${link.id}`, { on: false }); await at.time.forward(2000);
  assert.equal((await line.next('bye')).reason, 'ended');
  for (const [, part] of parts) part.broken.clear(); if ((await at.view()).links[0].state === 'off') await at.api('PATCH', `/${link.id}`, { on: true }); const again = await phone.reload().join();
  assert.equal(again.heard[0].t, 'welcome'); assert.ok(errors.mock.callCount() > 0);
  // Reading what the desk has fails: that connection ends, and the next one works.
  at.desk.broken.add('sections'); at.desk.broken.delete('look'); const failed = await phone.reload().hello(); await failed.gone(); at.desk.broken.clear();
  assert.equal((await phone.reload().join()).heard[0].t, 'welcome');
  at.desk.broken.add('available'); const answer = await at.ask('GET'); assert.equal(answer.status, 500); assert.equal(/fake|fell/.test(await answer.text()), false); at.desk.broken.clear();
  assert.equal((await at.ask('GET')).status, 200);
});

test('the station starts whatever state the desk is in', async t => {
  t.mock.method(console, 'error', () => {}); const desk = new FakeDesk(); desk.broken.add('sections').add('look').add('available').add('holding');
  const at = await testStation(t, { desk }); desk.set('program', {}); await at.time.forward(2000); desk.broken.clear();
  assert.equal((await at.phone('Ruth', await at.link()).join()).heard[0].t, 'welcome');
});

test('what the lead gave us may fail as well', async t => {
  const errors = t.mock.method(console, 'error', () => {}); let broken = false; const fall = () => { if (broken) throw new Error('a bug'); };
  const at = await testStation(t, { changed: fall, used: fall, station: () => { fall(); return 'Grace Chapel'; } }), link = await at.link(), phone = at.phone('Ruth', link), line = await phone.join();
  await line.send(phone.view(['scenes'])); await line.rest(); broken = true;
  await at.time.forward(60_000); await at.api('PATCH', `/${link.id}`, { name: 'New' }); const other = await at.phone('Ada', link).hello(); await other.gone(); broken = false;
  assert.equal((await at.phone('Ada', link).join()).heard[0].t, 'welcome'); assert.ok(errors.mock.callCount() > 0);
});

test('nothing private is ever written to the log', async t => {
  const said: unknown[][] = []; for (const kind of ['log', 'info', 'warn', 'error', 'debug'] as const) t.mock.method(console, kind, (...values: unknown[]) => { said.push(values); });
  const at = await testStation(t), link = await at.link({ name: 'Zebra team', who: 'people', people: ['zoe@example.com'] }), zoe = at.phone('Zoe', link), line = await zoe.hello();
  at.cloud.broken.add('emailCode'); await line.send({ t: 'email', name: 'Zoe', address: 'zoe@example.com' }); await line.next('wait'); await line.next('wait'); await at.answer(true);
  await line.next('welcome');
  at.desk.broken.add('act').add('ask').add('look');
  await line.send(zoe.view(['scenes']), { t: 'do', id: 'a', at: at.time.at, action: { do: 'hide', channel: 'bible', hidden: true } }, { t: 'ask', id: 'b', question: { ask: 'versions' } });
  await line.next('done'); at.desk.broken.add('sections'); at.desk.set('x', 1); await at.time.forward(1000);
  const { inspect } = await import('node:util'), text = said.map(values => inspect(values, { depth: 9 })).join('\n'); assert.ok(said.length >= 4);
  for (const secret of ['Zebra', 'Zoe', 'zoe@', 'Grace Chapel', zoe.token, link.url.split('#')[1], link.id,
    Buffer.from(decodeRemoteLink(link.url.split('#')[1])!.secret).toString('base64url')]) assert.equal(text.includes(secret), false, secret.slice(0, 5));
});
