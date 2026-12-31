import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ProductionStore } from '../src/production-store.js';
import { initialProduction } from '../src/production-schema.js';
import { withNewFonts, withoutNewFonts } from '../../shared/production-fonts.js';
import type { ProductionState, SceneLayer } from '../../shared/production.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const OLD_FONTS = ['system', 'arial', 'verdana', 'trebuchet', 'georgia', 'times', 'courier'];
/** Every font and case a document names, wherever it stands. */
const said = (value: unknown): string[] => !value || typeof value !== 'object' ? []
  : Object.entries(value).flatMap(([key, entry]) => key === 'fontFamily' || key === 'textTransform' ? [entry as string] : said(entry));
const style = (patch: Partial<SceneLayer>) => patch;

async function station(change: (state: ProductionState) => void) {
  const dir = await testTempDir('lumen-scene-fonts-'), store = new ProductionStore(dir); await store.init();
  const state = store.get(); change(state);
  const file = path.join(dir, 'production.json'), side = path.join(dir, 'production-fonts.json');
  const read = async (name: string) => JSON.parse(await fs.readFile(name, 'utf8'));
  const reopen = async () => { const next = new ProductionStore(dir); await next.init(); return next; };
  return { store, saved: await store.save(state), file, side, read, reopen, remove: () => fs.rm(dir, { recursive: true, force: true }) };
}
const text = (state: ProductionState, at = 0) => state.scenes[at].layers[0];

test('scenes with fonts from the library stay readable for an older Lumen, and open here as they were', async () => {
  const { store, saved, file, side, read, reopen, remove } = await station(state => {
    Object.assign(text(state), style({ fontFamily: 'playfair-display', textTransform: 'capitalize',
      scripture: { reference: { fontFamily: 'bebas-neue' }, version: { fontFamily: 'courier' } } }));
    Object.assign(text(state, 1), style({ fontFamily: 'georgia', textTransform: 'uppercase' }));
  });
  try {
    const plain = await read(file);
    for (const word of said(plain)) assert.ok([...OLD_FONTS, 'none', 'uppercase', 'lowercase'].includes(word), word);
    assert.equal(plain.scenes[0].layers[0].fontFamily, 'georgia', 'the nearest font an older Lumen has'); assert.equal(plain.scenes[0].layers[0].scripture.reference.fontFamily, 'arial');
    assert.deepEqual((await reopen()).get(), saved);
    const sceneId = saved.scenes[0].id, live = await store.command(saved.revision, { type: 'take', sceneId });
    assert.equal(live.program!.layers[0].fontFamily, 'playfair-display'); assert.deepEqual((await reopen()).get(), live, 'Program keeps its fonts too');
    assert.equal(Object.keys(await read(side)).length, 4);
  } finally { await remove(); }
});

test('the copyright line of a Bible goes beside the scenes too', async () => {
  const shown = { visible: true, fontFamily: 'lora', fontSize: 18 };
  const { store, saved, file, side, read, reopen, remove } = await station(state => {
    Object.assign(text(state), style({ scripture: { layout: 'split', attribution: shown } }));
    Object.assign(text(state, 1), style({ scripture: { attribution: { visible: false } } }));
  });
  try {
    const plain = await read(file);
    assert.deepEqual([text(plain).scripture, text(plain, 1).scripture], [{ layout: 'split' }, {}], 'Lumen up to 1.1.36 refuses a design that names it');
    assert.deepEqual((await reopen()).get(), saved);
    const live = await store.command(saved.revision, { type: 'take', sceneId: saved.scenes[0].id });
    assert.deepEqual(live.program!.layers[0].scripture!.attribution, shown); assert.deepEqual((await reopen()).get(), live, 'Program keeps it too');
    // An older Lumen took the design off this layer, so there is nothing left to put the line on.
    delete text(plain).scripture; await fs.writeFile(file, JSON.stringify(plain));
    assert.equal(text((await reopen()).get()).scripture, undefined);
    await fs.writeFile(side, JSON.stringify({ [`/scenes/${saved.scenes[1].id}/layers/${text(saved, 1).id}/scripture`]: { copyright: { visible: 'yes' } } }));
    assert.deepEqual(text((await reopen()).get(), 1).scripture, {}, 'A damaged choice is left out');
  } finally { await remove(); }
});

