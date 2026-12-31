import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RemoteAction, RemoteArea, RemoteChannel, RemoteSections } from '../../shared/remote-control.js';
import type { ProductionState, StudioSource, StudioStatus } from '../../shared/production.js';
import type { RemoteDeskOptions } from '../src/remote/desk.js';
import type { RemoteVisitor } from '../src/remote/types.js';
import type { WorkflowCommand, WorkflowRun } from '../../shared/workflows.js';
import { REMOTE_AREAS } from '../../shared/remote-control.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// What phones see of the station, and what they do to Program and Main audio, with the real store. The rest of
// the desk is in remote-desk-live (what goes live on a channel), remote-holds and remote-questions.
process.env.LUMEN_DATA_DIR = await testTempDir('lumen-remote-desk-data-');
const { createRemoteDesk } = await import('../src/remote/desk.js');
const { ContentSchema } = await import('../src/schema.js');
const { ProductionError, ProductionStore } = await import('../src/production-store.js');
const { initialProduction } = await import('../src/production-schema.js');
const { WorshipLibrary } = await import('../src/worship-library.js');
const { attachWebSocket } = await import('../src/ws.js');

const microphone: StudioSource = { id: 'mic', name: 'Pulpit', kind: 'microphone', loop: false, audio: { volume: 1, muted: false, mode: 'always', delayMs: 0 } };
const slidesOf = (id: string): StudioSource => ({ id: `source-${id}`, name: id, kind: 'channel', channelId: id, loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } });
const makeContent = (changes: Record<string, unknown> = {}) => ContentSchema.parse({
  version: 2, updatedAt: 'now', settings: {}, music: {},
  playlists: [{ id: 'news', name: 'News', items: [{ id: 'one', type: 'announcement', title: 'Picnic', body: 'Sunday at two' }, { id: 'two', type: 'announcement', title: 'Choir', body: 'Friday' }] }],
  channels: [{ id: 'verses', name: 'Scripture', kind: 'scripture', playlistId: '' }, { id: 'clock', name: 'Clock', kind: 'timer', playlistId: '' }, { id: 'news', name: 'Notices', kind: 'announcement', playlistId: 'news' }],
  ...changes,
});

async function station(t: TestContext, workflows?: RemoteDeskOptions['workflows']) {
  const directory = await testTempDir('lumen-remote-desk-'); t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const first = initialProduction(), layer = { ...first.scenes[0].layers[0], id: 'slides', kind: 'source' as const, sourceId: 'source-news' };
  const saved: ProductionState = { ...first, sources: [...first.sources, microphone, slidesOf('news')], mainAudioSourceId: 'mic', previewSceneId: 'camera', programTransition: { id: 'before', kind: 'cut', durationMs: 0 },
    scenes: ['welcome', 'camera', 'words', 'notices'].map(id => ({ ...structuredClone(first.scenes[0]), id, name: id, layers: id === 'notices' ? [layer] : [] })) };
  saved.program = structuredClone(saved.scenes[0]);
  await fs.writeFile(path.join(directory, 'production.json'), JSON.stringify(saved));
  const store = new ProductionStore(directory); await store.init();
  const library = new WorshipLibrary(':memory:'); t.after(() => library.close());
  const count = { content: 0, status: 0, stamp: 0, listeners: 0 }, stamp = library.songsStamp.bind(library);
  library.songsStamp = () => { count.stamp++; return stamp(); };
  const status = { state: 'running', fps: 30, levels: { mic: .5 }, sources: { mic: 'ready' }, sourceErrors: {}, recording: null } as StudioStatus;
  const it = { store, library, status, count, now: 1_000_000, content: makeContent(), allowed: true, missing: false, rest: null as null | 'scenes' | 'all', resting: () => {}, disk: undefined as Promise<void> | undefined };
  const relay = attachWebSocket(() => it.allowed);
  const heard = <A extends unknown[]>(subscribe: (...values: A) => () => void) => (...values: A) => { const stop = subscribe(...values); count.listeners++; return () => { count.listeners--; stop(); }; };
  const desk = createRemoteDesk({
    production: { get: () => store.get(), status: () => { count.status++; return it.status; }, subscribe: heard(store.subscribe.bind(store)),
      take: store.remoteTake.bind(store), takeChannel: store.remoteTakeChannel.bind(store), audio: store.remoteAudio.bind(store) },
    worship: { library, mobile: { workspace: id => library.workspace(id), versions: () => library.versions(), search: () => { throw new Error('not asked'); }, command: () => { throw new Error('not asked'); } } },
    relay: { ...relay, onChannelState: heard(relay.onChannelState!) },
    workflows,
    content: async () => { count.content++; await it.disk; if (it.missing) throw new Error('half written'); return it.content; },
    rest: () => it.rest, onrest: heard((listener: () => void) => { it.resting = listener; return () => {}; }),
    assertProduction: () => { if (!it.allowed) throw new ProductionError(402, 'For the operator.'); }, clock: () => it.now,
  });
  t.after(() => desk.close());
  const see = <N extends keyof RemoteSections>(name: N) => desk.sections().get(name as string)?.d as RemoteSections[N];
  const versions = () => new Map([...desk.sections()].map(([name, { v }]) => [name, v]));
  return Object.assign(it, { desk, relay, see, versions });
}
type Station = Awaited<ReturnType<typeof station>>;
const phone = (id = 'a', areas: readonly RemoteArea[] = REMOTE_AREAS, check = () => {}): RemoteVisitor => ({ phone: id, name: `Phone ${id}`, areas: () => new Set(areas), check });
/** The desk's own look at the station, run by hand instead of once a second. */
function byHand(t: TestContext) {
  const looks = new Set<() => void>();
  t.mock.method(globalThis, 'setInterval', (run: () => void) => { looks.add(run); return Object.assign(run, { unref() {} }); });
  t.mock.method(globalThis, 'clearInterval', (run: () => void) => { looks.delete(run); });
  return { looks, later: async (times = 1) => { for (let i = 0; i < times; i++) { for (const run of [...looks]) run(); await settle(); } } };
}
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
const looks = (s: Station, id = 'a', areas: RemoteArea[] = ['scenes']) => s.desk.look({ phone: id, name: `Phone ${id}` }, { visible: true, areas });
async function refused(s: Station, visitor: RemoteVisitor, action: RemoteAction, why: string, at = s.now) {
  const before = JSON.stringify([...s.desk.sections()].filter(([name]) => name !== 'engine')), revision = s.store.get().revision;
  const done = await s.desk.act(visitor, action, at);
  assert.equal(done.ok ? 'ok' : done.why, why);
  assert.equal(JSON.stringify([...s.desk.sections()].filter(([name]) => name !== 'engine')), before, 'a refused action leaves no trace');
  assert.equal(s.store.get().revision, revision); return done as Extract<typeof done, { ok: false }>;
}
const ok = async (s: Station, visitor: RemoteVisitor, action: RemoteAction, at = s.now) => assert.deepEqual(await s.desk.act(visitor, action, at), { ok: true });
const take = (scene: string, saw: string, how: 'cut' | 'fade' = 'cut'): RemoteAction => ({ do: 'take', scene, how, saw });

