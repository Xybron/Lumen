import assert from 'node:assert/strict';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { defaultTimerConfig } from '../../shared/timers.js';
import { fullScreenChannelScene } from '../../shared/channel-scenes.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// What an operator sees of a timer's end action: beforehand, on another page when it could not
// run, and on the timer's own page afterwards. The card before it switches: timer-warning-browser.mjs.
const directory = await testTempDir('lumen-timer-end-'), artifacts = await testTempDir('lumen-timer-end-report-');
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); }); });
const base = `http://127.0.0.1:${port}`, environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server, browser, logs = ''; const errors = [];
async function until(check, label, timeout = 15000) { for (const end = Date.now() + timeout; ; await new Promise(resolve => setTimeout(resolve, 60))) { try { if (await check()) return; } catch {} if (Date.now() > end) throw Error(`Timed out: ${label}\n${logs.slice(-1500)}`); } }
try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: process.cwd(), env: { ...environment, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => logs += data); server.stderr.on('data', data => logs += data);
  await until(async () => (await fetch(base + '/api/timers')).ok, 'fresh station');
  browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1000, height: 660 } }); context.setDefaultTimeout(10000);
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const request = context.request; assert.equal((await request.post(base + '/api/auth/login', { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const get = async url => (await request.get(base + url)).json(), studio = () => get('/api/studio');
  // Sending to Program also starts the engine. This check needs the page only.
  await context.route('**/api/studio/engine/start', async route => route.fulfill({ json: await get('/api/studio/status') }));
  const runtime = async () => (await get('/api/timers')).timers.find(timer => timer.channelId === 'countdown').runtime;
  const configure = async change => { const content = await get('/api/content'); Object.assign(content.channels.find(channel => channel.id === 'countdown').timer, change); assert.equal((await request.put(base + '/api/content', { data: content })).status(), 200); };
  const saveStudio = async change => { const state = await studio(); change(state); assert.equal((await request.put(base + '/api/studio', { data: state })).status(), 200); };
  const take = async sceneId => assert.equal((await request.post(base + '/api/studio/command', { data: { revision: (await studio()).revision, command: { type: 'take', sceneId, transition: 'cut' } } })).status(), 200);
  const command = async type => assert.equal((await request.post(base + '/api/timers/countdown/command', { data: { type } })).status(), 200);

  const content = await get('/api/content');
  content.channels.push({ id: 'countdown', name: 'Service countdown', kind: 'timer', playlistId: 'countdown', defaultMode: 'manual', timer: { ...defaultTimerConfig(), durationMs: 600000, actionsEnabled: true, actions: [{ id: 'next', type: 'scene', sceneId: 'welcome' }] } });
  content.playlists.push({ id: 'countdown', name: 'Service countdown', items: [] });
  assert.equal((await request.put(base + '/api/content', { data: content })).status(), 200);
  await saveStudio(state => {
    state.sources.push({ id: 'clock', name: 'Service countdown', kind: 'channel', channelId: 'countdown', loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } });
    state.scenes = [{ ...fullScreenChannelScene({ name: 'Service countdown' }, 'clock', prefix => `${prefix}_clock`), id: 'counting', name: 'Countdown' },
      { id: 'welcome', name: 'Welcome', background: '#223344', layers: [] }, { id: 'worship', name: 'Worship', background: '#443322', layers: [] }];
    state.previewSceneId = 'worship';
  });
  await take('worship');

  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); await page.goto(base);
  const open = name => page.getByRole('button', { name: `Open ${name}`, exact: true }).click();
  const cue = page.getByTestId('timer-end-cue'), send = page.getByTestId('channel-send-to-program'), toasts = page.locator('[data-sonner-toast]');
  const says = text => until(async () => (await cue.textContent()).includes(text), `the timer page says “${text}”`);
  await open('Timers');
  await says('When it ends, Program switches to Welcome.');
  const resting = await cue.boundingBox(); await page.screenshot({ path: path.join(artifacts, 'resting.png') });
  const foot = await page.locator('.timer-channel-footer').boundingBox(), dock = await page.getByRole('navigation', { name: 'Channel toolbar', exact: true }).boundingBox();
  assert.ok(foot.y + foot.height <= dock.y, 'in a small window the line leaves the foot of the page clear of the dock');

  // Where it does not depend on that, it runs just the same away from Program.
  await page.getByRole('button', { name: 'Start timer', exact: true }).click(); await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await says('When it ends, Program switches to Welcome.'); await command('reset');
  // Only on a screen, and started away from any: said at once, while there is time to act on it.
  await page.getByRole('button', { name: 'Edit timer', exact: true }).click(); await page.getByRole('button', { name: /^After timer/ }).click();
  await page.getByRole('radio', { name: /Only when it’s on a screen/ }).check(); await says('When it ends on a screen, Program switches to Welcome.');
  await until(async () => (await get('/api/content')).channels.find(channel => channel.id === 'countdown').timer.after?.when === 'on-screen', 'the choice is saved'); await page.getByRole('button', { name: 'Close timer settings', exact: true }).click();
  await page.getByRole('button', { name: 'Start timer', exact: true }).click();
  await says('Not on a screen, so Program won’t switch to Welcome when it ends.');
  assert.equal((await cue.boundingBox()).height, resting.height, 'the line keeps its height, so nothing below it moves');
  await page.screenshot({ path: path.join(artifacts, 'running-off-program.png') });
  await send.click(); await says('When it ends, Program switches to Welcome.');
  await until(async () => (await studio()).program.id === 'counting', 'the timer goes to Program');
  await page.screenshot({ path: path.join(artifacts, 'running-on-program.png') });

  // It ends on Program: the scene opens and there is nothing to warn about.
  await command('reset'); await configure({ durationMs: 1000 }); await command('start');
  await until(async () => (await studio()).program.id === 'welcome', 'the scene opens'); await says('After-timer actions complete.');
  assert.equal(await toasts.filter({ hasText: 'did not switch' }).count(), 0);

  // The second run, away from Program, with the operator on another page.
  await take('worship'); await open('Notes'); await command('reset'); await command('start');
  const warning = toasts.filter({ hasText: 'Service countdown did not switch Program to Welcome' });
  await warning.waitFor(); assert.match(await warning.textContent(), /not on a screen when it ended/);
  assert.equal((await studio()).program.id, 'worship'); await page.screenshot({ path: path.join(artifacts, 'other-page.png') });
  await open('Timers'); await says('This timer was not on a screen when it ended, so nothing was switched.');
  await until(async () => await warning.count() === 0, 'the notice makes way for the line on the timer’s own page');
  await page.screenshot({ path: path.join(artifacts, 'ended-off-program.png') });
  await page.reload(); await open('Timers'); await says('This timer was not on a screen when it ended');
  await page.waitForTimeout(400); assert.equal(await warning.count(), 0, 'opening Lumen again does not repeat it');

  // Switched off, then its scene deleted: both are said before the timer runs, with the way to fix them.
  await command('reset'); await says('When it ends on a screen, Program switches to Welcome.');
  await page.getByRole('button', { name: 'Edit timer', exact: true }).click(); await page.getByRole('button', { name: /^After timer/ }).click();
  await page.getByRole('checkbox', { name: 'Run when this timer ends', exact: true }).uncheck(); await says('After timer is off, so Program won’t switch to Welcome.');
  assert.match(await page.getByRole('button', { name: /^After timer/ }).textContent(), /Off/);
  await page.screenshot({ path: path.join(artifacts, 'switched-off.png') });
  await cue.getByRole('button', { name: 'Turn on', exact: true }).click(); await says('When it ends on a screen, Program switches to Welcome.');
  await until(async () => { const { after, actionsEnabled } = (await get('/api/content')).channels.find(channel => channel.id === 'countdown').timer; return after.enabled && actionsEnabled; }, 'turning on is saved, for an older Lumen as well');
  await page.getByRole('button', { name: 'Close timer settings', exact: true }).click();
  await saveStudio(state => { state.scenes = state.scenes.filter(scene => scene.id !== 'welcome'); });
  await says('The scene chosen for Program was deleted, so it won’t switch.');
  await cue.getByRole('button', { name: 'Choose again', exact: true }).click();
  await page.getByRole('button', { name: 'Scene for action 1: Missing scene' }).click(); await page.getByRole('dialog', { name: 'Choose a scene' }).getByRole('button', { name: 'Worship', exact: true }).click(); await says('When it ends on a screen, Program switches to Worship.');
  await page.screenshot({ path: path.join(artifacts, 'after-timer-settings.png') });

  // Added to the scene that is on Program already: Program has the copy from before, so it is not on Program yet.
  await saveStudio(state => { state.scenes.push({ id: 'camera', name: 'Camera', background: '#000000', layers: [] }); }); await take('camera');
  await saveStudio(state => { const layer = structuredClone(state.scenes.find(scene => scene.id === 'counting').layers[0]); state.scenes = state.scenes.filter(scene => scene.id !== 'counting'); state.scenes.find(scene => scene.id === 'camera').layers.push({ ...layer, id: 'lower_clock' }); });
  await until(async () => (await send.textContent()).includes('Send to Program') && !(await send.isDisabled()), 'the button does not claim the timer is on Program');
  await send.click(); await until(async () => (await studio()).program.layers.length === 1, 'sending takes the scene again'); await until(async () => (await send.textContent()).includes('On Program'), 'now it is');
  assert.deepEqual(errors, []); assert.equal((await runtime()).actionStatus, 'idle');
  console.log(JSON.stringify({ ok: true, artifacts }));
} catch (error) { console.error(logs.slice(-1500)); throw error; }
finally { await browser?.close(); server?.kill('SIGTERM'); }
