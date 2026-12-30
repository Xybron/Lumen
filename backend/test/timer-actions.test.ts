import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { defaultTimerConfig } from '../../shared/timers.js';
import { FOLLOW_PROGRAM, isTimerRun } from '../../shared/timers.js';
import type { TimerAction, TimerAfter, TimerConfig } from '../../shared/timers.js';
import type { Content } from '../src/schema.js';
import type { RelayHandle } from '../src/ws.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// The station's own files stay away from the repository's data folder.
process.env.LUMEN_DATA_DIR = await testTempDir('lumen-timer-actions-data-');
const { ProductionStore } = await import('../src/production-store.js');
const { initialProduction } = await import('../src/production-schema.js');
const { createTimers } = await import('../src/timers.js');
const { fullScreenChannelScene } = await import('../../shared/channel-scenes.js');

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, label: string, timeout = 6000) {
  for (const end = Date.now() + timeout; !check(); await pause(15)) if (Date.now() > end) throw new Error(`Timed out: ${label}`);
}
const scene = (id: string, sceneId: string): TimerAction => ({ id, type: 'scene', sceneId });
const after = (patch: Partial<TimerAfter> = {}): TimerAfter => ({ enabled: true, when: 'always', outputs: {}, ...patch });
/** A station's clock and Program with two timers, each in its own scene and both in one. The hall follows Program,
 * the stage and the foyer show scenes of their own. */