test('phones see each part under its area, and only what changed gets a new version', async t => {
  const s = await station(t); await settle(); looks(s); await settle();
  assert.deepEqual([...s.desk.sections()].map(([name, { area }]) => [name, area]).sort(), [
    ['audio', 'audio'], ['channel:news', 'slides'], ['channel:verses', 'scripture'], ['engine', null], ...REMOTE_AREAS.map(area => [`hold:${area}`, area]).sort(), ['program', null], ['scenes', 'scenes'],
  ], 'a timer is not there');
  assert.deepEqual(s.see('engine'), { state: 'on', recording: false, streaming: false, rest: null });
  assert.deepEqual(s.see('program'), { sceneId: 'welcome', name: 'welcome', run: 'before' });
  assert.deepEqual(s.see('scenes').map(({ id }) => id), ['welcome', 'camera', 'words', 'notices']);
  assert.deepEqual(Object.keys(s.see('scenes')[0]), ['id', 'name', 'background'], 'and nothing of what is inside');
  assert.deepEqual(s.see('audio'), { source: 'mic', name: 'Pulpit', volume: 1, muted: false, masterMuted: false, status: 'ready' });
  const { list, ...news } = s.see('channel:news') as RemoteChannel;
  assert.deepEqual(news, { id: 'news', name: 'Notices', kind: 'announcement', area: 'slides', order: 2, hidden: false, onProgram: false, hasScene: true,
    live: { key: 'one', title: 'Picnic', reference: '', text: 'Sunday at two', slide: 'one', place: { group: 'news', title: 'Notices', at: 1, of: 2 } } });
  assert.deepEqual({ ...s.see('channel:verses') }, { id: 'verses', name: 'Scripture', kind: 'scripture', area: 'scripture', order: 0, live: null, hidden: false, onProgram: false, hasScene: false, list: '', versionId: 'KJV' });

  let told = 0; s.desk.subscribe(() => told++);
  const changed = (before: Map<string, string>) => [...s.versions()].filter(([name, v]) => before.get(name) !== v).map(([name]) => name);
  const start = s.versions(), [stationStart] = start.get('engine')!.split('.');
  await s.store.save(s.store.get()); s.relay.injectRemote({ t: 'state', channel: 'verses', payload: {} }); await settle();
  assert.deepEqual(changed(start), []); assert.equal(told, 0, 'the same again is no news');
  s.relay.injectRemote({ t: 'state', channel: 'news', payload: { playlistId: 'news', index: 1, itemId: 'two' } }); await settle();
  assert.deepEqual(changed(start), ['channel:news']); assert.equal(told, 1);
  await s.store.command(s.store.get().revision, { type: 'take', sceneId: 'notices' }); await settle();
  assert.deepEqual(changed(start), ['program', 'channel:news']); assert.equal(told, 2, 'once for all of it');
  assert.equal((s.see('channel:news') as RemoteChannel).onProgram, true);
  s.rest = 'scenes'; s.resting(); assert.equal(s.see('engine').rest, 'scenes');

  // A channel that goes and comes back exactly as it was still counts on.
  const whole = s.content, old = s.versions().get('channel:news')!;
  s.content = makeContent({ channels: whole.channels.slice(0, 2) }); s.relay.injectRemote({ t: 'state', channel: 'news', payload: { index: 1 } }); await settle();
  told = 0; await s.desk.available(); await settle(); assert.equal(s.desk.sections().has('channel:news'), false); assert.equal(told, 1);
  s.content = whole; await s.desk.available();
  const again = s.versions().get('channel:news')!; assert.equal(again.split('.')[0], stationStart);
  assert(Number(again.split('.')[1]) > Number(old.split('.')[1]), `${old} ${again}`);
  assert.notEqual((await station(t)).versions().get('engine')!.split('.')[0], stationStart, 'and a station that starts again starts elsewhere');
  // A slide with new words means new lists.
  s.content = structuredClone(whole); s.content.settings.warningAtMs = 1; await s.desk.available(); assert.equal((s.see('channel:news') as RemoteChannel).list, list);
  s.content = structuredClone(whole); s.content.playlists[0].items[1].body = 'Saturday'; await s.desk.available();
  assert.notEqual((s.see('channel:news') as RemoteChannel).list, list);
});

