// Portal stacking regression on a disposable station. Recognition availability
// is simulated, capture is blocked, and Start is replaced by a browser-only spy.
// No microphone, cloud provider, live output or operator data is accessed.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { skipNotesMigration } from './station-notes.mjs';
import sharp from 'sharp';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-overlay-data-');
await skipNotesMigration(directory);
const artifacts = await testTempDir('lumen-overlay-report-');
// Reject occupied overrides and otherwise choose an unused ephemeral port.
// A failed fixture launch must never fall through to another local station.
const port = await new Promise((resolve, reject) => {
  const probe = net.createServer(); probe.once('error', reject);
  probe.listen(Number(process.env.LUMEN_OVERLAY_TEST_PORT || 0), '127.0.0.1', () => { const value = probe.address().port; probe.close(error => error ? reject(error) : resolve(value)); });
});
const base = `http://127.0.0.1:${port}`;
const baseline = process.env.LUMEN_OVERLAY_BASELINE === '1';
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
const issues = [], checks = [], observations = [], errors = [], outputActions = [];
let browser, page, server, logs = '';
async function until(fn, label, timeout = 12000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { const value = await fn(); if (value) return value; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 60)); }
  throw new Error(`Timed out: ${label} ${last?.message || ''}`);
}
async function json(response) { assert(response.ok(), await response.text()); return response.json(); }
const modal = title => page.getByRole('dialog', { name: title, exact: true });
const listening = () => page.locator('[data-slot="popover-content"].w-listener.listen-panel, [data-slot="popover-content"].notes-listen-popover');
const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const focusIs = locator => locator.evaluate(element => document.activeElement === element);
const hit = locator => locator.evaluate(element => {
  const r = element.getBoundingClientRect(), target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return { receivesPointer: target === element || element.contains(target), rectangle: { x: r.x, y: r.y, width: r.width, height: r.height }, actual: target?.outerHTML.slice(0, 500) };
});
const paintHit = locator => locator.evaluate(element => {
  // elementFromPoint normally ignores a painted popup whose pointer-events
  // were disabled by a newer modal. Briefly include it in this synchronous
  // measurement, then restore the exact inline styles before any user action.
  const popups = [...document.querySelectorAll('[data-slot="popover-content"], [data-reka-popper-content-wrapper]')].filter(popup => popup.getClientRects().length && getComputedStyle(popup).visibility !== 'hidden' && Number(getComputedStyle(popup).opacity) > 0);
  const saved = popups.map(popup => [popup, popup.getAttribute('style')]);
  for (const popup of popups) popup.style.setProperty('pointer-events', 'auto', 'important');
  const r = element.getBoundingClientRect(), target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  const result = { unobscured: target === element || element.contains(target), actual: target?.outerHTML.slice(0, 500) };
  for (const [popup, style] of saved) { if (style === null) popup.removeAttribute('style'); else popup.setAttribute('style', style); }
  return result;
});
async function auditConfirmation(dialog, label) {
  await dialog.waitFor(); await frame();
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true }), accept = dialog.getByRole('button', { name: 'Enable Auto publish', exact: true });
  const sample = { label, cancel: await hit(cancel), accept: await hit(accept), cancelPaint: await paintHit(cancel), acceptPaint: await paintHit(accept), visibleDialogs: await page.getByRole('dialog').evaluateAll(elements => elements.map(element => ({ label: element.getAttribute('aria-label'), title: element.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent).join(' ') }))) };
  observations.push(sample);
  if (!sample.cancel.receivesPointer) issues.push(`${label}: Cancel is covered by an older popup`);
  if (!sample.accept.receivesPointer) issues.push(`${label}: Enable Auto publish is covered by an older popup`);
  if (!sample.cancelPaint.unobscured) issues.push(`${label}: Cancel is visually obscured even if pointer events tunnel through`);
  if (!sample.acceptPaint.unobscured) issues.push(`${label}: Enable Auto publish is visually obscured even if pointer events tunnel through`);
  if (sample.visibleDialogs.length !== 1) issues.push(`${label}: ${sample.visibleDialogs.length} dialogs exposed instead of only the confirmation`);
  if (!await focusIs(cancel)) issues.push(`${label}: Cancel lacks safe initial focus`);
  await cancel.focus(); await page.keyboard.press('Shift+Tab');
  if (!await focusIs(accept)) issues.push(`${label}: Shift+Tab does not wrap within the confirmation`);
  await page.keyboard.press('Tab'); if (!await focusIs(cancel)) issues.push(`${label}: Tab does not wrap within the confirmation`);
  await page.screenshot({ path: path.join(artifacts, `${label}.png`) });
  return sample;
}
async function restoredListening(trigger, returnControl, label) {
  await frame();
  if (await listening().count()) {
    await until(() => focusIs(returnControl()), `${label}: focus returns to the restored popup control`);
    assert.equal((await hit(returnControl())).receivesPointer, true, `${label}: restored popup receives pointer input`);
  } else {
    await until(() => focusIs(trigger), `${label}: closed popup returns to its trigger`);
    await trigger.click(); await listening().waitFor();
  }
}

