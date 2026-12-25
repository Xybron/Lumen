import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { decodeRemoteLink } from '../../shared/remote-link.js';
import type { RemoteLinks } from '../../shared/remote-control.js';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { FakeCloud, person, ProductionError, random, settle, testStation, testTime, until, type TestStation } from './helpers/remote-fakes.js';

const { LinkStore, digest } = await import('../src/remote/links.js');
const { SavedFile } = await import('../src/remote/files.js');
const DAY = 86_400_000;
type Context = Parameters<typeof testStation>[0];
const names = (view: RemoteLinks) => view.links.map(link => link.name);
const route = (link: { url: string }) => decodeRemoteLink(link.url.split('#')[1])!.route;
const saved = async (at: TestStation) => JSON.parse(await fs.readFile(path.join(at.directory, 'links.json'), 'utf8'));
/** Lumen starts again with the same files. */
async function again(t: Context, at: TestStation, between = async (_directory: string) => {}) {
  await at.station.close(); await between(at.directory);
  return testStation(t, { time: at.time, directory: at.directory });
}
const quiet = (t: Context) => t.mock.method(console, 'error', () => {});

// ── The files ───────────────────────────────────────────────────────────────
test('links, phones and the key are there after a restart, and only this account can read them', async t => {
  const at = await testStation(t), link = await at.link({ areas: ['scenes', 'lyrics'], until: 'week' }), ruth = at.phone('Ruth', link), line = await ruth.join();
  await at.time.forward(3000); await line.send({ t: 'leave' }); const ada = at.phone('Ada', link); await ada.join();
  const next = await again(t, at, directory => fs.chmod(directory, 0o755)), view = await next.view(), { phones, ...before } = link;
  assert.deepEqual(phones, []); const { phones: now, usedAt, ...rest } = view.links[0]; assert.equal(usedAt, at.time.day);
  assert.deepEqual(rest, (({ usedAt: _, ...all }) => all)(before), 'the address too');
  assert.deepEqual(now.map(({ name, letIn, connected }) => ({ name, letIn, connected })), [{ name: 'Ada', letIn: 'open', connected: false }], 'someone who left isn’t remembered');
  assert.equal((await next.phone('Ada', link, ada.token).join()).heard[0].t, 'welcome'); assert.equal(next.relay.wiring.key.route, route(link));
  assert.equal((await fs.stat(at.directory)).mode & 0o777, 0o700);
  const files = await fs.readdir(at.directory); assert.deepEqual(files.sort(), ['links.json', 'station-key.json']);
  for (const file of files) assert.equal((await fs.stat(path.join(at.directory, file))).mode & 0o777, 0o600);
  const text = await fs.readFile(path.join(at.directory, 'links.json'), 'utf8'); assert.equal(text.includes(ada.token), false, 'no token of a phone'); assert.ok(text.includes(digest(ada.token)));
});

test('whatever takes access away is on the disk when the answer comes', async t => {
  const at = await testStation(t), link = await at.link({ ask: true }), first = await saved(at); assert.equal(first.links[0].on, true);
  const phone = at.phone('Ruth', link), line = await phone.hello(); await line.next('wait'); await at.answer(true); const [known] = (await saved(at)).links[0].phones;
  assert.equal(known.letIn, 'operator');
  await at.api('PATCH', `/${link.id}`, { areas: ['lyrics'] }); assert.deepEqual((await saved(at)).links[0].areas, ['lyrics']);
  await at.api('DELETE', `/${link.id}/phones/${known.hash.slice(0, 12)}`); assert.deepEqual((await saved(at)).links[0].phones, []);
  assert.equal((await saved(at)).links[0].removed[0].hash, known.hash);
  await at.api('POST', `/${link.id}/replace`, {}); const replaced = (await saved(at)).links[0]; assert.notEqual(replaced.secret, first.links[0].secret);
  assert.deepEqual(replaced.older, [digest(first.links[0].secret)], 'old addresses are only recognized');
  await at.api('PATCH', `/${link.id}`, { on: false }); assert.equal((await saved(at)).links[0].on, false);
  await at.api('DELETE', `/${link.id}`); assert.deepEqual((await saved(at)).links, []);
});

