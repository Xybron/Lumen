// Render the actual picker with synthetic window data; no operator screen,
// microphone, station, or media is captured by this test.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root = path.resolve(import.meta.dirname, '../..');
const require = createRequire(path.join(root, 'backend/package.json'));
const { chromium } = require('playwright-core');
const directory = await testTempDir('lumen-screen-picker-');
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 860, height: 620 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const preview = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="440" height="260"><rect width="440" height="260" fill="#202632"/><rect x="30" y="30" width="380" height="200" rx="8" fill="#303b50"/><text x="55" y="120" fill="white" font-family="sans-serif" font-size="25">Sunday service</text></svg>');
    window.fixture = { permission: 'granted', audio: false, error: '', sources: [
      { id: 'window:1:0', kind: 'window', name: 'Sunday service — Keynote', thumbnail: preview, icon: '' },
      { id: 'window:2:0', kind: 'window', name: 'Sermon notes — Preview', thumbnail: '', icon: '' },
      { id: 'screen:1:0', kind: 'screen', name: 'Built-in Retina display', thumbnail: preview, icon: '' },
    ] };
    window.choices = []; window.cancelled = 0; window.settingsOpened = 0;
    window.lumenPicker = {
      sources: async () => window.fixture,
      choose: async (id, audio) => { window.choices.push({ id, audio }); return { ok: false, error: 'That window is no longer available. Refresh and choose another.' }; },
      cancel: () => window.cancelled++, settings: async () => window.settingsOpened++,
    };
  });
  await page.goto(pathToFileURL(path.join(root, 'desktop/app/picker.html')).href);
  await page.getByRole('button', { name: 'Sunday service — Keynote', exact: true }).waitFor();
  assert.equal(await page.locator('.source').count(), 2);
  assert.equal(await page.getByRole('button', { name: 'Share window', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Sunday service — Keynote', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.choices), [], 'Selection alone never starts capture');
  await page.screenshot({ path: path.join(directory, 'windows.png') });
  await page.getByRole('button', { name: 'Share window', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'no longer available' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.choices), [{ id: 'window:1:0', audio: false }]);
  assert.equal(await page.getByRole('button', { name: 'Share window', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Screens 1', exact: true }).click();
  assert.equal(await page.locator('.source').count(), 1);
  await page.getByRole('button', { name: 'Built-in Retina display', exact: true }).click();
  await page.getByRole('button', { name: 'Windows 2', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Share window', exact: true }).isDisabled(), true);
  await page.getByRole('searchbox').fill('sermon');
  assert.equal(await page.locator('.source').count(), 1);
  await page.getByRole('button', { name: 'Sermon notes — Preview', exact: true }).click();
  await page.getByRole('searchbox').fill('unavailable');
  assert.equal(await page.getByRole('button', { name: 'Share window', exact: true }).isDisabled(), true);
  await page.getByText('No matching sources', { exact: true }).waitFor();
  await page.getByRole('searchbox').fill('');
  await page.evaluate(() => { window.fixture.permission = 'denied'; window.fixture.sources = []; });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByText('Allow screen recording', { exact: true }).waitFor();
  assert.equal(await page.locator('#status').innerText(), '', 'No duplicate permission or empty warnings');
  await page.getByText('Already enabled?', { exact: true }).click();
  await page.getByText(/Turn Lumen off and on again/).waitFor();
  await page.getByRole('button', { name: 'Open System Settings', exact: true }).click();
  assert.equal(await page.evaluate(() => window.settingsOpened), 1);
  await page.setViewportSize({ width: 560, height: 520 });
  await page.screenshot({ path: path.join(directory, 'permission.png') });
  const cancelBounds = await page.getByRole('button', { name: 'Cancel', exact: true }).boundingBox();
  assert(cancelBounds && cancelBounds.y >= 0 && cancelBounds.y + cancelBounds.height <= 520);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), true);
  await page.evaluate(() => { window.fixture.permission = 'granted'; window.fixture.issue = 'unavailable'; });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByText('Couldn’t load your windows', { exact: true }).waitFor();
  assert.equal(await page.locator('#permission').isVisible(), false, 'Enumeration failure is not mislabeled as denied access');
  await page.evaluate(() => { window.fixture.issue = ''; });
  await page.evaluate(() => { window.fixture.permission = 'granted'; window.fixture.sources = [{ id: 'window:3:0', kind: 'window', name: '<img src=x onerror=alert(1)>', thumbnail: '', icon: '' }]; });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByRole('button', { name: '<img src=x onerror=alert(1)>', exact: true }).waitFor();
  assert.equal(await page.locator('.source-detail img').count(), 0, 'Window titles are treated as text');
  assert.equal(await page.locator('#permission').isVisible(), false);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click(); await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.cancelled), 2);
  assert.deepEqual(errors, []);
  console.log(`PASS: window selection, screen selection, search, refresh, permission guidance, cancellation and narrow layout. Artifacts: ${directory}`);
} finally { await browser?.close(); }
