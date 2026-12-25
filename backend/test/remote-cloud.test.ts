import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { inspect } from 'node:util';
import type { AddressInfo } from 'node:net';
import { createPublicKey, randomUUID, verify } from 'node:crypto';
import { testTempDir } from '../../scripts/test-temp.mjs';
import type { RemoteCloudError, RemoteCloudRequest } from '../src/remote/cloud.js';

// Backend code settles on its data folder when it is imported. Nothing here writes, but never risk a real one.
process.env.LUMEN_DATA_DIR ??= await testTempDir('lumen-remote-cloud-');
const { createRemoteCloud } = await import('../src/remote/cloud.js');
const { ProductionError } = await import('../src/production-store.js');
const { createInternetFetch } = await import('../src/internet-fetch.js');
const { createRemoteHandler } = await import('../../supabase/functions/lumen-remote/handler.ts');

const MINUTE = 60_000, HOUR = 60 * MINUTE, SUNDAY = Date.parse('2026-12-27T08:00:00Z');
const route = 'kD3vX0aLq9ZsT1uWb7Yc2A', other = 'Zz3vX0aLq9ZsT1uWb7Yc2Q';
const PAUSED = 'Remote links are paused for now. Please try again later.';
/** What the request made by distribution-access.ts rejects with: a status when the cloud said no. */
const no = (status: number, message = '') => Object.assign(new Error(message), { status });

/** The cloud with a clock of its own, and a church computer whose clock can be wrong and be put right. */
function world(wrong = 0) {
  let clock = SUNDAY, made = 0;
  const asked: string[] = [], extra: Record<string, unknown> = { email: false };
  const state = { problem: null as Error | null, hold: null as Promise<void> | null, wrong };
  const cloud = createRemoteCloud({ now: () => clock + state.wrong, clock: () => clock - SUNDAY, request: async (action, body, signal) => {
    assert.equal(action, 'pass'); assert.deepEqual(Object.keys(body), ['route']); assert.equal(signal.aborted, false);
    asked.push(String(body.route));
    await state.hold;
    if (state.problem) throw state.problem;
    const iat = Math.floor(clock / 1000), claims = Buffer.from(JSON.stringify({ v: 1, route: body.route, iat, exp: iat + 6 * 3600 })).toString('base64url');
    return { pass: `${claims}.signature-${++made}`, expiresAt: (iat + 6 * 3600) * 1000, ...extra };
  } });
  return { cloud, asked, extra, state, later: (ms: number) => { clock += ms; }, now: () => clock + state.wrong };
}
/** Every failure is a plain sentence for a person, with a reason the dialog knows. */
async function fails(promise: Promise<unknown>) {
  const error = await promise.then(() => assert.fail('should have failed'), e => e) as RemoteCloudError;
  assert(error instanceof ProductionError); assert.match(error.message, /^[^@{}<>]{10,200}\.$/);
  return error;
}