test('a damaged file with links is set aside, and says so until the next save', async t => {
  const errors = quiet(t), at = await testStation(t), link = await at.link();
  const elsewhere = path.join(await testTempDir('lumen-elsewhere-'), 'links.json'), texts = ['{"version":1,"links":[{', '', '[]', '{"version":2}',
    JSON.stringify({ version: 1, station: null, overAt: null, askAgainBefore: 0, links: [{ id: 5 }] }), 'x'.repeat(5 * 1024 * 1024)];
  // Something that only looks like the file is never followed: its content comes from somewhere else.
  const good = await fs.readFile(path.join(at.directory, 'links.json'), 'utf8'); await fs.writeFile(elsewhere, good);
  for (const [text, put] of [...texts.map(text => [text, (file: string) => fs.writeFile(file, text)] as const), [good, (file: string) => fs.symlink(elsewhere, file)] as const]) {
    const next = await again(t, at, async directory => {
      for (const file of await fs.readdir(directory)) if (file.startsWith('links')) await fs.rm(path.join(directory, file)); await put(path.join(directory, 'links.json'));
    });
    const view = await next.view(); assert.deepEqual(view.links, []); assert.equal(view.service.issue, 'storage'); assert.equal(next.relay.wiring.key.route, route(link), 'the key is another file');
    const aside = (await fs.readdir(at.directory)).filter(file => file.startsWith('links.damaged-')); assert.equal(aside.length, 1);
    assert.equal(await fs.readFile(path.join(at.directory, aside[0]), 'utf8'), text, 'nothing is thrown away');
    const made = await next.link({ name: 'New' }); assert.equal(route(made), route(link)); assert.equal((await next.view()).service.issue, null);
    assert.equal((await next.phone('Ruth', made).join()).heard[0].t, 'welcome');
    await next.station.close();
  }
  assert.equal(await fs.readFile(elsewhere, 'utf8'), good);
  assert.ok(errors.mock.calls.every(call => !JSON.stringify(call.arguments).includes(link.url.split('#')[1])));
});

test('a damaged or missing key never makes a new one by itself', async t => {
  quiet(t);
  for (const text of ['{"version":1,"privateKey":"AAAA","publicKey":"BBBB"}', 'nothing like it', null]) {
    const at = await testStation(t), link = await at.link(), other = await testStation(t, { time: at.time }); await other.link();
    const next = await again(t, at, directory => { const file = path.join(directory, 'station-key.json'); return text === null ? fs.rm(file) : fs.writeFile(file, text); }), view = await next.view();
    const aside = (await fs.readdir(at.directory)).filter(file => file.startsWith('station-key')), kept = await Promise.all(aside.map(file => fs.readFile(path.join(at.directory, file), 'utf8')));
    assert.deepEqual(kept, text === null ? [] : [text], 'it is kept'); assert.equal(aside.includes('station-key.json'), false);
    assert.deepEqual(view.links.map(({ name, state, url }) => ({ name, state, url })), [{ name: 'Sunday team', state: 'off', url: '' }]);
    assert.deepEqual(view.service, { state: 'offline', issue: 'storage' }); assert.equal(view.local, null);
    assert.equal(next.relays.length, 0, 'nobody connects with a key that isn’t this computer’s');
    for (const [method, to, body] of [['PATCH', `/${link.id}`, { on: true }], ['POST', '', { name: 'New', areas: 'all', who: 'link', people: [], ask: false, until: 'off' }]] as const) {
      const answer = await next.ask(method, to, body); assert.equal(answer.status, 503); assert.match((await answer.json()).error, /key for links is damaged/);
    }
    await next.api('POST', '/check'); assert.equal(next.relays.length, 0);
    const fresh = await next.time.during(next.api('POST', '/new-key')); assert.deepEqual(fresh.links, []); assert.equal(fresh.service.issue, null); const made = await next.link();
    assert.notEqual(route(made), route(link)); assert.equal((await next.phone('Ruth', made).join()).heard[0].t, 'welcome');
    await next.station.close(); await other.station.close();
  }
});

test('links that were made with another key are no use', async t => {
  quiet(t); const at = await testStation(t), other = await testStation(t, { time: at.time }); await at.link(); await other.link(); await other.station.close();
  const next = await again(t, at, directory => fs.copyFile(path.join(other.directory, 'station-key.json'), path.join(directory, 'station-key.json')));
  const view = await next.view(); assert.equal(view.links[0].state, 'off'); assert.equal(view.service.issue, 'storage'); assert.equal((await saved(next)).links[0].on, false);
});