test('while nobody looks nothing runs, and the first look is up to date', async t => {
  const { looks: running, later } = byHand(t), s = await station(t); await settle();
  assert.deepEqual(s.count, { content: 1, status: 0, stamp: 0, listeners: 0 }, 'read once, for the first phone'); assert.equal(running.size, 0);
  s.desk.look({ phone: 'a', name: 'A' }, { visible: false, areas: [] }); assert.equal(running.size, 0, 'a dark phone wakes nobody');
  await s.store.command(s.store.get().revision, { type: 'take', sceneId: 'words' }); s.status = { ...s.status, state: 'starting' };
  looks(s); assert.equal(s.see('program').sceneId, 'words'); assert.equal(s.see('engine').state, 'starting', 'before anything is sent'); await settle();
  assert.deepEqual([running.size, s.count.listeners], [1, 3]);

  const { content, status, stamp } = s.count; await later(5);
  assert.deepEqual([s.count.content - content, s.count.status - status, s.count.stamp - stamp], [5, 10, 5], 'one look a second');
  s.status = { ...s.status, state: 'running', recording: {} as StudioStatus['recording'], broadcast: { id: 'live', state: 'live' } }; await later();
  assert.deepEqual(s.see('engine'), { state: 'on', recording: true, streaming: true, rest: null });
  s.content = makeContent({ channels: [] }); await later(); assert.equal(s.desk.sections().has('channel:news'), false);
  looks(s, 'b'); s.desk.look({ phone: 'a', name: 'A' }, null); await later(2); assert.deepEqual([running.size, s.count.listeners], [1, 3], 'someone else still looks');
  s.desk.look({ phone: 'b', name: 'B' }, { visible: false, areas: ['scenes'] }); await later();
  const asleep = { ...s.count }; assert.deepEqual([running.size, asleep.listeners], [0, 0]);
  s.relay.injectRemote({ t: 'state', channel: 'news', payload: {} }); await s.store.command(s.store.get().revision, { type: 'take', sceneId: 'camera' }); await settle();
  assert.deepEqual(s.count, asleep);
  // Whoever asks is never told something old, and that doesn't keep the desk awake.
  assert.equal(s.see('program').sceneId, 'camera'); assert.equal(running.size, 1); await later(); assert.deepEqual([running.size, s.count.listeners], [0, 0]);
  // An action wakes it for as long as that takes. What changed unseen since then was someone else.
  const news = (itemId: string) => s.relay.injectRemote({ t: 'state', channel: 'news', payload: { playlistId: 'news', itemId } }), step = (by: 1 | -1, from: string): RemoteAction => ({ do: 'step', channel: 'news', by, from });
  s.content = makeContent(); news('one'); await ok(s, phone(), step(1, 'one'));
  assert.deepEqual([running.size, (s.see('channel:news') as RemoteChannel).live!.key], [1, 'two']); await later(); assert.equal(running.size, 0);
  news('one'); news('two'); looks(s); await refused(s, phone(), step(-1, 'one'), 'changed'); await ok(s, phone(), step(-1, 'two')); await ok(s, phone(), step(1, 'two'));
  // A slide that isn't in the file yet, just before the end: what that look finds is for nobody.
  let told = 0; s.desk.subscribe(() => told++); news('new');
  s.desk.close(); s.desk.close(); assert.deepEqual([running.size, s.count.listeners], [0, 0]); await settle(); assert.equal(told, 0);
  looks(s, 'c'); assert.equal(running.size, 0); assert.equal((await s.desk.act(phone(), take('words', ''), s.now)).ok, false);
});

test('the song index is made once, soon after the start, when nobody waits for it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await station(t), asked: string[] = [], search = s.library.searchSongs.bind(s.library);
  s.library.searchSongs = text => { asked.push(text!); return search(text); };
  t.mock.timers.tick(60_000); assert.equal(asked.length, 1); assert(asked[0].length >= 4, 'long enough to make all of it');
  const other = await station(t); other.library.searchSongs = () => { throw new Error('not after closing'); }; other.desk.close(); t.mock.timers.tick(60_000);
});

