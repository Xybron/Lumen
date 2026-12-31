// A messy song of the library is cleaned with one button: the editor shows the result, Undo brings the old words
// back, and nothing is stored or sent before Save song.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = await testTempDir('lumen-song-cleanup-'), artifacts = await testTempDir('lumen-song-cleanup-report-');
const port = await new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.once('error', reject);
  listener.listen(0, '127.0.0.1', () => { const { port } = listener.address(); listener.close(() => resolve(port)); });
});
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base } });
let logs = '', browser, passed = false;
for (const pipe of [server.stdout, server.stderr]) pipe.on('data', chunk => { logs = (logs + chunk).slice(-5000); });
async function until(check, message) {
  for (const end = Date.now() + 15000; Date.now() < end;) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 70)); }
  throw new Error(`Timed out waiting for ${message}`);
}
const json = async response => { assert.ok(response.ok(), await response.text()); return response.json(); };

const verse = 'Morning comes over the river\nBoats go out on the tide\nSomebody opens a window\nLight is on every side';
const chorus = 'Sing with the whole of the city\nSing till the evening is near\nHands that were empty are open\nLook who is with us here';
const second = 'Evening comes over the river\nBoats come home on the tide\nSomebody lights a candle\nNobody stays outside';
const messy = [['Section 1', `1. ${verse}`], ['Section 2', `${chorus} (x2)`], ['Section 3', `2. ${second}`], ['Section 4', chorus], ['Chorus (continued 1)', `${chorus}\n[repeat]`]];
// Typed on a keyboard without ɔ and ɛ, with an echo, a call and "ooh" from a web page. Everyday words, no song.
const typed = [['', 'Wo y3 me d)fo (me d)fo)\nMe da wo ase, yeah'], ['', 'Come on, everybody\nW) ho y3 f3'], ['', 'Ooh ooh']];
const written = 'Wo yɛ me dɔfo\nMe da wo ase\n\nWɔ ho yɛ fɛ';
const parts = (rows, prefix = 'part') => rows.map(([label, text], i) => ({ id: `${prefix}${i + 1}`, label, text }));

