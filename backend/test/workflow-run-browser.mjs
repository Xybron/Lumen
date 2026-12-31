// Run after npm run build. A workflow in a running station with its own picture engine: videos really play, once, and
// their end moves it on, at once or after a time. Arguments pick cases by their name. No operator data is used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpeg from 'ffmpeg-static';
import { chromium } from 'playwright-core';
import { defaultTimerConfig } from '../../shared/timers.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), wanted = process.argv.slice(2), directory = await testTempDir('lumen-workflow-run-');
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`, folder = 'media/backgrounds';
await fs.mkdir(path.join(directory, folder), { recursive: true });
const film = (name, seconds, color) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${color}:size=320x180:rate=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:d=${seconds}`,
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(directory, folder, name)]);
film('film.mp4', 3, 'green'); film('short.mp4', 1.5, 'blue');
// Red, then green, and blue as its last picture.
execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...['red:d=1', 'green:d=1', 'blue:d=0.6'].flatMap(part => ['-f', 'lavfi', '-i', `color=c=${part}:size=320x180:rate=30`]), '-filter_complex', '[0][1][2]concat=n=3:v=1[v]', '-map', '[v]',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(directory, folder, 'turns.mp4')]);
await fs.writeFile(path.join(directory, folder, 'broken.mp4'), Buffer.alloc(4000, 7));

const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, browser, cookie = '', logs = ''; const failed = []; let cases = 0;
async function until(check, label, timeout = 8000) { let last; for (const end = Date.now() + timeout; ; await sleep(25)) { try { last = await check(); if (last) return last; } catch (error) { last = error; } if (Date.now() > end) throw Error(`Timed out: ${label}\n${logs.slice(-1500)}`); } }
async function test(name, run) {
  if (wanted.length && !wanted.some(word => name.includes(word))) return;
  const begun = Date.now(); cases++;
  try { await run(); console.log(`ok   ${name} (${Date.now() - begun} ms)`); }
  catch (error) { failed.push(name); console.log(`FAIL ${name} (${Date.now() - begun} ms)\n     ${error.message.split('\n').slice(0, 14).join('\n     ')}`); }
}
async function call(method, url, body) {
  const answer = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  if (!cookie) cookie = (answer.headers.getSetCookie?.() ?? []).map(value => value.split(';')[0]).join('; ');
  const text = await answer.text(); assert.ok(answer.ok, `${method} ${url}: ${answer.status} ${text}`); return text && JSON.parse(text);
}

