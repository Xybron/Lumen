// All of shared remote links at once, with nothing played but Lumen's cloud: a station with its engine, the public relay
// in Cloudflare's own runtime, the operator's window, and two people who use the link in a church, one on an Android
// phone (Chrome) and one on an iPhone (Safari's engine). Nothing leaves this computer.
//   node backend/test/remote-links-browser.mjs                       after npm run build
//   LUMEN_TEST_ROOT=<folder with backend/dist and frontend/dist>     to test another build
//   LUMEN_SCREENSHOT_DIR=<folder>                                    keeps a picture of every step
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpeg from 'ffmpeg-static';
import { chromium, devices, webkit } from 'playwright-core';
import sharp from 'sharp';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { withStationNotes } from './station-notes.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), root = process.env.LUMEN_TEST_ROOT || repo, shots = process.env.LUMEN_SCREENSHOT_DIR || '';
const chrome = process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', safari = process.env.LUMEN_WEBKIT_PATH ?? path.join(os.homedir(), 'Library/Caches/ms-playwright/webkit-2336/pw_run.sh');
// The relay's helper takes fetch away, so that its own tests reach nobody.
const fetching = globalThis.fetch, { config, createCloud, root: relayRoot } = await import('../../remote-relay/test/helpers.js'), { build } = await import('../../remote-relay/scripts/build.mjs');
globalThis.fetch = fetching;
const { createTestHarness } = createRequire(path.join(relayRoot, 'package.json'))('wrangler');

const data = await testTempDir('lumen-remote-links-browser-'), served = await testTempDir('lumen-remote-page-'), began = performance.now(), after = [], wrong = [];
if (shots) await fs.mkdir(shots, { recursive: true });
const wait = ms => new Promise(done => setTimeout(done, ms));
const step = (what, ms) => console.log(`${((performance.now() - began) / 1000).toFixed(1).padStart(6)} s  ok  ${what}${ms === undefined ? '' : `: ${Math.round(ms)} ms`}`);
/** Resolves with what was found, and says what never came. */
async function until(what, look, ms = 15_000) {
  for (const end = performance.now() + ms; ;) {
    let failed = ''; const found = await Promise.resolve().then(look).catch(error => { failed = ` (${error.message.split('\n')[0]})`; });
    if (found) return found;
    if (performance.now() > end) throw new Error(`Waited too long for ${what}${failed}`);
    await wait(40);
  }
}
async function freePort() { const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening'); const { port } = server.address(); server.close(); await once(server, 'close'); return port; }

// ── The internet, the relay and the station ─────────────────────────────────
/** Between everyone and the relay. When a line is cut nobody is told: what is sent simply never arrives. */
async function internet() {
  const lines = new Set(); let on = true, to = null;
  const server = net.createServer(here => {
    here.on('error', () => {});
    if (!on) { here.pause(); lines.add([here]); return; }
    const there = net.connect(to), line = [here, there]; lines.add(line); there.on('error', () => {});
    here.pipe(there); there.pipe(here);
    for (const end of line) end.on('close', () => { lines.delete(line); for (const other of line) other.destroy(); });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    leadsTo(url) { to = { host: url.hostname, port: Number(url.port) }; },
    cut() { on = false; for (const [here, there] of lines) { here.unpipe(); here.pause(); there?.unpipe(); there?.pause(); } },
    /** What hung goes away, and new lines work again. */
    back() { on = true; for (const line of lines) for (const end of line) end.destroy(); lines.clear(); },
    async close() { for (const line of lines) for (const end of line) end.destroy(); server.close(); await once(server, 'close'); },
  };
}
const cloud = await createCloud(), line = await internet(), codes = [];
after.push(() => line.close());
await build({ origin: line.origin, from: path.join(root, 'frontend/dist/phone'), to: path.join(served, 'dist') });
await fs.writeFile(path.join(served, 'wrangler.json'), JSON.stringify({ ...config, $schema: undefined, main: path.join(relayRoot, 'src/index.js'), assets: { ...config.assets, directory: path.join(served, 'dist') } }));
const relay = createTestHarness({ root: served, workers: [{ configPath: 'wrangler.json', vars: { PASS_KEYS: cloud.publicKey }, secrets: {} }] });
line.leadsTo((await relay.listen()).url); after.push(() => relay.close());

const port = await freePort(), base = `http://127.0.0.1:${port}`; let said = '';
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|VITE_|SUPABASE_|POWERSYNC_|NODE_OPTIONS$)/.test(key)));
/** As the desktop app starts it. This test is Lumen's cloud. */
async function startStation() {
  const child = spawn(process.execPath, [path.join(repo, 'backend/test/fixtures/remote-station.mjs'), root, line.origin], { cwd: root, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...clean, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: data, LUMEN_RENDERER_URL: base } });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', text => { said += text; });
  const ended = once(child, 'exit'), ready = new Promise(done => child.on('message', async message => {
    if (message.ready) { done(true); return; }
    const { id, action, body } = message;
    if (action === 'pass') child.send({ id, answer: { pass: await cloud.pass(body.route), expiresAt: Date.now() + 6 * 3_600_000, email: true } });
    else { codes.push(body); child.send({ id, answer: { sent: true } }); }
  }));
  if (await Promise.race([ready, ended, wait(30_000)]) !== true) throw new Error('The station didn’t start.');
  return { internet: on => child.send({ internet: on }), async stop() { if (child.exitCode === null) { child.kill('SIGTERM'); await ended; } } };
}
let station = await startStation(); after.push(() => station.stop());

