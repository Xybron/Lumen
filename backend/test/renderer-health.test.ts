import assert from 'node:assert/strict';
import test from 'node:test';
import { RendererHealthDiagnostics } from '../src/renderer-health.js';

test('renderer health distinguishes startup from a real heartbeat and records gaps without per-meter logs', () => {
  let now = Date.parse('2026-11-30T21:12:00Z');
  const health = new RendererHealthDiagnostics(() => now);
  health.begin(); health.transition('stage', 'signaling'); health.transition('running', 'running');
  assert.equal(health.snapshot().heartbeat.lastAt, null, 'A running lifecycle marker is not a fabricated heartbeat');
  now += 200; health.heartbeat(0);
  for (let index = 0; index < 100; index++) { now += 250; health.heartbeat(30); }
  assert.equal(health.snapshot().heartbeat.count, 101);
  assert.equal(health.snapshot().events.filter(event => event.kind.includes('heartbeat')).length, 1);
  now += 17_238; health.heartbeat(0);
  const result = health.snapshot();
  assert.equal(result.heartbeat.longestGapMs, 17_238);
  assert.equal(result.heartbeat.lastFps, 0);
  assert.equal(result.events.at(-1)?.heartbeatAgeMs, 17_238);
  now += 500;
  assert.equal(health.snapshot().heartbeat.ageMs, 500);
});

test('heartbeat resumption remains an observation after a watchdog failure', () => {
  let now = 0;
  const health = new RendererHealthDiagnostics(() => now);
  health.begin(); health.heartbeat(30);
  now += 13_000;
  health.transition('watchdog-timeout', 'heartbeat-timeout');
  const timeoutAt = health.snapshot().lastTransitionAt;
  assert.equal(health.snapshot().heartbeat.waitingAfterTimeout, true);
  now += 4000; health.heartbeat(0);
  const recovered = health.snapshot();
  assert.equal(recovered.events.at(-1)?.kind, 'heartbeat-resumed');
  assert.equal(recovered.events.at(-1)?.heartbeatAgeMs, 17_000);
  assert.equal(recovered.phase, 'heartbeat-timeout', 'Observing a heartbeat does not declare the failed engine healthy');
  assert.equal(recovered.lastTransitionAt, timeoutAt);
  assert.equal(recovered.heartbeat.waitingAfterTimeout, false);
});

test('restart resets current-generation counters while retaining bounded immutable incident history', () => {
  let now = 0;
  const health = new RendererHealthDiagnostics(() => now);
  health.begin(); health.heartbeat(30);
  now += 16_000; health.transition('watchdog-timeout', 'heartbeat-timeout');
  health.begin();
  const restarted = health.snapshot();
  assert.equal(restarted.generation, 2);
  assert.equal(restarted.heartbeat.count, 0);
  assert.equal(restarted.heartbeat.ageMs, null);
  assert.equal(restarted.heartbeat.longestGapMs, 0);
  assert.ok(restarted.events.some(event => event.generation === 1 && event.kind === 'watchdog-timeout'));
  restarted.events[0].phase = 'mutated';
  assert.notEqual(health.snapshot().events[0].phase, 'mutated');
  for (let index = 0; index < 50; index++) { now++; health.transition('stage', 'loading', 'x'.repeat(700)); }
  assert.equal(health.snapshot().events.length, 24);
  assert.ok(health.snapshot().events.every(event => event.detail?.length === 500));
});