test('a station that uses no font from the library gets no second file', async () => {
  const { side, file, read, remove } = await station(state => { text(state).fontFamily = 'georgia'; });
  try {
    await assert.rejects(() => fs.stat(side), { code: 'ENOENT' }); assert.equal((await read(file)).scenes[0].layers[0].fontFamily, 'georgia');
  } finally { await remove(); }
});

test('what an older Lumen changed stays changed, and moved layers keep their fonts', async () => {
  const { file, read, reopen, remove } = await station(state => {
    const [layer] = state.scenes[0].layers;
    state.scenes[0].layers = ['a', 'b', 'c'].map(id => ({ ...structuredClone(layer), id, fontFamily: 'lora', textTransform: 'capitalize' }));
  });
  try {
    const plain = await read(file), [first, second, third] = plain.scenes[0].layers;
    first.fontFamily = 'verdana'; second.textTransform = 'uppercase';
    plain.scenes[0].layers = [third, first, { ...second }, { ...third, id: 'copy' }]; plain.scenes.reverse();
    await fs.writeFile(file, JSON.stringify(plain));
    const layers = (await reopen()).get().scenes.at(-1)!.layers.map(layer => [layer.id, layer.fontFamily, layer.textTransform]);
    assert.deepEqual(layers, [['c', 'lora', 'capitalize'], ['a', 'verdana', 'capitalize'], ['b', 'lora', 'uppercase'], ['copy', 'georgia', 'none']]);
  } finally { await remove(); }
});

test('a damaged or missing font file never keeps the scenes from opening', async () => {
  const { store, saved, side, reopen, remove } = await station(state => { text(state).fontFamily = 'lora'; });
  try {
    for (const content of ['', '{', 'null', '[]', '"text"', JSON.stringify({ [`/scenes/${saved.scenes[0].id}/layers/${text(saved).id}`]: { font: '../../secret', shown: 'georgia' } })]) {
      await fs.writeFile(side, content);
      const next = await reopen(); assert.equal(text(next.get()).fontFamily, 'georgia', content);
    }
    await fs.rm(side); assert.equal(text((await reopen()).get()).fontFamily, 'georgia');
    // The next change writes the fonts again.
    const again = await reopen(), state = again.get(); text(state).fontFamily = 'lora';
    await again.save(state); assert.equal(text((await reopen()).get()).fontFamily, 'lora');
    assert.equal(text(store.get()).fontFamily, 'lora');
  } finally { await remove(); }
});

test('a change that is taken back takes its fonts back too', async () => {
  const { store, saved, reopen, remove } = await station(state => { text(state).fontFamily = 'lora'; });
  try {
    const state = store.get(); text(state).fontFamily = 'bebas-neue';
    // The store checks other files last. If one of those refuses, nothing may stay behind.
    const { mutate } = store as unknown as { mutate(revision: null, change: (next: ProductionState) => void, commit: () => void): Promise<unknown> };
    await assert.rejects(() => mutate.call(store, null, next => { Object.assign(next, state); }, () => { throw new Error('refused'); }), /refused/);
    assert.deepEqual((await reopen()).get(), saved);
  } finally { await remove(); }
});

test('leaving fonts out and putting them back changes nothing else', () => {
  const state = initialProduction(), before = structuredClone(state);
  assert.deepEqual(withoutNewFonts(state), { plain: before, kept: {} });
  text(state).fontFamily = 'a-font-from-a-later-lumen';
  const { plain, kept } = withoutNewFonts(state);
  assert.equal(text(plain).fontFamily, 'system'); assert.equal(text(state).fontFamily, 'a-font-from-a-later-lumen', 'the document itself stays as it is');
  assert.deepEqual(withNewFonts(plain, kept), state); assert.deepEqual(withNewFonts(before, undefined), before);
});
