// Share remote, the join card and the header button on a disposable station. The station's side of
// /api/remote-links is played by this test, with its rules, so every state and every order of answers can happen.
//   node backend/test/remote-dialog-browser.mjs            after npm run build
//   LUMEN_TEST_ROOT=<folder with backend/dist and frontend/dist>   to test another build
//   LUMEN_SCREENSHOT_DIR=<folder>                          to keep a picture of every state
//   node backend/test/remote-dialog-browser.mjs dock       only the checks with this in their name
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright-core';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { REMOTE_AREAS, REMOTE_LIMITS, REMOTE_ORIGIN, remoteAreasOf, remoteEndsAt } from '../../shared/remote-control.js';

const root = process.env.LUMEN_TEST_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.LUMEN_SCREENSHOT_DIR || '';
const data = await testTempDir('lumen-share-remote-');
if (shots) await fs.mkdir(shots, { recursive: true });
const port = await new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|VITE_|SUPABASE_|POWERSYNC_|NODE_OPTIONS$)/.test(key)));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, what) { const end = Date.now() + 15_000; for (;;) { try { if (await check()) return; } catch {} if (Date.now() > end) throw Error(`Waited too long: ${what}`); await wait(40); } }

const HOUR = 3_600_000, DAY = 24 * HOUR;
let ids = 0;
const id = kind => `${kind}-${++ids}`;
const secret = () => Array.from({ length: 44 }, () => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 56)]).join('');
/** The station's half, shared by every window that is given it. */
function station(options = {}) {
  const state = { links: [], requests: [], service: { state: 'idle', issue: null }, areas: [...REMOTE_AREAS], email: true, direct: { issue: null }, local: { on: false, issue: 'not-set-up', canSetUp: true, fingerprint: null, addresses: [] }, ...options };
  const sockets = new Set(), asked = [], routes = new Set();
  const self = { state, asked, /** What came while it was down. */ missed: [], plan: true, down: false, gate: null, refuse: null, /** The next change is made, and its answer lost. */ lose: false,
    changed() { for (const socket of sockets) socket.send(JSON.stringify({ t: 'remote-links' })); },
    /** Every window loses its connection for a moment. */
    drop() { for (const socket of sockets) socket.close(); sockets.clear(); },
    link(fields = {}) {
      const link = { id: id('link'), url: `${REMOTE_ORIGIN}/#${secret()}`, name: 'Sunday team', areas: ['scenes', 'scripture', 'lyrics', 'notes', 'slides'], who: 'link', people: [], ask: true, until: 'off', state: 'on', createdAt: Date.now(), usedAt: null, quietUntil: null, phones: [], ...fields };
      if (!('endsAt' in link)) link.endsAt = remoteEndsAt(link.until);
      state.links.push(link); state.service.state = 'on';
      return link;
    },
    phone(link, name, fields = {}) { const phone = { id: id('phone'), name, device: 'iPhone', letIn: 'operator', connected: true, network: 'same', areas: [], joinedAt: Date.now(), seenAt: Date.now(), ...fields }; link.phones.push(phone); link.usedAt = Date.now(); return phone; },
    /** Turned off, or its time is up: nobody is in any more. */
    end(link, how) { link.state = how; for (const phone of link.phones) Object.assign(phone, { connected: false, network: null, areas: [] }); if (how === 'expired') link.endsAt = Date.now() - HOUR; },
    ask(link, name, fields = {}) { const request = { id: id('request'), linkId: link.id, link: link.name, name, device: 'Pixel', number: 42, askedAt: Date.now(), ...fields }; state.requests.push(request); return request; },
  };
  const no = (status, error) => ({ status, json: { error, ...(status === 402 ? { code: 'PRO_REQUIRED', feature: 'remote' } : {}) } });
  const paid = () => self.plan ? null : no(402, 'Remote Control requires Lumen Pro. View your plan in Settings → Account & billing.');
  const strangers = link => link.phones.filter(phone => phone.letIn === 'open');
  const unasked = link => no(409, strangers(link).length === 1 ? 'A phone came in without being asked. Keep it or remove it.' : `${strangers(link).length} phones came in without being asked. Keep them or remove them.`);
  function settle(link, keep) { for (const phone of strangers(link)) if (keep === 'keep') phone.letIn = 'operator'; else link.phones.splice(link.phones.indexOf(phone), 1); }
  function answer(method, parts, body) {
    if (self.refuse) { const refused = self.refuse(method, parts.join('/'), body); if (refused) return refused; }
    if (method === 'GET' || parts[0] === 'check') return null;
    if (method === 'POST' && !parts.length) {
      if (paid()) return paid();
      if (state.links.length >= REMOTE_LIMITS.links) return no(409, 'You can have up to 20 links.');
      assert.deepEqual(Object.keys(body).sort(), ['areas', 'ask', 'name', 'people', 'until', 'who'], 'A new link has every field');
      self.link({ ...body, phones: [] }); return null;
    }
    if (parts[0] === 'requests') {
      const at = state.requests.findIndex(item => item.id === parts[1]);
      if (at < 0) return no(409, 'This phone isn’t waiting any more.');
      if (body.allow && paid()) return paid();
      const [request] = state.requests.splice(at, 1), link = state.links.find(item => item.id === request.linkId);
      if (body.allow) self.phone(link, request.name, { device: request.device });
      return null;
    }
    if (parts[0] === 'new-key') { state.links = []; state.requests = []; state.service = { state: 'idle', issue: null }; return null; }
    if (parts[0] === 'local') { state.local = { on: true, issue: null, canSetUp: true, fingerprint: 'A1:B2:C3:D4:E5:F6:07:18', addresses: [{ address: '192.168.1.24', hotspot: false, origin: 'https://192.168.1.24:4433' }, { address: '192.168.2.1', hotspot: true, origin: 'https://192.168.2.1:4433' }] }; return null; }
    const link = state.links.find(item => item.id === parts[0]);
    if (!link) return no(404, 'This link isn’t there any more.');
    if (method === 'DELETE' && parts[1] === 'phones') { link.phones = link.phones.filter(phone => phone.id !== parts[2]); return null; }
    if (method === 'DELETE') { state.links = state.links.filter(item => item !== link); state.requests = state.requests.filter(item => item.linkId !== link.id); return null; }
    if (parts[1] === 'replace') { if (strangers(link).length && !body.phones) return unasked(link); settle(link, body.phones); link.url = `${REMOTE_ORIGIN}/#${secret()}`; link.quietUntil = null; return null; }
    const { on, quiet, phones, ...fields } = body;
    assert(Object.keys(fields).every(key => ['name', 'areas', 'who', 'people', 'ask', 'until'].includes(key)), 'Only what changes');
    const wider = fields.areas && remoteAreasOf(fields.areas).some(area => !remoteAreasOf(link.areas).includes(area));
    if ((on || fields.until || wider || fields.who === 'link' || fields.ask === false) && paid()) return paid();
    if (fields.who === 'people' && strangers(link).length) { if (!phones) return unasked(link); settle(link, phones); }
    Object.assign(link, fields);
    if (fields.until || on && link.endsAt !== null && link.endsAt <= Date.now()) { link.endsAt = remoteEndsAt(link.until); if (link.state === 'expired') link.state = 'on'; }
    if (on) link.state = 'on'; else if (on === false) self.end(link, 'off');
    if (quiet === false) link.quietUntil = null;
    return null;
  }
  self.join = async context => {
    await context.routeWebSocket(/^ws:\/\/[^/]+\/ws(\?|$)/, socket => { socket.connectToServer(); sockets.add(socket); });
    await context.route('**/api/remote-links**', async route => {
      const request = route.request(), method = request.method(), parts = new URL(request.url()).pathname.split('/').slice(3), body = request.postDataJSON();
      if (self.down) { self.missed.push(`${method} ${parts.join('/')}`); return route.abort('connectionrefused'); }
      asked.push({ method, path: parts.join('/'), body });
      // The answer is what was true when it was asked, however late it arrives.
      const refused = answer(method, parts, body), reply = refused ?? { status: 200, json: JSON.parse(JSON.stringify(state)) };
      if (self.gate) await self.gate({ method, path: parts.join('/'), body });
      if (self.lose && method !== 'GET' && parts[0] !== 'check') { self.lose = false; return route.abort('connectionreset'); }
      await route.fulfill(reply).catch(() => {});
      if (method !== 'GET' && parts[0] !== 'check' && !refused) self.changed();
    });
  };
  return self;
}

