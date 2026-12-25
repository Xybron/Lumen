import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RemoteAction, RemoteArea, RemoteFailure, RemoteHolder } from '../../shared/remote-control.js';
import type { StudioSource, StudioStatus } from '../../shared/production.js';
import type { RemoteVisitor } from '../src/remote/types.js';
import { REMOTE_AREAS, REMOTE_LIMITS } from '../../shared/remote-control.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// Who controls which area: phones among themselves, never the person at the computer.
process.env.LUMEN_DATA_DIR = await testTempDir('lumen-remote-holds-data-');
const { createRemoteDesk } = await import('../src/remote/desk.js');
const { Holds } = await import('../src/remote/holds.js');
const { ContentSchema } = await import('../src/schema.js');
const { ProductionStore } = await import('../src/production-store.js');
const { initialProduction } = await import('../src/production-schema.js');
const { WorshipLibrary } = await import('../src/worship-library.js');
const { attachWebSocket } = await import('../src/ws.js');

const LOST = REMOTE_LIMITS.holdLostMs, AWAY = REMOTE_LIMITS.holdAwayMs;
const ruth: RemoteHolder = { phone: 'r', name: 'Ruth' }, daniel: RemoteHolder = { phone: 'd', name: 'Daniel' };

test('an area stays with whoever is on its page, however long nothing happens', () => {
  let now = 50; const holds = new Holds(() => now), on = (...areas: RemoteArea[]) => ({ visible: true, areas });
  assert.equal(holds.watched, false); holds.look(ruth, on('scenes')); assert.equal(holds.watched, true);
  assert.equal(holds.holder('scenes'), null, 'looking takes nothing');
  holds.take(ruth, 'scenes'); now += 3 * 3_600_000; assert.deepEqual(holds.holder('scenes'), ruth); assert.deepEqual(holds.holding('r'), ['scenes']);
  assert.deepEqual(holds.holding('d'), []);
  // Another page: a minute after leaving, or after the last thing done there from elsewhere.
  holds.look(ruth, on('lyrics')); now += AWAY - 1; assert.deepEqual(holds.holder('scenes'), ruth); holds.take(ruth, 'scenes'); now += AWAY - 1;
  assert.deepEqual(holds.holder('scenes'), ruth);
  holds.look(ruth, on('lyrics', 'notes')); now += 1; assert.equal(holds.holder('scenes'), null, 'more pages elsewhere don’t start the minute again');
  holds.take(ruth, 'scenes'); now += AWAY - 1; holds.look(ruth, on('scenes')); now += AWAY * 5; assert.deepEqual(holds.holder('scenes'), ruth, 'back in time');
  // A dark phone: ten seconds, from when it went dark.
  holds.look(ruth, { visible: false, areas: [] }); assert.equal(holds.watched, false); now += LOST - 1; holds.look(ruth, { visible: false, areas: ['scenes'] });
  assert.deepEqual(holds.holder('scenes'), ruth);
  holds.look(ruth, null); now += 1; assert.equal(holds.holder('scenes'), null, 'going away for good doesn’t start them again');
  holds.look(ruth, on('scenes')); holds.take(ruth, 'scenes'); holds.look(ruth, null); now += LOST - 1; holds.look(ruth, on('scenes')); now += LOST;
  assert.deepEqual(holds.holder('scenes'), ruth, 'a lost connection that came back');
  holds.look(ruth, null); now += LOST; holds.look(ruth, on('scenes')); assert.equal(holds.holder('scenes'), null, 'too late: it was free in between');
  // What arrives from a phone that isn't visible is a sign of life.
  holds.look(ruth, null); holds.take(ruth, 'scenes'); now += LOST - 1; holds.take(ruth, 'scenes'); now += LOST - 1; assert.deepEqual(holds.holder('scenes'), ruth);
  now += 1; assert.equal(holds.holder('scenes'), null);
  // Names follow the phone, and only the holder gives an area back.
  holds.take(ruth, 'audio'); holds.look({ phone: 'r', name: 'Ruth 2' }, on('audio')); assert.equal(holds.holder('audio')!.name, 'Ruth 2');
  holds.release('d', 'audio'); assert.equal(holds.holder('audio')!.phone, 'r'); holds.release('r', 'audio'); assert.equal(holds.holder('audio'), null);
});

