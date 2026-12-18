import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProductionStore } from '../src/production-store.js';
import { SceneSchema } from '../src/production-schema.js';
import { PortableStudioSchema } from '../src/production-data-transfer.js';
import { backgroundPresets } from '../../frontend/src/lib/background-presets.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('scene backgrounds survive save, restart and portable export without publishing draft changes', async () => {
  const directory = await testTempDir('lumen-scene-backgrounds-');
  try {
    const store = new ProductionStore(directory); await store.init();
    const sceneId = store.get().scenes[0].id;
    let state = await store.command(0, { type: 'take', sceneId });
    state = await store.command(state.revision, { type: 'route', outputId: 'screen_main', sceneId });
    state.outputs[0].holdEdits = true; state = await store.save(state);
    const original = structuredClone(state.program);
    for (const preset of backgroundPresets) {
      state.scenes[0].background = preset.color;
      state.scenes[0].backgroundGradient = preset.gradient ?? null;
      state = await store.save(state);
      assert.deepEqual(state.program, original);
      assert.deepEqual(state.outputs.find(output => output.id === 'screen_main')?.scene, original);
      const reopened = new ProductionStore(directory); await reopened.init();
      assert.deepEqual(reopened.get().scenes[0], state.scenes[0], `${preset.name} survives restart`);
      const portable = PortableStudioSchema.parse({ scenes: state.scenes, sources: state.sources, animationPresets: state.animationPresets });
      assert.deepEqual(portable.scenes[0], state.scenes[0], `${preset.name} survives portable validation`);
    }
    const prism = backgroundPresets.find(preset => preset.name === 'Prism')!;
    state.scenes[0].background = prism.color; state.scenes[0].backgroundGradient = prism.gradient;
    state = await store.save(state);
    state = await store.command(state.revision, { type: 'take', sceneId, transition: 'fade', durationMs: 300 });
    assert.equal(state.program?.backgroundGradient, prism.gradient);
    assert.deepEqual(state.outputs.find(output => output.id === 'screen_main')?.scene, original);
    state = await store.command(state.revision, { type: 'route', outputId: 'screen_main', sceneId });
    assert.equal(state.outputs.find(output => output.id === 'screen_main')?.scene?.backgroundGradient, prism.gradient);
    assert.equal(SceneSchema.safeParse({ ...state.scenes[0], backgroundGradient: 'url(https://example.invalid/image)' }).success, false);
    const { backgroundGradient: _, ...legacy } = state.scenes[0];
    assert.deepEqual(SceneSchema.parse(legacy), legacy, 'existing solid scenes do not gain a gradient');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