// ── The operator ────────────────────────────────────────────────────────────
const browsers = await Promise.all([
  chromium.launch({ executablePath: chrome, headless: true }),
  chromium.launch({ executablePath: chrome, headless: true, args: ['--autoplay-policy=document-user-activation-required'] }),
  webkit.launch({ executablePath: safari }),
]);
after.push(() => Promise.all(browsers.map(browser => browser.close())));
const office = await browsers[0].newContext({ viewport: { width: 1440, height: 900 } });
assert.equal((await office.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
async function api(to, method = 'GET', body) {
  const answer = await office.request.fetch(`${base}/api${to}`, { method, data: body }), text = await answer.text();
  assert.ok(answer.ok(), `${method} ${to}: ${answer.status()} ${text}`); return text ? JSON.parse(text) : null;
}
const studio = () => api('/studio'), links = () => api('/remote-links'), shown = channel => api(`/worship/channels/${channel}`), program = async () => (await studio()).program?.id ?? null;
const command = async command => api('/studio/command', 'POST', { revision: (await studio()).revision, command });

const COLOURS = { red: ['Wide camera', '#d52a30', 0], green: ['Preacher', '#20b66a', 1], blue: ['Band', '#245cdb', 2] };
await fs.mkdir(path.join(data, 'media/music'), { recursive: true });
execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '20', '-c:a', 'pcm_s16le', path.join(data, 'media/music/main.wav')]);
/** Channels, songs, a note, and scenes with one colour each, which a picture can be recognised by. */
async function prepare() {
  const { workspace } = await api('/settings/workspace'), mark = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="440" height="440"><rect width="440" height="440" rx="70" fill="#12603c"/><path fill="#fff" d="M195 90h50v80h80v50h-80v130h-50V220h-80v-50h80z"/></svg>')).png().toBuffer();
  await api('/settings/workspace', 'PATCH', { revision: workspace.revision, name: 'Grace Chapel', location: 'Accra', logo: `data:image/png;base64,${mark.toString('base64')}` });
  const slide = (id, title, body) => ({ id, type: 'text', title, body, durationMs: 60_000, background: { kind: 'color', color: '#142522' } });
  const content = await withStationNotes(office.request, base, { version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off' },
    channels: [['bible', 'Scripture', 'scripture'], ['songs', 'Worship', 'lyrics'], ['welcome', 'Announcements', 'presentation']].map(([id, name, kind]) => ({ id, name, kind, playlistId: id, defaultMode: 'manual' })),
    playlists: [{ id: 'bible', name: 'Scripture', items: [] }, { id: 'songs', name: 'Worship', items: [] }, { id: 'welcome', name: 'Announcements', items: [slide('one', 'Welcome', 'Good to see you'), slide('two', 'Next Sunday', 'Ten o’clock')] }] });
  const notes = content.channels.find(channel => channel.kind === 'notes'), note = (id, body, more) => ({ id, type: 'notes', title: 'Walking by faith', body, durationMs: 60_000, background: { kind: 'color', color: '#142522' }, ...more });
  content.playlists.find(playlist => playlist.id === notes.playlistId).items.push(note('faith', 'We walk by faith, not by sight'), note('faith-2', 'Trust him with the next step', { notesSourceId: 'faith' }));
  await api('/content', 'PUT', content);
  const song = await api('/worship/songs', 'POST', { title: 'Morning Light', sections: [{ id: 'verse', label: 'Verse 1', text: 'Morning light surrounds us' }, { id: 'chorus', label: 'Chorus', text: 'Sing a joyful song of hope' }] });
  await api('/worship/channels/songs/command', 'POST', { revision: (await shown('songs')).revision, command: { type: 'setlist', songIds: [song.id] } });
  const state = await studio();
  await api('/studio', 'PUT', { ...state, scenes: Object.entries(COLOURS).map(([id, [name, background]]) => ({ id, name, background, layers: [] })), previewSceneId: 'red', masterMuted: false, masterVolume: 1,
    sources: [{ id: 'main', name: 'Service mixer', kind: 'audio', url: 'media/music/main.wav', loop: true, audio: { volume: .6, muted: false, mode: 'follow', delayMs: 0 } }] });
  await command({ type: 'set-main-audio', sourceId: 'main' });
  // Phones never add a scene, so each channel is shown once from here first.
  for (const channel of ['bible', 'songs', notes.id]) await api(`/studio/channels/${channel}/program`, 'POST', { revision: (await studio()).revision, transition: 'cut' });
  await command({ type: 'take', sceneId: 'red' });
  return notes.id;
}
const engine = async on => {
  await api(`/studio/engine/${on ? 'start' : 'stop'}`, 'POST', {});
  await until(`the engine to ${on ? 'run' : 'stop'}`, async () => ((await api('/studio/status')).state === 'running') === on, 50_000);
};