test('a file that can’t be read now is left alone and tried again', async t => {
  quiet(t); const at = await testStation(t); await at.link({ name: 'Kept' });
  for (const name of ['links.json', 'station-key.json']) {
    const file = path.join(at.directory, name), before = await fs.readFile(file, 'utf8'), next = await again(t, at, () => fs.chmod(file, 0));
    const view = await next.view(); assert.equal(view.service.issue, 'storage'); assert.equal(next.relays.length, 0);
    assert.equal((await next.ask('POST', '', { name: 'New', areas: 'all', who: 'link', people: [], ask: false, until: 'off' })).status, 503);
    await next.time.forward(20_000); await fs.chmod(file, 0o600); assert.equal(await fs.readFile(file, 'utf8'), before, 'never written over');
    assert.deepEqual((await fs.readdir(at.directory)).length, 2);
    const back = await next.api('POST', '/check'); assert.deepEqual(names(back), ['Kept']); assert.equal(back.links[0].state, 'on'); assert.equal(back.service.issue, null);
    assert.deepEqual(next.relay.wants, [true]); await next.station.close();
  }
});

test('what was released never comes back, whatever happens in between', async t => {
  quiet(t);
  await t.test('Lumen stops in the middle of it', async t => {
    const at = await testStation(t), link = await at.link(), line = await at.phone('Ruth', link).join(); void at.station.released('release'); await line.next('bye');
    await until('an empty file', async () => !(await saved(at)).links.length); await until('no key', async () => (await fs.readdir(at.directory)).join() === 'links.json');
    const next = await testStation(t, { time: at.time, directory: at.directory }); assert.deepEqual((await next.view()).links, []); assert.notEqual(next.relay.wiring.key.route, route(link));
    assert.equal((await next.view()).service.issue, null);
  });
  await t.test('the links can’t be read', async t => {
    const at = await testStation(t); await at.link(); const file = path.join(at.directory, 'links.json'), next = await again(t, at, () => fs.chmod(file, 0));
    await next.time.during(next.station.released('release'));
    assert.deepEqual((await saved(next)).links, []); const view = await next.api('POST', '/check'); assert.deepEqual(view.links, []); assert.equal(view.service.issue, null); await next.link();
  });
  await t.test('the disk is full', async t => {
    const at = await testStation(t), link = await at.link(), full = t.mock.method(fs, 'open', async () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); });
    await at.time.during(at.station.released('release')); assert.equal((await saved(at)).links.length, 1, 'the old file can’t be replaced');
    const next = await again(t, at), view = await next.view(); assert.deepEqual([view.links[0].state, view.links[0].url, view.service.issue], ['off', '', 'storage'], 'but its addresses are over');
    assert.equal(next.relays.length, 0);
    full.mock.restore(); assert.deepEqual((await next.time.during(next.api('POST', '/new-key'))).links, []); const made = await next.link(); assert.notEqual(route(made), route(link));
    assert.equal((await next.phone('Ruth', made).join()).heard[0].t, 'welcome');
  });
  await t.test('nothing can be written or deleted', async t => {
    const at = await testStation(t), link = await at.link(); await fs.chmod(at.directory, 0o500); t.after(() => fs.chmod(at.directory, 0o700)); await at.time.during(at.station.released('release'));
    const view = await at.view(); assert.deepEqual(view.links, []); assert.equal(view.service.issue, 'storage'); assert.equal(at.relays.length, 1); assert.equal(at.relay.closed, true);
    assert.equal((await at.phone('Ruth', link).connect().then(line => line.gone().then(() => true), () => true)), true, 'nobody gets in the old way'); await fs.chmod(at.directory, 0o700);
    const made = await at.link(); assert.equal((await at.view()).service.issue, null); assert.equal((await at.phone('Ruth', made).join()).heard[0].t, 'welcome');
  });
});

test('phones that have to be allowed again don’t get around it when Lumen starts without internet', async t => {
  const at = await testStation(t), link = await at.link(), ruth = at.phone('Ruth', link), line = await ruth.join(); await at.time.forward(1000);
  at.cloud.askAgainBefore = at.time.day; await at.api('POST', '/check'); assert.equal((await line.next('bye')).reason, 'removed');
  await until('it is saved', async () => (await saved(at)).askAgainBefore === at.cloud.askAgainBefore);
  await at.station.close(); const cloud = new FakeCloud(); cloud.broken.add('pass'); const next = await testStation(t, { time: at.time, directory: at.directory, cloud });
  const back = await next.phone('Ruth', link, ruth.token).hello(); assert.equal((await back.next('wait')).for, 'approval');
});

