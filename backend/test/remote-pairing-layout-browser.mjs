// Pairing UX and layout on a disposable station; no engine or physical capture.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data = await testTempDir('lumen-pairing-layout-station-');
const artifacts = await testTempDir('lumen-pairing-layout-report-');
const port = await new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|VITE_|SUPABASE_|POWERSYNC_|NODE_OPTIONS$)/.test(key)));
let server, browser, page, logs = '';
const errors = [], mutations = [], measurements = [];
const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function until(fn) { const end = Date.now() + 25000; while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise(r => setTimeout(r, 100)); } throw Error('Fixture timed out'); }
async function reachable(locator, label) {
  await locator.scrollIntoViewIfNeeded(); await frame();
  assert(await locator.evaluate(el => { const b = el.getBoundingClientRect(), top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return top === el || el.contains(top); }), `${label} is not covered by another element`);
}
try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...env, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: data }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', b => { logs = (logs + b).slice(-12000); });
  await until(() => fetch(`${base}/api/workspace`).then(r => r.ok));
  browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  let networkReady = false, failPair = false, expirePair = false;
  const issued = [];
  await context.route('**/api/mobile/manage', async route => {
    const response = await route.fetch(), value = await response.json();
    await route.fulfill({ response, json: { ...value, enabled: networkReady, ...(networkReady ? { url: `${base}/remote` } : {}) } });
  });
  await context.route('**/api/mobile/manage/pair', async route => {
    issued.push(route.request().postDataJSON());
    if (failPair) { await route.fulfill({ status: 503, json: { error: 'Pairing is temporarily unavailable. Try again.' } }); return; }
    const response = await route.fetch(), value = await response.json();
    await route.fulfill({ response, json: { ...value, expiresAt: expirePair ? Date.now() - 1 : value.expiresAt, url: `${base}/remote#pair=${encodeURIComponent(value.code)}` } });
  });
  await context.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } });
  page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/\/api\/studio\/(command|engine\/start|recordings|broadcast\/start)$/.test(new URL(r.url()).pathname) && r.method() !== 'GET') mutations.push(r.url()); });
  await page.goto(`${base}/studio`);
  await page.getByRole('button', { name: 'More Program controls', exact: true }).click();
  await page.getByRole('button', { name: 'Remote control', exact: true }).click();
  const panel = page.locator('.remote-pair-dialog');
  await panel.getByText('This computer only', { exact: true }).waitFor();
  assert.equal(await panel.getByRole('button', { name: 'Network setup needed', exact: true }).isDisabled(), true);
  assert.equal(await panel.getByRole('link', { name: 'Open local controller', exact: true }).count(), 1);
  await panel.getByRole('button', { name: 'Connection help', exact: true }).click();
  assert(await panel.getByText(/Secure local-network access must be configured/).isVisible());
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  networkReady = true;
  await page.getByRole('button', { name: 'More Program controls', exact: true }).click();
  await page.getByRole('button', { name: 'Remote control', exact: true }).click();
  await panel.getByText('Ready on your network', { exact: true }).waitFor();
  assert(await page.getByLabel('Device name', { exact: true }).evaluate(el => el === document.activeElement), 'Device name receives initial focus');
  await page.getByLabel('Device name', { exact: true }).fill('Layout rehearsal');
  for (const [width, height] of [[1440, 900], [1024, 600], [640, 400], [390, 844], [320, 568], [844, 390]]) {
    await page.setViewportSize({ width, height }); await frame();
    await panel.locator('legend').scrollIntoViewIfNeeded(); await frame();
    const geometry = await panel.evaluate(el => {
      const group = el.querySelector('.remote-permissions'), legend = group.querySelector('legend').getBoundingClientRect(), options = group.querySelector('.remote-permission-options').getBoundingClientRect();
      const rows = [...group.querySelectorAll('label')].map(row => { const b = row.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; });
      return { gap: options.top - legend.bottom, background: getComputedStyle(group).backgroundColor, overflow: el.scrollWidth - el.clientWidth, rows };
    });
    assert(geometry.gap >= 9, `Heading stays above permission controls at ${width}×${height}: ${JSON.stringify(geometry)}`);
    assert.equal(geometry.background, 'rgba(0, 0, 0, 0)', 'The native fieldset has no background to overlap its legend');
    assert(geometry.overflow <= 1, 'No horizontal clipping');
    for (let i = 1; i < geometry.rows.length; i++) assert(geometry.rows[i].top >= geometry.rows[i - 1].bottom - 1, 'Permission rows do not overlap');
    for (const input of await panel.getByRole('switch').all()) await reachable(input, 'Permission switch');
    await reachable(panel.getByRole('button', { name: 'Create pairing code', exact: true }), 'Pairing action');
    assert.equal(await page.getByLabel('Device name', { exact: true }).inputValue(), 'Layout rehearsal');
    if (width === 1440 || width === 390) { await panel.evaluate(el => { el.scrollTop = 0; }); await page.screenshot({ path: path.join(artifacts, `pairing-setup-${width}.png`) }); }
    measurements.push({ width, height, ...geometry });
  }
  await page.setViewportSize({ width: 1440, height: 900 }); await frame();
  const create = panel.getByRole('button', { name: 'Create pairing code', exact: true });
  await panel.getByRole('switch', { name: 'Scenes', exact: true }).uncheck();
  assert.equal(await create.isDisabled(), true, 'At least one permission is required');
  await panel.getByRole('switch', { name: 'Channels', exact: true }).check();
  await panel.getByLabel('Device name', { exact: true }).fill('   ');
  assert.equal(await create.isDisabled(), true, 'An identifiable device name is required');
  await panel.getByLabel('Device name', { exact: true }).fill('Layout rehearsal');
  failPair = true; await create.click();
  await panel.getByRole('alert').filter({ hasText: 'Pairing is temporarily unavailable' }).waitFor();
  assert.equal(await panel.getByLabel('Device name', { exact: true }).inputValue(), 'Layout rehearsal', 'Failed pairing preserves choices');
  failPair = false; await create.click();
  await panel.getByRole('img', { name: 'Scan to pair this device with Lumen' }).waitFor();
  assert.deepEqual(issued.at(-1), { name: 'Layout rehearsal', permissions: { studio: false, channels: true, audio: false } }, 'Only selected permissions are issued');
  assert(await panel.getByRole('button', { name: 'Edit device access', exact: true }).evaluate(el => el === document.activeElement), 'Pairing moves focus to its back action');
  await panel.getByRole('button', { name: 'Copy pairing link', exact: true }).click();
  await panel.getByRole('button', { name: 'Link copied', exact: true }).waitFor();
  await panel.getByText('Pair manually', { exact: true }).click();
  for (const [width, height] of [[1440, 900], [390, 844], [640, 400]]) {
    await page.setViewportSize({ width, height }); await frame();
    assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'QR and manual pairing fit');
    await reachable(panel.getByLabel('Pairing code', { exact: true }), 'Manual pairing code');
    await reachable(panel.getByRole('button', { name: 'Edit device access', exact: true }), 'Change access');
    assert.equal(await panel.locator('.remote-pair-instructions').isVisible(), true, 'Instructions remain visible on phones');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await panel.getByRole('button', { name: 'Edit device access', exact: true }).click();
  expirePair = true; await create.click();
  await panel.getByRole('heading', { name: 'Pairing expired', exact: true }).waitFor();
  assert.equal(await panel.getByRole('img', { name: 'Scan to pair this device with Lumen' }).count(), 0, 'Expired QR codes are hidden');
  expirePair = false;
  await panel.getByRole('button', { name: 'Create fresh pairing', exact: true }).click();
  await panel.getByRole('heading', { name: 'Scan to connect', exact: true }).waitFor();
  assert.equal(await panel.getByText('Channels only', { exact: false }).count(), 1, 'Refresh retains access choices');
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 }); await frame();
  await page.getByRole('button', { name: 'Add production source', exact: true }).click();
  const source = page.getByRole('dialog', { name: 'Add a source', exact: true });
  await source.getByRole('button', { name: 'Video', exact: true }).click();
  const playback = source.locator('.source-playback-settings');
  for (const [width, height] of [[1440, 900], [390, 844], [640, 400]]) {
    await page.setViewportSize({ width, height }); await frame();
    await playback.scrollIntoViewIfNeeded();
    assert(await playback.evaluate(el => el.querySelector('label').getBoundingClientRect().top >= el.querySelector('legend').getBoundingClientRect().bottom + 8), 'Playback heading leaves clear space before its controls');
    for (const input of await playback.getByRole('checkbox').all()) await reachable(input, 'Playback checkbox');
  }
  assert.deepEqual(errors, []); assert.deepEqual(mutations, []);
  await fs.writeFile(path.join(artifacts, 'report.json'), JSON.stringify({ ok: true, measurements }, null, 2));
  console.log(JSON.stringify({ ok: true, artifacts, checks: 'Network readiness, permission/name validation, failed requests, QR/manual pairing, copying, expiry/renewal, keyboard focus, desktop/phone/landscape layout and source playback; no production mutations' }));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  console.error(error); console.error({ artifacts, logs }); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) { const stopped = new Promise(r => server.once('exit', r)); server.kill('SIGTERM'); await stopped; }
  await fs.rm(data, { recursive: true, force: true });
}
