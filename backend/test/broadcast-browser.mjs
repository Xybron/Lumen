// Generated camera -> Program -> stream encoder -> real FFmpeg HLS/RTMPS
// browser test. Generated media, temporary identity/data, no physical devices,
// no platform credentials or external streaming endpoints are used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import ffmpeg from 'ffmpeg-static';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-broadcast-browser-'));
const port = Number(process.env.LUMEN_BROADCAST_TEST_PORT ?? 3470), base = `http://127.0.0.1:${port}`;
const sampleSeconds = Number(process.env.LUMEN_REHEARSAL_SECONDS ?? 6);
assert.ok(Number.isInteger(sampleSeconds) && sampleSeconds >= 2 && sampleSeconds <= 300, 'Rehearsal sample must be 2–300 seconds');
const videoFile = path.join(directory, 'camera.y4m'), toneFile = path.join(directory, 'media', 'music', 'main-tone.wav');
const errors = [], mutations = [], publicRequests = [], checks = [], privateKey = 'fixture-youtube-key-loopback-only', facebookKey = 'fixture-facebook-key-loopback-only', instagramKey = 'fixture-instagram-key-loopback-only?s_bl=1&s_fbp=lhr11-1&s_prp=', instagramUrl = 'rtmps://edgetee-upload-los4-1.xx.fbcdn.net:443/rtmp/';
const publicConsole = [];
let server, browser, admin, operator, viewer, anonymous, page, operatorPage, watchPage, relayOrigin, logs = '';
console.log(JSON.stringify({ phase: 'starting', directory, port }));
await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(port, '127.0.0.1', () => probe.close(resolve)); });
async function until(fn, label, timeout = 45000) { const started = Date.now(); let last; while (Date.now() - started < timeout) { try { const value = await fn(); if (value) return value; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 150)); } throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`); }
async function ff(args) { return new Promise((resolve, reject) => { const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] }), output = [], diagnostics = []; child.stdout.on('data', value => output.push(value)); child.stderr.on('data', value => diagnostics.push(value)); child.once('error', reject); child.once('close', code => code === 0 ? resolve({ output: Buffer.concat(output), diagnostics: Buffer.concat(diagnostics).toString() }) : reject(new Error(Buffer.concat(diagnostics).toString()))); }); }
async function json(response, expected = 200) { assert.equal(response.status(), expected, await response.text()); return response.json(); }
const production = async () => json(await admin.request.get(`${base}/api/studio`));
const snapshot = async () => json(await admin.request.get(`${base}/api/studio/broadcast`));
const status = async () => json(await admin.request.get(`${base}/api/studio/status`));
const recordingList = async () => json(await admin.request.get(`${base}/api/studio/recordings`));
const fixtureStats = async () => json(await admin.request.get(`${base}/__fixture/broadcast`));
const digest = value => createHash('sha256').update(value).digest('hex');
// The shared dialog layer also hosts the workspace dock. Setup assertions and
// panel bounds apply to the Go Live card, not the dock's unrelated navigation.
const dialog = target => target.getByRole('dialog', { name: 'Go Live', exact: true }).locator('.broadcast-panel');
async function command(value) { const state = await production(); return json(await admin.request.post(`${base}/api/studio/command`, { data: { revision: state.revision, command: value } })); }
async function stopServer() { const child = server; if (!child || child.exitCode !== null || child.signalCode !== null) return; await new Promise(resolve => { child.once('exit', resolve); child.kill('SIGTERM'); setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 9000).unref(); }); }
async function instrument(target, allowTestCamera = false) {
  target.setDefaultTimeout(18000);
  await target.addInitScript(allowTestCamera => {
    window.__broadcastCaptureRequests = 0; window.__broadcastCopied = [];
    if (navigator.mediaDevices) {
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        window.__broadcastCaptureRequests++;
        if (allowTestCamera && constraints.video && !constraints.audio) return capture(constraints);
        throw new DOMException('Only the generated test camera may be opened.', 'NotAllowedError');
      };
    }
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__broadcastCopied.push({ text, active: navigator.userActivation.isActive }); } } });
  }, allowTestCamera);
  target.on('pageerror', error => errors.push(error.message)); target.on('dialog', async value => { errors.push(`Unexpected native ${value.type()} dialog`); await value.dismiss(); });
  target.on('request', request => { if (['POST', 'PUT', 'DELETE'].includes(request.method())) mutations.push({ method: request.method(), pathname: new URL(request.url()).pathname }); });
}
async function open(target = page) { await target.getByRole('button', { name: 'Open Go Live controls', exact: true }).click(); await dialog(target).waitFor(); }
async function close(target = page) { await dialog(target).getByRole('button', { name: 'Close Go Live controls', exact: true }).click(); await dialog(target).waitFor({ state: 'hidden' }); }
async function panelBounds(target, label) {
  // A viewport change can land between the dialog's CSS zoom/position frames.
  // Check the settled user-visible layout rather than that intermediate box.
  await until(async () => { const bounds = await dialog(target).boundingBox(), viewport = target.viewportSize(); return bounds && viewport && bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= viewport.width + 1 && bounds.y + bounds.height <= viewport.height + 1; }, `${label}: Go Live dialog settles inside the viewport`, 4000);
  assert.ok(await target.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${label}: no horizontal page overflow`);
  assert.equal(await dialog(target).evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, `${label}: dialog content never overflows horizontally`);
}
async function unifiedSetup(target, label) {
  assert.equal(await dialog(target).getByRole('tab').count(), 0, `${label}: setup needs no tab navigation`);
  assert.equal(await dialog(target).getByRole('navigation').count(), 0, `${label}: no separate Overview/Setup navigation remains`);
  assert.equal(await dialog(target).getByRole('button', { name: 'Overview', exact: true }).count(), 0);
  assert.equal(await dialog(target).getByRole('button', { name: 'Setup', exact: true }).count(), 0);
  assert.equal(await dialog(target).getByLabel('Stream quality', { exact: true }).isVisible(), true, `${label}: quality is available in the default setup view`);
  assert.equal(await dialog(target).getByLabel('Record with stream', { exact: true }).isVisible(), true, `${label}: the per-session recording choice is available without navigation`);
}
async function navigate(target, url) { await target.evaluate(async path => { await document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(path); }, url); await until(() => new URL(target.url()).pathname === url, `Operator route ${url}`); }
async function publicPixel(color) {
  return until(async () => {
    const values = await watchPage.locator('video').evaluate(video => {
      if (video.readyState < 2 || video.paused || video.videoWidth < 100) return null;
      const canvas = document.createElement('canvas'); canvas.width = 16; canvas.height = 9; const context = canvas.getContext('2d'); context.drawImage(video, 0, 0, 16, 9); return [...context.getImageData(8, 4, 1, 1).data].slice(0, 3);
    });
    if (!values) return false; const index = color === 'red' ? 0 : 2; return values[index] > values[(index + 1) % 3] + 80 && values[index] > values[(index + 2) % 3] + 80 && values;
  }, `Public HLS browser displays the real ${color} Program picture`, 60000);
}
async function verifyHlsAudio(profile = '720p') {
  const remote = await (await fetch(`${relayOrigin}/api/watch/live`)).json(), playlist = await (await fetch(new URL(remote.playlistUrl, relayOrigin))).text();
  const segment = playlist.split('\n').filter(value => /^segment-.*\.ts$/.test(value)).at(-1); assert.ok(segment);
  const segmentUrl = new URL(segment, new URL(remote.playlistUrl, relayOrigin)), response = await fetch(segmentUrl); assert.equal(response.status, 200);
  const filename = path.join(directory, 'actual-public-program.ts'); await fs.writeFile(filename, Buffer.from(await response.arrayBuffer()));
  const probe = await ff(['-hide_banner', '-i', filename, '-t', '0.1', '-f', 'null', '-']); assert.match(probe.diagnostics, new RegExp(`Video: h264[^\\n]*${profile === '1080p' ? '1920x1080' : '1280x720'}`)); assert.match(probe.diagnostics, /Audio: aac[^\n]*stereo/);
  const samples = (await ff(['-hide_banner', '-loglevel', 'error', '-i', filename, '-t', '0.5', '-vn', '-ac', '2', '-ar', '16000', '-f', 'f32le', '-'])).output;
  assert.ok(samples.length > 5000); let energy = [0, 0]; for (let index = 0; index < samples.length; index += 8) { energy[0] += samples.readFloatLE(index) ** 2; energy[1] += samples.readFloatLE(index + 4) ** 2; }
  energy = energy.map(value => Math.sqrt(value / (samples.length / 8))); assert.ok(energy[0] > .035 && energy[1] > .015, `Public HLS includes the persistent real Main audio: ${energy}`); return energy;
}
async function verifyPlatform(name, number, profile = '720p') {
  const record = await until(async () => (await fixtureStats()).receivers.find(value => value.name === name && value.number === number && value.bytes > 10000), `${name} receives actual FLV over local TLS`);
  const filename = path.join(directory, 'local-rtmps', record.filename);
  const probe = await ff(['-hide_banner', '-i', filename, '-t', '0.15', '-f', 'null', '-']);
  assert.match(probe.diagnostics, new RegExp(`Video: h264[^\\n]*${profile === '1080p' ? '1920x1080' : '1280x720'}`)); assert.match(probe.diagnostics, /Audio: aac[^\n]*stereo/);
  const pixel = (await ff(['-hide_banner', '-loglevel', 'error', '-i', filename, '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])).output;
  assert.ok(pixel[0] > pixel[1] + 80 && pixel[0] > pixel[2] + 80, `${name} decodes the real red Program picture: ${[...pixel]}`);
  const samples = (await ff(['-hide_banner', '-loglevel', 'error', '-i', filename, '-t', '0.5', '-vn', '-ac', '2', '-ar', '16000', '-f', 'f32le', '-'])).output;
  assert.ok(samples.length > 5000); let energy = [0, 0];
  for (let index = 0; index < samples.length; index += 8) { energy[0] += samples.readFloatLE(index) ** 2; energy[1] += samples.readFloatLE(index + 4) ** 2; }
  energy = energy.map(value => Math.sqrt(value / (samples.length / 8))); assert.ok(energy[0] > .035 && energy[1] > .015, `${name} carries persistent stereo Main audio: ${energy}`);
  const motion = await verifyCameraMotion(filename, name);
  return { name, profile, receivedBytes: record.receivedBytes, bytes: record.bytes, energy, ...motion };
}

async function verifyCameraMotion(filename, name) {
  // Sample the moving white bar in the actual receiver file.
  // Repeated frames remain repeats at 30 fps, even if the transport clock runs on.
  const rowWidth = 160;
  const rows = (await ff(['-hide_banner', '-loglevel', 'error', '-i', filename, '-ss', '1', '-t', String(sampleSeconds), '-an',
    '-vf', 'fps=30,scale=160:90,format=gray,crop=160:1:0:45', '-f', 'rawvideo', '-'])).output;
  let previous = -1, held = 0, longestHold = 0, movingFrames = 0;
  for (let offset = 0; offset + rowWidth <= rows.length; offset += rowWidth) {
    const position = rows.subarray(offset, offset + rowWidth).findIndex(pixel => pixel > 190);
    if (position >= 0 && position !== previous) { movingFrames++; held = 0; }
    else longestHold = Math.max(longestHold, ++held);
    previous = position;
  }
  assert.ok(rows.length >= (sampleSeconds * 30 - 1) * rowWidth, `${name} contains the full motion sample`);
  assert.ok(movingFrames >= 14 * sampleSeconds && longestHold < 15, `${name} moving camera: ${movingFrames} distinct updates, longest hold ${longestHold}/30 s`);
  return { movingFrames, distinctFramesPerSecond: movingFrames / sampleSeconds, longestHold, longestHoldMs: longestHold * 1000 / 30 };
}
async function sampleProjector(profile = '720p') {
  const projector = await admin.newPage();
  try {
    await projector.goto(`${base}/studio/output/screen_main`); await projector.bringToFront();
    const picture = projector.locator('video');
    await until(() => picture.evaluate(video => video.readyState >= 2 && video.videoWidth > 0 && !video.paused), 'Auditorium decodes Program while live and recording');
    const rendererSample = async () => {
      const { renderer } = await json(await admin.request.get(`${base}/api/studio/diagnostics`));
      const track = (key, type) => renderer.peers.find(peer => peer.key === key)?.stats.find(track => track.kind === 'video' && track.type === type);
      return { timing: renderer.timing, camera: track('in:program_video', 'inbound-rtp'), sender: track('out:screen_main', 'outbound-rtp') };
    };
    const before = await rendererSample();
    const motion = await picture.evaluate((video, seconds) => new Promise(resolve => {
      const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 1;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const start = performance.now(), initial = video.getVideoPlaybackQuality();
      let last = start, previous = -1, updates = 0, firstUpdateMs = null, longestGapMs = 0, callback;
      let settledFrames = 0, settledFullHdFrames = 0;
      const resolutions = {}, gapsOver250Ms = [];
      function frame(now) {
        const resolution = `${video.videoWidth}x${video.videoHeight}`; resolutions[resolution] = (resolutions[resolution] ?? 0) + 1;
        if (now - start >= 5000) { settledFrames++; if (resolution === '1920x1080') settledFullHdFrames++; }
        context.drawImage(video, 0, video.videoHeight / 2, video.videoWidth, 1, 0, 0, 160, 1);
        const pixels = context.getImageData(0, 0, 160, 1).data;
        for (let x = 0; x < 160; x++) {
          if (pixels[x * 4 + 1] < 190) continue;
          if (previous !== x) {
            if (firstUpdateMs === null) firstUpdateMs = Math.round(now - start);
            else { longestGapMs = Math.max(longestGapMs, now - last); if (now - last > 250 && gapsOver250Ms.length < 256) gapsOver250Ms.push({ atMs: Math.round(now - start), gapMs: Math.round(now - last) }); }
            updates++; last = now; previous = x;
          }
          break;
        }
        callback = video.requestVideoFrameCallback(frame);
      }
      callback = video.requestVideoFrameCallback(frame);
      setTimeout(() => {
        video.cancelVideoFrameCallback(callback);
        const end = performance.now(), final = video.getVideoPlaybackQuality();
        resolve({ updates, seconds: (end - start) / 1000, firstUpdateMs, longestGapMs: Math.round(Math.max(longestGapMs, end - last)),
          resolutions, settledFrames, settledFullHdFrames, width: video.videoWidth, height: video.videoHeight, gapsOver250Ms,
          videoFrames: final.totalVideoFrames - initial.totalVideoFrames, droppedFrames: final.droppedVideoFrames - initial.droppedVideoFrames });
      }, seconds * 1000);
    }), sampleSeconds);
    const after = await rendererSample();
    await fs.writeFile(path.join(directory, `projection-motion-${profile}.json`), JSON.stringify({ profile, ...motion, before, after }, null, 2));
    assert.ok(motion.updates >= 14 * motion.seconds && motion.firstUpdateMs !== null && motion.firstUpdateMs < 800 && motion.longestGapMs < 500, `Audience moving camera: ${JSON.stringify(motion)}`);
    if (sampleSeconds >= 10) {
      assert.ok(motion.settledFrames > 0 && motion.settledFullHdFrames / motion.settledFrames >= .95, `Projection must settle to 1920x1080 after 5 s during ${profile} streaming: ${JSON.stringify(motion)}`);
      assert.equal(motion.width, 1920); assert.equal(motion.height, 1080);
    }
    return { profile, ...motion, fullHdSettlingChecked: sampleSeconds >= 10, programPauses: after.timing.pauses - before.timing.pauses,
      cameraFramesDecoded: after.camera.framesDecoded - before.camera.framesDecoded,
      projectorFramesEncoded: after.sender.framesEncoded - before.sender.framesEncoded,
      senderLimitation: after.sender.qualityLimitationReason };
  } finally { await projector.close(); }
}
async function processProfile(expectedProfile = '720p') {
  const stats = await fixtureStats(), diagnostics = await json(await admin.request.get(`${base}/api/studio/diagnostics`));
  const processes = [...stats.spawned.filter(value => value.running && value.kind !== 'probe'), ...stats.receivers.filter(value => !value.closed).map(value => ({ kind: `receiver-${value.name}`, pid: value.pid }))];
  let cpu = 'Unavailable on this host';
  if (process.platform !== 'win32' && processes.length) cpu = await new Promise(resolve => { const child = spawn('ps', ['-p', processes.map(value => value.pid).join(','), '-o', 'pid=,pcpu='], { stdio: ['ignore', 'pipe', 'ignore'] }), chunks = []; const timer = setTimeout(() => { child.kill('SIGKILL'); resolve('CPU sample timed out'); }, 1500); child.stdout.on('data', chunk => chunks.push(chunk)); child.once('error', () => { clearTimeout(timer); resolve('CPU sampling unavailable'); }); child.once('close', code => { clearTimeout(timer); const value = Buffer.concat(chunks).toString().trim(); resolve(code === 0 && value ? value : 'CPU sampling unavailable'); }); });
  const profile = { note: 'Diagnostic process lifetime CPU percentages, not a cross-machine benchmark. Receiver processes exist only in this local test.', capture: diagnostics.renderer?.broadcast?.capture, encoder: diagnostics.broadcast?.encoder, processes, cpu };
  await fs.writeFile(path.join(directory, expectedProfile === '720p' ? 'broadcast-process-profile.json' : 'broadcast-process-profile-1080p.json'), JSON.stringify(profile, null, 2));
  const workerEncoded = profile.encoder === 'worker-h264';
  if (expectedProfile === '720p') assert.deepEqual(profile.capture && { profile: profile.capture.profile, width: profile.capture.width, height: profile.capture.height, frameRate: profile.capture.frameRate, videoBitsPerSecond: profile.capture.videoBitsPerSecond, audioBitsPerSecond: profile.capture.audioBitsPerSecond }, { profile: '720p', width: 1280, height: 720, frameRate: 30, videoBitsPerSecond: workerEncoded ? 2500000 : 3000000, audioBitsPerSecond: workerEncoded ? 1536000 : 192000 }, '720p streaming input avoids a redundant 1080p/6Mbps software capture');
  else assert.deepEqual(profile.capture && { profile: profile.capture.profile, width: profile.capture.width, height: profile.capture.height, frameRate: profile.capture.frameRate }, { profile: '1080p', width: 1920, height: 1080, frameRate: 30 }, 'The second session captures actual 1080p frames');
  assert.ok(['worker-h264', 'videotoolbox', 'mediafoundation', 'software'].includes(profile.encoder));
  if (process.env.LUMEN_EXPECT_BROADCAST_WORKER === '1') assert.equal(profile.encoder, 'worker-h264', 'dedicated worker delivers H.264');
  if (profile.encoder === 'worker-h264') assert.equal(processes.find(p => p.kind === 'encoder')?.codec, 'copy', 'FFmpeg passes worker video through without a second video encode');
  assert.equal(stats.spawned.filter(value => value.kind === 'encoder' && value.running).length, 1, 'YouTube, Facebook and Watch share exactly one running encoder, excluding capability probes');
  if (process.env.LUMEN_FIXTURE_BLOCK_WORKER === '1') assert.equal(profile.capture.videoEncoder, 'compatibility');
  return profile;
}

try {
  await fs.mkdir(path.dirname(videoFile), { recursive: true }); await fs.mkdir(path.dirname(toneFile), { recursive: true });
  await ff(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
    "color=c=red:s=960x540:r=30[base];color=c=white:s=48x540:r=30[bar];[base][bar]overlay=x='mod(n*8,912)'",
    '-t', '2', '-pix_fmt', 'yuv420p', videoFile]);
  await ff(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4', '-af', 'pan=stereo|c0=2*c0|c1=c0', '-c:a', 'pcm_s16le', toneFile]);
  const sourceHashes = [digest(await fs.readFile(videoFile)), digest(await fs.readFile(toneFile))];
  server = spawn(process.execPath, ['backend/test/broadcast-fixture.mjs'], { cwd: root, env: { ...process.env, PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_BROADCAST_FIXTURE: 'yes' }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', value => { logs += value; for (const line of value.toString().split('\n')) { try { const message = JSON.parse(line); if (message.phase === 'broadcast-fixture-ready') relayOrigin = message.relayOrigin; } catch { /* Ordinary fixture startup diagnostics. */ } } }); server.stderr.on('data', value => { logs += value; });
  await until(async () => relayOrigin && (await fetch(`${base}/api/content`, { signal: AbortSignal.timeout(1500) })).ok, 'disposable station and independent loopback relay start');
  browser = await chromium.launch({ channel: 'chrome', executablePath: process.env.LUMEN_CHROME_PATH, headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--force-color-profile=srgb', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${videoFile}`] });
  admin = await browser.newContext({ viewport: { width: 1512, height: 982 } }); operator = await browser.newContext({ viewport: { width: 1512, height: 982 } }); viewer = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); anonymous = await browser.newContext();
  await json(await admin.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
  const created = await json(await admin.request.post(`${base}/api/users`, { data: { username: 'broadcastoperator', displayName: 'Media operator', password: 'fixture-operator-password' } }));
  await json(await admin.request.post(`${base}/api/users/${created.user.id}/grants`, { data: { channelId: '*', role: 'author' } }));
  await json(await operator.request.post(`${base}/api/auth/login`, { data: { username: 'broadcastoperator', password: 'fixture-operator-password' } }));
  const content = { version: 2, updatedAt: new Date().toISOString(), settings: {}, music: { mode: 'off' }, channels: [{ id: 'presentation', name: 'Presentation', kind: 'presentation', playlistId: 'slides', defaultMode: 'manual' }], playlists: [{ id: 'slides', name: 'Presentation', items: [] }] };
  await json(await admin.request.put(`${base}/api/content`, { data: content }));
  const state = await production(), audio = (muted = true) => ({ muted, volume: .75, mode: 'follow', delayMs: 0 });
  state.sources = [{ id: 'program_video', name: 'Program camera fixture', kind: 'camera', loop: false, audio: audio() }, { id: 'main_tone', name: 'Service Main audio', kind: 'audio', url: 'media/music/main-tone.wav', loop: true, audio: audio() }];
  const layer = { id: 'layer_program', name: 'Program video', kind: 'source', sourceId: 'program_video', visible: true, locked: false, x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'cover', text: '', color: '#ffffff', background: '#00000000', fontSize: 72, fontWeight: 500, align: 'center', radius: 0 };
  state.scenes = [{ id: 'red_program', name: 'Red Program', background: '#ff0000', layers: [layer] }, { id: 'blue_program', name: 'Blue Program', background: '#0000ff', layers: [] }];
  state.previewSceneId = 'red_program'; state.mainAudioSourceId = null; state.masterVolume = .8; state.masterMuted = false;
  await json(await admin.request.put(`${base}/api/studio`, { data: state })); await command({ type: 'set-main-audio', sourceId: 'main_tone' }); await command({ type: 'take', sceneId: 'red_program' });
  const before = await production(); assert.equal((await status()).state, 'offline');
  await admin.grantPermissions(['camera'], { origin: base });
  page = await admin.newPage(); await instrument(page, true); await page.goto(`${base}/studio`);
  const cameraRow = page.locator('[data-source-id="program_video"].source-row');
  await cameraRow.getByRole('button', { name: 'Connect', exact: true }).click();
  await cameraRow.getByRole('button', { name: 'Disconnect', exact: true }).waitFor();
  await open();
  await panelBounds(page, 'Desktop initial setup');
  await unifiedSetup(page, 'Desktop initial setup');
  assert.equal(await dialog(page).getByRole('button', { name: 'Save setup', exact: true }).count(), 0, 'Unchanged setup has no redundant Save action');
  assert.equal(await dialog(page).getByRole('button', { name: 'Refresh stream checks', exact: true }).isVisible(), true);
  assert.equal(await dialog(page).getByLabel('Record new streams by default', { exact: true }).isVisible(), false, 'Station-wide defaults remain tucked into their disclosure');
  assert.equal(await dialog(page).locator('.broadcast-program-monitor video').count(), 0, 'Opening Go Live with an offline engine does not create a monitor or start production');
  assert.equal((await status()).state, 'offline', 'Opening Go Live never starts an offline engine');
  const initialReadiness = (await snapshot()).preflight;
  assert.equal(initialReadiness.ready, false, 'No saved destinations is an explicit readiness blocker');
  for (const check of initialReadiness.checks.filter(value => !value.ok && value.severity !== 'info')) await dialog(page).locator('.broadcast-attention-checks').getByText(check.message, { exact: true }).waitFor();
  assert.equal(await dialog(page).getByRole('button', { name: 'Show readiness details', exact: true }).getAttribute('aria-expanded'), 'false', 'Passing checks begin collapsed while real blockers remain visible');
  await page.setViewportSize({ width: 390, height: 844 }); await panelBounds(page, 'Phone initial readiness');
  await unifiedSetup(page, 'Phone initial setup');
  await page.screenshot({ path: path.join(directory, 'go-live-initial-phone.png'), fullPage: true });
  await page.setViewportSize({ width: 1512, height: 982 });
  const initialStartWrites = mutations.filter(value => value.pathname.endsWith('/broadcast/start')).length;
  await dialog(page).getByRole('button', { name: 'Review stream', exact: true }).click(); await dialog(page).getByRole('heading', { name: 'Ready to go live?', exact: true }).waitFor();
  assert.equal(await dialog(page).getByRole('button', { name: 'Go Live', exact: true }).isDisabled(), true, 'Readiness blocker prevents the final Go Live action');
  assert.equal(mutations.filter(value => value.pathname.endsWith('/broadcast/start')).length, initialStartWrites, 'Reviewing a blocked setup never starts publishing');
  await page.screenshot({ path: path.join(directory, 'go-live-readiness-blocked.png'), fullPage: true });
  await dialog(page).getByRole('region', { name: 'Confirm stream start', exact: true }).waitFor();
  await dialog(page).getByRole('button', { name: 'Back to setup', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'Configure YouTube destination', exact: true }).click();
  await dialog(page).getByLabel('YouTube stream key', { exact: true }).fill(privateKey);
  await dialog(page).getByLabel('Enable YouTube destination', { exact: true }).check();
  await dialog(page).getByRole('button', { name: 'Configure Facebook destination', exact: true }).click();
  await dialog(page).getByLabel('Facebook stream key', { exact: true }).fill(facebookKey);
  await dialog(page).getByLabel('Enable Facebook destination', { exact: true }).check();
  await dialog(page).getByLabel('Enable Instagram destination', { exact: true }).check();
  await dialog(page).getByLabel('Instagram stream URL', { exact: true }).fill(instagramUrl);
  await dialog(page).getByLabel('Instagram stream key', { exact: true }).fill(instagramKey);
  assert.equal(await dialog(page).getByLabel('Instagram stream key', { exact: true }).getAttribute('type'), 'password');
  await panelBounds(page, 'Instagram expanded setup');
  await page.screenshot({ path: path.join(directory, 'go-live-instagram-setup.png'), fullPage: true });
  await dialog(page).getByRole('button', { name: 'Configure Lumen Watch destination', exact: true }).click();
  await dialog(page).getByLabel('Enable Lumen Watch destination', { exact: true }).check();
  assert.equal((await snapshot()).config.watch.enabled, false, 'Inline destination controls remain local edits until saved');
  assert.equal(await dialog(page).getByRole('button', { name: 'Review stream', exact: true }).isDisabled(), true, 'Unsaved setup cannot silently become the live destination set');
  await dialog(page).getByLabel('Stream quality', { exact: true }).selectOption('1080p');
  await dialog(page).getByText('Station defaults', { exact: true }).click();
  const recordingDefault = dialog(page).getByLabel('Record new streams by default', { exact: true });
  await recordingDefault.waitFor({ state: 'visible' });
  assert.equal(await recordingDefault.isChecked(), true);
  await recordingDefault.uncheck();
  assert.equal(await dialog(page).getByLabel('Record with stream', { exact: true }).isChecked(), true, 'Changing a station default never silently changes the current session recording choice');
  await new Promise(resolve => setTimeout(resolve, 6500));
  assert.equal(await dialog(page).getByLabel('Stream quality', { exact: true }).inputValue(), '1080p', 'Background status polling preserves the unsaved quality choice');
  assert.equal(await dialog(page).getByLabel('Enable Lumen Watch destination', { exact: true }).isChecked(), true, 'Background polling preserves the unsaved Watch toggle');
  assert.equal(await recordingDefault.isChecked(), false, 'Background polling preserves the unsaved station recording default');
  assert.equal(await dialog(page).getByLabel('Record with stream', { exact: true }).isChecked(), true, 'Per-session recording stays independent of saved-default hydration');
  if (!await dialog(page).getByLabel('YouTube stream key', { exact: true }).isVisible()) await dialog(page).getByRole('button', { name: 'Configure YouTube destination', exact: true }).click();
  assert.equal(await dialog(page).getByLabel('YouTube stream key', { exact: true }).inputValue(), privateKey, 'Background polling preserves the unsaved write-only key');
  await dialog(page).getByRole('button', { name: 'Configure Instagram destination', exact: true }).click();
  assert.equal(await dialog(page).getByLabel('Instagram stream URL', { exact: true }).inputValue(), instagramUrl, 'Polling preserves the unsaved Instagram URL');
  assert.equal(await dialog(page).getByLabel('Instagram stream key', { exact: true }).inputValue(), instagramKey);
  await dialog(page).getByRole('button', { name: 'Configure YouTube destination', exact: true }).click();
  assert.equal((await snapshot()).config.profile, '720p', 'Quality remains saved at the original profile until explicit Save setup');
  assert.equal((await snapshot()).config.recordOnStart, true, 'An unsaved default has not changed station settings');
  await recordingDefault.check();
  await dialog(page).getByText('Station defaults', { exact: true }).click();
  assert.equal(await recordingDefault.isVisible(), false);
  await dialog(page).getByLabel('Stream quality', { exact: true }).selectOption('720p');
  await dialog(page).getByRole('button', { name: 'Save setup', exact: true }).click(); await until(async () => { const value = await snapshot(); return value.config.watch.enabled && value.config.destinations.every(destination => destination.configured && destination.enabled); }, 'masked inline destination setup is saved');
  await dialog(page).getByText('Setup saved', { exact: true }).waitFor();
  assert.equal(await dialog(page).getByRole('button', { name: 'Save setup', exact: true }).count(), 0, 'Save setup disappears after the explicit save is acknowledged');
  assert.equal(await dialog(page).getByLabel('YouTube stream key', { exact: true }).inputValue(), ''); assert.ok(!JSON.stringify(await snapshot()).includes(privateKey)); assert.ok(!JSON.stringify(await snapshot()).includes(facebookKey));
  assert.equal((await fixtureStats()).spawned.filter(value => ['youtube', 'facebook', 'instagram'].includes(value.kind)).length, 0, 'Enabling test destinations does not connect before explicit Go Live');
  await dialog(page).getByRole('button', { name: 'Configure Instagram destination', exact: true }).click();
  assert.equal(await dialog(page).getByLabel('Instagram stream key', { exact: true }).inputValue(), '');
  assert.equal(await dialog(page).getByLabel('Instagram stream URL', { exact: true }).inputValue(), instagramUrl);
  assert.ok(!JSON.stringify(await snapshot()).includes(instagramKey));
  await dialog(page).getByRole('button', { name: 'Configure Instagram destination', exact: true }).click();
  await page.screenshot({ path: path.join(directory, 'go-live-unified-desktop.png'), fullPage: true });
  await unifiedSetup(page, 'Desktop saved unified setup');
  const youtubeSetup = dialog(page).getByRole('button', { name: 'Configure YouTube destination', exact: true });
  if (await youtubeSetup.getAttribute('aria-expanded') === 'true') await youtubeSetup.click();
  const readinessDetails = dialog(page).getByRole('button', { name: 'Show readiness details', exact: true });
  await readinessDetails.click(); await dialog(page).getByRole('button', { name: 'Hide readiness details', exact: true }).click();
  await panelBounds(page, 'Desktop saved ready setup');
  await page.screenshot({ path: path.join(directory, 'go-live-ready-desktop.png'), fullPage: true });
  await dialog(page).getByRole('button', { name: 'Copy Lumen Watch link', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.__broadcastCopied.at(-1)), { text: `${relayOrigin}/watch/live`, active: true });
  const startWrites = mutations.filter(value => value.pathname.endsWith('/broadcast/start')).length;
  await dialog(page).getByLabel('Record with stream', { exact: true }).uncheck();
  await dialog(page).getByRole('button', { name: 'Review stream', exact: true }).click(); await dialog(page).getByRole('heading', { name: 'Ready to go live?', exact: true }).waitFor();
  assert.equal(await dialog(page).locator('.broadcast-confirmation dl').getByText('Local recording', { exact: true }).count(), 0, 'Unchecked recording omits the irrelevant confirmation summary row');
  assert.equal(await dialog(page).getByLabel('Service recording name', { exact: true }).count(), 0, 'Unchecked recording hides the recording-name field');
  assert.equal((await status()).state, 'offline', 'Setup, sharing and review leave the offline engine untouched');
  await page.screenshot({ path: path.join(directory, 'go-live-review-no-recording.png'), fullPage: true });
  await dialog(page).getByRole('button', { name: 'Back to setup', exact: true }).click(); assert.equal(mutations.filter(value => value.pathname.endsWith('/broadcast/start')).length, startWrites);
  checks.push('One Go Live setup view exposes quality and per-session recording without tabs; station defaults stay optional and independent, unsaved defaults/keys/toggles/quality survive polling, inline changes require explicit Save setup, all three platform keys stay write-only, readiness blocks missing destinations, and review/share never starts publishing; all platform traffic is constructor-rewritten to isolated loopback TLS receivers');
  await dialog(page).getByLabel('Record with stream', { exact: true }).check();
  await dialog(page).getByRole('button', { name: 'Review stream', exact: true }).click();
  await dialog(page).locator('.broadcast-confirmation dl').getByText('Local recording', { exact: true }).waitFor();
  await dialog(page).getByLabel('Service recording name', { exact: true }).fill('Broadcast service fixture');
  await page.keyboard.press('Control+Enter'); assert.equal(mutations.filter(value => value.pathname.endsWith('/broadcast/start')).length, startWrites);
  if (process.env.LUMEN_REHEARSAL_COMPETING_ENCODE === '1') {
    // Extra generated 1080p recording approximates a competing encode workload;
    // it does not launch TikTok, touch devices, or publish any media externally.
    await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 1920; canvas.height = 1080;
      const context = canvas.getContext('2d', { alpha: false }); let frame = 0;
      const timer = setInterval(() => {
        context.fillStyle = '#263f62'; context.fillRect(0, 0, 1920, 1080);
        context.fillStyle = '#ec9563'; context.fillRect((frame++ * 17) % 1800, 300, 120, 480);
      }, 1000 / 30);
      const stream = canvas.captureStream(30), recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 6000000 });
      const stats = { chunks: 0, bytes: 0, failed: false };
      recorder.ondataavailable = event => { stats.chunks++; stats.bytes += event.data.size; };
      recorder.onerror = () => { stats.failed = true; }; recorder.start(500);
      window.__competingEncode = { stats, stop: () => { recorder.stop(); clearInterval(timer); stream.getTracks().forEach(track => track.stop()); } };
    });
  }
  await dialog(page).getByRole('button', { name: 'Go Live', exact: true }).click();
  const startupSamples = []; let sampledAt = 0;
  const active = await until(async () => {
    const value = await snapshot();
    if (Date.now() - sampledAt > 2000) {
      sampledAt = Date.now(); const diagnostic = await json(await admin.request.get(`${base}/api/studio/diagnostics`));
      startupSamples.push({ at: sampledAt, status: diagnostic.status, timing: diagnostic.renderer?.timing, rendererBroadcast: diagnostic.renderer?.broadcast, broadcast: diagnostic.broadcast });
      await fs.writeFile(path.join(directory, 'stream-startup.json'), JSON.stringify(startupSamples, null, 2));
    }
    return value.session?.watch.state === 'live' && value.session.destinations.every(destination => destination.state === 'live') && value.session.chunks > 0 && value;
  }, 'managed Program reaches all three actual local RTMPS receivers and the independent Watch relay', 90000);
  assert.ok(active.session.destinations.every(destination => destination.retries === 0), 'No real TLS destination repeatedly reconnects');
  const tlsStats = await fixtureStats(); assert.equal(tlsStats.tlsDials.length, 3); assert.ok(tlsStats.tlsDials.every(value => value.connected && value.authorized && value.certificateVerification && !value.errorCode), 'All three platform egress connections retain real CA/hostname verification');
  assert.equal(active.production.recording.name, 'Broadcast service fixture'); const recordingId = active.production.recording.id;
  assert.deepEqual(await production(), before, 'Starting a broadcast/recording never changes Program, scene layers or Main audio');
  if (process.env.LUMEN_TEST_UPDATE_BANNER === '1') {
    await page.route('**/api/access/status', route => route.fulfill({ json: { managed:true,admitted:true,productionAllowed:true,checking:false,version:'1.1.2',update:{required:true,release:{version:'1.2.0',download_url:'https://example.invalid/lumen',notes:'Diagnostic update'}} } }));
    await page.evaluate(async () => { await document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('access').load(); });
    await page.locator('.update-banner--required').waitFor();
    assert.equal((await status()).recording.id,recordingId);
    checks.push('Required update banner appears during live projection, recording and streaming without replacing Studio');
  }

  await until(async () => await dialog(page).locator('[data-destination="watch"]').getAttribute('data-state') === 'live', 'operator status reflects actual HLS readiness');
  assert.equal(await dialog(page).getByRole('button', { name: 'Preview Program', exact: true }).count(), 0, 'Automatic Program preview needs no extra toggle or click');
  await until(async () => await dialog(page).locator('.broadcast-program-monitor video').evaluate(video => video.readyState >= 2 && video.muted && video.videoWidth > 100), 'actual Program monitor connects automatically and muted');
  assert.deepEqual(await dialog(page).locator('.broadcast-program-monitor video').evaluate(video => [video.videoWidth, video.videoHeight]), [640, 360], 'The muted operator monitor is lightweight and does not decode the full Program output');
  assert.equal(await page.locator('.preview-panel video.studio-video, .program-panel video.studio-video').count(), 0, 'Covered silent monitors release their redundant video encoders');
  await page.screenshot({ path: path.join(directory, 'broadcast-live-program-preview.png'), fullPage: true });
  await close(); assert.equal(await page.locator('.broadcast-program-monitor video').count(), 0, 'Closing the panel releases its monitor peer');
  await until(async () => await page.locator('.program-panel video.studio-video').evaluate(video => video.readyState >= 2 && video.srcObject?.getAudioTracks().some(track => !track.muted)), 'Closing Go Live restores the regular Program monitor');
  await until(async () => await page.locator('.preview-panel video.studio-video').evaluate(video => video.readyState >= 2), 'Closing Go Live restores Preview');
  // Exercise headphone monitoring without playing the generated tone aloud.
  await page.locator('.program-panel video.studio-video').evaluate(video => { video.volume = 0; });
  await page.getByTitle('Monitor audio — use headphones', { exact: true }).click();
  const monitoredTrack = await page.locator('.program-panel video.studio-video').evaluate(video => video.srcObject.getAudioTracks()[0].id);
  await open();
  assert.equal(await page.locator('.preview-panel video.studio-video').count(), 0);
  assert.equal(await page.locator('.program-panel video.studio-video').evaluate(video => !video.muted && video.srcObject.getAudioTracks()[0].id), monitoredTrack, 'Opening Go Live preserves an explicitly enabled headphone connection');
  await close(); await page.getByTitle('Mute monitoring', { exact: true }).click();
  await navigate(page, '/'); await page.getByRole('button', { name: 'Open Go Live controls', exact: true }).waitFor(); await open();
  await until(async () => await dialog(page).locator('.broadcast-program-monitor video').evaluate(video => video.readyState >= 2 && video.muted && video.videoWidth > 100), 'Reopening Go Live automatically reconnects the muted Program preview');
  watchPage = await viewer.newPage(); watchPage.on('pageerror', error => errors.push(error.message)); watchPage.on('request', request => publicRequests.push(request.url())); watchPage.on('console', message => { if (['error', 'warning'].includes(message.type())) publicConsole.push(message.text()); }); await watchPage.bringToFront(); await watchPage.goto(`${relayOrigin}/watch/live`);
  await publicPixel('red');
  if (process.env.LUMEN_BROADCAST_REMOTE_LOAD === '1') {
    const paired = await json(await admin.request.post(`${base}/api/mobile/manage/pair`, { headers: { Origin: base }, data: { permissions: { studio: true, channels: false, audio: false } } }));
    const remoteContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    assert.equal((await remoteContext.request.post(`${base}/api/mobile/session`, { headers: { Origin: base }, data: { code: paired.code, name: 'Streaming rehearsal remote' } })).status(), 200);
    const remote = await remoteContext.newPage(); await remote.goto(`${base}/remote`);
    await until(() => remote.getByLabel('Muted live Program monitor', { exact: true }).evaluate(v => v.readyState >= 2 && !v.paused), 'remote Program during streaming');
    await until(() => remote.locator('.mobile-scene-tile canvas.painted').count().then(n => n >= 2), 'remote scene previews during streaming');
    checks.push('Paired remote receives Program and rendered scenes alongside projection, recording and local RTMPS/HLS streaming');
  }
  const projectionMotion = await sampleProjector();
  if (process.env.LUMEN_REHEARSAL_COMPETING_ENCODE === '1') {
    const competing = await page.evaluate(() => window.__competingEncode.stats);
    assert.equal(competing.failed, false); assert.ok(competing.chunks > 5 && competing.bytes > 10000, 'The extra generated 1080p encoder stays active throughout the rehearsal');
    checks.push(`Additional generated 1080p recording produced ${competing.chunks} chunks during the streaming rehearsal`);
  }
  const profile = await processProfile();
  const platforms = await Promise.all(['youtube', 'facebook', 'instagram'].map(name => verifyPlatform(name, 1)));
  assert.equal(await watchPage.locator('video').evaluate(video => !window.Hls?.isSupported() || video.currentSrc.startsWith('blob:')), true, 'A capable MSE player is preferred over Chromium’s unreliable native HLS maybe claim');
  const energy = await verifyHlsAudio(); await watchPage.screenshot({ path: path.join(directory, 'broadcast-independent-public-live.png'), fullPage: true });
  assert.equal((await viewer.request.get(`${relayOrigin}/api/studio`)).status(), 404); assert.equal((await anonymous.request.get(`${base}/api/studio/broadcast`)).status(), 401);
  checks.push(`All three real loopback RTMPS/FLV destinations plus HLS decode 720p H.264/AAC and stereo Main audio (${energy.map(value => value.toFixed(3)).join('/')}) with zero retries, one shared encode and a 720p streaming input; automatic muted monitor releases/reconnects`);
  await command({ type: 'take', sceneId: 'blue_program' }); await publicPixel('blue'); const switched = await production(); assert.equal(switched.mainAudioSourceId, before.mainAudioSourceId); assert.deepEqual(switched.sources, before.sources); await verifyHlsAudio();
  await dialog(page).getByRole('button', { name: 'Stop Lumen Watch destination', exact: true }).click();
  await until(async () => (await snapshot()).session.watch.state === 'stopped', 'destination-only stop is honest'); assert.equal((await status()).recording.id, recordingId);
  await dialog(page).locator('.broadcast-notice-inline').getByText(/Lumen Watch was stopped.*Still sending to YouTube and Facebook and Instagram/).waitFor();
  await dialog(page).getByRole('button', { name: 'Retry Lumen Watch destination', exact: true }).click(); await until(async () => (await snapshot()).session.watch.state === 'live', 'retry reconnects the real HLS relay', 60000);
  assert.equal((await status()).recording.id, recordingId); assert.deepEqual((await production()).sources, before.sources);
  const ongoing = await snapshot(); assert.ok(ongoing.session.destinations.every(destination => destination.state === 'live' && destination.retries === 0), 'Watch Stop/Retry never disrupts any active platform');
  const fanout = await fixtureStats(); assert.equal(fanout.spawned.filter(value => value.kind === 'encoder').length, 1); assert.equal(fanout.spawned.filter(value => value.kind === 'youtube').length, 1); assert.equal(fanout.spawned.filter(value => value.kind === 'facebook').length, 1); assert.equal(fanout.spawned.filter(value => value.kind === 'instagram').length, 1);
  checks.push('Manual Studio scene switching reaches the public HLS picture while Main audio persists; stopping/retrying one destination leaves the independent recording and production sources running');
  await close(page);
  operatorPage = await operator.newPage(); await instrument(operatorPage); await operatorPage.goto(`${base}/studio`); await open(operatorPage);
  assert.equal(await dialog(operatorPage).getByRole('navigation').count(), 0);
  assert.equal(await dialog(operatorPage).getByLabel('Stream quality', { exact: true }).isVisible(), true); assert.equal(await dialog(operatorPage).getByLabel('Stream quality', { exact: true }).isDisabled(), true); assert.equal((await operator.request.put(`${base}/api/studio/broadcast/config`, { data: { profile: '1080p' } })).status(), 403);
  await dialog(operatorPage).getByRole('button', { name: 'End stream', exact: true }).click();
  await dialog(operatorPage).getByRole('region', { name: 'Confirm stream end', exact: true }).waitFor();
  assert.equal(await dialog(operatorPage).getByRole('radio', { name: 'Keep recording when ending stream', exact: true }).isChecked(), true);
  await dialog(operatorPage).getByRole('button', { name: 'End stream', exact: true }).click(); await until(async () => (await snapshot()).session.state === 'stopped', 'operator ends the broadcast with default keep-recording');
  assert.equal((await status()).recording.id, recordingId); assert.equal((await status()).state, 'running'); await until(async () => (await (await fetch(`${relayOrigin}/api/watch/live`)).json()).status === 'offline', 'independent public relay visibly goes Offline');
  assert.deepEqual(await production(), switched);
  await page.bringToFront(); await page.locator('.stream-alert').getByText('Stream ended', { exact: true }).waitFor();
  await operatorPage.bringToFront();
  checks.push('Non-admin Studio operators can end a session but cannot change credentials; Keep recording is the default and leaves the same recording and engine running');
  // The second profile must carry moving Program content for the whole sample;
  // decoding a fraction of a second of the static blue scene is not a rehearsal.
  await command({ type: 'take', sceneId: 'red_program' });
  const fullHdState = await production();
  await json(await admin.request.put(`${base}/api/studio/broadcast/config`, { data: { profile: '1080p' } }));
  await unifiedSetup(operatorPage, 'Operator setup after ending the stream');
  await dialog(operatorPage).getByLabel('Record with stream', { exact: true }).uncheck();
  await dialog(operatorPage).getByRole('button', { name: 'Review stream', exact: true }).click();
  await dialog(operatorPage).getByRole('heading', { name: 'Ready to go live?', exact: true }).waitFor();
  assert.equal(await dialog(operatorPage).locator('.broadcast-confirmation dl').getByText('Local recording', { exact: true }).count(), 0);
  assert.equal(await dialog(operatorPage).getByLabel('Service recording name', { exact: true }).count(), 0);
  assert.equal(await dialog(operatorPage).locator('.broadcast-program-monitor video').count(), 0, 'Entering confirmation releases the automatic monitor');
  await dialog(operatorPage).getByRole('button', { name: 'Go Live', exact: true }).click();
  await until(async () => (await snapshot()).session.watch.state === 'live', 'second session reuses the already-running local recording', 60000); assert.equal((await status()).recording.id, recordingId);
  const fullSize = await until(async () => (await fixtureStats()).receivers.find(value => value.name === 'youtube' && value.number === 2 && value.bytes > 10000), '1080p platform receives media');
  const fullProbe = await ff(['-hide_banner', '-i', path.join(directory, 'local-rtmps', fullSize.filename), '-t', '0.1', '-f', 'null', '-']);
  assert.match(fullProbe.diagnostics, /Video: h264[^\n]*1920x1080/);
  assert.match(fullProbe.diagnostics, /Audio: aac[^\n]*stereo/);
  const projectionMotion1080 = await sampleProjector('1080p');
  const profile1080 = await processProfile('1080p');
  const platforms1080 = await Promise.all(['youtube', 'facebook', 'instagram'].map(name => verifyPlatform(name, 2, '1080p')));
  const fullHdEnergy = await verifyHlsAudio('1080p');
  assert.ok((await snapshot()).session.destinations.every(destination => destination.state === 'live' && destination.retries === 0), 'All 1080p loopback destinations stay live without retrying throughout the motion sample');
  checks.push(`${sampleSeconds}s of moving Program projection, local recording, three loopback RTMPS destinations and independent HLS at 1080p; generated stereo Main audio ${fullHdEnergy.map(value => value.toFixed(3)).join('/')}`);
  const minimumRecordingMs = Date.now() - Date.parse(active.production.recording.createdAt);
  await dialog(operatorPage).getByRole('button', { name: 'End stream', exact: true }).click(); await dialog(operatorPage).getByRole('radio', { name: 'Stop recording when ending stream', exact: true }).check(); await dialog(operatorPage).getByRole('button', { name: 'End stream', exact: true }).click();
  await until(async () => (await snapshot()).session.state === 'stopped' && !(await status()).recording, 'explicit stop-both ends the recording without stopping Studio');
  const recording = await until(async () => (await recordingList()).find(value => value.id === recordingId && value.status === 'complete'), 'independent local recording finalizes', 60000);
  assert.ok(recording.bytes > 10000); const file = await admin.request.get(`${base}/api/studio/recordings/${recordingId}/download`); assert.equal(file.status(), 200); const savedRecording = path.join(directory, 'actual-independent-recording.webm'); await fs.writeFile(savedRecording, await file.body());
  const recorded = await ff(['-hide_banner', '-nostats', '-xerror', '-i', savedRecording, '-af', 'silencedetect=noise=-40dB:d=0.25,volumedetect', '-progress', 'pipe:1', '-f', 'null', '-']); assert.match(recorded.diagnostics, /Video:[^\n]*1920x1080/); assert.match(recorded.diagnostics, /Audio:/);
  await fs.writeFile(path.join(directory, 'complete-recording-decode.log'), recorded.diagnostics);
  const recordingMeanVolumeDb = Number(recorded.diagnostics.match(/mean_volume:\s*(-?[\d.]+) dB/)?.[1]);
  const recordingSilence = [...recorded.diagnostics.matchAll(/silence_start:\s*([\d.]+)/g)].map(match => Number(match[1]));
  const recordingDecodeProgress = recorded.output.toString();
  const recordingDecodedMs = Number([...recordingDecodeProgress.matchAll(/^out_time_us=(\d+)$/gm)].at(-1)?.[1]) / 1000;
  const recordingDecodedFrames = Number([...recordingDecodeProgress.matchAll(/^frame=(\d+)$/gm)].at(-1)?.[1]);
  assert.ok(recordingDecodedMs >= minimumRecordingMs - 2000, `Recording is truncated: ${recordingDecodedMs} ms decoded for at least ${minimumRecordingMs} ms of recording`);
  assert.ok(recordingDecodedFrames >= recordingDecodedMs / 1000 * 20, 'The entire recording preserves at least 20 decoded frames per second');
  assert.ok(Number.isFinite(recordingMeanVolumeDb) && recordingMeanVolumeDb > -45, 'The complete recording contains the generated Main audio');
  assert.deepEqual(recordingSilence, [], 'No generated-tone silence longer than 250 ms occurs across either stream, receiver connection or stream restart');
  const recordedMotion = await verifyCameraMotion(savedRecording, 'local Program recording');
  const finalFanout = await fixtureStats(); assert.equal(finalFanout.spawned.filter(value => value.kind === 'encoder').length, 2, 'Each of two broadcast sessions has one actual encoder'); assert.equal(finalFanout.spawned.filter(value => value.kind === 'youtube').length, 2); assert.equal(finalFanout.spawned.filter(value => value.kind === 'facebook').length, 2); assert.equal(finalFanout.spawned.filter(value => value.kind === 'instagram').length, 2);
  assert.deepEqual(await production(), fullHdState); assert.equal((await status()).state, 'running'); assert.deepEqual([digest(await fs.readFile(videoFile)), digest(await fs.readFile(toneFile))], sourceHashes);
  checks.push('Recording-off confirmation hides its row/name and preserves an existing recording on restart; explicit Stop both produces a real seekable video/audio recording while Studio, scene state, original media and Main audio remain intact');
  for (const [width, height] of [[1024, 768], [390, 844]]) {
    await operatorPage.setViewportSize({ width, height }); await panelBounds(operatorPage, `${width}px unified setup`); await unifiedSetup(operatorPage, `${width}px unified setup`);
    await operatorPage.screenshot({ path: path.join(directory, `go-live-unified-${width}.png`), fullPage: true });
    await dialog(operatorPage).getByText('Station defaults', { exact: true }).click();
    assert.equal(await dialog(operatorPage).getByLabel('Record new streams by default', { exact: true }).isVisible(), true);
    assert.equal(await dialog(operatorPage).getByLabel('Record new streams by default', { exact: true }).isDisabled(), true, 'Operators can inspect but cannot alter station defaults');
    await panelBounds(operatorPage, `${width}px optional station defaults`);
    await operatorPage.screenshot({ path: path.join(directory, `go-live-defaults-${width}.png`), fullPage: true });
    await dialog(operatorPage).getByText('Station defaults', { exact: true }).click();
  }
  await close(operatorPage);
  const healthFixture = await json(await admin.request.get(`${base}/api/studio/diagnostics`));
  healthFixture.broadcast.lastFailure = { at: new Date().toISOString(), reason: 'input-stalled', encoder: 'worker-h264', encoderFailure: 'unknown', profile: '720p', destinations: 3, queuedBytes: 1048576, pendingInputBytes: 1048576, maxInputWaitMs: 8100, inputAgeMs: 8100, outputAgeMs: 8100 };
  await operatorPage.route('**/api/studio/diagnostics', route => route.fulfill({ json: healthFixture }));
  await operatorPage.getByRole('button', { name: 'Program health', exact: true }).click();
  const healthPanel = operatorPage.getByRole('dialog', { name: 'Program health', exact: true });
  await healthPanel.getByRole('heading', { name: 'Last stream interruption', exact: true }).waitFor();
  await healthPanel.getByText(/Longest input wait: 8.1 s/).waitFor();
  const healthBounds = await healthPanel.boundingBox();
  assert.ok(healthBounds.x >= -1 && healthBounds.y >= -1 && healthBounds.x + healthBounds.width <= 391 && healthBounds.y + healthBounds.height <= 845, 'Persisted failure details fit the phone viewport with current Program health');
  await operatorPage.screenshot({ path: path.join(directory, 'program-health-last-interruption-390.png'), fullPage: true });
  checks.push('Program health displays a saved interruption with queue/wait measurements inside the phone viewport');
  if (process.env.LUMEN_REHEARSAL_COMPETING_ENCODE === '1') await page.evaluate(() => window.__competingEncode.stop());
  assert.ok(publicRequests.every(url => url.startsWith(relayOrigin) || url.startsWith('blob:')), 'Public playback never depends on the station origin or an external CDN'); assert.deepEqual(errors, []);
  assert.equal(await page.evaluate(() => window.__broadcastCaptureRequests), 1, 'Only the explicit camera connection acquires capture');
  assert.equal(await operatorPage.evaluate(() => window.__broadcastCaptureRequests), 0, 'Monitoring and publishing never acquire a camera implicitly');
  const report = { ok: true, directory, relayOrigin, sampleSeconds, competingEncode: process.env.LUMEN_REHEARSAL_COMPETING_ENCODE === '1', checks, projectionMotion, projectionMotion1080, platforms, platforms1080, encoder: profile.processes.filter(value => value.kind === 'encoder'), encoder1080: profile1080.processes.filter(value => value.kind === 'encoder'), recording: { id: recording.id, bytes: recording.bytes, durationMs: recording.durationMs, completeDecode: true, decodedDurationMs: recordingDecodedMs, minimumRecordingMs, decodedFrames: recordingDecodedFrames, meanVolumeDb: recordingMeanVolumeDb, silenceOver250Ms: recordingSilence, ...recordedMotion }, errors, publicRequests: publicRequests.length };
  await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  for (const [target, name] of [[page, 'broadcast-failure.png'], [operatorPage, 'broadcast-operator-failure.png'], [watchPage, 'broadcast-watch-failure.png']]) if (target && !target.isClosed()) await target.screenshot({ path: path.join(directory, name), fullPage: true }).catch(() => {});
  const publicVideo = watchPage && !watchPage.isClosed() ? await watchPage.locator('video').evaluate(video => ({ paused: video.paused, time: video.currentTime, duration: video.duration, width: video.videoWidth, height: video.videoHeight, ready: video.readyState, network: video.networkState, src: video.currentSrc, visibility: document.visibilityState, native: video.canPlayType('application/vnd.apple.mpegurl'), hls: window.Hls?.isSupported(), error: video.error?.message, buffered: Array.from({ length: video.buffered.length }, (_, index) => [video.buffered.start(index), video.buffered.end(index)]) })).catch(() => null) : null;
  await fs.writeFile(path.join(directory, 'server.log'), logs); const transport = admin ? await fixtureStats().catch(() => null) : null, broadcast = admin ? await snapshot().catch(() => null) : null; await fs.writeFile(path.join(directory, 'transport-failure.json'), JSON.stringify({ broadcast, transport }, null, 2)); console.error(JSON.stringify({ ok: false, directory, error: error.stack, errors, mutations, publicConsole, publicVideo, publicRequests: publicRequests.slice(-15), checks, broadcast, transport, logs: logs.replaceAll(privateKey, '[REDACTED]').replaceAll(facebookKey, '[REDACTED]').replaceAll(instagramKey, '[REDACTED]').slice(-12000) }, null, 2)); process.exitCode = 1;
} finally { if (browser) await browser.close().catch(() => {}); await stopServer(); }
