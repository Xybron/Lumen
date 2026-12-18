import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TimerStore } from '../src/timer-store.js';
import { defaultTimerConfig, timerValue, timerText } from '../../shared/timers.js';
import type { Channel } from '../src/schema.js';
import { dockTimerStatus } from '../../frontend/src/lib/dock-timer.js';
import { TimerCommandSchema } from '../src/timer-schema.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

async function fixture(overrides = {}) {
  const directory = await testTempDir('lumen-timer-unit-');
  let now = Date.parse('2026-12-31T23:59:50Z'), visible = false, program = 'initial';
  const config = { ...defaultTimerConfig(), durationMs: 10000, ...overrides };
  const channel = { id: 'timer', name: 'Timer', kind: 'timer', playlistId: 'timer-pl', timer: config } as Channel;
  const executions: string[] = [];
  const dependencies = { channels: async () => [channel], visible: () => visible, programToken: () => program, now: () => now,
    execute: async (action: { type: string }, expected: string) => { assert.equal(program, expected); executions.push(action.type); return program = `action-${executions.length}`; }, changed: () => {} };
  const store = new TimerStore(directory, dependencies); await store.init();
  return { store, dependencies, directory, config, channel, executions, advance(ms: number) { now += ms; }, take(value = true) { visible = value; program += '-take'; }, manual() { program += '-manual'; }, value() { const s = store.snapshot(); return timerValue(s.timers[0].config, s.timers[0].runtime, s.serverNow); }, cleanup: async () => { await store.close(); await fs.rm(directory, { recursive: true, force: true }); } };
}
test('clock survives pause, page-independent passage of time and station restart', async () => {
  const f = await fixture(); try {
    await f.store.command('timer', { type: 'start' }); f.advance(2300); assert.equal(f.value(), 7700);
    await f.store.command('timer', { type: 'pause' }); f.advance(4000); assert.equal(f.value(), 7700);
    await f.store.command('timer', { type: 'start' }); f.advance(1000); await f.store.close();
    const resumed = new TimerStore(f.directory, f.dependencies); await resumed.init();
    assert.equal(resumed.snapshot().timers[0].runtime.running, true); assert.equal(timerValue(f.config, resumed.snapshot().timers[0].runtime, resumed.snapshot().serverNow), 6700); await resumed.close();
  } finally { await f.cleanup(); }
});
test('dock follows a started timer, distinguishes immediate pause from reset, and preserves reset after restart', async () => {
  const f = await fixture();
  const label = () => { const state = f.store.snapshot(); return dockTimerStatus(state.timers[0], state.serverNow); };
  try {
    assert.equal(label(), null);
    await f.store.command('timer', { type: 'adjust', deltaMs: 60000 });
    assert.equal(label(), null, 'editing an idle duration is not starting a timer');
    await f.store.command('timer', { type: 'start' });
    assert.deepEqual(label(), { text: '01:10', state: 'running' });
    await f.store.command('timer', { type: 'pause' });
    f.advance(5000);
    assert.deepEqual(label(), { text: '01:10', state: 'paused' });
    await f.store.command('timer', TimerCommandSchema.parse({ type: 'reset' }));
    assert.equal(label(), null); assert.equal(f.value(), 10000);
    await f.store.command('timer', { type: 'start' }); f.advance(3000);
    assert.deepEqual(label(), { text: '00:07', state: 'running' });
    await f.store.command('timer', { type: 'reset' }); f.advance(20000); await f.store.tick();
    assert.equal(label(), null); assert.equal(f.value(), 10000); assert.equal(f.store.snapshot().timers[0].runtime.running, false);
    await f.store.command('timer', { type: 'start' }); f.advance(10000); await f.store.tick();
    assert.equal(label(), null, 'completed timer restores its name');
    await f.store.command('timer', { type: 'reset' });
    await f.store.close();
    const resumed = new TimerStore(f.directory, f.dependencies); await resumed.init();
    assert.equal(dockTimerStatus(resumed.snapshot().timers[0], resumed.snapshot().serverNow), null); await resumed.close();
  } finally { await f.cleanup(); }
});
test('dock counter supports elapsed and overtime but leaves automatic clocks named', async () => {
  const f = await fixture({ atZero: 'overtime' });
  try {
    await f.store.command('timer', { type: 'start' }); f.advance(12500); await f.store.tick();
    const state = f.store.snapshot(), timer = state.timers[0];
    assert.deepEqual(dockTimerStatus(timer, state.serverNow), { text: '+00:03', state: 'running' });
    assert.equal(dockTimerStatus({ ...timer, config: { ...timer.config, mode: 'clock' } }, state.serverNow), null);
    assert.equal(dockTimerStatus({ ...timer, config: { ...timer.config, mode: 'date' } }, state.serverNow), null);
    assert.equal(dockTimerStatus(undefined, state.serverNow), null);
    f.channel.timer = { ...f.config, mode: 'elapsed' }; await f.store.tick();
    await f.store.command('timer', { type: 'start' }); f.advance(2400);
    const elapsed = f.store.snapshot();
    assert.deepEqual(dockTimerStatus(elapsed.timers[0], elapsed.serverNow), { text: '00:02', state: 'running' });
  } finally { await f.cleanup(); }
});
test('Program entry continues or restarts, unrelated state changes never restart it', async () => {
  const f = await fixture(); try {
    await f.store.command('timer', { type: 'start' }); f.advance(3000); await f.store.command('timer', { type: 'pause' });
    f.take(); await f.store.tick(); assert.equal(f.value(), 7000); f.advance(1000); await f.store.tick(); assert.equal(f.value(), 6000);
    f.config.exit = 'pause'; f.take(false); await f.store.tick(); f.advance(5000); assert.equal(f.value(), 6000);
    f.config.entry = 'restart'; f.take(); await f.store.tick(); assert.equal(f.value(), 10000); f.advance(500); await f.store.tick(); assert.equal(f.value(), 9500);
  } finally { await f.cleanup(); }
});
test('actions run once in order and survive their own Program changes', async () => {
  const f = await fixture({ actionsEnabled: true, actions: [{ id: 's', type: 'scene', sceneId: 'celebration' }, { id: 'w', type: 'wait', seconds: 2 }, { id: 'p', type: 'presentation', channelId: 'welcome' }] }); try {
    f.take(); await f.store.tick(); f.advance(10000); await f.store.tick(); assert.deepEqual(f.executions, ['scene']);
    await f.store.tick(); f.advance(1999); await f.store.tick(); assert.equal(f.executions.length, 1);
    f.advance(1); await f.store.tick(); assert.deepEqual(f.executions, ['scene', 'presentation']); await f.store.tick();
    assert.equal(f.store.snapshot().timers[0].runtime.actionStatus, 'complete'); for (let i = 0; i < 10; i++) await f.store.tick(); assert.equal(f.executions.length, 2);
  } finally { await f.cleanup(); }
});
test('manual Program intervention cancels remaining actions', async () => {
  const f = await fixture({ actionsEnabled: true, actions: [{ id: 'w', type: 'wait', seconds: 2 }, { id: 's', type: 'scene', sceneId: 'next' }] }); try {
    f.take(); await f.store.tick(); f.advance(10000); await f.store.tick(); f.manual(); f.advance(2000); await f.store.tick();
    assert.equal(f.executions.length, 0); assert.equal(f.store.snapshot().timers[0].runtime.actionStatus, 'cancelled');
  } finally { await f.cleanup(); }
});
test('off-air completion never fires actions later when entering Program', async () => {
  const f = await fixture({ actionsEnabled: true, actions: [{ id: 's', type: 'scene', sceneId: 'next' }] }); try {
    await f.store.command('timer', { type: 'start' }); f.advance(11000); await f.store.tick(); f.take(); await f.store.tick();
    assert.equal(f.executions.length, 0); assert.equal(f.value(), 0);
  } finally { await f.cleanup(); }
});
test('expired date on restart does not replay cues; absolute target ignores Program restart policy', async () => {
  const f = await fixture({ mode: 'date', targetAt: '2027-01-01T00:00:00Z', entry: 'restart', actionsEnabled: true, actions: [{ id: 's', type: 'scene', sceneId: 'next' }] }); try {
    f.advance(5000); f.take(); await f.store.tick(); assert.equal(f.value(), 5000); await f.store.close(); f.advance(10000);
    const resumed = new TimerStore(f.directory, f.dependencies); await resumed.init(); await resumed.tick(); assert.equal(f.executions.length, 0); assert.equal(resumed.snapshot().timers[0].runtime.finished, true); await resumed.close();
  } finally { await f.cleanup(); }
});
test('overtime, count-up and local clock formatting remain independent of page ticks', async () => {
  const f = await fixture({ atZero: 'overtime' }); try {
    await f.store.command('timer', { type: 'start' }); f.advance(12500); await f.store.tick(); assert.equal(f.value(), -2500);
    let s = f.store.snapshot(); assert.equal(timerText(s.timers[0].config, s.timers[0].runtime, s.serverNow), '+00:03');
    f.channel.timer = { ...f.config, mode: 'elapsed' }; await f.store.tick(); await f.store.command('timer', { type: 'start' }); f.advance(2200); assert.equal(f.value(), 2200);
    s = f.store.snapshot(); assert.equal(timerText({ ...f.config, mode: 'clock', timeZone: 'UTC' }, s.timers[0].runtime, Date.parse('2027-01-01T13:14:15Z')), '13:14:15');
  } finally { await f.cleanup(); }
});