test('a content file that is missing or half written keeps what phones see', async t => {
  const { later } = byHand(t), s = await station(t); await settle(); looks(s); await settle();
  const before = s.versions(); s.missing = true; s.content = makeContent({ channels: [] });
  await later(3); assert.deepEqual(s.versions(), before); assert.deepEqual(await s.desk.available(), ['scenes', 'scripture', 'slides', 'audio']);
  await ok(s, phone(), { do: 'show', channel: 'news', item: { kind: 'slide', id: 'two' } });
  assert.deepEqual((s.see('channel:news') as RemoteChannel).live, { key: 'two', title: 'Choir', reference: '', text: 'Friday', slide: 'two', place: { group: 'news', title: 'Notices', at: 2, of: 2 } });
  // A slide that was made just now can be shown, before the next look at the file. And when the computer shows it, phones never see an empty screen first.
  const added = (id: string) => { const next = structuredClone(s.content); next.playlists[0].items.push({ ...next.playlists[0].items[1], id }); s.content = next; };
  s.missing = false; s.content = makeContent(); added('three'); await ok(s, phone(), { do: 'show', channel: 'news', item: { kind: 'slide', id: 'three' } });
  const seen: unknown[] = []; s.desk.subscribe(() => { seen.push((s.see('channel:news') as RemoteChannel | undefined)?.live?.key); }); added('four');
  s.relay.injectRemote({ t: 'state', channel: 'news', payload: { playlistId: 'news', index: 3, itemId: 'four' } }); await settle();
  assert.deepEqual([...new Set(seen)], ['four'], String(seen));
  s.content = makeContent({ channels: [] }); await later(); assert.equal(s.desk.sections().has('channel:news'), false, 'and goes on once it is there');
  assert.deepEqual(await s.desk.available(), ['scenes', 'audio']);
});

test('what was live only while the file was being read still counts as something else', async t => {
  const s = await station(t); await settle(); looks(s); const step = (from: string): RemoteAction => ({ do: 'step', channel: 'news', by: -1, from });
  await ok(s, phone(), { do: 'show', channel: 'news', item: { kind: 'slide', id: 'two' } }); let read = () => {}; s.disk = new Promise(resolve => { read = resolve; });
  // Someone at the computer shows a slide they made just now, and goes back at once.
  for (const itemId of ['new', 'two']) s.relay.injectRemote({ t: 'state', channel: 'news', payload: { playlistId: 'news', itemId } });
  read(); await settle(); await refused(s, phone(), step('one'), 'changed'); await ok(s, phone(), step('two'));
});

test('a scene someone is working on is marked, for as long as they are', async t => {
  const { later } = byHand(t), s = await station(t); await settle(); looks(s);
  const editing = () => s.see('scenes').filter(scene => scene.editing).map(({ id }) => id), pass = async (ms: number) => { s.now += ms; await later(); };
  assert.deepEqual(editing(), []);
  const save = async (change: (state: ProductionState) => void) => { const state = s.store.get(); change(state); await s.store.save(state); };
  await save(state => { state.scenes[1].background = '#223344'; }); assert.deepEqual(editing(), ['camera']);
  await pass(6000); await save(state => { state.scenes[1].name = 'Camera one'; state.scenes.push({ ...structuredClone(state.scenes[0]), id: 'new' }); });
  assert.deepEqual(editing(), ['camera', 'new']);
  await pass(6000); assert.deepEqual(editing(), ['camera', 'new']); await pass(4000); assert.deepEqual(editing(), []);
  await s.store.command(s.store.get().revision, { type: 'take', sceneId: 'camera' }); assert.deepEqual(editing(), [], 'a take is no edit');
  await save(state => { state.scenes[0].name = 'Hello'; }); assert.deepEqual(editing(), ['welcome']); s.desk.look({ phone: 'a', name: 'A' }, null); await pass(1000);
  s.now += 60_000; looks(s); assert.deepEqual(editing(), [], 'long over when they look again');
});

