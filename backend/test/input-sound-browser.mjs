// Which microphone a recording really gets: pretend devices that behave like
// Chrome's, the real dialogs, engine and recorder. Every pretend microphone plays
// its own tone, so the finished file shows which one was heard. No physical camera,
// microphone or existing station data is used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import { chromium } from 'playwright-core';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(import.meta.dirname, '../..'), dir = await testTempDir('lumen-input-sound-'), artifacts = await testTempDir('lumen-input-sound-report-');
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); }), base = `http://127.0.0.1:${port}`;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|OPENAI_|ASSEMBLYAI_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server, browser, page, logs = '';
const errors = [], checks = [], sent = [];
async function until(fn, label, timeout = 20000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) {
    try { const result = await fn(); if (result) return result; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}

/** Like Chrome on a real computer: "default" stands for the system microphone,
 * names end with the USB code, and a mixer with two sounds shares a group with
 * neither its picture nor each other. */
async function installDevices(page) {
  await page.addInitScript(() => {
    const all = {
      'desk-mic': { kind: 'audioinput', label: 'Desk Computer Microphone (Built-in)', tone: 220 },
      'phone-mic': { kind: 'audioinput', label: 'Studio Phone Microphone', tone: 330 },
      'mixer-chat': { kind: 'audioinput', label: 'Stage Mixer Chat (1a2b:0082)', tone: 550 },
      'mixer-main': { kind: 'audioinput', label: 'Stage Mixer Stereo (1a2b:0082)', tone: 880 },
      'desk-cam': { kind: 'videoinput', label: 'Desk Computer Camera (0000:0001)' },
      'mixer-cam': { kind: 'videoinput', label: 'Stage Mixer (1a2b:0082)' },
      'silent-cam': { kind: 'videoinput', label: 'Virtual Camera' },
    };
    const media = navigator.mediaDevices, live = [], calls = [], present = new Set(Object.keys(all));
    let system = 'desk-mic', permitted = false, listsDefault = true, audioContext;
    const changed = () => media.dispatchEvent(new Event('devicechange'));
    window.__inputs = {
      calls, live: () => live.filter(item => item.track.readyState === 'live').map(item => item.id).sort(),
      prefer(id) { system = id; changed(); },
      hideDefault() { listsDefault = false; changed(); },
      unplug(...ids) {
        for (const id of ids) {
          present.delete(id);
          for (const item of live) if (item.id === id && item.track.readyState === 'live') { item.track.stop(); item.track.dispatchEvent(new Event('ended')); }
        }
        changed();
      },
    };
    const own = (track, id, opened) => {
      const clone = track.clone.bind(track), settings = track.getSettings.bind(track), apply = track.applyConstraints.bind(track);
      track.getSettings = () => ({ ...settings(), deviceId: opened, groupId: id });
      track.applyConstraints = async ({ deviceId, ...rest } = {}) => {
        if (deviceId?.exact && deviceId.exact !== opened) throw new DOMException('Unavailable', 'OverconstrainedError');
        await apply(rest);
      };
      track.clone = () => own(clone(), id, opened);
      Object.defineProperty(track, 'label', { value: opened === 'default' ? `Default - ${all[id].label}` : all[id].label });
      live.push({ track, id }); return track;
    };
    const pick = (setting, kind) => {
      const wanted = typeof setting === 'object' ? setting.deviceId?.exact ?? setting.deviceId : undefined;
      if (kind === 'audioinput' && (!wanted || wanted === 'default')) return [system, listsDefault ? 'default' : system];
      const id = wanted ?? Object.keys(all).find(key => present.has(key) && all[key].kind === kind);
      if (!present.has(id) || all[id].kind !== kind) throw new DOMException('Unavailable', 'OverconstrainedError');
      return [id, id];
    };
    Object.defineProperty(media, 'enumerateDevices', { value: async () => {
      const entry = (deviceId, id, label) => ({ kind: all[id].kind, deviceId: permitted ? deviceId : '', groupId: permitted ? id : '', label: permitted ? label : '', toJSON() { return this; } });
      return [...(listsDefault ? [entry('default', system, `Default - ${all[system].label}`)] : []), ...Object.keys(all).filter(id => present.has(id)).map(id => entry(id, id, all[id].label))];
    } });
    Object.defineProperty(media, 'getUserMedia', { value: async constraints => {
      calls.push(JSON.parse(JSON.stringify(constraints)));
      const video = constraints.video && pick(constraints.video, 'videoinput'), audio = constraints.audio && pick(constraints.audio, 'audioinput'), stream = new MediaStream();
      permitted = true;
      if (video) {
        const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), ctx = canvas.getContext('2d'); let tick = 0;
        const paint = () => { ctx.fillStyle = '#1c7a4c'; ctx.fillRect(0, 0, 640, 360); ctx.fillStyle = '#f4f4f4'; ctx.fillRect(tick++ % 600, 160, 40, 40); };
        paint(); setInterval(paint, 40); stream.addTrack(own(canvas.captureStream(25).getVideoTracks()[0], ...video));
      }
      if (audio) {
        audioContext ??= new AudioContext(); await audioContext.resume();
        const tone = audioContext.createOscillator(), gain = audioContext.createGain(), out = audioContext.createMediaStreamDestination();
        tone.frequency.value = all[audio[0]].tone; gain.gain.value = .25; tone.connect(gain); gain.connect(out); tone.start();
        stream.addTrack(own(out.stream.getAudioTracks()[0], ...audio));
      }
      return stream;
    } });
  });
}

