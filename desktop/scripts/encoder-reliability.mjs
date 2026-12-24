// Isolated desktop startup/receiver regression. No operator station, physical
// capture or streaming credentials are opened. Run GPU tests sequentially.
// Usage: node desktop/scripts/encoder-reliability.mjs --app /Applications/Lumen.app
//        node desktop/scripts/encoder-reliability.mjs --source <Electron.app>
// Defaults: six cold engine launches, three receiver connections per launch,
// six seconds per connection, recording throughout the receiver reloads.
// This measures actual decoded continuity, not guaranteed 1080p delivery.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { prepareSourceSmokeRuntime } from './source-smoke-runtime.mjs';
import { inspectableApp } from './inspectable-app.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'backend/package.json'));
const { _electron } = require('playwright-core');
const run = promisify(execFile), args = process.argv.slice(2);
const sourceMode = args[0] === '--source';
assert.ok(args.length === 2 && ['--app', '--source'].includes(args[0]), 'Usage: encoder-reliability.mjs --app <Lumen.app/executable> | --source <Electron.app/executable>');
function integer(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  assert.ok(Number.isInteger(value) && value >= min && value <= max, `${name} must be an integer from ${min} to ${max}`);
  return value;
}
const cycles = integer('LUMEN_RELIABILITY_CYCLES', 6, 1, 30);
const seconds = integer('LUMEN_RELIABILITY_SECONDS', 6, 3, 120);
const limits = { engineStartMs: 15000, receiverFirstFrameMs: 8000, rendererPauseMs: 1000, receiverGapMs: 1000, minimumFps: 20 };
let executablePath = path.resolve(args[1]);
if (executablePath.endsWith('.app')) executablePath = path.join(executablePath, `Contents/MacOS/${sourceMode ? 'Electron' : 'Lumen'}`);
await fs.access(executablePath);
if (!sourceMode) executablePath = await inspectableApp(executablePath);
const sourceRuntime = sourceMode ? await prepareSourceSmokeRuntime(root) : null;
const resources = sourceRuntime?.resources ?? (process.platform === 'darwin' ? path.resolve(executablePath, '../../Resources') : path.join(path.dirname(executablePath), 'resources'));
const manifest = JSON.parse(await fs.readFile(path.join(resources, 'runtime-manifest.json'), 'utf8'));
assert.equal(manifest.platform, process.platform); assert.equal(manifest.arch, process.arch);
function resource(relative) {
  const resolved = path.resolve(resources, relative);
  assert.ok(resolved.startsWith(resources + path.sep), 'Bundled runtime remains inside resources');
  return resolved;
}
const ffmpeg = resource(manifest.ffmpegRelativePath), chromium = resource(manifest.chromiumRelativePath);
await fs.access(ffmpeg); await fs.access(chromium);
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$|VITE_|SUPABASE_|POWERSYNC_)/i.test(key)));
for (const key of Object.keys(environment)) if (key.toLowerCase() === 'path') delete environment[key];
environment.PATH = process.platform === 'win32' ? `${process.env.SystemRoot || 'C:\\Windows'}\\System32;${process.env.SystemRoot || 'C:\\Windows'}` : '/usr/bin:/bin:/usr/sbin:/sbin';
const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-encoder-reliability-')));
const stationDirectory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-desktop-smoke-reliability-')));
const report = { mode: sourceMode ? 'source' : 'packaged', executablePath, resources, chromium, stationDirectory, cycles, seconds, limits,
  sourceLockSha256: sourceRuntime?.sourceLockSha256, startedAt: Date.now(), results: [], pageErrors: [], success: false };