try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => logs += data); server.stderr.on('data', data => logs += data);
  await until(async () => (await fetch(`${base}/api/studio`)).ok, 'fresh station', 30000);
  await call('POST', '/api/auth/login', { username: 'admin', password: 'admin' });

  const content = await call('GET', '/api/content');
  content.channels.push({ id: 'deck', name: 'Welcome deck', kind: 'presentation', playlistId: 'p_deck', defaultMode: 'manual' }, { id: 'countdown', name: 'Countdown', kind: 'timer', playlistId: 'p_countdown', defaultMode: 'manual', timer: { ...defaultTimerConfig(), durationMs: 1000 } });
  content.playlists.push({ id: 'p_deck', name: 'Welcome deck', items: [{ id: 'words', type: 'text', title: 'Hello', body: 'Hello', durationMs: 5000, background: { kind: 'color', color: '#808080', overlayOpacity: 0 } },
    { id: 'opening', type: 'video', title: 'Opening film', durationMs: 1500, background: { kind: 'video', src: `${folder}/short.mp4`, fit: 'cover', overlayOpacity: 0, loop: true, muted: false, volume: 1 } },
    ...[['turns', 'video', 'turns.mp4'], ['spoiled', 'video', 'broken.mp4'], ['words_spoiled', 'text', 'broken.mp4']].map(([id, type, file]) => ({ id, type, title: id, ...(type === 'text' && { body: 'Welcome' }), durationMs: 2600, background: { kind: 'video', src: `${folder}/${file}`, fit: 'cover', overlayOpacity: 0, loop: false, muted: false, volume: 1 } }))] }, { id: 'p_countdown', name: 'Countdown', items: [] });
  await call('PUT', '/api/content', content);
  const layer = (id, patch) => ({ id, name: id, kind: 'source', visible: true, locked: false, x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'cover', text: '', color: '#ffffff', background: '#00000000', fontSize: 48, fontWeight: 500, align: 'center', radius: 0, ...patch });
  const scene = (id, ...layers) => ({ id, name: id, background: '#404040', layers }), audio = { volume: 1, muted: false, mode: 'follow', delayMs: 0 };
  const video = (id, file, patch = {}) => ({ id, name: id, kind: 'video', url: `${folder}/${file}`, loop: true, audio, ...patch });
  const state = await call('GET', '/api/studio');
  state.sources = [video('film', 'film.mp4'), video('short', 'short.mp4'), video('broken', 'broken.mp4'), video('once', 'film.mp4', { loop: false }), { id: 'deck', name: 'deck', kind: 'channel', channelId: 'deck', loop: false, audio }];
  state.scenes = [scene('before'), scene('welcome'), scene('film', layer('l_film', { sourceId: 'film' })), scene('short', layer('l_short', { sourceId: 'short' })), scene('once', layer('l_once', { sourceId: 'once' })), scene('broken', layer('l_broken', { sourceId: 'broken' })),
    scene('behind', layer('l_behind', { kind: 'text', text: 'Welcome', mediaBackground: { url: `${folder}/short.mp4`, kind: 'video', fit: 'cover', loop: true, dim: 0 } }))];
  state.previewSceneId = 'before'; await call('PUT', '/api/studio', state);

  const studio = async command => call('POST', '/api/studio/command', { revision: (await call('GET', '/api/studio')).revision, command }), take = sceneId => studio({ type: 'take', sceneId, transition: 'cut' });
  const status = () => call('GET', '/api/studio/status'), run = async () => (await call('GET', '/api/workflows')).run, order = async type => { const { id, step } = await run(); return call('POST', '/api/workflows/run', { type, run: id, ...(type === 'next' && { step }) }); };
  const screens = state.outputs.map(output => output.id), onProgram = async () => (await call('GET', '/api/studio')).program?.id, onScreen = async index => (await call('GET', '/api/studio')).outputs[index].scene?.id;
  const card = (id, shows, outputId = null) => ({ id, kind: 'show', shows: typeof shows === 'string' ? { type: 'scene', sceneId: shows } : shows, outputId, x: 0, y: 0 });
  const keep = async (cards, ...lines) => (await call('POST', '/api/workflows', { name: 'Opening', cards: [{ id: 'start', kind: 'start', x: 0, y: 0 }, ...cards],
    lines: lines.map(text => { const [from, , to, , when] = text.split(' '); return { id: `${from}-${to}`, from, to, when: /^\d+$/.test(when) ? Number(when) : when }; }) })).workflow.id;
  const start = id => call('POST', `/api/workflows/${id}/start`, {}), change = async (id, patch) => { const now = await call('GET', '/api/studio'); Object.assign(now.sources.find(source => source.id === id), patch); await call('PUT', '/api/studio', now); };
  /** How long Program or a screen has a picture, from its first frame until the next one. */
  const lasts = async (picture, name) => { await until(async () => await picture() === name, `${name} is there`, 12000); const from = Date.now(); await until(async () => await picture() !== name, `${name} goes`, 12000); return Date.now() - from; };
  const slide = itemId => ({ type: 'slide', channelId: 'deck', itemId }), said = async () => { const now = await run(); return `${now.state} ${JSON.stringify(now.path.waits)}`; };
  /** The colours in the middle of Program, as an output window gets them from the engine, and for how long each. */
  async function watch() {
    browser ??= await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    const context = await browser.newContext(), page = await context.newPage(); assert.equal((await context.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
    await page.goto(`${base}/studio/output/program`); await page.waitForFunction('document.querySelector("video")?.videoWidth > 0', null, { timeout: 20000 });
    await page.evaluate(`(() => { const video = document.querySelector('video'), probe = document.createElement('canvas'), pixel = probe.getContext('2d', { willReadFrequently: true }); probe.width = probe.height = 1; window.seen = [];
      setInterval(() => { pixel.drawImage(video, video.videoWidth / 2, video.videoHeight / 2, 1, 1, 0, 0, 1, 1); const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data, color = r > 150 && g < 90 && b < 90 ? 'red' : g > 90 && r < 90 && b < 90 ? 'green' : b > 150 && r < 90 && g < 90 ? 'blue' : 'grey';
        if (window.seen.at(-1)?.color !== color) window.seen.push({ color, at: performance.now() }); }, 25); })()`); await sleep(400);
    return async () => {
      const seen = await page.evaluate('[...window.seen, { at: performance.now() }]'); await context.close(); const all = seen.slice(0, -1).map(({ color, at }, i) => [color, Math.round(seen[i + 1].at - at)]);
      // A frame or two between two pictures is no picture.
      return all.filter(([, ms]) => ms > 120).reduce((list, [color, ms]) => { if (list.at(-1)?.[0] === color) list.at(-1)[1] += ms; else list.push([color, ms]); return list; }, []);
    };
  }
  await take('before'); await call('POST', '/api/studio/engine/start'); await until(async () => (await status()).state === 'running', 'the engine runs', 30000); await sleep(800);
  assert.equal(JSON.stringify(await status()).includes('"videos"'), false, 'what the engine says about videos stays inside the station');

  await test('the countdown ends, the film on Loop plays once from its beginning, and the welcome stays', async () => {
    const id = await keep([card('a', 'film'), card('b', 'welcome')], 'start > a @ now', 'a > b @ end');
    const now = await call('GET', '/api/content'); Object.assign(now.channels.find(channel => channel.id === 'countdown').timer, { after: { enabled: true, when: 'always', outputs: {}, workflow: id } }); await call('PUT', '/api/content', now);
    await call('POST', '/api/timers/countdown/command', { type: 'start' }); const time = await lasts(onProgram, 'film');
    assert.ok(time > 2700 && time < 3700, `it was there for ${time} ms`); assert.equal(await onProgram(), 'welcome'); assert.equal((await run()).state, 'done'); await sleep(1200); assert.equal(await onProgram(), 'welcome');
  });
  await test('a slide with a video moves on when it has played', async () => {
    const id = await keep([card('a', { type: 'slide', channelId: 'deck', itemId: 'opening' }), card('b', { type: 'slide', channelId: 'deck', itemId: 'words' }), card('c', 'before')], 'start > a @ now', 'a > b @ end', 'b > c @ 1000');
    await start(id); const begun = Date.now(); await until(async () => (await run()).path.on.program === 'b', 'the words'); const time = Date.now() - begun; assert.ok(time > 1300 && time < 3000, `after ${time} ms`);
    await until(async () => await onProgram() === 'before', 'then the scene');
  });
  await test('taken over halfway it waits, and the film goes on where it was', async () => {
    const id = await keep([card('a', 'film'), card('b', 'welcome')], 'start > a @ now', 'a > b @ end'); await start(id);
    const left = await until(async () => { const wait = (await run()).path.waits[0]; return wait.at && wait.at - Date.now() < 1500 && wait.at - Date.now(); }, 'half of it'); assert.ok(left > 1000, `${left} ms left`);
    await take('before'); const held = await until(async () => { const now = await run(); return now.state === 'paused' && now; }, 'it waits'); assert.deepEqual(held.why, { kind: 'changed', places: ['program'] }); assert.ok(held.path.waits[0].left < 1600, JSON.stringify(held.path.waits));
    await sleep(2500); assert.equal(await onProgram(), 'before'); await order('continue'); const time = await lasts(onProgram, 'film'); assert.ok(time > 700 && time < 2300, `the rest took ${time} ms`); assert.equal(await onProgram(), 'welcome');
  });
  await test('a video that can’t be played is passed over at once, and it says so', async () => {
    const id = await keep([card('a', 'broken'), card('b', 'welcome'), card('c', 'before')], 'start > a @ now', 'a > b @ end', 'b > c @ next'); await start(id);
    const time = await lasts(onProgram, 'broken'); assert.ok(time < 2000, `${time} ms`); assert.equal(await onProgram(), 'welcome'); assert.deepEqual((await run()).passed, { card: 'a', message: 'Its video could not be played.' });
    await order('next'); assert.equal(await onProgram(), 'before');
  });
  await test('on a screen that nobody watches, and behind a text, a video counts too', async () => {
    const id = await keep([card('a', 'short', screens[0]), card('b', 'welcome', screens[0]), card('c', 'behind'), card('d', 'before')], 'start > a @ now', 'a > b @ end', 'b > c @ now', 'c > d @ end'); await start(id);
    const first = await lasts(() => onScreen(0), 'short'); assert.ok(first > 1200 && first < 2400, `${first} ms`); const second = await lasts(onProgram, 'behind'); assert.ok(second > 1200 && second < 2600, `${second} ms`); assert.equal(await onProgram(), 'before');
  });
  await test('a video that someone pauses in Studio holds it, and says so', async () => {
    const id = await keep([card('a', 'film'), card('b', 'welcome')], 'start > a @ now', 'a > b @ end'); await start(id); await sleep(800); await change('film', { playback: { paused: true, restart: 0 } });
    await until(async () => (await run()).still.program === 'paused', 'it stands still'); await sleep(3000); assert.equal(await onProgram(), 'film'); await change('film', { playback: { paused: false, restart: 0 } });
    const time = await lasts(onProgram, 'film'); assert.ok(time > 1200 && time < 3200, `the rest took ${time} ms`);
  });
  await test('when the engine stops it waits, and with a new engine the film begins again', async () => {
    const id = await keep([card('a', 'film'), card('b', 'welcome')], 'start > a @ now', 'a > b @ end'); await start(id); await sleep(800); await call('POST', '/api/studio/engine/stop');
    await until(async () => (await run()).still.program === 'engine', 'it says that the engine is gone'); await sleep(2800); assert.equal(await onProgram(), 'film'); assert.equal((await run()).state, 'running');
    await call('POST', '/api/studio/engine/start'); const time = await lasts(onProgram, 'film'); assert.ok(time > 2000 && time < 9000, `${time} ms`); assert.equal(await onProgram(), 'welcome');
  });

  await test('after a time: the video plays to its end, its last picture stays that long, and then comes the next card', async () => {
    const id = await keep([card('a', slide('turns')), card('b', 'welcome')], 'start > a @ now', 'a > b @ 2500'), seen = await watch(); await start(id); await until(async () => (await run()).state === 'done', 'it ends', 12000); await sleep(600);
    const pictures = await seen(); assert.deepEqual(pictures.map(([color]) => color), ['grey', 'red', 'green', 'blue', 'grey'], JSON.stringify(pictures)); const [, , , [, last]] = pictures; assert.ok(last > 2800 && last < 3900, `its last picture was there for ${last} ms`);
  });
  await test('taken over while the last picture stays, that picture comes back, and not the video from its beginning', async () => {
    const id = await keep([card('a', slide('turns')), card('b', 'welcome')], 'start > a @ now', 'a > b @ 2500'), seen = await watch(); await start(id); await until(async () => { const [wait] = (await run()).path.waits; return wait.kind === 'after' && wait.at - Date.now() < 1800; }, 'its last picture'); await take('before');
    const held = await until(async () => { const now = await run(); return now.state === 'paused' && now; }, 'it waits'), { left } = held.path.waits[0]; assert.ok(left > 1000 && left < 1900, `${left} ms left`); await sleep(1500); await order('continue'); await until(async () => (await run()).state === 'done', 'it ends'); await sleep(600);
    const pictures = await seen(); assert.deepEqual(pictures.map(([color]) => color), ['grey', 'red', 'green', 'blue', 'grey', 'blue', 'grey'], JSON.stringify(pictures)); const rest = pictures.at(-2)[1]; assert.ok(Math.abs(rest - left) < 700, `${rest} ms of ${left}`);
  });
  await test('a time in a scene begins when its video has ended, and with the card for a video on Loop', async () => {
    const id = await keep([card('a', 'once'), card('b', 'short'), card('c', 'welcome')], 'start > a @ now', 'a > b @ 1000', 'b > c @ 2200'); await start(id);
    const first = await lasts(onProgram, 'once'), second = await lasts(onProgram, 'short'); assert.ok(first > 3800 && first < 5000, `3 seconds of video and 1 more: ${first} ms`); assert.ok(second > 1900 && second < 2600, `2.2 seconds: ${second} ms`); assert.equal(await onProgram(), 'welcome');
  });
  await test('only Next cuts it off, and the other times of its card begin then', async () => {
    const id = await keep([card('a', 'once'), card('b', 'welcome'), card('c', 'short', screens[0])], 'start > a @ now', 'a > b @ next', 'a > c @ 1200'); await start(id); await until(async () => (await run()).path.waits.some(wait => wait.at), 'it plays'); await sleep(700); await order('next'); const begun = Date.now(); assert.equal(await onProgram(), 'welcome');
    assert.notEqual(await onScreen(0), 'short', await said()); await until(async () => await onScreen(0) === 'short', 'the other screen'); const time = Date.now() - begun; assert.ok(time > 900 && time < 1900, `after ${time} ms`);
  });
  await test('without its video a slide is passed over, but its words stay for their time', async () => {
    const id = await keep([card('a', slide('spoiled')), card('b', slide('words_spoiled')), card('c', 'welcome')], 'start > a @ now', 'a > b @ 4000', 'b > c @ 1500'); const begun = Date.now(); await start(id); await until(async () => (await run()).path.on.program === 'b', 'the words'); assert.ok(Date.now() - begun < 2500, 'nobody looks at nothing');
    await until(async () => (await run()).passed?.card === 'b', 'it says what is missing'); assert.equal((await run()).passed.message, 'Its video could not be played.'); const from = Date.now(); await until(async () => await onProgram() === 'welcome', 'and goes on'); const time = Date.now() - from; assert.ok(time > 1000 && time < 2300, `after ${time} ms`);
  });

  assert.equal(failed.length, 0, `${failed.length} of ${cases} cases failed`);
  console.log(JSON.stringify({ result: 'PASS', cases }));
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) { const exited = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await exited; }
  await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
}