async function station(t: TestContext) {
  const looks = new Set<() => void>();
  t.mock.method(globalThis, 'setInterval', (run: () => void) => { looks.add(run); return Object.assign(run, { unref() {} }); });
  t.mock.method(globalThis, 'clearInterval', (run: () => void) => { looks.delete(run); });
  const directory = await testTempDir('lumen-remote-holds-'); t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const first = initialProduction(), news: StudioSource = { id: 'news', name: 'news', kind: 'channel', channelId: 'news', loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } };
  const scenes = ['welcome', 'camera', 'words', 'notices'].map(id => ({ ...structuredClone(first.scenes[0]), id, name: id, layers: id === 'notices' ? [{ ...first.scenes[0].layers[0], kind: 'source' as const, sourceId: 'news' }] : [] }));
  await fs.writeFile(path.join(directory, 'production.json'), JSON.stringify({ ...first, scenes, sources: [...first.sources, news], previewSceneId: 'camera', program: scenes[0], programTransition: { id: 'before', kind: 'cut', durationMs: 0 } }));
  const store = new ProductionStore(directory); await store.init(); const library = new WorshipLibrary(':memory:'); t.after(() => library.close());
  const content = ContentSchema.parse({ version: 2, updatedAt: 'now', settings: {}, music: {}, channels: [{ id: 'news', name: 'Notices', kind: 'announcement', playlistId: 'news' }, { id: 'notes', name: 'Notes', kind: 'notes', playlistId: 'notes' }],
    playlists: [{ id: 'news', name: 'News', items: ['one', 'two', 'three'].map(id => ({ id, type: 'announcement', title: id })) }, { id: 'notes', name: 'Notes', items: [{ id: 'note', type: 'notes', title: 'Note', body: 'Words' }] }] });
  const it = { store, now: 1_000_000 }, sent: unknown[] = [], relay = attachWebSocket(), status = { state: 'running', levels: {}, sources: {}, recording: null } as unknown as StudioStatus;
  const desk = createRemoteDesk({
    production: { get: () => store.get(), status: () => status, subscribe: store.subscribe.bind(store), take: store.remoteTake.bind(store), takeChannel: store.remoteTakeChannel.bind(store), audio: store.remoteAudio.bind(store) },
    worship: { library, mobile: {} as never }, relay: { ...relay, injectRemote: message => { sent.push(message.t); return relay.injectRemote(message); } },
    content: async () => content, rest: () => null, onrest: () => () => {}, assertProduction: () => {}, clock: () => it.now });
  t.after(() => desk.close()); await new Promise(resolve => setImmediate(resolve));
  const holder = (area: RemoteArea) => desk.sections().get(`hold:${area}`)!.d as RemoteHolder | null;
  const pass = (ms: number) => { it.now += ms; for (const run of [...looks]) run(); };
  const live = () => (desk.sections().get('channel:news')!.d as { live: { key: string } | null }).live?.key;
  return Object.assign(it, { desk, relay, sent, holder, pass, live });
}
const visitor = (who: RemoteHolder, areas: readonly RemoteArea[] = REMOTE_AREAS): RemoteVisitor => ({ ...who, areas: () => new Set(areas), check() {} });
const show = (id: string): RemoteAction => ({ do: 'show', channel: 'news', item: { kind: 'slide', id } }), cut = (scene: string, saw: string): RemoteAction => ({ do: 'take', scene, how: 'cut', saw });
const hold = (area: RemoteArea, take: boolean): RemoteAction => ({ do: 'hold', area, take });

