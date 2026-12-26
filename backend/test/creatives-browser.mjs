// The Creatives dialog's Design tab: the style and background picker, the Social
// set's cards, and a layout that stays put while the page scrolls.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { NotesStore } from '../dist/notes-store.js';
import { CREATIVE_GROUPS, CREATIVE_STYLES } from '../../shared/creative-styles.js';
import { defaultRecapDesign } from '../../shared/recap.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(import.meta.dirname, '../..'), directory = await testTempDir('lumen-creatives-station-'), artifacts = await testTempDir('lumen-creatives-report-');
const port = Number(process.env.LUMEN_TEST_PORT || 3541), base = `http://127.0.0.1:${port}`, chrome = process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|OPENAI_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
const content = { title: 'Courage for the week ahead', preacher: 'Guest speaker', mainScripture: 'Joshua 1:9', serviceDate: '2026-12-20', sections: [
  { kind: 'summary', heading: 'Summary', paragraphs: ['Courage is the decision to stay faithful through uncertainty.'], points: [] },
  { kind: 'lesson', heading: 'Lesson 1: Courage comes from God', paragraphs: ['Joshua 1:9 calls us to be strong because God goes with us.'], points: ['Courage is God’s gift.'] },
  { kind: 'lesson', heading: 'Lesson 2: Courage keeps moving', paragraphs: ['Hebrews 12:1 asks us to run with endurance.'], points: ['Take the next step.'] },
  { kind: 'lesson', heading: 'Lesson 3: Speak life', paragraphs: ['Proverbs 18:21 says life and death are in the tongue.'], points: ['Your words build your world.'] },
  { kind: 'references', heading: 'Bible references', paragraphs: ['Joshua 1:9 — Be strong and courageous.', 'Hebrews 12:1 — Run with endurance.', 'Proverbs 18:21 — Words carry life.', '1 John 4:18 — Love casts out fear.'], points: [] },
  { kind: 'application', heading: 'Put it into practice', paragraphs: [], points: ['Pray before you decide.', 'Speak one good word each day.'] },
], reviewNotes: [] };
// A set as versions before 1.1.23 saved it: two points and no scriptures.
const social = { title: 'Live with *Courage*', hook: 'Keep moving forward.', keys: [
  { statement: 'Courage is *God’s gift*', line: 'He goes with you.', refs: ['Joshua 1:9'] },
  { statement: 'Keep *moving*', line: 'Take the next step.', refs: ['Hebrews 12:1'] },
], week: { statement: 'Put it into *practice*', actions: ['Pray before you decide', 'Speak one good word each day'], refs: ['Joshua 1:9'] }, cta: { title: 'Watch the full message', detail: 'Link in bio' }, caption: 'Take the next step.', hashtags: ['#Courage'], origin: 'ai', generatedAt: '2026-12-20T12:00:00.000Z' };
const CARDS = ['Cover', 'Key 1', 'Key 2', 'Key 3', 'This week', 'Scriptures'];

