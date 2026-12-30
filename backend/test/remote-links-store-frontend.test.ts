import test from 'node:test';
import assert from 'node:assert/strict';
import type { RemoteLink, RemoteLinks, RemotePhone, RemoteRequest } from '../../shared/remote-control.js';
import { remoteEndsAt } from '../../shared/remote-control.js';
import { remoteAddress } from '../src/remote/codes.js';
import { ApiError } from '../../frontend/src/lib/api.js';
import { placeCards } from '../../frontend/src/lib/remote/card-place.js';
import { ago, clockTime, endText, shortEnd, worksUntil } from '../../frontend/src/lib/remote/dates.js';
import { requestLinks, type LinksRequest } from '../../frontend/src/lib/remote/links-api.js';
import { createLinksSync, DroppedChange, withChange } from '../../frontend/src/lib/remote/links-sync.js';
import { fingerprintTail, firewallWords, localIssueWords } from '../../frontend/src/lib/remote/local-words.js';
import { readAddresses } from '../../frontend/src/lib/remote/people.js';
import { describeAreas, issueWords, lastUsed, linkSummary, phoneDetail, phonesIn, requestNotes } from '../../frontend/src/lib/remote/words.js';

const DAY = 86_400_000;
const link = (fields: Partial<RemoteLink> = {}): RemoteLink => ({ id: 'a', url: 'https://remote.lumenlive.app/#secret', name: 'Sunday team', areas: ['scenes', 'notes'], who: 'link', people: [], ask: true, until: 'off', state: 'on', endsAt: null, createdAt: 0, usedAt: null, quietUntil: null, phones: [], ...fields });
const phone = (fields: Partial<RemotePhone> = {}): RemotePhone => ({ id: 'p', name: 'Grace', device: 'iPhone', letIn: 'operator', connected: true, network: 'same', areas: [], joinedAt: 0, seenAt: 0, ...fields });
const list = (...links: RemoteLink[]): RemoteLinks => ({ links, requests: [], service: { state: 'on', issue: null }, areas: ['scenes', 'scripture', 'lyrics', 'notes', 'audio'], email: true, direct: { issue: null }, local: null });
const tick = () => new Promise(resolve => setImmediate(resolve));

/** A station that answers when the test says so. */
function desk() {
  const calls: { request: LinksRequest; answer(value: RemoteLinks): Promise<unknown>; fail(error: unknown): Promise<unknown> }[] = [], shown: RemoteLinks[] = [], failed: unknown[] = [];
  const sync = createLinksSync(request => new Promise((resolve, reject) => {
    calls.push({ request, answer: value => { resolve(value); return tick(); }, fail: error => { reject(error); return tick(); } });
    request.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }), value => shown.push(value), error => failed.push(error));
  return { sync, calls, shown, failed, get now() { return shown.at(-1)!.links; }, asked: () => calls.map(({ request }) => `${request.method ?? 'GET'} ${request.path ?? ''}`.trim()) };
}

test('an answer that was asked for earlier never replaces a newer one', async () => {
  const { sync, calls, shown, asked } = desk();
  void sync.act({ path: '/check', method: 'POST' }, true); void sync.refresh();
  await calls[1].answer(list(link({ name: 'New' })));
  await calls[0].answer(list(link({ name: 'Old' })));
  assert.deepEqual(shown.map(value => value.links[0].name), ['New'], 'The late answer is left out');
  assert.deepEqual(asked(), ['POST /check', 'GET', 'GET'], 'What it may have changed is asked once more');
  await calls[2].answer(list(link({ name: 'Newest' })));
  assert.equal(shown.at(-1)!.links[0].name, 'Newest');
});

test('reads go one at a time, and a change goes before them', async () => {
  const { sync, calls, asked, shown, failed } = desk();
  void sync.refresh(); void sync.refresh(); void sync.refresh();
  assert.deepEqual(asked(), ['GET']);
  await calls[0].answer(list(link()));
  assert.deepEqual(asked(), ['GET', 'GET'], 'Asked again once for everything that was said meanwhile');
  const change = sync.change('a', { name: 'Choir' });
  assert.equal(shown.at(-1)!.links[0].name, 'Choir', 'Shown at once');
  await tick(); await calls[2].answer(list(link({ name: 'Choir' }))); await change;
  assert.deepEqual(asked(), ['GET', 'GET', 'PATCH /a', 'GET'], 'The read that it interrupted follows');
  assert.deepEqual(failed, [], 'An interrupted read is no failure');
});

