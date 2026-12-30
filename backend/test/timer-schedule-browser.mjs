// Isolated station, disposable timers and scenes. Never touches operator data.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { defaultTimerConfig } from '../../shared/timers.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const directory = await testTempDir('lumen-schedule-browser-');
const artifacts = await testTempDir('lumen-schedule-report-');
const port = await new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`;
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server, browser, page, logs = '';
const errors = [], checks = [], timings = {};
const check = message => { checks.push(message); console.log('PASS:', message); };
async function until(fn, label, timeout = 25000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { try { if (await fn()) return; } catch {} await new Promise(resolve => setTimeout(resolve, 60)); } throw Error(`Timed out: ${label}\n${logs.slice(-1500)}`); }
function launch() {
  const child = spawn(process.execPath, ['backend/dist/server.js'], { cwd: process.cwd(), env: { ...environment, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', data => logs += data); child.stderr.on('data', data => logs += data); return child;
}
try {
  server = launch();
  await until(async () => (await fetch(base + '/api/timers')).ok, 'isolated timer service');
  browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Africa/Accra' });
  context.setDefaultTimeout(15000);
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const request = context.request;
  assert.equal((await request.post(base + '/api/auth/login', { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const read = async endpoint => (await request.get(base + endpoint)).json();
  const timer = async () => (await read('/api/timers')).timers.find(timer => timer.channelId === 'scheduled');
  const config = async () => (await read('/api/content')).channels.find(channel => channel.id === 'scheduled').timer;
  const patch = async value => { const content = await read('/api/content'); Object.assign(content.channels.find(channel => channel.id === 'scheduled').timer, value); const response = await request.put(base + '/api/content', { data: content }); assert.equal(response.status(), 200, await response.text()); };
  const command = async type => { const response = await request.post(base + '/api/timers/scheduled/command', { data: { type } }); assert.equal(response.status(), 200, await response.text()); return response.json(); };
  let production = await read('/api/studio'); const celebrationId = production.scenes[0].id;
  const timerConfig = { ...defaultTimerConfig(), durationMs: 4000, background: '#123456', color: '#ffee00', atZero: 'message', endMessage: 'Happy New Year!',
    actionsEnabled: true, actions: [{ id: 'celebrate', type: 'scene', sceneId: celebrationId }] };
  timerConfig.schedule.timeZone = 'Africa/Accra';
  const content = await read('/api/content');
  content.channels.push({ id: 'scheduled', name: 'New Year countdown', kind: 'timer', playlistId: 'scheduled_pl', defaultMode: 'manual', timer: timerConfig });
  content.playlists.push({ id: 'scheduled_pl', name: 'New Year countdown', items: [] });
  assert.equal((await request.put(base + '/api/content', { data: content })).status(), 200);
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  const openTimer = async () => { await page.getByRole('button', { name: 'Open Timers', exact: true }).click(); await page.locator('.timer-preview canvas').waitFor(); };
  await page.goto(base + '/#channels'); await openTimer();
  await page.getByRole('button', { name: 'Edit timer', exact: true }).click(); await page.getByRole('tab', { name: 'Schedule', exact: true }).click();
  await page.getByRole('button', { name: 'After a delay', exact: true }).click();
  await until(async () => (await config()).schedule.mode === 'delay', 'delay saved');
  await page.getByLabel('Start delay minutes', { exact: true }).fill('0'); await page.getByLabel('Start delay minutes', { exact: true }).blur();
  await until(async () => (await config()).schedule.delayMs === 1000, 'delay minutes saved');
  await page.getByLabel('Start delay seconds', { exact: true }).fill('5'); await page.getByLabel('Start delay seconds', { exact: true }).blur();
  await until(async () => (await config()).schedule.delayMs === 5000, 'delay seconds saved');
  await page.locator('summary').filter({ hasText: 'While waiting' }).click();
  await page.getByLabel('While waiting display', { exact: true }).selectOption('message');
  await until(async () => (await config()).schedule.waiting === 'message', 'holding message saved');
  await page.getByLabel('Holding message', { exact: true }).fill('Get ready for midnight'); await page.getByLabel('Holding message', { exact: true }).blur();
  await until(() => page.locator('.timer-preview canvas').getAttribute('aria-label').then(label => label === 'Get ready for midnight'), 'waiting audience preview');
  await page.getByRole('checkbox', { name: 'Show on Program at start', exact: true }).check();
  await until(async () => (await config()).schedule.takeOnStart, 'automatic Program setting');
  await page.screenshot({ path: path.join(artifacts, 'schedule-setup.png'), fullPage: true });
  assert.equal(await page.locator('.timer-schedule-footer').evaluate(footer => {
    const dock = document.querySelector('.floating-dock')?.getBoundingClientRect(), box = footer.getBoundingClientRect();
    return !dock || box.bottom <= dock.top || box.top >= dock.bottom || box.right <= dock.left || box.left >= dock.right;
  }), true, 'Schedule footer is clear of the dock');
  const beforeProgram = (await read('/api/studio')).program?.id;
  await page.getByRole('button', { name: 'Arm timer', exact: true }).click();
  await until(async () => (await timer()).runtime.schedule?.status === 'armed', 'timer armed after engine preparation', 60000);
  const armed = await timer(); assert.equal(armed.runtime.running, false); assert.equal((await read('/api/studio')).program?.id, beforeProgram);
  assert.equal(await page.getByLabel('Start delay seconds', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('region', { name: 'Armed timer schedule' }).isVisible(), true);
  await page.getByRole('tab', { name: 'Timing', exact: true }).click();
  assert.equal(await page.getByLabel('Duration seconds', { exact: true }).isDisabled(), true);
  await page.getByRole('tab', { name: 'Schedule', exact: true }).click();
  await page.screenshot({ path: path.join(artifacts, 'schedule-armed.png'), fullPage: true });
  const output = await context.newPage(); await output.goto(base + '/studio/output/program'); const video = output.locator('video');
  const hasTimerPicture = () => video.evaluate(video => { if (!video.videoWidth) return false; const c = document.createElement('canvas'); c.width = 160; c.height = 90; const ctx = c.getContext('2d'); ctx.drawImage(video, 0, 0, 160, 90); const p = ctx.getImageData(0, 0, 160, 90).data; let blue = 0, yellow = 0; for (let i = 0; i < p.length; i += 4) { if (p[i] < 45 && p[i + 1] > 30 && p[i + 1] < 85 && p[i + 2] > 60 && p[i + 2] < 120) blue++; if (p[i] > 150 && p[i + 1] > 150 && p[i + 2] < 100) yellow++; } return blue > 8000 && yellow > 20; });
  await until(async () => (await timer()).runtime.running, 'automatic countdown');
  timings.clockObservedMsAfterDeadline = Date.now() - armed.runtime.schedule.startAt;
  assert.equal((await timer()).runtime.anchorMs, armed.runtime.schedule.startAt);
  await until(hasTimerPicture, 'scheduled timer on actual Program video'); timings.pictureObservedMsAfterDeadline = Date.now() - armed.runtime.schedule.startAt;
  assert.ok(timings.pictureObservedMsAfterDeadline < 1500, JSON.stringify(timings));
  const startToast = page.locator('[data-sonner-toast]').filter({ hasText: 'New Year countdown started' });
  await until(() => startToast.textContent().then(text => text.includes('Now on Program.')), 'start Sonner confirms actual Program output');
  assert.equal(await startToast.count(), 1, 'one toast per start');
  assert.equal(await output.locator('[data-sonner-toast]').count(), 0, 'audience output has no operator toast');
  await until(async () => (await timer()).runtime.actionStatus === 'complete', 'after-timer action');
  assert.equal((await read('/api/studio')).program.id, celebrationId);
  await output.close();
  check('Arming prepares the engine; trigger starts exactly on its planned clock, takes Program and runs its finish action once');
  check('Actual Program video receives the scheduled countdown promptly');
  await request.post(base + '/api/studio/engine/stop');

  // Configure an absolute finish in the UI, then leave the timer workspace.
  const deadline = Math.ceil((Date.now() + 12000) / 1000) * 1000;
  await patch({ actionsEnabled: false, schedule: { ...(await config()).schedule, mode: 'at', takeOnStart: false, anchor: 'finish', at: new Date(deadline).toISOString() } });
  await page.reload(); await openTimer(); await page.getByRole('button', { name: 'Edit timer', exact: true }).click(); await page.getByRole('tab', { name: 'Schedule', exact: true }).click();
  assert.equal(await page.getByLabel('Schedule time sets', { exact: true }).inputValue(), 'finish');
  await page.screenshot({ path: path.join(artifacts, 'schedule-date.png'), fullPage: true });
  await page.getByRole('button', { name: 'Arm timer', exact: true }).click();
  await until(async () => (await timer()).runtime.schedule?.status === 'armed', 'absolute finish armed');
  assert.equal((await timer()).runtime.schedule.startAt, deadline - 4000);
  await page.getByRole('button', { name: 'Open Production Studio', exact: true }).click();
  await until(async () => (await timer()).runtime.running, 'scheduled start while operator is in Studio');
  await until(() => page.locator('[data-sonner-toast]').filter({ hasText: 'New Year countdown started' }).isVisible(), 'start Sonner appears in Studio');
  await until(() => startToast.evaluate(el => {
    const dock = document.querySelector('.floating-dock');
    return Number(getComputedStyle(el).opacity) === 1 && (!dock || el.getBoundingClientRect().bottom < dock.getBoundingClientRect().top);
  }), 'start Sonner is fully visible above the dock');
  await page.screenshot({ path: path.join(artifacts, 'start-notification-studio.png'), fullPage: true });
  await until(async () => (await timer()).runtime.finished, 'timer finishes away from workspace');
  assert.equal((await read('/api/studio')).program.id, celebrationId);
  check('Finish at calculates start automatically and runs while the operator works in Studio');
  check('Start notification follows the operator across workspaces, updates once, and never appears on audience output');

  await patch({ mode: 'elapsed', schedule: { ...(await config()).schedule, mode: 'delay', anchor: 'start', delayMs: 2000 } });
  await page.reload(); await openTimer(); await page.getByRole('button', { name: 'Edit timer', exact: true }).click(); await page.getByRole('tab', { name: 'Schedule', exact: true }).click();
  await page.getByRole('button', { name: 'Arm timer', exact: true }).click();
  await until(() => page.getByRole('button', { name: 'Cancel schedule', exact: true }).isVisible(), 'cancel shown');
  await page.getByRole('button', { name: 'Cancel schedule', exact: true }).click();
  await new Promise(resolve => setTimeout(resolve, 2200)); assert.equal((await timer()).runtime.running, false);
  await page.getByRole('button', { name: 'Arm timer', exact: true }).click();
  await page.getByRole('button', { name: 'Start now', exact: true }).click();
  await until(async () => (await timer()).runtime.running, 'count-up start now');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  assert.equal((await timer()).runtime.running, false);
  check('Count-up supports arming, cancellation, Start now and pause');

  // Future armed output survives a real station-process restart. Its engine
  // prepares without a browser request; the original deadline is unchanged.
  await patch({ mode: 'countdown', schedule: { ...(await config()).schedule, mode: 'delay', delayMs: 60000, takeOnStart: true } });
  await command('arm'); const restartDeadline = (await timer()).runtime.schedule.startAt;
  const stopped = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await stopped;
  server = launch();
  await until(async () => (await timer()).runtime.schedule?.status === 'armed', 'armed schedule survives station restart');
  assert.equal((await timer()).runtime.schedule.startAt, restartDeadline);
  await until(async () => (await read('/api/studio/status')).state === 'running', 'scheduled output engine re-prepares without operator page', 60000);
  await request.post(base + '/api/auth/login', { data: { username: 'admin', password: 'admin' } });
  await command('disarm'); await request.post(base + '/api/studio/engine/stop');
  check('A real station restart retains a future trigger and re-prepares its optional Program output');

  await patch({ schedule: { ...(await config()).schedule, mode: 'at', takeOnStart: false, at: '2020-01-01T00:00:00Z' } }); await command('reset');
  await page.reload(); await openTimer(); await page.getByRole('button', { name: 'Edit timer', exact: true }).click(); await page.getByRole('tab', { name: 'Schedule', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Arm timer', exact: true }).isDisabled(), true);
  assert.match(await page.locator('#timer-settings').textContent(), /future start/);
  assert.equal(await page.locator('.timer-main .timer-schedule-plan').count(), 0);
  assert.equal(await page.locator('.timer-main').getByRole('button', { name: 'Arm timer', exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Close timer settings', exact: true }).click();
  await page.getByRole('button', { name: 'Schedule needs a future time', exact: true }).click();
  assert.equal(await page.getByRole('tab', { name: 'Schedule', exact: true }).getAttribute('aria-selected'), 'true');
  assert.equal((await request.post(base + '/api/timers/scheduled/command', { data: { type: 'arm' } })).status(), 422);
  assert.equal((await fetch(base + '/api/timers/scheduled/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'arm' }) })).status, 401);
  for (const width of [1024, 640, 360]) {
    await page.setViewportSize({ width, height: 700 });
    assert.equal(await page.locator('.timer-workspace').evaluate(el => el.scrollWidth > el.clientWidth + 2), false, `workspace fits ${width}`);
    await page.getByLabel('Scheduled time', { exact: true }).scrollIntoViewIfNeeded();
    assert.ok(await page.getByLabel('Scheduled time', { exact: true }).isVisible());
  }
  await page.screenshot({ path: path.join(artifacts, 'schedule-narrow.png'), fullPage: true });
  check('Elapsed schedules and anonymous arming are rejected; settings remain usable at 360px');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ artifacts, checks, timings, errors }, null, 2));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
  console.error({ artifacts, logs: logs.slice(-2500) }); throw error;
} finally {
  await browser?.close(); server?.kill('SIGTERM'); await new Promise(resolve => setTimeout(resolve, 300));
  await fs.rm(directory, { recursive: true, force: true });
}