test('a pass is used again for an hour and a half', async () => {
  const { cloud, asked, later, now } = world(), first = await cloud.pass(route);
  assert.deepEqual(first, { pass: first.pass, expiresAt: now() + 6 * HOUR, email: false });
  later(1.5 * HOUR - 1); assert.equal(await cloud.pass(route), first); assert.equal(asked.length, 1, 'reconnects cost nothing');
  later(1); const next = await cloud.pass(route);
  assert.equal(asked.length, 2); assert.notEqual(next.pass, first.pass); assert.equal(next.expiresAt, now() + 6 * HOUR);
});
test('whenever the cloud goes down, a morning of services is left', async () => {
  // index.ts asks every ten minutes for as long as phones may come. The relay's connection ends with the pass it has.
  for (let age = 0; age <= 12 * HOUR; age += 40 * MINUTE) {
    const { cloud, state, later } = world(); for (let at = 0; at < age; at += 10 * MINUTE) { await cloud.pass(route); later(10 * MINUTE); }
    await cloud.pass(route); state.problem = no(503, 'Remote links are temporarily unavailable. Please try again.');
    let left = 0; while (await cloud.pass(route).catch(() => null)) { later(10 * MINUTE); left += 10 * MINUTE; }
    assert(left > 4 * HOUR, `only ${left / HOUR} hours, ${age / HOUR} hours after the start`);
  }
});
test('callers at the same moment share one request, also when it fails', async () => {
  const { cloud, asked, state } = world(); let go = () => {}; state.hold = new Promise(done => { go = done; });
  const callers = [cloud.pass(route), cloud.pass(route), cloud.pass(route)]; go();
  assert.equal(new Set(await Promise.all(callers)).size, 1); assert.equal(asked.length, 1);
  const down = world(); down.state.problem = no(503, PAUSED);
  assert.deepEqual((await Promise.allSettled([down.cloud.pass(route), down.cloud.pass(route)])).map(x => x.status), ['rejected', 'rejected']);
  assert.equal(down.asked.length, 1);
  down.state.problem = null; down.later(2000); await down.cloud.pass(route); assert.equal(down.asked.length, 2, 'and the next one tries again');
});
test('a new address gets its own pass, and a late answer for the old one changes nothing', async () => {
  const { cloud, asked, state } = world(); let go = () => {}; state.hold = new Promise(done => { go = done; });
  const old = cloud.pass(route); state.hold = null;
  const fresh = await cloud.pass(other); go(); await old;
  assert.equal(await cloud.pass(other), fresh); assert.deepEqual(asked, [route, other]);
});
for (const hours of [-9600, -7, 7]) test(`a computer clock that is ${Math.abs(hours)} hours ${hours < 0 ? 'behind' : 'ahead'} doesn’t matter`, async () => {
  const { cloud, asked, extra, later, now } = world(hours * HOUR); extra.askAgainBefore = SUNDAY - 2 * HOUR;
  const pass = await cloud.pass(route);
  assert.equal(pass.expiresAt, now() + 6 * HOUR); assert.equal(pass.askAgainBefore, now() - 2 * HOUR, 'in this computer’s time, like the visits it is compared with');
  later(HOUR); await cloud.pass(route); assert.equal(asked.length, 1);
  later(HOUR); await cloud.pass(route); assert.equal(asked.length, 2);
});
test('a clock that is set back asks again instead of trusting an old end', async () => {
  const { cloud, asked, later } = world(); await cloud.pass(route); later(-1000); await cloud.pass(route); assert.equal(asked.length, 2);
});
test('a clock that is put back in the middle of a pass doesn’t hide its end', async () => {
  // The computer was an hour ahead, and is put right after eighty minutes. By its new time the pass seems young again.
  const { cloud, asked, state, later, now } = world(HOUR), first = await cloud.pass(route);
  later(80 * MINUTE); assert.equal(await cloud.pass(route), first); state.wrong = 0;
  const next = await cloud.pass(route); assert.notEqual(next.pass, first.pass); assert.equal(next.expiresAt, now() + 6 * HOUR); assert.equal(asked.length, 2);
  // Clocks are put right by a little all the time, and that costs nothing.
  for (let i = 0; i < 80; i++) { later(MINUTE); state.wrong -= 50; assert.equal(await cloud.pass(route), next); }
  assert.equal(asked.length, 2);
});
test('while the cloud is down the old pass goes on until it ends, and the cloud is asked once a minute', async () => {
  for (const [problem, issue] of [[no(503, PAUSED), 'service'], [no(429, 'Please wait.'), 'service'], [no(404), 'service'], [new TypeError('fetch failed'), 'internet']] as const) {
    const { cloud, asked, state, later } = world(), first = await cloud.pass(route);
    later(5 * HOUR); state.problem = problem;
    for (let i = 0; i < 5; i++) assert.equal(await cloud.pass(route), first);
    assert.equal(asked.length, 2);
    later(MINUTE); assert.equal(await cloud.pass(route), first); assert.equal(asked.length, 3);
    later(59 * MINUTE); assert.equal((await fails(cloud.pass(route))).issue, issue, 'its time is over'); assert.equal(asked.length, 4);
    state.problem = null; later(issue === 'internet' ? 0 : 2000); assert.notEqual((await cloud.pass(route)).pass, first.pass, 'and it is back within moments');
  }
});
test('an answer that comes after the old pass ended doesn’t bring it back', async () => {
  const { cloud, state, later } = world(); await cloud.pass(route); later(6 * HOUR - 1000);
  let go = () => {}; state.hold = new Promise(done => { go = done; }); state.problem = no(503, PAUSED);
  const late = cloud.pass(route); later(2000); go(); await fails(late);
});
test('a computer that was turned down loses its pass at once', async () => {
  for (const status of [401, 403]) {
    const { cloud, asked, state, later } = world(); await cloud.pass(route); later(5 * HOUR);
    state.problem = no(status, 'This computer activation is no longer valid. Sign in to continue.');
    const error = await fails(cloud.pass(route));
    assert.deepEqual([error.status, error.issue, error.message], [status, 'activation', 'This computer activation is no longer valid. Sign in to continue.']);
    later(2000); state.problem = null; await cloud.pass(route); assert.equal(asked.length, 3, 'asked again soon, in case it was put right');
  }
});
test('a refusal without Lumen’s own words says nothing about this computer', async () => {
  // A web filter, or a gateway that a wrong setting made close the door. The last one is what distribution-access.ts says then.
  // Whoever is sent to activate again may release the computer, and that ends every link for good.
  for (const status of [401, 403, 409]) for (const words of ['', 'Remote links are temporarily unavailable. Please try again.']) {
    const { cloud, state, later } = world(), first = await cloud.pass(route); later(5 * HOUR); state.problem = no(status, words);
    assert.equal(await cloud.pass(route), first, 'the old pass goes on'); later(HOUR);
    const error = await fails(cloud.pass(route)); assert.deepEqual([error.status, error.issue], [status, 'service']);
    const mailer = createRemoteCloud({ request: async () => { throw no(status, words); } }); assert.equal((await fails(mailer.emailCode({ address: 'ama@example.com', code: '482913' }))).issue, 'service');
  }
});
test('an address that another computer has can only be made new', async () => {
  const { cloud, asked, state } = world(), words = 'Another computer uses these links. Make new ones on this computer.'; state.problem = no(409, words);
  const error = await fails(cloud.pass(route)); assert.deepEqual([error.status, error.issue, error.message], [409, 'other-computer', words]);
  state.problem = null; assert.equal((await cloud.pass(other)).email, false, 'and the new one gets its pass at once'); assert.deepEqual(asked, [route, other]);
});
test('a pass the relay turns down is replaced, but not over and over', async () => {
  const { cloud, asked, state, later } = world(), first = await cloud.pass(route);
  for (let i = 0; i < 50; i++) { assert.equal(await cloud.pass(route, first.pass), first); later(17_000); }
  assert.equal(asked.length, 1, 'a relay that refuses everyone must not use up a church’s passes');
  later(MINUTE); const second = await cloud.pass(route, first.pass); assert.notEqual(second.pass, first.pass); assert.equal(asked.length, 2);
  later(HOUR); assert.equal(await cloud.pass(route, first.pass), second, 'an old refusal says nothing about the new pass');
  state.problem = no(503, PAUSED); await fails(cloud.pass(route, second.pass));
  state.problem = null; later(2000); assert.notEqual((await cloud.pass(route)).pass, second.pass, 'and it isn’t given again');
});
test('a pass turned down while the cloud is left alone is asked for again at once', async () => {
  const { cloud, asked, state, later } = world(), first = await cloud.pass(route);
  later(5 * HOUR); state.problem = no(503, PAUSED); assert.equal(await cloud.pass(route), first); state.problem = null;
  assert.equal(await cloud.pass(route), first); assert.equal(asked.length, 2);
  assert.notEqual((await cloud.pass(route, first.pass)).pass, first.pass); assert.equal(asked.length, 3);
});
test('a cloud that keeps saying no is asked less and less, down to once a minute', async () => {
  const { cloud, asked, state, later, now } = world(), start = now(), at: number[] = [];
  state.problem = no(503, PAUSED);
  // What the relay does all night on a computer that isn't let in, only more often.
  for (let second = 0; second < 300; second++) { const before = asked.length; assert.equal((await fails(cloud.pass(route))).message, PAUSED); if (asked.length > before) at.push((now() - start) / 1000); later(1000); }
  assert.deepEqual(at, [0, 2, 6, 14, 30, 62, 122, 182, 242]);
  state.problem = null; later(2000); const { pass } = await cloud.pass(route); assert.equal((await cloud.pass(route)).pass, pass);
  // After a yes it starts from the beginning.
  state.problem = no(403); later(6 * HOUR); await fails(cloud.pass(route)); state.problem = null; later(2000); await cloud.pass(route);
  // A clock that is set back in a pause doesn't make it longer.
  state.problem = no(503); later(6 * HOUR); await fails(cloud.pass(route)); state.problem = null; later(-HOUR); await cloud.pass(route);
});
test('a cloud that says no for weeks is asked a few times an hour', async () => {
  // Every station does this at once when passes are switched off, and every try is paid for.
  const { cloud, asked, state, later } = world(); state.problem = no(503, PAUSED);
  const day = async () => { const before = asked.length; for (let at = 0; at < 24 * HOUR; at += 20_000) { await fails(cloud.pass(route)); later(20_000); } return asked.length - before; };
  const first = await day(), second = await day(); assert(first <= 24 * 12 + 60, `${first} on the first day`); assert(second <= 24 * 12, `${second} on the second`);
  // And it still notices within minutes that it was put right.
  state.problem = null; let waited = 0; while (!await cloud.pass(route).catch(() => null)) { later(20_000); waited += 20_000; } assert(waited <= 5 * MINUTE, `${waited} ms`);
  // A clock that is put back in such a long pause doesn't make it longer.
  state.problem = no(503, PAUSED); later(6 * HOUR); await day(); await fails(cloud.pass(route)); state.problem = null; state.wrong = -HOUR; await cloud.pass(route);
});
test('without internet every try counts, because it can be back any moment', async () => {
  const { cloud, asked, state, later } = world(); state.problem = new TypeError('fetch failed');
  for (let i = 0; i < 20; i++) assert.equal((await fails(cloud.pass(route))).issue, 'internet');
  assert.equal(asked.length, 20);
  // Also right after a pause for another reason, with a clock that goes back a little.
  state.problem = no(503, PAUSED); await fails(cloud.pass(route)); state.problem = new TypeError('fetch failed'); later(2000); await fails(cloud.pass(route)); later(-500);
  assert.equal((await fails(cloud.pass(route))).issue, 'internet'); state.problem = null; await cloud.pass(route); assert.equal(asked.length, 24);
});
test('while the old pass still works, nobody waits for a slow cloud', async t => {
  const { cloud, asked, state, later } = world(), first = await cloud.pass(route); later(5 * HOUR);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let go = () => {}; state.hold = new Promise(done => { go = done; });
  const soon = <T>(promise: Promise<T>) => Promise.race([promise, new Promise<string>(done => setImmediate(done, 'still waiting'))]);
  const caller = cloud.pass(route); assert.equal(await soon(caller), 'still waiting', 'a moment is fine: most answers take less');
  t.mock.timers.tick(3000); assert.equal(await soon(caller), first);
  // The request goes on, and whoever asks after its answer gets the new pass.
  go(); state.hold = null; await new Promise(setImmediate); const next = await cloud.pass(route); assert.notEqual(next.pass, first.pass); assert.equal(asked.length, 2);
  // Never one that ended meanwhile, and without an old one there is nothing else to give.
  later(6 * HOUR - 1000); state.hold = new Promise(done => { go = done; });
  const late = cloud.pass(route); later(2000); t.mock.timers.tick(3000); assert.equal(await soon(late), 'still waiting'); go(); assert.notEqual((await late).pass, next.pass);
  later(7 * HOUR); state.hold = new Promise(done => { go = done; });
  const none = cloud.pass(route); t.mock.timers.tick(10_000); assert.equal(await soon(none), 'still waiting'); go(); await none;
});
test('a cloud without the function says that links aren’t available yet', async () => {
  const cloud = createRemoteCloud({ request: async () => { throw no(404, 'Requested function was not found'); } });
  for (const promise of [cloud.pass(route), cloud.emailCode({ address: 'ama@example.com', code: '482913' })]) {
    const error = await fails(promise); assert.deepEqual([error.status, error.issue], [503, 'service']); assert.match(error.message, /aren’t available yet/);
  }
});
test('no way out is the internet, no answer is Lumen’s cloud', async t => {
  const server = http.createServer(() => {}); await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, limits: number[] = [], timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { limits.push(ms); return timeout(50); });
  const both = (reach: (signal: AbortSignal) => Promise<unknown>) => {
    const cloud = createRemoteCloud({ request: (_action, _body, signal) => reach(signal) });
    return Promise.all([fails(cloud.pass(route)), fails(cloud.emailCode({ address: 'ama@example.com', code: '482913' }))]);
  };
  for (const error of await both(signal => fetch(address, { signal }))) { assert.deepEqual([error.status, error.issue], [503, 'service']); assert.doesNotMatch(error.message, /internet/); }
  assert.deepEqual(limits, [15_000, 30_000]);
  const lost = createInternetFetch({ lookup: () => new Promise(() => {}) }), unknown = await both(signal => lost('https://service.example', { signal }));
  server.closeAllConnections(); await new Promise(done => server.close(done));
  for (const error of [...unknown, ...await both(signal => fetch(address, { signal }))]) { assert.deepEqual([error.status, error.issue], [503, 'internet']); assert.match(error.message, /internet connection/); }
});
test('an answer that isn’t a pass for this address is never used', async () => {
  const claims = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url'), good = { v: 1, route, iat: 1, exp: 2 };
  const cloud = (answer: unknown) => createRemoteCloud({ request: async () => answer });
  for (const answer of [undefined, null, 'x', {}, { pass: 1 }, { pass: '' }, { pass: 'x' }, { pass: 'x.y' }, { pass: `${claims(good)}` }, { pass: `${claims(good)}.a.b` }, { pass: `${claims(good)}.a\r\nX: y` }, { pass: `${claims(good)}.${'a'.repeat(1000)}` },
    { pass: `${claims({ ...good, route: other })}.a` }, { pass: `${claims({ ...good, exp: 1 })}.a` }, { pass: `${claims({ ...good, iat: undefined })}.a` }, { pass: `${claims(null)}.a` }]) {
    const error = await fails(cloud(answer).pass(route)); assert.deepEqual([error.status, error.issue], [503, 'service'], inspect(answer));
  }
  const { pass, expiresAt, ...rest } = await cloud({ pass: `${claims(good)}.a`, email: 'yes', askAgainBefore: 'now' }).pass(route); assert.deepEqual(rest, { email: false });
});