test('failed actions stop the sequence and a station restart never replays a pending wait', async () => {
  const f = await fixture({ actionsEnabled: true, actions: [{ id: 's', type: 'scene', sceneId: 'removed' }, { id: 'p', type: 'presentation', channelId: 'next' }] });
  try {
    f.dependencies.execute = async () => { throw new Error('The scene was removed.'); };
    f.take(); await f.store.tick(); f.advance(10000); await f.store.tick();
    assert.equal(f.store.snapshot().timers[0].runtime.actionStatus, 'error');
    assert.equal(f.store.snapshot().timers[0].runtime.actionMessage, 'The scene was removed.');
    await f.store.tick(); assert.equal(f.executions.length, 0);
    f.channel.timer = { ...f.config, actions: [{ id: 'w', type: 'wait', seconds: 10 }, { id: 's', type: 'scene', sceneId: 'next' }] };
    await f.store.command('timer', { type: 'restart' }); await f.store.command('timer', { type: 'start' });
    f.advance(10000); await f.store.tick(); assert.equal(f.store.snapshot().timers[0].runtime.actionStatus, 'running');
    await f.store.close(); f.advance(20000);
    const resumed = new TimerStore(f.directory, f.dependencies); await resumed.init(); await resumed.tick();
    assert.equal(resumed.snapshot().timers[0].runtime.actionStatus, 'cancelled'); await resumed.close();
  } finally { await f.cleanup(); }
});