test('an error in one part, one listener or one look ends right there', async t => {
  const errors: unknown[][] = [], consoleError = console.error; console.error = (...values) => { errors.push(values); }; t.after(() => { console.error = consoleError; });
  const { looks: running, later } = byHand(t), s = await station(t); await settle(); looks(s); await settle();
  let told = 0; s.desk.subscribe(() => { throw new Error('a push'); }); s.desk.subscribe(async () => { throw new Error('a late push'); }); s.desk.subscribe(() => told++);
  await ok(s, phone(), take('words', 'before')); await settle(); assert(told > 0); assert.equal(errors.length, 2 * told);
  // One channel's saved words are damaged. The others go on, and so does everything else.
  s.library.db.prepare('INSERT OR REPLACE INTO worship_workspaces VALUES(?,?)').run('verses', '{');
  s.relay.injectRemote({ t: 'state', channel: 'verses', payload: {} }); s.relay.injectRemote({ t: 'state', channel: 'news', payload: { playlistId: 'news', index: 1 } });
  assert.equal((s.see('channel:news') as RemoteChannel).live?.key, 'two'); assert.equal((s.see('channel:verses') as RemoteChannel).live, null);
  assert.equal((await s.desk.act(phone(), { do: 'step', channel: 'verses', by: 1, from: '' }, s.now)).ok, false);
  await assert.rejects(s.desk.ask(phone(), { ask: 'recent', channel: 'verses' }), (error: Error) => error instanceof ProductionError && /Try again/.test(error.message) && !/JSON/.test(error.message));
  await ok(s, phone(), take('camera', s.see('program').run));
  const status = s.status; Object.defineProperty(s, 'status', { get() { throw new Error('no status'); }, configurable: true });
  await later(2); assert.equal(running.size, 1, 'the look goes on'); assert.equal((await s.desk.act(phone(), take('words', s.see('program').run), s.now)).ok, false);
  Object.defineProperty(s, 'status', { value: { ...status, state: 'error' }, writable: true }); await later(); assert.equal(s.see('engine').state, 'error');
  s.content = { channels: null, playlists: [] } as never; await later(); assert.equal(s.desk.sections().has('channel:news'), true);
  assert(errors.every(([what]) => String(what).startsWith('[remote] ')), 'and the log says where');
});

test('a song list that can’t be read as someone starts to look keeps nothing else from them', async t => {
  const errors: unknown[][] = [], consoleError = console.error; console.error = (...values) => { errors.push(values); }; t.after(() => { console.error = consoleError; });
  const { later } = byHand(t), s = await station(t), { songsStamp } = s.library; await settle(); await s.store.command(s.store.get().revision, { type: 'take', sceneId: 'words' });
  s.library.songsStamp = () => { throw new Error('busy'); }; looks(s); await settle();
  assert.equal(s.see('program').sceneId, 'words'); assert.equal((s.see('channel:news') as RemoteChannel).live?.key, 'one'); assert.equal(errors.length, 1);
  s.library.songsStamp = songsStamp; await later(); assert.equal(errors.length, 1);
});

test('Cut and Fade go by what the person saw, and by their own last take', async t => {
  const s = await station(t); await settle(); looks(s); const a = phone(), run = () => s.see('program').run;
  await refused(s, a, take('camera', 'something else'), 'changed'); await refused(s, a, take('nowhere', 'before'), 'gone');
  s.status = { ...s.status, state: 'offline' }; await refused(s, a, take('camera', 'before'), 'engine'); s.status = { ...s.status, state: 'running' };
  // Three taps before the first answer is back: each one still says what was there before the first.
  await ok(s, a, take('camera', 'before')); assert.equal(s.see('program').sceneId, 'camera');
  await ok(s, a, { ...take('words', 'before', 'fade'), ms: 700 } as RemoteAction); await ok(s, a, take('notices', 'before'));
  assert.equal(s.see('program').sceneId, 'notices'); assert.equal(s.store.get().previewSceneId, 'camera', 'Preview belongs to the computer');
  // Someone at the computer cut in between, and even cut back.
  const command = (sceneId: string) => s.store.command(s.store.get().revision, { type: 'take', sceneId });
  await command('words'); await refused(s, a, take('camera', 'before'), 'changed'); await command('notices'); await refused(s, a, take('camera', 'before'), 'changed');
  await ok(s, a, take('camera', run())); const { durationMs } = s.store.get().programTransition!; assert.equal(durationMs, 0);
  // What is there already is fine, whatever the phone saw. Nothing plays again.
  const shown = run(), { revision } = s.store.get(); await ok(s, a, take('camera', 'long ago', 'fade'));
  assert.deepEqual([run(), s.store.get().revision], [shown, revision]);
  await command('camera'); await ok(s, a, take('camera', 'long ago')); await ok(s, a, take('words', 'long ago'), s.now);
  assert.equal(s.see('program').sceneId, 'words', 'after which it is what they expect to see');
  const state = s.store.get(); state.scenes[2].background = '#445566'; await s.store.save(state); await ok(s, a, take('words', run()));
  assert.equal(s.store.get().program!.background, '#445566', 'an edited scene is taken again');
  // Something came in front of the scene. It is not what they saw, and taking the scene again puts it back.
  const saw = run(); await s.store.channelProgram(s.store.get().revision, { id: 'news', name: 'Notices' }, 'fullscreen', () => {});
  assert.equal(s.see('program').sceneId, 'words'); assert.notEqual(run(), saw); assert.equal((s.see('channel:news') as RemoteChannel).onProgram, true);
  await refused(s, a, take('words', saw), 'changed'); await ok(s, a, take('words', run())); assert.equal(s.store.get().channelInsert, undefined);
  assert.equal((s.see('channel:news') as RemoteChannel).onProgram, false);
  await s.store.command(s.store.get().revision, { type: 'clear-program' }); assert.deepEqual(s.see('program'), { sceneId: null, name: '', run: '' });
  await ok(s, a, take('camera', ''));
});

