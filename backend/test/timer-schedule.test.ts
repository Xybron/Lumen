import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TimerStore, type TimerDependencies } from '../src/timer-store.js';
import { TimerCommandSchema, TimerConfigSchema } from '../src/timer-schema.js';
import { defaultTimerConfig, defaultTimerSchedule, timerValue, timerScheduledStart, timerWaiting, timerWallTime, timerWallTimeToInstant } from '../../shared/timers.js';
import { dockTimerStatus } from '../../frontend/src/lib/dock-timer.js';
import type { Channel } from '../src/schema.js';
import type { TimerConfig } from '../../shared/timers.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

async function fixture(patch: Partial<TimerConfig> = {}) {
  const directory = await testTempDir('lumen-scheduled-unit-');
  let now = Date.parse('2026-12-31T23:58:00Z'), visible = false, program = 'initial';
  const config: TimerConfig = { ...defaultTimerConfig(), durationMs: 60000, ...patch,
    schedule: { ...defaultTimerSchedule(), mode: 'at', at: '2026-12-31T23:59:00Z', timeZone: 'Africa/Accra', ...patch.schedule } };
  const channel = { id: 'timer', name: 'New year', kind: 'timer', playlistId: 'pl', timer: config } as Channel;
  const actions: string[] = [], takes: string[] = [];
  const deps: TimerDependencies = { channels: async () => [channel], now: () => now, shown: () => ({ program: visible, screen: visible }), place: () => ({ name: 'Program', token: program }),
    execute: async (action, expected) => { assert.equal(expected, program); actions.push(action.type); return program = `action-${actions.length}`; },
    presentTimer: async (id, expected) => { assert.equal(expected, program); takes.push(id); visible = true; program = `timer-${takes.length}`; }, changed: () => {} };
  let store = new TimerStore(directory, deps); await store.init();
  return { get store() { return store; }, channel, config, deps, actions, takes,
    advance(ms: number) { now += ms; }, take(on = true) { visible = on; program += '-manual'; },
    snapshot() { return store.snapshot().timers[0]; }, value() { const t = store.snapshot().timers[0]; return timerValue(t.config, t.runtime, now); },
    async reopen() { await store.close(); store = new TimerStore(directory, deps); await store.init(); },
    async close() { await store.close(); await fs.rm(directory, { recursive: true, force: true }); } };
}

test('schedule schema keeps legacy timers manual and validates supported modes and fields', () => {
  const legacy = defaultTimerConfig(); delete legacy.schedule;
  assert.equal(TimerConfigSchema.parse(legacy).schedule, undefined);
  assert.equal(timerScheduledStart(legacy, 0), null);
  assert.equal(TimerCommandSchema.parse({ type: 'arm' }).type, 'arm');
  assert.equal(TimerCommandSchema.parse({ type: 'disarm' }).type, 'disarm');
  for (const invalid of [{ mode: 'clock' }, { mode: 'date' }, { mode: 'elapsed', schedule: { ...defaultTimerSchedule(), mode: 'at', anchor: 'finish' } },
    { schedule: { ...defaultTimerSchedule(), mode: 'delay', delayMs: 0 } }, { schedule: { ...defaultTimerSchedule(), timeZone: 'invalid/zone' } }]) {
    assert.equal(TimerConfigSchema.safeParse({ ...defaultTimerConfig(), schedule: { ...defaultTimerSchedule(), mode: 'at' }, ...invalid }).success, false);
  }
});

test('finish-at and zone conversions keep midnight exact; missing and duplicate local hours are rejected', () => {
  const config = { ...defaultTimerConfig(), durationMs: 60000, schedule: { ...defaultTimerSchedule(), mode: 'at' as const, anchor: 'finish' as const, at: '2027-01-01T00:00:00Z' } };
  assert.equal(timerScheduledStart(config, 0), Date.parse('2026-12-31T23:59:00Z'));
  assert.equal(timerWallTime(Date.parse('2027-01-01T00:00:00Z'), 'Africa/Accra'), '2027-01-01T00:00:00');
  assert.equal(timerWallTimeToInstant('2027-01-01T00:00', 'Africa/Accra'), Date.parse('2027-01-01T00:00:00Z'));
  assert.equal(timerWallTimeToInstant('2027-01-01T00:00', 'America/New_York'), Date.parse('2027-01-01T05:00:00Z'));
  assert.equal(timerWallTimeToInstant('2027-03-14T02:30', 'America/New_York'), null);
  assert.equal(timerWallTimeToInstant('2027-11-07T01:30', 'America/New_York'), null);
  assert.equal(timerWallTimeToInstant('2027-02-30T00:00', 'UTC'), null);
});

