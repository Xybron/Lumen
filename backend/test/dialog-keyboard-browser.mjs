// Exercises modal focus, nested overlays and keyboard scope on a disposable
// offline station. Never connects to an operator station or starts live output.
// Run against a completed production build: node backend/test/dialog-keyboard-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { skipNotesMigration } from './station-notes.mjs';
import ffmpeg from 'ffmpeg-static';
import sharp from 'sharp';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-dialog-keyboard-data-');
await skipNotesMigration(directory);
const artifacts = await testTempDir('lumen-dialog-keyboard-report-');
const port = Number(process.env.LUMEN_DIALOG_KEYBOARD_TEST_PORT || 3521), base = `http://127.0.0.1:${port}`;
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
const checks = [], errors = [], outputActions = [], focusIssues = [], dismissalIssues = [];
let server, browser, page, logs = '', releaseRename;
async function until(operation, label, timeout = 15000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) {
    try { const value = await operation(); if (value) return value; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
async function json(response, status = 200) { assert.equal(response.status(), status, await response.text()); return response.json(); }
async function focusInside(dialog, label) {
  await until(() => dialog.evaluate(element => element.contains(document.activeElement)), `${label}: initial keyboard focus`);
  assert.equal(await dialog.getAttribute('aria-modal'), 'true', `${label}: modal semantics belong to the actual named dialog`);
  // Test both actual scope boundaries, including the dock when the dialog
  // hosts it. A handful of Tabs from initial focus alone misses broken traps.
  for (const end of ['first', 'last']) {
    const boundary = await dialog.evaluate((element, edge) => {
      const controls = [...element.querySelectorAll('button,input,select,textarea,a[href],[tabindex]')].filter(control => control.tabIndex >= 0 && !control.matches(':disabled') && !control.closest('[inert],[aria-hidden="true"]') && control.getClientRects().length && getComputedStyle(control).visibility !== 'hidden');
      const target = edge === 'first' ? controls[0] : controls.at(-1); target?.focus();
      return { target: target?.outerHTML, active: document.activeElement?.outerHTML };
    }, end);
    await page.keyboard.press(end === 'first' ? 'Shift+Tab' : 'Tab');
    if (!await dialog.evaluate(element => element.contains(document.activeElement))) {
      focusIssues.push(`${label}: focus escapes at the ${end} boundary ${JSON.stringify(boundary)}; active after key ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 1500))}`);
      // Continue auditing the remaining surfaces, then fail on the collected
      // issues below. Restoring focus here changes no application state.
      await dialog.focus();
    }
  }
  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    if (!await dialog.evaluate(element => element.contains(document.activeElement))) {
      focusIssues.push(`${label}: ${key} leaves the active dialog; focused ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 1500))}`);
      await dialog.focus();
    }
  }
  assert.equal(await page.getByRole('dialog').count(), 1, `${label}: only the active dialog is exposed`);
}
async function focused(locator, label) { await until(() => locator.evaluate(element => document.activeElement === element), label); }
async function escapeDialog(dialog, label, fallback = 'Close') {
  await page.keyboard.press('Escape');
  try { await dialog.waitFor({ state: 'hidden', timeout: 1500 }); }
  catch {
    dismissalIssues.push(`${label}: Escape did not dismiss the active dialog`);
    await dialog.getByRole('button', { name: fallback, exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  }
}
const activeDialog = name => page.getByRole('dialog', { name, exact: true });
const dock = () => page.getByRole('navigation', { name: 'Channel toolbar', exact: true });
// Each kind of channel has one button in the dock, which opens its current channel.
const channel = name => dock().getByRole('button', { name: `Open ${name}`, exact: true }).click();
const playback = () => page.evaluate(() => {
  const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('playback');
  return { index: store.index, playing: store.playing, blanked: store.blanked, mode: store.mode };
});

try {
  // Tiny locally generated source media makes library/editor checks real while
  // avoiding microphones, downloads, recordings and operator-owned media.
  const recordingId = 'rec_keyboard_fixture', recordingDir = path.join(directory, 'recordings', recordingId);
  await fs.mkdir(recordingDir, { recursive: true });
  const recordingFile = path.join(recordingDir, 'recording.webm');
  await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10', '-t', '2', '-an', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', recordingFile]);
  await fs.writeFile(path.join(recordingDir, 'recording.json'), JSON.stringify({ id: recordingId, name: 'Keyboard fixture recording', status: 'complete', createdAt: new Date().toISOString(), durationMs: 2000, bytes: (await fs.stat(recordingFile)).size, nextChunk: 1 }));
  await fs.mkdir(path.join(directory, 'media/backgrounds'), { recursive: true });
  await sharp({ create: { width: 160, height: 90, channels: 3, background: '#287c59' } }).png().toFile(path.join(directory, 'media/backgrounds/keyboard-fixture.png'));
  await fs.mkdir(path.join(directory, 'media/music'), { recursive: true });
  await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000', '-t', '0.3', '-c:a', 'pcm_s16le', path.join(directory, 'media/music/keyboard-music.wav')]);

  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', bytes => logs += bytes); server.stderr.on('data', bytes => logs += bytes);
  await until(async () => (await fetch(`${base}/api/workspace`, { signal: AbortSignal.timeout(1000) })).ok, 'isolated station startup');
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } }); context.setDefaultTimeout(12000);
  const request = context.request;
  await json(await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
  await json(await request.put(`${base}/api/content`, { data: {
    version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off', queue: ['media/music/keyboard-music.wav'] },
    channels: ['presentation', 'notes', 'scripture', 'lyrics'].map(kind => ({ id: kind, name: kind[0].toUpperCase() + kind.slice(1), kind, playlistId: `p_${kind}`, defaultMode: 'manual' })),
    playlists: [
      { id: 'p_presentation', name: 'Presentation', items: [{ id: 'welcome', type: 'text', title: 'Opening welcome', body: 'Published welcome stays unchanged.', durationMs: 120000 }, { id: 'closing', type: 'text', title: 'Closing message', body: 'Second keyboard fixture slide.', durationMs: 120000 }] },
      { id: 'p_notes', name: 'Notes', items: [{ id: 'note', type: 'notes', title: 'Saved message', body: 'Published note stays unchanged.', durationMs: 120000, layout: 'key-points' }] },
      { id: 'p_scripture', name: 'Scripture', items: [] }, { id: 'p_lyrics', name: 'Lyrics', items: [] },
    ], sources: [], destinations: [], routes: [], program: { programSourceId: null, previewSourceId: null },
  } }));
  await json(await request.post(`${base}/api/worship/versions/import`, { data: {
    version: { id: 'KEYS', name: 'Offline keyboard fixture', attribution: 'Synthetic test verses' },
    verses: [15, 16, 17].map(verse => ({ book: 43, chapter: 3, verse, text: `Local synthetic verse ${verse}.` })),
  } }));
  const worship = async () => json(await request.get(`${base}/api/worship/channels/scripture`));
  await json(await request.post(`${base}/api/worship/channels/scripture/command`, { data: { revision: (await worship()).revision, command: { type: 'take', selection: { kind: 'scripture', versionId: 'KEYS', book: 43, chapter: 3, verse: 16 } } } }));
  const contentBefore = await json(await request.get(`${base}/api/content`));
  const programBefore = (await json(await request.get(`${base}/api/studio`))).program;
  const worshipBefore = await worship();
  await context.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) { await route.abort(); return; }
    if (url.pathname.startsWith('/api/connectivity')) { await route.fulfill({ json: { state: 'offline', checking: false, checkedAt: new Date().toISOString() } }); return; }
    await route.continue();
  });
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.method() === 'POST' && /\/(?:listening|engine\/start|recording\/start|broadcast\/start|command)$/.test(new URL(request.url()).pathname)) outputActions.push(`${new URL(request.url()).pathname} ${request.postData() || ''}`); });
  await page.goto(base); await channel('Presentation');

  const shortcutsTrigger = page.getByRole('button', { name: 'Keyboard shortcuts', exact: true });
  await shortcutsTrigger.focus(); await page.keyboard.press('Enter');
  const shortcuts = activeDialog('Keyboard shortcuts'); await shortcuts.waitFor(); await focusInside(shortcuts, 'Keyboard shortcuts');
  const playbackBefore = await playback();
  await shortcuts.focus();
  for (const key of ['Space', 'ArrowRight', 'b', 'Digit2', 'm']) await page.keyboard.press(key);
  assert.deepEqual(await playback(), playbackBefore, 'A modal never leaks transport keys to the presentation');
  await escapeDialog(shortcuts, 'Keyboard shortcuts'); await focused(shortcutsTrigger, 'Escape returns to the manually wired shortcut trigger');
  await page.locator('body').evaluate(element => {
    element.tabIndex = -1; element.focus();
    element.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', repeat: true, bubbles: true, cancelable: true }));
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', isComposing: true, bubbles: true, cancelable: true }));
  });
  assert.deepEqual(await playback(), playbackBefore, 'Held-key repeats and IME input do not toggle presentation playback or blanking');
  await shortcutsTrigger.click(); await shortcuts.waitFor();
  await dock().getByRole('button', { name: 'Collapse toolbar', exact: true }).focus();
  await escapeDialog(shortcuts, 'Keyboard shortcuts from dock focus'); await focused(shortcutsTrigger, 'Dock Escape restores the dialog trigger');
  checks.push('Shared dialogs have accessible names, contain Tab/Shift+Tab, isolate transport keys and restore their manual trigger after Escape');

  await channel('Notes'); await page.getByRole('button',{name:/^Open workspace:/}).first().click();
  const notes = activeDialog('Notes workspace'); await notes.waitFor();
  const draft = notes.getByLabel('Notes draft text', { exact: true }), draftBefore = await draft.inputValue();
  const addChannel = dock().getByRole('button', { name: 'Add channel', exact: true });
  // Scripture and Notes are single channels, so the Add channel menu offers the other kinds.
  await addChannel.click(); await page.getByRole('menuitem', { name: 'Lyrics', exact: true }).waitFor();
  await page.keyboard.press('Escape'); await page.getByRole('menuitem', { name: 'Lyrics', exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await notes.isVisible(), true, 'First Escape dismisses only a nested dock menu'); await focused(addChannel, 'Menu Escape restores its dock trigger');
  await dock().getByRole('button', { name: 'Open Multiview', exact: true }).click();
  const multiview = page.getByRole('region', { name: 'Floating Multiview', exact: true }); await multiview.waitFor();
  await focusInside(notes, 'Notes with floating Multiview');
  await multiview.getByRole('button', { name: 'Collapse Multiview', exact: true }).click(); await multiview.waitFor({ state: 'hidden' });
  const appearance = notes.getByRole('button', { name: 'Slide appearance', exact: true });
  if (await appearance.getAttribute('aria-expanded') !== 'true') await appearance.click();
  const chooseImage = notes.getByRole('button', { name: 'Choose image', exact: true }); await chooseImage.click();
  const picker = activeDialog('Choose a slide background'); await picker.waitFor(); await focusInside(picker, 'Nested image picker');
  await escapeDialog(picker, 'Nested image picker'); await focused(chooseImage, 'Nested picker returns to parent control');
  assert.equal(await draft.inputValue(), draftBefore, 'Nested overlay interaction preserves the private Notes draft');
  await notes.getByRole('button', { name: 'Close', exact: true }).click(); await notes.waitFor({ state: 'hidden' });
  checks.push('Nested Notes picker and dock menu close in order, expose only the active dialog and preserve private text');

  await channel('Presentation'); await page.setViewportSize({ width: 390, height: 844 });
  const more = page.getByRole('button', { name: 'More actions', exact: true }).first();
  await more.click(); const sheet = activeDialog('Opening welcome'); await sheet.waitFor(); await focusInside(sheet, 'Mobile slide actions');
  await escapeDialog(sheet, 'Mobile slide actions'); await focused(more, 'Mobile actions return focus');
  await more.click(); await sheet.getByRole('button', { name: 'Edit', exact: true }).click();
  const edit = activeDialog('Edit slide'); await edit.waitFor(); await focusInside(edit, 'Sheet to Edit handoff');
  await edit.getByRole('button', { name: 'Cancel', exact: true }).click(); await edit.waitFor({ state: 'hidden' }); await focused(more, 'Edit returns to the mobile card trigger');
  await more.click(); await sheet.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = activeDialog('Preview: Opening welcome'); await preview.waitFor();
  await focused(preview.getByRole('button', { name: 'Close preview', exact: true }), 'Mobile Preview starts at the explicit close control');
  await focusInside(preview, 'Mobile Preview');
  await page.screenshot({ path: path.join(artifacts, 'mobile-preview-open.png') });
  const previewBounds = await preview.locator('[data-slot="dialog-content"]').boundingBox();
  assert(previewBounds && Math.abs(previewBounds.x) <= 1 && Math.abs(previewBounds.y) <= 1 && previewBounds.width >= 389 && previewBounds.height >= 843,
    `Mobile Preview remains fullscreen after migrating to the shared dialog: ${JSON.stringify(previewBounds)}`);
  await escapeDialog(preview, 'Mobile Preview', 'Close preview'); await focused(more, 'Preview returns to the mobile card trigger');
  for (const name of ['Playlists', 'Up next']) {
    const trigger = page.getByRole('button', { name: new RegExp(`^${name}$`, 'i') }); await trigger.click();
    const rail = activeDialog(name); await rail.waitFor(); await focusInside(rail, `Mobile ${name}`);
    await page.screenshot({ path: path.join(artifacts, `mobile-${name.toLowerCase().replaceAll(' ', '-')}-open.png`) });
    await escapeDialog(rail, `Mobile ${name}`, name === 'Playlists' ? 'Close playlists' : 'Close upcoming slides'); await focused(trigger, `Mobile ${name} returns focus`);
  }
  await page.screenshot({ path: path.join(artifacts, 'mobile-after-dialogs.png') });
  checks.push('Mobile actions, Edit, Preview, Playlists and Up next use named focus scopes and restore the card or rail trigger');

  await page.setViewportSize({ width: 1512, height: 982 });
  await dock().getByRole('link', { name: 'Open Media library', exact: true }).click();
  const mediaSearch = page.getByRole('searchbox', { name: 'Search media', exact: true }); await mediaSearch.waitFor();
  await mediaSearch.evaluate(element => { window.__backgroundSearchFocuses = 0; element.addEventListener('focus', () => window.__backgroundSearchFocuses++); });
  const account = dock().getByRole('button', { name: /^Account menu for / }); await account.click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).waitFor();
  await page.keyboard.press('Control+k'); await page.keyboard.press('Meta+k');
  assert.equal(await page.evaluate(() => window.__backgroundSearchFocuses), 0, 'Search shortcuts do not steal focus from a menu');
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  const accountDialog = activeDialog('Sign out?'); await accountDialog.waitFor(); await focusInside(accountDialog, 'Sign out from menu');
  const cancelSignOut = accountDialog.getByRole('button', { name: 'Cancel', exact: true }); await cancelSignOut.focus();
  await page.keyboard.press('Control+k'); await page.keyboard.press('Meta+k');
  assert.equal(await page.evaluate(() => window.__backgroundSearchFocuses), 0, 'Search shortcuts never attempt background focus inside another dialog');
  await focused(cancelSignOut, 'Search shortcut preserves unrelated dialog control focus');
  await escapeDialog(accountDialog, 'Sign out from menu', 'Cancel'); await focused(account, 'A menu-opened dialog returns to the stable Account trigger');
  checks.push('Media search shortcuts respect menus and unrelated dialogs; menu-opened dialogs restore the stable menu trigger');

  await page.locator('.media-asset-button').filter({ hasText: 'keyboard-fixture' }).click();
  const renameTrigger = page.getByTestId('media-inspector').getByRole('button', { name: 'Rename', exact: true }); await renameTrigger.click();
  const rename = activeDialog('Rename image'); await rename.waitFor(); const displayName = rename.getByLabel('Display name', { exact: true });
  await focused(displayName, 'Rename initial focus');
  await page.keyboard.press('Control+k'); await page.keyboard.press('Meta+k');
  await focused(displayName, 'Search shortcuts preserve the active dialog input');
  await displayName.fill('Keyboard fixture renamed');
  let renameStarted = false;
  const pendingRename = new Promise(resolve => releaseRename = resolve);
  await page.route('**/api/media-library/*', async route => {
    if (route.request().method() !== 'PATCH') { await route.continue(); return; }
    renameStarted = true; await pendingRename; await route.fulfill({ status: 503, json: { error: 'Fixture rename failed; keep the entered name.' } });
  });
  await rename.getByRole('button', { name: 'Save name', exact: true }).click(); await until(() => renameStarted, 'held rename request');
  await page.keyboard.press('Escape'); await page.mouse.click(4, 4);
  assert.equal(await rename.isVisible(), true, 'Pending rename cannot disappear through Escape or outside click');
  assert.equal(await rename.getByRole('button', { name: 'Close', exact: true }).count(), 0, 'Pending rename exposes no misleading close action');
  releaseRename(); await rename.getByRole('alert').filter({ hasText: 'Fixture rename failed' }).waitFor();
  assert.equal(await displayName.inputValue(), 'Keyboard fixture renamed', 'Failed rename retains entered text');
  await rename.getByRole('button', { name: 'Cancel', exact: true }).click(); await rename.waitFor({ state: 'hidden' }); await focused(renameTrigger, 'Rename Cancel restores inspector trigger');
  checks.push('Pending Media rename stays open and reports failure with the entered name intact');

  await page.goto(`${base}/?music=${encodeURIComponent('media/music/keyboard-music.wav')}`);
  const musicQueue = activeDialog('Music queue'); await musicQueue.waitFor(); await focusInside(musicQueue, 'Music queue');
  await escapeDialog(musicQueue, 'Music queue');
  checks.push('Music queue shares named modal focus boundaries without starting music');

  await channel('Scripture'); await page.getByRole('heading', { name: 'Find a passage', exact: true }).waitFor();
  await page.locator('body').evaluate(element => { element.tabIndex = -1; element.focus(); });
  for (const key of ['Control+ArrowRight', 'Alt+ArrowLeft', 'Meta+ArrowRight', 'Shift+ArrowLeft']) await page.keyboard.press(key);
  assert.deepEqual(await worship(), worshipBefore, 'Modified navigation keys cannot change the live scripture passage');
  checks.push('Modified scripture navigation leaves the live passage unchanged');

  await page.goto(`${base}/recordings`); await page.getByTestId('recording-library').waitFor();
  for (const [triggerName, title] of [['New project', 'Start a project'], ['Storage', 'Recording storage']]) {
    const trigger = page.getByRole('button', { name: triggerName, exact: true }); await trigger.click();
    const dialog = activeDialog(title); await dialog.waitFor(); await focusInside(dialog, title);
    const panel = await dialog.locator('[data-slot="dialog-content"]').boundingBox();
    assert(panel && panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= 1513 && panel.y + panel.height <= 983, `${title}: migrated panel remains within the viewport`);
    await page.screenshot({ path: path.join(artifacts, `recordings-${triggerName.toLowerCase().replaceAll(' ', '-')}-open.png`) });
    await escapeDialog(dialog, title, triggerName === 'New project' ? 'Close recording picker' : 'Close storage details'); await focused(trigger, `${title} returns focus`);
  }
  await page.goto(`${base}/recordings/${recordingId}/editor`); await page.getByTestId('clip-editor').waitFor();
  const mediaTool = page.getByRole('navigation', { name: 'Editor tools', exact: true }).getByRole('button', { name: 'Media', exact: true });
  if (await mediaTool.getAttribute('aria-pressed') !== 'true') await mediaTool.click();
  const importButton = page.locator('.nle-bin').getByRole('button', { name: 'Import', exact: true }); await importButton.waitFor(); await importButton.focus();
  const fileChooser = page.waitForEvent('filechooser'); await page.keyboard.press('Space'); await fileChooser;
  assert.equal(await page.getByRole('button', { name: 'Play preview', exact: true }).isVisible(), true, 'Space on a native import button does not start preview');
  assert.equal(await page.getByRole('button', { name: 'Pause preview', exact: true }).count(), 0);
  const timelineItems = await page.locator('.nle-timeline-item').count();
  assert(timelineItems > 0, 'Generated recording populates a real editable timeline');
  await page.locator('.nle-timeline-item').first().click();
  assert.equal(await page.getByRole('button', { name: 'Delete selected clip', exact: true }).isEnabled(), true, 'An editable clip is selected before testing menu isolation');
  await page.getByRole('button', { name: /^Account menu for / }).click(); await page.getByRole('menuitem', { name: 'Sign out', exact: true }).waitFor();
  await page.keyboard.press('Delete'); await page.keyboard.press('Control+d'); await page.keyboard.press('Meta+d');
  assert.equal(await page.locator('.nle-timeline-item').count(), timelineItems, 'An open menu blocks timeline delete and duplicate shortcuts');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: path.join(artifacts, 'editor-keyboard.png') });
  checks.push('Recording dialogs restore focus; clip editor preserves native Space activation and blocks editing shortcuts under menus');

  assert.deepEqual(await json(await request.get(`${base}/api/content`)), contentBefore, 'All published presentation/Notes content remains unchanged');
  assert.deepEqual((await json(await request.get(`${base}/api/studio`))).program, programBefore, 'Program remains unchanged');
  assert.deepEqual(await worship(), worshipBefore, 'Live scripture remains unchanged');
  assert.deepEqual(outputActions, [], 'No dialog or keyboard interaction issues a live command, starts listening, recording, broadcast or engine');
  assert.deepEqual(errors, [], 'No uncaught browser errors');
  assert.deepEqual(focusIssues, [], 'No keyboard focus escapes at modal boundaries');
  assert.deepEqual(dismissalIssues, [], 'Escape dismisses each active dialog');
  console.log(JSON.stringify({ ok: true, checks, artifacts }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
  await fs.writeFile(path.join(artifacts, 'failure.txt'), `${error.stack}\n\nFocus issues:\n${focusIssues.join('\n')}\n\nDismissal issues:\n${dismissalIssues.join('\n')}\n\nBrowser errors:\n${errors.join('\n')}\n\nServer:\n${logs}`);
  console.error(JSON.stringify({ ok: false, error: error.stack, checks, artifacts }, null, 2)); process.exitCode = 1;
} finally {
  releaseRename?.(); await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) await new Promise(resolve => { server.once('exit', resolve); server.kill('SIGTERM'); setTimeout(() => { if (server.exitCode === null) server.kill('SIGKILL'); }, 6000).unref(); });
  await fs.rm(directory, { recursive: true, force: true });
}