test('choices made while one is being saved go out together, and never undo each other', async () => {
  const station = desk(), { sync, calls } = station;
  void sync.refresh(); await calls[0].answer(list(link()));
  const first = sync.change('a', { areas: ['scenes'] }), second = sync.change('a', { areas: ['scenes', 'lyrics'] }), third = sync.change('a', { ask: false });
  assert.equal(calls.length, 2, 'One change of a link at a time');
  await calls[1].answer(list(link({ areas: ['scenes'] }))); await first;
  assert.deepEqual([station.now[0].areas, station.now[0].ask], [['scenes', 'lyrics'], false], 'The answer to the first doesn’t take the second back');
  await tick();
  assert.deepEqual(calls[2].request, { path: '/a', method: 'PATCH', body: { areas: ['scenes', 'lyrics'], ask: false } });
  await calls[2].answer(list(link({ areas: ['scenes', 'lyrics'], ask: false }))); await Promise.all([second, third]);
  assert.equal(calls.filter(({ request }) => request.method === 'PATCH').length, 2);
});

test('what isn’t accepted goes back, with what was built on it, and other choices still go out', async () => {
  const station = desk(), { sync, calls } = station, sorry = new ApiError('No space.', 503);
  void sync.refresh(); await calls[0].answer(list(link(), link({ id: 'b' })));
  const first = assert.rejects(sync.change('a', { areas: ['notes'] }), sorry);
  const second = sync.change('a', { areas: ['notes', 'lyrics'] }), ask = sync.change('a', { ask: false });
  await calls[1].fail(sorry); await first; await tick();
  const next = calls.find(({ request }) => request.method === 'PATCH' && request !== calls[1].request)!;
  assert.deepEqual(next.request.body, { ask: false }, 'The areas were chosen from ones that were never saved');
  assert.deepEqual([station.now[0].areas, station.now[0].ask], [['scenes', 'notes'], false]);
  await next.answer(list(link({ ask: false }), link({ id: 'b' }))); await Promise.all([second, ask]);

  const alone = assert.rejects(sync.change('b', { name: 'One' }), sorry), dropped = assert.rejects(sync.change('b', { name: 'Two' }), DroppedChange);
  await calls.at(-1)!.fail(sorry); await alone; await dropped;
  assert.equal(station.now[1].name, 'Sunday team', 'It shows what the station has');
});

test('turning a link off waits for no other change, and shows only once the station has done it', async () => {
  const station = desk(), { sync, calls, asked } = station, sorry = new ApiError('No space.', 503);
  void sync.refresh(); await calls[0].answer(list(link()));
  const choice = assert.rejects(sync.change('a', { ask: false }), sorry), off = sync.act({ path: '/a', method: 'PATCH', body: { on: false } });
  assert.deepEqual(asked(), ['GET', 'PATCH /a', 'PATCH /a'], 'Both are on their way');
  assert.deepEqual([station.now[0].ask, station.now[0].state], [false, 'on']);
  await calls[2].answer(list(link({ state: 'off' }))); await off;
  assert.deepEqual([station.now[0].ask, station.now[0].state], [false, 'off']);
  await calls[1].fail(sorry); await choice;
  assert.deepEqual([station.now[0].ask, station.now[0].state], [true, 'off'], 'A choice that failed doesn’t bring it back');
});

test('a look has the list as it is now, also while a change hangs', async () => {
  const { sync, calls, shown, failed } = desk();
  void sync.refresh(); await calls[0].answer(list(link(), link({ id: 'b' })));
  const hanging = sync.change('a', { ask: false }), looking = sync.look();
  await calls[2].answer(list(link(), link({ id: 'b', phones: [phone()] })));
  assert.equal((await looking)!.links[1].phones.length, 1); assert.deepEqual([shown.at(-1)!.links[0].ask, shown.at(-1)!.links[1].phones.length], [false, 1], 'What was chosen stays as it is');
  await calls[1].answer(list(link({ ask: false }), link({ id: 'b' }))); await hanging; await calls[3].answer(list(link({ ask: false }), link({ id: 'b' })));
  const none = sync.look(); await calls.at(-1)!.fail(new ApiError('Busy.', 503)); assert.equal(await none, null, 'It never throws');
  await calls.at(-1)!.fail(new ApiError('Busy.', 503)); assert.equal(failed.length, 1, 'The read after it says what is wrong');
});

