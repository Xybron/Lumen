// Real nested pickers and keyboard focus, using a disposable offline station.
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
const dir = await testTempDir('lumen-picker-layout-');
const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.on('error', reject); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
const base = `http://127.0.0.1:${port}`;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server, browser, page, logs = '';
const errors = [], checks = [];
async function until(fn, label) {
  const end = Date.now() + 15000;
  while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
  throw Error(`Timed out: ${label}`);
}
async function oneFocus(input, label) {
  await input.focus();
  const style = await input.evaluate(el => {
    const field = el.closest('[data-field-group]'), s = getComputedStyle(el), p = getComputedStyle(field);
    return { inputOutline: s.outlineStyle, inputShadow: s.boxShadow, fieldOutline: p.outlineStyle, fieldShadow: p.boxShadow, focused: document.activeElement === el };
  });
  assert(style.focused, `${label}: input receives focus`);
  assert.equal(style.inputOutline, 'none', `${label}: no second outline`);
  assert.equal(style.inputShadow, 'none', `${label}: no second ring`);
  assert.notEqual(style.fieldShadow, 'none', `${label}: visible field focus ring`);
  checks.push(`${label}: one field focus indicator`);
}
async function inBounds(picker, label) {
  const result = await picker.locator('[data-slot="dialog-content"]').evaluate(el => {
    const r = el.getBoundingClientRect(), dock = document.querySelector('[aria-label="Channel toolbar"]')?.getBoundingClientRect();
    return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, overflow: el.scrollWidth - el.clientWidth, viewport: [innerWidth, innerHeight], dockTop: dock?.top };
  });
  assert(result.x >= -1 && result.y >= -1 && result.right <= result.viewport[0] + 1 && result.bottom <= result.viewport[1] + 1, `${label}: dialog fits viewport ${JSON.stringify(result)}`);
  assert(result.overflow <= 2, `${label}: no horizontal overflow`);
  if (result.dockTop) assert(result.bottom <= result.dockTop + 1, `${label}: dialog stays above dock`);
  const overlap = await picker.evaluate(el => {
    const grid = el.querySelector('[data-testid="media-grid"]')?.getBoundingClientRect();
    const details = el.querySelector('[data-testid="media-inspector"]')?.getBoundingClientRect();
    return grid && details ? Math.max(0, Math.min(grid.right, details.right) - Math.max(grid.left, details.left)) * Math.max(0, Math.min(grid.bottom, details.bottom) - Math.max(grid.top, details.top)) : 0;
  });
  assert.equal(overlap, 0, `${label}: selected file and preview do not overlap`);
  for (const control of [picker.getByRole('searchbox'), picker.getByRole('button', { name: 'Cancel', exact: true }), picker.getByRole('button', { name: 'Use audio', exact: true })]) {
    await control.evaluate(el => el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }));
    const visible = await control.evaluate(el => {
      const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && (el === hit || el.contains(hit));
    });
    assert(visible, `${label}: control reachable: ${await control.getAttribute('aria-label') || await control.textContent()}`);
  }
}
try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...env, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: dir, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const pipe of [server.stdout, server.stderr]) pipe.on('data', chunk => logs += chunk);
  await until(async () => (await fetch(`${base}/api/workspace`)).ok, 'temporary station');
  browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  context.setDefaultTimeout(10000);
  await context.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  assert((await context.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).ok());
  const before = await (await context.request.get(`${base}/api/studio`)).json();
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/studio`);
  await oneFocus(page.getByRole('textbox', { name: 'Find a scene', exact: true }), 'Studio scene search');
  await page.getByRole('button', { name: 'Add production source', exact: true }).click();
  const source = page.getByRole('dialog', { name: 'Add a source', exact: true });
  for (const [kind, title, empty] of [['Audio file', 'Choose an audio file', 'No audio files yet'], ['Image', 'Choose an image', 'No images yet'], ['Video', 'Choose a video', 'No videos yet']]) {
    await source.getByRole('group', { name: 'Source type', exact: true }).getByRole('button', { name: kind, exact: true }).click();
    await oneFocus(source.getByRole('searchbox', { name: 'Search media', exact: true }), 'Source media search');
    await source.getByRole('button', { name: 'Browse library', exact: true }).click();
    const picker = page.getByRole('dialog', { name: title, exact: true });
    await picker.getByRole('heading', { name: empty, exact: true }).waitFor();
    assert.equal(await picker.getByRole('button', { name: /^Upload / }).count(), 1, `${kind}: one upload action when empty`);
    assert.equal(await picker.getByRole('group', { name: 'Filter by media usage' }).count(), 0, `${kind}: no empty filters`);
    await oneFocus(picker.getByRole('searchbox'), `${kind} picker search`);
    if (kind === 'Audio file') {
      assert(!await picker.getByText('Images', { exact: true }).count(), 'Audio picker does not advertise images');
      assert(!await picker.getByText('Videos', { exact: true }).count(), 'Audio picker does not advertise videos');
      await page.screenshot({ path: path.join(dir, 'audio-picker-desktop.png') });
      for (const [width, height] of [[1440, 900], [1024, 768], [768, 600], [640, 450], [390, 844], [320, 568]]) {
        await page.setViewportSize({ width, height }); await page.waitForTimeout(200);
        await inBounds(picker, `${width}x${height}`);
        await page.screenshot({ path: path.join(dir, `audio-picker-${width}x${height}.png`) });
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
      await oneFocus(picker.getByRole('searchbox'), 'Resized audio search');
      await page.keyboard.press('Tab');
      assert(await picker.evaluate(el => el.contains(document.activeElement)), 'Tab remains within nested picker');
      const focus = await page.locator(':focus').evaluate(el => ({ tag: el.tagName, type: el.getAttribute('type'), outline: getComputedStyle(el).outlineStyle }));
      assert.notEqual(focus.type, 'file', 'Hidden file input is not in the tab order');
      assert.notEqual(focus.outline, 'none', 'Keyboard button focus stays visible');
      const wav = Buffer.alloc(8044);
      wav.write('RIFF'); wav.writeUInt32LE(8036, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28);
      wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(8000, 40); wav.fill(128, 44);
      await picker.getByLabel('Upload audio files to Media', { exact: true }).setInputFiles({ name: 'Evening reflection — instrumental music for the entire service.wav', mimeType: 'audio/wav', buffer: wav });
      await picker.locator('[data-asset-id]').waitFor();
      assert.equal(await picker.locator('.media-asset-list').count(), 1, 'Audio starts in a scannable list');
      await until(async () => picker.getByRole('button', { name: 'Use audio', exact: true }).isEnabled(), 'Uploaded audio can be chosen offline');
      for (const [width, height] of [[1440, 1000], [640, 450], [390, 844], [320, 568]]) {
        await page.setViewportSize({ width, height }); await page.waitForTimeout(200);
        await inBounds(picker, `populated-${width}x${height}`);
        await page.screenshot({ path: path.join(dir, `audio-picker-populated-${width}x${height}.png`) });
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    await page.keyboard.press('Escape');
    await picker.waitFor({ state: 'hidden' });
    assert(await source.isVisible(), 'Escape preserves parent source dialog');
    await until(async () => source.getByRole('button', { name: 'Browse library', exact: true }).evaluate(el => document.activeElement === el), 'focus restores to Browse library');
    checks.push(`${kind}: specific empty state, keyboard dismissal and focus restoration`);
  }
  await source.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.goto(`${base}/media`);
  await oneFocus(page.getByRole('searchbox', { name: 'Search media', exact: true }), 'Media library search');
  await page.goto(`${base}/recordings`);
  await oneFocus(page.getByRole('textbox', { name: 'Search recordings', exact: true }), 'Recordings search');
  await page.goto(`${base}/settings?section=data`);
  await page.getByRole('button', { name: 'Edit defaults', exact: true }).click();
  const defaults = page.getByRole('dialog', { name: 'Presentation defaults', exact: true });
  await oneFocus(defaults.getByLabel('Default duration (s)', { exact: true }), 'Presentation duration field');
  await defaults.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.deepEqual(await (await context.request.get(`${base}/api/studio`)).json(), before, 'Picker inspection does not edit sources or Program');
  assert.deepEqual(errors, [], 'No browser errors');
  console.log(JSON.stringify({ ok: true, checks, screenshots: dir }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {});
  await fs.writeFile(path.join(dir, 'server.log'), logs);
  console.error(`Artifacts: ${dir}`); throw error;
} finally { await browser?.close(); server?.kill('SIGTERM'); }
