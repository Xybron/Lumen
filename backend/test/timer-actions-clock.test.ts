import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { defaultTimerConfig } from '../../shared/timers.js';
import type { TimerAction, TimerAfter, TimerChange, TimerConfig, TimerSnapshot, TimerState } from '../../shared/timers.js';
import type { Content } from '../src/schema.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// The station's own files stay away from the repository's data folder.
process.env.LUMEN_DATA_DIR = await testTempDir('lumen-timer-clock-data-');
const { TimerStore } = await import('../src/timer-store.js');
const { patiently } = await import('../src/patiently.js');

const scene = (id: string, sceneId: string): TimerAction => ({ id, type: 'scene', sceneId });
const after = (patch: Partial<TimerAfter> = {}): TimerAfter => ({ enabled: true, when: 'always', outputs: {}, ...patch });
/** One timer on a clock the test moves by hand. */
async function clock(t: { after(fn: () => Promise<void>): void }, patch: Partial<TimerConfig> = {}) {
  const directory = await testTempDir('lumen-timer-clock-'), executed: string[] = [];
  let now = Date.parse('2026-12-31T23:59:50Z'), visible = true;
  const channel = { id: 'timer', name: 'Timer', kind: 'timer', playlistId: 'timer', timer: { ...defaultTimerConfig(), durationMs: 10000, actionsEnabled: true, actions: [scene('next', 'welcome')], ...patch } } as Content['channels'][number];
  const broadcasts: TimerSnapshot[] = [], tokens = new Map<string | null, string>(), place = (id: string | null) => ({ name: id ?? 'Program', token: tokens.get(id) ?? 'before' });
  const dependencies = { channels: async () => [channel], shown: () => ({ program: visible, screen: visible }), place, now: () => now,
    execute: async (change: TimerChange, expected: string) => {
      assert.equal(place(change.outputId).token, expected); executed.push(change.outputId ? `${change.id}@${change.outputId}` : change.id);
      tokens.set(change.outputId, `timer-${executed.length}`); return place(change.outputId).token;
    }, changed: (state: TimerState) => { broadcasts.push(state.timers[0]); } };
  const open = async () => { const store = new TimerStore(directory, dependencies); await store.init(); return store; };
  const store = await open();
  t.after(async () => { mock.restoreAll(); await store.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const snapshot = () => store.snapshot().timers[0];
  return { store, open, executed, broadcasts, directory, config: channel.timer!, snapshot, runtime: () => snapshot().runtime, now: () => now,
    show(on: boolean) { visible = on; }, byHand(outputId: string | null = null) { tokens.set(outputId, `by-hand-${now}`); },
    move(ms: number) { now += ms; }, async pass(ms: number) { for (const end = now + ms; now < end;) { now = Math.min(end, now + 200); await store.tick(); } },
    do: (type: 'start' | 'pause' | 'restart' | 'reset' | 'cancel-actions' | 'restore-actions') => store.command('timer', { type }),
    /** Seconds until each announced change, with its screen. */
    next: () => { const { next } = snapshot(); return next && `${(next.at - now) / 1000}: ${next.changes.map(change => change.outputId ? `${change.id}@${change.outputId}` : change.id).join(' ')}`; } };
}
const locked = () => Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM', syscall: 'rename' });

test('a save that fails as a timer ends never loses its action, and is tried again', async t => {
  const f = await clock(t); await f.store.command('timer', { type: 'start' }); f.move(10000);
  // The first save works; the one right after it meets a virus scanner that has just opened the file.
  const rename = fs.rename.bind(fs); let saves = 0, broken = true; mock.method(console, 'error', () => {});
  mock.method(fs, 'rename', async (from: string, to: string) => { if (++saves > 1 && broken) throw locked(); return rename(from, to); });
  await f.store.tick(); await f.store.tick();
  assert.deepEqual(f.executed, ['next'], 'the scene still opens');
  assert.equal(f.runtime().actionStatus, 'complete'); assert.equal(f.broadcasts.at(-1)?.runtime.actionStatus, 'complete', 'every screen hears about it');
  const stored = async () => JSON.parse(await fs.readFile(path.join(f.directory, 'timers.json'), 'utf8')).entries[0][1].runtime.actionStatus;
  assert.notEqual(await stored(), 'complete');
  broken = false; f.move(2000); await f.store.tick(); assert.equal(await stored(), 'complete');
  assert.deepEqual((await fs.readdir(f.directory)).filter(name => name.endsWith('.tmp')), [], 'failed saves leave nothing behind');
  assert.deepEqual(f.executed, ['next']);
});

test('whatever the last save held, reopening Lumen never runs an action again', async t => {
  const f = await clock(t); await f.store.command('timer', { type: 'start' }); f.move(10000);
  mock.method(console, 'error', () => {}); mock.method(fs, 'rename', async () => { throw locked(); });
  await f.store.tick(); assert.deepEqual(f.executed, ['next']);
  mock.restoreAll();
  // The file still says the timer is counting.
  const reopened = await f.open(); await reopened.tick(); await reopened.tick();
  assert.deepEqual(f.executed, ['next']); await reopened.close();
});

test('a timer that ended while Lumen was closed says so, once', async t => {
  const f = await clock(t); await f.store.command('timer', { type: 'start' }); await f.store.close(); f.move(60000);
  const reopened = await f.open(); await reopened.tick(); const runtime = () => reopened.snapshot().timers[0].runtime;
  assert.deepEqual(f.executed, []); assert.equal(runtime().actionStatus, 'skipped'); assert.match(runtime().actionMessage, /ended while Lumen was closed/);
  await reopened.command('timer', { type: 'reset' }); assert.equal(runtime().actionStatus, 'idle');
  await reopened.command('timer', { type: 'start' }); f.move(10000); await reopened.tick(); await reopened.tick();
  assert.deepEqual(f.executed, ['next']); assert.equal(runtime().actionStatus, 'complete'); await reopened.close();
});

test('a timer without actions, or with them switched off, has nothing to report', async t => {
  for (const patch of [{ actions: [] }, { actionsEnabled: false }]) {
    const f = await clock(t, patch); f.show(false); await f.store.command('timer', { type: 'start' }); f.move(10000); await f.store.tick();
    assert.equal(f.runtime().finished, true); assert.equal(f.runtime().actionStatus, 'idle'); assert.equal(f.runtime().actionMessage, '');
  }
});

test('a file that another program holds for a moment is saved on a later try; other failures are not repeated', async () => {
  let tries = 0;
  assert.equal(await patiently(async () => { if (++tries < 3) throw locked(); return 'saved'; }, [1, 1, 1]), 'saved'); assert.equal(tries, 3);
  tries = 0; await assert.rejects(patiently(async () => { tries++; throw locked(); }, [1, 1]), /EPERM/); assert.equal(tries, 3);
  tries = 0; await assert.rejects(patiently(async () => { tries++; throw Object.assign(new Error('full'), { code: 'ENOSPC' }); }, [1, 1]), /full/); assert.equal(tries, 1);
});

const later = (seconds: number): TimerAction => ({ id: `w${seconds}`, type: 'wait', seconds });

test('what is about to change is known in time for a warning, everything of the same moment together', async t => {
  const f = await clock(t, { durationMs: 60000, actions: [scene('a', 'welcome'), scene('b', 'time_up'), later(20), later(5), scene('c', 'worship'), later(3)], after: after({ outputs: { b: 'stage' } }) });
  assert.equal(f.next(), null, 'nothing counts yet'); await f.do('start'); assert.equal(f.next(), '60: a b@stage');
  await f.pass(12000); assert.equal(f.next(), '48: a b@stage'); await f.do('pause'); assert.equal(f.next(), null); f.move(5000); await f.do('start'); assert.equal(f.next(), '48: a b@stage');
  await f.pass(48000); assert.deepEqual(f.executed, ['a', 'b@stage'], 'both at zero'); assert.equal(f.next(), '25: c', 'after both Waits');
  assert.ok(f.broadcasts.at(-1)?.next, 'and every page hears it');
});

test('a wait before the first change is part of its warning', async t => {
  const f = await clock(t, { actions: [later(4), scene('a', 'welcome')] }); await f.do('start'); assert.equal(f.next(), '14: a');
  await f.pass(10000); assert.deepEqual(f.executed, []); assert.equal(f.next(), '4: a'); await f.pass(4000); assert.deepEqual(f.executed, ['a']); assert.equal(f.next(), null);
});

test('nothing is announced that will not happen', async t => {
  for (const patch of [{ after: after({ enabled: false }) }, { actionsEnabled: false }, { actions: [] }, { actions: [later(5)] }, { mode: 'elapsed' as const }]) {
    const f = await clock(t, patch); await f.do('start'); assert.equal(f.next(), null, JSON.stringify(patch)); await f.pass(12000); assert.deepEqual(f.executed, []);
  }
  const f = await clock(t, { after: after({ when: 'on-screen' }) }); await f.do('start'); assert.equal(f.next(), '10: next');
  f.show(false); await f.store.tick(); assert.equal(f.next(), null); assert.equal(f.broadcasts.at(-1)?.next, null, 'the pages hear it');
  f.show(true); await f.store.tick(); assert.equal(f.next(), '10: next'); assert.equal(f.broadcasts.at(-1)?.onScreen, true);
});

test('Cancel stops the change, not the clock, and only this once', async t => {
  const f = await clock(t); await f.do('start'); await f.pass(6000); await f.do('cancel-actions'); assert.equal(f.next(), null); assert.equal(f.runtime().running, true);
  await f.pass(4000); assert.equal(f.runtime().finished, true); assert.deepEqual(f.executed, []); assert.equal(f.runtime().actionStatus, 'cancelled');
  await f.do('start'); assert.equal(f.next(), '10: next'); await f.pass(10000); assert.deepEqual(f.executed, ['next']); assert.equal(f.runtime().actionStatus, 'complete');
});

test('Cancel can be undone until the timer ends; too late it says so', async t => {
  const f = await clock(t); await f.do('start'); await f.do('cancel-actions'); await f.pass(5000); await f.do('restore-actions'); assert.equal(f.next(), '5: next'); assert.equal(f.runtime().actionStatus, 'idle');
  await f.do('restore-actions'); assert.equal(f.next(), '5: next', 'two people may undo it at once');
  await f.pass(5000); assert.deepEqual(f.executed, ['next']);
  await assert.rejects(f.do('cancel-actions'), /Too late to cancel/); assert.equal(f.runtime().actionStatus, 'complete', 'what happened is not rewritten');
  await assert.rejects(f.do('restore-actions'), /Too late to undo/);
  f.config.actionsEnabled = false; await f.do('reset'); await assert.rejects(f.do('cancel-actions'), /Nothing is set to switch/);
});

test('Cancel during the actions stops the rest', async t => {
  const f = await clock(t, { actions: [scene('a', 'welcome'), later(8), scene('b', 'worship')] }); await f.do('start'); await f.pass(12000); assert.equal(f.next(), '6: b');
  await f.do('cancel-actions'); await f.pass(8000); assert.deepEqual(f.executed, ['a']); assert.equal(f.runtime().actionStatus, 'cancelled'); assert.match(f.runtime().actionMessage, /remaining actions did not run/);
});

test('a cancelled run ends with a new time, a minute more, a restart, or the actions switched off and on', async t => {
  const again: [string, (f: Awaited<ReturnType<typeof clock>>) => Promise<unknown>][] = [
    ['a new time', async f => { await f.do('pause'); f.config.durationMs = 8000; await f.store.tick(); await f.do('start'); }],
    ['one minute more', f => f.store.command('timer', { type: 'adjust', deltaMs: 60000 })], ['a restart', f => f.do('restart')],
    ['off and on', async f => { f.config.actionsEnabled = false; await f.store.tick(); f.config.actionsEnabled = true; await f.store.tick(); }]];
  for (const [name, step] of again) {
    const f = await clock(t); await f.do('start'); await f.do('cancel-actions'); await step(f); assert.ok(f.next(), name);
    await f.pass(70000); assert.deepEqual(f.executed, ['next'], name); assert.equal(f.runtime().actionStatus, 'complete');
  }
});

test('a time chosen while the last actions still run belongs to the next run, whatever becomes of them', async t => {
  const f = await clock(t, { actions: [scene('a', 'welcome'), later(8), scene('b', 'worship')] }); await f.do('start'); await f.pass(11000);
  f.config.durationMs = 5000; await f.store.tick(); f.byHand(); await f.store.tick(); assert.equal(f.runtime().actionStatus, 'cancelled'); assert.match(f.runtime().actionMessage, /Program changed/);
  await f.do('start'); assert.equal(f.next(), '5: a'); await f.pass(5000); assert.deepEqual(f.executed, ['a', 'a']);
});

test('a cancelled timer stays cancelled when Lumen is reopened', async t => {
  const f = await clock(t); await f.do('start'); await f.do('cancel-actions'); await f.store.close(); f.move(2000);
  const reopened = await f.open(); await reopened.tick(); f.move(8000); await reopened.tick(); await reopened.close();
  assert.deepEqual(f.executed, []); assert.equal(reopened.snapshot().timers[0].runtime.actionStatus, 'cancelled');
});

test('before zero nothing a person does blocks the change; what is taken over later is announced no more', async t => {
  const f = await clock(t, { actions: [scene('a', 'welcome'), later(9), scene('b', 'worship'), scene('c', 'notice')], after: after({ outputs: { c: 'stage' } }) });
  await f.do('start'); await f.pass(9000); f.byHand(); await f.pass(2000); assert.deepEqual(f.executed, ['a']); assert.equal(f.next(), '8: b c@stage');
  f.byHand(); await f.store.tick(); assert.equal(f.next(), '8: c@stage'); assert.equal(f.broadcasts.at(-1)?.next?.changes.length, 1, 'the pages hear it');
  await f.pass(8000); assert.deepEqual(f.executed, ['a', 'c@stage']); assert.equal(f.runtime().actionStatus, 'complete');
});

test('someone who changes a screen in the very moment has taken it over; that is no failure', async t => {
  const f = await clock(t, { actions: [scene('a', 'welcome'), later(5), scene('b', 'worship'), scene('c', 'notice')], after: after({ outputs: { c: 'stage' } }) }); await f.do('start'); await f.pass(14800);
  const rename = fs.rename.bind(fs); let saves = 0; mock.method(fs, 'rename', async (from: string, to: string) => { if (++saves === 1) f.byHand(); return rename(from, to); });
  await f.pass(400); assert.deepEqual(f.executed, ['a', 'c@stage']); assert.equal(f.runtime().actionStatus, 'complete');
});

test('a computer that slept past the moment surprises nobody', async t => {
  const f = await clock(t); await f.do('start'); f.move(10000 + 5200); await f.store.tick(); assert.deepEqual(f.executed, []);
  assert.equal(f.runtime().actionStatus, 'skipped'); assert.match(f.runtime().actionMessage, /asleep or too busy/);
  const waiting = await clock(t, { actions: [scene('a', 'welcome'), later(8), scene('b', 'worship')] }); await waiting.do('start'); await waiting.pass(12000); waiting.move(3600000); await waiting.store.tick();
  assert.deepEqual(waiting.executed, ['a']); assert.equal(waiting.runtime().actionStatus, 'skipped'); assert.equal(waiting.next(), null);
});

test('a date acts when it comes, but not when it had passed as it was chosen', async t => {
  const f = await clock(t, { mode: 'date', targetAt: '2027-01-01T00:00:00Z' }); await f.store.tick(); assert.equal(f.next(), '10: next'); await f.pass(10000); assert.deepEqual(f.executed, ['next']);
  f.config.targetAt = '2026-12-31T23:59:59Z'; await f.store.tick(); await f.store.tick(); assert.deepEqual(f.executed, ['next']); assert.equal(f.runtime().actionStatus, 'skipped'); assert.match(f.runtime().actionMessage, /already passed/);
  f.config.targetAt = '2027-01-01T00:01:00Z'; await f.store.tick(); assert.equal(f.next(), '60: next'); await f.do('cancel-actions'); assert.equal(f.next(), null); await f.do('restore-actions'); assert.equal(f.next(), '60: next');
});
