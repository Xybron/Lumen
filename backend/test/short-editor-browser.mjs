// The Shorts editor on an isolated station with a generated recording, a
// seeded transcript and one suggested short: edit by text, pause removal,
// a verse card from the speech, undo, and export into a folder with the
// post text beside the video. No AI, capture devices or running Lumen are used.
// Run after the integrated build: node backend/test/short-editor-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import ffmpeg from 'ffmpeg-static';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-shorts-');
const port = Number(process.env.LUMEN_SHORTS_TEST_PORT ?? 3477), base = `http://127.0.0.1:${port}`;
const recordingId = 'rec_shorts_fixture', shortId = `short_${randomUUID()}`;
const errors = [], checks = [], saved = new Map();
let browser, server, page, logs = '';
console.log(JSON.stringify({ phase: 'starting', directory, port }));
await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(port, '127.0.0.1', () => probe.close(resolve)); });

async function until(fn, label, timeout = 20000) {
  const started = Date.now(); let last;
  while (Date.now() - started < timeout) {
    try { const value = await fn(); if (value) return value; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] }), diagnostics = [];
    child.stderr.on('data', data => diagnostics.push(data));
    child.once('error', reject); child.once('close', code => code === 0 ? resolve() : reject(new Error(Buffer.concat(diagnostics).toString())));
  });
}
async function stopServer() {
  const child = server; if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => { child.once('exit', resolve); child.kill('SIGTERM'); setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 6500).unref(); });
}
async function json(response, expected = 200) { assert.equal(response.status(), expected, await response.text()); return response.json(); }

// Speech of 300 ms words, 100 ms apart unless a longer gap is given: a long pause, a quoted verse, a filler and a stumble.
const words = (() => {
  let at = 0;
  const say = (text, gap = 100) => text.split(' ').map((word, index) => { at += index === 0 ? gap : 100; const value = { text: word, startMs: at, endMs: at + 300 }; at += 300; return value; });
  return [
    ...say('Good morning church.', 200),
    ...say('Learn to give thanks for the little things.', 900),
    ...say('He said, bless the Lord, oh my soul, and forget not all his benefits.', 1700),
    ...say('um And I I know his mercy endures forever.', 250),
    ...say('Praise him today.', 250),
    ...say('Amen and amen.', 2500),
  ];
})();
const at = text => words.find(word => word.text === text);
const rangeStart = at('Learn').startMs - 200, rangeEnd = at('today.').endMs + 400;
const short = { title: 'Thank God for little things', caption: 'Learn to give thanks for every blessing.', hashtags: ['faith', 'gratitude'] };
const draftOf = async request => (await json(await request.get(`${base}/api/clips`))).drafts.find(draft => draft.short?.candidateId === shortId);
const mainLength = draft => Math.max(...draft.timeline.tracks[0].items.map(item => item.startMs + item.durationMs));

