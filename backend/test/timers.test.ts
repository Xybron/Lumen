import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TimerStore } from '../src/timer-store.js';
import { defaultTimerConfig, timerValue, timerText } from '../../shared/timers.js';
import type { Channel } from '../src/schema.js';
import { dockTimerStatus } from '../../frontend/src/lib/dock-timer.js';
import { TimerCommandSchema, TimerConfigSchema } from '../src/timer-schema.js';
import { FOLLOW_PROGRAM, timerAfter, timerRunId, isTimerRun } from '../../shared/timers.js';
import { z } from 'zod';
import { testTempDir } from '../../scripts/test-temp.mjs';

async function fixture(overrides = {}) {
  const directory = await testTempDir('lumen-timer-unit-');
  let now = Date.parse('2026-12-31T23:59:50Z'), visible = false, program = 'initial';
  const config = { ...defaultTimerConfig(), durationMs: 10000, ...overrides };
  const channel = { id: 'timer', name: 'Timer', kind: 'timer', playlistId: 'timer-pl', timer: config } as Channel;
  const executions: string[] = [];
  const dependencies = { channels: async () => [channel], shown: () => ({ program: visible, screen: visible }), place: () => ({ name: 'Program', token: program }), now: () => now,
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
test('a timer nobody sees acts as it ends; one that has to be on a screen never does so later, when it comes to Program', async () => {
  for (const when of ['always', 'on-screen']) {
    const f = await fixture({ actions: [{ id: 's', type: 'scene', sceneId: 'next' }], after: { enabled: true, when, outputs: {} } }); try {
      await f.store.command('timer', { type: 'start' }); f.advance(11000); await f.store.tick();
      assert.equal(f.executions.length, when === 'always' ? 1 : 0); f.take(); await f.store.tick();
      assert.equal(f.executions.length, when === 'always' ? 1 : 0); assert.equal(f.value(), 0);
    } finally { await f.cleanup(); }
  }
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

test('a timer from before screens could be chosen keeps its switch, acts always, and changes Program', () => {
  const old = { ...defaultTimerConfig(), actionsEnabled: true, actions: [{ id: 's', type: 'scene', sceneId: 'next' }, { id: 'w', type: 'wait', seconds: 2 }] };
  const saved = TimerConfigSchema.parse(old); assert.equal('after' in saved, false); assert.equal(saved.actionsEnabled, true);
  assert.deepEqual(timerAfter(saved), { enabled: true, when: 'always', acts: true, steps: [{ ...old.actions[0], outputId: null }, old.actions[1]] });
  assert.equal(timerAfter({ ...saved, actionsEnabled: false }).acts, false); assert.equal(timerAfter({ ...saved, actions: [saved.actions[1]] }).acts, false, 'a Wait alone changes nothing');
});
test('going back to Lumen 1.1.30 finds a file it accepts, and never shows the stage’s message on Program', () => {
  // The rule for an action in every version up to 1.1.30. One field too many, and it refuses the whole file.
  const key = z.string().min(1).max(160), before = z.array(z.discriminatedUnion('type', [z.object({ id: key, type: z.literal('scene'), sceneId: key }).strict(),
    z.object({ id: key, type: z.literal('presentation'), channelId: key }).strict(), z.object({ id: key, type: z.literal('wait'), seconds: z.number().int().min(1).max(3600) }).strict()]));
  const actions = [{ id: 'a', type: 'scene', sceneId: 'next' }, { id: 'w', type: 'wait', seconds: 2 }, { id: 'b', type: 'scene', sceneId: FOLLOW_PROGRAM }];
  const save = (after: object, actionsEnabled = false) => TimerConfigSchema.parse({ ...defaultTimerConfig(), actions, actionsEnabled, after });
  const stage = save({ enabled: true, when: 'on-screen', outputs: { a: 'stage', b: 'stage', w: 'stage', gone: 'stage' } }, true);
  before.parse(stage.actions); assert.equal(stage.actionsEnabled, false); assert.deepEqual(stage.after, { enabled: true, when: 'on-screen', outputs: { a: 'stage', b: 'stage' } }, 'only what is still needed');
  assert.equal(timerAfter(stage).acts, true); assert.equal(save({ enabled: true, outputs: {} }).actionsEnabled, true, 'Program alone is what it always did');
  assert.equal(save({ enabled: false, outputs: {} }, true).actionsEnabled, false); assert.deepEqual(TimerConfigSchema.parse(stage), stage, 'saving it again changes nothing');
  assert.ok(isTimerRun(timerRunId('x'))); assert.equal(isTimerRun('x'), false); assert.equal(isTimerRun(undefined), false);
});