async function station(t: { after(fn: () => Promise<void>): void }, configs: Partial<TimerConfig>[] = [{}, {}]) {
  const directory = await testTempDir('lumen-timer-actions-');
  const ids = ['first', 'second'], state = initialProduction();
  const timerScene = (id: string) => fullScreenChannelScene({ id, name: id }, `source_${id}`, (prefix: string) => `${prefix}_${id}`);
  state.sources.push(...[...ids, 'slides'].map(id => ({ id: `source_${id}`, name: id, kind: 'channel' as const, channelId: id, loop: false, audio: { volume: 1, muted: true, mode: 'follow' as const, delayMs: 0 } })));
  state.scenes = [...ids.map(id => ({ ...timerScene(id), id: `scene_${id}` })), { id: 'both', name: 'Both', background: '#000000', layers: ids.flatMap(id => timerScene(id).layers) },
    ...['welcome', 'worship', 'notice', 'time_up'].map(id => ({ id, name: id, background: '#223344', layers: [] })), { ...timerScene('slides'), id: 'slides' }];
  state.previewSceneId = 'worship';
  state.outputs = [['hall', 'Auditorium'], ['stage', 'Stage'], ['foyer', 'Foyer']].map(([id, name], index) => ({ id, name, blanked: false, audioEnabled: false,
    ...(index ? { mode: 'scene' as const, scene: structuredClone(state.scenes.find(scene => scene.id === 'notice')!), sceneRunId: `run_${id}` } : { mode: 'program' as const, scene: null }) }));
  await fs.writeFile(path.join(directory, 'production.json'), JSON.stringify(state));
  const production = new ProductionStore(directory); await production.init();
  const content = { channels: ids.map((id, index) => ({ id, name: id, kind: 'timer', playlistId: id, timer: { ...defaultTimerConfig(), durationMs: 300, actionsEnabled: true,
    actions: [scene('next', index ? 'worship' : 'welcome')], ...configs[index] } })), playlists: [] } as unknown as Content;
  content.channels.push({ id: 'slides', name: 'Slides', kind: 'presentation', playlistId: 'deck' } as Content['channels'][number], { id: 'new', name: 'New deck', kind: 'presentation', playlistId: 'deck' } as Content['channels'][number]);
  content.playlists.push({ id: 'deck', name: 'Slides', items: ['part', 'one', 'two'].map(id => ({ id, type: id === 'part' ? 'section' : 'text', title: id, durationMs: 5000 })) } as unknown as Content['playlists'][number]);
  /** The slides that were sent to every screen, by their channel. */
  const sent: string[] = [];
  const relay = { injectRemote: (message: { t: string; channel?: string; payload?: { itemId?: string } }) => { if (message.t === 'state') sent.push(`${message.channel}:${message.payload?.itemId}`); return true; } } as unknown as RelayHandle;
  const timers = await createTimers({ directory, content: async () => content, production, relay });
  t.after(async () => { await timers.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const snapshot = (id: string) => timers.store.snapshot().timers.find(timer => timer.channelId === id)!, runtime = (id = 'first') => snapshot(id).runtime;
  const output = (id: string) => production.get().outputs.find(output => output.id === id)!;
  return { production, timers, content, runtime, sent, output,
    /** What everybody sees: Program, then each screen. */
    seen: () => [production.get().program?.id ?? null, ...['hall', 'stage', 'foyer'].map(id => output(id).mode === 'program' ? 'program' : output(id).scene!.id)].join(' '),
    route: (outputId: string, sceneId: string | null) => production.command(production.get().revision, { type: 'route', outputId, sceneId }),
    blank: (outputId: string, blanked = true) => production.command(production.get().revision, { type: 'blank', outputId, blanked }),
    take: (sceneId: string) => production.command(production.get().revision, { type: 'take', sceneId, transition: 'cut' }),
    start: async (id = 'first') => { await timers.store.command(id, { type: 'reset' }); await timers.store.command(id, { type: 'start' }); },
    ended: (id = 'first') => until(() => runtime(id).finished && !['idle', 'running'].includes(runtime(id).actionStatus) && !snapshot(id).next, `${id} ends`) };
}

test('a timer switches every time it ends, wherever it shows; only on screen, it says why it did not', async t => {
  const s = await station(t, [{}, { after: after({ when: 'on-screen' }) }]);
  for (const from of ['scene_first', 'worship']) {
    await s.take(from); await s.start(); await s.ended();
    assert.equal(s.production.get().program?.id, 'welcome', `from ${from}`); assert.equal(s.runtime().actionStatus, 'complete');
  }
  // What an operator does in between: turn the actions off and on.
  await s.take('worship'); s.content.channels[0].timer!.actionsEnabled = false; await s.timers.store.tick(); await s.start(); await until(() => s.runtime().finished, 'it ends');
  assert.equal(s.production.get().program?.id, 'worship'); assert.equal(s.runtime().actionStatus, 'idle');
  s.content.channels[0].timer!.actionsEnabled = true; await s.start(); await s.ended(); assert.equal(s.production.get().program?.id, 'welcome');
  // The other one has to be seen.
  await s.start('second'); await s.ended('second'); assert.equal(s.production.get().program?.id, 'welcome');
  assert.equal(s.runtime('second').actionStatus, 'skipped'); assert.match(s.runtime('second').actionMessage, /not on a screen when it ended/);
  await s.take('scene_second'); await s.start('second'); await s.ended('second');
  assert.equal(s.production.get().program?.id, 'worship'); assert.equal(s.runtime('second').actionStatus, 'complete');
});

test('each action changes its own screen and nothing else', async t => {
  const s = await station(t, [{ actions: [scene('a', 'welcome'), scene('b', 'time_up'), { id: 'w', type: 'wait', seconds: .4 }, scene('c', FOLLOW_PROGRAM)], after: after({ outputs: { b: 'stage', c: 'stage' } }) }]);
  await s.take('worship'); const before = s.production.get(); await s.start();
  await until(() => s.output('stage').scene?.id === 'time_up', 'the stage'); assert.equal(s.seen(), 'welcome program time_up notice');
  assert.ok(isTimerRun(s.output('stage').sceneRunId), 'the engine sees that a timer did it'); assert.ok(isTimerRun(s.production.get().programTransition?.id));
  await s.ended(); assert.equal(s.seen(), 'welcome program program notice', 'and afterwards the stage follows Program again'); assert.equal(s.output('stage').sceneRunId, undefined);
  assert.equal(s.production.get().previewSceneId, before.previewSceneId); assert.equal(s.runtime().actionStatus, 'complete');
});

test('a message for the stage leaves Program alone, and a blanked screen stays blank', async t => {
  const s = await station(t, [{ actions: [scene('a', 'time_up')], after: after({ outputs: { a: 'stage' } }) }]);
  await s.take('worship'); await s.blank('stage'); const run = s.production.get().programTransition!.id;
  await s.start(); await s.ended();
  assert.equal(s.seen(), 'worship program time_up notice'); assert.equal(s.production.get().programTransition!.id, run); assert.equal(s.output('stage').blanked, true);
});

test('only on screen means Program or any screen with its own scene, but not a blanked one', async t => {
  const s = await station(t, [{ after: after({ when: 'on-screen' }) }]), run = async () => { await s.take('worship'); await s.start(); await s.ended(); return s.production.get().program?.id; };
  assert.equal(await run(), 'worship'); await s.route('foyer', 'scene_first'); assert.equal(await run(), 'welcome');
  await s.blank('foyer'); assert.equal(await run(), 'worship'); assert.equal(s.runtime().actionStatus, 'skipped');
  await s.blank('foyer', false); assert.equal(await run(), 'welcome');
});

test('what fails on one screen never keeps a change from another, and is reported', async t => {
  const s = await station(t, [{ actions: [scene('a', 'deleted'), scene('b', 'time_up'), scene('c', 'welcome')], after: after({ outputs: { a: 'stage', b: 'stage' } }) },
    { actions: [scene('a', 'time_up'), scene('b', 'worship')], after: after({ outputs: { a: 'sold' } }) }]);
  // It is said at once, while the other screens still have their turn.
  await s.start(); await s.ended(); await until(() => s.production.get().program?.id === 'welcome', 'Program');
  assert.equal(s.seen(), 'welcome program notice notice', 'the rest for that screen is not guessed'); assert.equal(s.runtime().actionStatus, 'error'); assert.match(s.runtime().actionMessage, /chosen scene was deleted/);
  await s.start('second'); await s.ended('second'); await until(() => s.production.get().program?.id === 'worship', 'Program');
  assert.equal(s.seen(), 'worship program notice notice', 'a removed screen never means Program'); assert.equal(s.runtime('second').actionStatus, 'error'); assert.match(s.runtime('second').actionMessage, /chosen screen was removed/);
});

test('changing a screen yourself stops what was still to come there, and only there', async t => {
  const wait = { id: 'w', type: 'wait' as const, seconds: .5 }, steps = [scene('a', 'welcome'), scene('b', 'time_up'), wait, scene('c', 'worship'), scene('d', 'notice')];
  const s = await station(t, [{ actions: steps, after: after({ outputs: { b: 'stage', d: 'stage' } }) }]);
  const half = async () => { await s.start(); await until(() => s.output('stage').scene?.id === 'time_up', 'the first half'); };
  await half(); await s.route('stage', 'both'); await s.ended();
  assert.equal(s.seen(), 'worship program both notice'); assert.equal(s.runtime().actionStatus, 'complete');
  await half(); await s.take('scene_first'); await s.ended();
  assert.equal(s.seen(), 'scene_first program notice notice'); assert.equal(s.runtime().actionStatus, 'complete');
  await half(); await s.take('scene_first'); await s.route('stage', null); await s.ended();
  assert.equal(s.seen(), 'scene_first program program notice'); assert.equal(s.runtime().actionStatus, 'cancelled'); assert.match(s.runtime().actionMessage, /Program and Stage changed|Stage changed|Program changed/);
});

test('a presentation on a screen starts from its first slide, unless people are following it elsewhere', async t => {
  const show = (channelId: string): TimerAction => ({ id: 'p', type: 'presentation', channelId });
  const s = await station(t, [{ actions: [show('slides')], after: after({ outputs: { p: 'stage' } }) }, { actions: [show('new')], after: after({ outputs: { p: 'foyer' } }) }]);
  const run = async (id = 'first') => { s.sent.length = 0; await s.start(id); await s.ended(id); assert.equal(s.runtime(id).actionStatus, 'complete', s.runtime(id).actionMessage); return s.sent.join(); };
  assert.equal(await run(), 'slides:one'); assert.equal(s.output('stage').scene?.id, 'slides');
  assert.equal(await run(), 'slides:one', 'the stage alone shows it: again from the beginning');
  await s.route('foyer', 'slides'); assert.equal(await run(), ''); await s.route('foyer', null);
  await s.take('slides'); await s.route('stage', 'notice'); assert.equal(await run(), ''); assert.equal(s.output('stage').scene?.id, 'slides');
  // One without a scene gets a full-screen one, once. Program and the presentation's own scene choice stay as they are.
  const { scenes, channelScenes } = s.production.get(); await run('second'); await run('second');
  assert.equal(s.production.get().scenes.length, scenes.length + 1); assert.deepEqual(s.production.get().channelScenes, channelScenes); assert.equal(s.production.get().program?.id, 'slides');
  // On Program the timer decides, also when it is already there.
  s.content.channels[0].timer!.after!.outputs = {}; const before = s.production.get().programTransition!.id;
  assert.equal(await run(), 'slides:one'); assert.notEqual(s.production.get().programTransition!.id, before, 'its video plays again');
});

test('someone saving in Studio while a timer ends neither stops its scene change nor is refused by it', async t => {
  const s = await station(t);
  for (const run of [1, 2]) {
    await s.take('scene_first'); await s.start();
    let working = true; const refused: string[] = [];
    // Two saves are always on their way, as while someone drags a slider.
    const people = [1, 2].map(async () => { while (working) await s.production.save({ ...s.production.get(), masterVolume: Math.random() }).catch(error => { refused.push(error.message); }); });
    await until(() => s.runtime().finished, 'the timer ends'); await until(() => s.runtime().actionStatus !== 'running', 'its action ends');
    working = false; await Promise.all(people);
    assert.equal(s.runtime().actionStatus, 'complete', `run ${run}: ${s.runtime().actionMessage}`);
    assert.equal(s.production.get().program?.id, 'welcome');
  }
  // A change someone started just before the timer switched still applies afterwards.
  await s.take('scene_first'); await s.start();
  const before = s.production.get(); await s.ended();
  const saved = await s.production.save({ ...before, masterVolume: .25 });
  assert.equal(saved.masterVolume, .25); assert.equal(saved.program?.id, 'welcome', 'saving never brings the timer back');
});

test('of two timers in one scene both act, or the one whose scene was left says so', async t => {
  for (const when of ['always', 'on-screen'] as const) {
    const s = await station(t, [{}, { durationMs: 900, after: after({ when }) }]);
    await s.take('both'); await s.start('first'); await s.start('second');
    await s.ended('first'); assert.equal(s.production.get().program?.id, 'welcome');
    await s.ended('second'); assert.equal(s.production.get().program?.id, when === 'always' ? 'worship' : 'welcome');
    assert.equal(s.runtime('second').actionStatus, when === 'always' ? 'complete' : 'skipped');
  }
});

test('saving an older Studio document never takes a screen back from a timer', async t => {
  const s = await station(t, [{ actions: [scene('a', 'time_up')], after: after({ outputs: { a: 'stage' } }) }]);
  const before = s.production.get(); await s.start(); await s.ended();
  const saved = await s.production.save({ ...before, masterVolume: .25 });
  assert.equal(saved.masterVolume, .25); assert.equal(saved.outputs[1].scene?.id, 'time_up');
});

test('a renamed scene still opens; a deleted one is given as the reason', async t => {
  const s = await station(t);
  await s.take('scene_first'); await s.start();
  const renamed = s.production.get(); renamed.scenes.find(scene => scene.id === 'welcome')!.name = 'Good morning'; await s.production.save(renamed);
  await s.ended(); assert.equal(s.production.get().program?.name, 'Good morning');
  await s.take('scene_first'); await s.start();
  const removed = s.production.get(); removed.scenes = removed.scenes.filter(scene => scene.id !== 'welcome'); await s.production.save(removed);
  await s.ended(); assert.equal(s.runtime().actionStatus, 'error'); assert.match(s.runtime().actionMessage, /chosen scene was deleted/);
  assert.equal(s.production.get().program?.id, 'scene_first');
});
