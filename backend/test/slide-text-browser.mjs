// The text settings and the fonts, against a disposable station: in the slide window, in
// Notes, on a timer and in the presentation defaults, by mouse and by keyboard.
import assert from 'node:assert/strict';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { defaultTimerConfig } from '../../shared/timers.js';
import { pickFont } from './font-picker.mjs';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-slide-text-data-'), artifacts = await testTempDir('lumen-slide-text-report-');
const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`, checks = [], errors = [], fetched = new Set();
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server, browser, page, logs = '';
async function until(check, label, timeout = 15000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { const value = await check(); if (value) return value; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 50)); }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}

try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, NODE_ENV: 'production', PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', bytes => { logs += bytes; }); server.stderr.on('data', bytes => { logs += bytes; });
  await until(async () => (await fetch(`${base}/api/studio`, { signal: AbortSignal.timeout(1000) })).ok, 'isolated station ready', 30000);
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }); context.setDefaultTimeout(10000);
  const request = context.request;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const background = { kind: 'color', color: '#101113', overlayOpacity: 0 };
  const slides = [
    { id: 'welcome', type: 'text', title: 'Welcome home', body: 'We are glad you are here', reference: 'Psalm 122:1', layout: 'general', durationMs: 30000, background },
    { id: 'prayer', type: 'prayer', title: 'Saviour of the World', body: 'We have seen and testify', layout: 'general', durationMs: 30000, background, typography: { size: 'xl', align: 'left', weight: 700 } },
    { id: 'film', type: 'video', title: 'Service film', durationMs: 30000, background },
    { id: 'old', type: 'text', title: 'From an older Lumen', durationMs: 30000, background },
  ];
  const seeded = await request.put(`${base}/api/content`, { data: await withStationNotes(request, base, { version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off' }, sources: [], destinations: [], routes: [], program: { programSourceId: null, previewSourceId: null },
    channels: [{ id: 'presentation', name: 'Text check', kind: 'presentation', playlistId: 'deck', defaultMode: 'manual' }, { id: 'countdown', name: 'Countdown', kind: 'timer', playlistId: 'timer', defaultMode: 'manual', timer: defaultTimerConfig() }],
    playlists: [{ id: 'deck', name: 'Text check', items: slides }, { id: 'timer', name: 'Countdown', items: [] }] }) });
  assert.equal(seeded.status(), 200, await seeded.text());
  const content = async () => (await request.get(`${base}/api/content`)).json(), items = async () => (await content()).playlists.find(playlist => playlist.id === 'deck').items;
  const look = async id => (await items()).find(item => item.id === id).typography;

  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); page.on('response', response => { if (response.url().includes('/fonts/library/') && response.ok()) fetched.add(response.url().split('/').at(-2)); });
  await page.goto(`${base}/`); await page.locator('.studio-app').waitFor();
  const dock = page.getByRole('navigation', { name: 'Channel toolbar', exact: true }); await dock.getByRole('button', { name: 'Open Presentation', exact: true }).click();
  const card = title => page.locator('.presentation-slide-card').filter({ hasText: title }).first(); await card('Welcome home').waitFor();
  assert.deepEqual([...fetched], [], 'Nothing on this page uses a library font, so none is fetched');
  const dialog = page.getByRole('dialog', { name: /^(Edit|New) slide$/ }), text = dialog.getByRole('region', { name: 'Slide text', exact: true });
  const button = name => dialog.getByRole('button', { name, exact: true }), pressed = async name => await button(name).getAttribute('aria-pressed') === 'true';
  const field = name => text.getByLabel(name, { exact: true }), type = async (name, value) => { await field(name).fill(String(value)); await field(name).press('Tab'); };
  const font = () => text.getByRole('button', { name: /^Font: / }), option = name => page.getByRole('listbox', { name: 'Fonts', exact: true }).getByRole('option', { name, exact: true }).last();
  const open = async title => { await card(title).hover(); await card(title).getByTitle('Edit', { exact: true }).click(); await font().waitFor(); await page.waitForTimeout(250); };
  const closed = () => dialog.waitFor({ state: 'hidden' }), save = async (name = 'Save') => { await button(name).click(); await closed(); };
  /** What the preview shows right now, as a fingerprint of its pixels. */
  const picture = () => dialog.locator('.slide-stage canvas.presentation-text-canvas').evaluate(canvas => { const { data } = canvas.getContext('2d').getImageData(0, 0, 1920, 1080); let hash = 7; for (let i = 3; i < data.length; i += 4) hash = (hash * 31 + data[i]) | 0; return hash; });
  const changes = async (act, label) => { const before = await picture(); await act(); return until(async () => { const now = await picture(); return now !== before && now; }, label); };
  /** How many different left edges the slide's texts have. */
  const edges = () => dialog.locator('.slide-text-areas button').evaluateAll(all => new Set(all.map(area => Math.round(area.getBoundingClientRect().left))).size);
  const shows = (expected, label) => until(async () => await picture() === expected, label);

  // 1. One text: chosen in the preview, set apart from the others.
  await open('Welcome home'); const plain = await picture();
  assert.equal(await font().innerText(), 'Inter'); assert.equal(await field('Font size').inputValue(), '60'); assert.ok(await pressed('All'));
  await dialog.locator('.slide-text-areas button').first().click(); assert.ok(await pressed('Title'), 'A click on the title chooses it'); assert.ok(await button('Align text top').isDisabled(), 'All texts sit together');
  await font().click(); const search = page.getByRole('combobox', { name: 'Search fonts', exact: true }); assert.ok(await search.evaluate(el => el === document.activeElement), 'Typing searches at once');
  await search.fill('playfair'); assert.deepEqual(await page.getByRole('listbox', { name: 'Fonts', exact: true }).getByRole('option').evaluateAll(all => all.map(entry => entry.getAttribute('aria-label'))), ['Playfair Display']);
  const serif = await changes(() => search.press('Enter'), 'the chosen font reaches the preview'); assert.equal(await font().innerText(), 'Playfair Display'); assert.ok(fetched.has('playfair-display'), 'Its files come from this station');
  await search.press('Escape'); await search.waitFor({ state: 'hidden' }); assert.ok(await dialog.isVisible(), 'Escape closes only the list');
  await changes(() => type('Font size', 140), 'the title grows'); await dialog.locator('.slide-text-areas button').nth(1).click(); assert.ok(await pressed('Body')); assert.equal(await font().innerText(), 'Inter'); assert.equal(await field('Font size').inputValue(), '60', 'The other texts stay as they were');
  await save(); assert.deepEqual(await until(() => look('welcome'), 'the title is saved'), { title: { fontFamily: 'playfair-display', fontSize: 140 } });
  checks.push('A click on a text chooses it, and only that one changes');

  // 2. Trying fonts: resting on one shows it, leaving the list takes that back, and nothing is saved.
  await open('Welcome home'); const kept = await picture(); await font().click(); await page.getByRole('navigation', { name: 'Kinds of fonts', exact: true }).getByRole('button', { name: /^Handwriting/ }).click();
  await changes(() => option('Permanent Marker').hover(), 'a font under the pointer shows on the slide'); assert.equal(await font().innerText(), 'Mixed', 'Only looked at, not chosen');
  await dialog.locator('.slide-editor-content').hover({ position: { x: 5, y: 5 }, force: true }).catch(() => {}); await page.mouse.move(4, 4); await shows(kept, 'the slide is as it was');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await closed(); assert.equal(await page.getByRole('alertdialog').count(), 0, 'Looking at fonts is not a change');
  checks.push('Fonts can be tried on the slide without choosing one');

  // 3. All texts, by keyboard and by hand, and the way back to the layout's own look.
  await open('Welcome home'); await field('Font size').focus(); assert.equal(await field('Font size').inputValue(), '140', 'The largest text gives the size of all');
  await page.keyboard.press('Shift+ArrowUp'); assert.equal(await field('Font size').inputValue(), '150'); await page.keyboard.press('ArrowDown'); assert.equal(await field('Font size').inputValue(), '149'); await type('Font size', 280);
  await pickFont(page, font(), 'Montserrat'); await field('Font weight').selectOption('800'); await button('Uppercase').click(); await button('Italic').click(); await button('Align text left').click(); await until(async () => await edges() === 1, 'texts on the left start at one edge'); await button('Align text bottom').click();
  await type('Line height', 1.1); await type('Letter spacing', 4); await type('Text width', 60); await type('Gap between texts', 40); await type('Text color code', 'ffee00'); await field('Text outline').check(); await type('Outline width', 3); await field('Text shadow').uncheck();
  await save(); const all = await until(async () => { const now = await look('welcome'); return now.fontFamily && now; }, 'the look is saved');
  assert.deepEqual(all, { size: '2xl', scale: 2, weight: 800, fontFamily: 'montserrat', fontWeight: 800, textTransform: 'uppercase', italic: true, align: 'left', lineUp: true, verticalAlign: 'bottom', lineHeight: 1.1, letterSpacing: 4, width: 60, gap: 40, color: '#ffee00',
    textStroke: { color: '#000000', width: 3 }, textShadow: null, title: { fontSize: 280 } });
  await open('Welcome home'); assert.deepEqual([await font().innerText(), await field('Font size').inputValue(), await field('Font weight').inputValue(), await field('Line height').inputValue(), await field('Text width').inputValue(), await field('Text color code').inputValue(), await pressed('Uppercase'), await pressed('Align text bottom')],
    ['Montserrat', '280', '800', '1.1', '60', 'FFEE00', true, true], 'The window opens with what was saved');
  await type('Font size', 400); await text.getByText(/^Shrunk to fit: \d+ px$/).waitFor(); await page.screenshot({ path: path.join(artifacts, 'all.png') });
  await button('Reset').click(); await shows(plain, 'the slide looks as at the start'); assert.equal(await button('Reset').count(), 0); await save(); assert.deepEqual(await until(async () => { const now = await look('welcome'); return !now.fontFamily && now; }, 'the reset is saved'), {});
  checks.push('Size, font, weight, case, spacing, alignment, width, gap, color, outline and shadow save, reopen and reset');

  // 4. An older slide opens with its step in pixels; one switch gives all slides the same look.
  await open('Saviour of the World'); assert.deepEqual([await field('Font size').inputValue(), await field('Font weight').inputValue(), await pressed('Align text left')], ['72', '', true], 'Its texts have different weights'); assert.equal(await edges(), 2, 'Its texts keep the columns they always had');
  await button('Title').click(); assert.equal(await field('Font weight').inputValue(), '700'); await button('All').click();
  await pickFont(page, font(), 'Playfair Display'); await dialog.getByRole('switch', { name: 'Use text style on all 3 slides', exact: true }).check(); await save('Save all slides');
  const shared = await until(async () => { const now = await look('old'); return now?.fontFamily && now; }, 'every slide has the look');
  assert.deepEqual([shared.fontFamily, shared.align, shared.weight], ['playfair-display', 'left', 700]); assert.deepEqual(await look('welcome'), shared); assert.deepEqual(await look('prayer'), shared); assert.equal(await look('film'), undefined, 'A video has no words');
  await page.getByRole('button', { name: 'New slide', exact: true }).click(); await page.locator('.content-chooser').getByRole('button', { name: /^Text/ }).click(); await font().waitFor(); assert.equal(await font().innerText(), 'Playfair Display', 'A new slide looks like the others');
  await dialog.getByLabel('Title', { exact: true }).fill('One more'); await save('Add slide'); assert.equal((await until(async () => (await items()).find(item => item.title === 'One more'), 'the new slide')).typography.fontFamily, 'playfair-display');
  checks.push('One switch gives all slides the same text style, and new slides take it over');

  // 5. Notes have the same settings, and what is presented keeps them.
  await dock.getByRole('button', { name: 'Open Notes', exact: true }).click(); const newNote = page.getByRole('button', { name: /New note|New slide|Create/ }).first(), workspace = page.getByRole('button', { name: /^Open workspace:/ }).first();
  await newNote.or(workspace).first().waitFor(); await (await workspace.count() ? workspace : newNote).click(); const notes = page.getByRole('dialog', { name: 'Notes workspace', exact: true }); await notes.waitFor();
  await notes.getByLabel('Notes draft text', { exact: true }).fill('God keeps every promise\nHis timing is perfect'); await pickFont(page, notes.getByRole('button', { name: /^Font: / }), 'Montserrat'); await notes.getByRole('button', { name: 'Uppercase', exact: true }).click();
  await notes.getByText('Draft saved', { exact: true }).first().waitFor(); await page.screenshot({ path: path.join(artifacts, 'notes.png') }); await notes.getByLabel('Notes draft text', { exact: true }).press('Control+Enter');
  const note = await until(async () => (await content()).playlists.flatMap(playlist => playlist.items).find(item => item.type === 'notes' && item.typography?.fontFamily), 'the notes slide'); assert.deepEqual([note.typography.fontFamily, note.typography.textTransform], ['montserrat', 'uppercase']);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  checks.push('Notes offer the same settings and keep them on their slide');

  // 6. A timer: the time and its headings each have a font.
  await page.goto(`${base}/`); await page.locator('.studio-app').waitFor(); await page.getByRole('button', { name: 'Open Timers', exact: true }).click(); await page.locator('.timer-preview canvas').waitFor();
  await page.getByRole('button', { name: 'Edit timer', exact: true }).click(); await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  const timer = async () => (await content()).channels.find(channel => channel.id === 'countdown').timer, face = page.getByRole('button', { name: /^Timer font: / }), heading = page.getByRole('button', { name: /^Heading font: / });
  assert.deepEqual([await face.innerText(), await heading.innerText()], ['Inter', 'Inter']); await pickFont(page, face, 'Montserrat'); await page.getByLabel('Timer font weight', { exact: true }).selectOption('800'); await pickFont(page, heading, 'Playfair Display');
  const saved = await until(async () => { const now = await timer(); return now.headingFont && now; }, 'the timer is saved'); assert.deepEqual([saved.fontFamily, saved.fontWeight, saved.headingFont, saved.font], ['montserrat', 800, 'playfair-display', 'modern']);
  await page.screenshot({ path: path.join(artifacts, 'timer.png') }); checks.push('A timer takes any font and weight, and its headings another');

  // 7. The presentation defaults: the first slide of a presentation starts with them.
  await page.goto(`${base}/settings?section=data`); await page.getByRole('button', { name: 'Edit defaults', exact: true }).click(); const defaults = page.getByRole('dialog', { name: 'Presentation defaults', exact: true });
  await pickFont(page, defaults.getByRole('button', { name: /^Font family: / }), 'Montserrat'); await defaults.getByRole('button', { name: /^Save/ }).click(); await defaults.waitFor({ state: 'hidden' });
  await until(async () => (await content()).settings.fontFamily === 'montserrat', 'the defaults are saved');
  const bare = await content(); bare.playlists.find(playlist => playlist.id === 'deck').items = [slides[2]]; assert.equal((await request.put(`${base}/api/content`, { data: bare })).status(), 200);
  await page.goto(`${base}/`); await page.locator('.studio-app').waitFor(); await dock.getByRole('button', { name: 'Open Presentation', exact: true }).click(); await card('Service film').waitFor();
  await page.getByRole('button', { name: 'New slide', exact: true }).click(); await page.locator('.content-chooser').getByRole('button', { name: /^Text/ }).click(); await font().waitFor(); assert.equal(await font().innerText(), 'Montserrat');
  await button('Cancel').click(); await closed(); checks.push('The first slide of a presentation starts with the station’s own font');

  assert.deepEqual(errors, [], 'No application errors');
  console.log(JSON.stringify({ passed: true, checks, artifacts }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  console.error(error); console.error(logs.slice(-2000)); console.error(`Checks: ${checks.join(' | ')}\nErrors: ${errors.join(' | ')}\nArtifacts: ${artifacts}`); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server && server.exitCode === null && !server.signalCode) { const exited = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await exited; }
}