test('a prepared schedule requires arming, keeps its waiting display and ignores Program entry/exit policies', async () => {
  const f = await fixture({ entry: 'restart', exit: 'pause' });
  try {
    f.take(); await f.store.tick(); assert.equal(f.snapshot().runtime.running, false); assert.equal(timerWaiting(f.config, f.snapshot().runtime), true);
    await f.store.command('timer', { type: 'arm' });
    assert.deepEqual(dockTimerStatus(f.snapshot(), f.store.snapshot().serverNow), { text: 'Scheduled', state: 'scheduled' });
    f.advance(59999); await f.store.tick(); assert.equal(f.value(), 60000); assert.equal(f.takes.length, 0);
    f.advance(201); await f.store.tick(); assert.equal(f.value(), 59800, 'late station tick uses planned anchor');
    assert.equal(f.snapshot().runtime.anchorMs, Date.parse('2026-12-31T23:59:00Z'));
    f.take(false); await f.store.tick(); f.advance(1000); assert.equal(f.value(), 58800);
    f.take(); await f.store.tick(); assert.equal(f.value(), 58800, 'reentry never restarts a schedule');
  } finally { await f.close(); }
});

test('absolute trigger is consumed once, automatic Program is opt-in and midnight actions run once', async () => {
  const f = await fixture({ actionsEnabled: true, actions: [{ id: 'next', type: 'scene', sceneId: 'celebration' }] });
  try {
    f.config.schedule!.takeOnStart = true;
    await f.store.command('timer', { type: 'arm' }); f.advance(60000); await f.store.tick();
    assert.deepEqual(f.takes, ['timer']); assert.equal(f.actions.length, 0);
    for (let i = 0; i < 10; i++) await f.store.tick(); assert.equal(f.takes.length, 1);
    f.advance(60020); await f.store.tick(); assert.deepEqual(f.actions, ['scene']);
    await f.store.tick(); assert.equal(f.snapshot().runtime.actionStatus, 'complete');
    await f.reopen(); await f.store.tick(); assert.equal(f.takes.length, 1); assert.equal(f.actions.length, 1);
  } finally { await f.close(); }
});

test('delay starts when armed, persists an absolute deadline across restarts and supports count-up', async () => {
  const f = await fixture({ mode: 'elapsed' });
  try {
    f.config.schedule!.mode = 'delay'; f.config.schedule!.delayMs = 5000;
    f.advance(40000); await f.store.command('timer', { type: 'arm' });
    const deadline = f.snapshot().runtime.schedule!.startAt;
    f.advance(2000); await f.reopen(); assert.equal(f.snapshot().runtime.schedule!.startAt, deadline);
    f.advance(4000); await f.store.tick(); assert.equal(f.value(), 1000);
    assert.equal(f.takes.length, 0); assert.equal(f.snapshot().runtime.running, true);
    await f.reopen(); f.advance(1000); assert.equal(f.value(), 2000);
  } finally { await f.close(); }
});

test('cancel and reset cannot start later, and explicit Start now consumes the pending schedule', async () => {
  const f = await fixture();
  try {
    await f.store.command('timer', { type: 'arm' });
    await assert.rejects(f.store.command('timer', { type: 'adjust', deltaMs: 60000 }), /Cancel the schedule/);
    await assert.rejects(f.store.command('timer', { type: 'arm' }), /already armed/);
    await f.store.command('timer', { type: 'disarm' }); f.advance(70000); f.take(); await f.store.tick();
    assert.equal(f.snapshot().runtime.running, false); assert.equal(f.takes.length, 0);
    f.config.schedule!.mode = 'delay'; f.config.schedule!.delayMs = 5000;
    await f.store.command('timer', { type: 'arm' }); await f.store.command('timer', { type: 'reset' });
    f.advance(6000); await f.store.tick(); assert.equal(f.snapshot().runtime.running, false);
    f.config.schedule!.takeOnStart = true;
    await f.store.command('timer', { type: 'arm' }); await f.store.command('timer', { type: 'start' });
    assert.equal(f.value(), 60000); assert.equal(f.takes.length, 1);
    f.advance(6000); await f.store.tick(); assert.equal(f.value(), 54000); assert.equal(f.takes.length, 1);
  } finally { await f.close(); }
});

