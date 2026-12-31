import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express from 'express';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { defaultTimerConfig, FOLLOW_PROGRAM } from '../../shared/timers.js';
import type { TimerAction, TimerConfig } from '../../shared/timers.js';
import { onceRun, PROGRAM } from '../../shared/workflows.js';
import type { VideoShowing, WorkflowCard, WorkflowInput, WorkflowNews, WorkflowShows, WorkflowWhen } from '../../shared/workflows.js';
import type { Content } from '../src/schema.js';
import type { RelayHandle } from '../src/ws.js';

const data = await testTempDir('lumen-workflows-data-');
process.env.LUMEN_DATA_DIR = data;
const { initDb, getDb } = await import('../src/db.js');
const { createUser, login, SESSION_COOKIE } = await import('../src/auth.js');
const { ProductionError, ProductionStore } = await import('../src/production-store.js');
const { initialProduction } = await import('../src/production-schema.js');
const { createTimers } = await import('../src/timers.js');
const { createWorkflows } = await import('../src/workflows.js');
const { fullScreenChannelScene } = await import('../../shared/channel-scenes.js');
initDb(); createUser('volunteer', 'Volunteer', 'a-password', false);
const admin = login('admin', 'admin')!.sessionId, volunteer = login('volunteer', 'a-password')!.sessionId;
test.after(() => { getDb().close(); });

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, label: string, timeout = 6000) {
  for (const end = Date.now() + timeout; !check(); await pause(10)) if (Date.now() > end) throw new Error(`Timed out: ${label}`);
}
const card = (id: string, shows: WorkflowShows | string = id, outputId: string | null = null): WorkflowCard => ({ id, kind: 'show', shows: typeof shows === 'string' ? { type: 'scene', sceneId: shows } : shows, outputId, x: 0, y: 0 });
function flow(cards: WorkflowCard[], ...lines: string[]): WorkflowInput {
  return { name: 'Opening', cards: [{ id: 'start', kind: 'start', x: 0, y: 0 }, ...cards], lines: lines.map(text => {
    const [, from, to, when] = /^(\w+) > (\w+) @ (\w+)$/.exec(text)!;
    return { id: `${from}-${to}`, from, to, when: (/^\d+$/.test(when) ? Number(when) : when) as WorkflowWhen };
  }) };
}
/** Program, three screens (the hall follows Program), two presentations and a timer. The engine is what the test says. */
async function station(t: { after(fn: () => Promise<void>): void }, engine: { ready?: boolean; prepare?: () => Promise<void> } = {}) {
  const directory = await testTempDir('lumen-workflows-'), state = initialProduction(), ids = ['clock', 'slides', 'other'];
  state.sources.push(...ids.map(id => ({ id: `source_${id}`, name: id, kind: 'channel' as const, channelId: id, loop: false, audio: { volume: 1, muted: true, mode: 'follow' as const, delayMs: 0 } })));
  state.scenes = [...['welcome', 'video', 'notice'].map(id => ({ id, name: `The ${id}`, background: '#223344', layers: [] })), { ...fullScreenChannelScene({ id: 'slides', name: 'Slides' }, 'source_slides', (prefix: string) => `${prefix}_slides`), id: 'slides_scene' }];
  state.previewSceneId = 'notice';
  state.outputs = [['hall', 'Auditorium'], ['stage', 'Stage'], ['foyer', 'Foyer']].map(([id, name], index) => ({ id, name, blanked: false, audioEnabled: false,
    ...(index ? { mode: 'scene' as const, scene: structuredClone(state.scenes[2]), sceneRunId: `run_${id}` } : { mode: 'program' as const, scene: null }) }));
  await fs.writeFile(path.join(directory, 'production.json'), JSON.stringify(state));
  const production = new ProductionStore(directory); await production.init();
  const content = { channels: [{ id: 'clock', name: 'Countdown', kind: 'timer', playlistId: 'clock', timer: { ...defaultTimerConfig(), durationMs: 300 } }, { id: 'slides', name: 'Slides', kind: 'presentation', playlistId: 'deck' }, { id: 'other', name: 'Scripture', kind: 'scripture', playlistId: 'deck' }],
    playlists: [{ id: 'deck', name: 'Slides', items: [['part', 'section', 'Part'], ['one', 'text', 'First'], ['two', 'text', '']].map(([id, type, title]) => ({ id, type, title, body: '', durationMs: 5000 })) }] } as unknown as Content;
  const sent: string[] = [], news: WorkflowNews[] = [], film: Record<string, VideoShowing> = {}, listeners = new Set<() => void>(), slideNow: Record<string, Record<string, unknown>> = {};
  const relay = { getChannelSnapshot: (channel: string) => slideNow[channel] ?? null, injectRemote: (message: { t: string; channel?: string; payload?: { itemId?: string } }) => {
    if (message.t === 'state') sent.push(`${message.channel}:${message.payload?.itemId}`); if (message.t === 'workflow-state') news.push(message.payload as WorkflowNews); return true;
  } } as unknown as RelayHandle;
  const workflows = await createWorkflows({ directory, content: async () => content, production, relay, programReady: () => engine.ready ?? true, prepareProgram: engine.prepare ?? (async () => {}),
    videos: () => ({ at: Date.now(), showings: film }), onVideos: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } });
  const timers = await createTimers({ directory, content: async () => content, production, relay, startWorkflow: workflows.startByTimer });
  const app = express(); app.use(express.json()); app.use('/api', workflows.router);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await timers.close(); await workflows.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/workflows`;
  const call = async (method: string, route = '', body?: unknown, session = admin) => {
    const answer = await fetch(base + route, { method, headers: { ...(session && { Cookie: `${SESSION_COOKIE}=${session}` }), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: answer.status, body: await answer.json() };
  };
  const place = (id: string) => id === PROGRAM ? production.get().programTransition?.id : production.get().outputs.find(output => output.id === id)!.sceneRunId;
  return { directory, production, workflows, timers, content, sent, news, slideNow, call, run: workflows.run, place,
    seen: () => [production.get().program?.id ?? null, ...['stage', 'foyer'].map(id => { const output = production.get().outputs.find(output => output.id === id)!; return output.mode === 'program' ? 'program' : output.scene!.id; })].join(' '),
    /** The engine says something about the video on a screen. */
    says: (id: string, state: VideoShowing['state'], leftMs: number | null = null) => { film[id] = { run: place(id)!, state, atMs: 0, leftMs }; for (const listener of listeners) listener(); },
    take: (sceneId: string) => production.command(production.get().revision, { type: 'take', sceneId, transition: 'cut' }),
    keep: async (input: WorkflowInput) => (await workflows.library.create(input)).id,
    /** The timer counts down to nothing, with these actions after it. */
    countDown: async (after: { actions?: TimerAction[]; workflow?: string }) => {
      const timer = { ...defaultTimerConfig(), durationMs: 300, actions: after.actions ?? [], after: { enabled: true, when: 'always', outputs: {}, workflow: after.workflow } } as TimerConfig;
      content.channels[0].timer = timer; await timers.store.command('clock', { type: 'reset' }); await timers.store.command('clock', { type: 'start' });
    },
    clock: () => timers.store.snapshot().timers[0] };
}

test('the countdown ends, the church video plays, and the welcome stays', async t => {
  const s = await station(t), id = await s.keep(flow([card('video'), card('stage', FOLLOW_PROGRAM, 'stage'), card('welcome'), card('slide', { type: 'slide', channelId: 'slides', itemId: 'two' }, 'foyer')], 'start > video @ now', 'start > stage @ now', 'video > welcome @ end', 'welcome > slide @ next'));
  await s.countDown({ workflow: id });
  await until(() => !!s.clock().next, 'the warning'); assert.deepEqual(s.clock().next!.changes, [{ id: 'workflow', type: 'workflow', workflowId: id, outputId: null }]);
  await until(() => s.clock().runtime.actionStatus === 'complete', 'the timer'); assert.equal(s.seen(), 'video program notice');
  assert.deepEqual(onceRun(s.place(PROGRAM)), { fromMs: 0 }); assert.equal(s.run()!.timer, 'clock');
  assert.deepEqual(s.run()!.names, { start: 'Start', video: 'The video', stage: 'Follow Program', welcome: 'The welcome', slide: 'Slide 2' });
  s.says(PROGRAM, 'playing'); await pause(30); assert.equal(s.seen(), 'video program notice');
  s.says(PROGRAM, 'ended'); await until(() => s.seen() === 'welcome program notice', 'the welcome'); assert.equal(onceRun(s.place(PROGRAM)), null, 'its videos do as they are set');
  const { id: run, step } = s.run()!; assert.equal((await s.call('POST', '/run', { type: 'next', run, step })).body.run.state, 'done');
  assert.equal(s.seen(), 'welcome program slides_scene'); assert.deepEqual(s.sent, ['slides:two']);
  assert.equal(s.production.get().previewSceneId, 'notice', 'Preview is the operator’s'); assert.equal(s.news.at(-1)!.run!.state, 'done');
});

test('a time begins when a video that ends has ended, by what is saved as its card comes', async t => {
  const s = await station(t), deck = s.content.playlists[0].items as unknown as { id: string; type: string; title: string; body: string; durationMs: number; background?: object }[];
  const video = (loop?: boolean) => ({ kind: 'video', src: 'media/a.mp4', ...(loop !== undefined && { loop }) }), slide = (id: string, type: string, loop?: boolean) => { deck.push({ id, type, title: id, body: '', durationMs: 5000, background: video(loop) }); };
  slide('film', 'video', false); slide('round', 'video'); slide('verse', 'text', false);
  /** Starts with this card, and says what its 30 seconds wait for. */
  async function waits(shows: WorkflowShows | string, outputId: string | null = null) {
    const id = await s.keep(flow([card('a', shows, outputId), card('b', 'welcome')], 'start > a @ now', 'a > b @ 30000')); await s.call('POST', `/${id}/start`);
    const [wait] = s.run()!.path.waits; return [wait.kind, wait.then ?? null, !!onceRun(s.place(outputId ?? PROGRAM))];
  }
  const after = ['after', null, false], end = ['end', 30_000, true], onSlide = (itemId: string): WorkflowShows => ({ type: 'slide', channelId: 'slides', itemId });
  assert.deepEqual(await waits(onSlide('one')), after); assert.deepEqual(await waits(onSlide('film')), end); assert.deepEqual(await waits(onSlide('film'), 'stage'), end);
  assert.deepEqual(await waits(onSlide('round')), after, 'one that goes round never ends'); assert.deepEqual(await waits(onSlide('verse')), end, 'also one behind words');
  deck.find(({ id }) => id === 'film')!.background = video(true); assert.deepEqual(await waits(onSlide('film')), after, 'someone switched Loop on');
  assert.deepEqual(await waits('welcome'), after); assert.deepEqual(await waits(FOLLOW_PROGRAM, 'stage'), after);
  // A presentation in a scene counts with the slide it is on, unless it is hidden or moves on by itself.
  s.slideNow.slides = { itemId: 'verse', index: 5, mode: 'manual', playing: false }; assert.deepEqual(await waits('slides_scene'), end);
  s.slideNow.slides = { index: 5 }; assert.deepEqual(await waits('slides_scene'), end); s.slideNow.slides = { itemId: 'verse', mode: 'auto', playing: true }; assert.deepEqual(await waits('slides_scene'), after);
  s.slideNow.slides = { itemId: 'verse', blanked: true }; assert.deepEqual(await waits('slides_scene'), after); s.slideNow.slides = { itemId: 'one' }; assert.deepEqual(await waits('slides_scene'), after);
  // For everyone who watches, the time is the video’s and the seconds after it.
  await waits(onSlide('verse')); s.says(PROGRAM, 'playing', 18_000); await until(() => s.news.at(-1)!.run!.path.waits[0].at !== null, 'the countdown'); const { at } = s.news.at(-1)!.run!.path.waits[0]; assert.ok(Math.abs(at! - Date.now() - 48_000) < 500);
  s.says(PROGRAM, 'ended', 0); await until(() => s.run()!.path.waits[0].kind === 'after', 'its end'); assert.ok(s.run()!.path.waits[0].at! - Date.now() <= 30_000); assert.equal(s.seen(), 'slides_scene program notice', 'its last picture stays');
});

test('what someone does in Studio comes first', async t => {
  const s = await station(t), id = await s.keep(flow([card('video'), card('welcome')], 'start > video @ now', 'video > welcome @ end'));
  await s.call('POST', `/${id}/start`); s.says(PROGRAM, 'playing'); await s.take('notice'); await until(() => s.run()!.state === 'paused', 'it waits');
  assert.deepEqual(s.run()!.why, { kind: 'changed', places: [PROGRAM] }); assert.equal(s.seen(), 'notice notice notice');
  await s.call('POST', '/run', { type: 'continue', run: s.run()!.id }); assert.equal(s.seen(), 'video notice notice');
  // So does a timer that switches Program itself.
  await s.countDown({ actions: [{ id: 'a', type: 'scene', sceneId: 'notice' }] }); await until(() => s.run()!.state === 'paused', 'it waits again'); assert.equal(s.seen(), 'notice notice notice');
  await s.call('POST', '/run', { type: 'stop', run: s.run()!.id }); assert.equal(s.run(), null); assert.equal(s.seen(), 'notice notice notice');
});

test('cards for things that are gone say so, and the rest goes on', async t => {
  const s = await station(t), gone = [card('a', 'deleted'), card('b', { type: 'slide', channelId: 'slides', itemId: 'deleted' }), card('c', { type: 'slide', channelId: 'deleted', itemId: 'one' }), card('d', 'welcome', 'sold'), card('e', { type: 'slide', channelId: 'other', itemId: 'one' }), card('f', { type: 'slide', channelId: 'slides', itemId: 'part' })];
  for (const [index, reason] of [/scene was deleted/, /slide was deleted/, /presentation was deleted/, /screen was removed/, /presentation was deleted/, /slide was deleted/].entries()) {
    const id = await s.keep(flow([gone[index], card('welcome')], `start > ${gone[index].id} @ now`, `${gone[index].id} > welcome @ 60000`));
    const { body } = await s.call('POST', `/${id}/start`); assert.match(body.run.passed.message, reason); assert.equal(body.run.passed.card, gone[index].id); assert.equal(s.seen(), 'welcome notice notice'); await s.take('notice');
  }
  assert.deepEqual(s.sent, []);
});

test('a slide goes to every screen that shows its presentation', async t => {
  const s = await station(t); await s.production.automaticRoute('stage', { sceneId: 'slides_scene' }, () => {});
  const id = await s.keep(flow([card('one', { type: 'slide', channelId: 'slides', itemId: 'one' }), card('two', { type: 'slide', channelId: 'slides', itemId: 'two' })], 'start > one @ now', 'one > two @ next'));
  await s.call('POST', `/${id}/start`); const before = s.place(PROGRAM); await s.call('POST', '/run', { type: 'next', run: s.run()!.id, step: s.run()!.step });
  assert.deepEqual(s.sent, ['slides:one', 'slides:two']); assert.equal(s.seen(), 'slides_scene slides_scene notice'); assert.notEqual(s.place(PROGRAM), before, 'the same scene again, so that its video plays');
});

test('a timer that can’t start its workflow says why, and starts none over someone’s own change', async t => {
  const s = await station(t); mock.method(console, 'error', () => {}); t.after(async () => { mock.restoreAll(); });
  const ended = () => until(() => s.clock().runtime.finished && !['idle', 'running'].includes(s.clock().runtime.actionStatus), 'the timer');
  await s.countDown({ workflow: 'deleted' }); await ended(); assert.equal(s.clock().runtime.actionStatus, 'error'); assert.equal(s.clock().runtime.actionFailed, 'workflow'); assert.match(s.clock().runtime.actionMessage, /workflow was deleted/);
  const empty = await s.keep(flow([card('video')])); await s.countDown({ workflow: empty }); await ended(); assert.match(s.clock().runtime.actionMessage, /“Opening” has nothing to show yet/);
  // A scene that is gone is no reason to leave people without the rest.
  const id = await s.keep(flow([card('video')], 'start > video @ now'));
  await s.countDown({ actions: [{ id: 'a', type: 'scene', sceneId: 'deleted' }], workflow: id }); await ended(); await until(() => s.seen() === 'video notice notice', 'the video'); assert.equal(s.clock().runtime.actionFailed, 'a');
  await s.take('welcome'); await s.countDown({ actions: [{ id: 'a', type: 'scene', sceneId: 'notice' }, { id: 'w', type: 'wait', seconds: 1 }], workflow: id }); await until(() => s.seen() === 'notice notice notice', 'the notice');
  await s.take('welcome'); await ended(); await pause(1100); assert.equal(s.seen(), 'welcome notice notice'); assert.equal(s.clock().runtime.actionStatus, 'cancelled');
});

test('Start waits for the engine, a timer doesn’t', async t => {
  let ready!: () => void, fails = false; const engine = { ready: false, prepare: () => fails ? Promise.reject(new ProductionError(503, 'The engine could not be started.')) : new Promise<void>(resolve => { ready = resolve; }) };
  const s = await station(t, engine), id = await s.keep(flow([card('video')], 'start > video @ now')); t.after(async () => { mock.restoreAll(); }); mock.method(console, 'error', () => {});
  const starting = s.call('POST', `/${id}/start`); await until(() => !!ready, 'the engine starts'); await pause(50); assert.equal(s.run(), null); ready(); assert.equal((await starting).status, 200); assert.equal(s.seen(), 'video notice notice');
  await s.take('welcome'); await s.countDown({ workflow: id }); await until(() => s.seen() === 'video notice notice', 'the video');
  await s.take('welcome'); fails = true; assert.deepEqual(await s.call('POST', `/${id}/start`), { status: 503, body: { error: 'The engine could not be started.' } }); assert.equal(s.seen(), 'welcome notice notice');
  await s.countDown({ workflow: id }); await until(() => s.seen() === 'video notice notice', 'the timer does what it can');
});

test('workflows are kept for people with Studio access, and nobody saves over a change they have not seen', async t => {
  const s = await station(t), input = flow([card('video')], 'start > video @ now');
  for (const [session, status] of [['', 401], [volunteer, 403]] as const) for (const [method, route] of [['GET', ''], ['POST', ''], ['POST', '/run'], ['PUT', '/x'], ['DELETE', '/x'], ['POST', '/x/start']]) assert.equal((await s.call(method, route, method === 'GET' ? undefined : {}, session)).status, status, `${method} ${route}`);
  const { body: { workflow, saved } } = await s.call('POST', '', input); assert.equal(workflow.rev, 1); assert.equal(saved, 1); assert.equal(s.news.at(-1)!.saved, 1, 'other windows hear of it');
  const renamed = await s.call('PUT', `/${workflow.id}`, { ...input, name: 'Easter', rev: 1 }); assert.deepEqual([renamed.body.workflow.name, renamed.body.workflow.rev, renamed.body.workflow.id], ['Easter', 2, workflow.id]);
  assert.deepEqual(await s.call('PUT', `/${workflow.id}`, { ...input, rev: 1 }), { status: 409, body: { error: 'This workflow was changed on another device.' } });
  assert.equal((await s.call('PUT', `/${workflow.id}`, { ...input, lines: [{ id: 'x', from: 'video', to: 'gone', when: 'now' }], rev: 2 })).status, 422);
  const all = await s.call('GET'); assert.deepEqual(all.body.workflows.map((item: { name: string }) => item.name), ['Easter']); assert.equal(all.body.run, null);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(s.directory, 'workflows.json'), 'utf8')), { version: 1, workflows: all.body.workflows });
  // Changing or deleting it leaves a running one alone.
  await s.call('POST', `/${workflow.id}/start`); assert.equal((await s.call('DELETE', `/${workflow.id}`)).status, 200); assert.equal(s.run()!.name, 'Easter');
  assert.equal((await s.call('DELETE', `/${workflow.id}`)).status, 404); assert.equal((await s.call('POST', `/${workflow.id}/start`)).status, 404); assert.equal((await s.call('POST', '/run', { type: 'jump', run: 'x' })).status, 422);
});

test('a damaged file is left for someone to repair', async t => {
  const directory = await testTempDir('lumen-workflows-damaged-'), file = path.join(directory, 'workflows.json'); t.after(async () => { await fs.rm(directory, { recursive: true, force: true }); });
  const production = new ProductionStore(directory); await production.init();
  for (const text of ['{"version":1,"workflows":[', '{"version":2,"workflows":[]}']) {
    await fs.writeFile(file, text);
    await assert.rejects(createWorkflows({ directory, content: async () => ({}) as Content, production, relay: { injectRemote: () => true } as unknown as RelayHandle, programReady: () => true, prepareProgram: async () => {}, videos: () => null, onVideos: () => () => {} }));
    assert.equal(await fs.readFile(file, 'utf8'), text);
  }
});
