// Unified settings acceptance on a disposable, offline-simulated station.
// No operator data, physical device, cloud account, output or stream is used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { skipNotesMigration } from './station-notes.mjs';
import sharp from 'sharp';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-settings-browser-station-');
await skipNotesMigration(directory);
const artifacts = await testTempDir('lumen-settings-browser-report-');
const port = await new Promise((resolve, reject) => {
  const probe = net.createServer(); probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); });
});
const base = `http://127.0.0.1:${port}`;
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|VPS_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(key)));
let server, browser, page, logs = '';
const checks = [], errors = [], external = [], mutations = [], reads = [];
const digest = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
async function until(fn, label, timeout = 15000) {
  const deadline = Date.now() + timeout; let last;
  while (Date.now() < deadline) { try { if (await fn()) return; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 60)); }
  throw Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
async function json(response) { assert.ok(response.ok(), `${response.status()} ${await response.text()}`); return response.json(); }
async function start() {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const pipe of [server.stdout, server.stderr]) pipe.on('data', data => { logs = (logs + data).slice(-30000); });
  await until(async () => (await fetch(base + '/api/workspace')).ok, 'station starts', 30000);
}
async function stop() { if (server && server.exitCode === null && server.signalCode === null) { const exited = once(server, 'exit'); server.kill('SIGTERM'); await exited; } }
async function configureContext(context) {
  context.setDefaultTimeout(12000);
  await context.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) { external.push(url.origin); await route.abort(); return; }
    if (url.pathname.startsWith('/api/connectivity')) { await route.fulfill({ json: { state: 'offline', checkedAt: new Date().toISOString(), checking: false } }); return; }
    await route.continue();
  });
  context.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (request.method() === 'GET') reads.push(pathname);
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method())) mutations.push({ method: request.method(), pathname });
  });
  context.on('page', target => target.on('pageerror', error => errors.push(error.message)));
}
async function section(id, target = page) {
  const mobileSection = target.getByLabel('Settings section', { exact: true });
  if (await mobileSection.isVisible()) await mobileSection.selectOption(id);
  else await target.locator(`[data-settings-section="${id}"]`).click();
  await until(async () => new URL(target.url()).searchParams.get('section') === id, 'settings section ' + id);
}
async function noOverflow(target, label) {
  const layout = await target.locator('.settings-layout').evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth, viewport: innerWidth, right: el.getBoundingClientRect().right }));
  assert(layout.scroll <= layout.width + 1 && layout.right <= layout.viewport + 1, `${label}: ${JSON.stringify(layout)}`);
}
async function resize(width, height) {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))));
}

