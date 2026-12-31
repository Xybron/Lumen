import assert from 'node:assert/strict';
import test from 'node:test';
import { createRendererHeartbeat } from '../../frontend/src/lib/studio/renderer-heartbeat.js';

const flush = () => Promise.resolve();

test('heartbeat waits for the active request without overlapping and keeps its normal cadence', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1000 });
  const requests: Array<{ signal: AbortSignal; done(): void }> = [];
  const heartbeat = createRendererHeartbeat({ now: Date.now, send: signal => new Promise<void>(done => requests.push({ signal, done })) });
  t.after(heartbeat.stop); heartbeat.start(); heartbeat.start();
  t.mock.timers.tick(250); assert.equal(requests.length, 1);
  t.mock.timers.tick(1000); assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, false);
  requests[0].done(); await flush();
  assert.equal(heartbeat.timing.requestPending, false);
  t.mock.timers.tick(250); assert.equal(requests.length, 2);
  assert.equal(heartbeat.timing.failedRequests, 0);
});

test('a permanently pending HTTP response is aborted at three seconds and does not block later heartbeats', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1000 });
  const signals: AbortSignal[] = [], errors: unknown[] = [];
  const heartbeat = createRendererHeartbeat({ now: Date.now, onError: error => errors.push(error), send: signal => {
    assert.ok(signals.every(previous => previous.aborted), 'A new request cannot overlap a previous un-aborted HTTP request');
    signals.push(signal); return new Promise(() => {});
  } });
  t.after(heartbeat.stop); heartbeat.start();
  t.mock.timers.tick(250); t.mock.timers.tick(2999);
  assert.equal(signals.length, 1); assert.equal(signals[0].aborted, false);
  t.mock.timers.tick(1); await flush();
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[0].reason.name, 'TimeoutError');
  assert.equal(heartbeat.timing.failedRequests, 1); assert.equal(heartbeat.timing.timedOutRequests, 1);
  assert.equal(errors.length, 1);
  t.mock.timers.tick(250); assert.equal(signals.length, 2);
});

test('a late response from an aborted request cannot unlock a newer in-flight heartbeat', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1000 });
  const requests: Array<{ signal: AbortSignal; done(): void; fail(error: Error): void }> = [];
  const heartbeat = createRendererHeartbeat({ now: Date.now, send: signal => new Promise<void>((done, fail) => requests.push({ signal, done, fail })) });
  t.after(heartbeat.stop); heartbeat.start();
  t.mock.timers.tick(250); t.mock.timers.tick(3000); t.mock.timers.tick(250);
  assert.equal(requests.length, 2);
  requests[0].done(); await flush();
  assert.equal(heartbeat.timing.requestPending, true);
  t.mock.timers.tick(250); assert.equal(requests.length, 2);
  requests[1].fail(new Error('connection reset')); await flush();
  assert.equal(heartbeat.timing.failedRequests, 2);
  t.mock.timers.tick(250); assert.equal(requests.length, 3);
});

test('unmount cancellation aborts pending work, clears timers, and cannot restart reporting', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1000 });
  const controller = new AbortController(), signals: AbortSignal[] = [], errors: unknown[] = [];
  const heartbeat = createRendererHeartbeat({ now: Date.now, signal: controller.signal, onError: error => errors.push(error), send: signal => {
    signals.push(signal);
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  heartbeat.start(); t.mock.timers.tick(250);
  controller.abort(); await flush();
  assert.equal(signals[0].aborted, true); assert.equal(signals[0].reason.name, 'AbortError');
  assert.equal(heartbeat.timing.requestPending, false);
  assert.equal(heartbeat.timing.cancelledRequests, 1); assert.equal(heartbeat.timing.failedRequests, 0);
  heartbeat.start(); heartbeat.stop(); t.mock.timers.tick(10_000);
  assert.equal(signals.length, 1); assert.deepEqual(errors, []);
});

test('cancellation before mount and synchronous request failures remain bounded', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1000 });
  const controller = new AbortController(); controller.abort();
  const cancelled = createRendererHeartbeat({ signal: controller.signal, send: () => { assert.fail('Unmounted renderer must not report'); } });
  cancelled.start(); t.mock.timers.tick(1000);
  let calls = 0;
  const heartbeat = createRendererHeartbeat({ send: () => { calls++; throw new Error('serialize failed'); } });
  t.after(heartbeat.stop); heartbeat.start(); t.mock.timers.tick(250);
  assert.equal(heartbeat.timing.requestPending, false); assert.equal(heartbeat.timing.failedRequests, 1);
  t.mock.timers.tick(250); assert.equal(calls, 2);
});

test('news that can’t wait goes out at once, but never beside an open request, before the start or after the end', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1000 });
  const requests: Array<() => void> = [];
  const heartbeat = createRendererHeartbeat({ now: Date.now, send: () => new Promise<void>(done => requests.push(done)) });
  t.after(heartbeat.stop);
  heartbeat.beat(); assert.equal(requests.length, 0); heartbeat.start(); t.mock.timers.tick(100);
  heartbeat.beat(); heartbeat.beat(); assert.equal(requests.length, 1); requests[0](); await flush();
  t.mock.timers.tick(150); assert.equal(requests.length, 2, 'the usual one still comes in its turn');
  assert.equal(heartbeat.timing.longestTickGapMs, 250, 'and it is not counted as an early or a late tick');
  requests[1](); await flush(); heartbeat.stop(); heartbeat.beat(); assert.equal(requests.length, 2);
});