test('two links can be changed at the same time, whichever is answered first', async () => {
  const station = desk(), { sync, calls } = station;
  void sync.refresh(); await calls[0].answer(list(link(), link({ id: 'b' })));
  const one = sync.change('a', { ask: false }), two = sync.change('b', { ask: false });
  await calls[2].answer(list(link({ ask: false }), link({ id: 'b', ask: false }))); await two;
  await calls[1].answer(list(link({ ask: false }), link({ id: 'b' }))); await one;
  assert.deepEqual(station.now.map(item => item.ask), [false, false], 'The older answer knows nothing of the second');
  assert.equal(calls.at(-1)!.request.method, undefined, 'The station is asked once more');
  sync.close(); await calls.at(-1)!.answer(list());
  assert.equal(station.now.length, 2, 'Nothing is shown after it was closed');
});

test('a chosen change looks as the station will say it is', () => {
  const now = Date.now();
  assert.equal(withChange(link(), { until: 'today' }, now).endsAt, remoteEndsAt('today', now));
  const again = withChange(link({ until: 'today', endsAt: now - 1, state: 'expired' }), { until: 'week' }, now);
  assert.deepEqual([again.state, again.endsAt, again.until], ['on', remoteEndsAt('week', now), 'week'], 'A new end brings a link back whose time was up');
  assert.deepEqual([withChange(link({ until: 'week', endsAt: now + DAY, state: 'off' }), { ask: false }, now)].map(item => [item.state, item.endsAt]), [['off', now + DAY]], 'Nothing else touches its end');
  assert.deepEqual([withChange(link({ quietUntil: now }), { quiet: false }).quietUntil, 'phones' in withChange(link(), { who: 'people', phones: 'keep' })], [null, true]);
  assert.deepEqual(withChange(link({ phones: [phone()] }), { who: 'people', phones: 'remove' }).phones, [phone()], 'Phones are what the station says');
});

test('an answer that isn’t the list counts as a failure, in words', async t => {
  const answers = (response: () => Promise<Response>) => { t.mock.method(globalThis, 'fetch', response); };
  answers(async () => Response.json({ error: 'This link isn’t there any more.' }, { status: 404 }));
  await assert.rejects(requestLinks({ path: '/x', method: 'DELETE' }), (error: ApiError) => error.status === 404 && error.message === 'This link isn’t there any more.');
  for (const wrong of [new Response('<html>'), Response.json(null), Response.json({ ok: true })]) {
    answers(async () => wrong);
    await assert.rejects(requestLinks(), (error: ApiError) => error instanceof ApiError && /try again/.test(error.message));
  }
  t.mock.method(AbortSignal, 'any', () => { throw Error('An older iPad has none'); });
  t.mock.method(globalThis, 'fetch', (_: string, { signal }: RequestInit) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))));
  await assert.rejects(requestLinks({ timeoutMs: 10 }), (error: ApiError) => error.message === 'Lumen took too long to answer. Please try again.');
  const leaving = new AbortController(), left = requestLinks({ signal: leaving.signal });
  leaving.abort();
  await assert.rejects(left, { name: 'AbortError' }, 'Given up by this window is no failure of the station');
});

test('a pasted list of addresses is read however it was written', () => {
  assert.deepEqual(readAddresses('grace@example.org, daniel@example.org\nRuth Smith <Ruth@Example.org>; miriam@example.org\r\npeter@example.org\tanna@example.org john@example.org'),
    { people: ['grace', 'daniel', 'ruth', 'miriam', 'peter', 'anna', 'john'].map(name => `${name}@example.org`), rest: '' });
  assert.deepEqual(readAddresses('mailto:grace@example.org. grace@example.org "daniel@example.org"'), { people: ['grace@example.org', 'daniel@example.org'], rest: '' }, 'Each once');
  assert.deepEqual(readAddresses('grace@example.org, daniel@, ruth@example'), { people: ['grace@example.org'], rest: 'daniel@, ruth@example' }, 'What looks wrong is kept to be corrected');
  assert.deepEqual(readAddresses('Ruth Smith, grace@example.org'), { people: ['grace@example.org'], rest: 'Ruth Smith' });
  assert.deepEqual(readAddresses('a..b@example.org .a@example.org ab@-example.org'), { people: [], rest: 'a..b@example.org .a@example.org ab@-example.org' }, 'The station would refuse these');
  assert.deepEqual(readAddresses(' ,;\n'), { people: [], rest: '' });
});

