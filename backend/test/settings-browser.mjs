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
import { pickFont } from './font-picker.mjs';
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
  const logoInput=page.getByLabel('Church logo image',{exact:true}),bigLogo=page.locator('.logo-tile img');
  const sidebar=page.locator('.settings-workspace-identity'),sidebarLogo=sidebar.locator('.workspace-mark img'),logoToast=page.locator('[data-sonner-toast][data-type="success"]:not([data-removed="true"])').filter({hasText:/^Logo /});
  const settingsNow=async()=>(await json(await request.get(base+'/api/settings/workspace'))).workspace;
  const brandPreview=page.getByRole('region',{name:'Notes branding preview',exact:true});
  const readyPreview=()=>until(async()=>await brandPreview.locator('.recap-stage').getAttribute('data-preview-state')==='ready','branding preview ready');
  await readyPreview();
  assert.equal(await sidebar.locator('.workspace-mark').innerText(),'CW','Initials stand in until there is a logo');
  const beforeLogoWrites=mutations.length;
  await logoInput.setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('not an image')});
  await page.getByText('This picture could not be opened. It may be damaged. Choose another one.',{exact:true}).waitFor();
  await logoInput.setInputFiles({name:'rota.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7')});
  await page.getByText('“rota.pdf” isn’t a picture Lumen can use. Choose a PNG, JPG or WebP file.',{exact:true}).waitFor();
  assert.equal(mutations.length,beforeLogoWrites,'A file that can’t be used is never sent');
  // A logo shows at once in every place and is saved by itself. What is being typed beside it stays a draft.
  await logoInput.setInputFiles({name:'church.png',mimeType:'image/png',buffer:picture});
  await sidebarLogo.waitFor(); await bigLogo.waitFor(); await logoToast.getByText('Logo added',{exact:true}).waitFor();
  assert.equal(await page.locator('.logo-problem').count(),0,'The earlier problem is gone');
  assert.equal(await page.locator('[name="churchName"]').inputValue(),'Offline Church');
  assert.deepEqual([(await settingsNow()).name,(await settingsNow()).location],['Church workspace',''],'Saving a logo leaves an unsaved name alone');
  const savedLogo=(await settingsNow()).logo;assert(savedLogo.startsWith('data:image/png;base64,'));
  await until(async()=>await bigLogo.getAttribute('src')===savedLogo,'the page shows the saved logo');await readyPreview();
  for(const format of ['PDF','Images']){
    await brandPreview.getByRole('button',{name:format,exact:true}).click();await readyPreview();
    const frame=page.frameLocator('.settings-brand-preview iframe[title="Designed recap preview"]');
    assert.equal(await frame.locator('.sheet').first().locator('.logo').getAttribute('src'),savedLogo);
    assert(await frame.locator('.sheet').first().locator('.credit-mark path').count());
  }
  await page.screenshot({path:path.join(artifacts,'church-branding-preview.png'),fullPage:true});
  await page.mouse.move(0,0);await logoToast.getByRole('button',{name:'Undo',exact:true}).click();
  await until(async()=>await sidebarLogo.count()===0&&!(await settingsNow()).logo,'Undo takes a new logo away again');
  await logoToast.getByText('Logo restored',{exact:true}).waitFor();assert.equal(await logoToast.getByRole('button',{name:'Undo',exact:true}).count(),0,'What was undone offers no second Undo');
  await page.waitForTimeout(600);assert.equal(await logoToast.getByText('Logo restored',{exact:true}).count(),1,'and the message doesn’t leave with the one before');
  await logoInput.setInputFiles({name:'church.png',mimeType:'image/png',buffer:picture});await sidebarLogo.waitFor();
  await logoToast.getByText('Logo added',{exact:true}).waitFor();await logoToast.locator('[data-close-button]').click();await logoToast.waitFor({state:'hidden'});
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
  const saveBounds = await workspaceForm.locator('.settings-actions').boundingBox();
  assert(toastBounds.x + toastBounds.width <= saveBounds.x || saveBounds.x + saveBounds.width <= toastBounds.x || toastBounds.y + toastBounds.height <= saveBounds.y || saveBounds.y + saveBounds.height <= toastBounds.y, 'Confirmation does not cover the save action');
  await page.screenshot({ path: path.join(artifacts, 'workspace-saved-desktop.png'), fullPage: true });
  await page.mouse.move(0, 0);
  await workspaceToast.waitFor({ state: 'hidden' });
  const savedWorkspace = await json(await request.get(base + '/api/settings/workspace'));
  await page.reload(); await until(async () => await page.locator('[name="churchName"]').inputValue() === 'Offline Church', 'saved details after reload');
  assert.equal(await sidebarLogo.getAttribute('src'),savedLogo,'The logo is still there after a reload');assert.equal(await bigLogo.getAttribute('src'),savedLogo);
  await page.getByRole('button',{name:'Remove logo',exact:true}).click();
  await logoToast.getByText('Logo removed',{exact:true}).waitFor();assert.equal(await sidebar.locator('.workspace-mark').innerText(),'OC');assert.equal((await settingsNow()).logo,'');
  await logoToast.getByRole('button',{name:'Undo',exact:true}).click();
  await until(async()=>await bigLogo.count()===1&&(await settingsNow()).logo===savedLogo,'Undo brings the removed logo back');
  // A second picture, dropped anywhere on the card, while the station has a problem. The new logo stays in view, ready for another try.
  const other=await sharp({create:{width:60,height:60,channels:4,background:'#3a7bff'}}).png().toBuffer();
  const drop=async()=>{const dropped=await page.evaluateHandle(bytes=>{const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(bytes)],'dropped-church.png',{type:'image/png'}));return transfer;},[...other]);
    await workspaceForm.dispatchEvent('drop',{dataTransfer:dropped});await dropped.dispose();};
  const broken=route=>route.request().method()==='PATCH'?route.fulfill({status:500,json:{error:'The disk is full.'}}):route.fallback();
  await context.route('**/api/settings/workspace',broken);await drop();
  await page.getByText('Your logo is not saved yet. The disk is full.',{exact:true}).waitFor();await until(async()=>await bigLogo.count()===1&&await bigLogo.getAttribute('src')!==savedLogo,'the new logo stays in view');
  assert.equal(await workspaceForm.locator('.settings-form-state').innerText(),'Unsaved changes','The page doesn’t claim to have saved it');
  await page.locator('.settings-back').click();const leaving=page.getByRole('dialog',{name:'Leave unsaved workspace changes?',exact:true});await leaving.getByRole('button',{name:'Keep editing',exact:true}).click();
  await leaving.waitFor({state:'hidden'});assert.equal(await bigLogo.count(),1,'A logo that waits for another try is not lost by leaving');
  await context.unroute('**/api/settings/workspace',broken);await page.locator('.logo-problem').getByRole('button',{name:'Try again',exact:true}).click();
  await logoToast.getByText('Logo replaced',{exact:true}).waitFor();assert.notEqual((await settingsNow()).logo,savedLogo);assert.equal(await page.locator('.logo-problem').count(),0);
  assert.equal(await workspaceForm.locator('.settings-form-state').innerText(),'Saved on this computer · works without internet');
  await logoToast.getByRole('button',{name:'Undo',exact:true}).click();await until(async()=>(await settingsNow()).logo===savedLogo,'Undo brings the earlier logo back');
  // Someone else's change shows here by itself, without a reload.
  const elsewhere=await settingsNow();await json(await request.patch(base+'/api/settings/workspace',{data:{revision:elsewhere.revision,name:'Offline Church',location:'Tema'}}));
  await until(async()=>await page.locator('[name="churchLocation"]').inputValue()==='Tema','a change from another window arrives');
  const latest=await json(await request.get(base+'/api/settings/workspace'));
  checks.push('A church logo is checked, shown at once everywhere, saved offline by itself, kept after a reload, replaced by a drop, and every change can be undone or tried again');
  checks.push('Offline settings open through the account menu, save locally, reload, and do not initialize cloud preparation');

  await page.locator('[name="churchName"]').fill('Unsaved operator draft');
  await json(await request.patch(base + '/api/settings/workspace', { data: { revision: latest.workspace.revision, name: 'Updated by another administrator', location: 'Kumasi' } }));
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
      await page.locator('.account-profile form').first().getByRole('button', { name: 'Cancel', exact: true }).click();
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
  const font = defaults.getByRole('button', { name: /^Font family: / }), originalFont = await font.innerText();
  await pickFont(page, font, 'Georgia'); assert.equal(await font.innerText(), 'Georgia');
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
  assert.equal(await duration.inputValue(), originalDuration, 'Cancel discards presentation defaults draft'); assert.equal(await font.innerText(), originalFont);
  await defaults.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(mutations.length, beforeDefaultsCancel, 'Cancel never writes presentation defaults');
  await resize(1440, 1000);
  checks.push('Presentation defaults offer every font, fit desktop and phone, and discard canceled edits without writing production settings');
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
  assert.equal(await operatorPage.getByRole('button',{name:'Remove logo',exact:true}).count(),0,'Only administrators are offered logo changes');
  await operatorPage.getByText('A station administrator can change these details.',{exact:true}).waitFor();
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
  // Their own photo: cropped, shown everywhere, and taken away again. Until then Lumen's own drawing is theirs alone.
  const ownPicture = operatorPage.locator('.account-photo-picture img'), menuPicture = operatorPage.locator('.account-trigger img, .account-trigger-header img').first(), photoToast = operatorPage.locator('[data-sonner-toast][data-type="success"]:not([data-removed="true"])').filter({ hasText: /^Photo / });
  const drawn = await ownPicture.getAttribute('src'); assert.match(drawn, /^data:image\/svg\+xml,/); assert.equal(await menuPicture.getAttribute('src'), drawn);
  const operatorPhoto = operatorPage.getByLabel('Your photo', { exact: true });
  await operatorPhoto.setInputFiles({ name: 'IMG_0001.HEIC', mimeType: 'image/heic', buffer: Buffer.from('heic') });
  await operatorPage.getByText('Lumen can’t open this iPhone photo (HEIC) here. Save it as a JPG first, then choose that file.', { exact: true }).waitFor();
  const another = operatorPage.locator('.account-photo').getByRole('button', { name: 'Choose another photo', exact: true }); assert.equal(await another.count(), 1);
  await operatorPhoto.setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: await sharp({ create: { width: 600, height: 900, channels: 3, background: '#b7794f' } }).jpeg().toBuffer() });
  const crop = operatorPage.getByRole('dialog', { name: 'Your photo', exact: true }); await crop.waitFor();
  for (const key of ['ArrowDown', 'ArrowRight', '+', '-']) await operatorPage.keyboard.press(key);
  await crop.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await operatorPage.screenshot({ path: path.join(artifacts, 'photo-crop.png') });
  await crop.getByRole('button', { name: 'Save photo', exact: true }).click(); await crop.waitFor({ state: 'hidden' }); await photoToast.getByText('Photo saved', { exact: true }).waitFor();
  const photo = await ownPicture.getAttribute('src'); assert.match(photo, /^\/api\/people\/[^/]+\/photo\/[0-9a-f]{16}$/); assert.equal(await menuPicture.getAttribute('src'), photo);
  const full = route => route.fulfill({ status: 500, json: { error: 'The disk is full.' } }), removePhoto = operatorPage.getByRole('button', { name: 'Remove photo', exact: true });
  await operatorContext.route('**/api/settings/account/photo', full); await removePhoto.click(); await operatorPage.locator('.account-photo').getByText('The disk is full.', { exact: true }).waitFor();
  assert.equal(await ownPicture.getAttribute('src'), photo, 'A photo that could not be removed is still there'); assert.equal(await another.count(), 0, 'Another file would not help');
  await operatorContext.unroute('**/api/settings/account/photo', full); await removePhoto.click(); await photoToast.getByText('Photo removed', { exact: true }).waitFor();
  assert.equal(await ownPicture.getAttribute('src'), drawn, 'The same drawing as before');
  await operatorContext.route('**/api/settings/account/photo', full); await photoToast.getByRole('button', { name: 'Undo', exact: true }).click();
  const failedUndo = operatorPage.locator('[data-sonner-toast][data-type="error"]:not([data-removed="true"])').filter({ hasText: 'The disk is full.' }); await failedUndo.waitFor(); await operatorPage.waitForTimeout(600); await operatorContext.unroute('**/api/settings/account/photo', full);
  await failedUndo.getByRole('button', { name: 'Try again', exact: true }).click();
  await until(async () => await ownPicture.getAttribute('src') === photo, 'Undo brings the photo back');
  await photoToast.getByText('Photo restored', { exact: true }).waitFor(); assert.equal(await photoToast.getByRole('button', { name: 'Undo', exact: true }).count(), 0);
  assert.equal((await (await request.get(base + '/api/people')).json()).people.find(person => person.id === operator.id).avatar.photo, photo, 'Everyone else sees the same photo');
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

  await page.getByRole('button',{name:'Remove logo',exact:true}).click();await logoToast.getByRole('button',{name:'Undo',exact:true}).waitFor();
  await page.locator('.account-trigger').first().click();await page.getByRole('menuitem',{name:'Sign out',exact:true}).click();
  await page.getByRole('dialog',{name:'Sign out?',exact:true}).getByRole('button',{name:'Sign out',exact:true}).click();
  await page.locator('input[type="password"]').first().waitFor();await logoToast.waitFor({state:'hidden',timeout:3000});
  checks.push('Signing out takes the message with its Undo along');
  const productionWrites = mutations.filter(({ pathname }) => !/^\/api\/(?:settings\/(?:workspace|account(?:\/(?:password|photo))?)|auth\/(?:login|logout|profile|password)|account\/(?:profile|password)|users(?:\/|$))/.test(pathname));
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
