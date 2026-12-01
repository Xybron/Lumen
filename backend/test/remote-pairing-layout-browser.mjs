// Layout regression only: disposable station, no engine or physical capture.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-pairing-layout-station-'));
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-pairing-layout-report-'));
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
  await context.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } });
  page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/\/api\/studio\/(command|engine\/start|recordings|broadcast\/start)$/.test(new URL(r.url()).pathname) && r.method() !== 'GET') mutations.push(r.url()); });
  await page.goto(`${base}/studio`);
  await page.getByRole('button', { name: 'More Program controls', exact: true }).click();
  await page.getByRole('button', { name: 'Remote control', exact: true }).click();
  const panel = page.locator('.remote-pair-dialog');
  await page.getByLabel('Device name', { exact: true }).fill('Layout rehearsal');
  for (const [width, height] of [[1440, 900], [1024, 600], [640, 400], [390, 844], [320, 568], [844, 390]]) {
    await page.setViewportSize({ width, height }); await frame();
    await panel.locator('legend').scrollIntoViewIfNeeded(); await frame();
    const geometry = await panel.evaluate(el => {
      const group = el.querySelector('.remote-permissions'), legend = group.querySelector('legend').getBoundingClientRect(), options = group.querySelector('.remote-permission-options').getBoundingClientRect();
      const rows = [...group.querySelectorAll('label')].map(row => { const b = row.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; });
      return { gap: options.top - legend.bottom, background: getComputedStyle(group).backgroundColor, overflow: el.scrollWidth - el.clientWidth, rows };
    });
    assert(geometry.gap >= 9, `Heading stays above the rounded panel at ${width}×${height}: ${JSON.stringify(geometry)}`);
    assert.equal(geometry.background, 'rgba(0, 0, 0, 0)', 'The native fieldset has no background to overlap its legend');
    assert(geometry.overflow <= 1, 'No horizontal clipping');
    for (let i = 1; i < geometry.rows.length; i++) assert(geometry.rows[i].top >= geometry.rows[i - 1].bottom - 1, 'Permission rows do not overlap');
    for (const input of await panel.getByRole('checkbox').all()) await reachable(input, 'Permission checkbox');
    await reachable(panel.getByRole('button', { name: 'Create one-time pairing', exact: true }), 'Pairing action');
    assert.equal(await page.getByLabel('Device name', { exact: true }).inputValue(), 'Layout rehearsal');
    if (width === 1440 || width === 390) { await panel.evaluate(el => { el.scrollTop = 0; }); await page.screenshot({ path: path.join(artifacts, `pairing-setup-${width}.png`) }); }
    measurements.push({ width, height, ...geometry });
  }
  await page.setViewportSize({ width: 1440, height: 900 }); await frame();
  await panel.getByRole('button', { name: 'Create one-time pairing', exact: true }).click();
  await panel.getByText('Pair manually', { exact: true }).click();
  for (const [width, height] of [[1440, 900], [390, 844], [640, 400]]) {
    await page.setViewportSize({ width, height }); await frame();
    assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'QR and manual pairing fit');
    await reachable(panel.getByLabel('Pairing code', { exact: true }), 'Manual pairing code');
    await reachable(panel.getByRole('button', { name: 'Change device access', exact: true }), 'Change access');
  }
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
  console.log(JSON.stringify({ ok: true, artifacts, checks: 'Permission heading/rows, setup actions, QR/manual pairing and source playback at desktop, phone and short landscape sizes; no production mutations' }));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  console.error(error); console.error({ artifacts, logs }); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) { const stopped = new Promise(r => server.once('exit', r)); server.kill('SIGTERM'); await stopped; }
  await fs.rm(data, { recursive: true, force: true });
}
