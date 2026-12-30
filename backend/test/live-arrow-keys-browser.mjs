// The Up and Down keys that go live: off until a team switches them on, then one
// step at a time on Scripture, Lyrics and Presentation, and never from a field, a
// menu or a dialog. Uses only a disposable station and never starts its engine.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), dir = await testTempDir('lumen-live-arrow-keys-');
const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`, checks = [], errors = [];
let browser, page, logs = '';
const server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: dir, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', value => { logs += value; }); server.stderr.on('data', value => { logs += value; });
async function until(fn, label, timeout = 10000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { const value = await fn(); if (value) return value; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 40)); }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}

try {
  await until(async () => (await fetch(`${base}/api/studio`, { signal: AbortSignal.timeout(1000) })).ok, 'temporary station startup', 30000);
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1000, height: 660 } }), request = context.request;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const slides = Array.from({ length: 14 }, (_, i) => ({ id: `slide_${i + 1}`, type: 'announcement', title: `Slide ${i + 1}`, body: `Words of slide ${i + 1}`, durationMs: 0 }));
  const saved = await request.put(`${base}/api/content`, { data: await withStationNotes(request, base, { version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off' },
    channels: ['scripture', 'lyrics', 'presentation'].map(kind => ({ id: kind, name: kind[0].toUpperCase() + kind.slice(1), kind, playlistId: `p_${kind}`, defaultMode: 'manual' })),
    playlists: ['scripture', 'lyrics', 'presentation'].map(kind => ({ id: `p_${kind}`, name: kind, items: kind === 'presentation' ? slides : [] })) }) });
  assert.equal(saved.status(), 200, await saved.text());
  for (const [id, title, sections] of [['first', 'First song', 4], ['second', 'Second song', 2]]) assert.equal((await request.post(`${base}/api/worship/songs`, { data: { id, title, sections: Array.from({ length: sections }, (_, i) => ({ id: `${id}_${i + 1}`, label: `Part ${i + 1}`, text: `${title}, words of part ${i + 1}` })) } })).status(), 201);
  const workspace = async kind => (await request.get(`${base}/api/worship/channels/${kind}`)).json();
  const setlist = await request.post(`${base}/api/worship/channels/lyrics/command`, { data: { revision: (await workspace('lyrics')).revision, command: { type: 'setlist', songIds: ['first', 'second'] } } }); assert.equal(setlist.status(), 200);

  page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
  const commands = []; page.on('request', req => { if (req.method() === 'POST' && req.url().endsWith('/command')) commands.push(req.postDataJSON().command); });
  await page.goto(`${base}/#channels`);
  const dock = page.getByRole('navigation', { name: 'Channel toolbar', exact: true });
  const open = async kind => { await dock.getByRole('button', { name: `Open ${kind}`, exact: true }).click(); await (kind === 'Presentation' ? page.locator('.presentation-slide-list') : page.locator('.w-workspace')).waitFor(); };
  const verse = async () => { const { live, blanked } = await workspace('scripture'); return blanked ? 'cleared' : live ? live.selection.endVerse ?? live.selection.verse : null; };
  const part = async () => { const { live, blanked } = await workspace('lyrics'); return blanked ? 'cleared' : live?.selection.sectionId ?? null; };
  const settle = () => page.waitForTimeout(120);
  const row = (number, chapter = 'John 3') => page.locator('.w-verse-result').filter({ hasText: new RegExp(`${chapter}:${number}(?!\\d)`) }).first();
  const search = page.getByLabel('Search scripture', { exact: true }), prepared = page.getByTestId('prepared-cue');
  const nothingSent = async (label, act) => { const before = commands.length, was = [await verse(), await part()]; await act(); await settle(); assert.deepEqual(commands.slice(before), [], `${label}: nothing is sent`); assert.deepEqual([await verse(), await part()], was, `${label}: live stays`); };
  const press = async (key, now, expected, label) => { await page.keyboard.press(key); await until(async () => await now() === expected, `${label}: ${expected}`); };

  // Off, as every station starts: the keys do what they always did.
  await open('Scripture'); await search.fill('John 3'); await row(16).waitFor(); await row(16).dblclick(); await until(async () => await verse() === 16, 'double-click sends 16');
  assert.equal(await page.locator('.w-step-controls kbd').count(), 0);
  await nothingSent('Off', async () => { await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp'); });
  await page.keyboard.press('?'); const list = page.getByTestId('keyboard-shortcuts'); await list.waitFor();
  await list.getByRole('button', { name: /^Lyrics & Scripture/ }).click();
  const listed = list.locator('.shortcuts-row').filter({ hasText: 'Previous or next verse or section, live at once' }); await listed.waitFor();
  assert.match(await listed.innerText(), /Off · Turn on in Settings/); await page.screenshot({ path: path.join(dir, 'shortcuts-off.png') });
  await listed.getByRole('button', { name: 'Turn on in Settings', exact: true }).click();
  const toggle = page.getByRole('switch', { name: 'Up and Down keys send live', exact: true }); await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-checked'), 'false', 'A station starts with it off');
  assert.equal('arrowKeysLive' in (await (await request.get(`${base}/api/content`)).json()).settings, false);
  checks.push('Off by default: Up and Down send nothing, and the shortcuts list says so and leads to the setting');

  // Another window of the station hears about the change by itself.
  const other = await context.newPage(); other.on('pageerror', error => errors.push(error.message)); await other.goto(`${base}/#channels`); await other.getByRole('button', { name: 'Open Scripture', exact: true }).first().click(); await other.locator('.w-step-controls').waitFor();
  await toggle.click(); await until(async () => await toggle.getAttribute('aria-checked') === 'true' && (await (await request.get(`${base}/api/content`)).json()).settings.arrowKeysLive === true, 'the station saves it');
  await page.screenshot({ path: path.join(dir, 'setting.png') });
  await until(async () => await other.locator('.w-step-controls kbd').count() === 2, 'an open page follows the setting'); await other.close();

  // Scripture: from a row, from a button that was just clicked, and from the page itself.
  await page.goto(`${base}/#channels`); await open('Scripture'); await search.fill('John 3'); await row(16).waitFor(); await row(16).dblclick(); await settle();
  await press('ArrowDown', verse, 17, 'Down after a double-click'); await press('ArrowDown', verse, 18, 'Down again'); await press('ArrowUp', verse, 17, 'Up');
  assert.deepEqual(commands.slice(-3), [{ type: 'step', direction: 1 }, { type: 'step', direction: 1 }, { type: 'step', direction: -1 }], 'The same steps as Next and Previous');
  await row(20).click(); await until(() => prepared.innerText().then(text => text.includes('John 3:20')), 'another verse is prepared');
  await press('ArrowDown', verse, 18, 'A prepared verse waits while the reading goes on'); assert.ok((await prepared.innerText()).includes('John 3:20'));
  await page.getByRole('button', { name: 'Previous', exact: true }).click(); await until(async () => await verse() === 17, 'the button steps'); await settle();
  await press('ArrowDown', verse, 18, 'Down with the focus on a button'); await until(() => page.locator('.w-verse-result.is-live').innerText().then(text => text.includes('John 3:18')), 'the list follows');
  await page.screenshot({ path: path.join(dir, 'scripture-on.png') });
  // Two quick presses are two steps; a slow station never lets more pile up.
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await until(async () => await verse() === 20, 'a quick second press counts too'); await settle();
  const slow = async route => { if (route.request().postDataJSON().command?.type === 'step') await new Promise(resolve => setTimeout(resolve, 500)); await route.continue(); };
  await page.route('**/api/worship/channels/scripture/command', slow); for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp'); await page.waitForTimeout(1500); await page.unroute('**/api/worship/channels/scripture/command', slow);
  assert.equal(await verse(), 18, 'Five presses on a slow station go two steps, not five');
  await nothingSent('A held key', () => page.evaluate(() => { for (let i = 0; i < 6; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true, repeat: true })); }));
  for (const chord of ['Alt+ArrowDown', 'Shift+ArrowDown', 'Control+ArrowDown', 'Meta+ArrowDown']) await nothingSent(chord, () => page.keyboard.press(chord));
  checks.push('On, Up and Down step the live verse like Previous and Next, from any row or button, once per press, while Prepared waits');

  // Never while someone types, or with a menu, popover or dialog open.
  await search.click(); await nothingSent('In the search field', async () => { await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp'); });
  assert.equal(await page.locator('.w-verse-result[data-search-active="true"]').count(), 1, 'There the keys still move through the results');
  for (const name of ['Bible version', 'Passage end verse']) { await page.getByLabel(name, { exact: true }).focus(); await nothingSent(name, () => page.keyboard.press('ArrowDown')); await page.keyboard.press('Escape'); }
  await row(18).click(); await page.getByRole('button', { name: 'Manage Bible library', exact: true }).click(); const dialog = page.getByRole('dialog').first(); await dialog.waitFor();
  await nothingSent('With a dialog open', async () => { await page.keyboard.press('ArrowDown'); await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))); });
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Open listening controls', exact: true }).click(); await page.getByRole('dialog', { name: 'Open listening controls', exact: true }).waitFor(); await nothingSent('With a popover open', () => page.keyboard.press('ArrowDown')); await page.keyboard.press('Escape');
  checks.push('Nothing goes live from a field, a list box, a popover or a dialog');

  // Send live from the search hands the keys over; ⌘/Ctrl+K takes them back for the next words.
  await search.fill('Romans 8:28'); await row(28, 'Romans 8').waitFor(); await search.press('Enter'); await until(() => prepared.innerText().then(text => text.includes('Romans 8:28')), 'typed passage'); await search.press('Control+Enter'); await until(async () => await verse() === 28, 'typed passage is live');
  await press('ArrowDown', verse, 29, 'Down right after typing and sending'); await page.keyboard.press('Control+k'); await page.keyboard.type('Psalm 23'); await until(async () => await search.inputValue() === 'Psalm 23', 'the next words replace the old ones'); await row(1, 'Psalms 23').waitFor();
  await nothingSent('Typing the next passage', () => page.keyboard.press('ArrowDown'));

  // With nothing on screen, Down sends what was prepared since; otherwise it goes on.
  await page.getByRole('button', { name: 'Clear live content', exact: true }).click(); await until(async () => await verse() === 'cleared', 'cleared'); await settle();
  await press('ArrowDown', verse, 30, 'Down after a clear goes on'); await page.getByRole('button', { name: 'Clear live content', exact: true }).click(); await until(async () => await verse() === 'cleared', 'cleared again');
  await row(2, 'Psalms 23').click(); await until(() => prepared.innerText().then(text => text.includes('Psalms 23:2')), 'a new passage'); await until(() => page.getByTestId('channel-send-live').locator('kbd').count().then(count => count === 2), 'Send live shows the key');
  await press('ArrowDown', async () => (await workspace('scripture')).live.selection.book, 19, 'Down sends the new passage'); assert.equal(await verse(), 2);
  checks.push('Send live from the search hands the keys over, and with nothing on screen Down sends what was just prepared');

  // Lyrics: from the first press with nothing live, to the end of the song.
  await open('Lyrics'); await page.locator('.w-setlist-select').filter({ hasText: 'First song' }).click(); await until(() => prepared.innerText().then(text => text.includes('words of part 1')), 'first part prepared');
  await nothingSent('Up with nothing live', () => page.keyboard.press('ArrowUp')); await press('ArrowDown', part, 'first_1', 'The first Down sends what is Prepared');
  for (const [key, id] of [['ArrowDown', 'first_2'], ['ArrowDown', 'first_3'], ['ArrowUp', 'first_2'], ['ArrowDown', 'first_3'], ['ArrowDown', 'first_4']]) await press(key, part, id, `Lyrics ${key}`);
  await page.keyboard.press('ArrowDown'); await page.getByText('You have reached the end of this song.', { exact: true }).waitFor(); assert.equal(await part(), 'first_4');
  await page.screenshot({ path: path.join(dir, 'lyrics-on.png') });
  await page.getByRole('button', { name: 'Clear live content', exact: true }).click(); await until(async () => await part() === 'cleared', 'cleared for the next song');
  await page.locator('.w-setlist-select').filter({ hasText: 'Second song' }).click(); await until(() => prepared.innerText().then(text => text.includes('Second song')), 'next song prepared'); await press('ArrowDown', part, 'second_1', 'Down starts the next song');
  await page.getByLabel('Search songs', { exact: true }).click(); await nothingSent('In the song search', () => page.keyboard.press('ArrowDown'));
  await page.getByRole('button', { name: 'Options for First song', exact: true }).focus(); await nothingSent('On a menu button', () => page.keyboard.press('ArrowDown')); await page.keyboard.press('Escape');
  checks.push('Lyrics goes through a song part by part, stops at its end, and starts the next song');

  // Presentation: the same slides a double-click shows.
  await open('Presentation'); const current = () => page.locator('.presentation-slide-list [aria-current="true"]').getAttribute('aria-label').then(label => Number(label.match(/^Slide (\d+)/)[1]));
  const audience = await context.newPage(); audience.on('pageerror', error => errors.push(error.message)); await audience.goto(`${base}/live/presentation`);
  await page.getByRole('article', { name: /^Slide 3:/ }).dblclick(); await until(async () => await current() === 3, 'double-click shows slide 3');
  await press('ArrowDown', current, 4, 'Down on slides'); await audience.getByText('Slide 4', { exact: true }).first().waitFor(); await press('ArrowUp', current, 3, 'Up on slides'); await audience.getByText('Slide 3', { exact: true }).first().waitFor();
  for (let slide = 4; slide <= 12; slide++) await press('ArrowDown', current, slide, 'Down the list');
  const seen = await page.locator('.presentation-slide-list [aria-current="true"]').evaluate(card => { const r = card.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return card.contains(hit); });
  assert.ok(seen, 'The slide list follows the live slide, clear of the toolbar'); await page.screenshot({ path: path.join(dir, 'presentation-on.png') });
  await page.getByRole('button', { name: 'New slide', exact: true }).click(); await page.getByText('Preview it before it’s added', { exact: true }).waitFor(); await page.keyboard.press('ArrowDown'); await settle(); assert.equal(await current(), 12, 'Not with a menu open'); await page.keyboard.press('Escape');
  checks.push('Presentation shows the previous or next slide, and the list follows');

  // Off again: back to how it was.
  await page.goto(`${base}/settings?section=data`); await toggle.click(); await until(async () => !('arrowKeysLive' in (await (await request.get(`${base}/api/content`)).json()).settings), 'off again'); await page.goto(`${base}/#channels`); await open('Presentation'); const was = await current(); await page.keyboard.press('ArrowDown'); await settle(); assert.equal(await current(), was);
  checks.push('Switched off again, the keys are back to normal at once');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, checks, artifacts: dir }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {});
  console.error(error); console.error(logs.slice(-2500)); console.error(`Checks: ${checks.join(' | ')}\nErrors: ${errors.join(' | ')}\nArtifacts: ${dir}`); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server.exitCode === null && !server.signalCode) { const exited = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await exited; }
}