test('an address counts here when it counts for the station, or one of them would lose the whole list', () => {
  const long = 'a'.repeat(64);
  for (const address of ['grace@example.org', 'o\'brien+sunday@church.example.co.uk', 'grace\'@example.org', 'a_b-c.d@example.org', `${long}@example.org`, 'grace@example.xn--p1ai', 'grace@1.example.org',
    'grace@example-.org', 'grace@-example.org', 'grace@example.o', 'grace@example.org-', 'grace@example.4', `${long}a@example.org`, `grace@${`${'b'.repeat(63)}.`.repeat(4)}org`, `grace@${'b'.repeat(64)}.org`, '.grace@example.org', 'grace.@example.org', 'gra..ce@example.org', 'grace@example', 'grace'])
    assert.deepEqual(readAddresses(address).people, remoteAddress(address) ? [address] : [], address);
});

test('dates have the weekday, and the night after a service has its own words', () => {
  const evening = new Date(2026, 11, 24, 20, 0).getTime(), end = remoteEndsAt('today', evening)!, sunday = new Date(2027, 0, 3, 4, 0).getTime();
  const four = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).formatToParts(end).filter(part => part.type !== 'dayPeriod').map(part => part.value).join('').trim();
  assert.equal(worksUntil({ endsAt: end, state: 'on' }, evening), `Works until ${four} tomorrow morning.`);
  assert.equal(endText(end, end - 60 * 60_000), `${four} this morning`);
  assert.equal(endText(evening, evening - 60 * 60_000), `${clockTime(evening)} today`);
  const long = new Date(sunday).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  assert.equal(worksUntil({ endsAt: sunday, state: 'on' }, evening), `Works until ${long}, ${clockTime(sunday)}.`);
  assert.equal(worksUntil({ endsAt: evening, state: 'expired' }, sunday), `Ended ${new Date(evening).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}, ${clockTime(evening)}.`);
  assert.match(worksUntil({ endsAt: end, state: 'on' }, end + 1000), /^Works until /, 'Over when the station says so, and not by a clock that may be wrong');
  assert.equal(worksUntil({ endsAt: null, state: 'on' }), 'Works until you turn it off.');
  assert.deepEqual([null, end, evening - 1].map(endsAt => worksUntil({ endsAt, state: 'off' }, evening)), ['It’s off now. When it’s on, it works until you turn it off.', `It’s off now. When it’s on, it works until ${four} tomorrow morning.`, 'It’s off now, and gets a new end when you turn it on.']);
  assert.equal(shortEnd(sunday, evening), `until ${new Date(sunday).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, ${clockTime(sunday)}`);
  assert.equal(shortEnd(end, evening), `until ${clockTime(end)} tomorrow`);
  assert.deepEqual([20_000, 60_000, 3 * 3_600_000, DAY, 22 * DAY, 400 * DAY].map(ms => ago(evening - ms, evening)), ['just now', '1 minute ago', '3 hours ago', '1 day ago', '3 weeks ago', '1 year ago']);
});

