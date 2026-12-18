// Real operator Multiview docking regression against an isolated station.
// Verifies drag-to-edge drop zones, left/right docking across Presentation,
// Scripture, Lyrics, Timer, and Notes (library + open Notes editor), adaptive
// stacked/side-by-side layout, resize divider, toolbar clearance, Studio &
// narrow-viewport fallback, reload persistence, and zero WebRTC reconnects.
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
const dir = await testTempDir('lumen-multiview-dock-');
const port = Number(process.env.LUMEN_MULTIVIEW_DOCK_TEST_PORT ?? 3439);
const base = `http://127.0.0.1:${port}`;

await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(port, '127.0.0.1', () => probe.close(resolve));
});

let logs = '', browser, page, request;
const checks = [], errors = [];
const server = spawn(process.execPath, ['backend/dist/server.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: dir, LUMEN_RENDERER_URL: base },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', data => { logs += data; });
server.stderr.on('data', data => { logs += data; });

async function until(fn, label, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 140));
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}

async function settled(target = page) {
  await target.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

try {
  await until(async () => (await fetch(`${base}/api/studio`, { signal: AbortSignal.timeout(1500) })).ok, 'station ready');
  browser = await chromium.launch({
    executablePath: process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  request = context.request;
  await context.addInitScript(() => {
    const NativePeer = window.RTCPeerConnection;
    window.__multiviewPeers = [];
    window.RTCPeerConnection = class extends NativePeer {
      constructor(...args) { super(...args); window.__multiviewPeers.push(this); }
    };
  });

  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const getStudio = async () => (await request.get(`${base}/api/studio`)).json();
  const saveStudio = async mutate => {
    const state = await getStudio();
    mutate(state);
    const response = await request.put(`${base}/api/studio`, { data: state });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  const command = async cmd => {
    const state = await getStudio();
    const response = await request.post(`${base}/api/studio/command`, { data: { revision: state.revision, command: cmd } });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };

  // Preserve the permanent Notes channel and add Presentation, Scripture, Lyrics, and Timer.
  const currentContent = await (await request.get(`${base}/api/content`)).json();
  const existingKinds = new Set(currentContent.channels.map(c => c.kind));
  const channels = [...currentContent.channels];
  const playlists = [...currentContent.playlists];
  for (const kind of ['presentation', 'scripture', 'lyrics', 'timer']) {
    if (existingKinds.has(kind)) continue;
    const id = `ch_${kind}`;
    const playlistId = `pl_${kind}`;
    channels.push({ id, name: kind[0].toUpperCase() + kind.slice(1), kind, playlistId, defaultMode: 'manual' });
    playlists.push({
      id: playlistId,
      name: kind,
      items: kind === 'presentation' ? [
        { id: 'slide_1', type: 'text', title: 'Sunday Welcome', body: 'Welcome to worship', durationMs: 60000, background: { kind: 'color', color: '#142522' } },
        { id: 'slide_2', type: 'text', title: 'Announcements', body: 'Midweek prayer at 7pm', durationMs: 60000, background: { kind: 'color', color: '#23283a' } },
      ] : [],
    });
  }
  const seeded = await request.put(`${base}/api/content`, { data: { ...currentContent, channels, playlists } });
  assert.equal(seeded.status(), 200, await seeded.text());

  await saveStudio(state => {
    state.scenes = [
      { id: 'red', name: 'Main Cam', background: '#d52a30', layers: [] },
      { id: 'green', name: 'Scripture', background: '#20b66a', layers: [] },
      { id: 'blue', name: 'Notes', background: '#245cdb', layers: [] },
    ];
    state.previewSceneId = 'green';
    state.masterMuted = false;
    state.masterVolume = 0.8;
  });
  await command({ type: 'take', sceneId: 'red' });
  assert.equal((await request.post(`${base}/api/studio/engine/start`, { timeout: 55000 })).status(), 200);
  await until(async () => (await (await request.get(`${base}/api/studio/status`)).json()).state === 'running', 'studio engine running', 50000);

  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);

  const toolbar = page.getByRole('navigation', { name: 'Channel toolbar' });
  await toolbar.waitFor();

  // Open Presentation channel and open Multiview (starts floating).
  await page.locator('.channel-group-main').filter({ hasText: 'Presentation' }).first().click();
  await settled();
  await page.getByRole('button', { name: 'Open Multiview', exact: true }).click();
  const mv = page.getByTestId('floating-multiview');
  const board = page.getByTestId('studio-multiview');
  await mv.waitFor();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'float', 'Multiview opens floating by default');

  const readyVideo = video => until(() => video.evaluate(el => el.readyState >= 2 && el.videoWidth > 0), 'live Multiview video');
  await readyVideo(board.locator('.multiview-atlas > video'));
  await readyVideo(board.getByTestId('multiview-preview').locator('video'));
  await readyVideo(board.getByTestId('multiview-program').locator('video'));
  await until(() => page.evaluate(() => window.__multiviewPeers.filter(p => p.connectionState === 'connected').length === 3), '3 WebRTC peers connected');
  await page.evaluate(() => { window.__connectedBeforeDock = window.__multiviewPeers.filter(p => p.connectionState === 'connected'); });
  const mvHandle = await mv.elementHandle();

  // 1. Drag floating Multiview to the right edge -> drop zone lights up -> drop docks right.
  const grip = mv.getByRole('button', { name: 'Move Multiview', exact: true });
  const gripRect = await grip.boundingBox();
  await page.mouse.move(gripRect.x + gripRect.width / 2, gripRect.y + gripRect.height / 2);
  await page.mouse.down();
  await page.mouse.move(1495, 220, { steps: 10 });
  await settled();

  const rightDrop = page.getByTestId('multiview-drop-zone-right');
  await rightDrop.waitFor();
  assert.match(await rightDrop.getAttribute('class') ?? '', /is-active/, 'Right drop zone activates near right edge');
  await page.screenshot({ path: path.join(dir, 'dock-dropzone-right.png') });

  await page.mouse.up();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'right', 'Releasing inside right drop zone docks Multiview right');
  assert.equal(await mvHandle.evaluate(el => el.isConnected), true, 'Docking reuses the same DOM node without remounting');
  assert.equal(await page.evaluate(() => window.__connectedBeforeDock.length === 3 && window.__connectedBeforeDock.every(p => p.connectionState === 'connected')), true, 'Docking keeps all 3 live WebRTC peers connected without dropping streams');
  assert.equal(await mv.getByRole('button', { name: 'Dock Multiview right', exact: true }).getAttribute('aria-pressed'), 'true', 'Dock right button reflects active state');
  assert.equal(await mv.getByRole('button', { name: 'Float Multiview', exact: true }).getAttribute('aria-pressed'), 'false', 'Float button is inactive while docked');

  const rightDockedBox = await mv.boundingBox();
  const mainRect = await page.locator('.lumen-main-workspace').boundingBox();
  const toolbarRect = await toolbar.boundingBox();
  assert.ok(Math.abs(rightDockedBox.x + rightDockedBox.width - 1512) <= 2, 'Docked right Multiview sits flush against right edge');
  assert.ok(rightDockedBox.width >= 300 && rightDockedBox.width <= 400, `Docked width defaults cleanly (got ${rightDockedBox.width})`);
  assert.ok(Math.abs(rightDockedBox.y - mainRect.y) <= 2, 'Docked Multiview aligns cleanly below WorkspaceHeader');
  assert.ok(mainRect.x + mainRect.width <= rightDockedBox.x + 2, 'Channel workspace reflows cleanly left of docked Multiview');
  assert.ok(toolbarRect.x + toolbarRect.width <= rightDockedBox.x + 2, 'Floating toolbar stays clear of right-docked Multiview');
  assert.match(await board.getAttribute('class') ?? '', /is-stacked/, 'Narrow docked Multiview uses stacked monitor layout');

  const previewBox = await board.getByTestId('multiview-preview').locator('.multiview-monitor').boundingBox();
  const programBox = await board.getByTestId('multiview-program').locator('.multiview-monitor').boundingBox();
  assert.ok(programBox.y > previewBox.y + previewBox.height - 2, 'Stacked rail places Program cleanly below Preview');
  assert.ok(await board.evaluate(el => el.scrollWidth <= el.clientWidth + 2), 'Docked Multiview has no horizontal overflow');
  await page.screenshot({ path: path.join(dir, 'docked-right-presentation.png') });
  checks.push('drag-to-right-edge drop zone, right dock reflow, stacked monitor rail, toolbar clearance, zero WebRTC reconnect');

  // 2. Shared docking persists across Scripture, Lyrics, Timer, and Notes (Library + open NotesWorkspaceDialog).
  await page.locator('.channel-group-main').filter({ hasText: 'Scripture' }).first().click();
  await page.getByLabel('Search scripture', { exact: true }).waitFor();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'right', 'Docking stays right on Scripture');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), 'Scripture has no horizontal overflow when docked');
  // Typing Space inside Scripture search must never trigger a Studio Cut.
  const beforeSearchSpace = await getStudio();
  const searchInput = page.getByLabel('Search scripture', { exact: true });
  await searchInput.focus();
  await searchInput.type('Psalm 23');
  await page.waitForTimeout(160);
  assert.equal((await getStudio()).program.id, beforeSearchSpace.program.id, 'Typing Space in Scripture never triggers docked Multiview Cut');
  await page.screenshot({ path: path.join(dir, 'docked-right-scripture.png') });

  await page.locator('.channel-group-main').filter({ hasText: 'Lyrics' }).first().click();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'right', 'Docking stays right on Lyrics');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), 'Lyrics has no horizontal overflow when docked');
  await page.screenshot({ path: path.join(dir, 'docked-right-lyrics.png') });

  await page.locator('.channel-group-main').filter({ hasText: 'Timer' }).first().click();
  await page.locator('.timer-workspace').waitFor();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'right', 'Docking stays right on Timer');
  const editTimerBtn = page.getByRole('button', { name: 'Edit timer' }).first();
  if (await editTimerBtn.isVisible()) { await editTimerBtn.click(); await settled(); }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), 'Timer with inspector has no horizontal overflow when docked');
  await page.screenshot({ path: path.join(dir, 'docked-right-timer.png') });

  // Notes library + open NotesWorkspaceDialog
  await page.locator('.channel-group-main').filter({ hasText: 'Notes' }).first().click();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'right', 'Docking stays right on Notes Library');
  const newNoteBtn = page.getByRole('button', { name: /New creation|New note/i }).first();
  await newNoteBtn.waitFor();
  await newNoteBtn.click();
  const notesDialog = page.locator('.notes-workspace-dialog');
  await notesDialog.waitFor();
  await settled();
  const notesBox = await notesDialog.boundingBox();
  const mvBesideNotes = await mv.boundingBox();
  assert.ok(notesBox.x + notesBox.width <= mvBesideNotes.x + 2, `Notes editor (${notesBox.x + notesBox.width}) stays clear of right-docked Multiview (${mvBesideNotes.x})`);
  assert.ok(mvBesideNotes.y <= 4, 'Docked Multiview expands cleanly to full height beside open Notes dialog');
  await page.screenshot({ path: path.join(dir, 'docked-right-notes-editor.png') });
  await page.getByRole('button', { name: 'Back to visual library' }).click();
  await notesDialog.waitFor({ state: 'hidden' });
  await settled();
  checks.push('shared right dock across Scripture, Lyrics, Timer, Notes library, and open NotesWorkspaceDialog with zero overlap');

  // 3. Resize divider widens docked Multiview past 480px -> switches from stacked to side-by-side monitors.
  const divider = page.getByTestId('multiview-dock-resize');
  const divRect = await divider.boundingBox();
  await page.mouse.move(divRect.x + divRect.width / 2, divRect.y + divRect.height / 2);
  await page.mouse.down();
  await page.mouse.move(divRect.x - 160, divRect.y + divRect.height / 2, { steps: 10 });
  await page.mouse.up();
  await settled();
  const widenedBox = await mv.boundingBox();
  assert.ok(widenedBox.width >= 500, `Divider resize widens docked rail (got ${widenedBox.width})`);
  assert.doesNotMatch(await board.getAttribute('class') ?? '', /is-stacked/, 'Widening past 480px switches back to side-by-side monitors');
  const pvwWide = await board.getByTestId('multiview-preview').locator('.multiview-monitor').boundingBox();
  const pgmWide = await board.getByTestId('multiview-program').locator('.multiview-monitor').boundingBox();
  assert.ok(Math.abs(pvwWide.y - pgmWide.y) <= 2, 'Widened docked monitors sit side-by-side');

  // Reset width cleanly back to 360px by double-clicking divider.
  await divider.dblclick();
  await settled();
  assert.ok(Math.abs((await mv.boundingBox()).width - 360) <= 2, 'Double-clicking divider resets docked width to 360px');
  checks.push('resizable docked divider, adaptive stacked-to-side-by-side monitors, double-click width reset');

  // 4. Drag docked header away from right edge -> floats -> drag to left edge -> docks left.
  const dockedGrip = await grip.boundingBox();
  await page.mouse.move(dockedGrip.x + dockedGrip.width / 2, dockedGrip.y + dockedGrip.height / 2);
  await page.mouse.down();
  await page.mouse.move(760, 260, { steps: 10 });
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'float', 'Dragging docked header away detaches to floating');
  await page.mouse.move(18, 260, { steps: 10 });
  await settled();
  const leftDrop = page.getByTestId('multiview-drop-zone-left');
  await leftDrop.waitFor();
  assert.match(await leftDrop.getAttribute('class') ?? '', /is-active/, 'Left drop zone activates near left edge');
  await page.mouse.up();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'left', 'Releasing inside left drop zone docks Multiview left');

  await page.locator('.channel-group-main').filter({ hasText: 'Scripture' }).first().click();
  await settled();
  const leftBox = await mv.boundingBox();
  const leftMain = await page.locator('.lumen-main-workspace').boundingBox();
  const leftToolbar = await toolbar.boundingBox();
  assert.ok(leftBox.x <= 1, 'Left-docked Multiview sits flush against left edge');
  assert.ok(leftMain.x >= leftBox.x + leftBox.width - 2, 'Workspace starts right of left-docked Multiview');
  assert.ok(leftToolbar.x >= leftBox.x + leftBox.width - 2, 'Floating toolbar stays right of left-docked Multiview');
  await page.screenshot({ path: path.join(dir, 'docked-left-scripture.png') });
  checks.push('pull-away detach to float and drag-to-left-edge docking with workspace & toolbar clearance');

  // 5. Studio fallback, narrow viewport fallback, reload persistence, and live Cut while docked.
  await page.getByRole('button', { name: 'Open Production Studio', exact: true }).click();
  await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'float', 'Studio falls back to floating without losing saved dock preference');
  assert.equal(await mvHandle.evaluate(el => el.isConnected), true, 'Returning to Studio preserves the exact same Multiview instance');

  await page.locator('.channel-group-main').filter({ hasText: 'Scripture' }).first().click();
  await page.getByLabel('Search scripture', { exact: true }).waitFor();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'left', 'Returning to a channel restores saved left dock');

  await page.setViewportSize({ width: 900, height: 760 });
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'float', 'Narrow viewport (< 1040px) automatically yields to floating');
  await page.setViewportSize({ width: 1512, height: 982 });
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'left', 'Widening viewport restores saved dock automatically');

  // Reload persistence: fresh launch starts in Studio (floating), then opening any channel restores saved dock.
  await page.reload();
  await mv.waitFor();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'float', 'Fresh reload lands in Studio where Multiview floats cleanly');
  await page.locator('.channel-group-main').filter({ hasText: 'Scripture' }).first().click();
  await page.getByLabel('Search scripture', { exact: true }).waitFor();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'left', 'Docked side survives full reload once returning to a channel');

  // Header quick placement buttons & live Cut via Space while docked.
  await mv.getByRole('button', { name: 'Dock Multiview right', exact: true }).click();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'right', 'Header quick button switches to right dock');
  const beforeCut = await getStudio();
  await board.focus();
  await page.keyboard.press('Space');
  await until(async () => (await getStudio()).program.id === beforeCut.previewSceneId, 'Space performs real Cut while docked');
  await mv.getByRole('button', { name: 'Float Multiview', exact: true }).click();
  await settled();
  assert.equal(await mv.getAttribute('data-multiview-dock'), 'float', 'Header Float button undocks cleanly');

  // Shrink floating Multiview to its minimum width (360px) and verify header icons stay visible and never overlap controls.
  const resizeCorner = mv.getByRole('button', { name: 'Resize Multiview', exact: true });
  const cornerRect = await resizeCorner.boundingBox();
  await page.mouse.move(cornerRect.x + cornerRect.width / 2, cornerRect.y + cornerRect.height / 2);
  await page.mouse.down();
  await page.mouse.move(cornerRect.x - 420, cornerRect.y, { steps: 10 });
  await page.mouse.up();
  await settled();
  const minFloatBox = await mv.boundingBox();
  assert.ok(Math.abs(minFloatBox.width - 360) <= 2, `Floating minimum width clamps cleanly to 360px (got ${minFloatBox.width})`);
  const headerMetrics = await mv.evaluate(el => {
    const header = el.querySelector('.multiview-window-header');
    const title = el.querySelector('.multiview-window-title');
    const icons = [...title.querySelectorAll('svg')].map(svg => svg.getBoundingClientRect().width);
    const hint = el.querySelector('.multiview-window-hint');
    const dockGroup = el.querySelector('.multiview-dock-group');
    return {
      overflow: header.scrollWidth - header.clientWidth,
      iconWidths: icons,
      hintHidden: !hint || getComputedStyle(hint).display === 'none',
      titleRight: title.getBoundingClientRect().right,
      dockGroupLeft: dockGroup.getBoundingClientRect().left,
    };
  });
  assert.ok(headerMetrics.overflow <= 1, `Minimum-width floating header has no overflow (overflow=${headerMetrics.overflow})`);
  assert.ok(headerMetrics.iconWidths.length === 2 && headerMetrics.iconWidths.every(w => w >= 12), `Both title icons stay full size (${JSON.stringify(headerMetrics.iconWidths)})`);
  assert.equal(headerMetrics.hintHidden, true, 'Shortcut hint hides automatically below 490px header width');
  assert.ok(headerMetrics.titleRight <= headerMetrics.dockGroupLeft, 'Multiview title never overlaps dock placement controls');
  await page.screenshot({ path: path.join(dir, 'floating-min-width.png') });
  checks.push('minimum-width floating header keeps icons visible with zero text overlap');

  await until(() => page.evaluate(() => window.__multiviewPeers.filter(p => p.connectionState === 'connected').length === 3), '3 live WebRTC peers remain connected after full workflow');
  assert.deepEqual(errors, [], 'No browser runtime errors');
  await request.post(`${base}/api/studio/engine/stop`);
  console.log(JSON.stringify({ ok: true, checks, artifacts: dir }, null, 2));
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(dir, 'dock-failure.png'), fullPage: true }).catch(() => {});
  console.error(JSON.stringify({ artifacts: dir, completed: checks, errors }, null, 2));
  console.error(logs);
  throw error;
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const exited = new Promise(resolve => server.once('exit', resolve));
    server.kill('SIGTERM');
    await exited;
  }
}