test('a fade as long as the phone says, and no other', async t => {
  const s = await station(t); await settle(); looks(s);
  await ok(s, phone(), { do: 'take', scene: 'camera', how: 'fade', ms: 700, saw: 'before' });
  assert.deepEqual([s.store.get().programTransition!.kind, s.store.get().programTransition!.durationMs], ['fade', 700]);
  await ok(s, phone(), { do: 'take', scene: 'words', how: 'cut', ms: 700, saw: 'before' });
  assert.deepEqual([s.store.get().programTransition!.kind, s.store.get().programTransition!.durationMs], ['cut', 0]);
  await ok(s, phone(), { do: 'take', scene: 'camera', how: 'fade', saw: 'before' }); assert.equal(s.store.get().programTransition!.durationMs, 300);
});

test('an answer comes once the phone’s own change shows, also when the computer changes something at the same moment', async t => {
  const s = await station(t); await settle(); looks(s);
  const seen: string[] = [], operator = s.store.command(s.store.get().revision, { type: 'take', sceneId: 'words' });
  const first = s.desk.act(phone(), take('camera', 'before'), s.now).then(done => { seen.push(s.see('program').sceneId!); return done; }); await operator;
  assert.deepEqual(await first, { ok: false, why: 'changed', message: 'Someone else changed it first.' }); assert.deepEqual(seen, ['words']);
  const { revision } = s.store.get(), second = s.desk.act(phone(), take('camera', s.see('program').run), s.now).then(done => { seen.push(s.see('program').sceneId!); return done; });
  const [done] = await Promise.all([second, s.store.command(revision, { type: 'take', sceneId: 'notices' })]);
  assert.deepEqual(done, { ok: true }); assert.deepEqual(seen, ['words', 'camera']); assert.equal(s.see('program').sceneId, 'notices');
  await refused(s, phone(), take('words', 'before'), 'changed');
});

test('Put on screen needs the scenes as well, and only a scene that is there', async t => {
  const s = await station(t); await settle(); looks(s); const program = (channel: string, saw = 'before'): RemoteAction => ({ do: 'program', channel, how: 'cut', saw });
  await refused(s, phone('a', ['slides']), program('news'), 'area'); await refused(s, phone('a', ['scenes']), program('news'), 'area');
  await refused(s, phone(), program('clock'), 'gone');
  assert.equal((await refused(s, phone(), program('verses'), 'error')).message, 'Show this channel on Program once from the computer first.');
  s.status = { ...s.status, state: 'starting' }; await refused(s, phone(), program('news'), 'engine'); s.status = { ...s.status, state: 'running' };
  await refused(s, phone(), program('news', 'something else'), 'changed');
  await ok(s, phone(), program('news')); assert.equal(s.see('program').sceneId, 'notices');
  assert.deepEqual(s.desk.holding('a'), ['slides'], 'it takes the channel’s area, not Scenes');
  const { run } = s.see('program'); await ok(s, phone(), program('news', 'long ago')); assert.equal(s.see('program').run, run);
  await ok(s, phone(), take('camera', 'before')); assert.equal(s.see('program').sceneId, 'camera', 'one thing to change, so their own last result counts for both');
});

test('Main audio does what the phone says, one thing at a time', async t => {
  const s = await station(t); await settle(); looks(s); const a = phone();
  await ok(s, a, { do: 'audio', source: 'mic', volume: .4 }, s.now - 100); assert.equal(s.see('audio')!.volume, .4);
  await ok(s, a, { do: 'audio', source: 'mic', muted: true }, s.now - 300);
  assert.deepEqual([s.see('audio')!.volume, s.see('audio')!.muted], [.4, true], 'a late Mute isn’t older than a volume');
  await refused(s, a, { do: 'audio', source: 'mic', volume: 1 }, 'changed', s.now - 200); await ok(s, a, { do: 'audio', source: 'mic', volume: .4 });
  assert.equal(s.desk.level(), .5); s.status = { ...s.status, levels: { master: 2 } }; assert.equal(s.desk.level(), 1); s.status = { ...s.status, state: 'offline' };
  assert.equal(s.desk.level(), null);
  await ok(s, a, { do: 'audio', source: 'mic', muted: false }); assert.equal(s.see('audio')!.muted, false, 'also without the engine');
  await s.store.command(s.store.get().revision, { type: 'set-main-audio', sourceId: null }); assert.equal(s.see('audio'), null);
  s.status = { ...s.status, state: 'running' }; assert.equal(s.desk.level(), null);
  await refused(s, a, { do: 'audio', source: 'mic', muted: true }, 'changed'); assert.deepEqual(await s.desk.available(), ['scenes', 'scripture', 'slides']);
});

