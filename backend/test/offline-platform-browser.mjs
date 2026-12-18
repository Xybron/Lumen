// A disposable station and blocked external browser requests, never operator data.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = await testTempDir('lumen-offline-platform-');
const base = 'http://127.0.0.1:3593';
let server, browser, logs = '', state = 'offline', stationLost = false;
const external = [], errors = [];
async function until(fn, label) {
  const end = Date.now() + 20000;
  while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise(r => setTimeout(r, 100)); }
  throw Error(`Timed out: ${label}`);
}
try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...process.env, PORT: '3593', HOST: '127.0.0.1', LUMEN_DATA_DIR: dir, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => logs += data); server.stderr.on('data', data => logs += data);
  await until(async () => (await fetch(`${base}/api/studio`)).ok, 'local station');
  browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  context.setDefaultTimeout(15000);
  // Simulate OS reporting no internet, while localhost / LAN is still reachable.
  await context.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) { external.push(url.origin); await route.abort(); return; }
    if (url.pathname.startsWith('/api/connectivity')) {
      if (stationLost) { await route.abort(); return; }
      await route.fulfill({ json: { state, checkedAt: new Date().toISOString(), checking: false } }); return;
    }
    await route.continue();
  });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.getByLabel('Username', { exact: true }).fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('admin');
  const signedIn = page.waitForResponse(response => response.url().endsWith('/api/auth/login') && response.status() === 200);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await signedIn;
  await page.getByRole('button', { name: 'Connection status', exact: true }).filter({ hasText: 'Offline' }).waitFor();
  assert.equal(await page.locator('.connection-indicator').count(), 0, 'No floating badge');
  assert.equal(await page.getByRole('navigation', { name: 'Channel toolbar' }).getByRole('button', { name: 'Connection status' }).count(), 1, 'Offline status belongs to navigation');
  const request = context.request;
  const picture = await sharp({ create: { width: 100, height: 100, channels: 4, background: '#ddfb73' } }).png().toBuffer();
  const upload = await request.post(`${base}/api/media/backgrounds`, { multipart: { file: { name: 'Offline artwork.png', mimeType: 'image/png', buffer: picture } } });
  assert.equal(upload.status(), 200, await upload.text());
  const asset = await upload.json();
  const content = await (await request.get(`${base}/api/content`)).json();
  content.playlists.push({ id: 'offline_deck', name: 'Offline deck', items: [{ id: 'offline_slide', type: 'image', title: 'Offline artwork', background: { kind: 'image', src: asset.path, fit: 'contain' } }] });
  content.channels.push({ id: 'offline_channel', name: 'Offline presentation', kind: 'presentation', playlistId: 'offline_deck', defaultMode: 'manual' });
  assert.equal((await request.put(`${base}/api/content`, { data: content })).status(), 200);
  await page.goto(`${base}/media`);
  await page.getByRole('heading', { name: 'Media library', exact: true }).waitFor();
  await page.screenshot({ path: '/tmp/lumen-offline-media.png' });
  await page.locator('[data-asset-id]').first().waitFor();
  await page.locator('.media-asset-button').first().click();
  await page.getByTestId('media-inspector').getByText('Offline presentation', { exact: false }).waitFor();
  assert.ok(await page.getByTestId('media-inspector').getByRole('button', { name: 'Delete', exact: true }).isDisabled());
  await page.reload();
  await page.getByRole('heading', { name: 'Media library', exact: true }).waitFor();
  assert.equal((await request.get(new URL(asset.path, base).href)).status(), 200);
  await page.goto(`${base}/studio`);
  await page.getByRole('button', { name: 'Open Go Live controls', exact: true }).waitFor();
  assert.equal((await request.get(`${base}/api/studio`)).status(), 200);
  await page.getByRole('button', { name: 'Connection status', exact: true }).click();
  await page.getByText('Presentations, Notes, saved lyrics and scripture, uploaded media, Studio, recording and local outputs work without internet.', { exact: true }).waitFor();
  stationLost = true;
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  await page.getByText('Station not responding', { exact: true }).first().waitFor();
  stationLost = false; state = 'online';
  await page.getByRole('button', { name: 'Check again', exact: true }).click();
  await page.getByRole('button', { name: 'Connection status', exact: true }).waitFor({ state: 'hidden' });
  await page.goto(`${base}/live/offline_channel`);
  await page.waitForTimeout(500);
  assert.equal(await page.getByRole('button', { name: 'Connection status' }).count(), 0, 'No operator badge on audience output');
  assert.deepEqual(external, [], 'Startup and navigation must not fetch public assets');
  assert.deepEqual(errors, []);
  console.log('PASS: offline local sign-in, reload, media upload/playback/usage protection, Studio, station disconnect/recovery, no output badge or remote assets.');
} catch (error) { console.error(logs.slice(-2500)); throw error; }
finally { await browser?.close(); if (server && server.exitCode === null) { const exited = once(server, 'exit'); server.kill('SIGTERM'); await exited; } await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
