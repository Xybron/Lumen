import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProductionStore } from '../src/production-store.js';
import { ProductionSchema } from '../src/production-schema.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// A pinned screen (a confidence monitor, say) follows each saved edit to its
// scene, unless it holds them for Update scene. Program never does.
async function fixture(assertProduction?: () => void) {
  const dir = await testTempDir('lumen-pinned-edits-test-');
  const store = new ProductionStore(dir, undefined, undefined, undefined, assertProduction); await store.init();
  let state = await store.command(0, { type: 'take', sceneId: 'scene_welcome' });
  state = await store.command(state.revision, { type: 'route', outputId: 'screen_main', sceneId: 'scene_welcome' });
  return { dir, store, state, close: () => fs.rm(dir, { recursive: true, force: true }) };
}

test('a pinned screen follows saved edits without replaying its entrance, while Program waits for a Take', async () => {
  const f = await fixture();
  try {
    let state = f.state;
    const run = state.outputs[0].sceneRunId, program = structuredClone(state.program);
    assert.ok(run);
    state.scenes[0].layers[1].text = 'Bigger text for the preacher';
    state.scenes[0].layers[1].fontSize = 120;
    state.outputs[0].scene!.layers[1].text = 'Forged pinned copy';
    state.outputs[0].sceneRunId = 'forged_run';
    state = await f.store.save(state);
    assert.deepEqual(state.outputs[0].scene, state.scenes[0], 'the screen shows the saved scene, never the client copy');
    assert.equal(state.outputs[0].sceneRunId, run, 'following an edit never replays the entrance');
    assert.equal(state.outputs[0].mode, 'scene');
    assert.equal(Object.hasOwn(state.outputs[0], 'holdEdits'), false);
    assert.deepEqual(state.program, program, 'Program still waits for the next Take');
    assert.deepEqual(state.outputs[1].scene, null, 'a screen that follows Program is untouched');
    const restarted = new ProductionStore(f.dir); await restarted.init();
    assert.deepEqual(restarted.get(), state);
  } finally { await f.close(); }
});

test('a screen that holds edits keeps its copy until Update scene, and following again catches up', async () => {
  const f = await fixture();
  try {
    let state = f.state;
    const run = state.outputs[0].sceneRunId;
    state.outputs[0].holdEdits = true;
    state = await f.store.save(state);
    assert.equal(state.outputs[0].holdEdits, true);
    const copy = structuredClone(state.outputs[0].scene);
    state.scenes[0].layers[1].text = 'Held edit';
    state = await f.store.save(state);
    assert.deepEqual(state.outputs[0].scene, copy, 'a held screen keeps its copy');
    assert.equal(state.outputs[0].sceneRunId, run);

    state = await f.store.command(state.revision, { type: 'route', outputId: 'screen_main', sceneId: 'scene_welcome' });
    assert.equal(state.outputs[0].scene!.layers[1].text, 'Held edit', 'Update scene sends the edits');
    assert.notEqual(state.outputs[0].sceneRunId, run, 'Update scene replays the entrance, as before');
    assert.equal(state.outputs[0].holdEdits, true, 'the screen keeps holding later edits');

    const updatedRun = state.outputs[0].sceneRunId;
    state.scenes[0].layers[1].text = 'Waiting edit';
    state = await f.store.save(state);
    assert.equal(state.outputs[0].scene!.layers[1].text, 'Held edit');
    state.outputs[0].holdEdits = false;
    state = await f.store.save(state);
    assert.equal(state.outputs[0].scene!.layers[1].text, 'Waiting edit', 'following again catches up at once');
    assert.equal(state.outputs[0].sceneRunId, updatedRun);
    assert.equal(Object.hasOwn(state.outputs[0], 'holdEdits'), false, 'following is stored as the default');
    const restarted = new ProductionStore(f.dir); await restarted.init();
    assert.deepEqual(restarted.get(), state);
  } finally { await f.close(); }
});

test('a deleted scene leaves its screen the last copy', async () => {
  const f = await fixture();
  try {
    let state = f.state;
    state.scenes[0].layers[1].text = 'Last words';
    state = await f.store.save(state);
    state = await f.store.command(state.revision, { type: 'take', sceneId: 'scene_message' });
    state.scenes = state.scenes.filter(scene => scene.id !== 'scene_welcome');
    state.previewSceneId = 'scene_message';
    state = await f.store.save(state);
    assert.equal(state.outputs[0].mode, 'scene');
    assert.equal(state.outputs[0].scene!.id, 'scene_welcome');
    assert.equal(state.outputs[0].scene!.layers[1].text, 'Last words');
    assert.equal(ProductionSchema.safeParse(state).success, true);
  } finally { await f.close(); }
});

test('while production is unavailable a pinned screen keeps its copy, and catches up once it returns', async () => {
  let allowed = true;
  const f = await fixture(() => { if (!allowed) throw new Error('Install the required update before starting production.'); });
  try {
    let state = f.state;
    const copy = structuredClone(state.outputs[0].scene);
    allowed = false;
    state.scenes[0].layers[1].text = 'Edited while unavailable';
    state = await f.store.save(state);
    assert.equal(state.scenes[0].layers[1].text, 'Edited while unavailable', 'editing stays possible');
    assert.deepEqual(state.outputs[0].scene, copy, 'the screen does not change while production is unavailable');
    allowed = true;
    state = await f.store.save(state);
    assert.equal(state.outputs[0].scene!.layers[1].text, 'Edited while unavailable');
  } finally { await f.close(); }
});