test('links, phones and requests are described in few words', () => {
  const now = Date.now(), here = list().areas;
  assert.equal(phonesIn([link({ phones: [phone(), phone({ id: 'q' })] }), link({ id: 'b', phones: [phone(), phone({ id: 'r', connected: false })] })]), 2, 'One phone that uses two links is one phone');
  assert.equal(describeAreas('all', here), 'Everything');
  assert.equal(describeAreas(['scenes', 'scripture', 'lyrics', 'notes'], here), 'Everything except Main audio');
  assert.equal(describeAreas(['scenes', 'lyrics'], here), 'Scenes, Lyrics');
  assert.equal(describeAreas(['scenes', 'scripture'], ['scenes', 'scripture', 'audio']), 'Scenes, Scripture', 'Few enough to name');
  assert.deepEqual([link(), link({ state: 'off' }), link({ state: 'expired', endsAt: 0 })].map(item => linkSummary(item, here)), ['Scenes, Notes · no end date', 'Scenes, Notes · off', 'Scenes, Notes · time is up']);
  assert.deepEqual([link({ usedAt: now - 22 * DAY }), link({ createdAt: now }), link({ createdAt: now - DAY }), link({ usedAt: now, phones: [phone()] })].map(item => lastUsed(item, now)), ['Last used 3 weeks ago', '', 'Not used yet', '']);
  assert.deepEqual([phone({ areas: ['scripture'] }), phone({ network: 'internet' }), phone({ network: null }), phone({ connected: false, network: null, seenAt: now - 6 * DAY })].map(item => phoneDetail(item, now)),
    ['iPhone · Scripture · same network', 'iPhone · over the internet', 'iPhone', 'iPhone · last here 6 days ago']);
  const request: RemoteRequest = { id: 'r', linkId: 'a', link: 'Sunday team', name: 'Ruth', device: 'Pixel', number: 42, askedAt: now };
  assert.deepEqual(requestNotes(request), []);
  assert.deepEqual(requestNotes({ ...request, email: 'ruth@example.org', listed: false, twin: true }), ['ruth@example.org isn’t on your list.', 'Another phone uses the name Ruth. Check that this one shows 42.']);
});

test('every problem has a title, a sentence and only an action that helps', () => {
  for (const words of Object.values(issueWords)) assert(words.title && /[.]$/.test(words.message) && /[.]$/.test(words.code));
  assert.deepEqual(Object.entries(issueWords).map(([issue, words]) => [issue, words.action?.id]), [['internet', 'local'], ['service', 'local'], ['plan', 'plan'], ['activation', 'activation'], ['storage', 'start-again'], ['update', undefined], ['other-computer', 'start-again']]);
  for (const platform of ['MacIntel', 'Win32', 'Linux x86_64']) {
    for (const issue of ['not-set-up', 'no-network', 'address-changed', 'expired', 'replaced', 'damaged', 'port-busy', 'port-reserved'] as const) assert(localIssueWords(issue, platform).message);
    assert(firewallWords(platform).ask && firewallWords(platform).blocked);
  }
  assert.match(firewallWords('Win32').ask, /tick Private and Public networks, then choose Allow access/);
  assert.doesNotMatch(firewallWords('MacIntel').blocked, /Windows/);
  assert.equal(fingerprintTail('A1:B2:C3:D4:E5:F6:07:18'), 'E5:F6:07:18');
});

test('cards stay off what has to stay free', () => {
  const place = (free: [number, number][], heights: number[], all = heights.length, to = 880) => { const { at, count } = placeCards({ from: 80, to, free: free.map(([top, bottom]) => ({ top, bottom })), heights, all, more: 34 }); return [at, count]; };
  assert.deepEqual(place([], [110, 110, 110]), [80, 3]);
  assert.deepEqual(place([[330, 366]], [110, 110]), [80, 2], 'As many as end above it');
  assert.deepEqual(place([[330, 366]], [110, 110, 110]), [80, 1], 'With room for the line about the others');
  assert.deepEqual(place([[104, 136]], [110, 110, 110], 5), [144, 3], 'Below it when there is no room above');
  assert.deepEqual(place([[724, 764], [104, 136], [330, 366]], [170]), [144, 1], 'Between two of them, in whatever order they come');
  assert.deepEqual(place([[104, 366]], [110, 110, 110], 3, 400), [80, 1], 'One is asked about in the smallest window too');
  assert.deepEqual(placeCards({ from: 80, to: 400, free: [{ top: 104, bottom: 366 }], heights: [110], all: 1, more: 34, least: 0 }), { at: 80, count: 0 }, 'Or none, while another card can’t wait');
  const together = (free: [number, number][], heights: number[], to = 880) => { const { at, count } = placeCards({ from: 80, to, free: free.map(([top, bottom]) => ({ top, bottom })), heights, all: heights.length, more: 34, together: true }); return [at, count]; };
  assert.deepEqual(together([[200, 236]], [90]), [80, 1]); assert.deepEqual(together([[200, 236]], [90, 90]), [244, 2], 'Where all of them have room');
  assert.deepEqual(together([[200, 236], [500, 540]], [90, 90, 90]), [548, 3]); assert.deepEqual(together([[200, 236], [500, 540]], [90, 90, 90], 700), [244, 2], 'Or most of them');
});