await fs.writeFile(path.join(directory, 'run.json'), JSON.stringify(report, null, 2));
console.log(`[encoder reliability] ${report.mode}; ${cycles} launches × 3 connections × ${seconds}s; artifacts: ${directory}`);
let application, page, output, base, cookie, logs = '', phase = 'launch', monitoring = false, monitorTask, fatal, lastDiagnostics;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function healthy() { if (fatal) throw fatal; }
async function until(fn, label, timeout = 30000) {
  const deadline = Date.now() + timeout; let last;
  while (Date.now() < deadline) {
    healthy();
    try { const value = await fn(); if (value) return value; } catch (error) { last = error; }
    await sleep(100);
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
// Node fetch and a copied disposable cookie keep diagnostics independent of a
// stalled operator renderer. Neither cookies nor secrets are written to traces.
async function api(endpoint, data, method = data === undefined ? 'GET' : 'POST') {
  const response = await fetch(`${base}/api/${endpoint}`, { method, signal: AbortSignal.timeout(endpoint.startsWith('studio/engine/') ? 30000 : 5000),
    headers: { Cookie: cookie, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  const body = await response.text();
  assert.ok(response.ok, `${method} ${endpoint}: ${response.status} ${body}`);
  return JSON.parse(body);
}
let cycleStarted = 0, expectRunning = false;
async function monitor() {
  while (monitoring) {
    const at = Date.now();
    try {
      const diagnostics = await api('studio/diagnostics'); lastDiagnostics = diagnostics;
      await fs.appendFile(path.join(directory, 'diagnostics.jsonl'), JSON.stringify({ at, phase, elapsedMs: Date.now() - at, diagnostics }) + '\n');
      if (expectRunning && diagnostics.status?.state === 'error') fatal ??= new Error(`${phase}: engine entered error: ${diagnostics.status.error}`);
      const timing = diagnostics.renderer?.timing;
      if (expectRunning && timing?.lastPauseAt >= cycleStarted && timing.longestPauseMs >= limits.rendererPauseMs) fatal ??= new Error(`${phase}: renderer paused for ${Math.round(timing.longestPauseMs)} ms`);
      const heartbeat = diagnostics.rendererHealth?.heartbeat;
      if (expectRunning && heartbeat?.longestGapMs >= limits.rendererPauseMs) fatal ??= new Error(`${phase}: renderer heartbeat gap was ${heartbeat.longestGapMs} ms`);
    } catch (error) {
      await fs.appendFile(path.join(directory, 'diagnostics.jsonl'), JSON.stringify({ at, phase, error: error.message }) + '\n');
      if (expectRunning) fatal ??= new Error(`${phase}: diagnostics unavailable: ${error.message}`);
    }
    await sleep(Math.max(0, 500 - (Date.now() - at)));
  }
}

// Install before navigation/connection: early stalls are part of the sample.
// requestVideoFrameCallback measures frames presented by the real receiver;
// tiny pixel samples independently reject a clock that advances on a still image.
function frameInstrumentation() {
  const startedAt = Date.now(), records = new Map();
  function observe(video) {
    if (records.has(video)) return;
    const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 18;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const value = { attachedAt: Date.now(), firstAt: null, lastAt: null, frames: 0, gaps: [], gapEvents: [], pictureChanges: 0, pixels: null, sampledAt: 0, lastPictureChangeAt: null, longestPictureHoldMs: 0, resolutions: new Map() };
    records.set(video, value);
    function frame() {
      const now = Date.now();
      if (value.firstAt === null) value.firstAt = now;
      if (value.lastAt !== null && value.gaps.length < 20000) value.gaps.push(now - value.lastAt);
      if (value.lastAt !== null && now - value.lastAt > 100 && value.gapEvents.length < 256) value.gapEvents.push({ at: now, gapMs: now - value.lastAt });
      value.lastAt = now; value.frames++;
      const key = `${video.videoWidth}x${video.videoHeight}`;
      value.resolutions.set(key, (value.resolutions.get(key) ?? 0) + 1);
      if (now - value.sampledAt >= 100 && context) {
        try {
          context.drawImage(video, 0, 0, 32, 18);
          const pixels = context.getImageData(0, 0, 32, 18).data;
          if (value.pixels && pixels.some((pixel, index) => Math.abs(pixel - value.pixels[index]) > 20)) {
            value.pictureChanges++;
            value.longestPictureHoldMs = Math.max(value.longestPictureHoldMs, now - value.lastPictureChangeAt);
            value.lastPictureChangeAt = now;
          }
          value.lastPictureChangeAt ??= now;
          value.pixels = pixels;
        } catch { /* A missing decoded picture will fail the motion gate. */ }
        value.sampledAt = now;
      }
      video.requestVideoFrameCallback(frame);
    }
    video.requestVideoFrameCallback(frame);
  }
  new MutationObserver(() => document.querySelectorAll('video').forEach(observe)).observe(document, { childList: true, subtree: true });
  document.querySelectorAll('video').forEach(observe);
  window.__encoderReliability = () => [...records].filter(([video]) => video.isConnected).map(([video, value]) => {
    const now = Date.now(), gaps = [...value.gaps, ...(value.lastAt === null ? [] : [now - value.lastAt])].sort((a, b) => a - b);
    return { startedAt, attachedAt: value.attachedAt, firstAt: value.firstAt, lastAt: value.lastAt, frames: value.frames,
      firstFrameMs: value.firstAt === null ? null : value.firstAt - startedAt, elapsedMs: now - startedAt,
      fps: value.firstAt === null ? 0 : (value.frames - 1) * 1000 / Math.max(1, now - value.firstAt),
      longestGapMs: gaps.at(-1) ?? 0, p95GapMs: gaps[Math.floor((gaps.length - 1) * .95)] ?? 0,
      gapsOver250Ms: gaps.filter(gap => gap > 250).length, gapsOver500Ms: gaps.filter(gap => gap > 500).length,
      gapEvents: value.gapEvents,
      pictureChanges: value.pictureChanges, width: video.videoWidth, height: video.videoHeight,
      longestPictureHoldMs: Math.max(value.longestPictureHoldMs, value.lastPictureChangeAt === null ? now - startedAt : now - value.lastPictureChangeAt),
      paused: video.paused, readyState: video.readyState, resolutions: Object.fromEntries(value.resolutions),
      decodedFrames: video.getVideoPlaybackQuality().totalVideoFrames, droppedFrames: video.getVideoPlaybackQuality().droppedVideoFrames };
  });
}
async function frameSample() {
  let timer;
  try {
    return await Promise.race([output.evaluate(() => window.__encoderReliability?.()[0] ?? null),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${phase}: receiver diagnostics did not respond within 2 s`)), 2000); })]);
  } finally { clearTimeout(timer); }
}
async function waitFrames(connectionStarted) {
  const value = await until(async () => { const value = await frameSample(); return value?.frames >= 2 && value; }, `${phase}: first decoded frames`, limits.receiverFirstFrameMs + 1000);
  assert.ok(value.firstAt - connectionStarted < limits.receiverFirstFrameMs, `${phase}: first frame took ${value.firstAt - connectionStarted} ms`);
  return value;
}
async function measure(connectionStarted) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) { healthy(); await sleep(100); }
  const sample = await frameSample(); healthy();
  const value = { phase, connectionStarted, ...sample, firstFrameFromActionMs: sample.firstAt - connectionStarted };
  report.results.push(value);
  await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
  assert.equal(sample.paused, false, `${phase}: receiver is playing`);
  assert.ok(sample.frames >= seconds * limits.minimumFps && sample.fps >= limits.minimumFps, `${phase}: ${sample.fps.toFixed(1)} presented fps, ${sample.frames} frames`);
  assert.ok(sample.longestGapMs < limits.receiverGapMs, `${phase}: receiver stopped presenting for ${sample.longestGapMs} ms`);
  assert.ok(sample.pictureChanges >= 3, `${phase}: moving pixels did not advance`);
  assert.ok(sample.longestPictureHoldMs < limits.receiverGapMs, `${phase}: decoded motion held for ${sample.longestPictureHoldMs} ms`);
  console.log(`[encoder reliability] ${phase}: first frame ${value.firstFrameFromActionMs} ms; ${sample.width}×${sample.height}, ${sample.fps.toFixed(1)} fps; longest gap ${sample.longestGapMs} ms`);
}
async function generateMedia() {
  const media = path.join(stationDirectory, 'station', 'media');
  await fs.mkdir(path.join(media, 'backgrounds'), { recursive: true });
  await fs.mkdir(path.join(media, 'music'), { recursive: true });
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30', '-t', '6', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p', path.join(media, 'backgrounds', 'reliability.mp4')], { env: environment, timeout: 60000 });
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '6', '-ac', '2', '-c:a', 'pcm_s16le', path.join(media, 'music', 'reliability.wav')], { env: environment, timeout: 30000 });
  const state = await api('studio');
  state.sources = [
    { id: 'reliability_motion', name: 'Generated motion', kind: 'video', url: 'media/backgrounds/reliability.mp4', loop: true, audio: { muted: true, volume: 1, mode: 'follow', delayMs: 0 } },
    { id: 'reliability_audio', name: 'Generated tone', kind: 'audio', url: 'media/music/reliability.wav', loop: true, audio: { muted: false, volume: .5, mode: 'follow', delayMs: 0 } },
  ];
  state.scenes = [{ id: 'reliability_scene', name: 'Generated reliability fixture', background: '#000000', layers: [{ id: 'reliability_layer', name: 'Motion', kind: 'source', sourceId: 'reliability_motion', visible: true, locked: false, x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'cover', text: '', color: '#ffffff', background: '#00000000', fontSize: 72, fontWeight: 500, align: 'center', radius: 0 }] }];
  state.previewSceneId = 'reliability_scene'; state.mainAudioSourceId = 'reliability_audio'; state.masterMuted = false;
  await api('studio', state, 'PUT');
  let current = await api('studio');
  await api('studio/command', { revision: current.revision, command: { type: 'set-main-audio', sourceId: 'reliability_audio' } });
  current = await api('studio');
  await api('studio/command', { revision: current.revision, command: { type: 'take', sceneId: 'reliability_scene', transition: 'cut' } });
}

try {
  application = await _electron.launch({ executablePath, args: [...(sourceMode ? [path.join(root, 'desktop')] : []), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio'], env: { ...environment, LUMEN_DESKTOP_SMOKE_DIR: stationDirectory, ...(sourceMode ? { LUMEN_DESKTOP_RESOURCES: resources } : {}) }, timeout: 90000 });
  for (const stream of [application.process().stdout, application.process().stderr]) stream?.on('data', bytes => { logs = (logs + bytes.toString()).slice(-200000); });
  assert.equal(await application.evaluate(({ app }) => app.isPackaged), !sourceMode);
  report.electron = await application.evaluate(() => process.versions.electron);
  if (sourceMode) assert.equal(report.electron, JSON.parse(await fs.readFile(path.join(root, 'desktop/package.json'), 'utf8')).devDependencies.electron, 'Use the pinned Electron runtime');
  const userData = await application.evaluate(({ app }) => app.getPath('userData'));
  assert.ok(path.resolve(userData).startsWith(stationDirectory + path.sep), 'Only disposable Electron storage may be used');
  await application.context().addInitScript(frameInstrumentation);
  page = await application.firstWindow(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => report.pageErrors.push({ phase, message: error.message }));
  await page.getByRole('heading', { name: 'Sign in to your station', exact: true }).waitFor({ timeout: 90000 });
  base = new URL(page.url()).origin; assert.equal(new URL(base).hostname, '127.0.0.1');
  await page.getByLabel('Username', { exact: true }).fill('admin'); await page.getByLabel('Password', { exact: true }).fill('admin');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
  const mainWindow = await application.browserWindow(page);
  cookie = await mainWindow.evaluate(async (window, base) => (await window.webContents.session.cookies.get({ url: base })).map(value => `${value.name}=${value.value}`).join('; '), base);
  await mainWindow.dispose(); assert.ok(cookie, 'A disposable station session is available');
  assert.deepEqual((await api('studio')).sources, [], 'The test must start with an empty station');
  await generateMedia();
  monitoring = true; monitorTask = monitor();
  for (let cycle = 1; cycle <= cycles; cycle++) {
    phase = `cycle-${cycle}/engine-start`; cycleStarted = Date.now();
    await api('studio/engine/start', {});
    await until(async () => (await api('studio/status')).state === 'running', `${phase}: renderer running`, limits.engineStartMs);
    const startMs = Date.now() - cycleStarted; expectRunning = true;
    report.results.push({ phase, startMs });
    assert.ok(startMs < limits.engineStartMs, `${phase}: startup took ${startMs} ms`);
    await until(async () => (await api('studio/status')).levels.master > .01, `${phase}: generated Main audio`, 5000);
    phase = `cycle-${cycle}/initial-output`;
    const opened = application.waitForEvent('window');
    await page.getByRole('button', { name: 'Open Outputs', exact: true }).click();
    await page.getByRole('button', { name: 'Set up Program screen', exact: true }).click();
    const connectionStarted = Date.now();
    await page.getByRole('button', { name: 'Open output', exact: true }).click();
    output = await opened; output.setDefaultTimeout(10000);
    output.on('pageerror', error => report.pageErrors.push({ phase, message: error.message }));
    await output.waitForURL(url => url.pathname === '/studio/output/program');
    await page.getByRole('dialog', { name: 'Outputs', exact: true }).press('Escape');
    await waitFrames(connectionStarted);
    const recordingStarted = Date.now();
    const recording = await api('studio/recordings', { name: `Reliability cycle ${cycle}` });
    await until(async () => (await api('studio/status')).recording?.bytes > 0, `${phase}: recording data`, 10000);
    report.results.push({ phase: `cycle-${cycle}/recording-start`, startMs: Date.now() - recordingStarted, recordingId: recording.id });
    await measure(connectionStarted);
    for (let reload = 1; reload <= 2; reload++) {
      phase = `cycle-${cycle}/output-reload-${reload}`;
      const connectedAt = Date.now(); await output.reload({ waitUntil: 'domcontentloaded' });
      await waitFrames(connectedAt); await measure(connectedAt);
    }
    phase = `cycle-${cycle}/recording-stop`;
    const expectedRecordingMs = Date.now() - recordingStarted;
    await api(`studio/recordings/${recording.id}/stop`, {});
    await until(async () => (await api('studio/recordings')).some(item => item.id === recording.id && item.status === 'complete'), 'recording finalized', 60000);
    const filename = path.join(stationDirectory, 'station', 'recordings', recording.id, 'recording.webm');
    await fs.access(filename);
    // Decode the complete recording, including both receiver reloads. A clean
    // opening second cannot hide damaged frames or silence later in the file.
    const decoded = await run(ffmpeg, ['-hide_banner', '-nostats', '-xerror', '-i', filename, '-af', 'silencedetect=noise=-40dB:d=0.25,volumedetect', '-progress', 'pipe:1', '-f', 'null', '-'], { env: environment, timeout: 120000 });
    assert.match(decoded.stderr, /Video:/, 'Final recording decodes video'); assert.match(decoded.stderr, /Audio:/, 'Final recording includes Main audio');
    await fs.writeFile(path.join(directory, `cycle-${cycle}-recording-decode.log`), decoded.stderr);
    const meanVolumeDb = Number(decoded.stderr.match(/mean_volume:\s*(-?[\d.]+) dB/)?.[1]);
    const silence = [...decoded.stderr.matchAll(/silence_start:\s*([\d.]+)/g)].map(match => Number(match[1]));
    const decodedDurationMs = Number([...decoded.stdout.matchAll(/^out_time_us=(\d+)$/gm)].at(-1)?.[1]) / 1000;
    const decodedFrames = Number([...decoded.stdout.matchAll(/^frame=(\d+)$/gm)].at(-1)?.[1]);
    report.results.push({ phase, recordingId: recording.id, decodedCompleteRecording: true, decodedDurationMs, decodedFrames, expectedRecordingMs, meanVolumeDb, silenceOver250Ms: silence });
    assert.ok(decodedDurationMs >= expectedRecordingMs - 2000, `Final recording was truncated: ${decodedDurationMs} ms decoded for ${expectedRecordingMs} ms of recording`);
    assert.ok(decodedFrames >= decodedDurationMs / 1000 * limits.minimumFps, 'The complete recording retains at least 20 decoded frames per second');
    assert.ok(Number.isFinite(meanVolumeDb) && meanVolumeDb > -45, `Final recording must contain the generated Main tone (mean ${meanVolumeDb} dB)`);
    assert.deepEqual(silence, [], 'The complete recording contains no generated-tone silence lasting more than 250 ms');
    healthy(); await output.close(); output = undefined;
    expectRunning = false; phase = `cycle-${cycle}/engine-stop`;
    await api('studio/engine/stop', {});
    await until(async () => (await api('studio/status')).state === 'offline', 'engine fully stopped');
  }
  assert.deepEqual(report.pageErrors, [], 'No uncaught desktop/receiver errors');
  report.success = true;
} catch (error) {
  report.error = error.stack ?? error.message;
  const windows = [];
  for (const window of application?.windows() ?? []) {
    try { windows.push({ url: window.url(), videos: await Promise.race([window.evaluate(() => window.__encoderReliability?.() ?? []), sleep(2000).then(() => 'Window did not respond within 2 s')]) }); } catch { /* A hung window must not prevent retaining backend traces. */ }
  }
  await fs.writeFile(path.join(directory, 'failure.json'), JSON.stringify({ error: report.error, phase, lastDiagnostics, windows }, null, 2));
  console.error(`[encoder reliability] FAILED at ${phase}: ${error.message}`);
  process.exitCode = 1;
} finally {
  monitoring = false; await monitorTask?.catch(() => {});
  await application?.close().catch(error => { report.closeError = error.message; process.exitCode = 1; });
  report.finishedAt = Date.now();
  const traces = (await fs.readFile(path.join(directory, 'diagnostics.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(value => value.diagnostics);
  const max = values => Math.max(0, ...values.filter(Number.isFinite));
  report.diagnosticSummary = { samples: traces.length,
    longestDrawMs: max(traces.map(value => value.diagnostics.renderer?.timing?.longestDrawMs)),
    longestRendererPauseMs: max(traces.map(value => value.diagnostics.renderer?.timing?.longestPauseMs)),
    longestHeartbeatGapMs: max(traces.map(value => value.diagnostics.rendererHealth?.heartbeat?.longestGapMs)),
    longestPeerCloseMs: max(traces.flatMap(value => (value.diagnostics.renderer?.peerOperations ?? []).filter(operation => operation.operation === 'close-peer').map(operation => operation.elapsedMs))) };
  await fs.writeFile(path.join(directory, 'desktop.log'), logs);
  await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`[encoder reliability] ${report.success ? 'PASS' : 'FAIL'}; artifacts: ${directory}`);
}
