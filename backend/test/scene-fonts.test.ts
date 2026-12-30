import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneFonts } from '../../frontend/src/lib/studio/scene-fonts.js';
import { fontNames, fontsReady } from '../../frontend/src/lib/fonts.js';
import { initialProduction } from '../src/production-schema.js';
import type { SceneLayer } from '../../shared/production.js';

const ids = (state: Parameters<typeof sceneFonts>[0]) => [...new Set(sceneFonts(state).map(use => use.id).filter(Boolean))].sort();

test('fonts are ready before a scene is needed, wherever it is: saved, in Program or on a screen of its own', () => {
  const state = initialProduction(), base: SceneLayer = { ...state.scenes[0].layers[0], fontFamily: undefined };
  const scene = (id: string, layer: Partial<SceneLayer>) => ({ ...structuredClone(state.scenes[0]), id, layers: [{ ...structuredClone(base), ...layer }] });
  state.scenes = [scene('saved', { fontFamily: 'lora', fontWeight: 700, italic: true })];
  state.program = scene('live', { kind: 'source', fontFamily: 'anton' });
  state.outputs = [{ ...state.outputs[0], scene: scene('screen', { kind: 'source', scripture: { reference: { fontFamily: 'bebas-neue' } }, lyrics: { title: { fontFamily: 'pacifico' } } }) }];
  assert.deepEqual(ids(state), ['anton', 'bebas-neue', 'lora', 'pacifico']);
  assert.deepEqual(sceneFonts(state).find(use => use.id === 'lora'), { id: 'lora', weight: 700, italic: true });
  assert.deepEqual(ids({ scenes: [scene('box', { kind: 'shape', fontFamily: 'lora' } as Partial<SceneLayer>)], program: null, outputs: [] }), [], 'shapes have no text');
});

test('outside a page there is nothing to wait for, and every font still has names to draw with', () => {
  assert.equal(fontsReady([{ id: 'lora', weight: 400 }]), null);
  assert.match(fontNames('lora'), /^lumen-lora, /); assert.equal(fontNames(undefined), fontNames('system')); assert.equal(fontNames('no-such-font', 'inter'), fontNames('inter'));
});