test('a tap from before someone at the computer set Main audio changes nothing', async t => {
  const s = await station(t); await settle(); looks(s); const a = phone(), audio = (change: { muted: boolean } | { volume: number }): RemoteAction => ({ do: 'audio', source: 'mic', ...change });
  const atComputer = async (change: { muted?: boolean; volume?: number }) => { const state = s.store.get(); Object.assign(state.sources.find(({ id }) => id === 'mic')!.audio, change); await s.store.save(state); };
  await ok(s, a, audio({ muted: true })); let tapped = s.now;
  // On, and muted again because people went on talking near the microphone.
  s.now += 50; await atComputer({ muted: false }); await atComputer({ muted: true }); s.now += 50;
  await refused(s, a, audio({ muted: false }), 'changed', tapped); assert.equal(s.see('audio')!.muted, true); await ok(s, a, audio({ volume: .4 }), tapped);
  await ok(s, a, audio({ muted: false })); tapped = s.now; s.now += 50; await atComputer({ muted: true }); s.now += 50;
  await ok(s, a, audio({ muted: true }), tapped); assert.equal(s.see('audio')!.muted, true, 'both wanted the same');
  tapped = s.now; s.now += 50; await atComputer({ volume: .7 }); await refused(s, a, audio({ volume: 1 }), 'changed', tapped); assert.equal(s.see('audio')!.volume, .7);
  tapped = s.now; s.now += 2000; await ok(s, a, audio({ volume: 1 }), tapped); await ok(s, a, audio({ volume: .6 }), tapped + 1); assert.equal(s.see('audio')!.volume, .6, 'their own is not someone else’s');
});

test('what changed while the phone had no connection is newer than its last tap', async t => {
  const { later } = byHand(t), s = await station(t), a = phone(); await settle(); looks(s);
  const news = () => { const { live, hidden } = s.see('channel:news')!; return [live?.key, hidden]; }, show = (id: string): RemoteAction => ({ do: 'show', channel: 'news', item: { kind: 'slide', id } });
  const atComputer = (index: number, blanked = false) => s.relay.injectRemote({ t: 'state', channel: 'news', payload: { channelId: 'news', playlistId: 'news', index, itemId: ['one', 'two'][index], blanked } });
  /** Tapped now. Then the connection breaks, and the tap comes with the new one. */
  const again = async (meanwhile: () => unknown = () => {}) => {
    const tapped = s.now; s.desk.look({ phone: 'a', name: 'Phone a' }, null); await later(); assert.equal(s.count.listeners, 0, 'nobody looks, so the desk sleeps');
    s.now += 1500; meanwhile(); s.now += 1500; looks(s); return tapped;
  };
  await ok(s, a, show('one')); await refused(s, a, show('one'), 'changed', await again(() => atComputer(1))); assert.deepEqual(news(), ['two', false]);
  await ok(s, a, show('one'), await again()); await refused(s, a, show('two'), 'changed', await again(() => atComputer(0, true))); assert.deepEqual(news(), ['one', true]);
  await ok(s, a, show('two')); assert.deepEqual(news(), ['two', false]);
});

test('late, early and older taps are refused, and a link that changed at the last moment too', async t => {
  const s = await station(t); await settle(); looks(s); const run = () => s.see('program').run;
  await refused(s, phone(), take('camera', 'before'), 'late', s.now - 5001); await refused(s, phone(), take('camera', 'before'), 'late', s.now + 2001);
  await refused(s, phone(), take('camera', 'before'), 'late', NaN);
  await ok(s, phone(), take('camera', run()), s.now - 5000); await ok(s, phone(), take('words', run()), s.now + 2000);
  await refused(s, phone(), take('camera', run()), 'changed', s.now + 1999); await ok(s, phone('b'), { do: 'hold', area: 'scenes', take: true }, s.now);
  await ok(s, phone('b'), take('camera', run()), s.now); await refused(s, phone('b'), take('camera', run()), 'changed', s.now - 1);

  // Each of these is fine as the change starts and no longer when it is saved.
  const once = <T>(before: T, after: T) => { let asked = 0; return () => asked++ ? after : before; };
  const sets: [string, RemoteVisitor, () => void][] = [];
  const area = once(['scenes'], []); sets.push(['area', { ...phone('b'), areas: () => new Set(area() as RemoteArea[]) }, () => {}]);
  const gone = once(false, true);
  sets.push(['error', phone('b', REMOTE_AREAS, () => { if (gone()) throw new ProductionError(403, 'This link was turned off.'); }), () => {}]);
  let asked = 0; sets.push(['late', phone('b', REMOTE_AREAS, () => { if (asked++) s.now += 5001; }), () => { s.now -= 5001; }]);
  let stop = 0;
  sets.push(['engine', phone('b', REMOTE_AREAS, () => { if (stop++) s.status = { ...s.status, state: 'offline' }; }), () => { s.status = { ...s.status, state: 'running' }; }]);
  let pay = 0; sets.push(['paused', phone('b', REMOTE_AREAS, () => { if (pay++) s.allowed = false; }), () => { s.allowed = true; }]);
  for (const [why, visitor, undo] of sets) {
    const done = await refused(s, visitor, take('words', run()), why); undo();
    if (why === 'error') assert.equal(done.message, 'This link was turned off.'); if (why === 'paused') assert.notEqual(done.message, 'For the operator.');
  }
  s.allowed = false; await refused(s, phone('b'), take('words', run()), 'paused'); await refused(s, phone('b'), { do: 'hold', area: 'slides', take: true }, 'paused');
  s.allowed = true;
  assert.equal(JSON.parse(await fs.readFile(path.join((s.store as unknown as { dir: string }).dir, 'production.json'), 'utf8')).program.id, 'camera', 'nor is anything of it on disk');
});