const server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...env, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: data }, stdio: 'ignore' });
const errors = [], browsers = [];
async function launch(kind) { const browser = kind === 'webkit' ? await webkit.launch({ executablePath: process.env.LUMEN_WEBKIT_PATH || '/Users/xybron/Library/Caches/ms-playwright/webkit-2336/pw_run.sh' }) : await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true }); browsers.push(browser); return browser; }
/** A signed-in operator window that talks to this station's side. */
async function window_(browser, remote, { url = '/studio', width = 1440, height = 900, prepare, clipboard = true, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...options });
  // Never the clipboard of the computer that runs this.
  await context.addInitScript(works => { window.copied = []; Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) { if (!works) throw new DOMException('No', 'NotAllowedError'); window.copied.push(text); } } }); }, clipboard);
  await remote.join(context); await prepare?.(context);
  assert.equal((await context.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const page = await context.newPage(); page.setDefaultTimeout(10_000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + url);
  await until(() => page.evaluate(() => !!document.querySelector('.application-workspace header')), 'the page');
  return page;
}
/** The station's own answer, with something else in it. */
const altered = (context, url, change) => context.route(url, async route => { try { const response = await route.fetch(); await route.fulfill({ response, json: change(await response.json()) }); } catch { /* The page has gone. */ } });
/** An engine that runs, for Cut and Fade. It keeps what it was asked to do. */
function engine() {
  const takes = [];
  return { takes, prepare: async context => {
    const running = status => ({ ...status, state: 'running', fps: 30 });
    await context.routeWebSocket('**/studio/ws*', socket => { socket.connectToServer().onMessage(text => { const message = JSON.parse(text); if (message.status) message.status = running(message.status); socket.send(JSON.stringify(message)); }); });
    await altered(context, '**/api/studio/status', running);
    await context.route('**/api/studio/command', async route => { const { command } = route.request().postDataJSON(); if (command.type !== 'take') return route.continue(); takes.push(command.transition); await route.fulfill({ json: await (await context.request.get(`${base}/api/studio`)).json() }); });
  } };
}
const dialog = page => page.locator('.share-remote-dialog');
const cards = page => page.locator('.remote-card');
const open = async page => { await page.getByRole('button', { name: /^Share remote, / }).click(); await dialog(page).waitFor(); await wait(150); };
const menu = async page => { await page.getByRole('button', { name: 'More Program controls', exact: true }).click(); await shot(page, 'menu'); await page.locator('.program-menu').getByRole('button', { name: /^Share remote/ }).click(); };
const inside = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const choice = (page, name) => dialog(page).getByRole('radio', { name });
const pressed = async (page, name) => await inside(page, name).getAttribute('aria-pressed') === 'true';
const confirm = (page, name) => page.locator('.lumen-confirmation').getByRole('button', { name, exact: true }).click();
const notice = page => dialog(page).locator('.share-notices');
const toast = (page, text) => page.locator('[data-sonner-toast]').filter({ hasText: text });
const sent = (remote, method, start = '') => remote.asked.filter(item => item.method === method && item.path !== 'check' && item.path.startsWith(start));
/** The buttons of a question work after a moment, never at once. */
const answerable = scope => scope.locator('.remote-ask-actions.settled').first().waitFor();
/** What is compared with the phone, and what was answered. */
const numbers = async scope => (await scope.locator('.remote-ask-mark').allInnerTexts()).map(text => Number(text.replace(/\D/g, '')));
const answers = remote => sent(remote, 'POST', 'requests').map(item => item.body.allow);
/** Where a finger or a pointer would press, without the waiting that a test does by itself. */
async function tap(locator) { const box = await locator.boundingBox(); await locator.page().mouse.click(box.x + box.width / 2, box.y + box.height / 2); }
/** What a camera reads from a code as it is on the screen. */
async function scan(code, address) {
  const read = await code.page().evaluate(async data => typeof BarcodeDetector === 'undefined' ? 'unknown' : (await new BarcodeDetector({ formats: ['qr_code'] }).detect(await createImageBitmap(await (await fetch(data)).blob())))[0]?.rawValue, `data:image/png;base64,${(await code.screenshot()).toString('base64')}`);
  if (read === 'unknown') console.log('    (this browser can’t read codes, so that part is untested)'); else assert.equal(read, address);
}
const focused = page => page.evaluate(() => { const at = document.activeElement; return at?.getAttribute('aria-label') || at?.textContent?.trim() || at?.tagName; });
const shot = async (page, name) => { if (shots) { await wait(250); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
const sizes = [[1440, 900], [1024, 640], [390, 844]];
async function everySize(page, name) { if (!shots) return; for (const [width, height] of sizes) { await page.setViewportSize({ width, height }); await wait(120); await shot(page, `${name}-${width}`); } await page.setViewportSize({ width: 1440, height: 900 }); await wait(120); }

// ── Checks ──────────────────────────────────────────────────────────────────
const only = process.argv[2] ?? '';
const check = async (name, run) => { if (!name.includes(only)) return; const began = Date.now(); await run(); console.log(`ok  ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`); };

/** From an empty station to a phone that is in, as someone does it the first time. */
async function firstTime(browser, name) {
  const remote = station(), page = await window_(browser, remote);
  assert.equal(await page.locator('.remote-header-button').count(), 0, 'No phone button before there is a link');
  await menu(page); await dialog(page).getByText('They open a link; there is no app to install.').waitFor();
  // Someone may still be typing, or press a key twice.
  assert.equal(await focused(page), 'Share remote', 'The heading has the keyboard, not a button');
  await page.keyboard.press('Enter'); await page.keyboard.press('Space'); await wait(200);
  assert.deepEqual([remote.state.links.length, sent(remote, 'POST').length], [0, 0], 'Opening it makes nothing');
  const areas = ['Scenes', 'Scripture', 'Lyrics', 'Notes', 'Slides'];
  assert.deepEqual([await pressed(page, 'Everything'), ...await Promise.all(areas.map(area => pressed(page, area))), await pressed(page, 'Main audio')], [false, true, true, true, true, true, false], 'Everything but Main audio');
  assert(await choice(page, 'Anyone with the link').isChecked() && await choice(page, 'I turn it off').isChecked() && await dialog(page).getByRole('switch', { name: 'Ask me before a new phone joins' }).isChecked());
  await everySize(page, `${name}first`);
  for (const area of areas) await inside(page, area).click();
  await dialog(page).getByText('Choose at least one.').waitFor();
  await inside(page, 'Create link').click();
  await dialog(page).getByText('Choose what the link can control.').waitFor();
  assert.equal(sent(remote, 'POST').length, 0, 'A link for nothing isn’t made');
  await inside(page, 'Everything').click(); await inside(page, 'Everything').click(); await inside(page, 'Main audio').click();

  await inside(page, 'Create link').dblclick();
  await inside(page, 'Copy link').waitFor(); await wait(700);
  assert.equal(sent(remote, 'POST').length, 1, 'One link, also for a double click');
  const [link] = remote.state.links;
  assert.deepEqual([link.name, link.areas, link.who, link.ask, link.until, link.state], ['Sunday team', ['scenes', 'scripture', 'lyrics', 'notes', 'slides'], 'link', true, 'off', 'on']);
  assert.equal(await focused(page), 'Copy link', 'What comes next has the keyboard');
  assert(await dialog(page).getByRole('img', { name: 'QR code for Sunday team' }).evaluate(image => { const box = image.getBoundingClientRect(), body = image.closest('.dialog-body').getBoundingClientRect(); return box.width >= 180 && box.top >= body.top && box.bottom <= body.bottom + 1; }), 'The whole code is in view');
  await everySize(page, `${name}made`);

  remote.ask(link, 'Grace', { device: 'iPhone' }); remote.changed();
  const asks = dialog(page).getByRole('region', { name: 'Waiting for you' }), allow = asks.getByRole('button', { name: 'Allow' });
  await allow.waitFor(); await tap(allow);
  assert.equal(sent(remote, 'POST', 'requests').length, 0, 'A press that was meant for something else does nothing');
  assert.equal(await cards(page).count(), 0, 'In the dialog, and not on a card as well');
  await answerable(asks); assert.deepEqual(await numbers(asks), [42]); await everySize(page, `${name}asked`);
  await allow.click();
  await toast(page, 'Grace can use the remote').waitFor(); await dialog(page).getByText('Grace’s iPhone is connected.').waitFor();
  assert.equal(await asks.count(), 0); await shot(page, `${name}joined`);
  await page.keyboard.press('Escape'); await dialog(page).waitFor({ state: 'detached' });
  assert.equal(await page.locator('.remote-header-button').getAttribute('aria-label'), 'Share remote, 1 phone connected');
  await page.context().close();
}

async function people(browser, name) {
  const remote = station(), link = remote.link(), page = await window_(browser, remote);
  await open(page); await choice(page, 'Only people I choose').check(); await dialog(page).getByText('Nobody can open it yet.').waitFor(); await until(() => link.who === 'people', 'saved');
  // Whoever was let in before stays in, and the dialog says so.
  remote.phone(link, 'Paul'); remote.changed(); await dialog(page).getByText('Nobody else can open it yet.').waitFor(); await dialog(page).getByText('Phones you let in yourself stay until you remove them.').waitFor(); await everySize(page, `${name}people-stay`);
  await inside(page, 'Remove Paul’s iPhone').click(); await toast(page, 'Paul’s iPhone was removed').getByText('It has to be allowed again before it can come back.').waitFor(); await until(async () => await dialog(page).getByText('Phones you let in yourself').count() === 0, 'nobody stays');
  const field = dialog(page).getByRole('textbox', { name: /email address$/ }), list = dialog(page).getByRole('list', { name: 'People who can open it' });
  await field.focus();
  await field.evaluate(input => { const data = new DataTransfer(); data.setData('text/plain', 'grace@example.org, daniel@example.org\nRuth Smith <Ruth@Example.org>; miriam@example.org\r\noops@'); input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); });
  await until(() => link.people.length === 4, 'the whole list is read'); assert.deepEqual(link.people, ['grace', 'daniel', 'ruth', 'miriam'].map(person => `${person}@example.org`));
  await dialog(page).getByText('“oops@” isn’t an email address.').waitFor(); assert.equal(await field.inputValue(), 'oops@', 'The mistake stays to be corrected'); await everySize(page, `${name}people`);
  await field.fill('anna@example.org'); await page.keyboard.press('Enter'); await until(() => link.people.length === 5, 'typed'); assert.equal(await field.inputValue(), '');
  await list.getByRole('button', { name: 'Remove daniel@example.org' }).focus(); await page.keyboard.press('Enter'); await until(() => link.people.length === 4, 'removed');
  assert.equal(await focused(page), 'Remove ruth@example.org', 'The next one has the keyboard');
  // More than fit: the rest stays in the field.
  await field.fill(Array.from({ length: 28 }, (_, number) => `guest${number}@example.org`).join(' ')); await page.keyboard.press('Enter'); await dialog(page).getByText('A link can have 30 people. Make another link for the rest.').waitFor();
  await until(() => link.people.length === REMOTE_LIMITS.people, 'as many as fit'); assert.equal(await field.inputValue(), 'guest26@example.org, guest27@example.org'); await shot(page, `${name}people-full`);
  remote.state.email = false; remote.changed(); await dialog(page).getByText('Codes can’t be emailed right now, so you’re asked about each phone here instead.').waitFor();
  remote.ask(link, 'Ruth', { email: 'ruth@example.com', listed: false }); remote.changed(); await dialog(page).getByText('ruth@example.com isn’t on your list.').waitFor(); await answerable(dialog(page)); await shot(page, `${name}people-asked`);
  remote.phone(link, 'Grace', { letIn: 'code', email: 'grace@example.org' }); remote.changed(); await inside(page, 'Remove Grace’s iPhone').click(); await toast(page, 'Grace’s iPhone was removed').getByText('Whoever is on the list can come back with a code. Take the address off to stop that.').waitFor();
  // A mistake that is still in the field is never left out without a word.
  await inside(page, 'New link').click(); await choice(page, 'Only people I choose').check(); await field.fill('anna@example.org'); await page.keyboard.press('Enter'); await field.fill('oops@'); await inside(page, 'Create link').click(); await dialog(page).getByText('Correct or clear the email address first.').waitFor();
  assert.deepEqual([remote.state.links.length, await focused(page)], [1, 'Add another email address']); await shot(page, `${name}people-mistake`); await field.fill('oops@example.org'); await inside(page, 'Create link').click(); await inside(page, 'Copy link').waitFor(); assert.deepEqual(remote.state.links[1].people, ['anna@example.org', 'oops@example.org'], 'What is still in the field when it is right comes along');
  await page.context().close();
}

/** Every control can be brought into view and pressed, and nothing sticks out. */
async function layouts(browser, name) {
  const remote = station(), page = await window_(browser, remote);
  async function reach(what) {
    for (const [width, height] of [...sizes, [512, 320]]) {
      await page.setViewportSize({ width, height });
      const look = () => dialog(page).evaluate(panel => {
        const found = [], box = panel.getBoundingClientRect(), dock = document.querySelector('.workspace-dialog-dock > *')?.getBoundingClientRect();
        if (box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > innerHeight || dock?.height && box.bottom > dock.top && box.top < dock.bottom && box.right > dock.left && box.left < dock.right) found.push('the dialog');
        for (const part of [panel, ...panel.querySelectorAll('.dialog-heading, .dialog-body, .dialog-actions, .share-asks, .share-notices, .share-row, .share-choice label')]) if (part.scrollWidth > part.clientWidth + 1) found.push(`too wide: ${part.className || part.innerText}`);
        for (const control of panel.querySelectorAll('button, input, a')) {
          control.scrollIntoView({ block: 'center' });
          const at = control.getBoundingClientRect(), top = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
          if (!top || !control.contains(top) && !top.closest('label')?.contains(control)) found.push(`covered: ${control.getAttribute('aria-label') || control.innerText || control.value}`);
        }
        panel.querySelector('.dialog-body').scrollTo(0, 0); panel.scrollTo(0, 0);
        return found;
      });
      // A dialog follows the size of the window a moment later.
      let wrong; for (let tries = 0; tries < 10 && (!wrong || wrong.length); tries++) { await wait(120); wrong = await look(); }
      assert.deepEqual(wrong, [], `${what} at ${width}x${height}`); if (height === 320) await shot(page, `${name}text-200-${what}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 }); await wait(120);
  }
  await menu(page); await dialog(page).waitFor(); await reach('first');
  const link = remote.link({ name: 'The whole Sunday morning production team', who: 'people', people: ['a.very.long.address.of.someone@a-church-with-a-long-name.example.org', 'ruth@example.org'], until: 'week' });
  remote.phone(link, 'Grace', { areas: ['scripture'], email: 'a.very.long.address.of.someone@a-church-with-a-long-name.example.org' }); for (const who of ['Daniel', 'Miriam', 'Peter', 'Anna', 'John', 'Mary']) remote.phone(link, who, { connected: false, network: null, seenAt: Date.now() - 3 * DAY });
  remote.changed(); await page.keyboard.press('Escape'); await open(page); await dialog(page).getByRole('button', { name: 'Show all 7 phones' }).click();
  await dialog(page).getByRole('button', { name: /^Connect without internet/ }).click(); await inside(page, 'Set up on this computer').click(); await dialog(page).getByText('Trust this computer once.').waitFor();
  remote.ask(link, 'Ruth', { email: 'ruth@example.org', listed: true, twin: true }); remote.ask(link, 'Joseph van der Merwe', { number: 88 }); remote.state.service.issue = 'other-computer'; remote.changed(); await answerable(dialog(page));
  await reach('link');
  while (remote.state.links.length < REMOTE_LIMITS.links) remote.link({ name: `Team ${remote.state.links.length + 1}`, areas: ['lyrics'] });
  remote.changed(); await inside(page, 'All links').click(); assert(await inside(page, 'New link').isDisabled(), 'As many links as there can be'); await reach('list');
  await page.context().close();
}

try {
  await until(() => fetch(`${base}/api/workspace`).then(response => response.ok), 'the station');
  const chrome = await launch('chrome');
  await check('the first time: no link by itself, one press makes one, and the first phone comes in', () => firstTime(chrome, ''));

  await check('a camera reads the code as it is on the screen, small and big', async () => {
    const remote = station(), link = remote.link(), page = await window_(chrome, remote);
    await open(page);
    for (const size of [180, 320]) {
      const code = dialog(page).locator('.share-qr'); assert.equal(Math.round((await code.boundingBox()).width), size); await scan(code, link.url);
      if (size === 180) { await inside(page, 'Make the code bigger').click(); await everySize(page, 'code-big'); }
    }
    await page.context().close();
  });

  await check('a change shows at once, and goes back with a reason when it isn’t accepted', async () => {
    const remote = station(), link = remote.link(), page = await window_(chrome, remote);
    await open(page);
    let answer; remote.gate = ({ method }) => method === 'PATCH' ? new Promise(resolve => { answer = resolve; }) : undefined;
    remote.refuse = method => method === 'PATCH' ? { status: 503, json: { error: 'There is no space left on this computer.' } } : null;
    await inside(page, 'Notes').click();
    assert.equal(await pressed(page, 'Notes'), false, 'At once');
    await until(() => answer, 'the change is asked for'); answer();
    await notice(page).getByText('There is no space left').waitFor();
    assert.equal(await pressed(page, 'Notes'), true, 'It shows what is really so');
    await shot(page, 'refused');
    remote.gate = remote.refuse = null;
    await inside(page, 'Notes').click(); await until(() => !link.areas.includes('notes'), 'saved');
    await until(async () => await notice(page).count() === 0, 'the notice goes');
    remote.changed(); await wait(100);
    await tap(inside(page, 'Lyrics')); await until(() => !link.areas.includes('lyrics'), 'news from the station never blocks a press');
    // Someone who starts to ask moves everything below. A press in that moment was meant for what was there before.
    const changes = sent(remote, 'PATCH').length; remote.ask(link, 'Ruth'); remote.changed(); await dialog(page).locator('.share-asks').waitFor(); await tap(inside(page, 'Main audio')); await wait(100); assert.equal(sent(remote, 'PATCH').length, changes);
    await answerable(dialog(page)); await tap(inside(page, 'Main audio')); await until(() => link.areas.includes('audio'), 'and a moment later it counts');

    remote.down = true; await inside(page, 'Slides').click();
    await notice(page).getByText('could not reach this station').waitFor();
    assert.equal(await pressed(page, 'Slides'), true); await inside(page, 'New link').click();
    await notice(page).getByText('This may be out of date').waitFor(); await inside(page, 'Cancel').click(); await dialog(page).getByRole('button', { name: 'Rename Sunday team' }).waitFor(); await shot(page, 'out-of-date');
    remote.down = false; await notice(page).getByRole('button', { name: 'Try again' }).click();
    await until(async () => await notice(page).count() === 0, 'it is read again');
    await page.context().close();
  });

  await check('a link looks off once the station has turned it off and never before, and what fails after closing is told', async () => {
    const remote = station(), link = remote.link(), page = await window_(chrome, remote); for (let guest = 1; guest <= 16; guest++) remote.phone(link, `Guest ${guest}`);
    remote.changed(); await open(page); const off = dialog(page).getByRole('button', { name: /^Turn(ing)? off/ }), held = [];
    await dialog(page).getByText('16 in now').waitFor(); assert(await off.evaluate(row => row.getBoundingClientRect().top - document.getElementById('share-phones').getBoundingClientRect().top) < 340, 'Many phones don’t push it out of reach');
    await inside(page, 'Remove Guest 3’s iPhone').click(); await until(() => link.phones.length === 15, 'removed'); assert(!link.phones.some(phone => phone.name === 'Guest 3'), 'The one that was pressed');
    // Another change hangs. Turning off doesn't wait for it, and nobody reads that it is done before it is.
    const hold = ({ method }) => method === 'PATCH' ? new Promise(resolve => { held.push(resolve); }) : undefined; remote.gate = hold;
    await inside(page, 'Notes').click(); await until(() => held.length === 1, 'the first change'); await off.click(); await until(() => held.length === 2, 'turning off goes out by itself'); await tap(off); await wait(100);
    assert.deepEqual([sent(remote, 'PATCH').map(item => item.body.on), await dialog(page).getByText('This link is off').count(), await inside(page, 'Copy link').count()], [[undefined, false], 0, 1]); assert.match(await off.innerText(), /^Turning off…/); await shot(page, 'turning-off');
    held[1](); await dialog(page).getByText('This link is off').waitFor(); await dialog(page).getByText('It’s off now. When it’s on, it works until you turn it off.').waitFor(); held[0]();
    remote.gate = null; await inside(page, 'Turn on').click(); await inside(page, 'Copy link').waitFor();
    // It can't be saved, and the dialog is closed already.
    remote.refuse = method => method === 'PATCH' ? { status: 503, json: { error: 'There is no space left on this computer.' } } : null; remote.gate = hold; held.length = 0;
    await off.click(); await until(() => held.length, 'asked for'); await page.keyboard.press('Escape'); await dialog(page).waitFor({ state: 'detached' }); held[0]();
    await toast(page, 'Sunday team may still be on').getByText('There is no space left on this computer.').waitFor(); await shot(page, 'told-later');
    remote.gate = null; remote.link({ name: 'Lyrics only' }); remote.changed(); await open(page); const lyrics = dialog(page).getByRole('switch', { name: 'Lyrics only', exact: true });
    await lyrics.click(); await notice(page).getByText('There is no space left').waitFor(); assert(await lyrics.isChecked(), 'The switch shows what is really so');
    await page.context().close();
  });

  await check('two windows change one link: both show what the station has, and typing isn’t disturbed', async () => {
    const remote = station(), link = remote.link(), [one, two] = await Promise.all([window_(chrome, remote), window_(chrome, remote)]);
    await Promise.all([open(one), open(two)]);
    await dialog(one).getByRole('button', { name: 'Rename Sunday team' }).click(); await dialog(one).getByLabel('Link name').fill('  Choir   and band ');
    await inside(two, 'Notes').click(); await until(async () => !await pressed(one, 'Notes'), 'the other window sees it');
    await dialog(two).getByRole('button', { name: 'Rename Sunday team' }).click(); await dialog(two).getByLabel('Link name').fill('Band'); await two.keyboard.press('Enter'); await until(() => link.name === 'Band', 'the other window gives it a name as well'); await wait(200);
    assert.equal(await dialog(one).getByLabel('Link name').inputValue(), '  Choir   and band ');
    await one.keyboard.press('Enter'); await dialog(two).getByRole('button', { name: 'Rename Choir and band' }).waitFor();
    assert.equal(await focused(one), 'Rename Choir and band');
    await Promise.all([inside(one, 'Lyrics').click().then(() => inside(one, 'Slides').click()), choice(two, '7 days').check()]);
    await until(() => link.until === 'week' && !link.areas.includes('lyrics') && !link.areas.includes('slides'), 'all three are kept');
    for (const page of [one, two]) await until(async () => await choice(page, '7 days').isChecked() && !await pressed(page, 'Lyrics') && !await pressed(page, 'Slides'), 'both show them');
    // Not kept: Escape, and a name of nothing.
    await dialog(one).getByRole('button', { name: /^Rename/ }).click(); await dialog(one).getByLabel('Link name').fill('No'); await one.keyboard.press('Escape');
    await dialog(one).getByRole('button', { name: /^Rename/ }).click(); await dialog(one).getByLabel('Link name').fill('   '); await one.keyboard.press('Enter');
    await wait(150); assert.deepEqual([link.name, await dialog(one).isVisible()], ['Choir and band', true], 'Escape leaves the field and not the dialog');

    await inside(two, 'New link').click(); await dialog(two).getByRole('textbox', { name: 'Name' }).fill('Guest speaker');
    await dialog(one).getByRole('button', { name: /^Delete link/ }).click(); await shot(one, 'delete'); await confirm(one, 'Delete link');
    await toast(one, 'Link deleted').waitFor(); assert.equal(await notice(one).count(), 0, 'Whoever did it needs no notice');
    assert.equal(await dialog(two).getByRole('textbox', { name: 'Name' }).inputValue(), 'Guest speaker', 'What is being made stays');
    await inside(two, 'Create link').click(); await dialog(two).getByRole('button', { name: 'Rename Guest speaker' }).waitFor();
    remote.state.links = []; remote.changed();
    await dialog(two).getByText('“Guest speaker” was deleted in another window.').waitFor();
    await Promise.all([one.context().close(), two.context().close()]);
  });

  await check('an answer that comes late never turns the page back', async () => {
    const remote = station(), link = remote.link(), page = await window_(chrome, remote);
    let late; remote.gate = ({ path }) => path === 'check' ? new Promise(resolve => { late = resolve; }) : undefined;
    await open(page); await until(() => late, 'the first answer is on its way');
    await inside(page, 'Notes').click(); await until(() => !link.areas.includes('notes'), 'the change is saved'); await wait(150);
    await inside(page, 'Notes').evaluate(chip => { window.seen = []; new MutationObserver(() => window.seen.push(chip.getAttribute('aria-pressed'))).observe(chip, { attributes: true }); });
    late(); await wait(300);
    assert.deepEqual(await page.evaluate(() => window.seen), [], 'The list from before the change is left out');
    // Many quick presses end where the last one was.
    let slow = 0; remote.gate = ({ method }) => method === 'PATCH' ? wait([180, 20, 90][slow++ % 3]) : undefined;
    for (const area of ['Notes', 'Lyrics', 'Notes', 'Scenes', 'Lyrics', 'Slides', 'Notes']) { await inside(page, area).click(); await wait(25); }
    await until(() => JSON.stringify(link.areas) === JSON.stringify(['scripture', 'lyrics', 'notes']), 'the last choice is saved'); await wait(300);
    assert.deepEqual(await Promise.all(['Scenes', 'Scripture', 'Lyrics', 'Notes', 'Slides'].map(area => pressed(page, area))), [false, true, true, true, false]);
    await page.context().close();
  });

  await check('what gets lost on the way is asked for again', async () => {
    const remote = station(), page = await window_(chrome, remote, { prepare: context => context.clock.install() }), reads = () => sent(remote, 'GET').length;
    // The link is made, and nobody hears of it. Trying again mustn't make a second one.
    await menu(page); await inside(page, 'Create link').waitFor(); remote.lose = true; await inside(page, 'Create link').click(); await inside(page, 'Copy link').waitFor();
    assert.deepEqual([remote.state.links.length, await notice(page).count()], [1, 0]); const [link] = remote.state.links;
    // Every ten seconds while the dialog is open, also when nothing was said.
    remote.ask(link, 'Ruth'); await wait(200); assert.equal(await dialog(page).locator('.share-asks').count(), 0); await page.clock.fastForward(10_000); await answerable(dialog(page)); await dialog(page).getByRole('button', { name: 'Deny' }).click(); await until(() => !remote.state.requests.length, 'denied');
    await page.keyboard.press('Escape'); await dialog(page).waitFor({ state: 'detached' }); await wait(300); const before = reads(); await page.clock.fastForward(60_000); await wait(300); assert.equal(reads(), before, 'Not while it is closed');
    // Closed, and reading what is new fails once: whoever waits at the door still gets a card.
    let failures = 1; remote.refuse = method => method === 'GET' && failures-- > 0 ? { status: 503, json: { error: 'Busy.' } } : null;
    remote.ask(link, 'Anna'); remote.changed(); await until(() => failures <= 0, 'the read fails'); await wait(200); await page.clock.fastForward(10_000); await cards(page).getByText('Anna wants to join').waitFor();
    remote.drop(); await wait(200); remote.ask(link, 'Peter'); await page.clock.fastForward(2000); await cards(page).getByText('Peter wants to join').waitFor();
    // Deleted, and nobody hears of it: once it is gone, no word about a failure stays behind.
    await open(page); remote.lose = true; await dialog(page).getByRole('button', { name: /^Delete link/ }).click(); await confirm(page, 'Delete link'); await dialog(page).getByText('They open a link; there is no app to install.').waitFor(); await wait(200);
    assert.deepEqual([remote.state.links.length, await notice(page).count()], [0, 0], 'It is deleted, so nothing went wrong');
    await page.context().close();
  });

  await check('a card asks in every window without taking the keyboard, and the first answer counts', async () => {
    const remote = station(), link = remote.link(), [one, two] = await Promise.all([window_(chrome, remote), window_(chrome, remote, { url: '/settings' })]);
    const field = one.getByPlaceholder('Find a scene…'); await field.click(); await one.keyboard.type('wel');
    remote.ask(link, 'Ruth'); remote.changed(); await cards(one).waitFor(); await cards(two).waitFor();
    const allow = cards(one).getByRole('button', { name: 'Allow' });
    await tap(allow); await one.keyboard.type('come');
    assert.deepEqual([await field.inputValue(), sent(remote, 'POST').length], ['welcome', 0], 'Typing goes on, and a press in the first moment does nothing');
    await field.fill(''); assert.match(await one.locator('[aria-live="polite"]').allInnerTexts().then(all => all.join(' ')), /Ruth wants to join Sunday team\. Number 42\./);
    await answerable(cards(one)); await everySize(one, 'card'); await shot(two, 'card-settings');
    assert(await cards(one).evaluate(card => card.getBoundingClientRect().top >= document.querySelector('.application-workspace header').getBoundingClientRect().bottom), 'Record and Go Live stay free');
    assert.equal(await one.locator('.remote-header-button').getAttribute('aria-label'), 'Share remote, no phones connected, 1 waiting to join');
    // Someone else was faster, and this window hasn't heard it yet.
    remote.state.requests = []; await allow.click(); await until(async () => await cards(one).count() === 0, 'it closes');
    assert.equal(sent(remote, 'POST', 'requests').length, 1); await wait(200); assert.equal(await one.locator('[data-sonner-toast]').count(), 0, 'Quietly');
    await until(async () => await cards(two).count() === 1 && (remote.changed(), await wait(100), await cards(two).count() === 0), 'the other window hears it');

    for (const [name, number] of [['Ruth', 17], ['Joseph van der Merwe', 88], ['Anna', 51], ['Peter', 63], ['Miriam', 29]]) remote.ask(link, name, { number, ...(name === 'Ruth' ? { twin: true } : {}) });
    remote.changed(); await one.getByRole('button', { name: '2 more waiting' }).waitFor();
    assert.deepEqual(await numbers(cards(one)), [17, 88, 51]); await answerable(cards(one).nth(2)); await everySize(one, 'cards'); await shot(two, 'cards-settings');
    // Closing it is no answer.
    await cards(one).first().getByRole('button', { name: 'Close, without an answer: Ruth wants to join' }).click();
    await one.getByRole('button', { name: '1 more waiting' }).waitFor(); assert.equal(await one.locator('.remote-header-waiting').innerText(), '5');
    assert.deepEqual(await cards(one).locator('strong').allInnerTexts(), ['Joseph van der Merwe wants to join', 'Anna wants to join', 'Peter wants to join'], 'The others stay where they were');
    // It couldn't be saved: the card says so and stays.
    remote.refuse = () => ({ status: 503, json: { error: 'Lumen can’t save this now.' } });
    await answerable(cards(one)); await cards(one).first().getByRole('button', { name: 'Allow' }).click(); await cards(one).first().getByText('Lumen can’t save this now.').waitFor(); await shot(one, 'card-failed');
    remote.refuse = null; await cards(one).first().getByRole('button', { name: 'Deny' }).click(); await until(() => remote.state.requests.length === 4, 'denied');
    await one.getByRole('button', { name: '1 more waiting' }).waitFor({ state: 'detached' });
    // With the keyboard: one press, one answer, and back to where they were.
    await field.focus(); const anna = cards(one).first().getByRole('button', { name: 'Allow' }); await answerable(cards(one).first()); await anna.focus(); await one.keyboard.press('Space');
    await toast(one, 'Anna can use the remote').waitFor(); assert.equal(await focused(one), await field.getAttribute('aria-label') ?? '', 'Back in the field');
    assert.deepEqual([answers(remote), link.phones.map(phone => phone.name)], [[true, true, false, true], ['Anna']], 'Only who was allowed is in');
    await Promise.all([one.context().close(), two.context().close()]);
  });

  await check('a card comes over another dialog, a question and a picture that fills the screen, and Space still cuts', async () => {
    const remote = station(), link = remote.link(), motor = engine(), page = await window_(chrome, remote, { prepare: motor.prepare });
    remote.phone(link, 'Grace', { areas: ['scripture'] }); remote.changed();
    await page.getByRole('button', { name: 'Open Outputs' }).click(); const outputs = page.locator('.shared-outputs-dialog'); await outputs.waitFor();
    remote.ask(link, 'Ruth'); remote.changed(); await cards(page).waitFor(); await everySize(page, 'card-over-dialog'); await answerable(cards(page));
    await tap(cards(page).getByRole('button', { name: 'Allow' })); await toast(page, 'Ruth can use the remote').waitFor();
    assert(await outputs.isVisible(), 'The dialog behind it stays open'); await page.keyboard.press('Escape'); await outputs.waitFor({ state: 'detached' });

    remote.link({ name: 'Lyrics only' }).phones.push({ ...link.phones[0] }); await Promise.all([page.waitForResponse('**/api/remote-links'), remote.changed()]); await wait(100); assert.equal(await page.locator('.remote-header-button').innerText(), '2', 'A phone that uses two links is one phone');
    await page.locator('.account-trigger').first().click(); await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.getByText('2 phones can still control Lumen.').waitFor(); await shot(page, 'sign-out');
    remote.ask(link, 'Anna', { number: 51 }); remote.changed(); await cards(page).waitFor(); await answerable(cards(page)); await shot(page, 'card-over-question');
    await tap(cards(page).getByRole('button', { name: 'Deny' })); await until(() => !remote.state.requests.length, 'denied');
    assert(await page.getByText('2 phones can still control Lumen.').isVisible()); await page.keyboard.press('Escape');

    await page.locator('[data-multiview-trigger]').first().click(); const view = page.getByTestId('floating-multiview'); await view.waitFor();
    await until(() => view.getByRole('button', { name: 'Cut in Multiview' }).isEnabled(), 'Cut can be pressed');
    await view.getByRole('button', { name: /fullscreen/i }).click(); await until(() => page.evaluate(() => !!document.fullscreenElement), 'it fills the screen');
    remote.ask(link, 'Ruth', { number: 87, twin: true }); remote.changed(); await cards(page).waitFor(); await answerable(cards(page));
    assert(await cards(page).evaluate(card => document.fullscreenElement.contains(card)), 'Inside what fills the screen'); await shot(page, 'card-fullscreen');
    await page.keyboard.press('Space'); await until(() => motor.takes.length === 1, 'Space cuts while a card is open');
    // The plan ended meanwhile. A dialog about it would end fullscreen, and Space would press its button.
    remote.plan = false; await tap(cards(page).getByRole('button', { name: 'Allow' })); await cards(page).getByText(/requires Lumen Pro/).waitFor(); await shot(page, 'card-plan');
    assert.deepEqual([await page.evaluate(() => !!document.fullscreenElement), await page.locator('.pro-upgrade-dialog').count()], [true, 0]); remote.plan = true;
    const cut = async (what, takes) => { await until(() => view.getByRole('button', { name: 'Cut in Multiview' }).isEnabled(), 'the cut is done'); await page.keyboard.press('Space'); await until(() => motor.takes.length === takes, what); };
    await cut('Space cuts after an answer that failed', 2);
    await tap(cards(page).getByRole('button', { name: 'Allow' })); await until(() => !remote.state.requests.length, 'allowed'); await cut('and right after one that didn’t', 3);
    assert.deepEqual([motor.takes, answers(remote)], [['cut', 'cut', 'cut'], [true, false, true, true]], 'No press did two things');
    // Share remote is open, and Multiview fills the screen in front of it.
    await page.evaluate(() => document.exitFullscreen()); await view.getByRole('button', { name: 'Collapse Multiview' }).click(); await view.waitFor({ state: 'detached' }); await open(page);
    await page.locator('.workspace-dialog-dock [data-multiview-trigger]').first().click(); await view.waitFor(); await view.getByRole('button', { name: /fullscreen/i }).click(); await until(() => page.evaluate(() => !!document.fullscreenElement), 'it fills the screen again');
    remote.ask(link, 'Mary', { number: 33 }); remote.changed(); await cards(page).waitFor(); await answerable(cards(page)); assert(await cards(page).evaluate(card => document.fullscreenElement.contains(card))); await tap(cards(page).getByRole('button', { name: 'Deny' })); await until(() => !remote.state.requests.length, 'denied');

    await page.goto(`${base}/studio/multiview`); await until(() => page.getByRole('button', { name: 'Cut in Multiview' }).isEnabled(), 'the Multiview page');
    remote.ask(link, 'Peter', { number: 63 }); remote.changed(); await cards(page).waitFor(); await everySize(page, 'card-multiview'); await answerable(cards(page));
    await cards(page).getByRole('button', { name: 'Allow' }).focus(); await page.keyboard.press('Space'); await toast(page, 'Peter can use the remote').waitFor();
    assert.equal(motor.takes.length, 3, 'Space on the card’s own button answers and doesn’t cut');
    await page.context().close();
  });

  await check('cards stay off the controls that change what everyone sees, and move when the page does', async () => {
    const remote = station(), link = remote.link(), page = await window_(chrome, remote); for (const [name, number] of [['Ruth', 17], ['Joseph', 88], ['Anna', 51], ['Peter', 63]]) remote.ask(link, name, { number }); remote.changed();
    const free = button => button.evaluate(at => { const { left, top, width, height } = at.getBoundingClientRect(); return [[1, 1], [width - 2, 1], [width / 2, height / 2], [1, height - 2], [width - 2, height - 2]].every(([x, y]) => at.contains(document.elementFromPoint(left + x, top + y)) || !document.elementFromPoint(left + x, top + y)?.closest('.remote-cards')); });
    for (const [channel, live] of [['Studio', '.transition-button'], ['Scripture', '.w-take'], ['Notes', '.send-program-split'], ['', '.multiview-transition']]) {
      if (channel) await page.locator('.channel-nav button', { hasText: channel }).first().click(); else await page.goto(`${base}/studio/multiview`);
      await page.locator(live).first().waitFor();
      for (const [width, height] of [...sizes.slice(0, 2), [900, 700], ...channel ? [] : sizes.slice(2)]) {
        await page.setViewportSize({ width, height }); await until(() => free(page.locator(live).first()), `${live} is free at ${width}`);
        // All at once: the page may still move, and the cards with it.
        await until(() => page.evaluate(() => { const seen = [...document.querySelectorAll('.remote-card')].filter(card => getComputedStyle(card).visibility === 'visible').length; return seen > 0 && document.querySelector('.remote-cards-more')?.innerText === `${4 - seen} more waiting`; }), 'those without room are counted'); await shot(page, `cards-${channel.toLowerCase() || 'multiview'}-${width}`);
      }
    }
    // Taller cards in a small window: the toolbar stays free as well, or nobody could go to another channel.
    remote.state.requests.pop(); for (const request of remote.state.requests) Object.assign(request, { twin: true, email: 'guest@example.org', listed: false }); remote.changed(); await page.setViewportSize({ width: 1024, height: 640 }); await page.goto(`${base}/studio`); await page.locator('.channel-nav button', { hasText: 'Scripture' }).first().click(); await cards(page).getByText('guest@example.org isn’t on your list.').first().waitFor(); await wait(700);
    assert(await page.evaluate(() => { const dock = document.querySelector('.channel-nav').getBoundingClientRect(); return [...document.querySelectorAll('.remote-card, .remote-cards-more')].every(card => { const box = card.getBoundingClientRect(); return getComputedStyle(card).visibility === 'hidden' || box.bottom <= dock.top || box.top >= dock.bottom || box.left >= dock.right || box.right <= dock.left; }); }), 'The toolbar is free'); await shot(page, 'cards-toolbar-1024');
    // A notice comes above the page: the cards go down with the header, and their buttons rest again.
    await answerable(cards(page)); const y = async () => (await cards(page).first().boundingBox()).y, was = await y(); await page.locator('.application-workspace header').first().evaluate(at => { at.style.marginTop = '70px'; });
    await until(async () => await y() === was + 70, 'the cards move as well'); assert.equal(await page.locator('.remote-ask-actions.settled').filter({ visible: true }).count(), 0);
    // The link's name leads to the link.
    await answerable(cards(page)); await cards(page).first().getByRole('button', { name: 'Sunday team · Pixel' }).click(); await dialog(page).getByRole('button', { name: 'Rename Sunday team' }).waitFor(); assert.equal(await cards(page).count(), 0);
    await page.context().close();
  });

  await check('without the plan nothing opens up, and access can always be taken away', async () => {
    const remote = station(), upgrade = page => page.locator('.pro-upgrade-dialog');
    const free = context => altered(context, '**/api/access/status', status => ({ ...status, managed: true, plan: 'free', productionAllowed: true, features: { remote: false } }));
    const page = await window_(chrome, remote, { prepare: free });
    await until(() => page.locator('.lumen-header').evaluate(() => true), 'the header'); await wait(300);
    await menu(page); await upgrade(page).waitFor(); assert.equal(await dialog(page).count(), 0, 'The upgrade comes instead of an empty dialog');
    await page.getByRole('button', { name: 'Maybe later' }).click();
    const link = remote.link(); remote.phone(link, 'Grace'); remote.plan = false; remote.state.service.issue = 'plan'; remote.changed();
    await open(page); await dialog(page).getByText('Remote links are paused', { exact: true }).waitFor(); await shot(page, 'issue-plan');
    await inside(page, 'Main audio').click(); await upgrade(page).waitFor(); await shot(page, 'upgrade'); await page.getByRole('button', { name: 'Maybe later' }).click(); await upgrade(page).waitFor({ state: 'detached' });
    assert.deepEqual([await pressed(page, 'Main audio'), await notice(page).count()], [false, 0], 'It goes back, and one dialog about it is enough');
    await inside(page, 'Notes').click(); await until(() => !link.areas.includes('notes'), 'narrowing works');
    await inside(page, 'Remove Grace’s iPhone').click(); await until(() => !link.phones.length, 'removing works');
    remote.ask(link, 'Ruth'); remote.changed(); const asks = dialog(page).locator('.share-asks'); await answerable(asks);
    await asks.getByRole('button', { name: 'Allow' }).click(); await upgrade(page).waitFor(); await page.getByRole('button', { name: 'Maybe later' }).click(); await upgrade(page).waitFor({ state: 'detached' });
    await asks.getByRole('button', { name: 'Deny' }).click(); await until(() => !remote.state.requests.length, 'denying works');
    await dialog(page).getByRole('button', { name: /^Turn off link/ }).click(); await until(() => link.state === 'off', 'turning off works'); await inside(page, 'Turn on').click(); await upgrade(page).waitFor();
    assert.equal(link.state, 'off');
    await page.context().close();
  });

  await check('every problem has its words, and only an action that helps', async () => {
    const remote = station(), link = remote.link(), page = await window_(chrome, remote);
    await open(page);
    const box = dialog(page).locator('.dialog-body .lumen-notice').first();
    for (const [issue, title, action] of [['internet', 'This computer has no internet', 'Connect without internet'], ['service', 'Lumen can’t reach its remote service', 'Connect without internet'], ['activation', 'Lumen couldn’t confirm this computer', 'Open Account & billing'], ['storage', 'Lumen can’t save your remote links', 'Start again'], ['update', 'Update Lumen first'], ['other-computer', 'Another computer uses this one’s links', 'Start again']]) {
      remote.state.service.issue = issue; remote.changed(); await box.getByText(title).waitFor();
      assert.deepEqual(await box.getByRole('button').allInnerTexts(), action ? [action] : []); await shot(page, `issue-${issue}`);
      const code = dialog(page).locator('.share-code'); await code.getByText('This code doesn’t work right now').waitFor(); await code.getByText(`${title}.`).waitFor();
      assert.deepEqual(await code.getByRole('button').allInnerTexts(), action ? [action] : [], 'Beside the code there is the same way out');
    }
    await box.getByRole('button', { name: 'Start again' }).click(); await page.locator('.lumen-confirmation').waitFor(); await shot(page, 'start-again');
    remote.refuse = (_method, path) => path === 'new-key' ? { status: 503, json: { error: 'That didn’t work.' } } : null; await confirm(page, 'Start again'); await notice(page).getByText('That didn’t work.').waitFor(); remote.refuse = null;
    remote.state.links = []; remote.changed(); await dialog(page).getByText('“Sunday team” was deleted in another window.').waitFor(); await box.getByRole('button', { name: 'Start again' }).click(); await confirm(page, 'Start again');
    await toast(page, 'Ready for new links').waitFor(); await inside(page, 'Create link').waitFor(); assert.equal(await notice(page).count(), 0);
    await inside(page, 'Create link').click(); await inside(page, 'Copy link').waitFor();

    remote.state.service.issue = 'internet'; remote.changed(); await box.getByRole('button', { name: 'Connect without internet' }).click();
    await inside(page, 'Set up on this computer').click(); await dialog(page).getByText('Trust this computer once.').waitFor();
    assert.equal(await dialog(page).getByRole('link', { name: 'Save the certificate' }).getAttribute('href'), '/api/remote-links/local/certificate');
    await dialog(page).getByText('E5:F6:07:18').waitFor(); assert.equal(await dialog(page).getByText('AirDrop').count(), 0); await everySize(page, 'local');
    await choice(page, 'Hotspot · 192.168.2.1').check(); await dialog(page).getByText('which is this computer’s hotspot').waitFor(); await everySize(page, 'local-hotspot');
    const local = dialog(page).locator('.share-local-code'); await local.getByRole('img').waitFor(); await local.scrollIntoViewIfNeeded(); await scan(local, `https://192.168.2.1:4433/${remote.state.links[0].url.slice(remote.state.links[0].url.indexOf('#'))}`);
    for (const [issue, title] of [['address-changed', 'This computer is on another network'], ['expired', 'The certificate has expired'], ['replaced', 'The certificate needs a security update'], ['damaged', 'The certificate is damaged'], ['no-network', 'No network connected'], ['port-busy', 'Another app is in the way'], ['port-reserved', 'This computer won’t let Lumen use port 4433']]) {
      const fixable = !['no-network', 'port-busy', 'port-reserved'].includes(issue);
      Object.assign(remote.state.local, { on: false, issue, canSetUp: fixable, addresses: [] }); remote.changed();
      await dialog(page).locator('.share-local').getByText(title).waitFor(); assert.equal(await dialog(page).locator('.share-local').getByRole('button').innerText(), fixable ? 'Set up again' : 'Check again');
      if (issue === 'port-busy') await shot(page, 'local-port');
    }
    // An administrator's own address: phones trust its certificate already.
    Object.assign(remote.state.local, { on: true, issue: null, canSetUp: false, fingerprint: null, addresses: [{ address: 'lumen.church.example', hotspot: false, origin: 'https://lumen.church.example' }] }); remote.changed();
    await dialog(page).getByRole('img', { name: /without internet$/ }).waitFor(); assert.equal(await dialog(page).getByText('Save the certificate').count(), 0);
    remote.state.service.issue = null; remote.state.direct.issue = 'mac-permission'; remote.changed(); await dialog(page).getByText('Phones here use the internet').scrollIntoViewIfNeeded(); await shot(page, 'mac-permission');
    // Looking takes the station a second, and nothing may come of it. The button says so meanwhile.
    let release; remote.gate = ({ path }) => path === 'check' ? new Promise(resolve => { release = resolve; }) : undefined; await inside(page, 'Check again').click(); await inside(page, 'Checking…').waitFor(); await until(() => release, 'asked'); release(); remote.gate = null; await inside(page, 'Check again').waitFor();
    // Links without the key that makes their address.
    remote.state.links[0].url = ''; remote.state.service.issue = 'storage'; remote.changed(); await until(() => inside(page, 'Copy link').isDisabled(), 'there is nothing to copy'); assert.equal(await dialog(page).locator('.share-code').count(), 0); await shot(page, 'no-key');
    remote.state.service.issue = 'activation'; remote.changed(); await box.getByRole('button', { name: 'Open Account & billing' }).click(); await page.waitForURL(/\/settings\?section=license/);
    await page.context().close();
  });

  // A new link shows its code at once, and then the notice at the top is out of view.
  await check('a code that leads nowhere says so itself, until it works', async () => {
    const remote = station(), page = await window_(chrome, remote, { height: 720 });
    remote.state.service = { state: 'connecting', issue: null }; await menu(page); await inside(page, 'Create link').click(); await inside(page, 'Copy link').waitFor();
    const code = dialog(page).locator('.share-code'), ready = code.getByText('Scan this with your phone’s camera'), shut = code.getByText('This code doesn’t work right now');
    await ready.waitFor(); await inside(page, 'Make the code bigger').click(); await inside(page, 'Make the code smaller').click();
    remote.state.service = { state: 'offline', issue: 'service' }; remote.changed(); await shut.waitFor(); await wait(300);
    const seen = await page.evaluate(() => { const view = document.querySelector('.share-remote-dialog .dialog-body').getBoundingClientRect(), box = selector => document.querySelector(`.share-remote-dialog ${selector}`).getBoundingClientRect();
      return { notice: box('.lumen-notice').bottom > view.top, words: box('.share-code-title').top >= view.top && box('.share-code .share-chip').bottom <= view.bottom, blurred: getComputedStyle(document.querySelector('.share-qr img')).filter }; });
    assert.deepEqual([seen.words, seen.blurred], [true, 'blur(3px)'], JSON.stringify(seen)); await everySize(page, 'code-shut');
    await code.getByRole('button', { name: 'Connect without internet' }).click(); await inside(page, 'Set up on this computer').waitFor();
    // Copying stays possible: the link works later, and the message can go out now.
    await inside(page, 'Copy link').click(); assert.equal((await page.evaluate(() => window.copied)).length, 1);
    remote.state.service = { state: 'on', issue: null }; remote.changed(); await ready.waitFor(); await wait(300);
    assert.equal(await dialog(page).locator('.lumen-notice').count(), 0); await scan(dialog(page).locator('.share-code .share-qr'), remote.state.links[0].url);
    await page.context().close();
  });

  await check('the dock stays below the dialog when the window grows, as in fullscreen', async () => {
    const remote = station(); remote.link(); const page = await window_(chrome, remote, { height: 868 }), dock = page.getByRole('navigation', { name: 'Channel toolbar', exact: true });
    const place = async () => { await wait(250); const { x, y, width, height } = await dock.boundingBox(), view = page.viewportSize(); return { below: Math.round(view.height - y - height), aside: Math.round(x + width / 2 - view.width / 2), top: Math.round(y) }; };
    // Once someone has moved it, the dock has a place of its own. Here that is still the bottom edge.
    await dock.getByRole('button', { name: 'Move toolbar', exact: true }).focus(); await page.keyboard.press('ArrowDown');
    const before = await place(); await open(page);
    for (const [width, height] of [[1512, 949], [1280, 720], [1920, 1080], [1440, 868]]) {
      await page.setViewportSize({ width, height }); const now = await place();
      assert.deepEqual([now.below, Math.abs(now.aside - before.aside) < 12], [before.below, true], `${width}×${height}: ${JSON.stringify([before, now])}`);
      const footer = await inside(page, 'Copy link').boundingBox(); assert(footer.y + footer.height < now.top, `${width}×${height}: the dock is in front of Copy link`);
      if (height === 949) await shot(page, 'dock-fullscreen');
    }
    // Also when Lumen was closed in between, and one that was put at the top stays there.
    await page.setViewportSize({ width: 1512, height: 949 }); await place(); await page.reload(); await dock.waitFor();
    // The status bar is measured a moment after the dock, which can cost it a pixel or two.
    const later = await place(); assert(Math.abs(later.below - before.below) <= 4, JSON.stringify([before, later]));
    const grip = await dock.getByRole('button', { name: 'Move toolbar', exact: true }).boundingBox(); await page.mouse.move(grip.x + 5, grip.y + 5); await page.mouse.down(); await page.mouse.move(grip.x + 5, 120, { steps: 5 }); await page.mouse.up();
    const high = await place(); assert(high.top < 200); await page.setViewportSize({ width: 1440, height: 1080 }); assert.equal((await place()).top, high.top);
    await page.context().close();
  });

  await check('phones on Windows get the steps for its firewall', async () => {
    const remote = station(), page = await window_(chrome, remote, { prepare: context => context.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Win32' })) });
    remote.link(); remote.changed(); await open(page);
    await dialog(page).getByRole('button', { name: /^Connect without internet/ }).click(); await inside(page, 'Set up on this computer').click();
    await dialog(page).getByText('tick Private and Public networks').waitFor(); await dialog(page).getByText('Allow an app through firewall').scrollIntoViewIfNeeded(); await shot(page, 'local-windows');
    await page.context().close();
  });

  await check('chosen people: a pasted list, a mistake to correct, and phones nobody was asked about', () => people(chrome, ''));

  await check('phones nobody was asked about stay or go as chosen, also when this window didn’t know of them', async () => {
    const remote = station(), link = remote.link({ ask: false }), page = await window_(chrome, remote);
    await open(page); await dialog(page).getByText('Everyone who gets the link can control Lumen right away.').waitFor();
    // They came in just now, and this window hears of it only from the refusal.
    for (const name of ['Grace', 'Daniel', 'Ruth']) remote.phone(link, name, { letIn: 'open' });
    await choice(page, 'Only people I choose').check(); const question = dialog(page).getByRole('group', { name: '3 phones came in without being asked. Keep them, or remove them?' });
    await question.waitFor(); assert.equal(link.who, 'link', 'Nothing has changed yet'); assert(await question.evaluate(el => el === document.activeElement), 'It is read out'); await everySize(page, 'question');
    await question.getByRole('button', { name: 'Cancel' }).click(); await question.waitFor({ state: 'detached' });
    assert(await choice(page, 'Anyone with the link').isChecked()); assert.equal(await page.evaluate(() => document.activeElement.value), 'people', 'The keyboard is back where it was');
    await choice(page, 'Only people I choose').check(); await inside(page, 'Remove them').click(); await until(() => link.who === 'people' && !link.phones.length, 'removed');
    await choice(page, 'Anyone with the link').check(); await until(() => link.who === 'link', 'open again');
    remote.phone(link, 'Miriam', { letIn: 'open' }); remote.phone(link, 'Peter'); remote.changed();
    const old = link.url; await dialog(page).getByRole('button', { name: /^Replace link/ }).click();
    await dialog(page).getByText('The old link stops working. 1 phone came in without being asked. Keep it, or remove it?').waitFor(); await inside(page, 'Keep it').click();
    await toast(page, 'Sunday team has a new link').waitFor(); assert.deepEqual([link.phones.length, link.url === old], [2, false]);
    // Without such phones it asks before the old address stops.
    await dialog(page).getByRole('button', { name: /^Replace link/ }).click(); await page.getByText('Replace link?', { exact: true }).waitFor(); await shot(page, 'replace');
    await page.keyboard.press('Escape'); await wait(150); assert.equal(sent(remote, 'POST', link.id).length, 1); assert(await dialog(page).isVisible());

    // Another link's change hangs, and the question comes all the same.
    const band = remote.link({ name: 'Band', ask: false }); remote.changed(); let stuck, late; remote.gate = ({ method, path }) => method !== 'PATCH' ? undefined : new Promise(resolve => { if (path === link.id) stuck = resolve; else if (late === undefined) resolve(); else late = resolve; });
    await inside(page, 'Notes').click(); await until(() => stuck, 'it hangs'); await inside(page, 'All links').click(); await dialog(page).getByRole('button', { name: /^Band/ }).click();
    remote.phone(band, 'Mary', { letIn: 'open' }); await choice(page, 'Only people I choose').check(); await dialog(page).getByRole('group', { name: '1 phone came in without being asked. Keep it, or remove it?' }).waitFor(); stuck(); await inside(page, 'Cancel').click();
    // The dialog is closed before the answer: nobody may believe that the link is for chosen people now.
    band.phones[0].letIn = 'operator'; remote.changed(); await wait(200); band.phones[0].letIn = 'open'; late = null; await choice(page, 'Only people I choose').check(); await until(() => late, 'asked for'); await page.keyboard.press('Escape'); await dialog(page).waitFor({ state: 'detached' }); late();
    await toast(page, 'The change to Band may not be saved').getByText('A phone came in without being asked.').waitFor();
    await page.context().close();
  });

  await check('a link that ends while it is used, one that ended, and someone who keeps asking', async () => {
    const remote = station(), link = remote.link({ until: 'today', endsAt: Date.now() + 9 * 60_000 }), page = await window_(chrome, remote);
    await wait(300); assert.equal(await cards(page).count(), 0, 'Nobody is in, so nobody is asked');
    remote.phone(link, 'Grace'); remote.changed(); await cards(page).getByText(/^Sunday team ends at \d/).waitFor(); await answerable(cards(page));
    link.quietUntil = Date.now() + 9 * 60_000; remote.changed(); await cards(page).getByText('Someone keeps asking to join Sunday team').waitFor(); await answerable(cards(page).nth(1)); await everySize(page, 'card-ending');
    remote.refuse = method => method === 'PATCH' ? { status: 503, json: { error: 'Lumen can’t save this now.' } } : null; await cards(page).getByRole('button', { name: 'Keep it on' }).click(); await cards(page).first().getByText('Lumen can’t save this now.').waitFor(); assert.equal(await page.locator('[data-sonner-toast]').count(), 0, 'Said once'); remote.refuse = null;
    await cards(page).getByRole('button', { name: 'Keep it on' }).click(); await toast(page, 'Sunday team stays on').waitFor();
    assert(link.endsAt > Date.now() + HOUR, 'It has a new end'); assert.deepEqual(sent(remote, 'PATCH').at(-1).body, { until: 'today' });
    await cards(page).getByRole('button', { name: 'Keep asking' }).click(); await until(() => link.quietUntil === null, 'new phones can ask again'); await until(async () => await cards(page).count() === 0, 'both are done');
    link.quietUntil = Date.now() + 9 * 60_000; remote.changed(); await answerable(cards(page)); await cards(page).getByRole('button', { name: 'Replace link' }).click();
    await confirm(page, 'Replace link'); await toast(page, 'Sunday team has a new link').waitFor();
    await until(async () => await focused(page) === 'Copy link', 'the dialog opens with the new link, to be copied');

    remote.end(link, 'expired'); remote.changed(); await dialog(page).getByText('This link’s time is up').waitFor(); assert.equal(await dialog(page).locator('.share-code').count(), 0, 'No code that leads nowhere');
    await dialog(page).getByText(/^Ended \w+day, \w+ \d+, \d+:\d\d [AP]M\.$/).waitFor(); await shot(page, 'expired');
    await inside(page, 'Turn on again').click(); await until(() => link.state === 'on' && link.endsAt > Date.now(), 'it has a new end'); await inside(page, 'Copy link').waitFor();
    await dialog(page).getByRole('button', { name: /^Turn off link/ }).click(); await dialog(page).getByText('This link is off').waitFor(); await shot(page, 'off');
    await page.context().close();
  });

  await check('the link is copied, or shown to be copied by hand', async () => {
    const remote = station(), link = remote.link(), page = await window_(chrome, remote), refused = await window_(chrome, remote, { clipboard: false });
    await open(page); await inside(page, 'Copy link').click(); await inside(page, 'Copied').waitFor();
    assert.deepEqual(await page.evaluate(() => window.copied), [link.url]); assert.doesNotMatch(await dialog(page).innerText(), new RegExp(link.url.split('#')[1]), 'The whole address is never on the screen by itself');
    await open(refused); await inside(refused, 'Copy link').click(); await dialog(refused).getByText(/^Press (⌘C|Ctrl\+C) to copy the link\.$/).waitFor();
    assert.deepEqual(await refused.evaluate(() => { const at = document.activeElement; return [at.value, at.selectionStart, at.selectionEnd]; }), [link.url, 0, link.url.length], 'All of it is selected'); await shot(refused, 'copy-by-hand');
    await Promise.all([page.context().close(), refused.context().close()]);
  });

  await check('dates are in the computer’s language, with the weekday', async () => {
    const remote = station(), link = remote.link({ until: 'week' }), page = await window_(chrome, remote, { locale: 'de-DE' });
    remote.link({ name: 'Lyrics only', areas: ['lyrics'], until: 'today' }); remote.link({ name: 'Old link', areas: 'all', createdAt: Date.now() - 60 * DAY, usedAt: Date.now() - 22 * DAY }); remote.changed();
    const clock = time => new Date(time).toLocaleTimeString('de-DE', { hour: 'numeric', minute: '2-digit' }), when = (time, long) => `${new Date(time).toLocaleDateString('de-DE', { weekday: long, day: 'numeric', month: long })}, ${clock(time)}`;
    // Late in the evening "End of today" is the night after the next, so that a service around midnight isn't cut off.
    const night = remoteEndsAt('today'), days = Math.round((new Date(night).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / DAY);
    await open(page); await dialog(page).getByText(`Everything except Main audio · until ${when(link.endsAt, 'short')}`).waitFor();
    await dialog(page).getByText(`Lyrics · until ${days > 1 ? when(night, 'short') : `${clock(night)} ${days ? 'tomorrow' : 'today'}`}`).waitFor(); await dialog(page).getByText('Everything · no end date · last used 3 weeks ago').waitFor(); await everySize(page, 'list');
    await dialog(page).getByRole('switch', { name: 'Lyrics only', exact: true }).click(); await until(() => remote.state.links[1].state === 'off', 'the switch in the list works');
    await dialog(page).getByRole('button', { name: /^Sunday team/ }).click(); await dialog(page).getByText(`Works until ${when(link.endsAt, 'long')}.`).waitFor(); await shot(page, 'date-german');
    await inside(page, 'All links').click(); await inside(page, 'New link').click(); assert.equal(await dialog(page).getByRole('textbox', { name: 'Name' }).inputValue(), 'Team 4');
    await choice(page, 'End of today').check(); await dialog(page).getByText(`Works until ${days > 1 ? when(night, 'long') : `${clock(night)} ${days ? 'tomorrow' : 'this'} morning`}.`).waitFor(); await everySize(page, 'new-link');
    await page.context().close();
  });

  await check('reading takes a while, or doesn’t work at first', async () => {
    const remote = station(); remote.gate = () => wait(1500);
    const page = await window_(chrome, remote); await menu(page); await dialog(page).getByText('Loading your links…').waitFor({ state: 'attached' }); await shot(page, 'loading');
    await inside(page, 'Create link').waitFor(); remote.gate = null; remote.down = true; await page.reload(); await page.getByRole('button', { name: 'More Program controls', exact: true }).waitFor(); await wait(300);
    await menu(page); await dialog(page).getByText('Your links can’t be shown right now').waitFor(); await shot(page, 'unread');
    // It looks once more by itself. Had that worked, the button would be gone.
    await until(() => remote.missed.includes('POST check') && remote.missed.at(-1) === 'GET ', 'it looked again');
    remote.down = false; await inside(page, 'Try again').click(); await inside(page, 'Create link').waitFor();
    await page.context().close();
  });

  await check('everything works with the keyboard, and closing gives it back', async () => {
    const remote = station(), link = remote.link(), page = await window_(chrome, remote); remote.phone(link, 'Grace'); remote.changed();
    const phone = page.locator('.remote-header-button'); await until(async () => await phone.innerText() === '1', 'the header shows the phone');
    await phone.focus(); await page.keyboard.press('Enter'); await dialog(page).waitFor(); await until(async () => await focused(page) === 'Share remote', 'the heading has the keyboard');
    const order = []; for (let press = 0; press < 24; press++) { await page.keyboard.press('Tab'); order.push(await focused(page)); }
    const places = ['Rename Sunday team', 'New link', 'Everything', 'Main audio', 'link', 'Make the code bigger', 'Remove Grace’s iPhone', 'Connect without internetFor a building without internet.', 'Copy link', 'Close'];
    const at = places.map(place => order.findIndex(item => item === place || place === 'link' && item === 'INPUT'));
    assert(at.every((index, place) => index >= 0 && (!place || index > at[place - 1])), `In the order it is read: ${order.join(' | ')}`);
    await choice(page, 'I turn it off').focus(); await page.keyboard.press('ArrowLeft'); await until(() => link.until === 'week', 'arrows choose');
    await inside(page, 'Notes').focus(); await page.keyboard.press('Space'); await until(() => !link.areas.includes('notes'), 'Space switches an area');
    remote.phone(link, 'Daniel'); remote.changed(); await inside(page, 'Remove Daniel’s iPhone').waitFor(); await inside(page, 'Remove Grace’s iPhone').focus(); await page.keyboard.press('Enter'); await until(async () => await focused(page) === 'Remove Daniel’s iPhone', 'the next phone has the keyboard');
    await page.keyboard.press('Enter'); await until(async () => (await focused(page))?.startsWith('Phones on this link'), 'and after the last one the heading');
    await page.keyboard.press('Escape'); await dialog(page).waitFor({ state: 'detached' }); await until(async () => (await focused(page))?.startsWith('Share remote, '), 'back on the button that opened it');
    await page.context().close();
  });

  await check('everything can be reached at every size, also with text twice as big', () => layouts(chrome, ''));

  await check('only a signed-in operator’s windows ask, never a screen for the audience', async () => {
    const remote = station(), link = remote.link(), page = await window_(chrome, remote), context = page.context(), screens = [];
    for (const url of ['/live', '/out/program', '/studio/engine', '/cam', '/contribute']) { const screen = await context.newPage(); await screen.goto(base + url); await screen.waitForLoadState('networkidle').catch(() => {}); screens.push(screen); }
    const guest = await context.newPage(); await altered(guest, '**/api/auth/me', me => ({ user: { ...me.user, isAdmin: false }, grants: [{ channelId: '*', role: 'operator' }] }));
    await guest.goto(`${base}/settings`); await until(() => guest.evaluate(() => !!document.querySelector('.application-workspace header')), 'the page');
    const before = remote.asked.length; remote.ask(link, 'Ruth'); remote.changed(); await cards(page).waitFor(); await wait(300);
    assert.equal(remote.asked.length, before + 1, 'One window reads the links');
    for (const other of [...screens, guest]) assert.deepEqual([await cards(other).count(), await other.locator('.remote-header-button').count()], [0, 0], other.url());
    await context.close();
  });

  const safari = await launch('webkit');
  await check('Safari’s engine: the first time', () => firstTime(safari, 'webkit-'));
  await check('Safari’s engine: chosen people', () => people(safari, 'webkit-'));
  await check('Safari’s engine: a card, and copying', async () => {
    const remote = station(), link = remote.link(), page = await window_(safari, remote), field = page.getByPlaceholder('Find a scene…');
    await field.click(); remote.ask(link, 'Ruth'); remote.changed(); await cards(page).waitFor(); await page.keyboard.type('wel'); await everySize(page, 'webkit-card'); await answerable(cards(page));
    await tap(cards(page).getByRole('button', { name: 'Allow' })); await toast(page, 'Ruth can use the remote').waitFor(); await page.keyboard.type('come'); assert.equal(await field.inputValue(), 'welcome', 'The keyboard stays in the field');
    await open(page); await inside(page, 'Copy link').click(); await inside(page, 'Copied').waitFor(); assert.deepEqual(await page.evaluate(() => window.copied), [link.url]);
    await page.context().close();
  });
  await check('Safari’s engine: sizes', () => layouts(safari, 'webkit-'));
} finally {
  for (const browser of browsers) await browser.close().catch(() => {});
  server.kill('SIGTERM');
}
assert.deepEqual(errors, [], 'No page had an error');
