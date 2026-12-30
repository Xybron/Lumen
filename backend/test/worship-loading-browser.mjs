// First-open and return-navigation checks use only a disposable local station.
// Public browser requests are blocked; no AI, microphones or live output start.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-worship-loading-');
const artifacts = await testTempDir('lumen-worship-loading-report-');
const base = 'http://127.0.0.1:3594';
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$)/i.test(key)));
let server, browser, logs = '', failVersions = true, conflictSetlist = false;
const errors = [], outsideRequests = [], outputActions = [], checks = [], channelReads = { lyrics: 0, scripture: 0 };
const releases = {}, waits = {};
for (const channel of ['lyrics', 'scripture']) waits[channel] = new Promise(resolve => releases[channel] = resolve);
async function until(fn, label, timeout = 15000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { if (await fn()) return; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 60)); }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, PORT: '3594', HOST: '127.0.0.1', LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => logs += data); server.stderr.on('data', data => logs += data);
  await until(async () => (await fetch(`${base}/api/workspace`)).ok, 'temporary station startup');
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  context.setDefaultTimeout(12000);
  const request = context.request;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const fixture = { version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off' },
    channels: ['presentation', 'lyrics', 'scripture'].map(kind => ({ id: kind, name: kind[0].toUpperCase() + kind.slice(1), kind, playlistId: `p_${kind}`, defaultMode: 'manual' })),
    playlists: ['presentation', 'lyrics', 'scripture'].map(kind => ({ id: `p_${kind}`, name: kind, items: [] })),
  };
  await withStationNotes(request, base, fixture);
  assert.equal((await request.put(`${base}/api/content`, { data: fixture })).status(), 200);
  assert.equal((await request.post(`${base}/api/worship/versions/import`, { data: {
    version: { id: 'OFFLINE', name: 'Offline fixture', attribution: 'Synthetic test verse' },
    verses: [{ book: 43, chapter: 3, verse: 16, text: 'Local scripture remains ready without internet.' }],
  } })).status(), 200);
  const scripture = await (await request.get(`${base}/api/worship/channels/scripture`)).json();
  const changed = await request.post(`${base}/api/worship/channels/scripture/command`, { data: { revision: scripture.revision, command: { type: 'version', versionId: 'OFFLINE' } } });
  assert.equal(changed.status(), 200, await changed.text());
  const song = { id: 'local_hope', title: 'Local Hope', author: 'Lumen test writer', sections: [{ id: 'verse', label: 'Verse', text: 'Hope is here in every season\nSaved on this station' }] };
  assert.equal((await request.post(`${base}/api/worship/songs`, { data: song })).status(), 201);
  const liveBefore = {};
  for (const channel of ['lyrics', 'scripture']) liveBefore[channel] = await (await request.get(`${base}/api/worship/channels/${channel}`)).json();
  const studioBefore = await (await request.get(`${base}/api/studio`)).json();
  await context.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) { outsideRequests.push(url.origin); await route.abort(); return; }
    if (url.pathname.startsWith('/api/connectivity')) { await route.fulfill({ json: { state: 'offline', checkedAt: new Date().toISOString(), checking: false } }); return; }
    if (url.pathname === '/api/worship/listening/status') { await route.fulfill({ status: 503, json: { error: 'Optional listening fixture unavailable.' } }); return; }
    if (url.pathname === '/api/worship/versions' && failVersions) { await route.fulfill({ status: 503, json: { error: 'Bible catalogue fixture unavailable.' } }); return; }
    if (conflictSetlist && url.pathname === '/api/worship/channels/lyrics/command' && route.request().method() === 'POST') {
      conflictSetlist = false; await route.fulfill({ status: 409, json: { error: 'Fixture: channel changed elsewhere.' } }); return;
    }
    const channel = url.pathname.match(/^\/api\/worship\/channels\/(lyrics|scripture)$/)?.[1];
    if (channel && route.request().method() === 'GET') { channelReads[channel]++; await waits[channel]; }
    await route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', req => {
    if (req.method() !== 'POST') return;
    const pathname = new URL(req.url()).pathname;
    if (/\/(?:engine\/start|recording\/start|broadcast\/start|take|publish|listening)$/.test(pathname)) outputActions.push(pathname);
    if (pathname.endsWith('/command') && ['take', 'go', 'next', 'previous'].includes(req.postDataJSON()?.command?.type)) outputActions.push(pathname);
  });
  const nav = () => page.getByRole('navigation', { name: 'Channel toolbar', exact: true });
  const switchTo = async name => { await nav().getByRole('button', { name: new RegExp(`^Open ${name}$`) }).click(); };
  const noFullLoader = async () => assert.equal(await page.locator('.w-loading-layout').count(), 0, 'Do not replace channel chrome with a full skeleton');
  await page.goto(base + '/#channels');
  await switchTo('Lyrics');
  await page.getByRole('heading', { name: 'Service setlist', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Find a song', exact: true }).waitFor();
  await noFullLoader();
  await until(() => channelReads.lyrics > 0, 'delayed lyrics bootstrap');
  assert.equal(channelReads.lyrics, 1, 'Concurrent prefetch and opening share the local channel read');
  await page.screenshot({ path: path.join(artifacts, 'lyrics-first-open.png') });
  releases.lyrics();
  await page.getByRole('combobox', { name: 'Search songs', exact: true }).fill('Local Hope');
  await page.locator('.w-song-result').filter({ hasText: 'Local Hope' }).waitFor();
  await page.locator('.w-song-result').filter({ hasText: 'Local Hope' }).click();
  await page.locator('.w-song-cues').getByText('Hope is here in every season', { exact: false }).waitFor();
  checks.push('Lyrics opens real chrome immediately and searches saved songs despite unavailable Bible catalogue/listening settings');
  failVersions = false;
  await switchTo('Scripture');
  await page.getByRole('heading', { name: 'Your Bible', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Find a passage', exact: true }).waitFor();
  await noFullLoader();
  await until(() => channelReads.scripture > 0, 'delayed Scripture bootstrap');
  assert.equal(channelReads.scripture, 1, 'One in-flight Scripture bootstrap');
  await page.screenshot({ path: path.join(artifacts, 'scripture-first-open.png') });
  releases.scripture();
  await page.getByRole('combobox', { name: 'Search scripture', exact: true }).fill('John 3:16');
  await page.locator('.w-verse-result').filter({ hasText: 'Local scripture remains ready' }).waitFor();
  await page.locator('.w-verse-result').filter({ hasText: 'Local scripture remains ready' }).click();
  await until(async () => (await page.getByTestId('prepared-cue').innerText()).includes('Local scripture remains ready'), 'private verse preparation');
  checks.push('Scripture opens real chrome while loading and searches/prepares an installed translation without internet');
  const readsBefore = { ...channelReads };
  await switchTo('Lyrics');
  assert.equal(await page.getByRole('combobox', { name: 'Search songs', exact: true }).inputValue(), 'Local Hope');
  await page.locator('.w-song-cues').getByText('Hope is here in every season', { exact: false }).waitFor();
  await noFullLoader();
  await switchTo('Scripture');
  assert.equal(await page.getByRole('combobox', { name: 'Search scripture', exact: true }).inputValue(), 'John 3:16');
  await page.locator('.w-verse-result').filter({ hasText: 'Local scripture remains ready' }).waitFor();
  await noFullLoader();
  assert.deepEqual(channelReads, readsBefore, 'Returning to already hydrated channels does not bootstrap again');
  checks.push('Returning preserves queries, results and selected song without a full reload');
  await page.screenshot({ path: path.join(artifacts, 'scripture-restored.png') });
  for (const channel of ['lyrics', 'scripture']) {
    const value = await (await request.get(`${base}/api/worship/channels/${channel}`)).json();
    assert.deepEqual(value.live, liveBefore[channel].live, 'Navigation and private preparation cannot publish');
    assert.equal(value.revision, liveBefore[channel].revision);
  }
  const studioAfter = await (await request.get(`${base}/api/studio`)).json();
  assert.deepEqual(studioAfter.program, studioBefore.program);
  await switchTo('Lyrics');
  conflictSetlist = true;
  const readsAtConflict = channelReads.lyrics;
  const refreshed = page.waitForResponse(response => response.url() === `${base}/api/worship/channels/lyrics` && response.request().method() === 'GET');
  await page.getByRole('button', { name: 'Pin selected song to setlist', exact: true }).click();
  await refreshed;
  await until(() => page.getByRole('button', { name: 'Send live', exact: true }).isEnabled(), 'conflict recovery finished');
  assert.equal(channelReads.lyrics, readsAtConflict + 1, 'A conflict forces a fresh channel read even inside the cache TTL');
  await page.getByRole('button', { name: 'Pin selected song to setlist', exact: true }).click();
  await page.getByRole('button', { name: 'Unpin selected song', exact: true }).waitFor();
  const afterConflict = await (await request.get(`${base}/api/worship/channels/lyrics`)).json();
  assert.deepEqual(afterConflict.setlist, ['local_hope']);
  assert.deepEqual(afterConflict.live, liveBefore.lyrics.live);
  checks.push('409 conflict bypasses the read cache; an explicit retry saves the intended setlist change');
  assert.deepEqual(outputActions, []); assert.deepEqual(outsideRequests, []); assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, checks, artifacts }, null, 2));
} catch (error) { console.error(logs.slice(-1800)); throw error; }
finally {
  Object.values(releases).forEach(release => release());
  await browser?.close();
  if (server && server.exitCode === null) { const exited = once(server, 'exit'); server.kill('SIGTERM'); await exited; }
  await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 });
}
