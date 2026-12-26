// A disposable station with synthetic private speech. No capture or output is started.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { skipNotesMigration } from './station-notes.mjs';
import { NotesStore } from '../dist/notes-store.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-notes-short-data-');
await skipNotesMigration(directory);
const artifacts = await testTempDir('lumen-notes-short-report-');
const port = await new Promise((resolve, reject) => {
  const probe = net.createServer(); probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); });
});
const base = `http://127.0.0.1:${port}`;
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server, browser, page, logs = '', phraseCount = 80;
const errors = [], outputActions = [], checks = [];
async function until(check, label, timeout = 15000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) {
    try { if (await check()) return; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 70));
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
function withNotes(action) {
  const notes = new NotesStore(path.join(directory, 'notes.db'));
  try { return action(notes); } finally { notes.close(); }
}

try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => { logs += data; }); server.stderr.on('data', data => { logs += data; });
  await until(async () => (await fetch(`${base}/api/studio`)).ok, 'disposable station starts');
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  context.setDefaultTimeout(12000);
  const request = context.request;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const fixture = {
    version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off' },
    channels: [{ id: 'notes', name: 'Notes', kind: 'notes', playlistId: 'notes-deck', defaultMode: 'manual' }],
    playlists: [{ id: 'notes-deck', name: 'Notes', items: [{ id: 'note', type: 'notes', title: 'Short window rehearsal', body: 'The published message remains unchanged.', layout: 'key-points' }] }],
    sources: [], destinations: [], routes: [], program: { programSourceId: null, previewSourceId: null },
  };
  const seeded = await request.put(`${base}/api/content`, { data: fixture }); assert.equal(seeded.status(), 200, await seeded.text());
  const content = async () => (await request.get(`${base}/api/content`)).json();
  const production = async () => (await request.get(`${base}/api/studio`)).json();
  const initialContent = await content(), initialProduction = await production();
  const message = 'Private writing stays available while the transcript follows new phrases.';
  withNotes(notes => {
    notes.get('notes', 'note', { title: 'Short window rehearsal', body: message, layout: 'key-points' });
    for (let index = 0; index < phraseCount; index++) notes.appendSegment('notes', 'note', 'short-fixture', index, `Private phrase ${index + 1}. These synthetic words fill the transcript while the operator reviews earlier teaching and prepares a message.`, false);
  });
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.method() === 'POST' && /\/(?:listening|engine\/start|recording\/start|command)$/.test(new URL(request.url()).pathname)) outputActions.push(request.url());
  });
  await page.goto(base);
  await page.getByRole('button',{name:'Open Notes',exact:true}).click();
  await page.getByRole('button',{name:/^Open workspace:/}).first().click();
  const dialog = page.getByRole('dialog', { name: 'Notes workspace', exact: true });
  await dialog.getByLabel('Notes draft text', { exact: true }).waitFor();
  await dialog.getByRole('group',{name:'Private transcript text',exact:true}).waitFor();
  const transcript = dialog.getByRole('group', { name: 'Private transcript text', exact: true });
  const phrases = transcript.getByRole('button');
  const latest = dialog.getByRole('button', { name: 'Jump to latest', exact: true });
  const atBottom = () => transcript.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop < 3);
  async function appendSpeech(text) {
    withNotes(notes => notes.append('notes', 'note', 'short-fixture', phraseCount, text, false));
    phraseCount++;
    await page.evaluate(() => {
      const shared = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shared-listening');
      shared.snapshot = { ...shared.snapshot, final: true, turn: shared.snapshot.turn + 1 };
    });
    await until(() => phrases.count().then(count => count === phraseCount), 'new private phrase fetched');
  }
  async function pauseAtStart() {
    await transcript.dispatchEvent('wheel', { deltaY: -900, bubbles: true, cancelable: true });
    await transcript.evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')); });
    await latest.waitFor();
  }

  for (const viewport of [{ width: 1280, height: 450 }, { width: 640, height: 450 }]) {
    await page.setViewportSize(viewport);
    await dialog.locator('.notes-workspace-dialog.workspace-dialog-short').waitFor();
    await transcript.scrollIntoViewIfNeeded();
    await until(() => transcript.evaluate(element => element.clientHeight >= 140 && element.clientHeight <= 260 && element.scrollHeight > element.clientHeight * 2), 'long transcript retains a bounded scroll area');
    await pauseAtStart();
    await latest.click(); await until(atBottom, 'Jump to latest scrolls to the final phrase');
    const lastIsInside = await phrases.last().evaluate(element => {
      const bounds = element.getBoundingClientRect(), frame = element.closest('.notes-transcript').getBoundingClientRect();
      return bounds.bottom <= frame.bottom + 2 && bounds.top >= frame.top - 2;
    });
    assert.equal(lastIsInside, true, 'The newest phrase is visible inside the transcript after Jump to latest');
    await appendSpeech(`New speech at ${viewport.width} pixels remains visible automatically.`);
    await until(atBottom, 'short-window transcript follows appended speech');
    await pauseAtStart();
    const held = await transcript.evaluate(element => element.scrollTop);
    await appendSpeech(`This new phrase at ${viewport.width} pixels must preserve the earlier review position.`);
    assert.ok(Math.abs(await transcript.evaluate(element => element.scrollTop) - held) < 2, 'New speech preserves the paused review position');
    await latest.click(); await until(atBottom, 'Jump to latest resumes following after a paused review');
    assert.equal(await dialog.getByLabel('Notes draft text', { exact: true }).inputValue(), message, 'Following never edits the private draft');
    await page.screenshot({ path: path.join(artifacts, `notes-transcript-${viewport.width}x${viewport.height}.png`) });
    checks.push(`${viewport.width}×${viewport.height}: bounded long transcript, latest jump, automatic follow and paused review`);
  }
  assert.deepEqual(await content(), initialContent, 'Transcript review never publishes or changes saved presentation data');
  assert.deepEqual(await production(), initialProduction, 'Transcript review preserves Studio and Program');
  assert.deepEqual(outputActions, []); assert.deepEqual(errors, []);
  await fs.writeFile(path.join(artifacts, 'report.json'), JSON.stringify({ passed: true, checks, errors, outputActions }, null, 2));
  console.log(JSON.stringify({ passed: true, checks, artifacts }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  console.error(error, logs.slice(-2500), 'Artifacts:', artifacts); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await exited;
  }
  await fs.rm(directory, { recursive: true, force: true });
}
