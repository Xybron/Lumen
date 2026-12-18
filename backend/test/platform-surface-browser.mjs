// Appearance and interaction checks on a disposable station. No physical media,
// cloud account, engine, recording, or stream is opened by this fixture.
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
const data = await testTempDir('lumen-surface-station-');
const artifacts = await testTempDir('lumen-surface-report-');
const port = await new Promise((resolve, reject) => {
  const probe = net.createServer(); probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); });
});
const base = `http://127.0.0.1:${port}`;
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server, browser, page, logs = '';
const checks = [], observations = [], errors = [], forbidden = [];
async function until(fn, label, timeout = 12000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { if (await fn()) return; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 60)); }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
async function json(response) { assert(response.ok(), await response.text()); return response.json(); }
const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const intersects = (a, b) => a && b && a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
async function surface(locator, label) {
  await locator.waitFor();
  await until(() => locator.evaluate(element => {
    const r = element.getBoundingClientRect();
    return Number(getComputedStyle(element).opacity) >= .99 && r.x >= -1 && r.y >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
  }), `${label}: settles within viewport`).catch(async error => {
    const bounds = await locator.boundingBox(), viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    throw new Error(`${error.message}: ${JSON.stringify({ bounds, viewport })}`, { cause: error });
  });
  const sample = await locator.evaluate(element => {
    const style = getComputedStyle(element), r = element.getBoundingClientRect();
    return { width: r.width, height: r.height, radius: style.borderTopLeftRadius, backdrop: style.backdropFilter, filter: style.filter, background: style.backgroundColor, horizontalOverflow: element.scrollWidth > element.clientWidth + 1 };
  });
  assert.equal(sample.backdrop, 'none', `${label}: does not blur the live workspace behind it`);
  assert(['none', 'blur(0px)'].includes(sample.filter), `${label}: no nonzero surface filter (${sample.filter})`);
  assert.equal(sample.horizontalOverflow, false, `${label}: content fits horizontally`);
  assert(parseFloat(sample.radius) >= 8, `${label}: uses the rounded surface treatment`);
  observations.push({ label, ...sample });
  return sample;
}
async function screenshot(name) { await page.screenshot({ path: path.join(artifacts, `${name}.png`), fullPage: true }); }
const account = () => page.getByRole('button', { name: /^Account menu for / });
async function closeMenus() {
  for (let index = 0; index < 3 && await page.getByRole('menu').count(); index++) { await page.keyboard.press('Escape'); await frame(); }
  await page.getByRole('menu').waitFor({ state: 'hidden' });
}
async function touchTargets(locator, label) {
  const targets = await locator.all();
  assert(targets.length > 0, `${label}: contains touch targets`);
  const sizes = [];
  for (const target of targets) {
    const box = await target.boundingBox();
    assert(box && box.width >= 43.9 && box.height >= 43.9, `${label}: touch target is at least 44px (${JSON.stringify(box)})`);
    sizes.push({ width: box.width, height: box.height });
  }
  observations.push({ label, targets: sizes });
}
async function protectContext(context) {
  await context.addInitScript(() => {
    window.__surfaceCaptureAttempts = 0;
    navigator.mediaDevices.getUserMedia = async () => { window.__surfaceCaptureAttempts++; throw new Error('Fixture blocks device capture'); };
  });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    // Exercise the installed app's license entry without a cloud activation.
    if (url.pathname === '/api/access/status') {
      const response = await route.fetch();
      return route.fulfill({ response, json: { ...await response.json(), managed: true, admitted: true } });
    }
    if (url.pathname === '/api/access/release') { forbidden.push(url.pathname); return route.abort(); }
    if (/\/api\/studio\/(engine\/start|recording\/start|broadcast\/start)$/.test(url.pathname)) { forbidden.push(url.pathname); return route.abort(); }
    if (url.pathname.startsWith('/api/connectivity')) return route.fulfill({ json: { state: 'offline', checking: false, checkedAt: new Date().toISOString() } });
    await route.continue();
  });
}
async function toastAudit(label, coarse = false) {
  const toast = page.locator('[data-sonner-toast][data-type="success"]').last();
  await surface(toast, label);
  const toastBox = await toast.boundingBox(), dismiss = toast.getByRole('button', { name: /Close toast|Dismiss notification|Close notification/i });
  const close = await dismiss.count() ? dismiss : toast.locator('[data-close-button]');
  await close.waitFor();
  assert((await close.getAttribute('aria-label'))?.trim(), `${label}: dismiss control has an accessible name`);
  const closeBox = await close.boundingBox();
  assert(closeBox.x >= toastBox.x && closeBox.y >= toastBox.y && closeBox.x + closeBox.width <= toastBox.x + toastBox.width + 1 && closeBox.y + closeBox.height <= toastBox.y + toastBox.height + 1, `${label}: close control is inside the toast`);
  if (coarse) await touchTargets(close, `${label}: dismiss control`);
  for (const selector of ['[data-testid="production-statusbar"]', '[aria-label="Channel toolbar"]']) {
    const protectedArea = page.locator(selector).filter({ visible: true });
    for (const element of await protectedArea.all()) assert(!intersects(toastBox, await element.boundingBox()), `${label}: leaves ${selector} available`);
  }
  await screenshot(label);
  await close.focus(); assert(await close.evaluate(element => element === document.activeElement), `${label}: dismissal is keyboard accessible`);
  await page.keyboard.press('Enter'); await toast.waitFor({ state: 'hidden' });
}
try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: data, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const pipe of [server.stdout, server.stderr]) pipe.on('data', value => { logs = (logs + value).slice(-30000); });
  await until(async () => (await fetch(`${base}/api/workspace`)).ok, 'disposable station starts', 30000);
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); context.setDefaultTimeout(12000);
  const request = context.request; await json(await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
  // Use the permanent Notes channel created by the station bootstrap.
  const state = await json(await request.get(`${base}/api/studio`));
  state.scenes.push({ id: 'surface-scene', name: 'Surface rehearsal', background: '#111214', layers: [{ id: 'surface-layer', name: 'Welcome', kind: 'text', visible: true, locked: false, x: 10, y: 10, width: 80, height: 30, opacity: 1, fit: 'contain', text: 'Welcome to our service', color: '#ffffff', background: '#00000000', fontSize: 72, fontWeight: 500, align: 'center', radius: 0 }] });
  state.previewSceneId = 'surface-scene';
  await json(await request.put(`${base}/api/studio`, { data: state }));
  const before = await json(await request.get(`${base}/api/studio`));
  await protectContext(context);
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/studio`); await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await account().click();
  const menu = page.locator('[data-slot="dropdown-menu-content"]');
  await surface(menu, 'account-menu-desktop');
  await screenshot('account-menu-desktop');
  await menu.screenshot({ path: path.join(artifacts, 'account-menu-detail.png') });
  assert.deepEqual(await menu.getByRole('menuitem').evaluateAll(items => items.map(item => item.getAttribute('aria-label'))), ['Settings', 'My account', 'Workspace license', 'Sign out']);
  assert.equal(await menu.getByText('This computer stays activated.', { exact: true }).count(), 1);
  await page.keyboard.press('Home');
  assert(await menu.getByRole('menuitem', { name: 'Settings', exact: true }).evaluate(element => element === document.activeElement));
  await page.keyboard.press('w');
  await until(() => menu.getByRole('menuitem', { name: 'Workspace license', exact: true }).evaluate(element => element === document.activeElement), 'license menu item supports typeahead');
  await page.keyboard.press('Escape'); await menu.waitFor({ state: 'hidden' });
  await until(() => account().evaluate(element => element === document.activeElement), 'Escape restores account trigger');
  await account().click();
  await menu.getByRole('menuitem', { name: 'Workspace license', exact: true }).click();
  await page.getByRole('heading', { name: 'Workspace license', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('section'), 'license');
  assert.equal(forbidden.length, 0, 'License navigation never releases the computer');
  await page.locator('.account-trigger-header').click();
  await until(() => menu.getByRole('menuitem').evaluateAll(items => items.filter(item => !item.matches('[data-highlighted],:focus')).every(item => getComputedStyle(item).backgroundColor === 'rgba(0, 0, 0, 0)')), 'Inactive menu rows stay neutral in page headers too');
  await surface(menu, 'account-menu-header'); await screenshot('account-menu-header');
  await menu.getByRole('menuitem', { name: 'My account', exact: true }).click();
  await page.getByRole('heading', { name: 'Your profile', exact: true }).waitFor();
  await page.goto(`${base}/studio`); await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
  await account().click();
  await menu.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await until(() => new URL(page.url()).searchParams.get('section') === 'overview', 'Settings opens the workspace overview');
  await page.goto(`${base}/studio`); await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
  await account().click();
  checks.push('Account menu shares its layout across dock and header; keyboard navigation and focus restoration work; Settings, My account and Workspace license reach the correct sections without releasing activation');
  await menu.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Sign out?', exact: true });
  await confirmation.getByText('This computer stays activated. Your local content stays here.', { exact: true }).waitFor();
  await surface(confirmation.locator('[data-slot="dialog-content"]'), 'confirmation-desktop');
  assert.equal(await page.locator('[data-slot="dialog-overlay"]').evaluate(element => getComputedStyle(element).backdropFilter), 'none', 'Dialog backdrop is a plain scrim');
  const cancel = confirmation.getByRole('button', { name: 'Cancel', exact: true });
  assert(await cancel.evaluate(element => document.activeElement === element), 'Confirmation keeps safe initial focus');
  await screenshot('confirmation-desktop'); await cancel.click(); await confirmation.waitFor({ state: 'hidden' });
  await until(() => account().evaluate(element => document.activeElement === element), 'Cancel restores menu trigger');
  checks.push('Shared menu and confirmation fit desktop with clear surfaces, a plain backdrop, safe focus and Cancel restoration');

  for (const viewport of [{ width: 720, height: 500 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport); await frame();
    await account().click(); await surface(menu, `account-menu-${viewport.width}x${viewport.height}`);
    await page.keyboard.press('End');
    const signout = menu.getByRole('menuitem', { name: 'Sign out', exact: true });
    await until(() => signout.evaluate(element => element === document.activeElement), 'last menu action remains keyboard reachable');
    const item = await signout.boundingBox(), bounds = await menu.boundingBox();
    assert(item.y >= bounds.y && item.y + item.height <= bounds.y + bounds.height + 1, 'Keyboard navigation scrolls Sign out into the visible menu');
    await closeMenus();
  }
  await page.setViewportSize({ width: 1440, height: 1000 }); await frame();
  checks.push('Account menu fits narrow, short landscape and zoom-equivalent windows; its final action remains reachable');

  const layer = page.locator('.layer-row[data-layer-id="surface-layer"]'); await layer.click(); await layer.click({ button: 'right' });
  const layerMenu = page.locator('[data-studio-layer-menu]').first(); await surface(layerMenu, 'layer-menu-desktop');
  await layerMenu.getByRole('menuitem', { name: 'Align to canvas', exact: true }).hover();
  const submenu = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: 'Align left', exact: true }) });
  await surface(submenu, 'layer-submenu-desktop'); await screenshot('layer-submenu-desktop'); await closeMenus();
  await page.getByRole('button', { name: 'Copy layer', exact: true }).click(); await toastAudit('studio-toast-desktop');
  checks.push('Custom layer menu, nested submenu and real Copy confirmation use the shared treatment without changing production');

  await page.setViewportSize({ width: 390, height: 844 }); await frame();
  await page.getByRole('button', { name: 'Copy layer', exact: true }).click(); await toastAudit('studio-toast-phone');
  await account().click(); await surface(menu, 'account-menu-phone'); await screenshot('account-menu-phone');
  await menu.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await surface(confirmation.locator('[data-slot="dialog-content"]'), 'confirmation-phone'); await screenshot('confirmation-phone');
  await cancel.click(); await confirmation.waitFor({ state: 'hidden' });
  checks.push('Phone dialogs and menus fit the viewport; dismissible notifications leave Studio status and the channel toolbar clear');

  await page.emulateMedia({ reducedMotion: 'reduce' }); await account().click();
  await menu.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  const reduced = confirmation.locator('[data-slot="dialog-content"]'); await surface(reduced, 'confirmation-reduced-motion');
  const motion = await reduced.evaluate(element => {
    const style = getComputedStyle(element);
    return { animation: style.animationDuration.split(',').map(value => parseFloat(value)), transition: style.transitionDuration.split(',').map(value => parseFloat(value)) };
  });
  assert(motion.animation.every(value => value <= .001) && motion.transition.every(value => value <= .001), `Reduced motion removes decorative movement: ${JSON.stringify(motion)}`);
  await cancel.click(); await confirmation.waitFor({ state: 'hidden' });
  checks.push('Reduced-motion preference removes decorative dialog movement');

  await page.getByRole('button', { name: 'Open Notes', exact: true }).focus();
  await page.keyboard.press('Enter');
  await until(() => new URL(page.url()).pathname === '/', 'Notes channel opens');
  // The real Copy action was exercised through its visible control above.
  // Invoke that same read-only action while the channel shell is active to
  // sample its notification placement without creating or publishing content.
  await page.evaluate(async () => { await document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('studio').copyLayer('surface-layer', 'surface-scene'); });
  await toastAudit('channel-toast-phone');
  checks.push('Channel notifications leave the phone toolbar clear');
  assert.equal(await page.evaluate(() => window.__surfaceCaptureAttempts), 0);

  // Resizing alone keeps a desktop's fine pointer. A separate mobile context
  // proves the touch rules apply to genuine coarse-pointer browser input.
  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await context.storageState() });
  touchContext.setDefaultTimeout(12000);
  await protectContext(touchContext);
  page = await touchContext.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/studio`); await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert(await page.evaluate(() => matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0), 'Mobile context has a coarse pointer and touch input');
  await account().tap();
  const touchMenu = page.locator('[data-slot="dropdown-menu-content"]');
  await surface(touchMenu, 'account-menu-coarse');
  await touchTargets(touchMenu.getByRole('menuitem'), 'Shared menu touch targets');
  await touchMenu.getByRole('menuitem', { name: 'Sign out', exact: true }).tap();
  const touchConfirmation = page.getByRole('dialog', { name: 'Sign out?', exact: true });
  await surface(touchConfirmation.locator('[data-slot="dialog-content"]'), 'confirmation-coarse');
  await touchTargets(touchConfirmation.locator('.confirmation-button'), 'Confirmation action touch targets');
  await screenshot('confirmation-coarse');
  await touchConfirmation.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await touchConfirmation.waitFor({ state: 'hidden' });

  // Confirmations intentionally omit the corner close button; the read-only
  // guide exercises that shared DialogContent control without editing a scene.
  await page.getByRole('button', { name: 'Studio guide', exact: true }).tap();
  const guide = page.getByRole('dialog', { name: 'Your production, in focus.', exact: true });
  await surface(guide.locator('[data-slot="dialog-content"]'), 'guide-coarse');
  const guideClose = guide.getByRole('button', { name: 'Close', exact: true });
  await touchTargets(guideClose, 'Dialog close touch target');
  await guideClose.tap(); await guide.waitFor({ state: 'hidden' });

  const touchLayer = page.locator('.layer-row[data-layer-id="surface-layer"]');
  await touchLayer.tap(); await touchLayer.click({ button: 'right' });
  const touchLayerMenu = page.locator('[data-studio-layer-menu]').first();
  await surface(touchLayerMenu, 'layer-menu-coarse');
  await touchTargets(touchLayerMenu.getByRole('menuitem'), 'Custom Studio menu touch targets');
  await screenshot('layer-menu-coarse');
  await touchLayerMenu.getByRole('menuitem', { name: 'Align to canvas', exact: true }).tap();
  const touchSubmenu = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: 'Align left', exact: true }) });
  await surface(touchSubmenu, 'layer-submenu-coarse');
  await touchTargets(touchSubmenu.getByRole('menuitem'), 'Custom Studio submenu touch targets');
  await screenshot('layer-submenu-coarse'); await closeMenus();
  await page.getByRole('button', { name: 'Copy layer', exact: true }).tap(); await toastAudit('studio-toast-coarse', true);
  checks.push('Real coarse-pointer context gives shared and custom menus, confirmation actions, dialog close and notification dismiss controls at least 44px touch targets');

  const after = await json(await request.get(`${base}/api/studio`));
  assert.deepEqual(after, before, 'Opening overlays and copying a layer do not change any production state');
  assert.equal(await page.evaluate(() => window.__surfaceCaptureAttempts), 0);
  assert.deepEqual(forbidden, []); assert.deepEqual(errors, []);
  await fs.writeFile(path.join(artifacts, 'report.json'), JSON.stringify({ ok: true, checks, observations, errors }, null, 2));
  console.log(JSON.stringify({ ok: true, artifacts, checks }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
  await fs.writeFile(path.join(artifacts, 'failure.txt'), `${error.stack}\n${logs}`);
  console.error(JSON.stringify({ ok: false, artifacts, error: error.stack }, null, 2)); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) await new Promise(resolve => { server.once('exit', resolve); server.kill('SIGTERM'); setTimeout(() => { if (server.exitCode === null) server.kill('SIGKILL'); }, 6000).unref(); });
  await fs.rm(data, { recursive: true, force: true });
}
