// Responsive dialogs on disposable station/browser profiles only. Includes
// real Chrome 200% page zoom (partition zoom preference), not DSF emulation.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-dialog-responsive-data-'));
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-dialog-responsive-report-'));
const baseline = process.env.LUMEN_RESPONSIVE_BASELINE === '1';
const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
const base = `http://127.0.0.1:${port}`;
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
const sizes = [[1280, 800], [1280, 600], [768, 600], [640, 450], [390, 844], [640, 400]];
const issues = [], samples = [], checks = [], errors = [], forbidden = [];
let server, context, page, logs = '', currentZoom = 1, windowId, cdp, chromeHeight = 87;
async function until(fn, label, timeout = 12000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { const result = await fn(); if (result) return result; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 70)); }
  throw new Error(`${label}: ${last?.message || 'timed out'}`);
}
async function json(response) { assert(response.ok(), await response.text()); return response.json(); }
const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const dialog = name => page.getByRole('dialog', { name, exact: true });
const panel = scope => scope.locator('[data-slot="dialog-content"]').first();
async function recordBundle(label) {
  const scripts = await page.locator('script[src]').evaluateAll(elements => elements.map(element => new URL(element.src).pathname));
  const indexSha256 = createHash('sha256').update(await fs.readFile(path.join(root, 'frontend/dist/index.html'))).digest('hex');
  const previous = samples.find(sample => sample.bundle);
  if (previous) assert.equal(indexSha256, previous.bundle.indexSha256, 'Production bundle must remain stable during the regression');
  samples.push({ label, bundle: { indexSha256, scripts } });
}
async function screenshot(filename) {
  if (currentZoom === 1) return page.screenshot({ path: path.join(artifacts, filename) });
  // Playwright clips using CDP visualViewport.scale, which includes page zoom
  // and would crop this actual-zoom viewport to its top-left quarter. The raw
  // surface capture preserves the complete physical browser viewport instead.
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, fromSurface: true });
  const bytes = Buffer.from(data, 'base64'), size = await page.evaluate(() => [innerWidth, innerHeight]);
  assert.equal(bytes.readUInt32BE(16), size[0] * currentZoom, 'Zoom screenshot includes the whole viewport width');
  assert.equal(bytes.readUInt32BE(20), size[1] * currentZoom, 'Zoom screenshot includes the whole viewport height');
  await fs.writeFile(path.join(artifacts, filename), bytes);
}
async function resize(width, height) {
  if (currentZoom === 1) await page.setViewportSize({ width, height });
  else await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: width * currentZoom, height: Math.round(height * currentZoom + chromeHeight), windowState: 'normal' } });
  await until(async () => page.evaluate(([width, height]) => Math.abs(innerWidth - width) <= 1 && Math.abs(innerHeight - height) <= 1, [width, height]), 'CSS viewport matches requested size');
  await page.waitForTimeout(250);
  await frame();
}
async function inspect(scope, label, targets) {
  const isPopover = await scope.getAttribute('data-slot') === 'popover-content';
  const card = isPopover ? scope : panel(scope);
  const geometry = await card.evaluate(element => {
    const r = element.getBoundingClientRect();
    const dock = [...document.querySelectorAll('[role="navigation"][aria-label="Channel toolbar"]')].find(node => node.getClientRects().length && !node.closest('[inert],[aria-hidden="true"]'));
    const d = dock?.getBoundingClientRect();
    const dockOverlap = d ? Math.max(0, Math.min(r.right, d.right) - Math.max(r.left, d.left)) * Math.max(0, Math.min(r.bottom, d.bottom) - Math.max(r.top, d.top)) : 0;
    const overlapHit = dockOverlap ? element.contains(document.elementFromPoint((Math.min(r.right, d.right) + Math.max(r.left, d.left)) / 2, (Math.min(r.bottom, d.bottom) + Math.max(r.top, d.top)) / 2)) : true;
    return { x: r.x, y: r.y, width: r.width, height: r.height, viewport: [innerWidth, innerHeight], horizontalOverflow: element.scrollWidth - element.clientWidth, dpr: devicePixelRatio, visualScale: visualViewport.scale, dockOverlap, overlapHit };
  });
  const sample = { label, geometry, controls: [] }; samples.push(sample);
  if (geometry.x < -1 || geometry.y < -1 || geometry.x + geometry.width > geometry.viewport[0] + 1 || geometry.y + geometry.height > geometry.viewport[1] + 1) issues.push(`${label}: panel leaves viewport ${JSON.stringify(geometry)}`);
  if (geometry.horizontalOverflow > 2) issues.push(`${label}: panel has ${geometry.horizontalOverflow}px horizontal overflow`);
  if (!isPopover && !await card.evaluate(el => el.classList.contains('notes-workspace-dialog')) && geometry.dockOverlap > 1) issues.push(`${label}: panel overlaps the dock (${Math.round(geometry.dockOverlap)} square px)`);
  if (isPopover && !geometry.overlapHit) issues.push(`${label}: overlapping popover is covered by the dock`);
  for (const [name, locator] of targets) {
    if (!await locator.count()) { issues.push(`${label}: missing ${name}`); continue; }
    await locator.evaluate(element => element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })); await frame();
    const result = await locator.evaluate(element => {
      const r = element.getBoundingClientRect(), cx = r.x + r.width / 2, cy = r.y + r.height / 2, top = document.elementFromPoint(cx, cy);
      const clips = []; let ancestor = element.parentElement;
      while (ancestor && ancestor !== document.body) {
        const style = getComputedStyle(ancestor), box = ancestor.getBoundingClientRect();
        if (/(hidden|clip|auto|scroll)/.test(style.overflowY) && (r.top < box.top - 1 || r.bottom > box.bottom + 1)) clips.push({ tag: ancestor.className, axis: 'y' });
        if (/(hidden|clip|auto|scroll)/.test(style.overflowX) && (r.left < box.left - 1 || r.right > box.right + 1)) clips.push({ tag: ancestor.className, axis: 'x' });
        ancestor = ancestor.parentElement;
      }
      return { rectangle: { x: r.x, y: r.y, width: r.width, height: r.height }, inView: r.x >= -1 && r.y >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1, hit: top === element || element.contains(top), disabled: element.matches(':disabled'), clips, actual: top?.outerHTML.slice(0, 180) };
    });
    sample.controls.push({ name, ...result });
    if (!result.inView || result.clips.length) issues.push(`${label}: ${name} is clipped after scrolling ${JSON.stringify(result)}`);
    if (!result.disabled && !result.hit) issues.push(`${label}: ${name} cannot receive pointer input ${JSON.stringify(result)}`);
  }
  await screenshot(`${label}.png`);
}
async function resizeOpen(scope, name, targets, preserve) {
  const original = await scope.elementHandle();
  const variants = currentZoom === 1 ? sizes : [[780, 560], [640, 400]];
  for (const [width, height] of variants) {
    await resize(width, height);
    assert.equal(await original.evaluate(element => element.isConnected), true, `${name}: resizing keeps the same open dialog mounted`);
    if (name === 'notes') {
      const dock = page.getByRole('navigation', { name: 'Channel toolbar', exact: true });
      const collapse = dock.getByRole('button', { name: 'Collapse toolbar', exact: true });
      if (await collapse.count()) await collapse.click();
      const grip = await dock.getByRole('button', { name: 'Move toolbar', exact: true }).boundingBox();
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2); await page.mouse.down(); await page.mouse.move(width - 40, 150, { steps: 12 }); await page.mouse.up(); await frame();
    }
    if (preserve) await preserve();
    await inspect(scope, `${currentZoom * 100}-${name}-${width}x${height}`, targets());
  }
  await resize(currentZoom === 1 ? 1280 : 780, currentZoom === 1 ? 800 : 560);
}
async function close(scope) {
  await scope.getByRole('button', { name: 'Close', exact: true }).click(); await scope.waitFor({ state: 'hidden' });
}

