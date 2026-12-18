// Disposable station: auto playback, Studio navigation and movable dialog dock.
// Run after npm run build. Never reads or writes the operator's station data.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-presentation-stability-');
const dev = process.env.LUMEN_STABILITY_DEV === '1';
const quick = process.env.LUMEN_STABILITY_QUICK === '1';
const port = Number(process.env.LUMEN_STABILITY_TEST_PORT ?? 3517), stationBase = `http://127.0.0.1:${port}`;
const frontendPort = port + 1, base = dev ? `http://127.0.0.1:${frontendPort}` : stationBase;
const executablePath = process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(key)));
let server, vite, browser, page, logs = '';
const errors = [];
async function until(check, label, timeout = 30000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) {
    try { if (await check()) return; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
async function json(response) { assert.equal(response.status(), 200, await response.text()); return response.json(); }
try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root,
    env: { ...environment, NODE_ENV: 'production', PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base, LUMEN_CHROME_PATH: executablePath }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', data => { logs += data; });
  await until(async () => (await fetch(`${stationBase}/api/studio`)).ok, 'station starts');
  if (dev) {
    vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(frontendPort), '--strictPort'], {
      cwd: path.join(root, 'frontend'), env: { ...environment, LUMEN_DEV_BACKEND_PORT: String(port), LUMEN_DEV_VITE_CACHE_DIR: path.join(directory, 'vite-cache') }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [vite.stdout, vite.stderr]) stream.on('data', data => { logs += data; });
    await until(async () => (await fetch(base)).ok, 'Vite starts');
  }
  browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } }), request = context.request;
  await context.addInitScript(() => {
    window.__studioSockets = [];
    const NativeWebSocket = window.WebSocket;
    window.WebSocket = class extends NativeWebSocket {
      constructor(...args) { super(...args); if (new URL(args[0], location.href).pathname === '/studio/ws') window.__studioSockets.push(this); }
    };
  });
  context.setDefaultTimeout(10000);
  await json(await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
  const content = await json(await request.get(`${base}/api/content`));
  content.channels.unshift({ id: 'marathon', name: '12-Hour Prayer Session', kind: 'presentation', playlistId: 'marathon-deck', defaultMode: 'manual' });
  content.playlists.push({ id: 'marathon-deck', name: '12-Hour Prayer Session', items: Array.from({ length: 30 }, (_, index) => ({
    id: `prayer-${index}`, type: 'text', title: `Prayer ${index + 1}`, body: 'Father, we enter with thanksgiving. Thank You for life and for Your faithfulness.',
    reference: 'Psalm 100:4–5', layout: 'general', durationMs: quick ? 200 : 2000,
    background: { kind: 'color', color: '#174e79', overlayOpacity: 0 },
  })) });
  await json(await request.put(`${base}/api/content`, { data: content }));
  const initialStudio = await json(await request.get(`${base}/api/studio`));
  // Start with an imported channel already selected, before any live engine or
  // cached Studio instance exists. This exercises the first offline poster mount.
  const importedScene = { id: 'marathon-scene', name: '12-Hour Prayer Session', background: '#174e79', layers: [{
    id: 'marathon-layer', name: 'Prayer slides', kind: 'source', sourceId: 'marathon-source', visible: true, locked: false,
    x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'contain', text: '', color: '#ffffff', background: '#00000000',
    fontSize: 68, fontWeight: 500, align: 'center', radius: 0,
  }] };
  await json(await request.put(`${base}/api/studio`, { data: { ...initialStudio, scenes: [importedScene],
    sources: [{ id: 'marathon-source', name: 'Prayer slides', kind: 'channel', channelId: 'marathon', loop: false,
      audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } }], previewSceneId: importedScene.id, program: null } }));
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.stack));
  page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) errors.push(message.text()); });
  await page.goto(base);
  await page.waitForURL(`${base}/studio`);
  await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
  const dock = page.getByRole('navigation', { name: 'Channel toolbar', exact: true });
  async function studio() {
    await dock.getByRole('button', { name: 'Open Production Studio', exact: true }).click();
    await page.waitForURL(`${base}/studio`);
    await page.locator('.studio-workspace .workspace-heading').waitFor();
    const bounds = await page.locator('.studio-workspace').boundingBox();
    assert.ok(bounds && bounds.width > 400 && bounds.height > 300, 'Studio body occupies the workspace');
    assert.deepEqual(errors, [], 'Studio mounts without render failures');
  }
  async function presentation() {
    await dock.getByRole('button', { name: 'Open Presentation', exact: true }).click();
    await page.getByRole('heading', { name: '12-Hour Prayer Session', exact: true }).waitFor();
  }
  async function refreshStudio() {
    await page.reload();
    await page.locator('.scene-card').first().waitFor();
    await page.locator('.studio-workspace .workspace-heading').waitFor();
    assert.deepEqual(errors, [], 'Refreshing an existing presentation scene mounts the full Studio');
  }
  async function offlinePreview() {
    await page.locator('.preview-panel .scene-poster [data-layer-id="marathon-layer"] [data-item-id="prayer-0"]').waitFor();
    assert.deepEqual(errors, [], 'A saved channel scene mounts its offline preview and loads slide content');
  }
  await offlinePreview();
  await refreshStudio();
  await offlinePreview();
  const slowContent = async route => { const response = await route.fetch(); await new Promise(resolve => setTimeout(resolve, 1200)); await route.fulfill({ response }); };
  await page.route('**/api/content', slowContent);
  await refreshStudio();
  await offlinePreview();
  await page.unroute('**/api/content', slowContent);
  await dock.getByRole('button', { name: 'Open Notes', exact: true }).click();
  await page.getByRole('heading', { name: 'Notes', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Lumen home', exact: true }).click();
  await page.waitForURL(`${base}/studio`);
  await presentation();
  await page.getByRole('button', { name: 'Send to Program', exact: true }).click();
  await until(async () => (await json(await request.get(`${base}/api/studio/status`))).state === 'running', 'engine running');
  const output = await context.newPage(); output.on('pageerror', error => errors.push(error.stack));
  await output.goto(`${base}/studio/output/program`);
  await until(() => output.locator('video').evaluate(video => video.readyState >= 2), 'external output ready');
  await output.locator('video').evaluate(video => {
    const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 90;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    window.__frames = { total: 0, blank: 0, missingText: 0 };
    const sample = () => {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const [r, g, b] = ctx.getImageData(8, 45, 1, 1).data;
      window.__frames.total++; if (!(b > 65 && g > 35 && b > r * 1.5)) window.__frames.blank++;
      const pixels = ctx.getImageData(10, 20, 140, 50).data;
      let textPixels = 0;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 160 && pixels[i + 1] > 160 && pixels[i + 2] > 160) textPixels++;
      if (textPixels < 10) window.__frames.missingText++;
      video.requestVideoFrameCallback(sample);
    }; video.requestVideoFrameCallback(sample);
  });
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  for (let cycle = 0; cycle < (quick ? 2 : 10); cycle++) {
    await studio();
    await page.getByRole('button', { name: 'Studio guide', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await page.waitForTimeout(quick ? 200 : 3000);
    await presentation();
  }
  await page.locator('.cue-current').getByText('Prayer 30', { exact: true }).waitFor({ timeout: 65000 });
  await page.waitForTimeout(1000);
  const frames = await output.evaluate(() => window.__frames);
  assert.ok(frames.total > 100, 'Observed sustained output frames');
  assert.equal(frames.blank, 0, 'Auto playback and navigation never blank the external output');
  assert.equal(frames.missingText, 0, 'Slide text remains visible independently of the background and progress graphics');
  await studio(); await page.screenshot({ path: path.join(directory, 'studio.png') }); await presentation();
  await page.route('**/api/content', slowContent);
  await studio(); await refreshStudio(); await presentation();
  await page.unroute('**/api/content', slowContent);
  await studio();
  await until(() => page.locator('.program-panel video').evaluate(video => video.readyState >= 2), 'Program ready after refresh');
  const healthWarning = { ...await json(await request.get(`${base}/api/studio/status`)), state: 'error', error: 'Renderer is not responding. Restart the engine.' };
  for (const target of [page, output]) {
    const retained = await target.evaluate(async status => {
      const videos = [...document.querySelectorAll('.program-panel video, .production-output video')].filter(video => video.srcObject);
      const streams = videos.map(video => video.srcObject);
      for (const socket of window.__studioSockets) if (socket.readyState === WebSocket.OPEN)
        socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ t: 'status', status }) }));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return videos.length > 0 && videos.every((video, index) => video.isConnected && video.srcObject === streams[index] && video.classList.contains('is-ready'));
    }, healthWarning);
    assert.equal(retained, true, 'A health warning must not discard an established live picture');
  }
  await presentation();
  await json(await request.post(`${base}/api/studio/engine/stop`));
  await until(() => output.locator('video').evaluate(video => video.srcObject === null), 'explicit engine stop clears output');
  await studio(); await refreshStudio(); await presentation();
  await page.getByRole('button', { name: 'Graphics', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Presentation graphics', exact: true });
  const panel = dialog.locator('[data-slot="dialog-content"]');
  await dialog.waitFor(); await page.waitForTimeout(200);
  const before = await panel.boundingBox();
  const grip = dock.getByRole('button', { name: 'Move toolbar', exact: true });
  await grip.focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowUp');
  await page.waitForTimeout(200);
  assert.deepEqual(await panel.boundingBox(), before, 'Moving the dock up leaves the editor bounds unchanged');
  for (let i = 0; i < 8; i++) await page.keyboard.press('Shift+ArrowDown');
  await page.waitForTimeout(200);
  assert.deepEqual(await panel.boundingBox(), before, 'Moving the dock down leaves the editor bounds unchanged');
  await page.keyboard.press('Home');
  const handle = await grip.boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down(); await page.mouse.move(handle.x + 80, 200, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(200);
  assert.deepEqual(await panel.boundingBox(), before, 'Pointer dragging leaves the editor bounds unchanged');
  await grip.focus();
  await page.keyboard.press('Home');
  for (const size of [{ width: 900, height: 600 }, { width: 640, height: 400 }]) {
    await page.setViewportSize(size); await page.waitForTimeout(200);
    const bounds = await panel.boundingBox();
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= size.height && bounds.x >= 0 && bounds.x + bounds.width <= size.width, 'Dialog still responds to window resizing');
    const apply = dialog.getByRole('button', { name: 'Apply to Program', exact: true });
    await apply.scrollIntoViewIfNeeded();
    assert.equal(await apply.evaluate(element => { const r = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), true, 'Apply remains reachable');
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(directory, 'graphics.png') });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'PASS', mode: dev ? 'vite' : 'production', directory, frames }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(directory, 'failure.png') }).catch(() => {});
  await fs.writeFile(path.join(directory, 'server.log'), logs);
  await fs.writeFile(path.join(directory, 'errors.json'), JSON.stringify(errors, null, 2));
  console.error({ directory, errors }); throw error;
} finally {
  await browser?.close();
  for (const child of [vite, server]) if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await new Promise(resolve => { child.once('exit', resolve); setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000).unref(); });
  }
}
