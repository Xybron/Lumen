import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { Item } from '../../frontend/src/types.js';
import { initialProduction } from '../src/production-schema.js';

async function loadRenderer() {
  const { default: esbuild } = await import('../../frontend/node_modules/esbuild/lib/main.js');
  const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url));
  const bundle = await esbuild.build({ absWorkingDir: frontend,
    stdin: { contents: 'export { paintScene, StudioCompositor } from "./src/lib/studio/compositor.ts"; export { SourceBank } from "./src/lib/studio/sources.ts";', resolveDir: frontend },
    tsconfig: 'tsconfig.json', bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' } });
  return import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
}
const renderer = loadRenderer();

test('unchanged slide and lower-third text are measured once while each new camera frame still paints', async t => {
  const { paintScene } = await renderer;
  class Video { videoWidth = 1920; videoHeight = 1080; }
  const originals = ['HTMLAudioElement', 'HTMLVideoElement'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.defineProperty(globalThis, 'HTMLVideoElement', { configurable: true, value: Video });
  Object.defineProperty(globalThis, 'HTMLAudioElement', { configurable: true, value: class {} });
  t.after(() => { for (const [key, value] of originals) if (value) Object.defineProperty(globalThis, key, value); else Reflect.deleteProperty(globalThis, key); });
  const screen = initialProduction().scenes[0], base = screen.layers[0], camera = new Video();
  const title = { ...base, kind: 'text' as const, text: 'A service announcement', fontSize: 44 };
  screen.layers = [
    { ...base, kind: 'source', sourceId: 'cam' },
    { ...base, kind: 'source', sourceId: 'deck', channelStyle: 'slide' }, title,
  ];
  let slide: Item = { id: 'cue_slide', type: 'text', durationMs: 0, body: 'A line from the service announcement. '.repeat(25),
    reference: 'Service notes', subtitle: 'Presentation credit', typography: { size: '2xl', weight: 600 } };
  const bank = { inputs: new Map([['cam', { source: { kind: 'camera' }, element: camera }], ['deck', { source: { kind: 'channel' }, element: null }]]),
    channelItem: () => slide, isTextChannel: () => false };
  const text: string[] = [];
  let measured = 0, cameraDraws = 0;
  const ctx = { font: '', globalAlpha: 1, save() {}, restore() {}, setTransform() {}, translate() {}, rotate() {}, scale() {}, fillRect() {}, clip() {}, beginPath() {}, roundRect() {},
    measureText(value: string) { measured++; return { width: value.length * Number(/([\d.]+)px/.exec(this.font)?.[1]) * .5 }; },
    fillText(value: string) { text.push(value); },
    drawImage(image: unknown) { assert.equal(image, camera); cameraDraws++; } };
  const paint = () => paintScene({ width: 1920, height: 1080, getContext: () => ctx }, screen, bank);
  paint();
  const firstCost = measured, firstFrame = [...text];
  assert.ok(firstFrame.includes('Service notes') && firstFrame.includes('Presentation credit'));
  for (let i = 0; i < 29; i++) { text.length = 0; paint(); assert.deepEqual(text, firstFrame); }
  assert.equal(cameraDraws, 30);
  assert.equal(measured, firstCost, `30 frames used ${measured} measurements, first frame ${firstCost}`);
  slide = { ...slide, body: 'Next slide' };
  screen.layers[2] = { ...title, text: 'Next announcement', width: 90 };
  text.length = 0; paint();
  assert.ok(text.includes('Next slide') && text.includes('Next announcement'));
  assert.ok(measured > firstCost, 'Fresh scene or cue is measured before drawing');
});

test('standby artwork is bounded without reloading source-owned or recently drawn images', async t => {
  const { SourceBank } = await renderer;
  class TestImage { src = ''; naturalWidth = 3840; naturalHeight = 2160; }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  Object.defineProperty(globalThis, 'Image', { configurable: true, value: TestImage });
  t.after(() => { if (original) Object.defineProperty(globalThis, 'Image', original); else Reflect.deleteProperty(globalThis, 'Image'); });
  let now = 0;
  t.mock.method(performance, 'now', () => ++now);
  const bank = Object.create(SourceBank.prototype);
  bank.images = new Map(); bank.inputs = new Map(); bank.imageSweepAt = 0;
  const logo = bank.image('logo'); bank.inputs.set('logo', { source: { kind: 'image' }, element: logo });
  // A slideshow owns every slide, including ones it has not shown for a while.
  const show = ['media/backgrounds/a.jpg', 'media/backgrounds/b.jpg'];
  bank.inputs.set('show', { source: { kind: 'slideshow', slideshow: { slides: show.map(url => ({ url })) } }, element: null });
  const showSlides = show.map(url => bank.image('/' + url)), owned = 1 + showSlides.length;
  const slides = Array.from({ length: 18 }, (_, i) => bank.image('slide-' + i));
  // Seventeen concurrently visible layers exceed both standby limits.
  const visible = Array.from({ length: 17 }, (_, i) => bank.image('visible-' + i));
  visible[2].naturalWidth = 0; visible[2].naturalHeight = 0; // A currently loading image.
  assert.equal(bank.image('slide-0'), slides[0]); // A previously visited slide becomes most recent.
  now = 20_000;
  visible.forEach((image, i) => assert.equal(image, bank.image('visible-' + i)));
  bank.trimArtwork();
  assert.equal(bank.images.size, owned + visible.length + 2, 'Only the two most recently used 4K standby slides fit the pixel budget');
  assert.equal(bank.image('logo'), logo);
  showSlides.forEach((image, i) => assert.equal(bank.image('/' + show[i]), image));
  assert.equal(bank.image('slide-0'), slides[0]); assert.equal(bank.image('slide-17'), slides[17]);
  visible.forEach((image, i) => assert.equal(image, bank.image('visible-' + i)));
  assert.notEqual(bank.image('slide-1'), slides[1], 'Returning to an evicted slide starts a fresh load');
  assert.equal(slides[1].src, '/slide-1', 'Cache eviction does not cancel or mutate a caller’s image');

  for (let i = 0; i < 30; i++) {
    const pending = bank.image('pending-' + i); pending.naturalWidth = pending.naturalHeight = 0;
  }
  now = 40_000;
  bank.trimArtwork();
  assert.equal(bank.images.size, owned + 12, 'Owned inputs and slides plus at most twelve standby entries even when dimensions are unknown');
  assert.equal(bank.image('logo'), logo);
  showSlides.forEach((image, i) => assert.equal(bank.image('/' + show[i]), image));
});

test('lyrics media draws dimmed behind the text, while blank cues clear the whole layer', async () => {
  const { paintScene } = await renderer;
  const scene = initialProduction().scenes[0];
  scene.layers = [{ ...scene.layers[0], kind: 'source', sourceId: 'lyrics', channelStyle: 'overlay',
    mediaBackground: { kind: 'video', url: 'media/backgrounds/worship.mp4', fit: 'contain', dim: .4, loop: true } }];
  let item: Item | undefined = { id: 'cue_lyrics', type: 'lyrics', body: 'Amazing grace', durationMs: 0 };
  const background = { videoWidth: 640, videoHeight: 360 }, calls: string[] = [], savedFilters: string[] = [];
  const bank = { inputs: new Map([['lyrics', { source: { kind: 'channel' }, element: null }]]),
    channelItem: () => item, isTextChannel: () => true, layerBackground: () => { calls.push('background'); return background; } };
  const ctx = { font: '', fillStyle: '', filter: 'none', globalAlpha: 1, setTransform() {}, translate() {}, rotate() {}, scale() {}, clip() {}, beginPath() {}, roundRect() {},
    save() { savedFilters.push(this.filter); }, restore() { this.filter = savedFilters.pop() ?? 'none'; },
    fillRect() { calls.push('fill:' + this.fillStyle); },
    measureText(value: string) { return { width: value.length * Number(/([\d.]+)px/.exec(this.font)?.[1]) * .5 }; },
    fillText(value: string) { calls.push(`text:${value}:${this.filter}`); }, drawImage(image: unknown) { assert.equal(image, background); calls.push('draw:' + this.filter); } };
  const paint = () => paintScene({ width: 1920, height: 1080, getContext: () => ctx }, scene, bank);
  paint();
  // Dimming darkens only the media pixels, so a contained video's letterbox stays clear.
  const media = calls.indexOf('draw:brightness(0.6)'), text = calls.indexOf('text:Amazing grace:none');
  assert.ok(media >= 0, `The media draws dimmed: ${calls.join(', ')}`);
  assert.ok(!calls.some(call => call.startsWith('fill:rgba(0,0,0,')), 'No black dimming rectangle covers the letterbox');
  assert.ok(text > media, 'The text draws above the media, without its dimming');
  item = undefined; calls.length = 0; paint();
  assert.deepEqual(calls, ['fill:' + scene.background], 'Blanking reveals the scene, including removal of media and dimming');
});

test('background decoding is limited to active Program, observed Preview and unblanked pinned outputs', async () => {
  const { StudioCompositor } = await renderer;
  const state = initialProduction(), layer = state.scenes[0].layers[0];
  const makeScene = (id: string) => ({ ...state.scenes[0], id, layers: [{ ...layer, id, sourceId: 'lyrics', kind: 'source',
    mediaBackground: { kind: 'video', url: `media/backgrounds/${id}.mp4`, fit: 'cover', dim: 0, loop: true } }] });
  state.program = makeScene('program'); state.scenes = [makeScene('preview'), makeScene('inactive')]; state.previewSceneId = 'preview';
  state.outputs = [{ ...state.outputs[0], id: 'pinned', mode: 'scene', scene: makeScene('pinned'), blanked: false }];
  let blanked = false, retained: string[] = [];
  const compositor = Object.create(StudioCompositor.prototype);
  compositor.state = state; compositor.buses = new Map([['program', {}]]); compositor.animationRuns = { output: () => null };
  compositor.bank = { inputs: new Map([['lyrics', { source: { kind: 'channel' } }]]), isTextChannel: () => true,
    channelItem: () => blanked ? undefined : { id: 'cue' }, syncLayerBackgrounds: (layers: { id: string }[]) => { retained = layers.map(layer => layer.id); } };
  compositor.syncLayerBackgrounds(0); assert.deepEqual(retained, ['program']);
  compositor.buses.set('preview', {}); compositor.buses.set('pinned', {});
  compositor.syncLayerBackgrounds(0); assert.deepEqual(retained, ['program', 'preview', 'pinned']);
  state.outputs[0].blanked = true; compositor.syncLayerBackgrounds(0); assert.deepEqual(retained, ['program', 'preview']);
  state.scenes[0].layers[0].visible = false; compositor.syncLayerBackgrounds(0); assert.deepEqual(retained, ['program']);
  blanked = true; compositor.syncLayerBackgrounds(0); assert.deepEqual(retained, [], 'No decoder remains active for a cleared lyrics channel');
});

test('background failures remain independent from working channel text and never probe inactive media', async t => {
  const { SourceBank } = await renderer;
  const originals = ['HTMLMediaElement', 'HTMLImageElement'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key] of originals) Object.defineProperty(globalThis, key, { configurable: true, value: class {} });
  t.after(() => { for (const [key, value] of originals) if (value) Object.defineProperty(globalThis, key, value); else Reflect.deleteProperty(globalThis, key); });
  const base = initialProduction().scenes[0].layers[0], imageUrl = 'media/backgrounds/missing.jpg', videoUrl = 'media/backgrounds/missing.mp4';
  const bank = Object.create(SourceBank.prototype);
  bank.trimArtwork = () => {}; bank.heldLevels = new Map();
  bank.inputs = new Map([['lyrics', { source: { kind: 'channel' }, element: null, error: '' }]]);
  bank.activeLayerBackgrounds = [
    { ...base, mediaBackground: { kind: 'image', url: imageUrl } },
    { ...base, mediaBackground: { kind: 'video', url: videoUrl } },
  ];
  bank.images = new Map([['/' + imageUrl, { image: { complete: true, naturalWidth: 0 } }]]);
  bank.backgrounds = { error: () => 'Background video is missing from this station. Choose another video.' };
  const status = bank.status();
  assert.deepEqual(status.sources, { lyrics: 'ready' }); assert.deepEqual(status.sourceErrors, {});
  assert.match(status.backgroundErrors[imageUrl], /image could not load/);
  assert.match(status.backgroundErrors[videoUrl], /video is missing/);
  bank.activeLayerBackgrounds = []; assert.deepEqual(bank.status().backgroundErrors, {});
});

test('pinned screens with nothing moving are treated as still, while motion of any kind keeps full rate', async t => {
  const { StudioCompositor } = await renderer;
  class Video { paused = false; }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'HTMLVideoElement');
  Object.defineProperty(globalThis, 'HTMLVideoElement', { configurable: true, value: Video });
  t.after(() => { if (original) Object.defineProperty(globalThis, 'HTMLVideoElement', original); else Reflect.deleteProperty(globalThis, 'HTMLVideoElement'); });
  const base = initialProduction().scenes[0], layer = base.layers[0];
  const scene = (patch: Record<string, unknown>) => ({ ...base, layers: [{ ...layer, kind: 'source' as const, ...patch }] });
  const clip = new Video();
  let timerStyle = 'digital';
  const compositor = Object.create(StudioCompositor.prototype);
  compositor.bank = {
    inputs: new Map<string, unknown>([
      ['scripture', { source: { kind: 'channel', channelId: 'scripture' }, element: null }],
      ['timer', { source: { kind: 'channel', channelId: 'timer' }, element: null }],
      ['clip', { source: { kind: 'channel', channelId: 'clips' }, element: clip }],
      ['camera', { source: { kind: 'camera' }, element: null }],
    ]),
    channelItem: () => ({ id: 'cue' }), slideshowNeedsMotion: () => false,
    timer: (input: { source: { channelId: string } }) => input.source.channelId === 'timer' ? { snapshot: { config: { style: timerStyle } }, now: 0 } : undefined,
  };
  const still = (value: unknown, blanked = false, run: { startedAt: number } | null = null, now = 10_000) => compositor.screenIsStill(value, blanked, run, now);
  assert.equal(still(scene({ sourceId: 'scripture' })), true, 'Scripture text on the preacher TV is still');
  assert.equal(still(scene({ sourceId: 'timer' })), true, 'A plain timer only changes once a second');
  timerStyle = 'flip';
  assert.equal(still(scene({ sourceId: 'timer' })), false, 'A flip timer animates');
  assert.equal(still(scene({ sourceId: 'clip' })), false, 'A playing clip moves');
  clip.paused = true;
  assert.equal(still(scene({ sourceId: 'clip' })), true, 'A paused clip is still');
  assert.equal(still(scene({ sourceId: 'camera' })), false, 'Live cameras always move');
  assert.equal(still(scene({ sourceId: 'camera' }), true), true, 'A blanked screen is still');
  const animated = scene({ sourceId: 'scripture', animation: { enabled: true, delayMs: 200, durationMs: 600 } });
  assert.equal(still(animated, false, { startedAt: 9_500 }), false, 'An entrance animation in progress moves');
  assert.equal(still(animated, false, { startedAt: 9_000 }), true, 'Once the entrance has finished the screen is still');
});