test('a code goes out with the address, and nothing about the link', async () => {
  const sent: any[] = [];
  const cloud = createRemoteCloud({ request: async (action, body, signal) => { sent.push(body); assert.equal(action, 'email-code'); assert(signal instanceof AbortSignal); return { sent: true }; } });
  for (let i = 0; i < 2; i++) assert.equal(await cloud.emailCode({ address: 'ama@example.com', code: '482913' }), undefined);
  for (const body of sent) { assert.deepEqual(body, { to: 'ama@example.com', code: '482913', requestId: body.requestId }); assert.match(body.requestId, /^[0-9a-f-]{36}$/); }
  assert.notEqual(sent[0].requestId, sent[1].requestId, 'another code is another email');
  for (const answer of [undefined, null, {}, { sent: 'true' }]) assert.equal((await fails(createRemoteCloud({ request: async () => answer }).emailCode({ address: 'ama@example.com', code: '482913' }))).status, 503);
});
test('no error carries an address, a code or a pass, whatever the cloud or the network says', async () => {
  const address = 'ama@example.com', code = '482913', pass = `${Buffer.from('{"v":1}').toString('base64url')}${'x'.repeat(30)}.${'y'.repeat(86)}`;
  const { cloud, asked, state, later } = world(); await cloud.pass(route); later(6 * HOUR);
  const mailer = createRemoteCloud({ request: async () => { throw state.problem; } });
  for (const words of [`Could not email ${address}`, `Code ${code} failed`, `Bearer ${pass}`, `For ${route}`, `x${' long'.repeat(60)}`, '', undefined, { address }, null]) for (const status of [undefined, 'none', 400, 403, 429, 500, 200, 0, NaN]) {
    state.problem = Object.assign(new Error(typeof words === 'string' ? words : '', { cause: { address, pass, code } }), { status, body: { address, pass } }, words === undefined || typeof words === 'string' ? {} : { message: words });
    later(5 * MINUTE); const before = asked.length, refused = await fails(cloud.pass(route)); assert.equal(asked.length, before + 1);
    for (const error of [refused, await fails(mailer.emailCode({ address, code }))]) {
      const everything = inspect(error, { depth: 9, showHidden: true }); for (const secret of [address, code, pass, route]) assert(!everything.includes(secret), everything);
      assert(error.status >= 400 && error.status < 600); assert(['internet', 'service', 'activation'].includes(error.issue));
    }
  }
  for (const thrown of [undefined, null, 'fetch failed', 7]) assert.equal((await fails(createRemoteCloud({ request: async () => { throw thrown; } }).pass(route))).issue, 'internet');
});