test('the first action in a free area takes it and runs, and everyone sees who has it', async t => {
  const s = await station(t), act = (who: RemoteHolder, action: RemoteAction, at = s.now) => s.desk.act(visitor(who), action, at);
  s.desk.look(ruth, { visible: true, areas: ['slides'] }); s.desk.look(daniel, { visible: true, areas: ['slides'] });
  assert.deepEqual(REMOTE_AREAS.map(s.holder), REMOTE_AREAS.map(() => null));
  assert.deepEqual(await act(ruth, show('two')), { ok: true }); assert.equal(s.live(), 'two'); assert.deepEqual(s.holder('slides'), ruth);
  assert.deepEqual(await act(daniel, show('one')), { ok: false, why: 'held', message: 'Someone else has this area.', by: 'Ruth', area: 'slides' });
  assert.equal(s.live(), 'two');
  // Areas never block each other, and the desktop is never stopped.
  const { run } = s.desk.sections().get('program')!.d as { run: string }; assert.deepEqual(await act(daniel, cut('camera', run)), { ok: true });
  assert.deepEqual(s.holder('scenes'), daniel);
  s.relay.injectRemote({ t: 'state', channel: 'news', payload: { playlistId: 'news', index: 2, itemId: 'three' } }); assert.equal(s.live(), 'three');
  assert.deepEqual(s.holder('slides'), ruth);
  // Taking over sends nothing live, and works for anyone whose link has the area.
  const before = s.sent.length; assert.deepEqual(await act(daniel, hold('slides', true)), { ok: true }); assert.deepEqual(s.holder('slides'), daniel);
  assert.equal(s.sent.length, before); assert.equal(s.live(), 'three');
  assert.deepEqual(s.desk.holding('d'), ['scenes', 'slides']); assert.equal((await act(ruth, show('one'))).ok, false);
  assert.deepEqual(await act(daniel, show('two')), { ok: true });
  // Only its holder gives it back. Giving back what is free is fine.
  const other = await act(ruth, hold('slides', false)); assert.equal(!other.ok && other.why, 'held');
  assert.deepEqual(await act(daniel, hold('slides', false)), { ok: true }); assert.equal(s.holder('slides'), null);
  assert.deepEqual(await act(ruth, hold('slides', false)), { ok: true }); assert.equal(s.holder('slides'), null);
  assert.deepEqual(await act(ruth, show('one'), s.now + 1), { ok: true });
  const narrow = await s.desk.act(visitor(daniel, ['scenes']), hold('slides', true), s.now + 1); assert.equal(!narrow.ok && narrow.why, 'area');
  assert.deepEqual(s.holder('slides'), ruth);
});

test('a tap that is refused takes no area, for every reason there is', async t => {
  const s = await station(t); s.desk.look(ruth, { visible: true, areas: ['slides', 'scenes'] });
  const tries: [RemoteFailure, RemoteAction, number?, RemoteArea[]?][] = [
    ['gone', show('nowhere')], ['gone', { do: 'show', channel: 'elsewhere', item: { kind: 'slide', id: 'one' } }], ['gone', { do: 'show', channel: 'news', item: { kind: 'lyrics', songId: 'a', sectionId: 'b' } }],
    ['gone', { do: 'step', channel: 'news', by: -1, from: 'one' }], ['changed', { do: 'step', channel: 'news', by: 1, from: '' }], ['late', show('one'), -5001], ['late', show('one'), 2001], ['area', show('one'), 0, ['scenes']], ['changed', cut('camera', 'something else')], ['gone', cut('nowhere', 'before')],
    ['error', { do: 'program', channel: 'notes', how: 'cut', saw: 'before' }], ['changed', { do: 'audio', source: 'mic', muted: true }],
  ];
  for (const [why, action, late = 0, areas = [...REMOTE_AREAS]] of tries) {
    const done = await s.desk.act(visitor(ruth, areas), action, s.now + late);
    assert.equal(!done.ok && done.why, why, JSON.stringify(action)); assert.deepEqual(s.desk.holding('r'), []); assert.equal(s.sent.length, 0);
  }
  // Nor does it count as this phone's newest tap.
  assert.deepEqual(await s.desk.act(visitor(ruth), show('one'), s.now - 4000), { ok: true });
});