test('a link that is turned off while nothing can be saved is off, and is saved as soon as that works', async t => {
  const errors = quiet(t), at = await testStation(t), link = await at.link(), line = await at.phone('Ruth', link).join();
  await fs.chmod(at.directory, 0o500); t.after(() => fs.chmod(at.directory, 0o700));
  const off = await at.api('PATCH', `/${link.id}`, { on: false }); assert.equal(off.links[0].state, 'off'); assert.equal(off.service.issue, 'storage');
  assert.equal((await line.next('bye')).reason, 'ended'); assert.equal((await saved(at)).links[0].on, true);
  const made = await at.ask('POST', '', { name: 'New', areas: 'all', who: 'link', people: [], ask: false, until: 'off' }); assert.equal(made.status, 503);
  assert.match((await made.json()).error, /free space/); assert.deepEqual(names(await at.view()), ['Sunday team'], 'an address that would be gone tomorrow is never shown');
  await at.time.forward(30_000); assert.equal((await at.view()).service.issue, 'storage'); const count = errors.mock.callCount();
  assert.equal(count, 1, 'one line in the log, not one for each attempt');
  await fs.chmod(at.directory, 0o700); const { changed } = at.said; await at.time.forward(10_000); await until('it is saved', () => at.said.changed > changed); await settle(20);
  assert.equal((await at.view()).service.issue, null); assert.equal((await saved(at)).links[0].on, false);
  assert.deepEqual((await fs.readdir(at.directory)).sort(), ['links.json', 'station-key.json'], 'nothing half written is left');
});

test('without a place for its key the station starts, and links can be made once there is one', async t => {
  quiet(t); const folder = await testTempDir('lumen-remote-links-'), directory = path.join(folder, 'remote-links'); await fs.writeFile(directory, 'a file where the folder should be');
  const at = await testStation(t, { directory }), view = await at.view(); assert.equal(view.service.issue, 'storage'); assert.deepEqual(view.links, []);
  await fs.rm(directory); await at.link(); assert.equal((await at.view()).service.issue, null); assert.equal((await fs.stat(directory)).mode & 0o777, 0o700);
});

test('one save at a time, and the last one has everything', async t => {
  const time = testTime(t), file = path.join(await testTempDir('lumen-remote-links-'), 'links.json'); let count = 0; const news: boolean[] = [];
  const kept = new SavedFile(file, () => String(count), () => { news.push(kept.failed); });
  const all = Array.from({ length: 50 }, () => { count++; return kept.now(); }); assert.deepEqual(new Set(await Promise.all(all)), new Set([true]));
  assert.equal(await fs.readFile(file, 'utf8'), '50');
  kept.soon(2000); count = 60; await time.forward(1000); assert.equal(await fs.readFile(file, 'utf8'), '50'); kept.soon(500); await time.forward(500); await settle(20);
  assert.equal(await fs.readFile(file, 'utf8'), '60', 'the earlier of the two');
  count = 70; kept.soon(60_000); await kept.close(); assert.equal(await fs.readFile(file, 'utf8'), '70', 'closing saves what waits'); assert.equal(time.left(), 0); assert.deepEqual(news, []);
});

// ── What the store decides ──────────────────────────────────────────────────
async function store(t: Context) {
  const said = { now: new Date(2026, 11, 27, 9).getTime(), plan: true, asked: 0, allowed: true }, directory = path.join(await testTempDir('lumen-remote-links-'), 'remote-links');
  const links = new LinkStore({ directory, now: () => said.now, allowed: () => said.allowed, assertPlan: () => {
    said.asked++; if (!said.plan) throw new ProductionError(402, 'Needs Pro.');
  }, news: () => {} });
  await links.load(); t.after(() => links.close());
  const make = async (input = {}) => { await links.create({ name: 'Team', areas: 'all', who: 'link', people: [], ask: false, until: 'off', ...input }, 'me'); return links.links.at(-1)!; };
  const phone = (link: Awaited<ReturnType<typeof make>>, name: string, letIn: 'operator' | 'code' | 'open' = 'open', email?: string) => links.join(link,
    { hash: digest(name), name, device: '', letIn, email });
  return { links, said, make, phone };
}