try {
  await start();
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await configureContext(context);
  const request = context.request;
  await json(await request.post(base + '/api/auth/login', { data: { username: 'admin', password: 'admin' } }));
  await json(await request.put(base + '/api/content', { data: { version: 2, updatedAt: new Date().toISOString(), settings: {}, music: { mode: 'off' },
    channels: [{ id: 'scripture', name: 'Scripture', kind: 'scripture', playlistId: 'scripture-deck', defaultMode: 'manual' }, { id: 'notes', name: 'Notes', kind: 'notes', playlistId: 'notes-deck', defaultMode: 'manual' }],
    playlists: [{ id: 'scripture-deck', name: 'Scripture', items: [] }, { id: 'notes-deck', name: 'Notes', items: [{ id: 'service-note', type: 'notes', title: 'Existing service note', body: 'The original published note stays intact.', layout: 'statement' }] }] } }));
  const noteUrl = base + '/api/notes/channels/notes/items/service-note';
  const initialNote = await json(await request.get(noteUrl));
  const privateNote = await json(await request.put(noteUrl, { data: { revision: initialNote.revision, draft: { ...initialNote.draft, body: 'Private draft must survive settings and account changes.' } } }));
  const picture = await sharp({ create: { width: 80, height: 60, channels: 4, background: '#ddfb73' } }).png().toBuffer();
  const asset = await json(await request.post(base + '/api/media/backgrounds', { multipart: { file: { name: 'Existing settings fixture.png', mimeType: 'image/png', buffer: picture } } }));
  const operator = (await json(await request.post(base + '/api/users', { data: { username: 'settings-operator', displayName: 'Settings Operator', password: 'fixture-password-2026', isAdmin: false } }))).user;
  await json(await request.post(base + `/api/users/${operator.id}/grants`, { data: { channelId: 'scripture', role: 'viewer' } }));
  const before = { workspace: await fs.readFile(path.join(directory, 'workspace.json')), content: digest(await json(await request.get(base + '/api/content'))), studio: await json(await request.get(base + '/api/studio')), note: digest(privateNote), media: digest(await (await request.get(new URL(asset.path, base).href)).body()) };

  page = await context.newPage(); await page.goto(base + '/settings');
  await page.getByRole('heading', { name: 'Workspace overview', exact: true }).waitFor();
  await until(async () => await page.locator('[name="churchName"]').inputValue() === 'Church workspace', 'workspace defaults');
  assert.equal(reads.filter(value => value === '/api/team/config').length, 0, 'Local settings do not initialize the optional cloud account');
  await page.getByRole('button', { name: 'Account menu for Administrator', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await page.getByRole('heading', { name: 'Workspace overview', exact: true }).waitFor();
  await page.locator('[name="churchName"]').fill('Offline Church'); await page.locator('[name="churchLocation"]').fill('Accra');
  const logoInput=page.getByLabel('Church logo image',{exact:true});
  const brandPreview=page.getByRole('region',{name:'Notes branding preview',exact:true});
  const readyPreview=()=>until(async()=>await brandPreview.locator('.recap-stage').getAttribute('data-preview-state')==='ready','branding preview ready');
  await readyPreview();
  await logoInput.setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('not an image')});
  await page.getByText('This image could not be opened. Choose another logo.',{exact:true}).waitFor();
  const beforeLogoWrites=mutations.length;
  await logoInput.setInputFiles({name:'church.png',mimeType:'image/png',buffer:picture});
  await page.getByRole('button',{name:'Replace church logo',exact:true}).locator('img').waitFor();
  await readyPreview();
  const logoDraft=await page.locator('.settings-logo-drop img').getAttribute('src');
  assert.equal(mutations.length,beforeLogoWrites,'Choosing a logo only updates the unsaved draft');
  for(const format of ['PDF','Images']){
    await brandPreview.getByRole('button',{name:format,exact:true}).click();await readyPreview();
    const frame=page.frameLocator('.settings-brand-preview iframe[title="Designed recap preview"]');
    assert.equal(await frame.locator('.sheet').first().locator('.logo').getAttribute('src'),logoDraft);
    assert(await frame.locator('.sheet').first().locator('.credit-mark path').count());
  }
  await page.screenshot({path:path.join(artifacts,'church-branding-preview.png'),fullPage:true});
  const workspaceForm = page.locator('[aria-labelledby="settings-overview-title"] form');
  const beforeSaveBounds = await workspaceForm.boundingBox();
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  const workspaceToast = page.locator('[data-sonner-toast][data-type="success"]').filter({ hasText: 'Workspace saved' });
  await workspaceToast.getByText('Workspace saved', { exact: true }).waitFor();
  await workspaceToast.getByText('Church details are up to date on this station.', { exact: true }).waitFor();
  assert.equal(await workspaceToast.count(), 1, 'A save produces one confirmation');
  assert.equal(await page.locator('.settings-save-message').count(), 0, 'Success does not leave a permanent message in the settings form');
  const afterSaveBounds = await workspaceForm.boundingBox();
  assert(Math.abs(afterSaveBounds.y - beforeSaveBounds.y) <= 1 && Math.abs(afterSaveBounds.height - beforeSaveBounds.height) <= 1, 'Save feedback does not move or resize the form');
  await until(async () => await workspaceToast.evaluate(el => Number(getComputedStyle(el).opacity) > .99 && el.getBoundingClientRect().y >= 68), 'workspace confirmation finishes entering');
  const toastBounds = await workspaceToast.boundingBox(), closeBounds = await workspaceToast.locator('[data-close-button]').boundingBox();
  assert(closeBounds && closeBounds.x >= toastBounds.x && closeBounds.y >= toastBounds.y && closeBounds.x + closeBounds.width <= toastBounds.x + toastBounds.width && closeBounds.y + closeBounds.height <= toastBounds.y + toastBounds.height, 'The dismiss control stays inside the confirmation');
  const saveBounds = await page.getByRole('button', { name: 'Save changes', exact: true }).boundingBox();
  assert(toastBounds.x + toastBounds.width <= saveBounds.x || saveBounds.x + saveBounds.width <= toastBounds.x || toastBounds.y + toastBounds.height <= saveBounds.y || saveBounds.y + saveBounds.height <= toastBounds.y, 'Confirmation does not cover the save action');
  await page.screenshot({ path: path.join(artifacts, 'workspace-saved-desktop.png'), fullPage: true });
  await page.mouse.move(0, 0);
  await workspaceToast.waitFor({ state: 'hidden' });
  const savedWorkspace = await json(await request.get(base + '/api/settings/workspace'));
  await page.reload(); await until(async () => await page.locator('[name="churchName"]').inputValue() === 'Offline Church', 'saved details after reload');
  assert(savedWorkspace.workspace.logo.startsWith('data:image/png;base64,'));
  assert.equal(await page.locator('.settings-logo-drop img').getAttribute('src'),savedWorkspace.workspace.logo);
  await page.getByRole('button',{name:'Remove logo',exact:true}).click();
  assert.equal(await page.locator('.settings-logo-drop img').count(),0);
  await workspaceForm.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await page.locator('.settings-logo-drop img').getAttribute('src'),savedWorkspace.workspace.logo,'Cancel restores the saved logo');
  const dropped=await page.evaluateHandle(bytes=>{const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(bytes)],'dropped-church.png',{type:'image/png'}));return transfer;},[...picture]);
  await page.locator('.settings-logo-drop').dispatchEvent('drop',{dataTransfer:dropped});await dropped.dispose();
  await until(()=>page.locator('.settings-logo-field').getAttribute('aria-busy').then(value=>value==='false'),'drop finishes');
  assert.equal(await page.locator('.settings-logo-drop img').getAttribute('src'),logoDraft,'Drop follows the same image normalization');
  checks.push('Church logo validates uploads, previews both export formats, saves offline, survives reload, supports drop and restores on Cancel');
  checks.push('Offline settings open through the account menu, save locally, reload, and do not initialize cloud preparation');

  await page.locator('[name="churchName"]').fill('Unsaved operator draft');
  await json(await request.patch(base + '/api/settings/workspace', { data: { revision: savedWorkspace.workspace.revision, name: 'Updated by another administrator', location: 'Kumasi' } }));
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page.getByRole('button', { name: 'Reload latest settings', exact: true }).waitFor();
  assert.equal(await page.locator('[name="churchName"]').inputValue(), 'Unsaved operator draft', 'A revision conflict preserves the draft');
  await page.getByRole('button', { name: 'Reload latest settings', exact: true }).click();
  await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
  assert.equal(await page.locator('[name="churchName"]').inputValue(), 'Unsaved operator draft');
  await page.getByRole('button', { name: 'Reload latest settings', exact: true }).click();
  await page.getByRole('button', { name: 'Reload settings', exact: true }).click();
  await until(async () => await page.locator('[name="churchName"]').inputValue() === 'Updated by another administrator', 'explicit conflict reload');
  checks.push('Concurrent administrator edits preserve the draft and require explicit confirmation before replacement');

  assert.equal(await page.getByText('People & access', { exact: true }).count(), 0);
  assert.equal(await page.getByText('Shared preparation', { exact: true }).count(), 0);
  checks.push('Single-station settings omit team management and shared preparation');

  for (const width of [1440, 390, 320]) {
    await resize(width, 1000);
    if (width <= 390) {
      const mobileSection = page.getByLabel('Settings section', { exact: true });
      assert.equal(await mobileSection.evaluate(el => el.tagName), 'SELECT');
      const dimensions = await mobileSection.evaluate(el => ({ paddingRight: parseFloat(getComputedStyle(el).paddingRight), height: el.getBoundingClientRect().height }));
      assert(dimensions.paddingRight >= 36 && dimensions.height >= 36, 'Mobile section select leaves room for its label and chevron: ' + JSON.stringify(dimensions));
      await mobileSection.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
      assert(await mobileSection.evaluate(el => document.activeElement === el && el.matches(':focus-visible')), 'Mobile settings navigation is reachable with a visible keyboard focus');
    }
    for (const id of ['overview', 'license', 'offline', 'data', 'account']) {
      await section(id); await noOverflow(page, `${id} at ${width}px`);
      const activeSection = page.locator('.settings-main > section:visible');
      await activeSection.getByRole('heading', { level: 1 }).scrollIntoViewIfNeeded();
      if (width !== 320) await page.screenshot({ path: path.join(artifacts, `${id}-${width === 1440 ? 'desktop' : 'phone'}.png`), fullPage: true });
      if (width === 320) {
        const lastControl = activeSection.locator('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled)').last();
        if (await lastControl.count()) {
          await lastControl.scrollIntoViewIfNeeded();
          const bounds = await lastControl.boundingBox();
          assert(bounds && bounds.y >= -1 && bounds.y + bounds.height <= 1001, `${id}: final control remains reachable on a small phone`);
        }
      }
    }
    if (width === 390) {
      const displayName = page.getByLabel('Account display name', { exact: true });
      const originalName = await displayName.inputValue(), beforeCancel = mutations.length;
      await displayName.fill('Unsaved mobile profile');
      const mobileSection = page.getByLabel('Settings section', { exact: true });
      await mobileSection.selectOption('overview');
      const discard = page.getByRole('dialog', { name: 'Discard account changes?', exact: true });
      await discard.getByRole('button', { name: 'Cancel', exact: true }).click();
      await discard.waitFor({ state: 'hidden' });
      await until(async () => await mobileSection.inputValue() === 'account', 'cancelled navigation restores the account picker');
      assert.equal(new URL(page.url()).searchParams.get('section'), 'account');
      assert.equal(await displayName.inputValue(), 'Unsaved mobile profile', 'Cancelled navigation preserves the account draft');
      await page.locator('.account-profile-section').first().getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.equal(await displayName.inputValue(), originalName, 'Profile Cancel restores the saved display name');
      assert.equal(mutations.length, beforeCancel, 'Cancelling account navigation and its draft never writes account data');
      checks.push('Mobile section picker stays on the account and preserves the draft when leaving is cancelled');
    }
  }
  await resize(1440, 1000);
  await section('data');
  const beforeDefaultsCancel = mutations.length;
  await page.getByRole('button', { name: 'Edit defaults', exact: true }).click();
  const defaults = page.getByRole('dialog', { name: 'Presentation defaults', exact: true });
  const duration = defaults.getByLabel('Default duration (s)', { exact: true });
  const originalDuration = await duration.inputValue();
  const font = defaults.getByLabel('Font family', { exact: true });
  assert.equal(await font.evaluate(el => el.tagName), 'SELECT');
  assert(await font.evaluate(el => parseFloat(getComputedStyle(el).paddingRight) >= 36), 'Presentation font select leaves clear chevron spacing');
  await duration.fill('99');
  await page.screenshot({ path: path.join(artifacts, 'defaults-desktop.png') });
  await resize(390, 844);
  const defaultsCard = defaults.locator('.presentation-defaults-dialog');
  const defaultsBounds = await defaultsCard.evaluate(el => { const rect = el.getBoundingClientRect(), style = getComputedStyle(el); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, cssWidth: style.width, minWidth: style.minWidth, maxWidth: style.maxWidth, transform: style.transform, viewport: innerWidth }; });
  assert(defaultsBounds.x >= 0 && defaultsBounds.x + defaultsBounds.width <= 391, 'Presentation defaults fit phone: ' + JSON.stringify(defaultsBounds));
  assert(await defaultsCard.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Presentation defaults have no horizontal overflow');
  await page.screenshot({ path: path.join(artifacts, 'defaults-phone.png') });
  await defaults.getByRole('button', { name: 'Cancel', exact: true }).click();
  await defaults.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Edit defaults', exact: true }).click();
  assert.equal(await duration.inputValue(), originalDuration, 'Cancel discards presentation defaults draft');
  await defaults.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(mutations.length, beforeDefaultsCancel, 'Cancel never writes presentation defaults');
  await resize(1440, 1000);
  checks.push('Presentation defaults use a spaced native font select, fit desktop and phone, and discard canceled edits without writing production settings');
  await section('offline'); await page.getByRole('heading', { name: 'Offline readiness', exact: true }).waitFor();
  await page.screenshot({ path: path.join(artifacts, 'offline-readiness.png'), fullPage: true });
  assert.equal(reads.filter(value => value === '/api/team/config').length, 0, 'All local settings sections stay independent of cloud initialization');
  await page.goto(base + '/team'); await page.waitForURL('**/settings');
  await page.getByRole('heading', { name: 'Workspace overview', exact: true }).waitFor();
  await section('overview'); assert.equal(await page.locator('[name="churchName"]').inputValue(), 'Updated by another administrator');
  checks.push('Local settings fit desktop and phone sizes; old team links return to Settings');

  const operatorContext = await browser.newContext({ viewport: { width: 1280, height: 900 } }); await configureContext(operatorContext);
  await json(await operatorContext.request.post(base + '/api/auth/login', { data: { username: 'settings-operator', password: 'fixture-password-2026' } }));
  const operatorPage = await operatorContext.newPage(); await operatorPage.goto(base + '/settings');
  await operatorPage.getByRole('heading', { name: 'Workspace overview', exact: true }).waitFor();
  await until(async () => await operatorPage.locator('[name="churchName"]').inputValue() === 'Updated by another administrator', 'operator reads same workspace');
  assert(await operatorPage.locator('[name="churchName"]').isDisabled());
  assert(await operatorPage.getByRole('button',{name:'Replace church logo',exact:true}).isDisabled());
  assert(await operatorPage.getByRole('button',{name:'Remove logo',exact:true}).isDisabled());
  assert.equal(await operatorPage.getByRole('button', { name: 'Save changes', exact: true }).count(), 0);
  const operatorLicense = await json(await operatorContext.request.get(base + '/api/settings/workspace'));
  assert.deepEqual(operatorLicense.license, savedWorkspace.license, 'Both individual accounts share the church license record');
  await section('account', operatorPage);
  await operatorPage.getByLabel('Account display name', { exact: true }).fill('Named Scripture Operator');
  await operatorPage.getByRole('button', { name: 'Save profile', exact: true }).click();
  const profileToast = operatorPage.locator('[data-sonner-toast][data-type="success"]').filter({ hasText: 'Profile saved' });
  await profileToast.getByText('Profile saved', { exact: true }).waitFor();
  assert.equal(await operatorPage.getByText('Profile saved on this station.', { exact: true }).count(), 0, 'Profile success uses transient feedback');
  await operatorPage.getByRole('button', { name: 'Account menu for Named Scripture Operator', exact: true }).waitFor();
  await operatorPage.getByLabel('Current account password', { exact: true }).fill('incorrect-password');
  await operatorPage.getByLabel('New account password', { exact: true }).fill('replacement-fixture-password');
  await operatorPage.getByLabel('Confirm new account password', { exact: true }).fill('replacement-fixture-password');
  await operatorPage.getByRole('button', { name: 'Change password', exact: true }).click();
  await operatorPage.getByText('Your current password is incorrect.', { exact: true }).waitFor();
  const operatorIdentity = await json(await operatorContext.request.get(base + '/api/auth/me'));
  assert.equal(operatorIdentity.user.isAdmin, false); assert.equal(operatorIdentity.user.displayName, 'Named Scripture Operator');
  for (const name of ['Current account password', 'New account password', 'Confirm new account password']) await operatorPage.getByLabel(name, { exact: true }).fill('');
  await operatorPage.screenshot({ path: path.join(artifacts, 'operator-account.png'), fullPage: true });
  await operatorPage.mouse.move(0, 0);
  await profileToast.waitFor({ state: 'hidden' });
  let releaseProfile, profileStarted = false;
  const profileGate = new Promise(resolve => { releaseProfile = resolve; });
  await operatorContext.route('**/api/settings/account', async route => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const response = await route.fetch(); profileStarted = true; await profileGate; await route.fulfill({ response });
  });
  await operatorPage.getByLabel('Account display name', { exact: true }).fill('Old operator response');
  await operatorPage.getByRole('button', { name: 'Save profile', exact: true }).click();
  await until(() => profileStarted, 'held profile response');
  await json(await operatorContext.request.post(base + '/api/auth/login', { data: { username: 'admin', password: 'admin' } }));
  await operatorPage.evaluate(async () => { await document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('identity').load(); });
  await until(async () => await operatorPage.getByLabel('Account username', { exact: true }).inputValue() === 'admin', 'new account replaces pending operator form');
  const oldProfileFinished = operatorPage.waitForResponse(response => new URL(response.url()).pathname === '/api/settings/account' && response.request().method() === 'PATCH');
  releaseProfile(); await (await oldProfileFinished).finished();
  await operatorPage.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await operatorPage.getByLabel('Account display name', { exact: true }).inputValue(), 'Administrator', 'Stale profile response cannot replace new account');
  assert.equal(await profileToast.count(), 0, 'A stale account save cannot announce success for the replacement account');
  await operatorContext.close();
  checks.push('Operators can manage their own profile offline, cannot edit church settings, must prove their current password, and pending saves cannot overwrite a replacement account');

  await stop(); await start(); await page.reload();
  await until(async () => await page.locator('[name="churchName"]').inputValue() === 'Updated by another administrator', 'offline restart preserves session and workspace profile', 20000);
  assert.deepEqual(await fs.readFile(path.join(directory, 'workspace.json')), before.workspace);
  assert.equal(digest(await json(await request.get(base + '/api/content'))), before.content);
  assert.deepEqual(await json(await request.get(base + '/api/studio')), before.studio);
  assert.equal(digest(await json(await request.get(noteUrl))), before.note);
  assert.equal(digest(await (await request.get(new URL(asset.path, base).href)).body()), before.media);
  await page.screenshot({ path: path.join(artifacts, 'workspace-after-restart.png'), fullPage: true });
  checks.push('Backend restart preserves offline access, church details, immutable workspace identity, saved content, private Notes, Studio state and media');
  const productionWrites = mutations.filter(({ pathname }) => !/^\/api\/(?:settings\/(?:workspace|account(?:\/password)?)|auth\/(?:login|profile|password)|account\/(?:profile|password)|users(?:\/|$))/.test(pathname));
  assert.deepEqual(productionWrites, [], 'Settings navigation never changes live production');
  assert.deepEqual(external, [], 'Offline settings do not fetch external assets or initialize cloud services');
  assert.deepEqual(errors, []);
  await fs.writeFile(path.join(artifacts, 'result.json'), JSON.stringify({ passed: true, checks, errors, external, mutations, reads, limitation: 'Simulated internet outage on a disposable station; no cloud activation or paid license issuer is connected.' }, null, 2));
  console.log(JSON.stringify({ passed: true, checks, artifacts }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
  await fs.writeFile(path.join(artifacts, 'failure.txt'), String(error) + '\n' + logs);
  console.error('Artifacts: ' + artifacts); throw error;
} finally { await browser?.close(); await stop(); await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
