import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProductionStore, ProductionError } from '../src/production-store.js';
import { initialProduction } from '../src/production-schema.js';
import { channelProgramScene, channelScenes } from '../../shared/channel-scenes.js';
import type { ProductionState, SceneLayer, StudioScene, StudioSource } from '../../shared/production.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const scripture = { id: 'scripture', name: 'Scripture' };
function source(id = 'bible', channelId = scripture.id): StudioSource {
  return { id, name: 'Bible', kind: 'channel', channelId, loop: false, audio: { volume: 1, muted: false, mode: 'follow', delayMs: 0 } };
}
function layer(patch: Partial<SceneLayer> = {}): SceneLayer {
  return { id: 'bible_layer', name: 'Scripture', kind: 'source', sourceId: 'bible', visible: true, locked: false, x: 5, y: 70, width: 90, height: 24,
    opacity: 1, fit: 'contain', text: '', color: '#ffffff', background: '#00000000', fontSize: 48, fontWeight: 500, align: 'left', radius: 0, ...patch };
}
function scene(id: string, layers: SceneLayer[] = []): StudioScene { return { id, name: id, background: '#000000', layers }; }
function base(): ProductionState {
  const state = initialProduction();
  state.sources.push(source());
  state.program = structuredClone(state.scenes[0]);
  return state;
}
async function fixture(t: { after: (fn: () => Promise<void>) => void }, state = base()) {
  const dir = await testTempDir('lumen-channel-scenes-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'production.json'), JSON.stringify(state));
  const store = new ProductionStore(dir, () => {});
  await store.init();
  return store;
}
const rejects = (promise: Promise<unknown>, status: number, message: RegExp) =>
  assert.rejects(promise, (error: unknown) => error instanceof ProductionError && error.status === status && message.test(error.message));

test('the largest visible layer picks the scene; ties go to an earlier Send to Program scene, then scene order', () => {
  const state = base();
  state.scenes.push(scene('lower_third', [layer()]), scene('hidden', [layer({ visible: false, width: 100, height: 100, x: 0, y: 0 })]),
    scene('offcanvas', [layer({ x: 100 })]), scene('wide', [layer({ x: 0, y: 0, width: 100, height: 100 })]));
  assert.equal(channelProgramScene(state, scripture.id)?.scene.id, 'wide');
  assert.deepEqual(channelScenes(state, scripture.id).map(item => item.id), ['wide', 'lower_third']);
  state.scenes.push(scene('presentation_old', [layer({ x: 0, y: 0, width: 100, height: 100 })]), scene('wide_copy', [layer({ x: 0, y: 0, width: 100, height: 100 })]));
  assert.deepEqual(channelScenes(state, scripture.id).map(item => item.id), ['presentation_old', 'wide', 'wide_copy', 'lower_third']);
  assert.equal(channelProgramScene(state, scripture.id)?.linked, false);
  state.channelScenes = [{ channelId: scripture.id, sceneId: 'lower_third' }];
  assert.deepEqual(channelProgramScene(state, scripture.id), { scene: state.scenes.find(item => item.id === 'lower_third'), linked: true });
  // A link to a scene that no longer shows the channel is ignored.
  state.scenes.find(item => item.id === 'lower_third')!.layers = [];
  assert.equal(channelProgramScene(state, scripture.id)?.scene.id, 'presentation_old');
});

test('Send to Program adopts the scene that shows the channel, links it and fades without touching Preview', async t => {
  const state = base();
  state.scenes.push(scene('service', [layer()]));
  const store = await fixture(t, state);
  const result = await store.takeChannel(0, { channel: scripture, transition: 'fade', durationMs: 450 });
  assert.equal(result.program?.id, 'service');
  assert.deepEqual(result.channelScenes, [{ channelId: scripture.id, sceneId: 'service' }]);
  assert.deepEqual(result.programTransition && { kind: result.programTransition.kind, durationMs: result.programTransition.durationMs }, { kind: 'fade', durationMs: 450 });
  assert.equal(result.previewSceneId, state.previewSceneId);
  assert.equal(result.scenes.length, state.scenes.length, 'An existing scene is reused');
  // Pressing again while it is on Program changes nothing and replays no fade.
  const again = await store.takeChannel(result.revision, { channel: scripture, transition: 'fade' });
  assert.equal(again.revision, result.revision);
  assert.equal(again.programTransition?.id, result.programTransition?.id);
});

test('a channel no scene shows gets one muted source and a linked full-screen scene, made once', async t => {
  const state = base();
  state.sources = [];
  const store = await fixture(t, state);
  const lyrics = { id: 'lyrics', name: 'Lyrics' };
  const result = await store.takeChannel(0, { channel: lyrics });
  const made = result.scenes.at(-1)!;
  assert.match(made.id, /^presentation_/);
  assert.equal(made.name, 'Lyrics · Full screen');
  assert.equal(result.program?.id, made.id);
  assert.deepEqual(result.channelScenes, [{ channelId: 'lyrics', sceneId: made.id }]);
  const added = result.sources.filter(item => item.channelId === 'lyrics');
  assert.equal(added.length, 1);
  assert.equal(added[0].audio.muted, true);
  assert.deepEqual([made.layers[0].x, made.layers[0].y, made.layers[0].width, made.layers[0].height], [0, 0, 100, 100]);
  // Take another scene, then send again: the linked scene comes back.
  const other = await store.command(result.revision, { type: 'take', sceneId: 'scene_welcome' });
  const back = await store.takeChannel(other.revision, { channel: lyrics, transition: 'cut' });
  assert.equal(back.program?.id, made.id);
  assert.equal(back.scenes.length, result.scenes.length);
});

test('a template fallback may add only the channel’s own source and must show the channel', async t => {
  const state = base();
  state.sources = [];
  const store = await fixture(t, state);
  const template = (sources: StudioSource[], layers: SceneLayer[]) => ({ scene: { ...scene('template_scene', layers), name: 'Anything' }, sources });
  await rejects(store.takeChannel(0, { channel: scripture, fallback: template([{ ...source('camera'), kind: 'camera', channelId: undefined }], [layer({ sourceId: 'camera' })]) }), 422, /only that channel/);
  await rejects(store.takeChannel(0, { channel: scripture, fallback: template([source('bible', 'lyrics')], [layer()]) }), 422, /only that channel/);
  await rejects(store.takeChannel(0, { channel: scripture, fallback: template([source()], [layer({ visible: false })]) }), 422, /must show this channel/);
  const result = await store.takeChannel(0, { channel: scripture, fallback: template([source()], [layer({ x: 0, y: 0, width: 100, height: 100 })]) });
  assert.equal(result.program?.id, 'template_scene');
  assert.equal(result.scenes.at(-1)?.name, 'Scripture · Full screen');
  assert.equal(result.sources.find(item => item.id === 'bible')?.audio.muted, true);
  assert.deepEqual(result.channelScenes, [{ channelId: scripture.id, sceneId: 'template_scene' }]);
});

test('linking validates the scene, a deleted scene drops its link, and a save cannot forge links', async t => {
  const state = base();
  state.scenes.push(scene('service', [layer()]), scene('wide', [layer({ x: 0, y: 0, width: 100, height: 100 })]));
  const store = await fixture(t, state);
  await rejects(store.command(0, { type: 'link-channel-scene', channelId: scripture.id, sceneId: 'missing' }), 404, /deleted/);
  await rejects(store.command(0, { type: 'link-channel-scene', channelId: scripture.id, sceneId: 'scene_welcome' }), 422, /shows this channel/);
  let current = await store.command(0, { type: 'link-channel-scene', channelId: scripture.id, sceneId: 'service' });
  assert.deepEqual(current.channelScenes, [{ channelId: scripture.id, sceneId: 'service' }]);
  current = await store.save({ ...current, channelScenes: [{ channelId: scripture.id, sceneId: 'wide' }] });
  assert.deepEqual(current.channelScenes, [{ channelId: scripture.id, sceneId: 'service' }], 'Links change only through their command');
  current = await store.save({ ...current, scenes: current.scenes.filter(item => item.id !== 'service') });
  assert.equal(current.channelScenes, undefined);
  current = await store.command(current.revision, { type: 'link-channel-scene', channelId: scripture.id, sceneId: 'wide' });
  current = await store.command(current.revision, { type: 'link-channel-scene', channelId: scripture.id, sceneId: null });
  assert.equal(current.channelScenes, undefined);
});

test('a full-screen send picks a full-canvas scene without replacing the operator’s link', async t => {
  const state = base();
  state.scenes.push(scene('service', [layer()]), scene('wide', [layer({ x: 0, y: 0, width: 100, height: 100 })]));
  state.channelScenes = [{ channelId: scripture.id, sceneId: 'service' }];
  const store = await fixture(t, state);
  const result = await store.takeChannel(0, { channel: scripture, fullScreen: true });
  assert.equal(result.program?.id, 'wide');
  assert.deepEqual(result.channelScenes, [{ channelId: scripture.id, sceneId: 'service' }]);
});

test('a station guard and a full scene list stop Send to Program before anything is written', async t => {
  const state = base();
  state.sources = [];
  while (state.scenes.length < 60) state.scenes.push(scene(`filler_${state.scenes.length}`));
  const store = await fixture(t, state);
  await rejects(store.takeChannel(0, { channel: scripture }), 409, /60 scenes/);
  await rejects(store.takeChannel(0, { channel: scripture }, () => { throw new ProductionError(403, 'No rights.'); }), 403, /No rights/);
  assert.equal(store.get().revision, 0);
});
