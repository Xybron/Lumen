import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ProductionError, ProductionStore } from '../src/production-store.js';
import { initialProduction } from '../src/production-schema.js';
import type { ProductionState, StudioSource } from '../../shared/production.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// What phones do to Program and Main audio while someone works in Studio on the computer.
const microphone: StudioSource = { id: 'mic', name: 'Pulpit', kind: 'microphone', loop: false, audio: { volume: 1, muted: false, mode: 'always', delayMs: 0 } };
async function studio(t: TestContext) {
  const dir = await testTempDir('lumen-production-remote-'); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const state = initialProduction(), [first] = state.scenes;
  state.scenes = ['welcome', 'camera', 'words', 'notices'].map(id => ({ ...structuredClone(first), id, name: id, layers: [] }));
  state.previewSceneId = 'camera'; state.program = structuredClone(state.scenes[0]);
  state.programTransition = { id: 'before', kind: 'cut', durationMs: 0 };
  state.sources = [...state.sources, microphone]; state.mainAudioSourceId = microphone.id;
  await fs.writeFile(path.join(dir, 'production.json'), JSON.stringify(state));
  const store = new ProductionStore(dir); await store.init();
  return { dir, store };
}
const allowed = () => {};
const heard = (state: ProductionState) => state.sources.find(source => source.id === 'mic')!.audio;
const conflict = (error: unknown) => error instanceof ProductionError && error.status === 409 && /Studio changed on another device/.test(error.message);

test('a phone’s cut never refuses or undoes what an operator started before it', async t => {
  const { store } = await studio(t), dragging = store.get();
  dragging.scenes[2].name = 'Words, moved';
  const cut = await store.remoteTake({ sceneId: 'camera', transition: 'cut' }, allowed);
  assert.equal(cut.program!.id, 'camera'); assert.equal(cut.previewSceneId, 'camera', 'Studio’s Preview stays where it was.');
  await store.remoteTake({ sceneId: 'notices', transition: 'fade', durationMs: 500 }, allowed);
  const saved = await store.save(dragging);
  assert.equal(saved.scenes[2].name, 'Words, moved'); assert.equal(saved.program!.id, 'notices', 'And the edit leaves Program alone.');
  assert.equal(saved.programTransition!.kind, 'fade'); assert.equal(saved.revision, dragging.revision + 3);
});

test('an operator’s own cut at the same moment goes through, last', async t => {
  const { store } = await studio(t), seen = store.get().revision;
  const [phone, operator] = await Promise.all([
    store.remoteTake({ sceneId: 'notices', transition: 'cut' }, allowed),
    store.command(seen, { type: 'take', sceneId: 'camera', transition: 'cut', swapPreview: true }),
  ]);
  assert.equal(phone.program!.id, 'notices'); assert.equal(operator.program!.id, 'camera');
  assert.equal(operator.previewSceneId, 'notices', 'Cut still swaps with what was really on Program.');
  assert.notEqual(phone.programTransition!.id, operator.programTransition!.id);
});

test('two operators still can’t overwrite each other, with or without a phone in between', async t => {
  const { store } = await studio(t), one = store.get(), two = store.get();
  one.scenes[1].name = 'Camera, by one'; two.scenes[1].name = 'Camera, by two';
  await store.remoteTake({ sceneId: 'camera', transition: 'cut' }, allowed);
  await store.save(one);
  await assert.rejects(store.save(two), conflict);
  await store.remoteTake({ sceneId: 'words', transition: 'cut' }, allowed);
  await assert.rejects(store.save(two), conflict);
  await assert.rejects(store.command(two.revision, { type: 'clear-program' }), conflict);
  await assert.rejects(store.save({ ...store.get(), revision: store.get().revision + 5 }), conflict, 'Nor a revision that never was.');
  assert.equal(store.get().scenes[1].name, 'Camera, by one');
});

test('a phone’s mute or volume survives an edit that was already on its way', async t => {
  const { store } = await studio(t), editing = store.get();
  editing.scenes[0].name = 'Welcome!'; heard(editing).volume = .4;
  await store.remoteAudio({ sourceId: 'mic', muted: true }, allowed);
  const saved = await store.save(editing);
  assert.deepEqual([heard(saved).muted, heard(saved).volume, saved.scenes[0].name], [true, .4, 'Welcome!'], 'Only what the phone changed is kept.');
  // Someone who has seen the mute can still unmute, even with another phone change on top.
  await store.remoteAudio({ sourceId: 'mic', muted: true }, allowed);
  const unmuting = store.get(); heard(unmuting).muted = false;
  await store.remoteAudio({ sourceId: 'mic', volume: .8 }, allowed);
  assert.deepEqual([heard(await store.save(unmuting)).muted, heard(store.get()).volume], [false, .8]);
  assert.deepEqual([store.get().masterMuted, store.get().masterVolume], [editing.masterMuted, editing.masterVolume]);
});

