import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// One open Lumen window, following slides that a phone puts on screen through the station.
const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url));
interface Engine {
  index: { value: number }; blanked: { value: boolean }; projectionState: { value: { itemId?: string; cue?: unknown } };
  jumpTo(index: number): void; toggleBlank(): void; applyExternal(state: unknown): void; applyRemotePresentation(state: unknown): void; dispose(): void;
}
const slides = (...ids: string[]) => ids.map(id => ({ id, type: 'notes', title: id, body: id, durationMs: 0 }));
async function openWindow(t: TestContext, listeningCue = false) {
  const { createServer } = await import(pathToFileURL(createRequire(path.join(frontend, 'package.json')).resolve('vite')).href) as { createServer(options: unknown): Promise<{ ssrLoadModule(id: string): Promise<Record<string, any>>; close(): Promise<void> }> };
  const modules: Record<string, string> = {
    '@/lib/broadcast': 'export const sent = []; export const broadcast = message => { if (message.t === "state") sent.push(message.payload.itemId + (message.payload.blanked ? " hidden" : "")); };',
    '@/lib/preload': 'export const preload = () => {}; export const releasePreload = () => {};',
    '@/stores/content': 'import { reactive } from "vue"; export const deck = reactive({ items: [] }); export const useContentStore = () => ({ playlistForChannel: () => ({ id: "deck", items: deck.items }) });',
    'window-under-test': 'export { sent } from "@/lib/broadcast"; export { deck } from "@/stores/content"; export { nextTick } from "vue"; export { createPlaybackEngine } from "/src/lib/engine.ts";',
  };
  const vite = await createServer({ root: frontend, configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
    resolve: { alias: [{ find: /^@\/(?!lib\/broadcast$|lib\/preload$|stores\/content$)/, replacement: `${path.join(frontend, 'src')}/` }] },
    plugins: [{ name: 'fakes', enforce: 'pre', resolveId: (id: string) => id in modules ? `\0${id}` : null, load: (id: string) => modules[id.slice(1)] ?? null }] });
  t.after(() => vite.close());
  const { sent, deck, nextTick, createPlaybackEngine } = await vite.ssrLoadModule('window-under-test');
  deck.items = slides('one', 'two', 'three');
  const engine: Engine = createPlaybackEngine('notes', { listeningCue }); t.after(() => engine.dispose());
  await nextTick(); sent.length = 0;
  return { engine, deck: deck as { items: unknown[] }, settle: () => nextTick() as Promise<void>, sent: () => sent.splice(0) as string[] };
}
const phone = (itemId: string, more = {}) => ({ channelId: 'notes', playlistId: 'deck', index: 0, itemId, mode: 'manual', playing: false, blanked: false, startedAt: null, durationMs: 0, listeningManual: true, ...more });

test('a window follows a phone’s slides and never sends them back', async t => {
  const { engine, settle, sent } = await openWindow(t);
  engine.applyRemotePresentation(phone('two')); await settle(); engine.applyRemotePresentation(phone('three')); await settle();
  assert.equal(engine.projectionState.value.itemId, 'three'); assert.deepEqual(sent(), [], 'On a slow computer slide two would come back over slide three.');
  engine.applyRemotePresentation(phone('three', { blanked: true })); await settle(); assert.equal(engine.blanked.value, true); assert.deepEqual(sent(), []);
  engine.jumpTo(0); await settle(); assert.deepEqual(sent(), ['one hidden'], 'What is done in this window still goes out.');
  engine.applyRemotePresentation(phone('two')); await settle(); engine.toggleBlank(); await settle(); assert.deepEqual(sent(), ['two hidden']);
});

test('a slide this window doesn’t have yet is followed when it arrives', async t => {
  const { engine, deck, settle, sent } = await openWindow(t), now = Date.now, wait = (ms: number) => { const at = now() + ms; Date.now = () => at; };
  t.after(() => { Date.now = now; });
  engine.applyRemotePresentation(phone('new')); await settle(); assert.deepEqual([engine.projectionState.value.itemId, sent()], ['one', []]);
  deck.items = slides('one', 'two', 'three', 'new'); await settle(); await settle();
  assert.deepEqual([engine.projectionState.value.itemId, sent()], ['new', []]);
  // It also arrives in front of the others, which moves every number.
  engine.applyRemotePresentation(phone('newer')); deck.items = slides('newer', 'one', 'two', 'three', 'new'); await settle(); await settle();
  assert.deepEqual([engine.projectionState.value.itemId, engine.index.value, sent()], ['newer', 0, []]);
  // Someone at this computer has chosen another slide meanwhile, or it took too long.
  engine.applyRemotePresentation(phone('newest')); engine.jumpTo(2); await settle(); assert.deepEqual(sent(), ['two']);
  deck.items = [...deck.items, ...slides('newest')]; await settle(); assert.equal(engine.projectionState.value.itemId, 'two');
  engine.applyRemotePresentation(phone('late')); wait(11_000); deck.items = [...deck.items, ...slides('late')]; await settle(); assert.equal(engine.projectionState.value.itemId, 'two');
  assert.deepEqual(new Set(sent()), new Set(['two']), 'It goes on with its own slide.');
});

test('on Notes a phone’s slide replaces spoken words, and hiding the words keeps them', async t => {
  const { engine, settle, sent } = await openWindow(t, true), cue = { id: 'listen_1', type: 'notes', title: '', body: 'Spoken words', durationMs: 0 };
  engine.applyExternal({ ...phone(''), itemId: undefined, cue }); await settle(); assert.ok(engine.projectionState.value.cue);
  engine.applyExternal({ ...phone(''), itemId: undefined, cue, blanked: true }); await settle(); assert.ok(engine.projectionState.value.cue); assert.equal(engine.blanked.value, true);
  engine.applyRemotePresentation(phone('two')); await settle();
  assert.deepEqual([engine.projectionState.value.itemId, engine.projectionState.value.cue, engine.blanked.value, sent()], ['two', undefined, false, []]);
});