// ── The phones ──────────────────────────────────────────────────────────────
/** One pixel out of a video or a drawing, from where no words are. */
const colour = (page, selector) => page.evaluate(selector => {
  const element = document.querySelector(selector), [width, height] = element instanceof HTMLVideoElement ? [element.videoWidth, element.videoHeight] : [element?.width, element?.height];
  if (!element || !width || element instanceof HTMLVideoElement && element.readyState < 2) return null;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(element, width * .1, height * .1, width * .05, height * .05, 0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
}, selector);
const isColour = (rgb, name) => { const at = COLOURS[name][2]; return !!rgb && rgb[at] > 90 && [1, 2].every(other => rgb[at] > rgb[(at + other) % 3] * 1.4); };

class Phone {
  constructor(name, page) { this.name = name; this.page = page; }
  static async open(browser, name, link, device, { origin = line.origin, away = false } = {}) {
    const context = await browser.newContext({ ...devices[device], defaultBrowserType: undefined, ignoreHTTPSErrors: origin !== line.origin }), page = await context.newPage(), phone = new Phone(name, page);
    // Only a relay for pictures could reach a phone that is away, and there is none yet.
    if (away) await page.addInitScript(() => { const Peer = RTCPeerConnection; window.RTCPeerConnection = class extends Peer { constructor(settings) { super({ ...settings, iceTransportPolicy: 'relay' }); } }; });
    page.setDefaultTimeout(12_000); page.on('pageerror', error => wrong.push(`${name}: ${error.stack}`));
    page.on('console', message => { if (['error', 'warning'].includes(message.type())) wrong.push(`${name}: ${message.text()}`); });
    await page.goto(`${origin}/#${link.url.split('#')[1]}`); return phone;
  }
  button(name) { return this.page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }); }
  async tap(name) { await this.button(name).first().tap(); }
  /** Something goes live. The buttons rest for a moment after it, so that half of a double tap does nothing. */
  async live(name) { await this.tap(name); await wait(650); }
  /** Another page of the remote. */
  async turnTo(tab) { await this.page.locator('.tabs button', { hasText: tab }).tap(); }
  async reads(words, ms) { await this.page.getByText(words).first().waitFor({ timeout: ms ?? 12_000 }); }
  sees(selector, name, what, ms) { return until(`${this.name} to see ${what}`, async () => isColour(await colour(this.page, selector), name), ms); }
  async join() { await this.page.getByLabel('Your name').fill(this.name); await this.tap('Join'); }
  async picture(name) { if (shots) await this.page.screenshot({ path: path.join(shots, `${name}-${this.name.toLowerCase()}.png`) }); }
}
const PROGRAM = '.bus.program video', PREVIEW = '.bus.preview canvas', tile = number => `.tiles li:nth-child(${number}) canvas`;
const known = async name => (await links()).links.flatMap(link => link.phones).find(phone => phone.name === name);
const here = name => until(`${name} to be connected`, async () => (await known(name))?.connected && known(name), 40_000);

