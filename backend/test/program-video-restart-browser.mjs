// Run after npm run build. A video without Loop starts from the beginning each time it goes to Program or a screen.
// First the real picture engine, watched frame by frame in a page of a temporary station; then that
// station's own engine, with a timer that puts a presentation on Program. No operator data is used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import ffmpeg from 'ffmpeg-static';
import WebSocket from 'ws';
import esbuild from '../../frontend/node_modules/esbuild/lib/main.js';
import { defaultTimerConfig } from '../../shared/timers.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), frontend = path.join(root, 'frontend');
const directory = await testTempDir('lumen-program-video-');
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`, film = 'media/backgrounds/film.mp4';
await fs.mkdir(path.join(directory, 'media/backgrounds'), { recursive: true });
// Red at the start, green in the middle, blue on its last frame, with a tone throughout.
execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...['red:d=1', 'green:d=1', 'blue:d=0.6'].flatMap(part => ['-f', 'lavfi', '-i', `color=c=${part}:size=640x360:rate=30`]),
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=2.6', '-filter_complex', '[0][1][2]concat=n=3:v=1[v]', '-map', '[v]', '-map', '3:a',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(directory, film)]);
const bundle = await esbuild.build({ absWorkingDir: frontend, stdin: { contents: 'export { StudioCompositor } from "./src/lib/studio/compositor.ts";', resolveDir: frontend },
  tsconfig: 'tsconfig.json', bundle: true, write: false, format: 'iife', globalName: 'LumenEngine', platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' } });

const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, browser, socket, logs = ''; const errors = [], passed = [], failed = [];
async function until(check, label, timeout = 20000) { for (const end = Date.now() + timeout; ; await sleep(40)) { try { const value = await check(); if (value) return value; } catch {} if (Date.now() > end) throw Error(`Timed out: ${label}\n${logs.slice(-1500)}`); } }
/** Every case runs and is reported at once, so one run shows all that is wrong. */
async function test(name, run) {
  const begun = Date.now();
  try { await run(); passed.push(name); console.log(`ok   ${name} (${Date.now() - begun} ms)`); }
  catch (error) { failed.push(name); console.log(`FAIL ${name} (${Date.now() - begun} ms)\n     ${error.message.split('\n').slice(0, 14).join('\n     ')}`); }
}

try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => logs += data); server.stderr.on('data', data => logs += data);
  await until(async () => (await fetch(`${base}/api/studio`)).ok, 'fresh station', 30000);
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext(), request = context.request;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: (await context.cookies(base)).map(cookie => `${cookie.name}=${cookie.value}`).join('; ') } });
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const get = async url => (await request.get(base + url)).json();
  const put = async (url, data) => { const response = await request.put(base + url, { data }); assert.equal(response.status(), 200, await response.text()); };

  const content = await get('/api/content');
  const slides = [{ id: 'opening', type: 'video', title: 'Opening film', durationMs: 2600, background: { kind: 'video', src: film, fit: 'cover', overlayOpacity: 0, loop: false, muted: false, volume: 1 } },
    { id: 'words', type: 'text', title: 'Welcome', body: 'Hello', durationMs: 5000, background: { kind: 'color', color: '#808080', overlayOpacity: 0 } }];
  content.channels.push({ id: 'deck', name: 'Welcome deck', kind: 'presentation', playlistId: 'p_deck', defaultMode: 'manual' },
    { id: 'countdown', name: 'Countdown', kind: 'timer', playlistId: 'p_countdown', defaultMode: 'manual', timer: { ...defaultTimerConfig(), durationMs: 1500, actionsEnabled: true, actions: [{ id: 'next', type: 'presentation', channelId: 'deck' }] } });
  content.playlists.push({ id: 'p_deck', name: 'Welcome deck', items: slides }, { id: 'p_countdown', name: 'Countdown', items: [] });
  await put('/api/content', content);

  const layer = (id, patch) => ({ id, name: id, kind: 'source', visible: true, locked: false, x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'cover', text: '', color: '#ffffff', background: '#00000000', fontSize: 48, fontWeight: 500, align: 'center', radius: 0, ...patch });
  const scene = (id, layers = [], background = '#000000') => ({ id, name: id, background, layers });
  const video = (id, patch = {}) => ({ id, name: id, kind: 'video', url: film, loop: false, audio: { volume: 1, muted: false, mode: 'follow', delayMs: 0 }, ...patch });
  const channel = (id, channelId, muted) => ({ id, name: id, kind: 'channel', channelId, loop: false, audio: { volume: 1, muted, mode: 'follow', delayMs: 0 } });
  const pose = opacity => ({ x: 0, y: 0, scale: 1, opacity, rotation: 0 });
  const entrance = delayMs => ({ enabled: true, preset: 'fade', durationMs: 200, delayMs, easing: 'linear', keyframes: [{ offset: 0, ...pose(0) }, { offset: 1, ...pose(1) }] });
  const state = await get('/api/studio');
  state.sources = [video('film'), video('looping', { loop: true }), video('steady'), channel('deck', 'deck', false), channel('clock', 'countdown', true)];
  state.scenes = [scene('other', [], '#808080'), scene('dark'), scene('film', [layer('l_film', { sourceId: 'film' })]), scene('beside', [layer('l_beside', { sourceId: 'film', x: 20, y: 20, width: 60, height: 60 })]),
    scene('late', [layer('l_late', { sourceId: 'film', animation: entrance(500) })], '#808080'), scene('entering', [layer('l_entering', { sourceId: 'film', animation: entrance(0) })], '#808080'),
    scene('looping', [layer('l_looping', { sourceId: 'looping' })]), scene('steady', [layer('l_steady', { sourceId: 'steady' })]), scene('deck', [layer('l_deck', { sourceId: 'deck' })]),
    scene('late_deck', [layer('l_late_deck', { sourceId: 'deck', animation: entrance(500) })], '#808080'),
    scene('moving', [layer('l_moving', { sourceId: 'looping', width: 30, height: 30 })]), scene('moved', [layer('l_moved', { sourceId: 'looping', x: 70, width: 30, height: 30 }), layer('l_joined', { sourceId: 'film', x: 20, y: 35, width: 60, height: 60 })]),
    scene('behind', [layer('l_behind', { kind: 'shape', mediaBackground: { kind: 'video', url: film, fit: 'cover', dim: 0, loop: false } })]), scene('counting', [layer('l_clock', { sourceId: 'clock' })])];
  state.previewSceneId = 'other'; state.program = structuredClone(state.scenes[0]); state.masterMuted = false; state.masterVolume = 1; delete state.programTransition;

  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  // Any page of the station will do. Chrome lets only one that really came from it connect to it.
  await page.goto(`${base}/api/timers`); await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate(initial => {
    let state = initial, takes = 0; const engine = new window.LumenEngine.StudioCompositor(state), frames = [];
    const probe = document.createElement('canvas'); probe.width = probe.height = 1; const pixel = probe.getContext('2d', { willReadFrequently: true });
    const color = canvas => { pixel.drawImage(canvas, canvas.width / 2, canvas.height / 2, 1, 1, 0, 0, 1, 1); return [...pixel.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const drawFrame = engine.drawFrame;
    engine.drawFrame = function (now) { drawFrame.call(this, now); if (this.morph) window.engineTest.morphed = true; const own = this.buses.get('screen_main'); frames.push({ now, color: color(this.programCanvas), screen: own && color(own.canvas), painted: own?.paintedAt }); };
    const player = id => id === 'behind' ? engine.bank.layerBackground(state.scenes.find(scene => scene.id === 'behind').layers[0]) : engine.bank.inputs.get(id).element;
    const event = (element, name) => new Promise((resolve, reject) => { element.addEventListener(name, resolve, { once: true }); setTimeout(() => reject(Error(`no ${name}`)), 4000); });
    const save = change => { state = structuredClone(state); change?.(state); state.revision++; engine.update(state); };
    window.engineTest = { engine, frames, player, save: text => save(text && new Function('state', text)),
      take: (sceneId, kind = 'cut', durationMs = 0, by = 'take') => save(state => { state.program = structuredClone(state.scenes.find(scene => scene.id === sceneId)); state.programTransition = { id: `${by}_${++takes}`, kind, durationMs }; }),
      /** A scene of its own for a screen, or none: it follows Program again. */
      show: (index, sceneId, patch = {}, by = 'pin') => save(state => { const { sceneRunId, ...output } = state.outputs[index]; state.outputs[index] = { ...output, blanked: false, mode: sceneId ? 'scene' : 'program', scene: structuredClone(state.scenes.find(scene => scene.id === sceneId) ?? null), ...sceneId ? { sceneRunId: `${by}_${++takes}` } : {}, ...patch }; }),
      blank: blanked => save(state => { state.outputs[0].blanked = blanked; }),
      /** Plays on from this moment of the film. A slide gets its player with the next picture. */
      async place(id, seconds) { for (let i = 0; !player(id) && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10)); const element = player(id), arrived = event(element, 'seeked'); element.currentTime = seconds; await arrived; await element.play(); },
      async finish(id) { const element = player(id); if (element.ended) return; const over = event(element, 'ended'); element.currentTime = element.duration - .05; await element.play(); await over; } };
  }, state);

  const names = { start: [255, 0, 0], middle: [0, 128, 0], end: [0, 0, 255], other: [128, 128, 128], black: [0, 0, 0] };
  const nameOf = color => Object.keys(names).find(name => names[name].every((value, i) => Math.abs(value - color[i]) < 34)) ?? color.join('/');
  const clip = () => page.evaluate(() => { window.engineTest.frames.length = 0; });
  const frames = () => page.evaluate(() => window.engineTest.frames.splice(0));
  const seen = list => list.map(frame => nameOf(frame.color)).filter((name, i, all) => name !== all[i - 1]);
  const at = id => page.evaluate(id => { const { currentTime, paused, ended } = window.engineTest.player(id); return { currentTime, paused, ended }; }, id);
  const call = (method, ...args) => page.evaluate(([method, args]) => window.engineTest[method](...args), [method, args]);
  /** What Program shows from the moment of a Take. */
  const taken = async (sceneId, { kind, durationMs, ms = 450 } = {}) => { await clip(); await call('take', sceneId, kind, durationMs); await sleep(ms); return frames(); };
  const away = async (sceneId = 'other', ms = 200) => { await call('take', sceneId); await sleep(ms); };
  const send = async (index, patch = {}) => {
    const payload = { channelId: 'deck', playlistId: 'p_deck', index, itemId: slides[index].id, mode: 'manual', playing: false, blanked: false, startedAt: null, elapsedMs: 0, durationMs: slides[index].durationMs, ...patch };
    socket.send(JSON.stringify({ t: 'state', channel: 'deck', payload })); return payload;
  };
  const slide = async (index, patch) => {
    const wanted = await send(index, patch);
    await until(() => page.evaluate(wanted => { const now = window.engineTest.engine.bank.channelStates.get('deck'); return ['itemId', 'mode', 'playing', 'blanked', 'elapsedMs'].every(key => now?.[key] === wanted[key]); }, wanted), 'the slide reaches the engine', 5000);
  };
  await until(async () => page.evaluate(() => ['film', 'looping', 'steady'].every(id => window.engineTest.player(id).readyState >= 3)), 'the films load');

  await test('a video in a scene that played out unseen starts from the beginning, and its last frame never shows', async () => {
    await call('finish', 'film'); const shown = await taken('film');
    assert.deepEqual(seen(shown), ['other', 'start']);
    assert.ok(shown.filter(frame => nameOf(frame.color) === 'other').length <= 10, 'the previous picture is held for a moment only');
    const { currentTime, paused } = await at('film'); assert.ok(currentTime > .1 && currentTime < .6 && !paused, `plays from the start, now at ${currentTime}`);
  });
  await test('taken away for a moment while it still plays, it starts from the beginning too', async () => {
    await call('place', 'film', 1.1); await away(); assert.deepEqual(seen(await taken('film')), ['other', 'start']);
  });
  await test('it plays to its end and then holds its last frame, as before', async () => {
    await away(); assert.deepEqual(seen(await taken('film', { ms: 3300 })), ['other', 'start', 'middle', 'end']); assert.equal((await at('film')).ended, true);
  });
  await test('a Fade blends in the start of the film, never its end, and keeps its length', async () => {
    await away('dark'); const shown = await taken('film', { kind: 'fade', durationMs: 400, ms: 800 });
    assert.ok(shown.every(({ color }) => color[2] < 24), `no blue in the fade: ${shown.map(frame => frame.color.join('/')).join(' ')}`);
    const first = shown.find(({ color }) => color[0] > 8), full = shown.find(({ color }) => color[0] > 245);
    assert.ok(first && full && full.now - first.now > 280 && full.now - first.now < 480, `fades for ${full?.now - first?.now} ms`);
  });
  await test('a Fade that moves a shared layer blends in the start of a film as well', async () => {
    await away('moving'); await call('finish', 'film'); const shown = await taken('moved', { kind: 'fade', durationMs: 400, ms: 700 });
    assert.ok(await page.evaluate(() => window.engineTest.morphed), 'the shared layer moves'); assert.ok(shown.every(({ color }) => color[2] < 24), 'no trace of the last frame'); assert.equal(nameOf(shown.at(-1).color), 'start');
  });
  await test('a video in the old and in the new scene never left Program, so it plays on', async () => {
    await away(); await taken('film'); await call('place', 'film', 1.1); assert.deepEqual(seen(await taken('beside', { ms: 300 })), ['middle']); assert.ok((await at('film')).currentTime > 1.2);
    await call('finish', 'film'); assert.deepEqual(seen(await taken('film', { ms: 300 })), ['end']); assert.equal((await at('film')).ended, true);
  });
  await test('Preview and other screens never move a video that is on Program', async () => {
    await call('place', 'film', 1.1); await clip();
    await call('save', `state.previewSceneId = 'film'; state.outputs[0] = { ...state.outputs[0], mode: 'scene', scene: structuredClone(state.scenes.find(scene => scene.id === 'beside')), sceneRunId: 'pinned' };`);
    await sleep(300); assert.deepEqual(seen(await frames()), ['middle']); assert.ok((await at('film')).currentTime > 1.2);
    await call('save', `state.previewSceneId = 'other'; state.outputs[0] = { ...state.outputs[0], mode: 'program', scene: null };`);
  });
  await test('with Loop on, nothing changes', async () => {
    await call('place', 'looping', 1.1); assert.deepEqual(seen(await taken('looping', { ms: 300 })), ['middle']);
  });
  await test('a video the operator paused stays where it is', async () => {
    await away(); await call('place', 'steady', 1.3); await call('save', `state.sources.find(source => source.id === 'steady').playback = { paused: true, restart: 0 };`);
    assert.deepEqual(seen(await taken('steady', { ms: 300 })), ['middle']); assert.equal((await at('steady')).paused, true);
    await call('save', `state.sources.find(source => source.id === 'steady').playback.paused = false;`); await sleep(150); assert.ok((await at('steady')).currentTime > 1.3, 'and goes on from there');
  });
  for (const [how, change, undo] of [['is Always on', `state.sources.find(source => source.id === 'steady').audio.mode = 'always';`, `state.sources.find(source => source.id === 'steady').audio.mode = 'follow';`],
    ['is the Main audio', `state.mainAudioSourceId = 'steady';`, `state.mainAudioSourceId = null;`]]) await test(`a video whose sound ${how} is heard already: it plays on, unless it has finished`, async () => {
    await away(); await call('save', change); await call('place', 'steady', 1.1);
    assert.deepEqual(seen(await taken('steady', { ms: 300 })), ['middle']); assert.ok((await at('steady')).currentTime > 1.2);
    await away(); await call('finish', 'steady'); assert.deepEqual(seen(await taken('steady')), ['other', 'start']);
    await away(); await call('save', `state.sources.find(source => source.id === 'steady').audio.muted = true;`); await call('place', 'steady', 1.1);
    assert.deepEqual(seen(await taken('steady')), ['other', 'start'], 'a muted one is not heard');
    await call('save', `${undo} state.sources.find(source => source.id === 'steady').audio.muted = false;`);
  });
  await test('a video that enters later waits at its start, silent, until its layer appears', async () => {
    await away(); await call('place', 'film', 1.1); await call('take', 'late'); await sleep(250);
    const waiting = await at('film'); assert.ok(waiting.paused && waiting.currentTime === 0, `waits: ${JSON.stringify(waiting)}`);
    await sleep(750); const playing = await at('film'); assert.ok(!playing.paused && playing.currentTime > .2 && playing.currentTime < .75, `began when it appeared: ${JSON.stringify(playing)}`);
    assert.equal(nameOf((await frames()).at(-1).color), 'start');
  });
  await test('taken away before it appeared, it is not left standing still', async () => {
    await away(); await call('place', 'film', 1.1); await call('take', 'late'); await sleep(200); await away('other', 250);
    const { paused, currentTime } = await at('film'); assert.ok(!paused && currentTime > 0, 'it runs on unseen');
  });
  await test('an entrance without delay shows the start as well', async () => {
    await away(); await call('finish', 'film'); const shown = await taken('entering', { ms: 600 });
    assert.ok(shown.every(({ color }) => color[2] < 150), 'no trace of the last frame'); assert.equal(nameOf(shown.at(-1).color), 'start');
  });

  await test('a presentation that played out in Preview starts from the beginning on Program', async () => {
    await away(); await call('save', `state.previewSceneId = 'deck';`); await slide(0); await until(async () => (await at('deck')).currentTime > .1, 'the film plays in Preview');
    await call('finish', 'deck'); assert.deepEqual(seen(await taken('deck')), ['other', 'start']);
  });
  await test('a presentation taken away and put back starts from the beginning, finished or not', async () => {
    await call('place', 'deck', 1.1); await away(); assert.deepEqual(seen(await taken('deck')), ['other', 'start']);
    await call('finish', 'deck'); await away(); assert.deepEqual(seen(await taken('deck')), ['other', 'start']);
  });
  await test('the next slide and back again plays the film anew, as before', async () => {
    await call('finish', 'deck'); await slide(1); await sleep(200); await slide(0); await sleep(300); const { currentTime, ended } = await at('deck'); assert.ok(!ended && currentTime < .7, `now at ${currentTime}`);
  });
  await test('blanking a presentation is not leaving Program', async () => {
    await call('finish', 'deck'); await slide(0, { blanked: true }); await sleep(200); await clip(); await slide(0); await sleep(300);
    assert.equal(seen(await frames()).at(-1), 'end'); assert.equal((await at('deck')).ended, true, 'shown again as it was left');
  });
  await test('taken while blanked, its film waits silent at the beginning and starts when it is shown', async () => {
    for (const prepare of [() => call('finish', 'deck'), () => call('place', 'deck', 1.1)]) {
      await slide(0); await prepare(); await away(); await slide(0, { blanked: true }); await taken('deck', { ms: 250 });
      assert.deepEqual(await at('deck'), { currentTime: 0, paused: true, ended: false }); await clip(); await slide(0); await sleep(350);
      const shown = seen(await frames()); assert.ok(shown.at(-1) === 'start' && shown.every(name => ['black', 'start'].includes(name)), `first seen now: ${shown}`);
      const { currentTime, paused } = await at('deck'); assert.ok(!paused && currentTime > .1 && currentTime < .7, `now at ${currentTime}`);
    }
  });
  const background = patch => page.evaluate(patch => { Object.assign(window.engineTest.engine.bank.content.playlists.find(playlist => playlist.id === 'p_deck').items[0].background, patch); }, patch);
  /** The loudest sample of the presentation in this time, measured behind its own level. */
  const loudest = ms => page.evaluate(async ms => {
    const input = window.engineTest.engine.bank.inputs.get('deck'); let peak = 0;
    for (const end = performance.now() + ms; performance.now() < end; await new Promise(resolve => setTimeout(resolve, 8))) { input.analyser.getFloatTimeDomainData(input.samples); peak = input.samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), peak); }
    return peak;
  }, ms);
  await test('blanked, a presentation keeps the sound and the Loop of its slide', async () => {
    const sound = () => page.evaluate(() => { const { audioTarget, element } = window.engineTest.engine.bank.inputs.get('deck'); return [audioTarget, element.loop]; });
    for (const [patch, wanted] of [[{ muted: true }, 0], [{ muted: false, volume: .3 }, .3], [{ volume: 1 }, 1]]) {
      await background(patch); await slide(0); await sleep(60); assert.deepEqual(await sound(), [wanted, false], 'shown');
      await slide(0, { blanked: true }); await sleep(60); assert.deepEqual(await sound(), [wanted, false], 'blanked');
      await call('save', `state.previewSceneId = 'dark';`); await sleep(60); assert.deepEqual(await sound(), [wanted, false], 'after a change elsewhere in Studio');
    }
    await call('save', `state.sources.find(source => source.id === 'deck').audio.muted = true;`); assert.equal((await sound())[0], 0, 'its own mute still works');
    await call('save', `state.sources.find(source => source.id === 'deck').audio.muted = false; state.previewSceneId = 'other';`); await slide(0);
  });
  await test('a silent slide video stays silent when the presentation moves on, blanked or not', async () => {
    for (const blanked of [false, true]) {
      await background({ muted: true }); await slide(1); await slide(0); await call('place', 'deck', .3); await slide(0, { blanked }); await sleep(120);
      const listening = loudest(350); await slide(1, { blanked }); assert.equal(await listening, 0, blanked ? 'blanked' : 'shown');
      assert.equal(await page.evaluate(() => window.engineTest.engine.bank.inputs.get('deck').element), null, 'its player is gone');
    }
    await background({ muted: false });
  });
  await test('blanked, the next slide ends the film’s sound, and a film chosen meanwhile starts when it is shown', async () => {
    await slide(0); await call('place', 'deck', .3); await slide(0, { blanked: true }); assert.ok(await loudest(150) > .05, 'blanked, its sound goes on');
    await slide(1, { blanked: true }); await sleep(150); assert.equal(await loudest(150), 0, 'the presentation has moved on');
    await slide(0, { blanked: true }); await sleep(150); assert.equal(await loudest(150), 0, 'not shown yet');
    await clip(); await slide(0); await sleep(350); assert.equal(seen(await frames()).at(-1), 'start'); assert.ok(await loudest(100) > .05); assert.ok((await at('deck')).currentTime < .8);
  });
  await test('a presentation that runs on Auto keeps its film in step with the slide', async () => {
    await call('place', 'deck', 1.1); await slide(0, { mode: 'auto', playing: true, elapsedMs: 1100 }); await away('other', 100); await taken('deck', { ms: 200 }); assert.ok((await at('deck')).currentTime > 1.3, 'plays on');
    await call('finish', 'deck'); await away(); await slide(0, { mode: 'auto', playing: true, elapsedMs: 0 }); assert.deepEqual(seen(await taken('deck')), ['other', 'start'], 'the slide began anew, so does its film');
    await slide(0);
  });
  await test('a slide on Loop is left alone, also behind a later entrance', async () => {
    await background({ loop: true }); await away(); await call('place', 'deck', 1.1); await call('take', 'late_deck'); await sleep(200); const { paused, currentTime } = await at('deck');
    assert.ok(!paused && currentTime > 1.1, `plays on: ${currentTime}`); await background({ loop: false }); await away();
    await call('place', 'deck', 1.1); await call('take', 'late_deck'); await sleep(200); assert.deepEqual(await at('deck'), { currentTime: 0, paused: true, ended: false }, 'without Loop it waits');
  });
  await test('a background video without Loop that played out in Preview starts from the beginning', async () => {
    await away(); await page.evaluate(() => { window.engineTest.engine.stream('preview'); }); await call('save', `state.previewSceneId = 'behind';`);
    await until(async () => page.evaluate(() => window.engineTest.player('behind')?.readyState >= 3), 'the background plays in Preview'); await call('finish', 'behind');
    assert.deepEqual(seen(await taken('behind')), ['other', 'start']); await call('save', `state.previewSceneId = 'other';`);
  });
  await test('a rewind that takes too long never freezes Program', async () => {
    await away(); await call('finish', 'film'); await page.evaluate(() => { Object.defineProperty(window.engineTest.player('film'), 'seeking', { configurable: true, value: true }); });
    const shown = await taken('film', { ms: 900 }), held = shown.filter(frame => nameOf(frame.color) === 'other'); await page.evaluate(() => { delete window.engineTest.player('film').seeking; });
    assert.equal(nameOf(shown.at(-1).color), 'start'); assert.ok(held.length > 5 && held.at(-1).now - held[0].now < 700, `held for ${held.length} frames`);
  });

  // A timer may show what is there already, and screens can have a scene of their own.
  await test('a timer that shows what is on Program already starts a finished film again, without a second entrance', async () => {
    await away(); await taken('entering', { ms: 600 }); await call('finish', 'film'); await clip(); await call('take', 'entering', 'cut', 0, 'timer'); await sleep(450);
    assert.deepEqual(seen(await frames()), ['end', 'start']); assert.ok((await at('film')).currentTime < .6);
  });
  await test('a film that still plays there goes on, and so does a Fade that has begun', async () => {
    await call('place', 'film', 1.1); await clip(); await call('take', 'entering', 'cut', 0, 'timer'); await sleep(250); assert.deepEqual(seen(await frames()), ['middle']); assert.ok((await at('film')).currentTime > 1.2);
    await away('dark'); await clip(); await call('take', 'film', 'fade', 500); await sleep(200); await call('take', 'film', 'cut', 0, 'timer'); await sleep(600);
    const shown = await frames(), first = shown.find(({ color }) => color[0] > 8), full = shown.find(({ color }) => color[0] > 245); assert.ok(first && full && full.now - first.now > 350, `faded for ${full?.now - first?.now} ms`);
  });
  const onScreen = list => list.filter(frame => frame.screen).map(frame => nameOf(frame.screen)).filter((name, i, all) => name !== all[i - 1]);
  await test('a film comes to a screen of its own from the beginning, and its last frame never shows there', async () => {
    await away(); await call('finish', 'film'); await page.evaluate(() => { window.engineTest.engine.stream('screen_main'); }); await sleep(100); await clip(); await call('show', 0, 'film'); await sleep(450);
    const shown = await frames(); assert.deepEqual(onScreen(shown), ['other', 'start']); assert.deepEqual(seen(shown), ['other'], 'Program has nothing to do with it');
    assert.ok((await at('film')).currentTime < .6); await call('show', 0, null); await sleep(100); await call('place', 'film', 1.1); await clip(); await call('show', 0, 'film'); await sleep(300); assert.deepEqual(onScreen(await frames()), ['other', 'start'], 'in its middle too');
  });
  await test('its entrance on a screen begins with the film', async () => {
    await call('show', 0, null); await call('finish', 'film'); await clip(); await call('show', 0, 'late'); await sleep(250); const { currentTime, paused } = await at('film'); assert.ok(paused && currentTime === 0, 'it waits at its start');
    await sleep(650); assert.ok((await frames()).every(({ screen }) => screen[2] < 150), 'no trace of the last frame'); const playing = await at('film'); assert.ok(!playing.paused && playing.currentTime > .1 && playing.currentTime < .65, JSON.stringify(playing));
  });
  await test('a second screen joins a film where it is, and a timer starts it again once it has played out', async () => {
    await page.evaluate(() => { window.engineTest.engine.stream('screen_broadcast'); }); await call('show', 0, 'film'); await call('place', 'film', 1.1); await clip(); await call('show', 1, 'beside'); await sleep(250);
    assert.deepEqual(onScreen(await frames()), ['middle']); await call('show', 1, 'beside', {}, 'timer'); await sleep(100); assert.ok((await at('film')).currentTime > 1.2, 'in its middle a timer leaves it');
    await call('finish', 'film'); await call('show', 1, 'beside'); await sleep(150); assert.equal((await at('film')).ended, true, 'chosen again by hand it stays at its end');
    await clip(); await call('show', 1, 'beside', {}, 'timer'); await sleep(300); assert.deepEqual(onScreen(await frames()), ['end', 'start']); await call('show', 1, null); await page.evaluate(() => window.engineTest.engine.releaseOutput('screen_broadcast'));
  });
  await test('a display that is back within a moment finds the film where it would be', async () => {
    await call('show', 0, 'film'); await call('place', 'film', 1.1); await page.evaluate(() => window.engineTest.engine.releaseOutput('screen_main')); await sleep(200); await page.evaluate(() => { window.engineTest.engine.stream('screen_main'); }); await sleep(150);
    assert.ok((await at('film')).currentTime > 1.3);
  });
  await test('what is on Program is never moved by a screen, not even by a timer', async () => {
    await call('show', 0, null); await taken('film'); await call('finish', 'film'); await clip(); await call('show', 0, 'beside', {}, 'timer'); await sleep(250); const shown = await frames();
    assert.deepEqual(seen(shown), ['end']); assert.equal(onScreen(shown).at(-1), 'end'); assert.equal((await at('film')).ended, true);
  });
  await test('sent to Program and to a screen in one moment, neither shows the last frame', async () => {
    await away(); await call('show', 0, 'other'); await call('finish', 'film'); await sleep(100); await clip(); await call('take', 'film', 'cut', 0, 'timer'); await call('show', 0, 'beside', {}, 'timer'); await sleep(300); const shown = await frames();
    assert.deepEqual([seen(shown), onScreen(shown)], [['other', 'start'], ['other', 'start']]);
  });
  await test('the video behind a text or a shape runs as smoothly on a screen of its own as on Program', async () => {
    const pictures = async sceneId => { await call('show', 0, sceneId); await sleep(400); await clip(); await sleep(1000); const shown = await frames(); return [new Set(shown.map(frame => frame.painted)).size, shown.length]; };
    const [moving, all] = await pictures('behind'), [still] = await pictures('dark'); await call('show', 0, null);
    assert.ok(moving > all * .8, `${moving} of ${all} pictures`); assert.ok(still < all / 2, `A still scene is not drawn again and again: ${still} of ${all}`);
  });
  await test('on a blanked screen a new film starts when it can be seen, and blanking one that plays leaves it alone', async () => {
    await away(); await call('show', 0, 'other', { blanked: true }); await call('finish', 'film'); await call('show', 0, 'film', { blanked: true }, 'timer'); await sleep(200); assert.equal((await at('film')).ended, true, 'not yet');
    await clip(); await call('blank', false); await sleep(300); assert.deepEqual(onScreen(await frames()), ['black', 'start']);
    await call('place', 'film', 1.1); await call('blank', true); await sleep(200); await call('blank', false); await sleep(100); assert.ok((await at('film')).currentTime > 1.3);
    await call('show', 0, null); await page.evaluate(() => window.engineTest.engine.releaseOutput('screen_main'));
  });
  assert.deepEqual(errors, []); await page.close();

  // The station's own engine. Its sound tells whether the film really plays.
  delete state.programTransition; await put('/api/studio', { ...state, revision: (await get('/api/studio')).revision });
  const take = async sceneId => { const response = await request.post(`${base}/api/studio/command`, { data: { revision: (await get('/api/studio')).revision, command: { type: 'take', sceneId, transition: 'cut' } } }); assert.equal(response.status(), 200, await response.text()); };
  const command = async type => assert.equal((await request.post(`${base}/api/timers/countdown/command`, { data: { type } })).status(), 200);
  const heard = async ms => { let sound = 0; for (let last = Date.now(), end = last + ms; last < end;) { const level = (await get('/api/studio/status')).levels?.master ?? 0; await sleep(50); const now = Date.now(); if (level > .02) sound += now - last; last = now; } return sound; };
  await take('other'); assert.equal((await request.post(`${base}/api/studio/engine/start`, { timeout: 50000 })).status(), 200);
  await until(async () => (await get('/api/studio/status')).state === 'running', 'the engine runs', 30000);
  await send(0); await take('deck'); await test('in the running station the presentation plays when it is sent to Program', async () => assert.ok(await heard(3200) > 1500));
  for (const [action, actions] of [['Presentation', [{ id: 'next', type: 'presentation', channelId: 'deck' }]], ['Scene', [{ id: 'next', type: 'scene', sceneId: 'deck' }]]]) await test(`a timer’s ${action} action plays the finished film from the beginning`, async () => {
    const now = await get('/api/content'); now.channels.find(channel => channel.id === 'countdown').timer.actions = actions; await put('/api/content', now);
    await command('reset'); await take('counting'); await sleep(300); await command('start');
    await until(async () => (await get('/api/studio')).program.layers.some(item => item.sourceId === 'deck'), 'the timer puts the presentation on Program', 8000);
    const sound = await heard(3200); assert.ok(sound > 1500, `heard for ${sound} ms`);
  });

  assert.equal(failed.length, 0, `${failed.length} of ${failed.length + passed.length} cases failed`);
  console.log(JSON.stringify({ result: 'PASS', cases: passed.length }));
} finally {
  socket?.close(); await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) { const exited = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await exited; }
}