test('one rule says who may stay', async t => {
  const { links, said, make, phone } = await store(t), link = await make({ until: 'today' }), open = phone(link, 'open'), asked = phone(link, 'asked', 'operator'),
    code = phone(link, 'code', 'code', 'ruth@example.com');
  const all = () => [open, asked, code].map(known => links.mustGo(link, known));
  assert.deepEqual(all(), [null, null, null]);
  link.who = 'people'; assert.deepEqual(all(), ['removed', null, 'removed']); link.people = ['ruth@example.com']; assert.deepEqual(all(), ['removed', null, null]); link.who = 'link';
  links.remove(link, asked); assert.deepEqual(all(), [null, 'removed', null]);
  links.askAgainBefore = said.now + 1; assert.deepEqual(all(), ['removed', 'removed', 'removed']); links.askAgainBefore = said.now; assert.deepEqual(all(), [null, 'removed', null]);
  said.allowed = false; assert.deepEqual(all(), ['ended', 'ended', 'ended']); said.allowed = true;
  said.now = link.endsAt! - 1; assert.equal(links.over(link), null); said.now++; assert.deepEqual(all(), ['expired', 'expired', 'expired']); link.on = false;
  assert.deepEqual(all(), ['ended', 'ended', 'ended']);
});

test('sixty phones are remembered, a hundred that were removed, for half a year', async t => {
  const { links, said, make, phone } = await store(t), link = await make();
  for (let count = 0; count < 60; count++) { said.now += 1000; phone(link, `p${count}`); }
  links.seen(link, links.phone(link, digest('p0'))!); phone(link, 'one more'); assert.equal(link.phones.length, 60); assert.ok(links.phone(link, digest('p0')), 'it was here a moment ago');
  assert.equal(links.phone(link, digest('p1')), null, 'away for the longest');
  for (let count = 0; count < 120; count++) links.remove(link, phone(link, `r${count}`)); assert.equal(link.removed.length, 100); assert.ok(links.wasRemoved(link, digest('r119')));
  assert.equal(links.wasRemoved(link, digest('r0')), false);
  phone(link, 'r119'); assert.equal(links.wasRemoved(link, digest('r119')), false, 'allowed again');
  said.now += 180 * DAY - 1; const known = link.phones.at(-1)!; assert.ok(links.phone(link, known.hash)); said.now++; assert.equal(links.phone(link, known.hash), null); phone(link, 'later');
  assert.equal(link.phones.length, 1);
});

test('the plan is asked before access gets wider, never before it gets less', async t => {
  const { links, said, make, phone } = await store(t), link = await make({ areas: ['scenes'], until: 'today', who: 'people', people: ['a@b.co', 'c@d.co'] }), start = structuredClone(link);
  const asks = (change: object) => { said.asked = 0; Object.assign(link, structuredClone(start)); links.change(link, change, 'me'); return said.asked === 1; };
  for (const change of [{ areas: ['scenes', 'audio'] }, { areas: 'all' }, { until: 'week' }, { until: 'off' }, { people: ['a@b.co', 'x@y.co'] }, { who: 'link', ask: false },
    { who: 'link', ask: true }]) assert.equal(asks(change), true, JSON.stringify(change));
  for (const change of [{ name: 'New' }, { areas: [] }, { areas: ['scenes'] }, { people: ['a@b.co'] }, { people: [] }, { ask: true }, { on: false }, { on: true }, { on: false, areas: 'all' },
    { until: 'today' }]) assert.equal(asks(change), false, JSON.stringify(change));
  Object.assign(start, { on: false }); assert.equal(asks({ areas: 'all', who: 'link' }), false, 'nobody can use it anyway'); assert.equal(asks({ on: true }), true);
  Object.assign(start, { on: true, who: 'link', people: [], ask: true }); assert.equal(asks({ ask: false }), true); assert.equal(asks({ who: 'people', people: ['a@b.co'] }), false);
  start.ask = false; assert.equal(asks({ ask: true }), false);
  // A change that isn't allowed changes nothing at all.
  said.plan = false; Object.assign(link, structuredClone(start)); phone(link, 'open'); assert.throws(() => links.change(link, { name: 'New', areas: 'all' }, 'me'), { status: 402 });
  assert.equal(link.name, 'Team');
  assert.throws(() => links.change(link, { name: 'New', who: 'people' }, 'me'), { status: 409 }); assert.equal(link.name, 'Team'); assert.equal(link.who, 'link');
  await assert.rejects(make(), { status: 402 }); assert.equal(links.links.length, 1);
  links.replace(link, 'keep'); links.remove(link, link.phones[0]); links.turnOff(); links.delete(link); assert.equal(links.links.length, 0);
});