try {
  await until(async () => (await fetch(`${base}/api/content`).catch(() => null))?.ok, 'temporary station startup');
  browser = await chromium.launch({ channel: 'chrome', executablePath: process.env.LUMEN_CHROME_PATH, headless: true });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } }), api = context.request, errors = [], commands = [];
  await json(await api.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
  await json(await api.put(`${base}/api/content`, { data: await withStationNotes(api, base, { version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off' },
    channels: [{ id: 'lyrics', name: 'Lyrics', kind: 'lyrics', playlistId: 'archive', defaultMode: 'manual' }], playlists: [{ id: 'archive', name: 'Slides', items: [] }] }) }));
  const songs = `${base}/api/worship/songs`, channel = `${base}/api/worship/channels/lyrics`;
  const add = async (title, sections, more = {}) => json(await api.post(songs, { data: { title, sections, ...more } }));
  const read = async id => json(await api.get(`${songs}/${id}`));
  const song = await add('River morning', parts(messy)), clean = await add('Quiet house', parts([['Verse 1', 'We are here\nWe are home'], ['Chorus', 'Open the door']]));
  await json(await api.post(`${channel}/command`, { data: { revision: (await json(await api.get(channel))).revision, command: { type: 'take', selection: { kind: 'lyrics', songId: song.id, sectionId: 'part4' } } } }));

  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.method() === 'POST' && request.url() === `${channel}/command`) commands.push(request.postDataJSON().command); });
  await page.goto(`${base}/#channels`);
  await page.getByRole('heading', { name: 'Find a song' }).waitFor();
  const panel = page.getByRole('region', { name: 'Selected song' }), tidy = panel.getByRole('button', { name: 'Clean up selected song', exact: true });
  const pick = async title => { await page.getByRole('option').filter({ hasText: title }).click(); await panel.getByRole('heading', { name: title, exact: true }).waitFor(); };
  const dialog = page.getByRole('dialog'), words = dialog.getByRole('textbox', { name: 'Lyrics', exact: true }), says = text => dialog.getByRole('status').filter({ hasText: text });
  const names = () => page.locator('.w-section-cue .w-row-heading b').allTextContents();

  await pick('Quiet house');
  assert.deepEqual(await names(), ['Verse 1', 'Chorus']);
  assert.equal(await tidy.count(), 0, 'A clean song has nothing to clean up');
  await pick('River morning');
  assert.deepEqual(await names(), [], 'A name that only counts is not in the list');
  assert.equal(await page.locator('.w-section-cue').count(), 5);
  await page.screenshot({ path: path.join(artifacts, 'messy.png') });

  // The editor opens with the result. Closing it leaves the song alone.
  const cleaned = [verse, chorus, second].join('\n\n'), before = messy.map(([label, text]) => `[${label}]\n${text.replace('[repeat]', '\\[repeat]')}`).join('\n\n');
  await tidy.click();
  await says('2 repeats and 4 marks like “x2” taken out').waitFor();
  assert.equal(await words.inputValue(), cleaned);
  await until(async () => (await dialog.locator('.song-navigation').innerText()).includes('Section 1 of 3'), 'three parts');
  await page.screenshot({ path: path.join(artifacts, 'cleaned.png') });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await read(song.id), song);

  // Undo brings everything back, with the same parts as before.
  await tidy.click();
  await dialog.getByRole('button', { name: 'Undo cleanup', exact: true }).click();
  await says('Original restored').waitFor();
  assert.equal(await words.inputValue(), before);
  await until(async () => (await dialog.locator('.song-navigation').innerText()).includes('of 5'), 'five parts again');
  await dialog.getByRole('button', { name: 'Save song', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual((await read(song.id)).sections, song.sections);

  // Saved, every part is there once. The chorus on screen was the later one: it is still marked, and Next goes on from it.
  await tidy.click();
  await says('taken out').waitFor();
  await dialog.getByRole('button', { name: 'Save song', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual((await read(song.id)).sections, [{ id: 'part1', label: '', text: verse }, { id: 'part4', label: '', text: chorus }, { id: 'part3', label: '', text: second }]);
  await until(async () => await page.locator('.w-section-cue').count() === 3 && await tidy.count() === 0, 'the clean song in the list');
  await until(async () => (await page.locator('.w-section-cue').nth(1).innerText()).includes('Live'), 'the chorus still marked as live');
  await page.screenshot({ path: path.join(artifacts, 'clean.png') });
  assert.deepEqual(commands, [], 'Cleaning up sends nothing');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await until(async () => (await json(await api.get(channel))).live.selection.sectionId === 'part3', 'the verse after the chorus');
  assert.deepEqual(commands.splice(0), [{ type: 'step', direction: 1 }]);

  // The pencil opens a messy song as it is, and a song cut line by line stays cut.
  const cut = await add('Line by line', [...verse.split('\n'), ...chorus.split('\n')].map((text, i) => ({ id: `${i < 4 ? 'one' : 'two'}--0000000${i}`, label: '', text: i === 7 ? `${text} x2` : text })));
  await page.reload();
  await pick('Line by line');
  await panel.getByRole('button', { name: 'Edit selected song', exact: true }).click();
  assert.equal(await words.inputValue(), `${verse}\n\n${chorus} x2`);
  assert.equal(await dialog.getByRole('button', { name: 'Undo cleanup', exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await tidy.click();
  await says('1 mark like “x2” taken out').waitFor();
  assert.equal(await dialog.getByLabel('New section at', { exact: true }).inputValue(), 'line');
  await dialog.getByRole('button', { name: 'Save song', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const lines = (await read(cut.id)).sections;
  assert.deepEqual(lines.map(({ text }) => text), [...verse.split('\n'), ...chorus.split('\n')]);
  assert.deepEqual(lines.slice(0, 7), cut.sections.slice(0, 7));
  // Twi gets its letters, in the title too, and nobody reads echoes and calls.
  const twi = await add('Y3 d)', parts(typed)), search = page.getByRole('combobox', { name: 'Search songs' }), name = dialog.getByLabel('Song title', { exact: true });
  await page.reload();
  await pick('Y3 d)');
  await tidy.click();
  await says('4 ad-libs taken out · 8 words now with ɔ and ɛ').waitFor();
  assert.deepEqual([await name.inputValue(), await words.inputValue()], ['Yɛ dɔ', written]);
  await page.screenshot({ path: path.join(artifacts, 'letters.png') });
  await dialog.getByRole('button', { name: 'Undo cleanup', exact: true }).click();
  await says('Original restored').waitFor();
  assert.deepEqual([await name.inputValue(), await words.inputValue()], ['Y3 d)', typed.map(([, text]) => text).join('\n\n')]);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await read(twi.id), twi);
  // A title changed by hand is the operator's, whatever Undo does with the words.
  await tidy.click();
  await name.fill('Yɛ dɔ wo');
  await dialog.getByRole('button', { name: 'Undo cleanup', exact: true }).click();
  assert.equal(await name.inputValue(), 'Yɛ dɔ wo');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await tidy.click();
  await says('taken out').waitFor();
  await dialog.getByRole('button', { name: 'Save song', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const saved = await read(twi.id);
  assert.deepEqual([saved.title, saved.sections.map(({ text }) => text).join('\n\n')], ['Yɛ dɔ', written]);
  await panel.getByRole('heading', { name: 'Yɛ dɔ', exact: true }).waitFor();
  await until(async () => await tidy.count() === 0, 'nothing left to clean');
  // Found as people type it, and in its place in the list.
  for (const query of ['ye do', 'y3 d)', 'wo ho ye fe']) {
    await search.fill(query);
    await until(async () => (await page.getByRole('option').allInnerTexts())[0]?.includes('Yɛ dɔ'), `"${query}" finds it`);
  }
  await search.fill('');
  await page.screenshot({ path: path.join(artifacts, 'letters-saved.png') });
  assert.deepEqual(await read(clean.id), clean, 'No other song changes');
  assert.deepEqual(commands, [], 'Cleaning up sends nothing');
  assert.deepEqual(errors, []);
  console.log('Passed: cleaning up a song of the library, what is taken out, Undo, cancel, save, songs line by line, ɔ and ɛ, ad-libs, the title, and nothing sent.\nScreenshots:', artifacts);
  passed = true;
} catch (error) {
  console.error(error, logs, 'Station fixture:', directory, artifacts);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) { const exited = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await exited; }
  if (passed) await fs.rm(directory, { recursive: true, force: true });
}
