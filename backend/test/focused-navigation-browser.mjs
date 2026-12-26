// Disposable station only: verifies navigation, everyone's first page, one
// shared Outputs panel and actual Program recording without cameras,
// microphones or external streams.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-focused-navigation-');
const artifacts = await testTempDir('lumen-focused-navigation-report-');
const port = Number(process.env.LUMEN_FOCUSED_NAVIGATION_TEST_PORT || 3503), base = `http://127.0.0.1:${port}`;
const executablePath = process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
await new Promise((resolve, reject) => { const socket = net.createServer(); socket.once('error', reject); socket.listen(port, '127.0.0.1', () => socket.close(resolve)); });
let server, browser, page, logs = '';
const errors = [];
async function until(check, label, timeout = 30000) {
  const started = Date.now(); let last;
  while (Date.now() - started < timeout) {
    try { if (await check()) return; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root,
    env: { ...environment, NODE_ENV: 'production', PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base, LUMEN_CHROME_PATH: executablePath }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', b => { logs += b; }); server.stderr.on('data', b => { logs += b; });
  await until(async () => (await fetch(`${base}/api/studio`, { signal: AbortSignal.timeout(1000) })).ok, 'station ready');
  browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  const request = context.request;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const get = async url => (await request.get(`${base}/api/${url}`)).json();
  const fixture = { version: 2, updatedAt: new Date().toISOString(), settings: {}, music: { mode: 'off' },
    channels: [{ id: 'prayer', name: 'Prayer marathon', kind: 'presentation', playlistId: 'prayers', defaultMode: 'manual' },
      { id: 'scripture', name: 'Scripture', kind: 'scripture', playlistId: 'scriptures', defaultMode: 'manual' }],
    playlists: [{ id: 'prayers', name: 'Prayer marathon', items: [{ id: 'point_1', type: 'text', title: 'Prayer for the nation', body: 'Let justice roll on like a river.', durationMs: 120000 }] },
      { id: 'scriptures', name: 'Scripture', items: [] }],
    sources: [{ id: 'prayer_source', kind: 'channel', ref: 'prayer' }, { id: 'scripture_source', kind: 'channel', ref: 'scripture' }],
    destinations: [], routes: [], program: { programSourceId: 'prayer_source', previewSourceId: null } };
  await withStationNotes(request, base, fixture);
  const seeded = await request.put(`${base}/api/content`, { data: fixture });
  assert.equal(seeded.status(), 200, await seeded.text());
  const original = await get('studio');
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  const header = () => page.locator('.lumen-header:visible');
  const toolbar = () => header().getByLabel('Shared Program controls', { exact: true });
  const outputs = () => page.getByRole('dialog', { name: 'Outputs', exact: true });
  const controls = async () => {
    for (const label of ['Open Outputs', 'Open Go Live controls', 'More Program controls'])
      assert.equal(await toolbar().getByRole('button', { name: label, exact: true }).isVisible(), true, label);
    assert.equal(await header().getByRole('button', { name: 'Set up Program screen', exact: true }).count(), 0, 'Screen setup is in the shared Outputs panel');
    assert.equal(await header().getByRole('button', { name: 'Open Lumen Share', exact: true }).count(), 0, 'Share setup is in the shared Outputs panel');
    assert.equal(await header().locator('.engine-indicator,.program-name').count(), 0, 'Header contains actions rather than production status');
    assert.doesNotMatch(await header().innerText(), /\b\d+(?:\.\d+)?\s*fps\b|\b\d{2}:\d{2}:\d{2}\b/i, 'FPS and elapsed clocks belong in the status bar');
  };
  const openOutputs = async () => {
    await toolbar().getByRole('button', { name: 'Open Outputs', exact: true }).click();
    await outputs().waitFor();
    assert.equal(await page.getByRole('dialog').count(), 1, 'Only one output configuration dialog is mounted');
    await outputs().getByRole('button', { name: 'Add screen', exact: true }).waitFor();
  };
  const closeOutputs = () => outputs().getByRole('button', { name: 'Close', exact: true }).click();
  const checkBounds = async (width, suffix) => {
    await page.setViewportSize({ width, height: width < 800 ? 950 : 982 });
    if (suffix === 'studio' && width < 800) {
      const collapse = page.getByRole('button', { name: 'Collapse inspector', exact: true });
      if (await collapse.isVisible()) await collapse.click();
      await page.locator('.studio-app').evaluate(el => { el.scrollTop = 0; });
    }
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await controls();
    assert.equal(await header().evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, `Header fits at ${width}px`);
    const outside = await header().locator('button:visible').evaluateAll(buttons => buttons.filter(button => {
      const rect = button.getBoundingClientRect(); return rect.left < -1 || rect.right > innerWidth + 1;
    }).map(button => button.getAttribute('aria-label') || button.textContent));
    assert.deepEqual(outside, [], `Header actions stay inside ${width}px viewport`);
    if (suffix === 'studio') {
      const footer = await page.getByTestId('production-statusbar').boundingBox();
      const viewport = page.viewportSize();
      assert.ok(footer && footer.y >= 0 && footer.y + footer.height <= viewport.height + 1, `Production status remains visible at ${width}px`);
      const dock = await page.getByRole('navigation', { name: 'Channel toolbar', exact: true }).boundingBox();
      assert.ok(dock && dock.y + dock.height <= footer.y - 7, `Channel toolbar clears the production status strip at ${width}px`);
    }
    await page.screenshot({ path: path.join(artifacts, `${suffix}-${width}.png`), fullPage: width < 800 });
  };

  // An owner starts in Studio; Send to Program lives on the channel pages.
  await page.getByRole('navigation', { name: 'Channel toolbar', exact: true }).getByRole('button', { name: 'Open Presentation', exact: true }).click();
  await page.getByRole('button', { name: 'Send to Program', exact: true }).waitFor();
  await controls();
  assert.equal(await header().getByRole('button', { name: 'Send to Program', exact: true }).count(), 0, 'Presenting stays in the channel workspace');
  await openOutputs();
  assert.equal((await get('studio/status')).state, 'offline', 'Inspecting Outputs does not start Program');
  assert.equal((await get('studio')).revision, original.revision, 'Inspecting Outputs does not change routing');
  await outputs().getByRole('button', { name: 'More Program output options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Set up Program screen', exact: true }).click();
  await outputs().getByRole('heading', { name: 'Program output', exact: true }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 1, 'Screen setup stays inside the same Outputs dialog');
  assert.equal((await get('studio/status')).state, 'offline', 'Inspecting display setup does not start Program');
  await outputs().getByRole('button', { name: 'All screens', exact: true }).click();
  await closeOutputs();
  await page.getByRole('button', { name: 'Send to Program', exact: true }).click();
  await until(async () => (await get('studio/status')).state === 'running', 'Send to Program starts renderer');
  const presented = await get('studio');
  assert.ok(presented.program?.id.startsWith('presentation_'));
  assert.equal(presented.scenes.length, original.scenes.length + 1);
  assert.deepEqual(presented.scenes.slice(0, original.scenes.length), original.scenes, 'Existing scenes survive quick presentation');
  assert.deepEqual(presented.outputs, original.outputs, 'Quick presentation preserves screen routing');
  assert.equal(presented.mainAudioSourceId, original.mainAudioSourceId, 'Quick presentation preserves Main');
  assert.equal(await page.getByRole('button', { name: 'On Program', exact: true }).isDisabled(), true);
  assert.equal((await request.post(`${base}/api/studio/command`, { data: { revision: presented.revision, command: { type: 'take', sceneId: original.scenes[0].id } } })).status(), 200);
  await page.getByRole('button', { name: 'Send to Program', exact: true }).click();
  await until(async () => !!(await get('studio')).program?.id.startsWith('presentation_'), 'return to presentation');
  assert.equal((await get('studio')).scenes.length, presented.scenes.length, 'Dedicated presentation scene is reused');
  assert.deepEqual((await get('studio')).channelScenes, [{ channelId: 'prayer', sceneId: presented.program.id }], 'The new scene is linked to its channel');

  await toolbar().getByRole('button', { name: 'Record Program', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start recording', exact: true }).click();
  await until(async () => !!(await get('studio/status')).recording, 'record starts outside Studio');
  const recordingId = (await get('studio/status')).recording.id;
  assert.doesNotMatch(await toolbar().getByRole('button', { name: 'Stop recording Program', exact: true }).innerText(), /\d{2}:\d{2}/, 'Record action has a stable label');
  await page.getByRole('button', { name: 'Open Production Studio', exact: true }).click();
  await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
  await controls();
  assert.equal((await get('studio/status')).recording.id, recordingId, 'Navigation preserves recording');
  const footer = page.getByTestId('production-statusbar');
  await footer.waitFor();
  await footer.getByTestId('program-engine-status').filter({ hasText: 'Engine running' }).waitFor();
  await until(async () => /\d+(?:\.\d+)?\s*fps/.test(await footer.getByTestId('program-fps').innerText()), 'real engine FPS in footer');
  assert.equal(await footer.getByTestId('memory-usage').innerText(), 'Unavailable', 'Browser does not claim native desktop memory readings');
  assert.equal(await footer.getByTestId('live-elapsed').innerText(), 'Off air', 'Recording does not imply broadcasting');
  await until(async () => /^\d{2}:\d{2}:\d{2}$/.test(await footer.getByTestId('recording-elapsed').innerText()) && await footer.getByTestId('recording-elapsed').innerText() !== '00:00:00', 'recording elapsed clock ticks');
  const summary = page.getByTestId('outputs-summary');
  await summary.waitFor();
  assert.equal(await summary.locator('input,select').count(), 0, 'Studio output destinations are read-only');
  assert.deepEqual(await summary.locator('button').allInnerTexts(), ['Configure in Outputs'], 'The summary only links to Outputs');
  assert.equal(await page.getByRole('button', { name: 'Add screen', exact: true }).count(), 0, 'Configuration is absent from the lower workspace');
  await openOutputs();
  await outputs().getByRole('button', { name: 'Add screen', exact: true }).waitFor();
  const firstOutput = presented.outputs[0];
  await outputs().getByRole('button', {name:`Set up ${firstOutput.name} display`,exact:true}).click();
  await outputs().getByRole('group', { name: `${firstOutput.name} route`, exact: true }).getByRole('radio', { name: new RegExp(`^${original.scenes[0].name}`) }).check();
  await until(async () => (await get('studio')).outputs.find(item => item.id === firstOutput.id)?.mode === 'scene', 'shared panel pins output');
  await closeOutputs();
  await summary.getByText(original.scenes[0].name, { exact: false }).waitFor();
  for (const width of [1512, 1280, 768, 375]) {
    await checkBounds(width, 'studio');
    assert.equal(await footer.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, `Footer fits at ${width}px`);
  }
  await page.setViewportSize({ width: 1512, height: 982 });
  await page.getByRole('link', { name: 'Open Media library', exact: true }).click();
  await page.getByTestId('media-library').waitFor();
  await controls();
  assert.equal((await get('studio/status')).recording.id, recordingId, 'Media preserves recording');
  await openOutputs();
  await outputs().getByRole('button', {name:`Set up ${firstOutput.name} display`,exact:true}).click();
  assert.equal(await outputs().getByRole('group', { name: `${firstOutput.name} route`, exact: true }).getByRole('radio', { name: new RegExp(`^${original.scenes[0].name}`) }).isChecked(), true, 'Same saved routing is visible in another workspace');
  await outputs().getByRole('tab', { name: 'Share a link', exact: true }).click();
  await outputs().getByRole('heading', { name: 'Share a viewing link', exact: true }).waitFor();
  await outputs().getByRole('button', { name: 'Create output link', exact: true }).click();
  await outputs().getByLabel('View-only link', { exact: true }).waitFor();
  const link = await outputs().getByLabel('View-only link', { exact: true }).inputValue();
  assert.match(link, /\/output\/program#/);
  assert.equal(await page.getByRole('dialog').count(), 1, 'Sharing also uses the same dialog');
  await outputs().getByRole('tab', { name: 'Screens', exact: true }).click();
  await outputs().getByRole('button', { name: 'More Program output options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Set up Program screen', exact: true }).click();
  await outputs().getByRole('heading', { name: 'Where should it appear?', exact: true }).waitFor();
  await closeOutputs();
  await toolbar().getByRole('button', { name: 'Stop recording Program', exact: true }).click();
  await until(async () => !(await get('studio/status')).recording, 'record stops from Media');
  await until(async () => (await get('studio/recordings')).some(item => item.id === recordingId && item.status === 'complete'), 'real recording finalized');
  await page.goto(`${base}/studio?output=${encodeURIComponent(firstOutput.id)}&returnTo=${encodeURIComponent('/media')}`);
  await outputs().waitFor();
  await until(() => page.url().includes('/studio?') && !new URL(page.url()).searchParams.has('output'), 'Media output reference normalizes the route');
  assert.equal(new URL(page.url()).searchParams.get('returnTo'), '/media');
  assert.equal(await page.getByRole('dialog').count(), 1, 'Media output reference opens the same shared dialog');
  await until(() => page.evaluate(id => document.activeElement?.closest('[data-output-id]')?.getAttribute('data-output-id') === id, firstOutput.id), 'Media output reference focuses its named destination');
  await closeOutputs();
  await page.getByRole('link', { name: 'Back to Media', exact: true }).click();
  await page.getByTestId('media-library').waitFor();
  await toolbar().getByRole('button', { name: 'Open Go Live controls', exact: true }).click();
  await page.getByRole('dialog', { name: 'Go Live', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close Go Live controls', exact: true }).click();
  await page.getByRole('navigation', { name: 'Channel toolbar', exact: true }).getByRole('button', { name: 'Open Scripture', exact: true }).click();
  await page.getByRole('heading', { name: 'Find a passage', exact: true }).waitFor();
  await controls();
  await openOutputs(); await closeOutputs();
  await page.getByRole('navigation', { name: 'Channel toolbar', exact: true }).getByRole('button', { name: 'Open Presentation', exact: true }).click();
  await page.getByRole('button', { name: 'On Program', exact: true }).waitFor();
  for (const width of [1512, 1280, 768, 375]) await checkBounds(width, 'presentation');
  await openOutputs();
  assert.equal(await outputs().evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, 'Shared Outputs panel fits mobile');
  await page.screenshot({ path: path.join(artifacts, 'outputs-mobile.png'), fullPage: true });
  await closeOutputs();
  const output = await context.newPage(); await output.goto(`${base}/studio/output/program`);
  assert.equal(await output.getByLabel('Shared Program controls', { exact: true }).count(), 0, 'Public Program has no operator controls');
  assert.equal(await output.getByTestId('production-statusbar').count(), 0, 'Public Program has no operator status strip');

  // Everyone's own page: where they start, and where home leads. The role arrives
  // late here, as from a slow station, so a page that opens without waiting for it
  // shows up on every run.
  const recordPages = () => {
    const pages = window.pagesSeen = [], names = { '.lumen-login': 'Sign-in form', '.studio-loading': 'Studio access', '.studio-app': 'Studio', '.settings-app': 'Settings', '.lumen-main': 'Channel' };
    new MutationObserver(() => {
      const shown = Object.keys(names).find(selector => document.querySelector(selector));
      if (shown && pages.at(-1) !== names[shown]) pages.push(names[shown]);
    }).observe(document, { childList: true, subtree: true });
  };
  const arrival = async tab => ({ address: new URL(tab.url()).pathname, pages: await tab.evaluate(() => window.pagesSeen) });
  // The dock shows once the role is known: from then on the page has settled.
  const settled = tab => tab.getByRole('navigation', { name: 'Channel toolbar', exact: true }).waitFor();
  const signIn = async (tab, username, password) => {
    await tab.getByLabel('Username', { exact: true }).fill(username);
    await tab.getByLabel('Password', { exact: true }).fill(password);
    await tab.getByRole('button', { name: 'Sign in', exact: true }).click();
    await settled(tab);
  };
  const signOut = async tab => {
    await tab.getByRole('button', { name: /^Account menu for / }).click();
    await tab.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await tab.getByRole('dialog', { name: 'Sign out?', exact: true }).getByRole('button', { name: 'Sign out', exact: true }).click();
    await tab.locator('.lumen-login').waitFor();
  };
  const start = async (username, password, { form = false } = {}) => {
    const person = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    if (!form) assert.equal((await person.request.post(`${base}/api/auth/login`, { data: { username, password } })).status(), 200);
    await person.addInitScript(recordPages);
    await person.route('**/api/auth/me', async route => { await new Promise(resolve => setTimeout(resolve, 300)); await route.continue().catch(() => {}); });
    const tab = await person.newPage(); tab.on('pageerror', error => errors.push(error.message));
    await tab.goto(base);
    if (form) await signIn(tab, username, password); else await settled(tab);
    return tab;
  };
  for (const [username, grants] of [['viewer', []], ['scripture-author', [['scripture', 'author']]], ['author', [['*', 'author']]]]) {
    const created = await request.post(`${base}/api/users`, { data: { username, password: 'test-pass', displayName: username } });
    assert.equal(created.status(), 200, await created.text());
    const { user } = await created.json();
    for (const [channelId, role] of grants) assert.equal((await request.post(`${base}/api/users/${user.id}/grants`, { data: { channelId, role } })).status(), 200);
  }
  const studio = { address: '/studio', page: 'Studio', back: 'Back to Studio' }, channels = { address: '/', page: 'Channel', back: 'Back to channels' };
  for (const [username, password, home] of [['admin', 'admin', studio], ['author', 'test-pass', studio], ['scripture-author', 'test-pass', channels], ['viewer', 'test-pass', channels]])
    for (const form of [false, true]) {
      const tab = await start(username, password, { form }), pages = form ? ['Sign-in form', home.page] : [home.page];
      assert.deepEqual(await arrival(tab), { address: home.address, pages }, `First page of ${username}, ${form ? 'from the sign-in form' : 'already signed in'}`);
      for (const link of ['Lumen home', home.back]) {
        await tab.keyboard.press('Control+Comma');
        await tab.getByRole('link', { name: link, exact: true }).click();
        await settled(tab); pages.push('Settings', home.page);
        assert.deepEqual(await arrival(tab), { address: home.address, pages }, `“${link}” in Settings leads ${username} to their own page`);
      }
      await tab.context().close();
    }

  // Whoever signs in after someone signed out of Studio did not choose Studio.
  const shared = await start('admin', 'admin'), turns = ['Studio'];
  for (const [username, home] of [['author', studio], ['scripture-author', channels]]) {
    await signOut(shared); await signIn(shared, username, 'test-pass'); turns.push('Sign-in form', home.page);
    assert.deepEqual(await arrival(shared), { address: home.address, pages: turns }, `${username} signs in where someone signed out of Studio`);
  }
  const explanation = tab => tab.getByText('Your account needs an author or owner role for all channels.', { exact: true });
  // From the dock they do choose it, and it explains why it is closed to them.
  await shared.getByRole('button', { name: 'Open Production Studio', exact: true }).click();
  await explanation(shared).waitFor();
  await shared.context().close();

  const viewer = await start('viewer', 'test-pass');
  assert.equal(await viewer.getByRole('button', { name: 'Open Outputs', exact: true }).count(), 0, 'Unprivileged viewer cannot configure outputs');
  assert.equal((await viewer.request.post(`${base}/api/studio/command`, { data: { revision: (await get('studio')).revision, command: { type: 'blank', outputId: firstOutput.id, blanked: true } } })).status(), 403);
  await viewer.goto(`${base}/studio`);
  await explanation(viewer).waitFor();
  assert.equal((await arrival(viewer)).address, '/studio', 'Opening Studio on purpose explains why it is closed to them');
  await viewer.getByRole('button', { name: 'Back to Present', exact: true }).click();
  await viewer.locator('.lumen-main').waitFor();
  assert.equal((await arrival(viewer)).address, '/', 'The explanation leads back to the channel page');
  // The browser still remembers them here, but their session has ended.
  assert.equal((await viewer.request.post(`${base}/api/auth/logout`)).status(), 200);
  await viewer.goto(`${base}/studio`); await signIn(viewer, 'viewer', 'test-pass');
  await explanation(viewer).waitFor();
  assert.equal((await arrival(viewer)).address, '/studio', 'So does signing in on a Studio page they opened themselves');
  await viewer.context().close();

  // Settings opened with its shortcut before the role is known stays open. Its
  // way back shows only once it is known where that leads.
  const author = await start('author', 'test-pass'), wayBack = author.locator('.settings-back');
  let sendRole; const held = new Promise(resolve => { sendRole = resolve; });
  await author.route('**/api/auth/me', async route => { await held; await route.continue(); });
  const role = author.waitForResponse('**/api/auth/me'); role.catch(() => { /* A failed check below ends it, and is what to report. */ });
  await author.goto(base); await author.keyboard.press('Control+Comma');
  await author.locator('.settings-app').waitFor();
  assert.equal(await wayBack.isVisible(), false, 'No way back shows before its destination is known');
  sendRole(); await (await role).finished(); await author.waitForTimeout(300);
  assert.deepEqual(await arrival(author), { address: '/settings', pages: ['Settings'] }, 'A page opened during the launch is not replaced');
  assert.equal((await wayBack.innerText()).trim(), 'Back to Studio');
  await author.context().close();
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'PASS', artifacts, checks: ['focused header and contextual presentation action', 'one shared Outputs dialog across Presentation/Studio/Media/Worship', 'inspect settings without starting Program', 'routing persistence and read-only lower destinations', 'real recording across workspaces', 'footer engine/FPS/connection and honest memory fallback', 'separate recording/live clocks', 'Program share and display setup', 'responsive header/footer/dialog', 'public and viewer isolation', 'first page by role, already signed in and from the sign-in form', 'logo, Settings and signing in after a sign-out lead to that page'] }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png'), fullPage: true, mask: [page.locator('[data-team-private]')] }).catch(() => {});
  console.error(logs.slice(-6000)); console.error(`Artifacts: ${artifacts}`); throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) { const exit = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await Promise.race([exit, new Promise(resolve => setTimeout(resolve, 6000))]); }
  await fs.rm(directory, { recursive: true, force: true });
}
