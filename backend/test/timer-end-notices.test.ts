import test from 'node:test';
import assert from 'node:assert/strict';
import { createTimerEndNotices, openTimer } from '../../frontend/src/lib/timer-end-notices';
import { changeLine, changeWords, list, missingLine, noChange, screenLabel } from '../../frontend/src/lib/timer-actions';
import { defaultTimerConfig, FOLLOW_PROGRAM, nextChanges } from '../../shared/timers.js';
import type { TimerChange, TimerConfig, TimerRuntime, TimerState } from '../../shared/timers';

const names = { scenes: [{ id: 'welcome', name: 'Welcome' }], channels: [{ id: 'slides', name: 'Announcements' }], outputs: [{ id: 'stage', name: 'Stage' }, { id: 'broadcast', name: 'Program' }] };
const config = (patch: Partial<TimerConfig> = {}): TimerConfig => ({ ...defaultTimerConfig(), actionsEnabled: true, actions: [{ id: 'next', type: 'scene', sceneId: 'welcome' }], ...patch });
function state(revision: number, runtime: Partial<TimerRuntime> = {}, patch: Partial<TimerConfig> = {}): TimerState {
  return { epoch: 'station', revision, serverNow: revision * 1000, timers: [{ channelId: 'countdown', name: 'Countdown', config: config(patch), onProgram: false, onScreen: false, next: null, runtime: {
    channelId: 'countdown', generation: 1, running: true, started: true, valueMs: 5000, anchorMs: 0, finished: false, fired: false, actionStatus: 'idle', actionIndex: -1, actionMessage: '', ...runtime } }] };
}
const observer = () => createTimerEndNotices(() => names);
const skipped = { finished: true, actionStatus: 'skipped' as const, actionMessage: 'It was not on a screen.' };

test('an end action that could not run is reported once, with its scene and the reason', () => {
  const observe = observer(); assert.deepEqual(observe(state(1)), []);
  assert.deepEqual(observe(state(2, skipped)), [{ id: 'timer-end-countdown', title: 'Countdown did not switch Program to Welcome', description: 'It was not on a screen.' }]);
  assert.deepEqual(observe(state(3, skipped)), []);
  // Reset, started and ended the same way again: a new run is a new notice, even if the page missed the steps between.
  assert.equal(observe(state(4, { ...skipped, generation: 3 })).length, 1);
  assert.equal(observe(state(5, { generation: 4, finished: true, actionStatus: 'error', actionMessage: 'The scene was deleted.' }))[0].description, 'The scene was deleted.');
});

test('actions that ran, were stopped by someone, or belong to the past are not reported', () => {
  for (const actionStatus of ['running', 'complete', 'cancelled'] as const) {
    const observe = observer(); observe(state(1)); assert.deepEqual(observe(state(2, { actionStatus })), []);
  }
  assert.deepEqual(observer()(state(1, skipped)), [], 'a page that opens afterwards');
  const restarted = observer(); restarted(state(1)); assert.deepEqual(restarted({ ...state(2, skipped), epoch: 'after a restart' }), []);
  const late = observer(); late(state(5)); assert.deepEqual(late(state(4, skipped)), [], 'an answer that arrives out of order');
});

test('the timer’s own page says it already', () => {
  const observe = observer(); observe(state(1)); openTimer.value = 'countdown';
  try { assert.deepEqual(observe(state(2, skipped)), []); } finally { openTimer.value = null; }
  assert.deepEqual(observe(state(3, skipped)), [], 'leaving that page does not bring it back');
});

test('the notice names the screen that failed, or none when several did not switch', () => {
  const actions: TimerConfig['actions'] = [{ id: 'main', type: 'scene', sceneId: 'welcome' }, { id: 'w', type: 'wait', seconds: 5 }, { id: 'up', type: 'scene', sceneId: 'gone' }, { id: 'back', type: 'scene', sceneId: FOLLOW_PROGRAM }];
  const title = (runtime: Partial<TimerRuntime>, outputs: Record<string, string> = { up: 'stage', back: 'stage' }) => {
    const observe = observer(), patch = { actions, after: { enabled: true, when: 'always' as const, outputs } }; observe(state(1, {}, patch)); return observe(state(2, runtime, patch))[0].title;
  };
  assert.equal(title(skipped), 'Countdown did not switch anything'); assert.equal(title({ ...skipped, actionStatus: 'error', actionFailed: 'up' }), 'Countdown did not switch Stage', 'why is in its text');
  assert.equal(title({ ...skipped, actionStatus: 'error', actionFailed: 'back' }), 'Countdown did not switch Stage back to Program');
  assert.equal(title({ ...skipped, actionStatus: 'error', actionFailed: 'main' }), 'Countdown did not switch Program to Welcome');
  assert.equal(title({ ...skipped, actionStatus: 'error', actionFailed: 'up' }, { up: 'removed' }), 'Countdown did not switch a screen');
});

