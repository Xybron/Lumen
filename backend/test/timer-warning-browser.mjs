// What an operator sees and does about timers that switch screens: a scene chosen from pictures and a screen for each
// action, the card 10 seconds before with Cancel and Undo, and the choice between always and only while the timer is on a screen.
//   node backend/test/timer-warning-browser.mjs            after npm run build
//   LUMEN_TEST_ROOT=<folder with backend/dist and frontend/dist>   to test another build
//   LUMEN_SCREENSHOT_DIR=<folder>                          to keep a picture of every state
//   node backend/test/timer-warning-browser.mjs dialog     only the checks with this in their name
// It mostly waits for clocks, so two stations share the checks.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { defaultTimerConfig, FOLLOW_PROGRAM } from '../../shared/timers.js';
import { fullScreenChannelScene } from '../../shared/channel-scenes.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = process.env.LUMEN_TEST_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.LUMEN_SCREENSHOT_DIR || '', only = process.argv[2] ?? '', half = process.env.LUMEN_TEST_HALF ?? '';
if (!only && !half) {
  const halves = ['0', '1'].map(LUMEN_TEST_HALF => new Promise(resolve => { spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, LUMEN_TEST_HALF }, stdio: 'inherit' }).once('close', resolve); }));
  process.exit((await Promise.all(halves)).some(Boolean) ? 1 : 0);
}
if (shots) await fs.mkdir(shots, { recursive: true });
const data = await testTempDir('lumen-timer-warning-');
const port = await new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`, env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|VITE_|SUPABASE_|POWERSYNC_|NODE_OPTIONS$)/.test(key)));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(test, what, timeout = 15_000) { for (const end = Date.now() + timeout; ; await wait(40)) { try { if (await test()) return; } catch {} if (Date.now() > end) throw Error(`Waited too long: ${what}`); } }

const server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...env, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: data, LUMEN_RENDERER_URL: base }, stdio: 'ignore' });
const errors = [];
let browser, failed = 0;
try {
  await until(async () => (await fetch(`${base}/api/timers`)).ok, 'a fresh station');
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  async function signIn(username, password) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }); context.setDefaultTimeout(10_000);
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    assert.equal((await context.request.post(`${base}/api/auth/login`, { data: { username, password } })).status(), 200);
    return context;
  }
  const context = await signIn('admin', 'admin'), { request } = context;
  const get = async url => (await request.get(base + url)).json(), ok = async answer => { const reply = await answer; assert.equal(reply.status(), 200, await reply.text()); return reply.json(); };
  const studio = () => get('/api/studio'), save = async change => { const state = await studio(); change(state); await ok(request.put(`${base}/api/studio`, { data: state })); };
  /** Another window, which tells the others about its changes. */
  const teller = await context.newPage(); await teller.goto(`${base}/api/timers`); await teller.evaluate(() => new Promise(resolve => { window.told = new WebSocket(`ws://${location.host}/ws`); window.told.onopen = resolve; }));
  const edit = async change => { const content = await get('/api/content'); change(content); const { updatedAt } = await ok(request.put(`${base}/api/content`, { data: content })); await teller.evaluate(updatedAt => window.told.send(JSON.stringify({ t: 'content-updated', updatedAt })), updatedAt); };
  const saved = async (id = 'countdown') => (await get('/api/content')).channels.find(channel => channel.id === id).timer;
  const timer = async (id = 'countdown') => (await get('/api/timers')).timers.find(item => item.channelId === id);
  const command = (type, id = 'countdown') => ok(request.post(`${base}/api/timers/${id}/command`, { data: { type } }));
  const studioCommand = async command => ok(request.post(`${base}/api/studio/command`, { data: { revision: (await studio()).revision, command } }));
  const take = sceneId => studioCommand({ type: 'take', sceneId, transition: 'cut' }), onStage = sceneId => studioCommand({ type: 'route', outputId: 'stage', sceneId });
  /** What Program and the stage's own screen show now. */
  const shown = async () => { const { program, outputs } = await studio(), stage = outputs.find(output => output.id === 'stage'); return `${program.id} ${stage.mode === 'scene' ? stage.scene.id : 'program'}`; };
  const scene = (id, sceneId) => ({ id, type: 'scene', sceneId }), pause = seconds => ({ id: `wait${seconds}`, type: 'wait', seconds });
  /** Program and the stage as before, and this timer with these actions, not started. */
  async function set(id, seconds, actions, outputs = {}, when = 'always') {
    await command('reset', id);
    await edit(content => Object.assign(content.channels.find(channel => channel.id === id).timer, { durationMs: seconds * 1000, actions, after: { enabled: true, when, outputs } }));
    await onStage('worship'); if ((await studio()).program?.id !== 'worship') await take('worship');
  }
  const both = [[scene('main', 'welcome'), scene('up', 'time-up')], { up: 'stage' }], three = [[...both[0], { id: 'slides', type: 'presentation', channelId: 'notices' }], { ...both[1], slides: 'screen_main' }];

  await edit(content => {
    const timer = { ...defaultTimerConfig(), actions: [scene('next', 'welcome')], actionsEnabled: true };
    for (const [id, name] of [['countdown', 'Service countdown'], ['speaker', 'Speaker clock']]) { content.channels.push({ id, name, kind: 'timer', playlistId: id, defaultMode: 'manual', timer: { ...timer } }); content.playlists.push({ id, name, items: [] }); }
    content.channels.find(channel => channel.id === 'speaker').timer.actionsEnabled = false;
    content.channels.push({ id: 'notices', name: 'Announcements', kind: 'presentation', playlistId: 'notices', defaultMode: 'manual' }); content.playlists.push({ id: 'notices', name: 'Announcements', items: [{ id: 'first', type: 'text', title: 'Tea after the service' }] });
  });
  await save(state => {
    state.sources.push({ id: 'clock', name: 'Service countdown', kind: 'channel', channelId: 'countdown', loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } });
    const plain = (id, name, background) => ({ id, name, background, layers: [] });
    state.scenes = [plain('welcome', 'Welcome', '#223344'), plain('worship', 'Worship', '#443322'), plain('time-up', 'Time is up', '#661111'), { ...fullScreenChannelScene({ name: 'Service countdown' }, 'clock', prefix => `${prefix}_clock`), id: 'counting', name: 'Countdown' }];
    state.outputs.push({ ...state.outputs[0], id: 'stage', name: 'Stage screen' }); state.previewSceneId = 'worship';
  });
  await take('worship'); await onStage('worship');

  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  // Sending to Program also starts the engine, which this has no use for.
  await context.route('**/api/studio/engine/start', async route => route.fulfill({ json: await get('/api/studio/status') }));
  // Cut works while the engine runs.
  const running = status => ({ ...status, state: 'running', fps: 30 });
  await context.routeWebSocket('**/studio/ws*', socket => { socket.connectToServer().onMessage(text => { const message = JSON.parse(text); if (message.status) message.status = running(message.status); socket.send(JSON.stringify(message)); }); });
  await context.route('**/api/studio/status', async route => route.fulfill({ json: running(await get('/api/studio/status')) }));
  await page.goto(base);
  const shot = (name, of = page) => shots && of.screenshot({ path: path.join(shots, `${name}.png`) }), settings = page.locator('#timer-after-settings');
  const cards = (of = page) => of.locator('.timer-warning'), cancel = (of = page) => cards(of).getByRole('button', { name: 'Cancel' }), toasts = page.locator('[data-sonner-toast]');
  const open = name => page.locator('.channel-nav button', { hasText: name }).first().click(), cue = page.getByTestId('timer-end-cue');
  const picker = page.getByRole('dialog', { name: 'Choose a scene' }), tiles = picker.getByRole('group', { name: 'Scenes' }).getByRole('button'), field = action => page.getByRole('button', { name: `Scene for action ${action}` });
  const pick = async (action, name) => { await field(action).click(); await tiles.and(page.getByRole('button', { name, exact: true })).click(); await picker.waitFor({ state: 'detached' }); };
  const says = async text => { let now = ''; await until(async () => { now = (await cue.textContent()).trim(); return now === text; }, `the timer’s page says “${text}”`).catch(error => { throw Error(`${error.message}, not “${now}”`); }); };
  const settled = (of = page) => until(() => of.locator('.timer-warning button.settled').count(), 'Cancel can be pressed');
  const lines = (of = page) => cards(of).evaluateAll(all => all.map(card => [...card.querySelectorAll('strong > .sr-only, p')].map(line => line.textContent)));
  /** Nothing lies over it, wherever someone would press. */
  const reachable = (of = page) => cancel(of).first().evaluate(button => { const box = button.getBoundingClientRect(); return [[3, 3], [box.width - 3, 3], [box.width / 2, box.height / 2], [3, box.height - 3], [box.width - 3, box.height - 3]].every(([x, y]) => button.contains(document.elementFromPoint(box.left + x, box.top + y))); });
  const clear = async () => { for (let left = await toasts.count(); left; left--) await page.locator('[data-close-button]').first().click({ timeout: 1000 }).catch(() => {}); };

  let checks = 0;
  const check = async (name, work) => {
    const at = checks++; if (only && !name.includes(only) || half && at % 2 !== Number(half)) return;
    const from = Date.now();
    try { await work(); console.log(`ok    ${name} (${((Date.now() - from) / 1000).toFixed(1)} s)`); }
    catch (error) { failed++; console.log(`FAIL  ${name}\n${error.stack}`); if (shots) await shot(`failed-${failed}`).catch(() => {}); }
    for (const at of browser.contexts()) if (at !== context) await at.close();
    for (const at of context.pages()) if (at !== page && at !== teller) await at.close();
    await page.evaluate(() => document.fullscreenElement && document.exitFullscreen()); await command('reset'); await command('reset', 'speaker'); await clear();
  };

  await check('each action gets a screen in the settings, and the page says what will happen', async () => {
    await open('Timers'); await says('When it ends, Program switches to Welcome.'); await shot('page');
    assert.deepEqual((await saved()).after, undefined, 'An older timer is left as it was saved');
    await page.getByRole('button', { name: 'Edit timer', exact: true }).click(); await page.getByRole('button', { name: /^After timer/ }).click();
    const screen = page.getByLabel('Screen for action 1');
    assert.deepEqual(await screen.locator('option').allInnerTexts(), ['Program', 'Auditorium', 'Program (screen)', 'Stage screen']);
    await field(1).click(); await picker.waitFor(); assert(!(await tiles.allInnerTexts()).includes('Follow Program'), 'Program has nothing to follow'); await page.keyboard.press('Escape'); await picker.waitFor({ state: 'detached' });
    await screen.selectOption({ label: 'Stage screen' }); await pick(1, 'Time is up'); await says('When it ends, Stage screen switches to Time is up.');
    await until(async () => (await saved()).after?.outputs.next === 'stage', 'the screen is saved');
    assert.deepEqual([(await saved()).after, (await saved()).actionsEnabled], [{ enabled: true, when: 'always', outputs: { next: 'stage' } }, false], 'An older Lumen would show it on Program, so for that it is off');
    await shot('settings-screen', settings);
    assert.equal(await page.getByText('This screen follows Program now.').count(), 0); await screen.selectOption({ label: 'Auditorium' });
    await page.getByText('This screen follows Program now. After this it keeps its own scene until you set it back.').waitFor(); await shot('settings-follows', settings);
    await pick(1, 'Follow Program'); await says('When it ends, Auditorium switches back to Program.'); assert.equal(await page.getByText('This screen follows Program now.').count(), 0);
    await screen.selectOption({ label: 'Program (screen)' }); await says('When it ends, the “Program” screen switches back to Program.');
    await screen.selectOption({ label: 'Program' }); await says('When it ends, Program switches to Welcome.');
    await page.getByRole('button', { name: 'Add after-timer action' }).click(); await tiles.filter({ hasText: 'Time is up' }).click(); await page.getByLabel('Screen for action 2').selectOption({ label: 'Stage screen' });
    await says('When it ends, Program switches to Welcome and Stage screen switches to Time is up.');
    await page.getByRole('radio', { name: /Only when it’s on a screen/ }).check(); await says('When it ends on a screen, Program switches to Welcome and Stage screen switches to Time is up.');
    await until(async () => (await saved()).after.when === 'on-screen', 'the choice is saved'); await shot('settings-only-on-screen', settings);
    await page.getByRole('button', { name: 'Rehearse' }).click(); await page.locator('.timer-help[role="status"]', { hasText: 'Program switches to Welcome' }).waitFor(); await page.locator('.timer-help[role="status"]', { hasText: 'Stage screen switches to Time is up' }).waitFor();
    await page.getByText('Rehearsal complete. Nothing was switched.').waitFor(); assert.equal(await shown(), 'worship worship');
    await page.getByRole('checkbox', { name: 'Run when this timer ends', exact: true }).uncheck(); await says('After timer is off, so nothing will switch.Turn on'); assert.equal(await page.getByRole('radiogroup', { name: 'When to run them' }).count(), 0, 'Off, there is nothing to choose');
    await cue.getByRole('button', { name: 'Turn on' }).click(); await until(async () => { const { after } = await saved(); return after.enabled && after.when === 'on-screen' && Object.keys(after.outputs).length === 1; }, 'on again as it was');
    // On a slow station the answer to one change comes while the next ones are made.
    await page.route('**/api/content', async route => { if (route.request().method() === 'PUT') await wait(700); await route.continue(); });
    await pick(1, 'Countdown'); await wait(200); await pick(2, 'Worship'); await wait(100);
    await page.getByRole('radio', { name: /Always/ }).check(); await wait(200); await pick(1, 'Welcome'); await wait(120); await pick(2, 'Time is up'); await page.getByRole('radio', { name: /Only when it’s on a screen/ }).check();
    await page.getByText('Saving changes…').waitFor({ state: 'detached' }); await page.unroute('**/api/content'); await says('When it ends on a screen, Program switches to Welcome and Stage screen switches to Time is up.');
    assert.deepEqual([(await saved()).actions.map(action => action.sceneId), (await saved()).after.when], [['welcome', 'time-up'], 'on-screen'], 'Every change is kept');
    // A screen that is gone is never replaced by Program.
    await save(state => { state.outputs = state.outputs.filter(output => output.id !== 'stage'); });
    await says('The screen chosen for Time is up was removed, so it won’t switch.Choose again'); assert.equal(await page.getByLabel('Screen for action 2').locator('option:checked').innerText(), 'Missing screen'); await shot('settings-missing', settings);
    await save(state => { state.outputs.push({ ...state.outputs[0], id: 'stage', name: 'Stage screen' }); }); await onStage('worship');
    await says('When it ends on a screen, Program switches to Welcome and Stage screen switches to Time is up.');
    await page.getByRole('button', { name: 'Close timer settings', exact: true }).click();
  });

  await check('a card comes 10 seconds before on every page, and then both screens switch', async () => {
    // Each in a browser of its own: one lets only six requests through at a time, and pages with the dock keep one open.
    const others = await Promise.all(['/settings', '/studio/multiview', '/media', '/recordings', '/switch'].map(async url => { const at = await (await signIn('admin', 'admin')).newPage(); await at.goto(base + url); return at; }));
    await set('countdown', 13, ...three); await open('Notes'); await command('start'); const from = Date.now();
    await wait(1500); assert.equal(await cards().count(), 0, 'Not before'); await cards().waitFor(); const early = 13_000 - (Date.now() - from);
    assert(early > 9200 && early < 10_300, `It came ${early} ms before the end`); const all = [['Program switches to Welcome', 'Stage screen switches to Time is up', 'Auditorium switches to Announcements', 'When Service countdown ends']]; await until(async () => { assert.deepEqual(await lines(), all); return true; }, `the card names them, not ${JSON.stringify(await lines())}`);
    assert.equal(await page.locator('.timer-warning-count').innerText(), '10'); await settled(); await until(() => reachable(), 'Cancel is free in Notes'); await shot('card-notes');
    assert.match(await page.locator('p.sr-only[aria-live="assertive"]').innerText(), /^In 10 seconds: Program switches to Welcome\. Stage screen switches to Time is up\. Auditorium switches to Announcements\. Service countdown\.$/);
    for (const at of others) { const name = new URL(at.url()).pathname.slice(1).replace('/', '-'); await until(() => reachable(at), `Cancel is free on ${name}`); assert.deepEqual(await lines(at), all, name); await shot(`card-page-${name}`, at); await at.context().close(); }
    for (const [name, at] of [['Scripture', '.w-take'], ['Studio', '.transition-button'], ['Timers', '[data-testid="timer-end-cue"]']]) {
      await open(name); await page.locator(at).first().waitFor(); await until(() => reachable(), `Cancel is free in ${name}`); await shot(`card-${name.toLowerCase()}`);
    }
    assert(Number(await page.locator('.timer-warning-count').innerText()) < 10); assert.equal(await shown(), 'worship worship', 'Nothing has switched yet');
    await until(async () => await shown() === 'welcome time-up', 'both screens switch'); await until(async () => !await cards().count(), 'the card goes', 2000);
    await until(async () => (await studio()).outputs.find(output => output.id === 'screen_main').scene?.name === 'Announcements · Full screen', 'the third screen switches'); await studioCommand({ type: 'route', outputId: 'screen_main', sceneId: null });
    await until(async () => (await timer()).runtime.actionStatus === 'complete', 'all actions are done'); assert.equal(await toasts.filter({ hasText: 'did not switch' }).count(), 0); await says('After-timer actions complete.'); await shot('done');
  });

  await check('Cancel stops the switch and not the timer, and Undo takes that back', async () => {
    await open('Timers'); await set('countdown', 9, ...both); await command('start'); await cards().waitFor();
    // A press right when it appears was meant for what was there before.
    await cancel().dispatchEvent('click'); assert.equal((await timer()).runtime.actionsCancelled, undefined); await settled(); await cancel().click();
    await until(async () => (await timer()).runtime.actionsCancelled, 'it is cancelled'); await until(async () => !await cards().count(), 'the card goes');
    const cancelled = toasts.filter({ hasText: 'Switch cancelled' }); await cancelled.getByText('Program and Stage screen stay as they are. The timer keeps running.').waitFor(); await says('Cancelled this time, so nothing will switch.Undo'); await shot('cancelled');
    assert.equal((await timer()).runtime.running, true); await cancelled.getByRole('button', { name: 'Undo' }).click(); await cards().waitFor(); await says('When it ends, Program switches to Welcome and Stage screen switches to Time is up.');
    await settled(); await cancel().click(); await cue.getByRole('button', { name: 'Undo' }).click(); await cards().waitFor(); await settled(); await cancel().click();
    await until(async () => (await timer()).runtime.fired, 'the timer ends'); await wait(500); assert.equal(await shown(), 'worship worship'); await says('Cancelled by the operator, so nothing was switched.');
    assert.equal(await toasts.filter({ hasText: 'did not switch' }).count(), 0, 'Nobody is warned about what they chose'); await until(async () => !await cancelled.count(), 'Undo goes when it is too late for it', 2500); await shot('cancelled-ended');
    // The next run has its actions again.
    await command('reset'); await command('start'); await cards().waitFor(); assert.equal((await lines())[0].length, 3);
  });

  await check('what follows a Wait is announced and can be cancelled as well', async () => {
    await open('Notes'); await set('countdown', 1, [scene('main', 'welcome'), scene('up', 'time-up'), pause(5), scene('later', 'worship'), scene('back', FOLLOW_PROGRAM)], { up: 'stage', back: 'stage' }); await command('start');
    await until(async () => await shown() === 'welcome time-up', 'the first change'); await until(async () => JSON.stringify(await lines()) === JSON.stringify([['Program switches to Worship', 'Stage screen switches back to Program', 'After Service countdown']]), 'the next one is announced');
    await settled(); await shot('card-rest'); await cancel().click(); const stopped = toasts.filter({ hasText: 'The rest was cancelled' }); await stopped.getByText('Program and Stage screen stay as they are.').waitFor();
    assert.equal(await stopped.getByRole('button', { name: 'Undo' }).count(), 0); await wait(4500); assert.equal(await shown(), 'welcome time-up');
    await command('reset'); await take('worship'); await command('start'); await until(async () => await shown() === 'welcome time-up', 'it runs again'); await until(async () => await shown() === 'worship program', 'and to its end');
  });

  await check('over a dialog and in full screen, where Space still cuts', async () => {
    await open('Studio'); await set('countdown', 9, ...both); await page.keyboard.press('?'); const dialog = page.getByRole('dialog', { name: /shortcuts/i }); await dialog.waitFor();
    await command('start'); await cards().waitFor(); await until(() => reachable(), 'Cancel is free over the dialog'); await settled(); await shot('card-dialog'); await cancel().click();
    await until(async () => (await timer()).runtime.actionsCancelled, 'cancelled over a dialog'); assert(await dialog.isVisible(), 'The dialog stays'); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
    await page.locator('[data-multiview-trigger]').first().click(); const view = page.getByTestId('floating-multiview'); await view.waitFor(); const cut = view.getByRole('button', { name: 'Cut in Multiview' });
    await until(() => cut.isEnabled(), 'Cut can be pressed'); await view.getByRole('button', { name: /fullscreen/i }).click(); await until(() => page.evaluate(() => !!document.fullscreenElement), 'it fills the screen');
    await command('reset'); await save(state => { state.previewSceneId = 'counting'; }); await command('start'); await cards().waitFor(); assert(await cards().evaluate(card => document.fullscreenElement.contains(card)), 'Inside what fills the screen');
    await settled(); await until(() => reachable(), 'Cancel is free'); await shot('card-fullscreen'); await cancel().click(); await until(async () => (await timer()).runtime.actionsCancelled, 'cancelled in full screen');
    await page.keyboard.press('Space'); await until(async () => (await studio()).program.id === 'counting', 'Space cuts right after Cancel'); await page.evaluate(() => document.exitFullscreen());
    await view.getByRole('button', { name: 'Collapse Multiview' }).click(); await view.waitFor({ state: 'detached' });
  });

  await check('only on a screen: Program or a screen of its own, or it says so in time', async () => {
    await open('Timers'); await set('countdown', 3, ...both, 'on-screen'); await says('When it ends on a screen, Program switches to Welcome and Stage screen switches to Time is up.'); await command('start');
    await says('Not on a screen, so nothing will switch when it ends.'); assert.equal(await cards().count(), 0, 'Nothing to warn about'); await shot('not-on-screen');
    await says('This timer was not on a screen when it ended, so nothing was switched.'); assert.equal(await shown(), 'worship worship');
    await open('Notes'); await command('reset'); await command('start'); await toasts.filter({ hasText: 'Service countdown did not switch anything' }).waitFor(); await shot('notice');
    // The bishop's screen has the countdown, and Program does not.
    await command('reset'); await onStage('counting'); await command('start');
    await cards().waitFor(); await until(async () => await shown() === 'welcome time-up', 'it switches both');
  });

  await check('two timers, and a phone that wants to join, each keep their place', async () => {
    await page.route('**/api/remote-links', route => route.fulfill({ json: { links: [{ id: 'l', url: 'https://remote.lumenlive.app/#x', name: 'Sunday team', areas: ['scenes'], who: 'link', people: [], ask: true, until: 'off', state: 'on', endsAt: null, createdAt: Date.now(), usedAt: null, quietUntil: null, phones: [] }], requests: [{ id: 'r', linkId: 'l', link: 'Sunday team', name: 'Ruth', device: 'Pixel', number: 42, askedAt: Date.now() }], service: { state: 'on', issue: null }, areas: ['scenes'], email: true, direct: { issue: null }, local: { on: false, issue: 'not-set-up', canSetUp: true, fingerprint: null, addresses: [] } } }));
    await set('countdown', 9, ...both); await set('speaker', 8, [scene('back', FOLLOW_PROGRAM)], { back: 'stage' }); await page.goto(`${base}/studio`); await page.locator('.remote-card').waitFor(); const boxes = () => page.evaluate(() => [...document.querySelectorAll('.timer-warning, .remote-card')].filter(card => getComputedStyle(card).visibility !== 'hidden').map(card => { const { top, bottom } = card.getBoundingClientRect(); return [card.className.split(' ')[0], top, bottom]; }));
    let alone; await until(async () => { const before = (await boxes())[0]; await wait(120); alone = (await boxes())[0]; return before[1] === alone[1]; }, 'the phone’s card has come in'); await command('start'); await cards().waitFor(); await command('start', 'speaker'); await until(async () => await cards().count() === 2, 'a card for each timer');
    assert.deepEqual((await lines()).map(card => card.at(-1)), ['When Service countdown ends', 'When Speaker clock ends']); await until(async () => { const all = (await boxes()).sort((a, b) => a[1] - b[1]); return all.length === 3 && all.at(-1)[0] === 'remote-card' && all.every((box, index) => !index || box[1] >= all[index - 1][2]); }, 'the phone’s card goes below them'); await shot('cards-together');
    await settled(); await cancel().nth(1).click(); await until(async () => (await timer('speaker')).runtime.actionsCancelled, 'the second one is cancelled'); assert.equal((await timer()).runtime.actionsCancelled, undefined, 'and only that');
    await until(async () => await shown() === 'welcome time-up', 'the other one runs'); await until(async () => { const [card] = await boxes(); return card?.[0] === 'remote-card' && card[1] === alone[1]; }, 'the phone’s card goes back up'); await page.unroute('**/api/remote-links');
  });

  await check('without the right to it there is no Cancel, and never a card on a screen of its own', async () => {
    const { user } = await ok(request.post(`${base}/api/users`, { data: { username: 'usher', displayName: 'Usher', password: 'fixture-usher-password' } })); await ok(request.post(`${base}/api/users/${user.id}/grants`, { data: { channelId: '*', role: 'viewer' } }));
    const other = await signIn('usher', 'fixture-usher-password'), theirs = await other.newPage(); await theirs.goto(base); await theirs.locator('.channel-nav').waitFor();
    const audience = await Promise.all(['/studio/output/stage', '/live', '/studio/output/screen_main'].map(async url => { const at = await context.newPage(); await at.goto(base + url); return at; }));
    await set('countdown', 6, ...both); await command('start'); await cards(theirs).waitFor(); await cards().waitFor(); assert.equal(await cancel(theirs).count(), 0); await shot('card-usher', theirs);
    for (const at of audience) { assert.equal(await at.locator('.timer-warnings, .timer-warning').count(), 0, at.url()); await at.close(); } await other.close();
  });

  await check('a Cancel that comes too late says so, and small windows keep the card whole', async () => {
    await page.goto(base); await open('Timers'); await page.setViewportSize({ width: 1000, height: 660 }); await set('countdown', 4, ...both); let late = true;
    await page.route('**/api/timers/countdown/command', async route => { if (late) await until(async () => (await timer()).runtime.fired, 'the timer ends first'); await route.continue(); });
    await command('start'); await settled(); await shot('card-small'); await cancel().click(); await toasts.filter({ hasText: 'Too late to cancel. This timer has already ended.' }).waitFor(); assert.equal(await shown(), 'welcome time-up');
    // With more to come the station can still stop that, and the message doesn't claim more.
    await clear(); await set('countdown', 3, [scene('main', 'welcome'), pause(4), scene('later', 'time-up')]); await command('start'); await settled(); await cancel().click(); const rest = toasts.filter({ hasText: 'The rest was cancelled' });
    await rest.getByText('The first switch had already happened.').waitFor(); await wait(4300); assert.equal((await studio()).program.id, 'welcome'); late = false; await page.unroute('**/api/timers/countdown/command'); await clear();
    // Without the station nothing is cancelled, and the card stays to try again.
    await set('countdown', 8, ...both); await command('start'); await settled(); await page.route('**/api/timers/countdown/command', route => route.abort('connectionrefused')); await cancel().click(); await toasts.filter({ hasText: 'The local timer service could not be reached.' }).waitFor(); assert.equal(await cards().count(), 1);
    await page.unroute('**/api/timers/countdown/command'); await cancel().click(); const undo = toasts.filter({ hasText: 'Switch cancelled' }).getByRole('button', { name: 'Undo' }); await undo.waitFor();
    // Someone else has undone it in the same moment.
    await page.route('**/api/timers/countdown/command', async route => { await command('restore-actions'); await route.continue(); }); await undo.click(); await cards().waitFor(); await page.unroute('**/api/timers/countdown/command'); assert.equal(await toasts.filter({ hasText: 'Too late to undo' }).count(), 0);
    await edit(content => { content.channels.find(channel => channel.id === 'countdown').name = 'Countdown to the New Year’s celebration on the main stage'; }); await save(state => { state.scenes.find(item => item.id === 'welcome').name = 'Happy New Year fireworks with the children’s choir'; });
    for (const [width, height] of [[1000, 660], [390, 780]]) {
      await page.setViewportSize({ width, height }); await command('reset'); await command('start'); await settled(); assert(await cards().evaluate(card => { const box = card.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight && card.scrollWidth <= card.clientWidth + 1; }), `The card fits in ${width}`); await until(() => reachable(), `Cancel is free at ${width}`); await shot(`card-long-${width}`);
    }
    // However long the line under the picture gets, it is the picture that makes room, and the foot of the page stays clear of the dock.
    await edit(content => { content.channels.find(channel => channel.id === 'countdown').name = 'Service countdown'; }); await page.setViewportSize({ width: 1000, height: 660 }); await save(state => { state.scenes.find(item => item.id === 'time-up').name = 'Choristers, please leave the stage through the left door'; });
    await says('When it ends, Program switches to Happy New Year fireworks with the children’s choir and Stage screen switches to Choristers, please leave the stage through the left door.');
    const dock = await page.getByRole('navigation', { name: 'Channel toolbar', exact: true }).boundingBox(), foot = await page.locator('.timer-channel-footer').boundingBox(), picture = await page.locator('.timer-preview').boundingBox(); await shot('page-long');
    assert(foot.y + foot.height <= dock.y, `The foot of the page ends at ${foot.y + foot.height}, the dock begins at ${dock.y}`); assert(Math.abs(picture.width / picture.height - 16 / 9) < .02 && picture.height >= 180, `The picture is ${picture.width} by ${picture.height}`);
  });

  await check('a scene is chosen from pictures, by its look or by its name', async () => {
    await open('Timers'); await set('countdown', 60, ...both); await page.getByRole('button', { name: 'Edit timer', exact: true }).click(); await page.getByRole('button', { name: /^After timer/ }).click();
    const search = picker.getByRole('textbox', { name: 'Find a scene' }), closed = () => picker.waitFor({ state: 'detached' }), names = async () => (await tiles.locator('.scene-tile-name').allInnerTexts()).map(name => name.trim()), focused = text => until(() => page.evaluate(() => { const at = document.activeElement; return (at.querySelector('.scene-tile-name') ?? at).textContent.trim() || at.getAttribute('aria-label'); }).then(now => now === text), `${text} has the focus`);
    const drawn = pictures => until(async () => (await pictures.evaluateAll(all => all.map(picture => picture.querySelectorAll('.scene-thumbnail-content > *').length))).every(Boolean), 'every scene is a picture');
    assert.equal(await field(1).getAttribute('aria-label'), 'Scene for action 1: Welcome'); await field(2).scrollIntoViewIfNeeded(); await drawn(page.locator('.scene-field-picture')); await shot('scene-field', settings);
    // Every scene of the station, in its order, with the chosen one marked.
    await field(1).click(); await picker.getByText('Program switches to it after this timer.').waitFor(); assert.deepEqual(await names(), (await studio()).scenes.map(item => item.name)); await drawn(picker.locator('.scene-tile-picture'));
    assert.deepEqual((await tiles.evaluateAll(all => all.filter(tile => tile.getAttribute('aria-pressed') === 'true').map(tile => tile.querySelector('.scene-tile-name').textContent.trim()))), ['Welcome']); await focused('Find a scene'); await shot('scene-window');
    // By name: words in any order and case. Enter takes the first, which is marked.
    await search.fill('UP time'); assert.deepEqual(await names(), ['Time is up']); await shot('scene-search'); await search.press('Enter'); await closed(); await says('When it ends, Program switches to Time is up and Stage screen switches to Time is up.');
    await until(async () => (await saved()).actions[0].sceneId === 'time-up', 'the choice is saved'); await focused('Time is up');
    await field(1).click(); await search.fill('organ'); await picker.getByText('No scene matches “organ”.').waitFor(); await search.press('Enter'); assert(await picker.isVisible(), 'Nothing to take'); await picker.getByRole('button', { name: 'Clear search' }).click(); await focused('Find a scene');
    // With the keys: down to the chosen scene, along the pictures, and back up to the search.
    await page.keyboard.press('ArrowDown'); await focused('Time is up'); await page.keyboard.press('ArrowLeft'); await focused('Worship'); await page.keyboard.press('Home'); await focused('Welcome'); await page.keyboard.press('End'); await focused((await names()).at(-1));
    await page.keyboard.press('Home'); await page.keyboard.press('ArrowUp'); await focused('Find a scene'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('w'); await until(async () => await search.inputValue() === 'w', 'a letter goes on with the search'); await page.keyboard.press('Escape'); await closed();
    assert.equal((await saved()).actions[0].sceneId, 'time-up', 'Closing changes nothing'); await field(1).click(); assert.equal(await search.inputValue(), ''); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter'); await closed(); await until(async () => (await saved()).actions[0].sceneId === 'worship', 'Enter takes the scene with the focus');
    // A screen can also go back to following Program.
    await field(2).click(); await picker.getByText('Stage screen switches to it after this timer.').waitFor(); assert.equal((await tiles.first().locator('.scene-tile-name').innerText()).trim(), 'Follow Program'); await drawn(picker.locator('.scene-tile-picture')); await shot('scene-window-screen'); await page.keyboard.press('Escape'); await closed();
    // Add asks for the scene first. Closing adds nothing.
    const add = page.getByRole('button', { name: 'Add after-timer action' }), count = () => page.locator('.timer-cue').count(); await add.click(); await picker.waitFor(); assert.equal(await tiles.and(page.locator('[aria-pressed="true"]')).count(), 0); await page.keyboard.press('Escape'); await closed(); assert.equal(await count(), 2);
    await add.click(); await tiles.filter({ hasText: 'Countdown' }).click(); await closed(); assert.equal(await count(), 3); await until(async () => { const { actions, after } = await saved(); return actions[2]?.sceneId === 'counting' && !after.outputs[actions[2].id]; }, 'it is for Program');
    // The second click of a double-click falls on the page below, where Send to Program may be.
    await page.evaluate(() => { window.below = 0; document.querySelector('#app').addEventListener('click', () => { window.below++; }); });
    const twice = async box => { await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); for (const clickCount of [1, 2]) { await page.mouse.down({ clickCount }); await page.mouse.up({ clickCount }); await wait(260); } };
    await field(1).click(); await picker.waitFor(); await wait(700); await page.evaluate(() => { window.below = 0; }); await twice(await tiles.first().boundingBox()); await closed(); assert.equal(await page.evaluate(() => window.below), 0); await until(async () => (await saved()).actions[0].sceneId === 'welcome', 'the first click chose it');
    // A scene that was deleted.
    await save(state => { state.scenes = state.scenes.filter(item => item.id !== 'counting'); }); await until(async () => await field(3).getAttribute('aria-label') === 'Scene for action 3: Missing scene', 'it says so'); await shot('scene-missing', settings); await pick(3, 'Worship'); assert.equal(await field(3).getAttribute('aria-label'), 'Scene for action 3: Worship');
    // In a very low window the pictures may need a scroll, but never the title and the way out.
    await page.setViewportSize({ width: 1280, height: 420 }); await field(2).click(); await picker.waitFor(); await wait(400); await shot('scene-window-low');
    assert(await picker.evaluate(panel => [panel.querySelector('h2'), panel.querySelector('input'), [...panel.querySelectorAll('button')].find(button => /^close$/i.test((button.getAttribute('aria-label') ?? button.textContent).trim()))].every(part => { const at = part.getBoundingClientRect(); return at.top >= 0 && at.bottom <= innerHeight; })), 'The title, the search and the close button are in view'); await page.keyboard.press('Escape'); await closed();
    for (const [width, height] of [[1000, 660], [390, 780]]) {
      await page.setViewportSize({ width, height }); await field(2).click(); await picker.waitFor(); await wait(400); await shot(`scene-window-${width}`);
      assert(await page.locator('.scene-picker-dialog').evaluate(panel => { const box = panel.getBoundingClientRect(), title = panel.querySelector('h2').getBoundingClientRect(), chosen = panel.querySelector('[aria-pressed="true"]').getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight && title.top > box.top && chosen.bottom < box.bottom && !panel.scrollTop && panel.scrollWidth <= panel.clientWidth; }), `The window fits in ${width}, with its title and the chosen scene`);
      await page.keyboard.press('Escape'); await closed();
    }
    await page.setViewportSize({ width: 1280, height: 800 }); await page.getByRole('button', { name: 'Close timer settings', exact: true }).click();
  });

  assert.deepEqual(errors, []);
} catch (error) { failed++; console.error(error); }
finally { await browser?.close(); server.kill('SIGTERM'); }
console.log(failed ? `${failed} failed` : 'All passed'); process.exitCode = failed ? 1 : 0;