try {
  const notes = await prepare(); await engine(true); step('a station with channels, scenes and a running engine');
  const page = await office.newPage(); page.on('pageerror', error => wrong.push(`Operator: ${error.stack}`)); page.setDefaultTimeout(12_000); await page.goto(`${base}/studio`);
  const dialog = page.locator('.share-remote-dialog'), press = (scope, name) => scope.getByRole('button', { name, exact: true }).click(), card = page.locator('.remote-card');
  const settled = scope => scope.locator('.remote-ask-actions.settled').first().waitFor();

  await press(page, 'More Program controls'); await page.locator('.program-menu').getByRole('button', { name: /^Share remote/ }).click();
  await press(dialog, 'Create link'); await dialog.getByRole('button', { name: 'Copy link', exact: true }).waitFor(); await press(dialog, 'Everything');
  const [link] = await until('the link', async () => { const { links: found } = await links(); return found[0]?.areas === 'all' && found; });
  await until('the relay', async () => (await links()).service.state === 'on'); step('a link is made and the relay lets this computer in');

  // Ruth is let in from the dialog, Daniel from the card over whatever the operator does.
  const ruth = await Phone.open(browsers[1], 'Ruth', link, 'Pixel 7'), daniel = await Phone.open(browsers[2], 'Daniel', link, 'iPhone 15');
  await ruth.join(); await ruth.reads('Waiting to be let in.'); const number = (await links()).requests[0].number; await ruth.reads(String(number));
  await dialog.getByText('Ruth wants to join').waitFor(); await settled(dialog); if (shots) await page.screenshot({ path: path.join(shots, 'asks.png') });
  await press(dialog, 'Allow'); await ruth.page.locator('.scenes').waitFor();
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
  await daniel.join(); await card.getByText('Daniel wants to join').waitFor(); await settled(card); if (shots) await page.screenshot({ path: path.join(shots, 'card.png') });
  await press(card, 'Allow'); await daniel.page.locator('.scenes').waitFor(); step('both ask, show the same number as the computer, and are let in');

  for (const phone of [ruth, daniel]) {
    await phone.sees(PROGRAM, 'red', 'Program', 20_000); for (const [at, name] of Object.keys(COLOURS).entries()) await phone.sees(tile(at + 1), name, `scene ${at + 1}`);
    assert.equal((await here(phone.name)).network, 'same', `${phone.name} talks straight to this computer`);
  }
  await ruth.picture('scenes'); await daniel.picture('scenes'); step('both see Program and every scene, straight from this computer');
  for (const { page } of [ruth, daniel]) { assert.ok(await page.locator('.top .church-mark img').evaluate(image => image.decode().then(() => image.naturalWidth > 0))); assert.equal(await page.locator('.top-station').innerText(), 'Grace Chapel'); }
  step('and whose station it is, with the church’s logo');

  // Preview is Ruth's own, and Program is everyone's.
  const desk = (await studio()).previewSceneId;
  await ruth.tap('Preacher, scene 2'); await ruth.sees(PREVIEW, 'green', 'her Preview'); assert.equal((await studio()).previewSceneId, desk, 'Preview in Studio stays'); assert.equal(await program(), 'red');
  let at = performance.now(); await ruth.tap('Cut to Preacher'); await ruth.sees(PROGRAM, 'green', 'her cut'); step('from a tap on Cut to the picture on her own phone', performance.now() - at); await wait(650);
  assert.equal(await program(), 'green'); await daniel.sees(PROGRAM, 'green', 'her cut too'); await ruth.sees(PREVIEW, 'red', 'the scene that was on Program');
  await ruth.tap('Band, scene 3'); await ruth.live('Fade to Band, half a second'); await daniel.sees(PROGRAM, 'blue', 'the fade'); assert.equal(await program(), 'blue');

  // A workflow that runs on the computer: both see what is on and what comes next, and Next on a phone goes on with it.
  {
    const show = (id, sceneId) => ({ id, kind: 'show', shows: { type: 'scene', sceneId }, outputId: null, x: 300, y: 0 }), strip = (phone, words) => phone.page.locator('.flow', { hasText: words }).waitFor();
    const { workflow } = await api('/workflows', 'POST', { name: 'Opening', cards: [{ id: 'start', kind: 'start', x: 0, y: 0 }, show('first', 'red'), show('second', 'blue')], lines: [{ id: 'one', from: 'start', to: 'first', when: 'now' }, { id: 'two', from: 'first', to: 'second', when: 'next' }] });
    await api(`/workflows/${workflow.id}/start`, 'POST', {}); await ruth.sees(PROGRAM, 'red', 'how it begins'); for (const phone of [ruth, daniel]) await strip(phone, /Wide camera\s*Next: Band/); await ruth.picture('workflow');
    at = performance.now(); await ruth.live('Next: Band'); await daniel.sees(PROGRAM, 'blue', 'what comes next'); for (const phone of [ruth, daniel]) await strip(phone, /Band\s*The workflow is done\./);
    assert.equal(await program(), 'blue'); step('a workflow runs on the computer, and Next on a phone goes on with it', performance.now() - at);
  }

  // Two people, two areas, at the same time. Neither is in the other's way.
  await daniel.reads('Ruth is on Scenes.');
  await Promise.all([(async () => {
    await daniel.turnTo('Scripture'); await daniel.page.getByLabel('Reference or words').fill('John 3:16'); await daniel.page.locator('.cue-main', { hasText: 'so loved the world' }).first().tap();
    await daniel.live(/^Send John 3:16.* live$/); await until('the verse', async () => { const { live } = await shown('bible'); return live && /so loved the world/.test(JSON.stringify(live)); });
  })(), (async () => {
    await ruth.turnTo('Lyrics'); await ruth.tap(/^Morning Light/); await ruth.page.locator('.cue-main', { hasText: 'Morning light surrounds us' }).tap();
    await ruth.live(/^Send .*Verse 1.* live$/); await until('the song', async () => /Morning light surrounds/.test(JSON.stringify((await shown('songs')).live)));
    await ruth.live(/^Send .*Chorus.* live$/); await until('its next part', async () => /joyful song of hope/.test(JSON.stringify((await shown('songs')).live)));
  })()]);
  assert.equal(await program(), 'blue', 'Sending words never switches Program'); await ruth.picture('lyrics'); await daniel.picture('scripture');
  step('one sends a verse while the other goes through a song');
  await ruth.live('Put Worship on the screen').catch(async () => { throw new Error(`No button puts the song on screen: ${(await ruth.page.locator('button').evaluateAll(all => all.map(button => button.getAttribute('aria-label') ?? button.textContent.trim()))).join(' | ')}`); });
  await until('the song on Program', async () => (await studio()).scenes.find(scene => scene.id !== 'blue' && scene.layers.length && /Worship/.test(scene.name))?.id === await program()); await ruth.reads('On screen');
  await ruth.live('Hide Worship from the screen'); await until('the song is hidden', async () => (await shown('songs')).blanked); await ruth.live('Show Worship on the screen again'); await until('the song is back', async () => !(await shown('songs')).blanked);
  step('a song goes on Program, is hidden and shown again');

  await ruth.turnTo('Notes'); await ruth.page.getByRole('button', { name: /^Send .*next step.* live$/ }).waitFor(); /* Nobody sent one yet: the screen has the first. */ const isLive = words => until(`“${words}” to be live`, async () => (await ruth.page.locator('.cue.live').innerText()).includes(words));
  await ruth.page.locator('.cue-main', { hasText: 'next step' }).tap(); await ruth.live(/^Send .* live$/); await isLive('next step'); await ruth.live('Previous, back by one'); await isLive('not by sight'); await ruth.live(/^Send .* live$/); await isLive('next step');
  // Daniel has Scenes now. Her button doesn't go dark without a word: it says who has them, and how to get them.
  await daniel.turnTo('Scenes'); await daniel.reads('Ruth is on Scenes.'); await wait(700); await daniel.live('Take over'); await ruth.reads('Daniel took over Scenes.');
  await ruth.live('Put Notes on the screen'); await ruth.reads('Daniel is on Scenes.'); assert.equal(await ruth.page.locator('.notice').count(), 1); await ruth.picture('scenes-taken'); await wait(700); await ruth.live('Take over');
  await daniel.reads('Ruth took over Scenes.'); await wait(700); await daniel.tap('Close');
  await ruth.live('Put Notes on the screen'); await ruth.reads('On screen'); await ruth.picture('notes'); step('notes go live, back and on, and on Program, also when someone else had Scenes');

  await daniel.turnTo('Audio'); await daniel.live('Mute main audio'); await until('silence', async () => (await studio()).sources.find(source => source.id === 'main').audio.muted); await daniel.live('Unmute main audio');
  await until('sound', async () => !(await studio()).sources.find(source => source.id === 'main').audio.muted); await daniel.picture('audio'); step('the main audio is muted and heard again');

  // Whoever wants an area someone else has takes it over, and hears about it.
  await ruth.turnTo('Scenes'); await ruth.tap('Wide camera, scene 1'); await ruth.live('Cut to Wide camera'); await until('her cut', async () => await program() === 'red');
  await daniel.turnTo('Scenes'); await daniel.reads('Ruth is on Scenes.'); await wait(700); await daniel.live('Take over'); await ruth.reads('Daniel took over Scenes.');
  await daniel.tap('Preacher, scene 2'); await daniel.live('Cut to Preacher'); await until('his cut', async () => await program() === 'green'); await ruth.picture('taken'); step('Daniel takes over from Ruth');

  // The internet of the building goes. Nobody says so, and the phones in it go on.
  line.cut(); station.internet(false); at = performance.now();
  await daniel.tap('Band, scene 3'); await daniel.live('Cut to Band'); await daniel.sees(PROGRAM, 'blue', 'his cut without the internet'); assert.equal(await program(), 'blue'); step('without the internet a cut works as before');
  await until('Lumen to notice', async () => (await links()).service.state === 'offline', 60_000); step('Lumen notices that the internet is gone', performance.now() - at);
  await wait(3000); await daniel.tap('Wide camera, scene 1'); await daniel.live('Cut to Wide camera'); await ruth.sees(PROGRAM, 'red', 'Daniel’s cut'); await daniel.picture('outage');
  for (const phone of [ruth, daniel]) assert.equal((await known(phone.name)).connected, true, `${phone.name} is still in`);
  // Someone new can't use the link now, but can come in at this computer's own address.
  await api('/remote-links/local', 'POST'); const { addresses } = (await links()).local;
  if (addresses.length) {
    const esther = await Phone.open(browsers[2], 'Esther', link, 'iPhone 15', { origin: addresses[0].origin }); await esther.join(); await card.getByText('Esther wants to join').waitFor(); await settled(card); await press(card, 'Allow');
    await esther.sees(PROGRAM, 'red', 'Program at the own address', 20_000); await esther.tap('Preacher, scene 2'); await esther.reads('Daniel is on Scenes.'); await wait(700); await esther.live('Take over'); await esther.live('Cut to Preacher');
    await until('her cut', async () => await program() === 'green'); await daniel.sees(PROGRAM, 'green', 'Esther’s cut'); await esther.live('Cut to Wide camera'); await esther.picture('own-address'); await esther.page.context().close(); step('a new phone comes in without the internet, at this computer’s own address');
  } else console.log('         This computer is on no network now, so nobody can come in at its own address.');
  line.back(); station.internet(true); at = performance.now(); await until('the relay again', async () => (await links()).service.state === 'on', 60_000); step('the relay is back after the internet', performance.now() - at);

  // Away from church no straight way leads to this computer, so everything goes through the relay.
  const miriam = await Phone.open(browsers[1], 'Miriam', link, 'Pixel 7', { away: true }); await miriam.join(); await card.getByText('Miriam wants to join').waitFor(); await settled(card); await press(card, 'Allow'); await miriam.page.locator('.scenes').waitFor();
  await miriam.turnTo('Slides'); await miriam.page.locator('.cue-main', { hasText: 'Next Sunday' }).tap(); at = performance.now(); await miriam.tap('Send Next Sunday live');
  await miriam.page.locator('.cue.live', { hasText: 'Next Sunday' }).waitFor(); step('a phone away from church sends a slide through the relay', performance.now() - at);
  await miriam.reads('No live picture', 30_000); assert.equal((await known('Miriam')).network, 'internet'); await miriam.picture('away'); await miriam.page.context().close(); step('and hears that it has no pictures there yet');

  // The engine stops and starts. Without it nobody would see a cut, but words can still be sent.
  await engine(false); await ruth.reads('Live pictures are off.'); assert.equal(await ruth.button(/^Cut/).getAttribute('aria-disabled'), 'true'); await ruth.picture('engine-off');
  await daniel.turnTo('Scripture'); await daniel.reads('Pictures are off. You can still send.'); await daniel.live(/^Send John 3:17.* live$/); await until('the next verse', async () => /through him might be saved/.test(JSON.stringify((await shown('bible')).live))); await daniel.picture('engine-off');
  await engine(true); await daniel.turnTo('Scenes'); for (const phone of [ruth, daniel]) await phone.sees(PROGRAM, 'red', 'Program again', 25_000); step('without the engine words still go live, and with it the pictures are back');

  // Lumen is closed and opened again.
  await station.stop(); await ruth.reads(/Reconnecting|Can’t reach Lumen/); at = performance.now(); station = await startStation();
  for (const phone of [ruth, daniel]) await here(phone.name); step('both are in again after Lumen starts, without asking', performance.now() - at); assert.equal((await links()).requests.length, 0);
  await engine(true); for (const phone of [ruth, daniel]) await phone.sees(PROGRAM, 'red', 'Program after the start', 25_000);

  // What a link allows changes at once, and so does who is in.
  await api(`/remote-links/${link.id}`, 'PATCH', { areas: ['scripture', 'lyrics', 'notes'] }); await ruth.reads(/Scenes.* turned off for you\./); assert.equal(await ruth.page.locator('.tabs button', { hasText: 'Scenes' }).count(), 0); await ruth.picture('fewer-areas');
  await api(`/remote-links/${link.id}/phones/${(await known('Ruth')).id}`, 'DELETE'); await ruth.reads('You were disconnected.'); await daniel.page.locator('.tabs').waitFor();
  await api(`/remote-links/${link.id}`, 'PATCH', { on: false }); await daniel.reads('This link has ended.'); await daniel.picture('ended'); step('fewer areas, a removed phone and a link that ends');

  // Only chosen people, who show that the address is theirs.
  const { links: [, team] } = await api('/remote-links', 'POST', { name: 'Scripture team', areas: ['scripture'], who: 'people', people: ['grace@example.org'], ask: false, until: 'week' });
  const grace = await Phone.open(browsers[2], 'Grace', team, 'iPhone 15'); await grace.page.getByLabel('Your name').fill('Grace'); await grace.page.getByLabel('Email').fill('grace@example.org'); await grace.tap('Send code');
  const { code, to } = await until('the email', () => codes.at(-1)); assert.equal(to, 'grace@example.org'); await grace.page.getByLabel('6-digit code').fill(code); // The sixth digit sends it.
  await grace.page.locator('.content').waitFor(); assert.equal(await grace.page.locator('.tabs').count(), 0, 'One area needs no tabs'); await grace.sees('.thumb video', 'red', 'Program without Scenes', 20_000); await grace.picture('chosen');
  step('a chosen person comes in with the code from the email');

  // Nothing went wrong on the way. A line that was cut says so in a browser's console.
  // Taking a picture adds a style in Safari's engine, which the page's policy refuses.
  const left = wrong.filter(text => !/WebSocket connection to|WebSocket network error|Failed to load resource|The network connection was lost|Could not connect/.test(text) && !(shots && /^\w+: Refused to apply a stylesheet/.test(text)));
  assert.deepEqual(left, []); assert.doesNotMatch(said, /Unhandled rejection|TypeError|ReferenceError/); step('nobody saw an error');
} catch (error) {
  if (shots) for (const [at, context] of browsers.flatMap(browser => browser.contexts()).entries()) for (const open of context.pages()) await open.screenshot({ path: path.join(shots, `failed-${at}.png`) }).catch(() => {});
  console.error(error); console.error(wrong.slice(-12).join('\n')); console.error(said.split('\n').slice(-40).join('\n')); process.exitCode = 1;
} finally { for (const run of after.reverse()) await Promise.resolve().then(run).catch(error => console.error(error)); }
process.exit();
