// The built-in background pictures in Lumen's own compositor: late, missing and
// recovering files, every place that shows one, and the memory they hold.
// Uses an in-memory bundle and a small file server: no station or operator data.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { build } from '../../frontend/node_modules/esbuild/lib/main.js';
import { defaultTimerConfig } from '../../shared/timers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), pictures = path.join(root, 'frontend/public');
const compiled = await build({ absWorkingDir: path.join(root, 'frontend'), stdin: { contents: `
  export { paintScene, paintMultiview, drawPresentationItem } from './src/lib/studio/compositor';
  export { drawTimer } from './src/lib/timer-render';
  export { backgroundPresets } from './src/lib/background-presets';
  export { MULTIVIEW_TILE_WIDTH, MULTIVIEW_TILE_HEIGHT } from '../shared/multiview-layout';
  export { backgroundCss, keepBackgrounds, onBackgroundReady } from './src/lib/background-art';
`, resolveDir: path.join(root, 'frontend') }, tsconfig: 'tsconfig.json', bundle: true, write: false, format: 'iife', globalName: 'Art', platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }, logLevel: 'error' });

// A station answers an unknown path with the app's own page, not with a 404.
const missing = new Set(), asked = new Map(); let gate = Promise.resolve();
const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://x').pathname;
  if (url.startsWith('/reference/')) { response.setHeader('content-type', 'image/jpeg'); response.end(await fs.readFile(path.join(pictures, 'backgrounds', url.slice(11)))); return; }
  if (!url.startsWith('/backgrounds/') || missing.has(url)) { asked.set(url, (asked.get(url) ?? 0) + 1); response.setHeader('content-type', 'text/html'); response.end('<!doctype html><title>Lumen</title><body></body>'); return; }
  asked.set(url, (asked.get(url) ?? 0) + 1); await gate;
  try { const file = await fs.readFile(path.join(pictures, url)); response.setHeader('content-type', 'image/jpeg'); response.end(file); } catch { response.statusCode = 404; response.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`, errors = [];
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install(); await page.goto(base); await page.addScriptTag({ content: compiled.outputFiles[0].text });
  await page.evaluate(() => {
    const preset = name => window.Art.backgroundPresets.find(item => item.name === name);
    window.released = 0; const close = ImageBitmap.prototype.close; ImageBitmap.prototype.close = function () { window.released++; return close.call(this); };
    window.gradientOf = name => preset(name).gradient;
    window.sceneOn = (gradient, layers = []) => ({ id: 'scene', name: 'Scene', background: '#102030', backgroundGradient: gradient, layers });
    window.bank = { inputs: new Map(), image: () => undefined, channelItem: () => undefined, isTextChannel: () => false };
    window.paint = (width, height, draw) => { const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; draw(canvas, canvas.getContext('2d')); return canvas; };
    // Compare in blocks, so that only what is in the picture counts, not its grain.
    window.blocks = canvas => { const small = document.createElement('canvas'); small.width = 32; small.height = 18; const c = small.getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(canvas, 0, 0, 32, 18); return Array.from(c.getImageData(0, 0, 32, 18).data); };
    window.program = gradient => window.paint(1920, 1080, canvas => window.Art.paintScene(canvas, window.sceneOn(gradient), window.bank));
  });
  const wait = async (check, label) => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`Timed out: ${label}`); };
  const difference = (a, b) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
  // The file itself, drawn by the browser from a path of its own.
  const picture = name => page.evaluate(async name => { const image = new Image(); image.src = `/reference/${name}.jpg`; await image.decode(); return window.blocks(window.paint(1920, 1080, (_, ctx) => ctx.drawImage(image, 0, 0))); }, name);
  const onScreen = name => page.evaluate(name => window.blocks(window.program(window.gradientOf(name))), name);

  // Late: the gradient stands in, and the picture takes over by itself.
  let open; gate = new Promise(resolve => { open = resolve; });
  const halo = await picture('halo'), before = await onScreen('Halo');
  assert(difference(before, halo) > 8, 'the gradient shows while the picture is on its way');
  assert(before.some((value, i) => i % 4 !== 3 && value > 20), 'Program is never empty while it waits');
  open(); await wait(async () => difference(await onScreen('Halo'), halo) < .2, 'Program shows the picture once it is there');

  // Everywhere a background shows, in any shape, matching the CSS previews.
  const places = await page.evaluate(() => {
    const { Art, bank, paint, sceneOn, gradientOf, blocks } = window, css = gradientOf('Halo'), background = { kind: 'gradient', color: '#102030', gradient: css, overlayOpacity: 0 };
    const slide = (width, height) => paint(width, height, (_, ctx) => Art.drawPresentationItem(ctx, { id: 'slide', type: 'text', title: '', body: '', durationMs: 1, background }, bank, null, width, height));
    const multiview = paint(1, 1, canvas => Art.paintMultiview(canvas, [sceneOn(css)], bank));
    const layer = { id: 'card', name: 'Card', kind: 'shape', visible: true, x: 0, y: 0, width: 100, height: 100, opacity: 1, radius: 0, background: '#102030', backgroundGradient: css, text: '', color: '#ffffff', fontSize: 40, fontWeight: 400, align: 'left', fit: 'cover' };
    return { slide: blocks(slide(1280, 720)), tall: Array.from(slide(300, 600).getContext('2d').getImageData(0, 0, 300, 600).data),
      multiview: blocks(paint(Art.MULTIVIEW_TILE_WIDTH, Art.MULTIVIEW_TILE_HEIGHT, (_, ctx) => ctx.drawImage(multiview, 0, 0))),
      layer: blocks(paint(1920, 1080, canvas => Art.paintScene(canvas, sceneOn(null, [layer]), bank))) };
  });
  assert(difference(places.slide, halo) < 1, 'a slide shows the picture');
  assert(difference(places.multiview, halo) < 3, 'Multiview shows the picture');
  assert(difference(places.layer, before) < .2, 'the fill of a layer stays a plain gradient, so saved cards do not change');
  await page.evaluate(() => { document.body.innerHTML = '<div id="tall" style="position:absolute;left:0;top:0;width:300px;height:600px"></div>'; document.querySelector('#tall').style.background = window.Art.backgroundCss(window.gradientOf('Halo')); });
  await wait(async () => difference(Array.from(await sharp(await page.locator('#tall').screenshot()).ensureAlpha().raw().toBuffer()), places.tall) < 2.5, 'a CSS preview crops the picture exactly as Program does');
  const timer = await page.evaluate(config => window.blocks(window.paint(1920, 1080, (_, ctx) => window.Art.drawTimer(ctx, { ...config, background: '#102030', backgroundGradient: window.gradientOf('Halo'), color: '#00000000' },
    { channelId: 'timer', generation: 0, valueMs: 600000, anchorMs: 0, running: false, finished: false }, 0, 1920, 1080))), defaultTimerConfig());
  assert(difference(timer, halo) < 6, 'a timer shows the picture');

  // Missing, and answered with the app's page: the gradient stays, it asks again later, and recovers.
  missing.add('/backgrounds/silk.jpg'); const silk = await picture('silk');
  await onScreen('Silk'); await wait(() => asked.get('/backgrounds/silk.jpg') === 1, 'the first request');
  await new Promise(resolve => setTimeout(resolve, 150));
  for (let i = 0; i < 20; i++) assert(difference(await onScreen('Silk'), silk) > 5, 'the gradient stands in for a missing picture');
  assert.equal(asked.get('/backgrounds/silk.jpg'), 1, 'a missing picture is not requested on every frame');
  missing.clear(); await page.clock.fastForward(5100);
  await wait(async () => difference(await onScreen('Silk'), silk) < .2, 'the picture appears once the file is back');

  // A full Multiview uses every picture at once and decodes each only once.
  const all = await page.evaluate(() => window.Art.backgroundPresets.flatMap(preset => preset.gradient ? [preset.gradient] : []));
  asked.clear();
  const board = () => page.evaluate(all => { window.board ??= document.createElement('canvas'); window.Art.paintMultiview(window.board, all.map((gradient, i) => ({ ...window.sceneOn(gradient), id: `s${i}` })), window.bank); }, all);
  await board(); await wait(() => [...asked.keys()].length === all.length - 2, 'every picture is requested');
  for (let i = 0; i < 12; i++) { await page.clock.fastForward(4000); await board(); await new Promise(resolve => setTimeout(resolve, 20)); }
  assert.deepEqual([...asked.values()].filter(count => count !== 1), [], 'pictures in use are never loaded twice');
  assert.equal(await page.evaluate(() => window.released), 0, 'pictures in use are never dropped');

  // The station's scenes stay ready for a Take; the rest is let go when idle.
  await page.clock.fastForward(31000);
  await page.evaluate(() => window.Art.keepBackgrounds([window.gradientOf('Halo'), null, window.gradientOf('Silk'), undefined]));
  assert.equal(await page.evaluate(() => window.released), all.length - 2, 'unused pictures give their memory back');
  asked.clear(); await page.clock.fastForward(120000);
  await page.evaluate(() => window.Art.keepBackgrounds([window.gradientOf('Halo'), window.gradientOf('Silk')]));
  assert(difference(await onScreen('Silk'), silk) < .2, 'a kept picture is there on the first frame of a Take'); assert.equal(asked.size, 0);

  // A background from before this set paints as it was saved.
  const retired = 'linear-gradient(125deg, #34442b 0%, #173c2c 22%, #123125 66%, #34422b 100%)';
  const corner = await page.evaluate(css => Array.from(window.program(css).getContext('2d').getImageData(960, 540, 1, 1).data), retired);
  assert(corner[1] > corner[0] && corner[1] > corner[2] && corner[1] < 80, `the old Verdant keeps its green: ${corner}`); assert.equal(asked.size, 0);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, pictures: all.length, checks: ['gradient first, then the picture', 'scenes, slides, timers, Multiview and CSS previews agree', 'layer fills unchanged', 'missing pictures retry and recover', 'no reloading in a full Multiview', 'idle pictures released, kept scenes ready', 'retired backgrounds unchanged'] }));
} finally { await browser?.close(); server.close(); }