test('two phones that tap a free area at the same moment: one has it, the other hears who', async t => {
  const s = await station(t);
  const [first, second] = await Promise.all([s.desk.act(visitor(ruth), cut('camera', 'before'), s.now), s.desk.act(visitor(daniel), cut('words', 'before'), s.now)]);
  assert.deepEqual(first, { ok: true }); assert.deepEqual(second, { ok: false, why: 'held', message: 'Someone else has this area.', by: 'Ruth', area: 'scenes' });
  assert.equal(s.store.get().program!.id, 'camera');
  // Taken over while a cut is on its way to the disk: the cut doesn't happen.
  const { run } = s.desk.sections().get('program')!.d as { run: string }, cutting = s.desk.act(visitor(ruth), cut('words', run), s.now + 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await s.desk.act(visitor(daniel), hold('scenes', true), s.now + 1), { ok: true }); const lost = await cutting;
  assert.equal(!lost.ok && lost.why, 'held'); assert.equal(s.store.get().program!.id, 'camera'); assert.deepEqual(s.holder('scenes'), daniel);
});

test('Put on screen needs Scenes to be free, and leaves it so', async t => {
  const s = await station(t), program: RemoteAction = { do: 'program', channel: 'news', how: 'cut', saw: 'before' };
  await s.desk.act(visitor(daniel), hold('scenes', true), s.now);
  assert.deepEqual(await s.desk.act(visitor(ruth), program, s.now), { ok: false, why: 'held', message: 'Someone else has this area.', by: 'Daniel', area: 'scenes' });
  assert.deepEqual(s.desk.holding('r'), []);
  await s.desk.act(visitor(daniel), hold('scenes', false), s.now); assert.deepEqual(await s.desk.act(visitor(ruth), program, s.now), { ok: true });
  assert.equal(s.holder('scenes'), null); assert.deepEqual(s.holder('slides'), ruth); assert.equal(s.store.get().program!.id, 'notices');
});

test('phones hear when an area is free again, and when someone else has it', async t => {
  const s = await station(t); s.desk.look(ruth, { visible: true, areas: ['slides'] }); s.desk.look(daniel, { visible: true, areas: ['slides'] });
  await s.desk.act(visitor(ruth), show('one'), s.now); let told = 0; s.desk.subscribe(() => told++); s.pass(30 * 60_000);
  assert.deepEqual(s.holder('slides'), ruth, 'through a long sermon');
  s.desk.look(ruth, { visible: false, areas: [] }); s.pass(LOST - 1); assert.deepEqual(s.holder('slides'), ruth); s.pass(1);
  assert.equal(s.desk.sections().get('hold:slides')!.d, null); await null; assert.equal(told, 1);
  assert.deepEqual(await s.desk.act(visitor(daniel), show('two'), s.now), { ok: true }); s.desk.look(daniel, { visible: true, areas: ['notes'] }); s.pass(AWAY - 1);
  assert.deepEqual(s.holder('slides'), daniel); s.pass(1); assert.equal(s.holder('slides'), null);
  // Nobody looks, so nothing runs. It is free all the same when someone asks.
  await s.desk.act(visitor(daniel), show('one'), s.now); s.desk.look(daniel, null); s.desk.look(ruth, null); s.pass(1000);
  assert.deepEqual(s.desk.holding('d'), ['slides']); s.now += LOST; assert.deepEqual(s.desk.holding('d'), []);
  s.desk.look(ruth, { visible: true, areas: ['slides'] }); assert.equal(s.holder('slides'), null);
});