test('invalid or elapsed deadlines cannot be armed; preparation failures and races never arm stale settings', async () => {
  const f = await fixture();
  try {
    f.config.schedule!.anchor = 'finish'; f.config.schedule!.at = '2026-12-31T23:58:30Z';
    await assert.rejects(f.store.command('timer', { type: 'arm' }), /future start/);
    f.config.schedule!.at = '2027-01-01T00:00:00Z';
    await assert.rejects(f.store.command('timer', { type: 'arm' }, async () => { throw new Error('Engine unavailable'); }), /Engine unavailable/);
    assert.equal(f.snapshot().runtime.schedule, undefined);
    await assert.rejects(f.store.command('timer', { type: 'arm' }, async () => { f.config.durationMs += 1000; }), /settings changed/);
    assert.equal(f.snapshot().runtime.schedule, undefined);
  } finally { await f.close(); }
});

test('timing edits disarm a pending schedule, appearance edits keep it armed', async () => {
  const f = await fixture();
  try {
    await f.store.command('timer', { type: 'arm' }); f.config.color = '#112233'; f.config.heading = 'Welcome'; await f.store.tick();
    assert.equal(f.snapshot().runtime.schedule!.status, 'armed');
    f.config.durationMs = 120000; await f.store.tick(); assert.equal(f.snapshot().runtime.schedule!.status, 'cancelled');
    f.advance(61000); await f.store.tick(); assert.equal(f.snapshot().runtime.running, false);
  } finally { await f.close(); }
});

test('reopening during a scheduled timer catches up the clock without an automatic takeover', async () => {
  const f = await fixture();
  try {
    f.config.schedule!.takeOnStart = true; await f.store.command('timer', { type: 'arm' });
    f.advance(75000); await f.reopen(); assert.equal(f.value(), 45000); assert.equal(f.takes.length, 0);
    assert.match(f.snapshot().runtime.schedule!.message, /caught up/);
    await f.store.tick(); assert.equal(f.takes.length, 0);
  } finally { await f.close(); }
});

test('an entirely missed schedule never flashes Program or replays after-timer actions', async () => {
  for (const reopen of [true, false]) {
    const f = await fixture({ actionsEnabled: true, actions: [{ id: 'next', type: 'scene', sceneId: 'celebration' }] });
    try {
      f.config.schedule!.takeOnStart = true; await f.store.command('timer', { type: 'arm' });
      f.take(); f.advance(180000); if (reopen) await f.reopen(); await f.store.tick();
      assert.equal(f.value(), 0); assert.equal(f.snapshot().runtime.schedule!.status, 'missed');
      assert.equal(f.takes.length, 0); assert.equal(f.actions.length, 0);
    } finally { await f.close(); }
  }
});

test('sleeping past a running scheduled timer does not replay a late completion cue', async () => {
  const f = await fixture({ actionsEnabled: true, actions: [{ id: 'next', type: 'scene', sceneId: 'celebration' }] });
  try {
    f.take(); await f.store.command('timer', { type: 'arm' }); f.advance(60000); await f.store.tick();
    f.advance(80000); await f.store.tick(); assert.equal(f.actions.length, 0); assert.equal(f.snapshot().runtime.actionStatus, 'skipped');
  } finally { await f.close(); }
});

test('automatic Program failure does not reset the timer or retry a consumed trigger', async () => {
  const f = await fixture();
  try {
    f.config.schedule!.takeOnStart = true;
    let attempts = 0; f.deps.presentTimer = async () => { attempts++; throw new Error('Display unavailable'); };
    await f.store.command('timer', { type: 'arm' }); f.advance(60000); await f.store.tick();
    assert.equal(f.snapshot().runtime.running, true); assert.match(f.snapshot().runtime.schedule!.message, /could not go to Program/);
    f.advance(1000); await f.store.tick(); assert.equal(f.value(), 59000); assert.equal(attempts, 1);
  } finally { await f.close(); }
});