try {
  // The recording, its transcript, and one short suggested from it.
  const recordingDir = path.join(directory, 'recordings', recordingId);
  await fs.mkdir(recordingDir, { recursive: true });
  const durationMs = Math.ceil((words.at(-1).endMs + 1500) / 1000) * 1000;
  await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2a4a6a:s=640x360:r=24', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
    '-t', String(durationMs / 1000), '-threads', '2', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '200k', '-c:a', 'libopus', path.join(recordingDir, 'recording.webm')]);
  const bytes = (await fs.stat(path.join(recordingDir, 'recording.webm'))).size;
  await fs.writeFile(path.join(recordingDir, 'recording.json'), JSON.stringify({ id: recordingId, name: 'Thanksgiving service', status: 'complete', createdAt: '2026-12-16T08:44:17.000Z', durationMs, bytes, nextChunk: 1 }));
  const transcripts = path.join(directory, 'clips', 'transcripts'), createdAt = '2026-12-16T12:00:00.000Z', model = 'ggml-large-v3-turbo-q5_0.bin';
  await fs.mkdir(transcripts, { recursive: true });
  await fs.writeFile(path.join(transcripts, `${recordingId}.json`), JSON.stringify({ recordingId, language: 'en', model, revision: 2, createdAt, durationMs, words }));
  await fs.writeFile(path.join(transcripts, 'status.json'), JSON.stringify({ [recordingId]: { recordingId, status: 'complete', progress: 1, wordCount: words.length, updatedAt: createdAt, model, transcribedAt: createdAt, revision: 2 } }));
  await fs.mkdir(path.join(directory, 'clips', 'shorts'), { recursive: true });
  await fs.writeFile(path.join(directory, 'clips', 'shorts', `${recordingId}.json`), JSON.stringify({ recordingId, createdAt, method: 'ai', model: 'fixture', candidates: [{
    id: shortId, kind: 'moment', title: short.title, hook: 'Thank God for the little things', caption: short.caption, hashtags: short.hashtags.map(tag => `#${tag}`),
    score: 90, reason: 'A clear call to gratitude.', ranges: [{ startMs: rangeStart, endMs: rangeEnd }], excerpt: 'Learn to give thanks for the little things.', durationMs: rangeEnd - rangeStart,
  }] }));

  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', chunk => { logs += chunk; }); server.stderr.on('data', chunk => { logs += chunk; });
  await until(async () => (await fetch(`${base}/api/studio`, { signal: AbortSignal.timeout(1500) })).ok, 'disposable station starts', 30000);

  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const admin = await browser.newContext(), editor = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await json(await admin.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
  await json(await admin.request.post(`${base}/api/users`, { data: { username: 'shortseditor', displayName: 'Content team', password: 'test-editor-password' } }));
  await json(await editor.request.post(`${base}/api/auth/login`, { data: { username: 'shortseditor', password: 'test-editor-password' } }));

  // The station finds the verse once its Bible is ready.
  const scripture = await until(async () => { const value = await json(await editor.request.get(`${base}/api/clips/recordings/${recordingId}/scripture`)); return value.version ? value : null; }, 'the station searches the speech for scripture', 60000);
  assert.deepEqual(scripture.quotes.map(quote => [quote.reference, quote.version, quote.text]), [['Psalms 103:2', 'KJV', 'Bless the LORD, O my soul, and forget not all his benefits.']]);
  assert.equal(scripture.quotes[0].startMs, at('bless').startMs);
  checks.push('The station finds a paraphrased verse in the speech, from where it starts being quoted');

  // A folder to export into: files are reported back, the post text whole.
  await editor.exposeBinding('__folderSave', (_source, file) => { saved.set(file.name, file); });
  await editor.addInitScript(() => {
    const files = new Map();
    const notFound = () => new DOMException('No such file.', 'NotFoundError');
    const handle = name => ({
      kind: 'file', name,
      getFile: async () => new File(files.get(name) ?? [], name),
      createWritable: async () => {
        const parts = [];
        return {
          async write(value) { parts.push(value instanceof Uint8Array ? value : new Uint8Array(await value.arrayBuffer())); },
          async close() {
            files.set(name, parts);
            const size = parts.reduce((sum, part) => sum + part.byteLength, 0), head = Array.from((parts[0] ?? new Uint8Array()).slice(0, 12));
            await window.__folderSave({ name, size, head, text: name.endsWith('.txt') ? new TextDecoder().decode(new Uint8Array(parts.flatMap(part => Array.from(part)))) : null });
          },
          async abort() {},
        };
      },
    });
    const folder = { kind: 'directory', name: 'Shorts', getFileHandle: async (name, options) => { if (!files.has(name) && !options?.create) throw notFound(); if (!files.has(name)) files.set(name, []); return handle(name); },
      queryPermission: async () => 'granted', requestPermission: async () => 'granted' };
    Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, writable: true, value: async () => folder });
  });
  page = await editor.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => { errors.push(`Unexpected native ${dialog.type()}`); await dialog.dismiss(); });

  // Opening the suggestion makes its short.
  await page.goto(`${base}/recordings/${recordingId}/shorts/${shortId}`);
  await page.getByTestId('short-editor').waitFor();
  await page.locator('.transcript-word', { hasText: 'Learn' }).first().waitFor({ timeout: 60000 });
  const made = await until(() => draftOf(editor.request), 'the short is made', 60000);
  const length = mainLength(made);
  assert.ok(Math.abs(length - (at('today.').endMs - at('Learn').startMs)) < 1500, `the short plays its passage (${length} ms)`);
  checks.push('Opening a suggested short makes it, with its passage on the main track');

  // Suggestions: the verse quoted, and the long pause.
  const suggestions = page.getByRole('region', { name: 'Suggestions' });
  await suggestions.getByText('Psalms 103:2', { exact: true }).waitFor();
  await suggestions.getByText('1 long pause', { exact: true }).waitFor();
  await page.getByRole('group', { name: 'Verse cards' }).getByRole('button', { name: 'Add Psalms 103:2' }).waitFor();
  checks.push('The verse and the long pause are offered as suggestions, and the verse on the seek bar');

  // Edit by text: choose words in the passage, cut them with Delete, put them back.
  const word = text => page.locator('.transcript-word', { hasText: new RegExp(`^${text.replace('.', '\\.')}$`) }).first();
  await word('know').click(); await word('endures').click({ modifiers: ['Shift'] });
  await page.getByText(/^4 words · 1\.\d s$/).waitFor();
  await page.keyboard.press('Delete');
  await until(async () => (await word('mercy').getAttribute('class')).includes('cut'), 'the chosen words show struck through');
  const cut = await until(async () => { const draft = await draftOf(editor.request); return draft && mainLength(draft) < length - 1000 ? draft : null; }, 'the cut is saved');
  assert.equal(cut.timeline.tracks[0].items.length, 2, 'the passage is cut in two around the words taken out');
  assert.equal(cut.timeline.tracks[0].items[1].inMs >= at('endures').endMs, true, 'the rest plays from after the words taken out');
  // Struck words stay in the transcript: choosing them again offers to put them back.
  await word('know').click(); await word('endures').click({ modifiers: ['Shift'] });
  await page.getByText('4 words · cut', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await until(async () => { const draft = await draftOf(editor.request); return draft && mainLength(draft) === length && draft.timeline.tracks[0].items.length === 1 ? draft : null; }, 'putting the words back restores the passage whole');
  checks.push('Words chosen in the transcript are cut with Delete and put back with Restore');

  // The long pause comes out in one click.
  await page.keyboard.press('Escape');
  await suggestions.getByRole('button', { name: 'Remove 1 long pause' }).click();
  await page.getByText(/^Removed 1 pause · 1\.\d s shorter$/).waitFor();
  const paused = await until(async () => { const draft = await draftOf(editor.request); return draft && mainLength(draft) < length - 1000 ? draft : null; }, 'the pause removal is saved');
  assert.equal(paused.timeline.tracks[0].items.length, 2);
  await page.getByRole('button', { name: /^Put back the 1\.\ds pause$/ }).waitFor();
  checks.push('The long pause is removed in one click and can be put back from the transcript');

  // A verse card from the speech, shown where it is quoted, selected and removable.
  await suggestions.getByRole('button', { name: 'Add Psalms 103:2' }).click();
  const inspector = page.getByRole('complementary', { name: 'Properties' });
  await inspector.getByRole('heading', { name: 'Scripture', exact: true }).waitFor();
  await inspector.getByText('Bless the LORD, O my soul, and forget not all his benefits.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Verse card, Psalms 103:2' }).waitFor();
  await page.getByRole('group', { name: 'Verse cards' }).getByRole('button', { name: 'Psalms 103:2', pressed: true }).waitFor();
  const card = async () => (await draftOf(editor.request))?.timeline.tracks.flatMap(track => track.items).find(item => item.label);
  const added = await until(card, 'the verse card is saved');
  assert.deepEqual([added.text, added.label, added.font], ['Bless the LORD, O my soul, and forget not all his benefits.', { text: 'Psalms 103:2 · KJV', color: '#ddfb73' }, 'serif']);
  assert.equal(await suggestions.getByText('Psalms 103:2', { exact: true }).count(), 0, 'an added verse is no longer suggested');
  await page.keyboard.press('ControlOrMeta+z');
  await until(async () => !(await card()), 'undo takes the card off');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await until(card, 'redo puts it back');
  await page.getByRole('group', { name: 'Verse cards' }).getByRole('button', { name: 'Psalms 103:2' }).click();
  await page.keyboard.press('Delete');
  await until(async () => !(await card()), 'Delete takes the selected card off');
  await page.getByRole('group', { name: 'Verse cards' }).getByRole('button', { name: 'Add Psalms 103:2' }).click();
  await until(card, 'the card can be added again from the seek bar');
  checks.push('A verse card is added from a suggestion or the seek bar, shown on the picture, undone, redone and deleted');

  // Export into a folder: the video, and its post text beside it under the same name.
  await page.getByTestId('short-export').click();
  await page.getByTestId('shorts-export-start').click();
  await until(() => saved.has(`${short.title}.mp4`) && saved.has(`${short.title}.txt`), 'the short and its post text are saved in the folder', 240000);
  const video = saved.get(`${short.title}.mp4`), post = saved.get(`${short.title}.txt`);
  assert.equal(Buffer.from(video.head.slice(4, 8)).toString('latin1'), 'ftyp', 'the video is an MP4');
  assert.ok(video.size > 50_000, `the video has picture (${video.size} bytes)`);
  assert.equal(post.text, `${short.title}\n\n${short.caption}\n\n#faith #gratitude\n`);
  await page.getByText('Saved to Shorts', { exact: false }).waitFor({ timeout: 30000 });
  checks.push('Export saves the short into the chosen folder with its title, caption and hashtags in a text file beside it');

  assert.deepEqual(errors, [], 'No uncaught browser errors or native browser dialogs');
  console.log(JSON.stringify({ ok: true, checks }, null, 2));
  await browser.close(); browser = null; await stopServer();
  await fs.rm(directory, { recursive: true, force: true });
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(directory, 'short-editor-failure.png'), fullPage: true }).catch(() => {});
  console.error(JSON.stringify({ ok: false, directory, error: error.stack ?? error.message, browserErrors: errors, checks, logs: logs.slice(-6000) }, null, 2)); process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {}); await stopServer();
}