try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const pipe of [server.stdout, server.stderr]) pipe.on('data', value => logs += value);
  await until(async () => (await fetch(`${base}/api/workspace`)).ok, 'disposable station');
  const loginAndPrepare = async browserContext => {
    await json(await browserContext.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
    await browserContext.addInitScript(() => {
      window.__captureAttempts = 0;
      navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: 'fixture', groupId: 'fixture', label: 'Rehearsal microphone with an unusually long descriptive sound desk name' }];
      navigator.mediaDevices.getUserMedia = async () => { window.__captureAttempts++; throw Error('Physical capture blocked by responsive fixture'); };
    });
    await browserContext.route('**/*', async route => {
      const url = new URL(route.request().url()); if (url.origin !== base) { await route.abort(); return; }
      if (url.pathname.startsWith('/api/connectivity')) { await route.fulfill({ json: { state: 'online', checking: false, checkedAt: new Date().toISOString() } }); return; }
      if (url.pathname === '/api/worship/listening/status') { await route.fulfill({ json: { state: 'ready', model: 'fixture', local: true, modelId: 'base.en', profiles: [], decoding: 'beam-search', assemblyai: { available: true, model: 'fixture' } } }); return; }
      await route.continue();
    });
  };
  for (const zoom of [1, 2]) {
    currentZoom = zoom;
    const profile = path.join(directory, `chrome-${zoom}`); await fs.mkdir(path.join(profile, 'Default'), { recursive: true });
    // Current Chromium's default storage-partition key is x. The logarithmic
    // level is Chrome page zoom, preserving visualViewport.scale === 1.
    await fs.writeFile(path.join(profile, 'Default/Preferences'), JSON.stringify({ partition: { default_zoom_level: { x: Math.log(zoom) / Math.log(1.2) } } }));
    context = await chromium.launchPersistentContext(profile, { executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, viewport: zoom === 1 ? { width: 1280, height: 800 } : null, args: ['--window-size=1560,1207'] });
    context.setDefaultTimeout(10000); await loginAndPrepare(context); const request = context.request;
    if (zoom === 1) {
      await json(await request.put(`${base}/api/content`, { data: {
        version: 2, updatedAt: new Date().toISOString(), settings: {}, music: { mode: 'off' },
        channels: ['presentation', 'notes', 'scripture'].map(kind => ({ id: kind, name: kind[0].toUpperCase() + kind.slice(1), kind, playlistId: `p_${kind}`, defaultMode: 'manual' })),
        playlists: ['presentation', 'notes', 'scripture'].map(kind => ({ id: `p_${kind}`, name: `${kind} rehearsal — a deliberately long descriptive service title that should remain usable on small screens`, items: kind === 'scripture' ? [] : [{ id: `${kind}-slide`, type: kind === 'notes' ? 'notes' : 'text', title: 'A long rehearsal title for checking accessible responsive controls', body: 'All saved and published text must remain unchanged while dialogs resize.', layout: 'statement', durationMs: 120000 }] })),
      } }));
      for (let index = 0; index < 10; index++) await json(await request.post(`${base}/api/agents`, { data: { name: `Rehearsal capture ${index + 1} — North auditorium remote camera and screen device` } }));
    }
    const before = { content: await json(await request.get(`${base}/api/content`)), studio: await json(await request.get(`${base}/api/studio`)), agents: await json(await request.get(`${base}/api/agents`)) };
    page = context.pages()[0]; page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && /TypeError|ReferenceError|Unhandled error/.test(message.text())) errors.push(message.text()); });
    page.on('request', request => { if (request.method() !== 'GET' && (/\/(?:engine\/start|recording\/start|broadcast\/start|listening|command)$/.test(new URL(request.url()).pathname) || /\/api\/data-transfer\/(?:export|import|clear)$/.test(new URL(request.url()).pathname))) forbidden.push(`${request.method()} ${request.url()}`); });
    await page.goto(`${base}/settings?section=data`); await page.getByRole('heading', { name: 'Data & defaults', exact: true }).waitFor();
    await recordBundle(`${zoom * 100}-settings-bundle`);
    if (zoom === 2) {
      const metrics = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, outerWidth, outerHeight, dpr: devicePixelRatio, scale: visualViewport.scale }));
      assert.equal(metrics.dpr, 2, 'Chrome applies actual 200% page zoom'); assert.equal(metrics.scale, 1, 'This is not pinch zoom'); assert(Math.abs(metrics.outerWidth / metrics.width - 2) < .02);
      chromeHeight = metrics.outerHeight - metrics.height * 2; cdp = await context.newCDPSession(page); ({ windowId } = await cdp.send('Browser.getWindowForTarget'));
      samples.push({ label: 'real-browser-zoom-proof', metrics });
    }
    await page.getByRole('button', { name: 'Open data settings', exact: true }).click();
    const data = dialog('Data settings'); await data.waitFor();
    for (const [tab, name] of [['export', 'export'], ['import', 'import'], ['clear', 'clear']]) {
      await data.getByTestId(`transfer-${tab}-tab`).click();
      if (tab !== 'import') {
        await data.getByTestId('transfer-category-presentations').waitFor(); await data.getByTestId('transfer-category-presentations').click();
        await data.getByTestId('transfer-select-all').click();
      }
      await resizeOpen(data, `data-${name}`, () => [
        ['title', data.locator('[data-slot="dialog-title"]')], ['close', data.getByRole('button', { name: 'Close', exact: true })],
        ['mode', data.getByTestId(`transfer-${tab}-tab`)],
        ...(tab !== 'import' ? [['category', data.getByTestId('transfer-category-presentations')], ['first selection', data.locator('[data-testid^="transfer-item-presentations-"]').first()]] : []),
        ...(tab === 'import' && !baseline ? [['choose archive', data.getByRole('button', { name: 'Choose file', exact: true })], ['review footer', data.getByTestId('transfer-preview')]] : []),
        ['cancel footer', data.getByRole('button', { name: 'Cancel', exact: true })],
        ...(tab !== 'import' ? [['primary footer', data.getByTestId(tab === 'export' ? 'transfer-export' : 'transfer-clear-review')]] : []),
      ]);
    }
    await data.getByRole('button', { name: 'Cancel', exact: true }).click(); await data.waitFor({ state: 'hidden' });
    checks.push(`${zoom * 100}%: Data Export/Import/Clear remain open through resizing, all tested controls reachable; no transfer or clear performed`);

    await page.getByRole('button', { name: 'Edit defaults', exact: true }).click(); const defaults = dialog('Presentation defaults'); await defaults.waitFor();
    const duration = defaults.getByLabel('Default duration (s)', { exact: true }); if (!baseline) await duration.fill('47');
    await resizeOpen(defaults, 'presentation-defaults', () => [
      ['title', defaults.locator('[data-slot="dialog-title"]')], ['close', defaults.getByRole('button', { name: 'Close', exact: true })], ['duration', duration],
      ['font', defaults.getByLabel('Font family', { exact: true })], ['font scale', defaults.getByLabel('Font scale', { exact: true })],
      ['cancel footer', defaults.getByRole('button', { name: 'Cancel', exact: true })], ['save footer', defaults.getByRole('button', { name: /^(Save|Save defaults)$/ })],
    ], baseline ? undefined : async () => assert.equal(await duration.inputValue(), '47', 'Defaults draft survives resize'));
    await defaults.getByRole('button', { name: 'Cancel', exact: true }).click(); await defaults.waitFor({ state: 'hidden' });
    checks.push(`${zoom * 100}%: Presentation defaults draft remains intact and footer reachable across open-dialog resizing`);

    await page.getByRole('button', { name: 'Manage devices', exact: true }).click(); const agents = dialog('Capture agents'); await agents.waitFor();
    const remove = () => agents.getByRole('button', { name: /^Remove Rehearsal capture / }).last();
    await resizeOpen(agents, 'capture-list', () => [['title', agents.locator('[data-slot="dialog-title"]')], ['close', agents.getByRole('button', { name: 'Close', exact: true })], ['agent name', agents.getByPlaceholder('Agent name (e.g. Stage Rack)')], ['add agent', agents.getByRole('button', { name: 'Add agent', exact: true })], ['last remove', remove()]]);
    await remove().click(); const confirm = dialog('Remove capture agent?'); await confirm.waitFor();
    await resizeOpen(confirm, 'capture-confirm', () => [['title', confirm.locator('[data-slot="dialog-title"]')], ['description', confirm.locator('[data-slot="dialog-description"]')], ['cancel', confirm.getByRole('button', { name: 'Cancel', exact: true })], ['remove action', confirm.getByRole('button', { name: 'Remove agent', exact: true })]]);
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click(); await confirm.waitFor({ state: 'hidden' }); await close(agents);
    await page.route('**/api/agents', async route => { if (route.request().method() === 'GET') await route.fulfill({ json: { agents: [] } }); else await route.continue(); });
    await page.getByRole('button', { name: 'Manage devices', exact: true }).click(); await agents.waitFor(); await until(async () => await agents.getByRole('button', { name: /^Remove Rehearsal capture / }).count() === 0, 'empty agents fixture');
    await resizeOpen(agents, 'capture-empty', () => [['title', agents.locator('[data-slot="dialog-title"]')], ['close', agents.getByRole('button', { name: 'Close', exact: true })], ['agent name', agents.getByPlaceholder('Agent name (e.g. Stage Rack)')], ['add agent', agents.getByRole('button', { name: 'Add agent', exact: true })]]);
    await close(agents); await page.unroute('**/api/agents');
    checks.push(`${zoom * 100}%: Capture agents long roster, empty view and nested removal confirmation retain reachable controls without deleting devices`);

    await page.goto(base); await recordBundle(`${zoom * 100}-channels-bundle`); await page.getByRole('button', { name: 'Open Notes', exact: true }).click(); await page.getByRole('button',{name:/^Open workspace:/}).first().click();
    const notes = dialog('Notes workspace'); await notes.waitFor();
    await resizeOpen(notes, 'notes', () => [['title', notes.locator('[data-slot="dialog-title"]')], ['close', notes.getByRole('button', { name: 'Close', exact: true })], ['draft', notes.getByLabel('Notes draft text', { exact: true })], ['publish footer', notes.getByRole('button', { name: 'Present now', exact: true })]]);
    if (zoom === 1) {
      const dock = page.getByRole('navigation', { name: 'Channel toolbar', exact: true });
      await dock.getByRole('button', { name: 'Expand toolbar', exact: true }).click(); await dock.getByRole('button', { name: 'Reset toolbar position', exact: true }).click(); await page.waitForTimeout(200);
      const original = await notes.elementHandle(), beforePanel = await panel(notes).boundingBox(), beforeDock = await dock.boundingBox();
      const grip = await dock.getByRole('button', { name: 'Move toolbar', exact: true }).boundingBox();
      const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, 260, { steps: 18 }); await page.mouse.up(); await page.waitForTimeout(300);
      const afterDock = await dock.boundingBox(); assert(afterDock.y < beforeDock.y - 250, 'Real pointer drag moves the dock while Notes stays open');
      assert.equal(await original.evaluate(element => element.isConnected), true);
      await inspect(notes, '100-notes-moved-dock-1280x800', [['title', notes.locator('[data-slot="dialog-title"]')], ['close', notes.getByRole('button', { name: 'Close', exact: true })], ['draft', notes.getByLabel('Notes draft text', { exact: true })], ['publish footer', notes.getByRole('button', { name: 'Present now', exact: true })]]);
      const movedPanel = await panel(notes).boundingBox(); assert.deepEqual(movedPanel, beforePanel, 'Notes keeps its full-height bounds while the dock floats over it');
      await dock.getByRole('button', { name: 'Reset toolbar position', exact: true }).click(); await page.waitForTimeout(300);
      checks.push('A real dock drag leaves the full-height Notes workspace stable; resetting preserves its layout');
    }
    const expandDock = page.getByRole('button', { name: 'Expand toolbar', exact: true }); if (await expandDock.count()) await expandDock.click();
    const appearance = notes.getByRole('button', { name: 'Slide appearance', exact: true }); if (await appearance.getAttribute('aria-expanded') !== 'true') await appearance.click();
    await notes.getByRole('button', { name: 'Choose image', exact: true }).click(); const picker = dialog('Choose a slide background'); await picker.waitFor();
    await resizeOpen(picker, 'media-picker', () => [['title', picker.locator('[data-slot="dialog-title"]')], ['close', picker.getByRole('button', { name: 'Close', exact: true })], ['search', picker.getByRole('searchbox', { name: 'Search images', exact: true })], ['cancel footer', picker.getByRole('button', { name: 'Cancel', exact: true })]]);
    await close(picker); await close(notes);
    await page.getByRole('button', { name: 'Open Scripture', exact: true }).click(); await page.getByRole('button', { name: 'Open listening controls', exact: true }).click();
    const listening = page.locator('[data-slot="popover-content"].listen-panel'); await listening.waitFor();
    await resizeOpen(listening, 'listening-popup', () => [['title', listening.getByRole('heading', { name: 'Lumen Listen', exact: true })], ['close', listening.getByRole('button', { name: 'Close listening controls', exact: true })], ['mode', listening.getByLabel('Listening mode', { exact: true })], ['start', listening.getByRole('button', { name: 'Start listening', exact: true })], ['settings', listening.getByRole('button', { name: 'Listening settings', exact: true })]]);
    await listening.getByRole('button', { name: 'Close listening controls', exact: true }).click();
    checks.push(`${zoom * 100}%: Notes, nested Media picker and listening popup remain usable while open and resized`);
    assert.deepEqual(await json(await request.get(`${base}/api/content`)), before.content, 'No settings or published content were saved');
    assert.deepEqual(await json(await request.get(`${base}/api/studio`)), before.studio, 'No production state changed');
    assert.deepEqual(await json(await request.get(`${base}/api/agents`)), before.agents, 'No device was created or removed');
    assert.equal(await page.evaluate(() => window.__captureAttempts), 0); await context.close(); context = null;
  }
  assert.deepEqual(forbidden, []); assert.deepEqual(errors, []);
  await fs.writeFile(path.join(artifacts, 'report.json'), JSON.stringify({ baseline, issues, checks, samples }, null, 2));
  if (!baseline) assert.deepEqual(issues, [], 'All dialogs and popup controls remain in view and reachable');
  console.log(JSON.stringify({ ok: issues.length === 0, baseline, issues, checks, artifacts }, null, 2));
} catch (error) {
  await fs.writeFile(path.join(artifacts, 'failure-dom.json'), JSON.stringify(await page?.evaluate(() => [...document.querySelectorAll('[role="dialog"],[data-slot="dialog-content"],[data-slot="popover-content"]')].map(element => ({ markup: element.outerHTML, rect: element.getBoundingClientRect().toJSON(), computed: { display: getComputedStyle(element).display, visibility: getComputedStyle(element).visibility, opacity: getComputedStyle(element).opacity } }))).catch(() => []), null, 2));
  if (page) await screenshot('failure.png').catch(() => {});
  await fs.writeFile(path.join(artifacts, 'failure.txt'), `${error.stack}\nIssues: ${JSON.stringify(issues)}\nSamples: ${JSON.stringify(samples)}\nErrors: ${errors.join('\n')}\n${logs}`);
  console.error(JSON.stringify({ ok: false, error: error.stack, issues, checks, artifacts }, null, 2)); process.exitCode = 1;
} finally {
  await context?.close(); if (server && server.exitCode === null && server.signalCode === null) await new Promise(resolve => { server.once('exit', resolve); server.kill('SIGTERM'); setTimeout(() => { if (server.exitCode === null) server.kill('SIGKILL'); }, 6000).unref(); });
  await fs.rm(directory, { recursive: true, force: true });
}