let server, browser, page, logs = '';
const errors = [];
async function until(fn, label, timeout = 20000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await fn()) return; } catch { /* Not yet. */ } await new Promise(resolve => setTimeout(resolve, 60)); } throw Error(`Timed out: ${label}`); }
try {
  await fs.writeFile(path.join(directory, 'content.json'), JSON.stringify({ version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off' }, channels: [{ id: 'notes', name: 'Notes', kind: 'notes', playlistId: 'deck', defaultMode: 'manual' }], playlists: [{ id: 'deck', name: 'Notes', items: [{ id: 'note', type: 'notes', title: 'Courage', body: 'Published draft.', layout: 'key-points' }] }], schedules: [] }));
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base, LUMEN_CHROME_PATH: chrome }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => logs += data); server.stderr.on('data', data => logs += data);
  await until(async () => (await fetch(`${base}/api/studio`)).ok, 'isolated station');
  const store = new NotesStore(path.join(directory, 'notes.db'));
  try {
    store.get('notes', 'note', { title: 'Courage', body: 'Private draft.', reference: 'Joshua 1:9', layout: 'key-points' });
    store.saveGeneratedRecap('notes', 'note', { content, design: { ...defaultRecapDesign, theme: 'notebook' }, social, source: { text: 'Read Joshua chapter one verse nine.', hash: 'fixture', phrases: 1 }, model: 'fixture', generatedAt: new Date().toISOString() });
  } finally { store.close(); }

  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 860 }, acceptDownloads: true }); context.setDefaultTimeout(15000);
  assert.equal((await context.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const saved = async () => (await (await context.request.get(`${base}/api/notes/channels/notes/items/note/recap`)).json()).recap;
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(base); await page.getByRole('button', { name: 'Open Notes', exact: true }).click(); await page.getByRole('button', { name: /^Open workspace:/ }).first().click();
  await page.locator('.notes-header-actions').getByRole('button', { name: 'View creatives', exact: true }).click();
  const recap = page.locator('.recap-studio'), film = recap.getByRole('navigation', { name: 'Recap pages', exact: true }), stage = recap.locator('.recap-stage'), preview = page.frameLocator('iframe[title="Designed recap preview"]');
  const settled = async () => { await page.waitForTimeout(80); await until(async () => await stage.getAttribute('data-preview-state') === 'ready', 'preview settled'); };
  const labels = () => film.getByRole('button').evaluateAll(list => list.map(item => item.getAttribute('aria-label')));
  const group = name => recap.getByRole('group', { name, exact: true }), choose = (parent, name) => parent.getByRole('button', { name, exact: true }).click();
  await choose(recap.getByRole('navigation', { name: 'Recap workspace', exact: true }), 'Design'); await settled();
  await choose(group('Design output'), 'Social'); await settled();

  // An older set opens with its third point and the list of scriptures.
  assert.deepEqual(await labels(), CARDS);
  await choose(film, 'Key 3'); await settled(); assert.match(await preview.locator('.sheet[data-kind=key]').nth(2).textContent(), /words build your world/i, 'the third point comes from the lesson not used yet');
  await choose(film, 'Scriptures'); await settled(); const verses = preview.locator('.sheet[data-kind=scriptures]');
  for (const reference of ['Joshua 1:9', 'Hebrews 12:1', 'Proverbs 18:21', '1 John 4:18']) assert((await verses.textContent()).replaceAll('\u00a0', ' ').includes(reference), reference);

  // Every group shows its styles, each style its backgrounds, and a choice is saved.
  for (const name of CREATIVE_GROUPS) {
    await choose(group('Style group'), name); const styles = CREATIVE_STYLES.filter(style => style.group === name);
    for (const style of styles) assert(await recap.getByRole('button', { name: style.name, exact: true }).isVisible(), style.name);
    assert.equal(await recap.locator('.recap-themes button').count(), styles.length, name);
    await until(() => recap.locator('.recap-themes img').evaluateAll(list => list.length > 0 && list.every(image => image.complete && image.naturalWidth > 0)), `${name} covers load`);
  }
  await choose(group('Style group'), 'Bold'); await choose(recap, 'Cinema'); await settled();
  const cinema = CREATIVE_STYLES.find(style => style.id === 'cinema');
  assert.equal(await group('Cinema backgrounds').getByRole('button').count(), cinema.backgrounds.length);
  await choose(group('Cinema backgrounds'), 'Dunes'); await settled();
  await until(async () => { const { theme, background } = (await saved()).design; return theme === 'cinema' && background === 'dunes'; }, 'style and background saved');
  assert.match(await preview.locator('.sheet').first().evaluate(sheet => getComputedStyle(sheet).backgroundImage), /url\("data:image\/jpeg/, 'the picture travels inside the card');

  // The list of scriptures is the operator's to edit, take out and put back.
  await choose(film, 'Scriptures'); await settled();
  const list = recap.getByRole('textbox', { name: /^Scriptures/ }).last();
  await list.fill('Psalm 23 — He leads me\nRomans 8:31'); await settled();
  await until(async () => (await saved()).social.scriptures.refs.join('|') === 'Psalm 23 — He leads me|Romans 8:31', 'edited list saved');
  await choose(recap, 'Remove this page'); await settled(); assert.deepEqual(await labels(), CARDS.slice(0, -1));
  await until(async () => (await saved()).social.scriptures.refs.length === 0, 'removed page stays removed');
  await choose(recap, 'Put the Scriptures page back'); await settled(); assert.deepEqual(await labels(), CARDS);

  // The tabs stay against the header while the page scrolls: nothing shows between
  // or over them, the dock covers neither the card nor its pages, and nothing is wider
  // than the window. Narrower windows stack the pages under the card instead.
  for (const [width, height] of [[1512, 860], [1366, 700], [1000, 800], [800, 700], [720, 700], [390, 844]]) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(200); await settled();
    for (const top of [0, 140, 260, 420]) {
      await recap.evaluate((element, y) => { element.scrollTop = y; }, top); await page.waitForTimeout(60);
      const seen = await recap.evaluate(element => {
        const box = selector => element.querySelector(selector).getBoundingClientRect(), header = box('.recap-top'), bar = box('.recap-toolbar'), dock = document.querySelector('[role=navigation][aria-label="Channel toolbar"]').getBoundingClientRect();
        const owner = y => [.05, .25, .5, .75, .95].map(x => document.elementFromPoint(bar.left + bar.width * x, y)?.closest('.recap-top,.recap-toolbar') ? '' : 'other').join('');
        const covered = [...element.querySelectorAll('.recap-film button,.recap-preview-active')].filter(item => { const r = item.getBoundingClientRect(); return r.left < dock.right && dock.left < r.right && r.top < dock.bottom - 1 && dock.top < r.bottom - 1; }).length;
        return { gap: bar.top - header.bottom, between: owner(header.bottom + 1), over: owner(bar.top + bar.height / 2), covered, wider: element.scrollWidth - element.clientWidth };
      });
      const at = `${width}x${height} scrolled ${top}`;
      if (top) { assert(seen.gap <= 0, `${at}: a gap of ${seen.gap}px under the header`); assert.equal(seen.between, '', `${at}: something shows under the header`); }
      assert.equal(seen.over, '', `${at}: something covers the tabs`); assert(seen.wider <= 1, `${at}: ${seen.wider}px wider than the window`);
      if (width > 760) assert.equal(seen.covered, 0, `${at}: the dock covers the card or its pages`);
    }
    await page.screenshot({ path: path.join(artifacts, `design-${width}.png`) });
  }
  await page.setViewportSize({ width: 1512, height: 860 });

  // The download holds every card and the caption.
  await choose(recap.getByRole('navigation', { name: 'Recap workspace', exact: true }), 'Share');
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), choose(recap, 'Download cards')]);
  const target = path.join(artifacts, 'social.zip'); await download.saveAs(target);
  assert.equal((await fs.readFile(target)).toString('latin1').split('PK\u0001\u0002').length - 1, CARDS.length + 1, 'six cards and a caption');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, artifacts, checks: ['older sets gain a third point and a Scriptures page', 'three style groups with their covers', 'backgrounds saved with the design', 'Scriptures page edited, removed and put back', 'tabs pinned without a gap, dock clear of the card and its pages', 'every card in the download'] }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  console.error(error); console.error(logs.slice(-2000)); console.error({ artifacts }); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) { const gone = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await Promise.race([gone, new Promise(resolve => setTimeout(resolve, 3000))]); }
}
