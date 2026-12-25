import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { ConnectivityMonitor, createConnectivityRouter, requiresInternet, broadcastRequiresInternet } from '../src/connectivity.js';
import type { BroadcastSnapshot } from '../../shared/broadcast.js';

test('internet status starts unknown; one healthy probe suffices and no user credentials are sent', async () => {
  const requests: RequestInit[] = [];
  const monitor = new ConnectivityMonitor({ fetch: async (url, init) => {
    requests.push(init!);
    if (String(url).includes('gstatic')) throw new Error('Provider unavailable');
    return new Response(null, { status: 204 });
  } });
  assert.deepEqual(monitor.snapshot(), { state: 'unknown', checkedAt: null, checking: false });
  assert.equal((await monitor.check()).state, 'online');
  assert.equal(requests.length, 2);
  assert.ok(requests.every(r => r.credentials === 'omit' && r.redirect === 'error' && r.method === 'HEAD' && !r.headers && !r.body));
  monitor.close();
});

test('captive portals and bad responses are offline; checking recovers automatically', async () => {
  let now = 0, healthy = false;
  const monitor = new ConnectivityMonitor({ now: () => now, fetch: async () => new Response(healthy ? null : 'Sign in', { status: healthy ? 204 : 200 }) });
  assert.equal((await monitor.check()).state, 'offline');
  healthy = true; now += 5_000;
  const recovered = await monitor.check();
  assert.equal(recovered.state, 'online');
  assert.equal(recovered.checkedAt, new Date(now).toISOString());
  monitor.close();
});

test('whoever waits for the internet hears once when it goes and once when it is back', async () => {
  let now = 0, healthy = true; const heard: string[] = [], wrong = console.error; console.error = () => {};
  const monitor = new ConnectivityMonitor({ now: () => now, fetch: async () => { if (!healthy) throw new Error('No network'); return new Response(null, { status: 204 }); } });
  const check = () => { now += 5_000; return monitor.check(); };
  try {
    monitor.subscribe(() => { throw new Error('One listener that fails'); });
    const stop = monitor.subscribe(state => heard.push(state));
    await check(); await check(); healthy = false; await check(); await check(); healthy = true; await check(); await check();
    assert.deepEqual(heard, ['online', 'offline', 'online'], 'and the others hear it too when one of them fails');
    stop(); healthy = false; assert.equal((await check()).state, 'offline'); assert.equal(heard.length, 3);
  } finally { console.error = wrong; monitor.close(); }
});

test('concurrent and rapid manual retries share a bounded probe', async () => {
  let calls = 0;
  const monitor = new ConnectivityMonitor({ timeoutMs: 15, fetch: async (_url, init) => {
    calls++;
    await new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('Aborted')), { once: true }));
    throw new Error('Unreachable');
  } });
  const first = monitor.check();
  assert.equal(monitor.snapshot().checking, true);
  const repeated = monitor.check();
  assert.equal(first, repeated);
  assert.equal((await first).state, 'offline');
  await monitor.check();
  assert.equal(calls, 2);
  assert.equal(monitor.snapshot().checking, false);
  monitor.close();
});

test('closing aborts an in-flight probe without marking the station offline', async () => {
  const monitor = new ConnectivityMonitor({ fetch: async (_url, init) => {
    await new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('Aborted')), { once: true }));
    throw new Error('Unreachable');
  } });
  const pending = monitor.check(); monitor.close();
  assert.equal((await pending).state, 'unknown');
});

test('offline gating covers cloud authoring/listening but preserves all local and LAN operations', () => {
  for (const [method, path, body] of [
    ['GET', '/worship/online-songs'], ['GET', '/worship/online-songs/123'], ['GET', '/worship/web-songs'],
    ['POST', '/worship/cleanup'], ['POST', '/worship/song-link'],
    ['POST', '/worship/channels/scripture/listening', { provider: 'assemblyai' }],
    ['POST', '/notes/channels/notes/items/draft/listening', { provider: 'assemblyai' }],
  ] as const) assert.ok(requiresInternet(method, path, body), path);
  for (const [method, path, body] of [
    ['GET', '/worship/songs'], ['POST', '/worship/songs'], ['POST', '/worship/versions/import'],
    ['POST', '/worship/listening/model'], ['POST', '/studio/broadcast/start'], ['POST', '/studio/engine/start'],
    ['POST', '/worship/channels/scripture/listening', { provider: 'local' }],
    ['POST', '/notes/channels/notes/items/draft/listening', { provider: 'local' }],
    ['DELETE', '/notes/channels/notes/items/draft/listening'],
    ['POST', '/notes/channels/notes/items/draft/listening/heartbeat'],
    ['PUT', '/notes/channels/notes/items/draft'], ['POST', '/media/upload'], ['GET', '/auth/me'],
  ] as const) assert.equal(requiresInternet(method, path, body), false, path);
});

test('public status is cache-free and cannot trigger probes; manual check requires a session', async () => {
  let probes = 0;
  const monitor = new ConnectivityMonitor({ fetch: async () => { probes++; return new Response(null, { status: 204 }); } });
  const app = express(); app.use('/api', createConnectivityRouter(monitor));
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/connectivity`;
    const status = await fetch(url);
    assert.equal(status.headers.get('cache-control'), 'no-store');
    assert.equal((await status.json()).state, 'unknown');
    assert.equal((await fetch(`${url}/check`, { method: 'POST' })).status, 401);
    assert.equal(probes, 0);
  } finally { monitor.close(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('Internet guards preserve local Watch starts and retries, and protect social or hosted Watch destinations', () => {
  const snapshot: BroadcastSnapshot = { mode: 'local-watch', config: { profile: '720p', recordOnStart: false, destinations: [], watch: { enabled: true, configured: true } }, session: null, preflight: { ready: true, checks: [], estimatedUploadKbps: 0 } };
  assert.equal(broadcastRequiresInternet(snapshot), false);
  assert.equal(broadcastRequiresInternet(snapshot, 'watch'), false);
  assert.equal(broadcastRequiresInternet(snapshot, 'youtube'), true);
  snapshot.config.destinations.push({ id: 'youtube', enabled: true, configured: true });
  assert.equal(broadcastRequiresInternet(snapshot), true);
  snapshot.config.destinations[0].enabled = false;
  delete snapshot.mode;
  assert.equal(broadcastRequiresInternet(snapshot), true);
  assert.equal(broadcastRequiresInternet(snapshot, 'watch'), true);
  snapshot.config.watch.enabled = false;
  assert.equal(broadcastRequiresInternet(snapshot), false);
});