test('a link ends when it says, and starts again only on purpose', async t => {
  const { links, said, make } = await store(t), link = await make({ until: 'today' }), first = link.endsAt!; assert.ok(first > said.now && first - said.now <= DAY + 6 * 3_600_000);
  said.now += 1000; links.change(link, { name: 'Same end' }, 'me'); links.change(link, { on: false }, 'me'); links.change(link, { on: true }, 'me');
  assert.equal(link.endsAt, first, 'only a time that is over is worked out again');
  said.now = first + DAY; assert.equal(links.state(link), 'expired'); links.change(link, { name: 'Still over' }, 'me'); assert.equal(links.state(link), 'expired');
  links.change(link, { on: true }, 'me'); assert.equal(links.state(link), 'on'); assert.ok(link.endsAt! > said.now);
  links.change(link, { until: 'off' }, 'me'); assert.equal(link.endsAt, null); links.change(link, { until: 'week' }, 'me'); assert.ok(link.endsAt! > said.now + 6 * DAY);
  said.allowed = false; assert.equal(links.state(link), 'off'); const was = link.maker; links.change(link, { on: true }, 'someone else');
  assert.equal(link.maker, 'someone else', 'whoever turns it on answers for it'); assert.equal(was, 'me');
});

test('phones hear about the end of a link for two weeks', async t => {
  const { links, said, make } = await store(t); assert.equal(links.wanted, false);
  const link = await make({ until: 'today' }); assert.equal(links.wanted, true); said.now = link.endsAt!; assert.equal(links.wanted, true); said.now += 14 * DAY - 1; assert.equal(links.wanted, true);
  said.now++; assert.equal(links.wanted, false);
  links.change(link, { on: true }, 'me'); links.change(link, { on: false }, 'me'); said.now += 14 * DAY - 1; assert.equal(links.wanted, true); said.now++; assert.equal(links.wanted, false);
  links.change(link, { on: true, until: 'off' }, 'me'); said.now += 100 * DAY; assert.equal(links.wanted, true); links.delete(link); assert.equal(links.wanted, true); said.now += 14 * DAY;
  assert.equal(links.wanted, false);
  const last = await make(); links.clear(); assert.equal(links.wanted, false); assert.equal(last.on, false);
});

test('twenty links and no more, and every secret is its own', async t => {
  const { links, make } = await store(t); for (let count = 0; count < 20; count++) await make({ name: `Team ${count}` });
  await assert.rejects(make(), { status: 409, message: /20 links/ }); assert.equal(new Set(links.links.map(link => link.secret)).size, 20);
  for (const link of links.links) assert.deepEqual(links.find(link.secret), { link, old: false }); assert.equal(links.find(random(16)), null); assert.equal(links.find(''), null);
  const [link] = links.links, before = link.secret; links.replace(link); assert.deepEqual(links.find(before), { link, old: true });
});

test('an area this version doesn’t know is left out, not a reason to lose the links', async t => {
  const at = await testStation(t); await at.link({ areas: ['scenes', 'lyrics'] });
  const next = await again(t, at, async directory => {
    const file = path.join(directory, 'links.json'), text = JSON.parse(await fs.readFile(file, 'utf8')); text.links[0].areas.push('lights'); text.links[0].later = 1;
    await fs.writeFile(file, JSON.stringify(text));
  });
  assert.deepEqual((await next.view()).links[0].areas, ['scenes', 'lyrics']); assert.equal((await next.view()).service.issue, null);
});

test('only someone who may run the whole station can make a link, and it ends with that', async t => {
  const at = await testStation(t), guest = person(undefined, [['bible', 'author']]); assert.equal((await at.ask('POST', '', {}, guest.cookie)).status, 403);
  const link = await at.link(), line = await at.phone('Ruth', link).join(); at.said.notAllowed.add(at.me.id); await at.time.forward(1000); assert.equal((await line.next('bye')).reason, 'ended');
  assert.equal((await at.view()).links[0].state, 'off');
});