test('the phone’s right to do this is asked first and again as it is saved', async t => {
  const { dir, store } = await studio(t), before = store.get(), seen: (string | undefined)[] = [];
  let asked = 0;
  await assert.rejects(store.remoteTake({ sceneId: 'camera', transition: 'cut' }, state => {
    seen.push(state.programTransition?.id); if (++asked === 2) throw new ProductionError(401, 'This phone was removed.');
  }), /removed/);
  assert.deepEqual(seen, ['before', 'before'], 'It sees what is on Program now.');
  assert.deepEqual(store.get(), before); assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'production.json'), 'utf8')), before);
  await assert.rejects(store.remoteAudio({ sourceId: 'mic', muted: true }, () => { throw new ProductionError(403, 'Not this phone.'); }), /Not this phone/);
  await assert.rejects(store.remoteTake({ sceneId: 'deleted', transition: 'cut' }, allowed), { status: 404 });
  await assert.rejects(store.remoteAudio({ sourceId: 'another', muted: true }, allowed), { status: 409 });
  assert.equal(store.get().revision, before.revision);
});

test('a phone’s Show on Program is only a cut, and never adds to Studio', async t => {
  const { store } = await studio(t), channel = { id: 'scripture', name: 'Scripture' }, show = () => store.remoteTakeChannel({ channelId: channel.id, transition: 'cut' }, allowed), before = store.get();
  await assert.rejects(show(), (error: unknown) => error instanceof ProductionError && error.status === 404 && /once from the computer/.test(error.message));
  assert.deepEqual(store.get(), before);
  const made = await store.takeChannel(before.revision, { channel });
  await store.remoteTake({ sceneId: 'camera', transition: 'cut' }, allowed);
  const editing = store.get(); editing.scenes[0].name = 'Welcome!';
  const shown = await show();
  assert.equal(shown.program!.id, made.program!.id); assert.equal(shown.previewSceneId, 'camera'); assert.equal(shown.scenes.length, 5);
  const saved = await store.save(editing); assert.equal(saved.scenes[0].name, 'Welcome!'); assert.equal(saved.program!.id, made.program!.id);
  assert.equal((await show()).revision, saved.revision, 'Pressing again replays nothing.');
});

test('a phone that takes the same scene again replays nothing, unless the scene was edited', async t => {
  const { store } = await studio(t), take = () => store.remoteTake({ sceneId: 'camera', transition: 'fade', durationMs: 500 }, allowed);
  const first = await take(), again = await take();
  assert.equal(again.programTransition!.id, first.programTransition!.id); assert.equal(again.revision, first.revision);
  const edited = store.get(); edited.scenes[1].background = '#123456'; await store.save(edited);
  const newer = await take(); assert.notEqual(newer.programTransition!.id, first.programTransition!.id); assert.equal(newer.program!.background, '#123456');
});

test('a listener that fails neither undoes a change nor keeps it from the others', async t => {
  const { store } = await studio(t), heard: number[] = [], errors: unknown[] = [], consoleError = console.error;
  console.error = (...values) => { errors.push(values); }; t.after(() => { console.error = consoleError; });
  store.subscribe(() => { throw new Error('a phone’s view failed'); }); store.subscribe(state => heard.push(state.revision));
  const taken = await store.command(store.get().revision, { type: 'take', sceneId: 'camera', transition: 'cut', swapPreview: true });
  assert.equal(taken.program!.id, 'camera'); assert.deepEqual(heard, [taken.revision]); assert.equal(errors.length, 1);
});

test('phones cutting while someone drags in Studio: every edit and every cut arrives', async t => {
  const { store } = await studio(t); let state = store.get(), refused = 0, saves = 0, dragging = true;
  const drag = (async () => {
    for (let x = 1; dragging; x++) {
      const next = structuredClone(state); next.scenes[0].name = `Welcome ${x}`;
      await new Promise(resolve => setTimeout(resolve, 2)); // On its way to the station.
      try { state = await store.save(next); saves++; } catch { refused++; state = store.get(); }
    }
  })();
  try {
    for (let index = 0; index < 40; index++) {
      const scene = index % 2 ? 'camera' : 'words';
      assert.equal((await store.remoteTake({ sceneId: scene, transition: 'cut' }, allowed)).program!.id, scene);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  } finally { dragging = false; await drag; }
  assert.equal(refused, 0); assert.ok(saves > 20, `${saves} saves`); assert.equal(store.get().program!.id, 'camera');
});
