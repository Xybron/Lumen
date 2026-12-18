// An isolated station verifies the actual music player -> Program WebRTC path.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-program-music-');
const port = Number(process.env.LUMEN_MUSIC_TEST_PORT || 3497), base = `http://127.0.0.1:${port}`;
let server, browser, page, logs = '';
async function until(fn, label, timeout = 30000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { const result = await fn(); if (result) return result; } catch (error) { last = error; } await new Promise(r => setTimeout(r, 100)); }
  throw new Error(`Timed out: ${label} ${last?.message || ''}`);
}
async function peak(page) {
  return page.locator('video').evaluate(async video => {
    const context = new AudioContext(), analyser = context.createAnalyser(), silent = context.createGain();
    silent.gain.value = 0;
    const source = context.createMediaStreamSource(video.srcObject);
    source.connect(analyser); analyser.connect(silent); silent.connect(context.destination);
    await context.resume();
    const samples = new Float32Array(analyser.fftSize); let value = 0;
    for (let i = 0; i < 8; ++i) { await new Promise(r => setTimeout(r, 50)); analyser.getFloatTimeDomainData(samples); for (const sample of samples) value = Math.max(value, Math.abs(sample)); }
    source.disconnect(); analyser.disconnect(); silent.disconnect(); await context.close(); return value;
  });
}
try {
  const frames = 48000 * 60, audio = Buffer.alloc(44 + frames * 4);
  audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20); audio.writeUInt16LE(2, 22); audio.writeUInt32LE(48000, 24); audio.writeUInt32LE(192000, 28);
  audio.writeUInt16LE(4, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40);
  for (let i = 0; i < frames; ++i) for (let channel = 0; channel < 2; ++channel)
    audio.writeInt16LE(Math.round(Math.sin(i / 48000 * 440 * Math.PI * 2) * 14000), 44 + i * 4 + channel * 2);
  await fs.mkdir(path.join(directory, 'media/music'), { recursive: true });
  for (const name of ['Service prelude.wav', 'Quiet moments.wav', 'Closing instrumental.wav']) await fs.writeFile(path.join(directory, 'media/music', name), audio);
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base } });
  server.stdout.on('data', b => { logs += b; }); server.stderr.on('data', b => { logs += b; });
  await until(async () => (await fetch(`${base}/api/studio`)).ok, 'station ready');
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
    args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } }), request = context.request;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const seeded = await request.put(`${base}/api/content`, { data: await withStationNotes(request, base, { version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 },
    music: { mode: 'loop', volume: 0.6, current: 'music/Service prelude.wav', queue: ['music/Service prelude.wav', 'music/Quiet moments.wav', 'music/Closing instrumental.wav'], fadeInMs: 0, fadeOutMs: 0 },
    channels: [{ id: 'prayer', name: 'Prayer', kind: 'presentation', playlistId: 'prayers', defaultMode: 'auto' }],
    playlists: [{ id: 'prayers', name: 'Prayer', items: [{ id: 'first', type: 'text', title: 'Pray together', body: 'Prayer for the nation', durationMs: 2000 }] }] }) });
  assert.equal(seeded.status(), 200, await seeded.text());
  page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${base}/studio`); await page.getByRole('button', { name: 'Open music queue', exact: true }).waitFor();
  const musicState = () => page.evaluate(() => {
    const music = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('music');
    return { playing: music.playing, mode: music.mode, monitor: music.monitorEnabled };
  });
  assert.deepEqual(await musicState(), { playing: false, mode: 'loop', monitor: false }, 'Restored mode does not autoplay');
  await page.getByRole('button', { name: 'Open music queue', exact: true }).click();
  const queue = page.locator('.music-queue-popover');
  for (const [name, mode] of [['Play once', 'off'], ['Repeat track', 'loop'], ['Play queue', 'playlist'], ['Repeat queue', 'repeat-queue']]) {
    const button = queue.getByRole('button', { name, exact: true }); await button.click();
    await until(async () => (await (await request.get(`${base}/api/content`)).json()).music.mode === mode, `${name} persists`);
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.equal(await queue.locator('.music-queue-mode[aria-pressed=true]').count(), 1);
    assert.equal((await musicState()).playing, false, 'Mode changes never start playback');
  }
  assert.equal(await page.getByRole('button', { name: 'Music Auto', exact: true }).count(), 0);
  await queue.getByRole('button', { name: 'Repeat track', exact: true }).hover();
  await page.locator('[data-slot="tooltip-content"]').filter({ hasText: 'Repeat track' }).waitFor();
  await page.screenshot({ path: path.join(directory, 'music-queue-icons.png'), fullPage: true });
  await queue.getByRole('button', { name: 'Reorder Quiet moments.wav', exact: true }).press('ArrowUp');
  await until(async () => (await (await request.get(`${base}/api/content`)).json()).music.queue[0] === 'music/Quiet moments.wav', 'Keyboard reorder');
  await queue.getByRole('button', { name: 'Reorder Quiet moments.wav', exact: true }).press('ArrowDown');
  await until(async () => (await (await request.get(`${base}/api/content`)).json()).music.queue[0] === 'music/Service prelude.wav', 'Restore order');
  await queue.getByRole('button', { name: 'Add music', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Media library', exact: true }).click();
  await page.getByRole('dialog').filter({ hasText: 'Choose an audio file' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Open music queue', exact: true }).click();
  await queue.getByRole('button', { name: 'Play once', exact: true }).click();
  await page.keyboard.press('Escape');
  // Configure a plain Program picture; music is independent of scene layers.
  const studio = await (await request.get(`${base}/api/studio`)).json();
  const take = await request.post(`${base}/api/studio/command`, { data: { revision: studio.revision, command: { type: 'take', sceneId: studio.scenes[0].id } } });
  assert.equal(take.status(), 200, await take.text());
  await page.locator('.music-mini-player:visible').getByRole('button', { name: 'Play music', exact: true }).click();
  await until(async () => (await musicState()).playing, 'Manual music Play');
  const output = await context.newPage(); await output.goto(`${base}/studio/output/program`);
  await until(() => output.locator('video').evaluate(v => v.readyState >= 2 && v.srcObject?.getAudioTracks().length), 'Program audio track');
  await until(async () => await peak(output) > 0.03, 'Presentation music audible in Program');
  const published = await (await request.get(`${base}/api/studio`)).json();
  assert.equal(published.sources.filter(s => s.id === 'lumen_presentation_music').length, 1);
  assert.equal(published.sources.find(s => s.id === 'lumen_presentation_music').audio.mode, 'always');
  // Route navigation preserves the publisher and selected playback behavior.
  await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/'));
  await page.getByRole('heading', { name: 'Prayer', exact: true }).waitFor();
  assert.equal((await musicState()).playing, true); assert.equal((await musicState()).mode, 'off');
  assert.ok(await peak(output) > 0.03, 'Music survives navigation');
  await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('music').pause());
  await until(async () => !(await musicState()).playing, 'Music pause');
  await until(async () => await peak(output) < 0.001, 'Paused music produces Program silence');
  await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/studio'));
  await page.getByRole('button', { name: 'Open music queue', exact: true }).waitFor();
  assert.equal((await musicState()).playing, false, 'Returning to Studio never restarts paused music');
  await page.getByRole('button', { name: 'Open music queue', exact: true }).click();
  const firstHandle = await queue.locator('.track-handle').first().boundingBox();
  const lastRow = await queue.locator('.music-queue-track').last().boundingBox();
  await page.mouse.move(firstHandle.x + firstHandle.width / 2, firstHandle.y + firstHandle.height / 2);
  await page.mouse.down(); await page.waitForTimeout(150);
  await page.mouse.move(lastRow.x + 30, lastRow.y + lastRow.height - 4, { steps: 24 });
  await page.waitForTimeout(250); await page.mouse.up();
  await until(async () => (await (await request.get(`${base}/api/content`)).json()).music.queue[2] === 'music/Service prelude.wav', 'Drag reorder persists');
  assert.equal((await musicState()).playing, false, 'Reordering never starts music');
  await queue.getByRole('button', { name: 'Add music', exact: true }).click();
  const choosingFile = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Upload audio', exact: true }).click();
  await (await choosingFile).setFiles({ name: 'Evening reflection.wav', mimeType: 'audio/wav', buffer: audio });
  await until(async () => (await (await request.get(`${base}/api/content`)).json()).music.queue.length === 4, 'Audio upload joins the queue');
  await until(async () => !(await queue.getByRole('button', { name: 'Add music', exact: true }).isDisabled()), 'Upload complete');
  for (const [width, height] of [[768, 600], [320, 568]]) {
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width, height }); await page.waitForTimeout(200);
    await page.getByRole('button', { name: 'Open music queue', exact: true }).click();
    await page.waitForTimeout(350);
    const bounds = await queue.evaluate(el => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom, right: r.right, overflow: el.scrollWidth - el.clientWidth, width: innerWidth, height: innerHeight }; });
    assert(bounds.left >= 0 && bounds.top >= 0 && bounds.bottom <= bounds.height + 1 && bounds.right <= bounds.width + 1 && bounds.overflow < 2, `Queue fits ${width}px: ${JSON.stringify(bounds)}`);
    await page.screenshot({ path: path.join(directory, `music-queue-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1512, height: 982 });
  while (await queue.locator('.music-queue-remove').count()) {
    const count = await queue.locator('.music-queue-remove').count();
    await queue.locator('.music-queue-remove').first().click();
    await until(async () => (await (await request.get(`${base}/api/content`)).json()).music.queue.length === count - 1, 'Removal persists');
  }
  await queue.getByText('Your queue is empty', { exact: true }).waitFor();
  assert.equal((await musicState()).playing, false);
  await page.keyboard.press('Escape');
  assert(await page.getByRole('button', { name: 'Play music', exact: true }).isDisabled(), 'No stale current track after clearing the queue');
  await page.screenshot({ path: path.join(directory, 'studio-shared-controls.png'), fullPage: true });
  assert.deepEqual(errors, []);
  console.log(`PASS: icon modes, tooltips, persisted queue reorder, Media picker, manual startup, real Program audio, workspace continuity and pause silence. ${directory}`);
} catch (error) { if (page) { await page.screenshot({ path: path.join(directory, 'failure.png'), fullPage: true }).catch(() => {}); await fs.writeFile(path.join(directory, 'failure.html'), await page.content()).catch(() => {}); } console.error(logs.slice(-5000)); throw error; }
finally {
  await browser?.close();
  if (server && server.exitCode === null) { const exited = new Promise(r => server.once('exit', r)); server.kill('SIGTERM'); await exited; }
}
