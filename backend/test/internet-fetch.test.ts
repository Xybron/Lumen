import test from 'node:test';
import assert from 'node:assert/strict';
import { createInternetFetch, InternetUnavailableError } from '../src/internet-fetch.js';
import { ConnectivityMonitor } from '../src/connectivity.js';
import { STATION_UNREACHABLE, StationUnreachableError, withStationErrors } from '../../frontend/src/lib/station-fetch';

// AbortSignal.timeout does not keep the event loop alive; a caller's own timer does.
function deadline(ms: number) {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error('Deadline')), ms);
  return controller.signal;
}

// A lookup on a network whose internet is down: it never answers until released.
function hangingLookup() {
  const calls: string[] = [];
  const releases: Array<() => void> = [];
  const lookup = (hostname: string) => { calls.push(hostname); return new Promise<void>(resolve => { releases.push(resolve); }); };
  return { calls, lookup, release: () => releases.splice(0).forEach(resolve => resolve()) };
}

test('a hanging lookup is shared, never repeated, and each caller gives up at its own deadline', async () => {
  const dns = hangingLookup();
  const fetched: string[] = [];
  const internetFetch = createInternetFetch({ lookup: dns.lookup, fetch: async url => { fetched.push(String(url)); return new Response(null, { status: 204 }); } });
  const started = Date.now();
  await Promise.all(['a', 'b', 'c'].map(path => assert.rejects(internetFetch(`https://cloud.example/${path}`, { signal: deadline(25) }), InternetUnavailableError)));
  assert.ok(Date.now() - started < 1000, 'callers stop waiting at their own deadline');
  await assert.rejects(internetFetch('https://cloud.example/again', { signal: deadline(10) }), InternetUnavailableError);
  assert.deepEqual(dns.calls, ['cloud.example'], 'one outstanding lookup per host, however many callers');
  assert.equal(internetFetch.outstanding(), 1);
  assert.deepEqual(fetched, []);

  dns.release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(internetFetch.outstanding(), 0);
  const fresh = internetFetch('https://cloud.example/back', { signal: deadline(1000) });
  dns.release();
  assert.equal((await fresh).status, 204);
  assert.deepEqual(dns.calls, ['cloud.example', 'cloud.example'], 'a settled lookup is not reused');
  assert.deepEqual(fetched, ['https://cloud.example/back']);
});

test('a failed lookup never reaches fetch, and addresses or localhost skip the lookup', async () => {
  const lookups: string[] = [];
  const fetched: string[] = [];
  const internetFetch = createInternetFetch({
    lookup: async hostname => { lookups.push(hostname); throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }); },
    fetch: async url => { fetched.push(String(url)); return new Response('ok'); },
  });
  const failure = await internetFetch('https://cloud.example/x').catch(error => error);
  assert.ok(failure instanceof InternetUnavailableError && failure instanceof TypeError);
  assert.equal((failure.cause as { code?: string }).code, 'ENOTFOUND');
  for (const url of ['http://127.0.0.1:1/a', 'http://[::1]:1/b', 'http://localhost:1/c']) await internetFetch(url);
  assert.deepEqual(lookups, ['cloud.example']);
  assert.equal(fetched.length, 3);
});

test('internet checks on a network without internet never stack lookups that starve the station', async () => {
  const dns = hangingLookup();
  let now = 0;
  const monitor = new ConnectivityMonitor({ now: () => now, timeoutMs: 20, fetch: createInternetFetch({ lookup: dns.lookup, fetch: async () => { throw new Error('unreachable'); } }) });
  for (let check = 0; check < 6; check++) {
    assert.equal((await monitor.check()).state, 'offline');
    now += 20_000;
  }
  // Two probe hosts: two lookups in total, not two more on every 20-second check.
  assert.equal(dns.calls.length, 2);
  monitor.close();
  dns.release();
});

test('a station request that gets no answer explains itself instead of "Failed to fetch"', async () => {
  const origin = 'http://127.0.0.1:43117';
  const failing = (error: unknown) => withStationErrors(async () => { throw error; }, origin, 0);
  const unreachable = await failing(new TypeError('Failed to fetch'))('/api/studio/engine/start', { method: 'POST' }).catch(error => error);
  assert.ok(unreachable instanceof StationUnreachableError && unreachable instanceof TypeError);
  assert.equal(unreachable.message, STATION_UNREACHABLE);
  assert.equal((unreachable.cause as Error).message, 'Failed to fetch');
  for (const input of [`${origin}/api/connectivity`, new URL('/api/connectivity', origin), new Request(`${origin}/api/connectivity`)]) {
    assert.ok(await failing(new TypeError('Load failed'))(input).catch(error => error) instanceof StationUnreachableError);
  }
  // Other services, cancellations and invalid requests keep their own errors.
  const remote = new TypeError('Failed to fetch');
  assert.equal(await failing(remote)('https://cloud.example/api').catch(error => error), remote);
  const aborted = new DOMException('The operation was aborted.', 'AbortError');
  assert.equal(await failing(aborted)('/api/connectivity').catch(error => error), aborted);
  const invalid = new TypeError('Request with GET/HEAD method cannot have body.');
  assert.equal(await failing(invalid)('/api/connectivity').catch(error => error), invalid);
  const ok = await withStationErrors(async () => new Response('fine'), origin)('/api/connectivity');
  assert.equal(await ok.text(), 'fine');
});

test('a read cut off by a network change is repeated once; an action is never sent twice', async () => {
  const origin = 'http://127.0.0.1:43117';
  const sent: string[] = [];
  let failures = 0;
  const flaky = withStationErrors(async (input, init) => {
    sent.push(`${init?.method ?? 'GET'} ${String(input)}`);
    if (failures-- > 0) throw new TypeError('Failed to fetch');
    return new Response('ok');
  }, origin, 0);
  failures = 1;
  assert.equal(await (await flaky('/api/connectivity')).text(), 'ok');
  assert.deepEqual(sent.splice(0), ['GET /api/connectivity', 'GET /api/connectivity']);
  failures = 1;
  assert.ok(await flaky('/api/studio/engine/start', { method: 'POST' }).catch(error => error) instanceof StationUnreachableError);
  assert.deepEqual(sent.splice(0), ['POST /api/studio/engine/start']);
  failures = 5;
  assert.ok(await flaky('/api/studio').catch(error => error) instanceof StationUnreachableError);
  assert.equal(sent.splice(0).length, 2, 'a station that stays silent is reported after one repeat');
  const cancelled = new AbortController(); cancelled.abort();
  failures = 1;
  assert.ok(await flaky('/api/studio', { signal: cancelled.signal }).catch(error => error) instanceof StationUnreachableError);
  assert.equal(sent.splice(0).length, 1, 'a cancelled read is not repeated');
});
