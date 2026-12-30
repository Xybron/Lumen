// Typing in the Scripture search while Lumen listens. The microphone, the
// recognition and the suggestions go on, what was typed and prepared stays, and
// nothing goes live that would not without typing. A generated tone and a
// scripted worker stand in for speech.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = await testTempDir('lumen-listening-typing-');
const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`;
let server, browser, page, logs = '';
const checks = [], errors = [], results = [], commands = [];
async function until(fn, label, timeout = 15000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}

try {
  const models = path.join(dir, 'ai', 'models'), worker = path.join(dir, 'fake-whisper.cjs'), responseFile = path.join(dir, 'worker-response.json'), calls = path.join(dir, 'worker-calls');
  await fs.mkdir(models, { recursive: true });
  await fs.writeFile(path.join(models, 'ggml-base.en.bin'), 'Temporary test placeholder, not a speech model.');
  await fs.writeFile(responseFile, JSON.stringify({ text: '' })); await fs.writeFile(calls, '');
  await fs.writeFile(worker, `#!${process.execPath}
const http=require('node:http'),fs=require('node:fs');
const args=process.argv.slice(2),port=Number(args[args.indexOf('--port')+1]);
const server=http.createServer(async(req,res)=>{
  res.setHeader('content-type','application/json');
  if(req.url==='/health'){res.end('{"status":"ok"}');return;}
  for await(const chunk of req)void chunk;
  fs.appendFileSync(${JSON.stringify(calls)},'.');
  let text='';try{text=JSON.parse(fs.readFileSync(${JSON.stringify(responseFile)},'utf8')).text;}catch{}
  res.end(JSON.stringify({text,segments:[{text,avg_logprob:-.2,no_speech_prob:.01}]}));
});server.listen(port,'127.0.0.1');process.on('SIGTERM',()=>server.close(()=>process.exit()));
`, { mode: 0o700 });
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: dir, LUMEN_RENDERER_URL: base, LUMEN_WHISPER_SERVER: worker, LUMEN_WHISPER_MODEL: '' } });
  server.stdout.on('data', value => { logs += value; }); server.stderr.on('data', value => { logs += value; });
  await until(async () => (await fetch(`${base}/api/studio`, { signal: AbortSignal.timeout(1500) })).ok, 'isolated station startup', 30000);
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1000, height: 660 } }), request = context.request;
  await context.addInitScript(() => {
    localStorage.setItem('lumen.listening-input.v1', JSON.stringify({ deviceId: 'synthetic', label: 'Synthetic preaching feed', processing: 'mixer' }));
    const media = navigator.mediaDevices, tracks = [], query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = descriptor => descriptor.name === 'microphone' ? Promise.resolve(Object.assign(new EventTarget(), { state: 'granted' })) : query(descriptor);
    Object.defineProperty(media, 'enumerateDevices', { value: async () => [{ deviceId: 'synthetic', groupId: 'synthetic', kind: 'audioinput', label: 'Synthetic preaching feed' }] });
    Object.defineProperty(media, 'getUserMedia', { value: async () => {
      const audio = new AudioContext(), tone = audio.createOscillator(), gain = audio.createGain(), output = audio.createMediaStreamDestination();
      tone.frequency.value = 173; gain.gain.value = .15; tone.connect(gain).connect(output); tone.start(); await audio.resume();
      const track = output.stream.getAudioTracks()[0]; Object.defineProperty(track, 'label', { value: 'Synthetic preaching feed' });
      track.getSettings = () => ({ deviceId: 'synthetic', channelCount: 1, sampleRate: audio.sampleRate }); tracks.push(track); return output.stream;
    } });
    window.__liveMicrophones = () => tracks.filter(track => track.readyState === 'live').length;
  });
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const saved = await request.put(`${base}/api/content`, { data: await withStationNotes(request, base, { version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off' },
    channels: [{ id: 'scripture', name: 'Scripture', kind: 'scripture', playlistId: 'scripture_list', defaultMode: 'manual' }], playlists: [{ id: 'scripture_list', name: 'Scripture', items: [] }] }) });
  assert.equal(saved.status(), 200, await saved.text());
  const verse = (book, chapter, number, text) => ({ book, chapter, verse: number, text });
  const words = ['quiet valley', 'distant mountains', 'eastern gate', 'gentle rain', 'golden grain', 'shaded garden'];
  const imported = await request.post(`${base}/api/worship/versions/import`, { data: { version: { id: 'TEST', name: 'Disposable typing fixture', language: 'en', attribution: 'Synthetic test text, not an edition of Scripture.' },
    verses: [...Array.from({ length: 18 }, (_, i) => verse(43, 3, i + 1, `Sentence ${i + 1} about a ${words[i % 6]} beside the river.`)), ...Array.from({ length: 30 }, (_, i) => verse(45, 8, i + 1, `Line ${i + 1} about a ${words[(i + 2) % 6]} at sunrise.`)), ...Array.from({ length: 6 }, (_, i) => verse(19, 23, i + 1, `Part ${i + 1} about a ${words[(i + 4) % 6]} in the evening.`))] } });
  assert.equal(imported.status(), 200, await imported.text());
  const workspace = async () => (await request.get(`${base}/api/worship/channels/scripture`)).json();
  const command = async value => { const answer = await request.post(`${base}/api/worship/channels/scripture/command`, { data: { revision: (await workspace()).revision, command: value } }); assert.equal(answer.status(), 200, await answer.text()); };
  await command({ type: 'version', versionId: 'TEST' }); await command({ type: 'take', selection: { kind: 'scripture', versionId: 'TEST', book: 43, chapter: 3, verse: 1 } });
  const liveBefore = await workspace();

  page = await context.newPage(); page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', req => { if (/\/(command|commands)$/.test(new URL(req.url()).pathname)) commands.push(req.postData()); });
  page.on('response', async response => { if (new URL(response.url()).pathname.endsWith('/listening/audio') && response.ok()) results.push(await response.json().catch(() => ({}))); });
  await page.goto(`${base}/#channels`);
  await page.getByRole('button', { name: 'Open Scripture', exact: true }).first().click();
  const search = page.getByLabel('Search scripture', { exact: true }), prepared = page.getByTestId('prepared-cue'), matches = page.getByTestId('live-scripture-match'), strip = page.getByTestId('listening-strip');
  await search.waitFor();
  const setSpeech = async text => { await fs.writeFile(`${responseFile}.tmp`, JSON.stringify({ text })); await fs.rename(`${responseFile}.tmp`, responseFile); };
  const heard = async (text, label) => { const from = results.length; await setSpeech(text); return until(() => results.slice(from).find(item => item.transcript === text), `heard: ${label}`); };
  const said = async () => (await fs.readFile(calls, 'utf8')).length;
  const matched = reference => until(() => matches.filter({ hasText: reference }).first().isVisible(), `${reference} is offered`);

  await page.getByRole('button', { name: 'Open listening controls', exact: true }).click();
  await page.getByLabel('Listening mode', { exact: true }).selectOption('assisted');
  await page.getByRole('button', { name: 'Start listening', exact: true }).click();
  await page.getByRole('button', { name: /^(Unlink channel|Stop listening)$/ }).waitFor({ timeout: 30000 });
  await page.keyboard.press('Escape');
  await heard('John chapter three verse sixteen', 'the first reference'); await matched('John 3:16');
  await until(() => prepared.innerText().then(text => text.includes('John 3:16')), 'with an empty search, what is heard is prepared');
  checks.push('With an empty search, a heard passage is prepared as before');

  // The operator starts typing, faster than Lumen hears the next reference.
  await search.click(); await search.fill('ps23');
  await until(() => page.locator('.w-verse-result').count().then(count => count === 6), 'typed results');
  const spoken = await said();
  await until(async () => await said() >= spoken + 2, 'recognition goes on with text in the field');
  assert.equal(await page.evaluate(() => window.__liveMicrophones()), 1, 'The microphone stays open while someone types');
  await strip.waitFor(); await until(() => strip.innerText().then(text => text.includes('John chapter three verse sixteen')), 'the heard words stay in sight');
  const stripBox = await strip.boundingBox(), results0 = await page.locator('.w-results').boundingBox();
  await heard('Romans chapter eight verse twenty eight', 'a new reference while typing'); await matched('Romans 8:28');
  assert.equal(await search.inputValue(), 'ps23', 'A heard passage never changes what was typed');
  assert.equal(await search.evaluate(input => document.activeElement === input), true, 'The field keeps the keyboard');
  assert.deepEqual(await strip.boundingBox(), stripBox, 'New suggestions never change the strip’s size');
  assert.deepEqual(await page.locator('.w-results').boundingBox(), results0, 'The results below never move');
  await page.screenshot({ path: path.join(dir, 'typing.png') });
  checks.push('While typing, the microphone and recognition go on, and the heard words and new suggestions stay in sight without moving anything');

  // What typing found stays in Prepared until it is sent or the field is cleared.
  await search.press('Enter'); await until(() => prepared.innerText().then(text => text.includes('Psalms 23:1')), 'the typed passage is prepared');
  await heard('John chapter three verse seventeen', 'another reference after Enter'); await matched('John 3:17');
  const offered = results.length; await until(() => results.length >= offered + 1, 'one more recognised window');
  assert.ok((await prepared.innerText()).includes('Psalms 23:1'), 'A heard passage never takes the place of the typed one just before Send live');
  await page.locator('.w-verse-result').nth(3).click(); await until(() => prepared.innerText().then(text => text.includes('Psalms 23:4')), 'a clicked result is prepared');
  await heard('John chapter three verse eighteen', 'a reference after a click'); await matched('John 3:18');
  assert.ok((await prepared.innerText()).includes('Psalms 23:4'), 'Nor the place of a clicked result');
  checks.push('A passage found by typing stays in Prepared, whatever is heard next');

  // A chapter on its own is offered, never typed over their words.
  await page.locator('.w-verse-result').first().focus(); await heard('Romans chapter eight', 'a chapter without a verse');
  await strip.getByRole('button', { name: 'Open Romans 8', exact: true }).waitFor();
  assert.equal(await search.inputValue(), 'ps23', 'A heard chapter never replaces typed words, even when the field has no focus');
  await strip.getByRole('button', { name: 'Open Romans 8', exact: true }).click();
  await until(() => page.locator('.w-verse-result').count().then(count => count === 30), 'the offered chapter opens on request');
  checks.push('A chapter heard without a verse is offered beside typed words, and opens when chosen');

  // One click takes a suggestion; clearing the field hands Prepared back to listening.
  await heard('John chapter three verse sixteen', 'back to John'); await matched('John 3:16');
  await strip.getByRole('button', { name: 'John 3:16', exact: true }).click(); await until(() => prepared.innerText().then(text => text.includes('John 3:16')), 'a suggestion is prepared by one click');
  await search.fill('ps23'); await until(() => page.locator('.w-verse-result').count().then(count => count === 6), 'typed again'); await search.press('Enter');
  await until(() => prepared.innerText().then(text => text.includes('Psalms 23:1')), 'typed passage again'); await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await heard('Romans chapter eight verse twenty eight', 'after clearing'); await until(() => prepared.innerText().then(text => text.includes('Romans 8:28')), 'with the field cleared, what is heard is prepared again');
  await page.getByRole('button', { name: /^Pinned/ }).click(); await strip.waitFor(); await matched('Romans 8:28');
  checks.push('Suggestions are one click away, clearing the field returns to following along, and the Pinned list shows them too');

  const liveAfter = await workspace();
  assert.deepEqual(liveAfter.live, liveBefore.live, 'Nothing went live while typing'); assert.equal(liveAfter.revision, liveBefore.revision); assert.deepEqual(commands, [], 'No page sent a live command');
  checks.push('Nothing went live');
  await page.screenshot({ path: path.join(dir, 'pinned.png') });

  // Auto publish sends what it hears, as it always did, whoever types. It never touches their words or their passage.
  const liveNow = async () => (await workspace()).live.title;
  await page.getByRole('button', { name: 'Open listening controls', exact: true }).click();
  await page.getByRole('button', { name: /^(Unlink channel|Stop listening)$/ }).click();
  await page.getByLabel('Listening mode', { exact: true }).selectOption('automatic');
  await page.getByRole('button', { name: 'Start listening', exact: true }).click();
  await page.getByRole('dialog', { name: 'Enable Auto publish?', exact: true }).getByRole('button', { name: 'Enable Auto publish', exact: true }).click();
  await page.getByRole('button', { name: /^(Unlink channel|Stop listening)$/ }).waitFor({ timeout: 30000 });
  await page.keyboard.press('Escape');
  await page.getByRole('group', { name: 'Passage lists', exact: true }).getByRole('button', { name: 'Search', exact: true }).click();
  await search.fill('ps23'); await until(() => page.locator('.w-verse-result').count().then(count => count === 6), 'typed under Auto publish'); await search.press('Enter');
  await until(() => prepared.innerText().then(text => text.includes('Psalms 23:1')), 'the typed passage is prepared under Auto publish');
  await heard('John chapter three verse eighteen', 'a reference under Auto publish'); await until(async () => await liveNow() === 'John 3:18', 'Auto publish sends it live');
  assert.equal(await search.inputValue(), 'ps23'); assert.ok((await prepared.innerText()).includes('Psalms 23:1'), 'The typed passage waits in Prepared');
  await search.press('ControlOrMeta+Enter'); await until(async () => await liveNow() === 'Psalms 23:1', 'the operator sends their own');
  await heard('Romans chapter eight verse twenty eight', 'after sending by hand'); await matched('Romans 8:28');
  assert.equal(await liveNow(), 'Psalms 23:1', 'After sending by hand, nothing heard goes live by itself'); assert.equal(await page.evaluate(() => window.__liveMicrophones()), 1, 'Listening goes on');
  assert.equal(commands.length, 1); assert.deepEqual(errors, []);
  checks.push('Auto publish sends what it hears while someone types and leaves their passage alone; sending by hand turns it off, and listening goes on');
  console.log(JSON.stringify({ passed: true, checks, windows: results.length, artifacts: dir }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {});
  console.error(error); console.error(JSON.stringify(results.slice(-3).map(({ transcript, decision, suggestions }) => ({ transcript, decision, suggestions: suggestions?.length })))); console.error(logs.slice(-3000)); console.error(`Checks: ${checks.join(' | ')}\nArtifacts: ${dir}`); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server && server.exitCode === null && !server.signalCode) { const exited = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await exited; }
}