test('with the real function: a signed pass, a code in the mail, and refusals in Lumen’s own words', async () => {
  const deviceId = randomUUID(), secret = 'c'.repeat(64), mails: any[] = []; let key: string | undefined, refusal: object | null = null, deployed = true;
  const handler = createRemoteHandler({
    passKey: async (offered?: string) => key ??= offered, passAccess: async () => refusal ?? { available: true, email: true }, emailAccess: async () => refusal ?? { available: true, church: 'Grace Chapel', from: 'remote@notify.example' },
    emailKey: async () => 're_key', fetch: async (_url: any, init: any) => { mails.push(JSON.parse(init.body)); return Response.json({ id: '1' }); },
  });
  // Like remoteRequest in distribution-access.ts.
  const request: RemoteCloudRequest = async (action, body, signal) => {
    const sent = new Request(`https://service.example/functions/v1/lumen-remote/${action}`, { method: 'POST', body: JSON.stringify({ ...body, deviceId, secret }), signal });
    const response = deployed ? await handler(sent) : Response.json({ code: 'NOT_FOUND', message: 'Requested function was not found' }, { status: 404 });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw no(response.status, typeof result.error === 'string' ? result.error : '');
    return result;
  };
  const cloud = createRemoteCloud({ request }), given = await cloud.pass(route);
  const { publicKeys } = await (await handler(new Request('https://service.example/functions/v1/lumen-remote/key'))).json();
  const [payload, signature] = given.pass.split('.'), said = JSON.parse(Buffer.from(payload, 'base64url').toString());
  assert(verify(null, Buffer.from(payload), createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKeys[0] }, format: 'jwk' }), Buffer.from(signature, 'base64url')));
  assert.equal(said.route, route); assert(Math.abs(said.exp * 1000 - given.expiresAt) < 2000); assert.equal(given.email, true);
  await cloud.emailCode({ address: 'ama@example.com', code: '482913' });
  assert.deepEqual(mails[0].to, ['ama@example.com']); assert.match(mails[0].text, /482913/);

  refusal = { status: 429, error: 'Too many codes were emailed. Please wait, or let the phone in at the computer.' };
  const full = await fails(cloud.emailCode({ address: 'ama@example.com', code: '482913' }));
  assert.deepEqual([full.status, full.issue, full.message], [429, 'service', 'Too many codes were emailed. Please wait, or let the phone in at the computer.']);
  assert.match((await fails(cloud.emailCode({ address: 'not an address', code: '482913' }))).message, /^Check the email address\.$/);
  refusal = { status: 403, error: 'This computer activation is no longer valid. Sign in to continue.' };
  assert.equal((await fails(cloud.pass(other))).issue, 'activation');
  deployed = false; assert.match((await fails(cloud.pass(route))).message, /aren’t available yet/);
});