/** The loudest pretend microphone in each tenth of a second of a recording. */
async function tonesIn(file) {
  const samples = await new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', '-'], { stdio: ['ignore', 'pipe', 'inherit'] }), parts = [];
    child.stdout.on('data', part => parts.push(part)); child.once('error', reject);
    child.once('close', code => { const all = Buffer.concat(parts); return code ? reject(new Error(`ffmpeg ${code}`)) : resolve(new Float32Array(all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength))); });
  });
  const power = (part, hz) => { let x = 0, y = 0; part.forEach((value, i) => { x += value * Math.cos(2 * Math.PI * hz * i / 8000); y += value * Math.sin(2 * Math.PI * hz * i / 8000); }); return Math.hypot(x, y) / part.length; };
  return Array.from({ length: Math.floor(samples.length / 800) }, (_, index) => {
    const part = samples.subarray(index * 800, (index + 1) * 800), [loudest, level] = [220, 330, 550, 880].map(hz => [hz, power(part, hz)]).sort((a, b) => b[1] - a[1])[0];
    return level > .004 ? loudest : 0;
  });
}

try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...env, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: dir, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const output of [server.stdout, server.stderr]) output.on('data', data => { logs += data; });
  await until(async () => (await fetch(`${base}/api/studio`, { signal: AbortSignal.timeout(1000) })).ok, 'isolated station startup');
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } }), { request } = context;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const get = async () => (await request.get(`${base}/api/studio`)).json(), status = async () => (await request.get(`${base}/api/studio/status`)).json();
  const command = async command => { const { revision } = await get(), response = await request.post(`${base}/api/studio/command`, { data: { revision, command } }); assert.equal(response.status(), 200, await response.text()); };
  // A camera that was saved before Lumen named its microphone.
  const state = await get(), sound = { volume: 1, muted: true, mode: 'follow', delayMs: 0 };
  state.sources.push({ id: 'stage', name: 'Stage camera', kind: 'camera', loop: false, audio: sound });
  state.scenes[0].layers = [{ ...state.scenes[0].layers[0], id: 'stage_layer', name: 'Stage', kind: 'source', sourceId: 'stage', visible: true, x: 0, y: 0, width: 100, height: 100 }];
  const saved = await request.put(`${base}/api/studio`, { data: state }); assert.equal(saved.status(), 200, await saved.text());
  await command({ type: 'set-main-audio', sourceId: 'stage' }); await command({ type: 'take', sceneId: state.scenes[0].id, transition: 'cut' });

  page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  page.on('websocket', socket => { if (socket.url().endsWith('/studio/ws')) socket.on('framesent', frame => sent.push(JSON.parse(String(frame.payload)))); });
  await installDevices(page);
  await page.goto(`${base}/studio`);
  await page.evaluate(() => localStorage.setItem('lumen:input:stage', JSON.stringify({ videoDeviceId: 'mixer-cam', audioDeviceId: 'default', includeAudio: true })));
  const remembered = id => page.evaluate(id => JSON.parse(localStorage.getItem(`lumen:input:${id}`)), id);
  const dialog = page.getByRole('dialog', { name: 'Add a source', exact: true }), camera = dialog.getByLabel('Video device', { exact: true }), microphone = dialog.getByLabel('Audio device', { exact: true });
  const selected = async id => until(async () => await microphone.inputValue() === id, `${id} is selected`);
  const record = page.getByRole('dialog', { name: 'Start recording?', exact: true }), openRecord = () => page.getByRole('button', { name: 'Record Program', exact: true }).click();
  const heard = record.getByTestId('record-confirm-sound'), reminder = record.getByTestId('program-sound-better'), problem = record.getByTestId('program-sound-problem');

  // Adding a camera.
  await page.getByRole('button', { name: 'Add production source', exact: true }).click();
  await dialog.getByRole('button', { name: 'Allow camera access', exact: true }).click();
  await until(() => camera.locator('option[value="mixer-cam"]').count(), 'devices are named');
  await dialog.getByLabel('Include audio', { exact: true }).check(); await selected('desk-mic');
  assert.equal(await dialog.getByTestId('sound-device-note').count(), 0, 'The computer’s own camera and microphone belong together');
  await camera.selectOption('mixer-cam'); await selected('mixer-main');
  assert.deepEqual(await microphone.locator('optgroup').evaluateAll(groups => groups.map(group => [group.label, [...group.children].map(option => option.textContent)])),
    [['Stage Mixer', ['Stage Mixer Stereo', 'Stage Mixer Chat']], ['Other inputs', ['Desk Computer Microphone', 'Studio Phone Microphone']]]);
  await camera.selectOption('silent-cam'); await selected('desk-mic');
  await dialog.getByTestId('sound-device-better').filter({ hasText: 'Stage Mixer Stereo is connected but not used.' }).waitFor();
  await page.evaluate(() => window.__inputs.unplug('mixer-cam', 'mixer-main', 'mixer-chat'));
  await dialog.getByTestId('sound-device-note').filter({ hasText: 'This camera has no sound of its own, so this computer’s default microphone is selected.' }).waitFor();
  await page.evaluate(() => window.__inputs.prefer('phone-mic')); await page.waitForTimeout(400); await selected('desk-mic');
  await microphone.selectOption('phone-mic'); await camera.selectOption('desk-cam'); await page.waitForTimeout(400); await selected('phone-mic');
  await until(() => dialog.getByRole('button', { name: 'Add to Studio', exact: true }).isEnabled(), 'ready to add');
  await dialog.getByRole('button', { name: 'Add to Studio', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  const added = (await get()).sources.at(-1), choice = await remembered(added.id);
  assert.deepEqual([choice.videoDeviceId, choice.audioDeviceId, choice.includeAudio], ['desk-cam', 'phone-mic', true]);
  await page.locator(`.source-list .source-row[data-source-id="${added.id}"]`).getByRole('button', { name: 'Disconnect', exact: true }).click();
  checks.push('A camera gets the main mix of its own device by hardware code; a camera without sound gets a named default and says so; a changed system default moves nothing; a microphone picked by hand stays');

  // The saved camera, with the engine off. A reload restores the pretend mixer.
  await page.reload(); await openRecord();
  await problem.filter({ hasText: 'Stage camera is not connected. Connect it in Sources.' }).waitFor();
  await record.getByRole('button', { name: 'Cancel', exact: true }).click();
  const row = page.locator('.source-list .source-row[data-source-id="stage"]'), strip = page.locator('[data-testid="audio-mixer-source"][data-source-id="stage"]').getByTestId('audio-microphone');
  await row.getByRole('button', { name: 'Connect', exact: true }).click();
  await strip.filter({ hasText: 'Desk Computer Microphone' }).waitFor();
  assert.equal((await remembered('stage')).audioDeviceId, 'desk-mic', 'The hidden default is saved as the device it stood for');
  await page.getByRole('button', { name: 'Open properties for Stage camera', exact: true }).click();
  const properties = page.getByRole('dialog', { name: 'Source properties', exact: true });
  await properties.getByTestId('sound-device-better').waitFor(); assert.equal(await properties.getByLabel('Audio device', { exact: true }).inputValue(), 'desk-mic');
  await properties.getByRole('button', { name: 'Cancel', exact: true }).click(); await properties.waitFor({ state: 'hidden' });
  const level = () => record.getByRole('meter').getAttribute('aria-valuenow').then(Number);
  for (const [width, height] of [[1512, 982], [640, 450], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height }); await openRecord(); await reminder.waitFor();
    assert.match(await heard.innerText(), /Main audio · Stage camera\s+Desk Computer Microphone/); await until(async () => await level() > 40, 'the level moves before the engine starts');
    assert(await record.evaluate(panel => panel.scrollWidth <= panel.clientWidth + 1), `fits ${width}px`);
    const start = record.getByRole('button', { name: 'Start recording', exact: true }); await start.scrollIntoViewIfNeeded();
    assert(await start.evaluate(button => { const box = button.getBoundingClientRect(); return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); }), 'the reminder never blocks the recording');
    await page.screenshot({ path: path.join(artifacts, `record-${width}.png`) }); await record.getByRole('button', { name: 'Cancel', exact: true }).click(); await record.waitFor({ state: 'hidden' });
  }
  await page.setViewportSize({ width: 1512, height: 982 });
  checks.push('A saved "Default" keeps its microphone under its real name; the record confirmation names it with a live level, says when it is not connected, and only reminds');

  // A real recording. The microphone changes while it runs.
  await page.getByRole('button', { name: 'Start engine', exact: true }).click(); await until(async () => (await status()).levels.stage > .01, 'sound reaches Program', 60000);
  const second = await context.newPage(); await second.goto(`${base}/studio`); const secondStrip = second.locator('[data-testid="audio-mixer-source"][data-source-id="stage"]').getByTestId('audio-microphone');
  await secondStrip.filter({ hasText: 'Desk Computer Microphone' }).waitFor();
  const outside = await browser.newContext(), screen = await outside.newPage(), received = [];
  screen.on('websocket', socket => socket.on('framereceived', frame => received.push(String(frame.payload)))); await screen.goto(`${base}/studio/output/${(await get()).outputs[0].id}`); await until(() => received.length > 1, 'signed-out screen');
  await page.bringToFront(); await openRecord(); await reminder.waitFor(); await until(async () => await level() > 40, 'level from the engine'); await record.getByRole('button', { name: 'Start recording', exact: true }).click(); await record.waitFor({ state: 'hidden' });
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /Go Live/ }).first().click(); const live = page.getByRole('dialog', { name: 'Go Live', exact: true }); await live.getByRole('button', { name: 'Review stream', exact: true }).click();
  const cameras = () => page.evaluate(() => window.__inputs.calls.filter(call => call.video).length), camerasBefore = await cameras(), sentBefore = sent.length;
  await live.getByTestId('program-sound-better').getByRole('button', { name: 'Use it', exact: true }).click(); await live.getByTestId('program-sound-better').waitFor({ state: 'detached' });
  await live.getByText('Stage Mixer Stereo', { exact: true }).waitFor(); await secondStrip.filter({ hasText: 'Stage Mixer Stereo' }).waitFor(); await page.waitForTimeout(2500);
  assert.equal(await cameras(), camerasBefore, 'The camera is not opened again'); assert.deepEqual(sent.slice(sentBefore).map(message => message.t).filter(type => ['publish', 'unpublish'].includes(type)), [], 'Its picture is not sent again');
  assert.deepEqual(await page.evaluate(() => window.__inputs.live()), ['mixer-cam', 'mixer-main'], 'The replaced microphone is released'); assert.equal((await remembered('stage')).audioDeviceId, 'mixer-main');
  await live.getByRole('button', { name: 'Close Go Live controls', exact: true }).click();
  // The same from Source properties: only the sound changes, so the picture stays on air.
  await page.getByRole('button', { name: 'Open properties for Stage camera', exact: true }).click(); await properties.getByLabel('Audio device', { exact: true }).selectOption('phone-mic');
  const save = properties.getByRole('button', { name: 'Save changes', exact: true }); await page.waitForTimeout(400); await until(() => save.isEnabled(), 'ready to save'); await save.click(); await properties.waitFor({ state: 'hidden' });
  await strip.filter({ hasText: 'Studio Phone Microphone' }).waitFor(); await page.waitForTimeout(2000);
  assert.equal(await cameras(), camerasBefore, 'The camera is not opened again'); assert.deepEqual(sent.slice(sentBefore).map(message => message.t).filter(type => ['publish', 'unpublish'].includes(type)), [], 'Its picture is not sent again');
  assert.deepEqual(await page.evaluate(() => window.__inputs.live()), ['mixer-cam', 'phone-mic']); assert.equal((await remembered('stage')).audioDeviceId, 'phone-mic');
  assert.equal(received.some(message => /Microphone|Stage Mixer/.test(message)), false, 'A signed-out screen never learns the names of the devices');
  await page.getByRole('button', { name: 'Stop recording Program', exact: true }).click();
  const finished = await until(async () => (await (await request.get(`${base}/api/studio/recordings`)).json()).find(item => item.status === 'complete'), 'recording saved', 40000), film = path.join(artifacts, 'recording.webm');
  await fs.writeFile(film, await (await request.get(`${base}/api/studio/recordings/${finished.id}/download`)).body());
  const tones = (await tonesIn(film)).filter(Boolean), order = tones.filter((tone, index) => tone !== tones[index - 1]);
  assert.deepEqual(order, [220, 880, 330], `The file has the computer’s microphone, the mixer, then the phone: ${order}`);
  checks.push('Use it, or a new Audio device in Source properties, changes the sound during a recording without reopening or resending the picture; the file, the other Studio window and the saved choice all follow; signed-out screens never receive the names');

  await page.evaluate(() => window.__inputs.unplug('mixer-cam', 'mixer-main', 'mixer-chat')); await openRecord(); await problem.waitFor(); assert.match(await heard.innerText(), /Main audio\s+Stage camera/);
  checks.push('An unplugged device is reported instead of being replaced');

  // Firefox and Safari list no "default", so the microphone they open is selected.
  await page.reload(); await page.evaluate(() => { window.__inputs.prefer('phone-mic'); window.__inputs.hideDefault(); });
  await page.getByRole('button', { name: 'Add production source', exact: true }).click(); await dialog.getByRole('button', { name: 'Allow camera access', exact: true }).click();
  await until(() => camera.locator('option[value="silent-cam"]').count(), 'devices are named'); await camera.selectOption('silent-cam');
  await dialog.getByLabel('Include audio', { exact: true }).check(); await selected('phone-mic');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Add production source', exact: true }).click(); await dialog.getByRole('button', { name: 'Microphone', exact: true }).click();
  await until(async () => await microphone.locator('option:checked').textContent() === 'Choose an audio device', 'nothing is claimed before it is known');
  await dialog.getByRole('button', { name: 'Enable device access', exact: true }).click(); await selected('phone-mic');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.__inputs.live()), [], 'Cancel leaves nothing open');
  checks.push('In a browser without a "default" entry, the microphone it opens is selected by name');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, artifacts, checks }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  console.error({ artifacts, errors }); console.error(logs.slice(-1200)); throw error;
} finally {
  await browser?.close();
  if (server) { server.kill('SIGTERM'); await new Promise(resolve => { server.once('exit', resolve); setTimeout(resolve, 5000); }); }
  await fs.rm(dir, { recursive: true, force: true });
}
