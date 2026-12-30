// A disposable offline station: never imports into the operator's Bible library.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = await testTempDir('lumen-bible-library-');
const port = await new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const base = `http://127.0.0.1:${port}`;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(key)));
let server, browser, context, page, logs = '', importCount = 0, holdImport, failRefresh = false, frozenVersions;
const errors = [], checks = [];
async function until(fn, label, timeout = 12000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise(r => setTimeout(r, 80)); } throw Error(`Timed out: ${label}`); }
async function json(response) { assert(response.ok(), await response.text()); return response.json(); }
const edition = (id = 'CUSTOM', count = 3) => ({ version: { id, name: 'Rehearsal translation', attribution: 'Synthetic test text, not Scripture.' }, verses: Array.from({ length: count }, (_, i) => ({ book: 43, chapter: 3, verse: 16 + i, text: `Synthetic offline testing passage ${i + 1}.` })) });
const dialog = () => page.getByRole('dialog', { name: 'Bible library', exact: true });
const choose = data => dialog().getByLabel('Bible JSON file', { exact: true }).setInputFiles({ name: 'authorised-edition.json', mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });
async function geometry(label, controls) {
  await page.waitForTimeout(220);
  const card = dialog().locator('[data-slot="dialog-content"]');
  const info = await card.evaluate(el => { const r = el.getBoundingClientRect(), dock = document.querySelector('[aria-label="Channel toolbar"]')?.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, w: innerWidth, h: innerHeight, overflow: el.scrollWidth - el.clientWidth, dockOverlap: dock ? Math.max(0, Math.min(r.right, dock.right) - Math.max(r.left, dock.left)) * Math.max(0, Math.min(r.bottom, dock.bottom) - Math.max(r.top, dock.top)) : 0 }; });
  assert(info.x >= -1 && info.y >= -1 && info.right <= info.w + 1 && info.bottom <= info.h + 1 && info.overflow <= 2, `${label}: dialog fits ${JSON.stringify(info)}`);
  assert(info.dockOverlap <= 1, `${label}: no dock overlap ${JSON.stringify(info)}`);
  for (const control of controls) {
    await control.evaluate(el => el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }));
    assert(await control.evaluate(el => { const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1 && (el === hit || el.contains(hit)); }), `${label}: ${await control.textContent()} reachable`);
  }
}
async function sizes(label, controls) {
  for (const [width, height] of [[1440, 1000], [768, 600], [640, 450], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(180);
    await geometry(`${label}-${width}x${height}`, controls());
    await page.screenshot({ path: path.join(dir, `${label}-${width}x${height}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}
try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...env, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: dir, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const pipe of [server.stdout, server.stderr]) pipe.on('data', b => logs += b);
  await until(async () => (await fetch(`${base}/api/workspace`)).ok, 'station ready');
  browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); context.setDefaultTimeout(12000);
  const request = context.request, api = async name => json(await request.get(`${base}/api/${name}`));
  await json(await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
  await json(await request.put(`${base}/api/content`, { data: await withStationNotes(request, base, { version: 2, updatedAt: new Date().toISOString(), settings: {}, music: { mode: 'off' }, channels: [{ id: 'scripture', kind: 'scripture', name: 'Scripture', playlistId: 'ps', defaultMode: 'manual' }], playlists: [{ id: 'ps', name: 'Scripture', items: [] }] }) }));
  const before = await api('worship/channels/scripture'), studioBefore = await api('studio');
  await context.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === '/api/worship/versions' && failRefresh) return route.fulfill({ status: 503, json: { error: 'Temporary list outage.' } });
    if (url.pathname === '/api/worship/versions' && frozenVersions) return route.fulfill({ json: frozenVersions });
    if (url.pathname === '/api/worship/versions/import') { importCount++; frozenVersions = undefined; if (holdImport) await holdImport; }
    return route.continue();
  });
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + '/#channels'); await page.getByRole('button', { name: 'Manage Bible library', exact: true }).click();
  await dialog().locator('[data-version-id="KJV"]').waitFor();
  assert.equal(await dialog().getByText('Ready offline', { exact: true }).count(), 1);
  assert.equal(await dialog().getByRole('checkbox').count(), 0, 'Library starts with readiness, not an import form');
  await sizes('library', () => [dialog().getByRole('button', { name: 'Import translation', exact: true }), dialog().getByRole('button', { name: 'Done', exact: true })]);
  await dialog().locator('summary').filter({ hasText: 'Other translations' }).click();
  assert.equal(await dialog().locator('.bible-uninstalled li').count(), 6);
  await dialog().getByRole('button', { name: 'Import translation', exact: true }).click();
  await sizes('choose-file', () => [dialog().getByRole('button', { name: 'Choose file', exact: true }), dialog().getByRole('button', { name: 'Cancel', exact: true }), dialog().getByRole('button', { name: 'Import translation', exact: true })]);
  await choose('broken JSON'); await dialog().getByRole('alert').filter({ hasText: 'not valid JSON' }).waitFor();
  assert(await dialog().getByRole('button', { name: 'Import translation', exact: true }).isDisabled());
  const duplicate = edition(); duplicate.verses.push(duplicate.verses[0]); await choose(duplicate);
  await dialog().getByRole('alert').filter({ hasText: 'repeats or overlaps' }).waitFor();
  assert.equal(importCount, 0, 'Invalid files never reach import');
  await choose(edition()); await dialog().getByRole('region', { name: 'Translation file review' }).waitFor();
  assert.equal(await dialog().getByRole('checkbox').count(), 1, 'New translation has no replacement checkbox');
  assert.equal(importCount, 0, 'File review makes no changes');
  await sizes('review-file', () => [dialog().getByRole('checkbox', { name: 'I have permission to use and display this text.' }), dialog().getByRole('button', { name: 'Cancel', exact: true }), dialog().getByRole('button', { name: 'Import translation', exact: true })]);
  await dialog().getByRole('checkbox', { name: 'I have permission to use and display this text.' }).check();
  let release; holdImport = new Promise(resolve => release = resolve);
  await dialog().getByRole('button', { name: 'Import translation', exact: true }).click(); await until(() => importCount === 1, 'import started');
  await page.keyboard.press('Escape'); assert(await dialog().isVisible(), 'Busy import cannot be dismissed');
  assert(await dialog().getByRole('button', { name: 'Cancel', exact: true }).isDisabled());
  release(); holdImport = null; await dialog().getByText('CUSTOM is ready offline', { exact: true }).waitFor();
  assert.equal((await api('worship/versions')).find(v => v.id === 'CUSTOM').verseCount, 3);
  await dialog().getByRole('button', { name: 'Import translation', exact: true }).click(); await choose(edition('custom', 1));
  await dialog().getByText('CUSTOM is already installed', { exact: true }).waitFor();
  await dialog().getByText(/This file has fewer verses/).waitFor();
  await sizes('replace-file', () => [dialog().getByRole('checkbox', { name: 'Replace the installed CUSTOM with this file.' }), dialog().getByRole('checkbox', { name: 'I have permission to use and display this text.' }), dialog().getByRole('button', { name: 'Replace translation', exact: true })]);
  await dialog().getByRole('checkbox', { name: 'I have permission to use and display this text.' }).check();
  assert(await dialog().getByRole('button', { name: 'Replace translation', exact: true }).isDisabled());
  assert.equal((await api('worship/versions')).find(v => v.id === 'CUSTOM').verseCount, 3, 'Review preserves installed edition');
  await dialog().getByRole('checkbox', { name: 'Replace the installed CUSTOM with this file.' }).check();
  failRefresh = true;
  await dialog().getByRole('button', { name: 'Replace translation', exact: true }).click();
  await dialog().getByText('CUSTOM is ready offline', { exact: true }).waitFor();
  await dialog().getByRole('alert').waitFor();
  assert.equal((await api('worship/versions')).find(v => v.id === 'CUSTOM').verseCount, 1, 'Explicit replacement committed despite later list-read failure');
  failRefresh = false; await dialog().getByRole('button', { name: 'Retry', exact: true }).click();
  await until(async () => await dialog().getByRole('alert').count() === 0, 'list refresh recovery');
  await until(async () => await dialog().getByRole('button', { name: 'Refresh translations', exact: true }).isEnabled(), 'refresh finished');
  frozenVersions = await api('worship/versions');
  await page.waitForTimeout(250);
  await dialog().getByRole('button', { name: 'Import translation', exact: true }).click();
  await choose(edition('LATER', 1));
  await json(await request.post(`${base}/api/worship/versions/import`, { data: edition('LATER', 2) }));
  await dialog().getByRole('checkbox', { name: 'I have permission to use and display this text.' }).check();
  await dialog().getByRole('button', { name: 'Import translation', exact: true }).click();
  await dialog().getByRole('alert').filter({ hasText: 'already installed' }).waitFor();
  assert(await dialog().getByRole('button', { name: 'Replace translation', exact: true }).isDisabled(), 'Concurrent import requires explicit new replacement approval');
  assert.equal((await api('worship/versions')).find(v => v.id === 'LATER').verseCount, 2);
  await dialog().getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'hidden' });
  await until(async () => page.getByRole('button', { name: 'Manage Bible library', exact: true }).evaluate(el => el === document.activeElement), 'focus returns to library opener');
  assert(await page.getByLabel('Bible version', { exact: true }).locator('option[value="CUSTOM"]').isEnabled());
  assert.equal((await api('worship/versions')).find(v => v.id === 'KJV').verseCount, 31102, 'Bundled Bible is unchanged');
  const after = await api('worship/channels/scripture'), studioAfter = await api('studio');
  assert.deepEqual(after.live, before.live); assert.equal(after.versionId, before.versionId); assert.deepEqual(studioAfter.program, studioBefore.program);
  assert.deepEqual(errors, []);
  checks.push('Offline file review/import and explicit replacement', 'Invalid and overlapping files blocked before write', 'Fewer-verse replacement warning and concurrent import protection', 'Successful import survives list-refresh failure', 'Responsive library, file chooser, review and replacement', 'Keyboard close/focus restoration and no publication');
  await context.close(); await browser.close(); browser = undefined;
  // Chromium profile zoom is actual browser page zoom, not a pixel-density emulation.
  const profile = path.join(dir, 'zoom-profile'); await fs.mkdir(path.join(profile, 'Default'), { recursive: true });
  await fs.writeFile(path.join(profile, 'Default/Preferences'), JSON.stringify({ partition: { default_zoom_level: { x: Math.log(2) / Math.log(1.2) } } }));
  context = await chromium.launchPersistentContext(profile, { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, viewport: null, args: ['--window-size=1280,887'] }); context.setDefaultTimeout(12000);
  await json(await context.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  page = context.pages()[0]; await page.goto(base + '/#channels'); await page.getByRole('button', { name: 'Manage Bible library', exact: true }).click();
  assert.equal(await page.evaluate(() => devicePixelRatio), 2);
  await geometry('200%-library', [dialog().getByRole('button', { name: 'Import translation', exact: true }), dialog().getByRole('button', { name: 'Done', exact: true })]);
  await dialog().getByRole('button', { name: 'Import translation', exact: true }).click(); await choose(edition('CUSTOM', 1));
  await dialog().getByText('CUSTOM is already installed', { exact: true }).waitFor();
  await geometry('200%-replace', [dialog().getByRole('checkbox', { name: 'Replace the installed CUSTOM with this file.' }), dialog().getByRole('button', { name: 'Replace translation', exact: true }), dialog().getByRole('button', { name: 'Cancel', exact: true })]);
  checks.push('Actual 200% page zoom retains reachable actions');
  console.log(JSON.stringify({ ok: true, checks, artifacts: dir }, null, 2));
} catch (error) { if (page) await page.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {}); await fs.writeFile(path.join(dir, 'server.log'), logs); console.error(`Artifacts: ${dir}`); throw error; }
finally { await context?.close().catch(() => {}); await browser?.close(); server?.kill('SIGTERM'); }