test('a change that can’t be saved leaves nothing behind', async t => {
  const s = await station(t); await settle(); looks(s); const { dir } = s.store as unknown as { dir: string }, errors: unknown[] = [], consoleError = console.error;
  console.error = (...values) => { errors.push(values); }; t.after(() => { console.error = consoleError; });
  await fs.rename(dir, `${dir}-away`); const done = await refused(s, phone(), take('camera', 'before'), 'error'); await fs.rename(`${dir}-away`, dir);
  assert.equal(done.message, 'Something went wrong on the computer. Try again.'); assert.equal(errors.length, 1); assert.deepEqual(s.desk.holding('a'), []);
  await ok(s, phone(), take('camera', 'before'), s.now - 1); assert.equal(s.see('program').sceneId, 'camera');
});

test('phones with Scenes follow the workflow that runs, and press Next', async t => {
  const flow: WorkflowRun['flow'] = { cards: [{ id: 'start', kind: 'start', x: 0, y: 0 }, { id: 'film', kind: 'show', shows: { type: 'scene', sceneId: 'camera' }, outputId: null, x: 300, y: 0 },
    { id: 'after', kind: 'show', shows: { type: 'scene', sceneId: 'follow-program' }, outputId: 'gone', x: 600, y: 200 }, { id: 'welcome', kind: 'show', shows: { type: 'scene', sceneId: 'welcome' }, outputId: null, x: 600, y: 0 }],
  lines: [{ id: 'a', from: 'start', to: 'film', when: 'now' }, { id: 'c', from: 'film', to: 'after', when: 60_000 }, { id: 'b', from: 'film', to: 'welcome', when: 60_000 }] };
  const wall = Date.now(), begun: WorkflowRun = { id: 'run', workflowId: 'opening', name: 'Sunday opening', state: 'running', why: null, step: 2, startedAt: wall, endedAt: null, timer: null, flow, names: { start: 'Start', film: 'Church video', after: 'Follow Program', welcome: 'Welcome' }, still: {}, passed: null,
    path: { waits: [{ card: 'film', line: 'c', kind: 'after', at: wall + 60_000, total: 60_000 }, { card: 'film', line: 'b', kind: 'after', at: wall + 60_000, total: 60_000 }], on: { program: 'film' }, seen: ['start', 'film'], used: ['a'] } };
  let run: WorkflowRun | null = null, tell = () => {}, listening = 0; const heard: WorkflowCommand[] = [];
  const s = await station(t, { run: () => run, subscribe(listener) { tell = listener; listening++; return () => { listening--; }; }, async command(command) { heard.push(command); run = { ...run!, step: 3 }; tell(); } });
  await settle(); looks(s); await settle(); assert.equal(s.desk.sections().has('workflow'), false); assert.equal(listening, 1);
  const next = (step: number, id = 'run'): RemoteAction => ({ do: 'workflow', run: id, step });
  await refused(s, phone(), next(2), 'gone');

  run = begun; tell(); await settle();
  const { at, ...seen } = s.see('workflow')!; assert.equal(s.desk.sections().get('workflow')!.area, 'scenes', 'only for phones with Scenes');
  assert.deepEqual(seen, { run: 'run', step: 2, name: 'Sunday opening', state: 'running', now: 'Church video', next: ['Welcome', 'A removed screen follows Program'] });
  assert.ok(Math.abs(at! - (s.now + 60_000)) < 400, 'in the station’s own count of time');
  const first = s.versions().get('workflow'); tell(); await settle(); assert.equal(s.versions().get('workflow'), first, 'the same moment is no news');

  await refused(s, phone('a', ['scripture', 'audio']), next(2), 'area'); await refused(s, phone(), next(1), 'changed'); await refused(s, phone(), next(2, 'another'), 'gone'); assert.deepEqual(heard, []);
  await ok(s, phone(), next(2)); assert.deepEqual(heard, [{ type: 'next', run: 'run', step: 2 }]); assert.deepEqual(s.see('hold:scenes'), { phone: 'a', name: 'Phone a' });
  await refused(s, phone('b'), next(3), 'held'); s.now += 1; await refused(s, phone(), next(2), 'changed'); assert.equal(heard.length, 1);

  run = { ...begun, step: 4, state: 'paused', why: { kind: 'changed', places: ['program'] } }; tell(); await settle(); assert.deepEqual([s.see('workflow')!.state, s.see('workflow')!.at], ['paused', null]);
  run = { ...begun, step: 5, state: 'done', path: { waits: [], on: { program: 'welcome' }, seen: [], used: [] } }; tell(); await settle();
  assert.deepEqual([s.see('workflow')!.state, s.see('workflow')!.now, s.see('workflow')!.next], ['done', 'Welcome', []]); await refused(s, phone(), next(5), 'gone');
  run = null; tell(); await settle(); assert.equal(s.desk.sections().has('workflow'), false);
});