test('a change is said in the same words everywhere, also when something was deleted', () => {
  const words = (change: Partial<TimerChange>) => changeWords({ id: 'x', type: 'scene', sceneId: 'welcome', outputId: null, ...change } as TimerChange, names), line = (change: Partial<TimerChange>) => changeLine(words(change));
  assert.equal(line({}), 'Program switches to Welcome'); assert.equal(line({ outputId: 'stage' }), 'Stage switches to Welcome');
  assert.equal(line({ outputId: 'broadcast' }), 'the “Program” screen switches to Welcome', 'a screen of that name is not Program');
  assert.equal(line({ outputId: 'stage', sceneId: FOLLOW_PROGRAM }), 'Stage switches back to Program'); assert.equal(words({ outputId: 'stage', sceneId: FOLLOW_PROGRAM }).what, 'Back to Program'); assert.equal(words({}).what, 'Welcome');
  assert.deepEqual(['Stage', 'Program', ' program '].map(screenLabel), ['Stage', 'Program (screen)', 'program (screen)']);
  assert.equal(line({ outputId: 'stage', type: 'presentation', channelId: 'slides' }), 'Stage switches to Announcements');
  assert.equal(line({ sceneId: 'gone' }), 'The scene chosen for Program was deleted'); assert.equal(line({ outputId: 'stage', type: 'presentation', channelId: 'gone' }), 'The presentation chosen for Stage was deleted');
  assert.equal(line({ outputId: 'gone' }), 'The screen chosen for Welcome was removed'); assert.equal(line({ outputId: 'gone', sceneId: FOLLOW_PROGRAM }), 'The screen chosen for an action was removed');
  assert.equal(noChange([words({})]), 'Program won’t switch to Welcome'); assert.equal(noChange([words({}), words({ outputId: 'stage' })]), 'nothing will switch');
  assert.deepEqual([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map(list), ['', 'a', 'a and b', 'a, b and c']);
});

test('what happens first is everything up to the next Wait, however long that takes to come', () => {
  const change = (id: string): TimerChange => ({ id, type: 'scene', sceneId: 'welcome', outputId: null }), wait = (seconds: number) => ({ id: `w${seconds}`, type: 'wait' as const, seconds });
  assert.deepEqual(nextChanges([wait(5), wait(2), change('a'), change('b'), wait(9), change('c')], 1000), { at: 8000, changes: [change('a'), change('b')] });
  assert.deepEqual(nextChanges([change('a')]), { at: 0, changes: [change('a')] }); assert.equal(nextChanges([]), null); assert.equal(nextChanges([wait(5)], 1000), null);
});

test('a workflow starts, and switches nothing in words', () => {
  const opening = { id: 'workflow', type: 'workflow', workflowId: 'opening', outputId: null } as const, known = { ...names, workflows: [{ id: 'opening', name: 'Sunday opening' }] };
  const words = changeWords(opening, known), scene = changeWords({ id: 'x', type: 'scene', sceneId: 'welcome', outputId: null }, known);
  assert.equal(changeLine(words), 'Sunday opening starts'); assert.equal(noChange([words]), 'Sunday opening won’t start');
  assert.equal(noChange([scene]), 'Program won’t switch to Welcome'); assert.equal(noChange([scene, words]), 'nothing will happen'); assert.equal(noChange([scene, scene]), 'nothing will switch');
  assert.equal(changeLine(changeWords(opening, names)), 'its workflow starts', 'its name is not known here');
  const gone = changeWords({ ...opening, workflowId: 'gone' }, known);
  assert.equal(changeLine(gone), 'The workflow chosen for it was deleted'); assert.equal(missingLine(gone), 'The workflow chosen for it was deleted, so it won’t start.');
  assert.equal(missingLine(changeWords({ id: 'x', type: 'scene', sceneId: 'gone', outputId: null }, known)), 'The scene chosen for Program was deleted, so it won’t switch.');
  const title = (list: TimerConfig['actions'], runtime: Partial<TimerRuntime>, workflow = 'opening') => {
    const observe = createTimerEndNotices(() => known), patch = { actions: list, after: { enabled: true, when: 'always' as const, outputs: {}, workflow } };
    observe(state(1, {}, patch)); return observe(state(2, { ...skipped, ...runtime }, patch))[0].title;
  };
  assert.equal(title([], {}), 'Countdown did not start Sunday opening'); assert.equal(title([], {}, 'gone'), 'Countdown did not start its workflow');
  assert.equal(title([{ id: 'main', type: 'scene', sceneId: 'welcome' }], { actionStatus: 'error', actionFailed: 'workflow' }), 'Countdown did not start Sunday opening');
});