try {
  await fs.mkdir(path.join(directory, 'media/backgrounds'), { recursive: true });
  await sharp({ create: { width: 160, height: 90, channels: 3, background: '#287c59' } }).png().toFile(path.join(directory, 'media/backgrounds/overlay-fixture.png'));
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const pipe of [server.stdout, server.stderr]) pipe.on('data', value => logs += value);
  await until(async () => (await fetch(`${base}/api/workspace`)).ok, 'disposable station');
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }); context.setDefaultTimeout(10000);
  const request = context.request; await json(await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
  await json(await request.put(`${base}/api/content`, { data: {
    version: 2, updatedAt: new Date().toISOString(), settings: {}, music: { mode: 'off' },
    channels: ['scripture', 'lyrics', 'notes'].map(kind => ({ id: kind, name: kind[0].toUpperCase() + kind.slice(1), kind, playlistId: `p_${kind}`, defaultMode: 'manual' })),
    playlists: ['scripture', 'lyrics', 'notes'].map(kind => ({ id: `p_${kind}`, name: kind, items: kind === 'notes' ? [{ id: 'note', type: 'notes', title: 'Overlay fixture', body: 'Keep this private and published text unchanged.', layout: 'statement', durationMs: 120000 }] : [] })),
  } }));
  const contentBefore = await json(await request.get(`${base}/api/content`));
  const studioSeed = await json(await request.get(`${base}/api/studio`));
  studioSeed.sources.push({ id: 'overlay_lyrics', name: 'Lyrics', kind: 'channel', channelId: 'lyrics', loop: false, audio: { muted: true, volume: 1, mode: 'follow', delayMs: 0 } });
  studioSeed.scenes.push({ id: 'overlay_scene', name: 'Overlay rehearsal', background: '#101820', layers: [{ id: 'overlay_layer', name: 'Rehearsal lyrics', kind: 'source', sourceId: 'overlay_lyrics', visible: true, locked: false, x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'contain', text: '', color: '#ffffff', background: '#00000000', fontSize: 72, fontWeight: 500, align: 'center', radius: 0 }] });
  studioSeed.previewSceneId = 'overlay_scene';
  await json(await request.put(`${base}/api/studio`, { data: studioSeed }));
  const studioBefore = await json(await request.get(`${base}/api/studio`));
  const worshipBefore = await json(await request.get(`${base}/api/worship/channels/scripture`));
  await context.addInitScript(() => {
    window.__captureAttempts = 0;
    navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: 'fixture', groupId: 'fixture', label: 'Fixture microphone' }];
    navigator.mediaDevices.getUserMedia = async () => { window.__captureAttempts++; throw new Error('Fixture blocks all physical audio capture'); };
  });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) { await route.abort(); return; }
    if (url.pathname === '/api/worship/listening/status') { await route.fulfill({ json: { state: 'ready', model: 'fixture', local: true, modelId: 'base.en', profiles: [], decoding: 'beam-search', assemblyai: { available: true, model: 'fixture' } } }); return; }
    if (url.pathname.startsWith('/api/connectivity')) { await route.fulfill({ json: { state: 'online', checking: false, checkedAt: new Date().toISOString() } }); return; }
    await route.continue();
  });
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.method() === 'POST' && /\/(?:listening|engine\/start|recording\/start|broadcast\/start|command)$/.test(new URL(request.url()).pathname)) outputActions.push(request.url()); });
  await page.goto(base); await page.getByRole('heading', { name: 'Find a passage', exact: true }).waitFor();
  await page.evaluate(() => {
    window.__listeningStarts = [];
    document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('worship').startListening = async (...args) => { window.__listeningStarts.push(args); };
  });
  const trigger = page.getByRole('button', { name: 'Open listening controls', exact: true });
  for (const provider of ['Cloud', 'Local']) {
    await trigger.click(); await listening().waitFor();
    await listening().getByRole('button', { name: provider, exact: true }).click();
    await listening().getByLabel('Listening mode', { exact: true }).selectOption('automatic');
    const start = () => listening().getByRole('button', { name: 'Start listening', exact: true });
    for (const dismissal of ['cancel', 'escape']) {
      await start().click(); const confirmation = modal('Enable Auto publish?');
      const sample = await auditConfirmation(confirmation, `${provider.toLowerCase()}-${dismissal}`);
      if (dismissal === 'cancel' && sample.cancel.receivesPointer) await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
      else await page.keyboard.press('Escape');
      await confirmation.waitFor({ state: 'hidden' });
      await restoredListening(trigger, start, `${provider} ${dismissal}`);
      assert.equal(await listening().getByLabel('Listening mode', { exact: true }).inputValue(), 'automatic', 'Cancelling preserves the selected mode without arming a session');
      assert.equal(await page.evaluate(() => window.__listeningStarts.length), 0, 'Cancelling never starts recognition');
    }
    // The accepted action is a browser spy: this validates real pointer
    // activation without starting any recognition or audio session.
    await start().click(); const confirmation = modal('Enable Auto publish?');
    const sample = await auditConfirmation(confirmation, `${provider.toLowerCase()}-accept`);
    if (sample.accept.receivesPointer && !baseline) {
      await confirmation.getByRole('button', { name: 'Enable Auto publish', exact: true }).click();
      await until(() => page.evaluate(() => window.__listeningStarts.length === 1), 'only explicit Confirm reaches the stubbed Start action');
      assert.equal(await page.evaluate(() => window.__listeningStarts[0][2]), 'automatic');
      await page.evaluate(() => { window.__listeningStarts = []; });
    } else await page.keyboard.press('Escape');
    await confirmation.waitFor({ state: 'hidden' }); await restoredListening(trigger, start, `${provider} accept`);
    await page.keyboard.press('Escape'); await listening().waitFor({ state: 'hidden' }); await until(() => focusIs(trigger), 'second Escape closes the listening popup');
  }
  checks.push('Cloud and Local auto-publish confirmation: visible controls, safe focus, Tab wrapping, pointer Cancel/Confirm and Escape with preserved underlying controls');
  if (!baseline) {
    const dock = page.getByRole('navigation', { name: 'Channel toolbar', exact: true });
    await dock.getByRole('button', { name: 'Notes — notes', exact: true }).click();
    await page.getByRole('button',{name:/^Open workspace:/}).first().click();
    const notes = modal('Notes workspace'); await notes.waitFor();
    const body = notes.getByLabel('Notes draft text', { exact: true }), originalDraft = await body.inputValue();
    const notesTrigger = notes.getByRole('button', { name: 'Open listening controls', exact: true });
    for (const provider of ['Cloud', 'Local']) {
      await notesTrigger.click(); await listening().waitFor();
      await listening().getByRole('button', { name: provider, exact: true }).click();
      await listening().getByLabel('Notes listening mode', { exact: true }).selectOption('automatic');
      const start = () => listening().getByRole('button', { name: 'Start listening', exact: true });
      await start().click(); const confirmation = modal('Enable Auto publish for Notes?');
      const sample = await auditConfirmation(confirmation, `notes-${provider.toLowerCase()}-cancel`);
      if (sample.cancel.receivesPointer) await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click(); else await page.keyboard.press('Escape');
      await confirmation.waitFor({ state: 'hidden' }); await restoredListening(notesTrigger, start, `Notes ${provider}`);
      assert.equal(await listening().getByLabel('Notes listening mode', { exact: true }).inputValue(), 'automatic');
      await page.keyboard.press('Escape'); await listening().waitFor({ state: 'hidden' });
      assert.equal(await notes.isVisible(), true, 'Second Escape closes only the Notes popover');
    }
    const cleanup = notes.getByRole('button', { name: 'More intelligent cleanup actions', exact: true }); await cleanup.click();
    const cleanupItem = page.getByRole('menuitem', { name: 'Make concise', exact: true }); await cleanupItem.waitFor();
    assert.equal((await hit(cleanupItem)).receivesPointer, true, 'Cleanup menu stays above the Notes editor');
    await page.keyboard.press('Escape'); await cleanupItem.waitFor({ state: 'hidden' });
    assert.equal(await notes.isVisible(), true); await until(() => focusIs(cleanup), 'Cleanup Escape restores its control');
    const appearance = notes.getByRole('button', { name: 'Slide appearance', exact: true });
    if (await appearance.getAttribute('aria-expanded') !== 'true') await appearance.click();
    const choose = notes.getByRole('button', { name: 'Choose image', exact: true }); await choose.click();
    const picker = modal('Choose a slide background'); await picker.waitFor(); await frame();
    assert.equal(await page.getByRole('dialog').count(), 1, 'Image picker alone is accessible over Notes after popup/menu use');
    assert.equal((await hit(picker.getByRole('button', { name: 'Close', exact: true }))).receivesPointer, true);
    await page.screenshot({ path: path.join(artifacts, 'notes-image-picker.png') });
    await page.keyboard.press('Escape'); await picker.waitFor({ state: 'hidden' }); await until(() => focusIs(choose), 'Picker restores Notes control');
    assert.equal(await body.inputValue(), originalDraft, 'Overlay handoffs preserve the private draft');
    checks.push('Notes modal → listening popup → confirmation restores cleanly; cleanup menu and image picker remain above Notes without losing text');
    await notes.getByRole('button', { name: 'Close', exact: true }).click(); await notes.waitFor({ state: 'hidden' });
    await dock.getByRole('button', { name: 'Open Production Studio', exact: true }).click();
    await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
    const inspector = page.getByRole('complementary', { name: 'Design inspector' });
    if (!await inspector.isVisible()) await page.getByRole('button', { name: 'Show inspector', exact: true }).click();
    await page.locator('.scene-card[data-scene-id="overlay_scene"]').click();
    await page.locator('.layer-row[data-layer-id="overlay_layer"]').click();
    const backgroundTrigger = inspector.getByRole('button', { name: 'Edit lyrics background', exact: true }); await backgroundTrigger.click();
    const background = page.locator('[data-slot="popover-content"].lyrics-background-popover'); await background.waitFor();
    await background.getByRole('button', { name: 'Image', exact: true }).click();
    const chooseMedia = () => background.getByRole('button', { name: 'Choose from Media', exact: true });
    const backgroundElement = await background.elementHandle();
    for (const action of ['cancel', 'choose']) {
      await chooseMedia().click(); const library = modal('Choose an image'); await library.waitFor(); await frame();
      assert.equal(await backgroundElement.evaluate(element => element.isConnected), true, 'Opening Media retains the original background popover');
      assert.equal(await background.getAttribute('data-state'), 'open', 'Background selection transaction remains open underneath its picker');
      assert.equal(await page.getByRole('dialog').count(), 1, 'Only the Media picker is accessible above the background popup');
      assert.equal((await paintHit(library.getByRole('button', { name: 'Close', exact: true }))).unobscured, true, 'Background popover cannot obscure the Media picker');
      await page.screenshot({ path: path.join(artifacts, `lyrics-background-picker-${action}.png`) });
      if (action === 'cancel') {
        await page.keyboard.press('Escape'); await library.waitFor({ state: 'hidden' });
        await until(() => focusIs(chooseMedia()), 'Picker cancellation returns to Choose from Media');
        assert.equal(await background.getByRole('button', { name: 'Image', exact: true }).getAttribute('aria-pressed'), 'true', 'Image choice survives modal cancellation');
      } else {
        await library.locator('.media-asset-button').filter({ hasText: 'overlay-fixture.png' }).click();
        await library.getByRole('button', { name: 'Use image', exact: true }).click(); await library.waitFor({ state: 'hidden' });
        await until(async () => (await json(await request.get(`${base}/api/studio`))).scenes.find(scene => scene.id === 'overlay_scene').layers[0].mediaBackground?.url === 'media/backgrounds/overlay-fixture.png', 'Picker selection saves to the intended Lyrics layer');
        assert.equal(await backgroundElement.evaluate(element => element.isConnected), true);
      }
    }
    await background.getByRole('button', { name: 'Close background settings', exact: true }).click(); await background.waitFor({ state: 'hidden' });
    checks.push('Lyrics background popover stays mounted beneath Media picker, preserves pending type on Cancel and applies an explicit selection to the intended layer');
  }
  assert.deepEqual(await json(await request.get(`${base}/api/content`)), contentBefore);
  const studioAfter = await json(await request.get(`${base}/api/studio`));
  assert.deepEqual(studioAfter.program, studioBefore.program); assert.deepEqual(studioAfter.outputs, studioBefore.outputs); assert.deepEqual(studioAfter.sources, studioBefore.sources);
  assert.deepEqual(await json(await request.get(`${base}/api/worship/channels/scripture`)), worshipBefore);
  assert.deepEqual(outputActions, []); assert.equal(await page.evaluate(() => window.__captureAttempts), 0); assert.deepEqual(errors, []);
  await fs.writeFile(path.join(artifacts, 'report.json'), JSON.stringify({ baseline, issues, observations, checks }, null, 2));
  if (!baseline) assert.deepEqual(issues, [], 'Every modal stays above its older popovers');
  console.log(JSON.stringify({ ok: issues.length === 0, baseline, issues, checks, artifacts }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
  await fs.writeFile(path.join(artifacts, 'failure.txt'), `${error.stack}\nIssues: ${JSON.stringify(issues)}\nObservations: ${JSON.stringify(observations)}\nErrors: ${errors.join('\n')}\n${logs}`);
  console.error(JSON.stringify({ ok: false, error: error.stack, issues, artifacts }, null, 2)); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) await new Promise(resolve => { server.once('exit', resolve); server.kill('SIGTERM'); setTimeout(() => { if (server.exitCode === null) server.kill('SIGKILL'); }, 6000).unref(); });
  await fs.rm(directory, { recursive: true, force: true });
}
