import test from 'node:test';
import assert from 'node:assert/strict';
import { createTimerStartNotices } from '../../frontend/src/lib/timer-start-notices';
import { defaultTimerConfig } from '../../shared/timers.js';
import type { TimerState } from '../../shared/timers';

function state(): TimerState {
  return { epoch: 'station', revision: 1, serverNow: 10000, timers: [{ channelId: 'new-year', name: 'New Year', config: defaultTimerConfig(), onProgram: false, runtime: {
    channelId: 'new-year', generation: 1, running: false, started: false, valueMs: 300000, anchorMs: 10000, finished: false, fired: false, actionStatus: 'idle', actionIndex: 0, actionMessage: '',
  } }] };
}
function started(before: TimerState) { const next = structuredClone(before); next.revision++; next.timers[0].runtime.running = next.timers[0].runtime.started = true; return next; }

test('notifies a real start once and updates the same toast after automatic Program succeeds', () => {
  const observe = createTimerStartNotices(), ready = state();
  ready.timers[0].config.schedule!.takeOnStart = true;
  ready.timers[0].runtime.schedule = { status: 'armed', armedAt: 9000, startAt: 10000, message: '' };
  assert.deepEqual(observe(ready), []);
  const running = started(ready); running.timers[0].runtime.generation++; running.timers[0].runtime.schedule!.status = 'started';
  const [notice] = observe(running); assert.equal(notice.title, 'New Year started'); assert.equal(notice.description, 'Sending to Program…');
  assert.deepEqual(observe(structuredClone(running)), []);
  const live = structuredClone(running); live.revision++; live.timers[0].onProgram = true;
  assert.deepEqual(observe(live), [{ ...notice, description: 'Now on Program.' }]);
  assert.deepEqual(observe(live), []);
});

test('reports a failed automatic Program take without claiming it is live', () => {
  const observe = createTimerStartNotices(), ready = state(); observe(ready);
  const running = started(ready); running.timers[0].config.schedule!.takeOnStart = true;
  running.timers[0].runtime.schedule = { status: 'started', armedAt: 9000, startAt: 10000, message: 'Timer started, but could not go to Program: engine unavailable.' };
  const [notice] = observe(running); assert.equal(notice.warning, true); assert.match(notice.description, /could not go to Program/);
});

test('suppresses initial, recovered, stale and missed starts', () => {
  const initial = createTimerStartNotices(); assert.deepEqual(initial(started(state())), []);
  const observe = createTimerStartNotices(), ready = state(); observe(ready);
  const late = started(ready); late.serverNow = 30000; assert.deepEqual(observe(late), []);
  const recovered = started(state()); recovered.epoch = 'restarted-station'; assert.deepEqual(observe(recovered), []);
  const missedObserver = createTimerStartNotices(); missedObserver(ready);
  const missed = started(ready); missed.timers[0].runtime.schedule = { status: 'missed', startAt: 10000, armedAt: 9000, message: 'Missed' };
  assert.deepEqual(missedObserver(missed), []);
});

test('supports manual starts and resumes without treating a time adjustment as a start', () => {
  const observe = createTimerStartNotices(), ready = state(); observe(ready);
  const running = started(ready); assert.equal(observe(running)[0].title, 'New Year started');
  const adjusted = structuredClone(running); adjusted.revision++; adjusted.timers[0].runtime.generation++; adjusted.timers[0].runtime.valueMs += 60000;
  assert.deepEqual(observe(adjusted), []);
  const paused = structuredClone(adjusted); paused.revision++; paused.timers[0].runtime.running = false; observe(paused);
  const resumed = started(paused); assert.equal(observe(resumed)[0].title, 'New Year resumed');
});
