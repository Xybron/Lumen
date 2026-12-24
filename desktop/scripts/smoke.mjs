// Run on the same OS/architecture as an unpacked desktop build. Both app
// launches use newly-created stations; no operator data or physical input opens.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { prepareSourceSmokeRuntime } from './source-smoke-runtime.mjs';
import { outputDiagnosticSummary } from './output-diagnostic-summary.mjs';
import { appFuses, inspectableApp } from './inspectable-app.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const run = promisify(execFile);
const args = process.argv.slice(2);
const sourceMode = args[0] === '--source';
const mode = sourceMode ? 'source' : 'packaged';
const outputSeconds = Number(process.env.LUMEN_DESKTOP_OUTPUT_SECONDS ?? 12);
assert.ok(Number.isInteger(outputSeconds) && outputSeconds >= 12 && outputSeconds <= 300, 'LUMEN_DESKTOP_OUTPUT_SECONDS must be an integer from 12 to 300 (per phase).');
const remoteLoad = Number(process.env.LUMEN_DESKTOP_REMOTE_LOAD ?? 0);
assert.ok(Number.isInteger(remoteLoad) && remoteLoad >= 0 && remoteLoad <= 3, 'Remote load is 0–3 isolated browser devices.');
const outputProfile = process.env.LUMEN_DESKTOP_OUTPUT_PROFILE ?? 'continuity';
assert.ok(['continuity', '1080p30'].includes(outputProfile), 'LUMEN_DESKTOP_OUTPUT_PROFILE must be continuity or 1080p30.');
const defaultApp = process.platform === 'win32'
  ? path.join(root, 'desktop/dist/win-unpacked/Lumen.exe')
  : process.platform === 'darwin'
    ? path.join(root, `desktop/dist/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Lumen.app`)
    : null;
const appArg = args.length === 0 ? defaultApp : ['--app', '--source'].includes(args[0]) && args.length === 2 ? args[1] : args.length === 1 && !args[0].startsWith('--') ? args[0] : null;
if (!appArg) throw new Error('Usage: node desktop/scripts/smoke.mjs [--app <packaged executable or .app> | --source <Electron executable or Electron.app>]');
let executablePath = path.resolve(appArg);
if (executablePath.endsWith('.app')) executablePath = path.join(executablePath, sourceMode ? 'Contents/MacOS/Electron' : 'Contents/MacOS/Lumen');
await fs.access(executablePath);
if (!sourceMode) {
  assert.deepEqual(await appFuses(executablePath), { runAsNode: false, enableCookieEncryption: false, enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false, enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true }, 'The packaged app keeps its protections');
  executablePath = await inspectableApp(executablePath);
}
const sourceRuntime = sourceMode ? await prepareSourceSmokeRuntime(root) : null;
const resources = sourceRuntime?.resources ?? (process.platform === 'darwin'
  ? path.resolve(executablePath, '../../Resources')
  : path.join(path.dirname(executablePath), 'resources'));
const manifest = JSON.parse(await fs.readFile(path.join(resources, 'runtime-manifest.json'), 'utf8'));
// Packaged checks can run from a small portable test kit using the installer’s
// own Node and Playwright. The real-PC test needs no developer tool installation.
const require = createRequire(path.join(sourceMode ? root : path.join(resources, 'lumen'), 'backend/package.json'));
const { _electron, chromium } = require('playwright-core');
assert.equal(manifest.platform, process.platform, 'Smoke testing must use a native package');
assert.equal(manifest.arch, process.arch, 'Smoke testing must use the matching architecture');
function resource(relative) {
  assert.equal(typeof relative, 'string');
  const target = path.resolve(resources, relative);
  assert.ok(target.startsWith(resources + path.sep), 'Runtime manifest paths stay within resources');
  return target;
}
const bundledNode = resource(manifest.nodeRelativePath);
const bundledFfmpeg = resource(manifest.ffmpegRelativePath);
await fs.access(resource(manifest.chromiumRelativePath));

// Only system tools remain on PATH. The app must use the runtimes it ships,
// even when the developer/CI host has Node, Chrome or FFmpeg installed.
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(LUMEN_|VPS_|MEDIA_ENGINE_|NODE_OPTIONS$|ELECTRON_RUN_AS_NODE$)/i.test(key)));
for (const key of Object.keys(environment)) if (key.toLowerCase() === 'path') delete environment[key];
environment.PATH = process.platform === 'win32'
  ? `${process.env.SystemRoot || 'C:\\Windows'}\\System32;${process.env.SystemRoot || 'C:\\Windows'}`
  : '/usr/bin:/bin:/usr/sbin:/sbin';
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-desktop-checks-'));
await fs.writeFile(path.join(artifacts, 'run.json'), JSON.stringify({ mode, outputSeconds, outputProfile, executablePath, resources, sourceLockSha256: sourceRuntime?.sourceLockSha256 }, null, 2));
console.log(`[desktop smoke] Mode: ${mode}; output profile: ${outputProfile}; sampling: ${outputSeconds} seconds per phase; artifacts: ${artifacts}`);
// Packaged builds use real, short-lived diagnostic licenses. There is no
// environment switch that bypasses activation in a distributed app.
const smokeAccounts = process.env.LUMEN_SMOKE_ACCOUNTS_FILE ? JSON.parse(await fs.readFile(process.env.LUMEN_SMOKE_ACCOUNTS_FILE, 'utf8')) : null;
if (!sourceMode && (!Array.isArray(smokeAccounts) || smokeAccounts.length < 2)) throw new Error('Packaged smoke requires LUMEN_SMOKE_ACCOUNTS_FILE containing two approved diagnostic accounts. See docs/DISTRIBUTION.md.');
const checks = [], errors = [], stations = [], outputContinuity = [];
let application, page, base, remoteBrowser, diagnosticCookie, log = '';
let validationStage = 'functional';
async function writeSmokeResult(result) {
  if (!process.env.LUMEN_SMOKE_RESULT_FILE) return;
  await fs.writeFile(process.env.LUMEN_SMOKE_RESULT_FILE, JSON.stringify({
    schemaVersion: 1, mode, platform: process.platform, arch: process.arch, result,
    validationStage, functionalChecksPassed: validationStage === 'output-continuity', outputProfile,
    checks, outputContinuity: outputContinuity.map(({ diagnostics, ...sample }) => sample),
  }, null, 2), { mode: 0o600 });
}
async function independentDiagnostic(endpoint) {
  if (!base || !diagnosticCookie) return null;
  const response = await fetch(`${base}/api/${endpoint}`, {
    headers: { Cookie: diagnosticCookie }, signal: AbortSignal.timeout(8000),
  });
  return response.ok ? response.json() : null;
}
async function until(fn, label, timeout = 45000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { const result = await fn(); if (result) return result; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
function pass(message) { checks.push(message); console.log(`[desktop smoke] ${message}`); }
async function measureOutput(output, phase, durationMs = outputSeconds * 1000) {
  const sample = await output.locator('video').evaluate((video, durationMs) => new Promise(resolve => {
    const started = performance.now(), initial = video.getVideoPlaybackQuality();
    let lastFrameAt = started, frames = 0, callback, sampledAt = -Infinity, previousPixels, pictureChanges = 0;
    const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 18;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const gaps = [];
    const resolutions = new Map(), resolutionTransitions = [];
    let resolution, resolutionSince = started, resolutionChanges = 0;
    function observeResolution(now) {
      const width = video.videoWidth, height = video.videoHeight, key = `${width}x${height}`;
      if (resolution?.key === key) return;
      if (resolution) { resolution.elapsedMs += now - resolutionSince; resolutionChanges++; }
      resolution = resolutions.get(key);
      if (!resolution) { resolution = { key, width, height, elapsedMs: 0, presentedFrames: 0 }; resolutions.set(key, resolution); }
      resolutionSince = now;
      if (resolutionTransitions.length < 256) resolutionTransitions.push({ atMs: now - started, width, height });
    }
    observeResolution(started);
    const frame = now => {
      gaps.push(now - lastFrameAt); lastFrameAt = now; frames++;
      observeResolution(now); resolution.presentedFrames++;
      if (now - sampledAt >= 1000) {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        if (previousPixels && pixels.some((value, index) => Math.abs(value - previousPixels[index]) > 20)) pictureChanges++;
        previousPixels = pixels; sampledAt = now;
      }
      callback = video.requestVideoFrameCallback(frame);
    };
    callback = video.requestVideoFrameCallback(frame);
    setTimeout(() => {
      video.cancelVideoFrameCallback(callback);
      const elapsedMs = performance.now() - started, quality = video.getVideoPlaybackQuality();
      resolution.elapsedMs += started + elapsedMs - resolutionSince;
      gaps.push(performance.now() - lastFrameAt); gaps.sort((a, b) => a - b);
      resolve({ elapsedMs, presentedFrames: frames, presentedFps: frames * 1000 / elapsedMs, pictureChanges,
        longestGapMs: gaps.at(-1), p95GapMs: gaps[Math.floor((gaps.length - 1) * .95)],
        decodedFrames: quality.totalVideoFrames - initial.totalVideoFrames,
        droppedFrames: quality.droppedVideoFrames - initial.droppedVideoFrames,
        width: video.videoWidth, height: video.videoHeight, paused: video.paused,
        resolutions: [...resolutions.values()], resolutionTransitions, resolutionChanges,
        resolutionTransitionsTruncated: resolutionChanges + 1 > resolutionTransitions.length });
    }, durationMs);
  }), durationMs);
  const diagnostics = await api('studio/diagnostics');
  const renderer = diagnostics.renderer;
  // Print only performance fields, never station/session details. CI logs must
  // retain the evidence even when the disposable runner fails a frame gate.
  const performance = {
    diagnostics: diagnostics.rendererDiagnostics, health: diagnostics.rendererHealth,
    timing: renderer?.timing,
    recording: renderer?.recording?.state,
    peers: renderer?.peers?.map(peer => ({
      output: peer.key, state: peer.state, scale: peer.videoScale,
      degradationPreference: peer.videoDegradationPreference,
      video: peer.stats?.filter(stat => stat.type === 'outbound-rtp' && stat.kind === 'video').map(stat => ({
        framesPerSecond: stat.framesPerSecond, framesEncoded: stat.framesEncoded,
        frameWidth: stat.frameWidth, frameHeight: stat.frameHeight,
        totalEncodeTime: stat.totalEncodeTime, qualityLimitationReason: stat.qualityLimitationReason,
        qualityLimitationDurations: stat.qualityLimitationDurations,
        encoderImplementation: stat.encoderImplementation, powerEfficientEncoder: stat.powerEfficientEncoder,
      })),
    })),
    processes: await application.evaluate(({ app }) => app.getAppMetrics().map(process => ({
      type: process.type, cpu: process.cpu.percentCPUUsage, idleWakeupsPerSecond: process.cpu.idleWakeupsPerSecond,
      workingSetSize: process.memory.workingSetSize,
    }))),
  };
  outputContinuity.push({ phase, ...sample, diagnostics });
  await fs.writeFile(path.join(artifacts, 'output-continuity.json'), JSON.stringify(outputContinuity, null, 2));
  console.log(`[desktop smoke] Output measurement: ${JSON.stringify({ phase, ...sample, performance })}`);
}
function validateOutput({ phase, diagnostics, ...sample }) {
  assert.equal(sample.paused, false, `${phase}: output remains playing`);
  // WebRTC may adapt its transmitted resolution under load. Report the actual
  // dimensions; frame continuity alone must not imply full-HD delivery.
  assert.ok(sample.width > 0 && sample.height > 0, `${phase}: output has a decoded picture`);
  assert.ok(sample.pictureChanges >= 3, `${phase}: generated motion must change the actual decoded picture`);
  // This is a short regression gate, not certification of sustained 30 fps on
  // the operator's display/capture hardware. Keep the actual measurements.
  const minimumFps = outputProfile === '1080p30' ? 28 : 20;
  const maximumGapMs = outputProfile === '1080p30' ? 250 : 1000;
  assert.ok(sample.presentedFps >= minimumFps, `${phase}: ${sample.presentedFps.toFixed(1)} presented fps is below the ${minimumFps} fps regression floor`);
  assert.ok(sample.longestGapMs < maximumGapMs, `${phase}: output stopped presenting frames for ${Math.round(sample.longestGapMs)} ms`);
  if (outputProfile === '1080p30') {
    const fullHdMs = sample.resolutions.filter(size => size.width === 1920 && size.height === 1080).reduce((sum, size) => sum + size.elapsedMs, 0);
    assert.ok(fullHdMs / sample.elapsedMs >= .95, `${phase}: full HD was delivered for only ${(100 * fullHdMs / sample.elapsedMs).toFixed(1)}% of the sample`);
    assert.ok(sample.p95GapMs <= 70, `${phase}: repeated long frame gaps (${sample.p95GapMs.toFixed(1)} ms at the 95th percentile)`);
  }
  pass(`${phase}: ${sample.width}x${sample.height} output presents ${sample.presentedFps.toFixed(1)} fps; longest frame gap ${Math.round(sample.longestGapMs)} ms`);
}
async function api(endpoint, data, method = data === undefined ? 'GET' : 'POST') {
  // Fetch inside the app's persistent Electron session, which need not share
  // cookies with Playwright's default BrowserContext APIRequestContext.
  const response = await page.evaluate(async ({ endpoint, data, method }) => {
    const response = await fetch(`/api/${endpoint}`, { method, ...(data === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }) });
    return { status: response.status, ok: response.ok, body: await response.text() };
  }, { endpoint, data, method });
  assert.ok(response.ok, `${method} ${endpoint}: ${response.status} ${response.body}`);
  return JSON.parse(response.body);
}
async function probeListening() {
  const port = await new Promise((resolve, reject) => {
    const socket = net.createServer(); socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => { const value = socket.address().port; socket.close(() => resolve(value)); });
  });
  const whisper = resource(manifest.whisperRelativePath);
  const vadArgs=manifest.vadRelativePath?['--vad','--vad-model',resource(manifest.vadRelativePath)]:[];
  const child = spawn(whisper, ['--host', '127.0.0.1', '--port', String(port), '--request-path', '/smoke', '-m', resource(manifest.modelRelativePath), '-t', '2', '--max-context', '0',...vadArgs], { env: environment, cwd: path.dirname(whisper), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', failure;
  child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
  child.on('error', error => { failure = error; });
  const exited = new Promise(resolve => child.once('exit', resolve));
  try {
    const health = await until(async () => {
      if (failure || child.exitCode !== null) return { error: failure || new Error(`Bundled Whisper exited ${child.exitCode}: ${output.slice(-4000)}`) };
      return (await fetch(`http://127.0.0.1:${port}/smoke/health`, { signal: AbortSignal.timeout(1500) })).ok ? { ready: true } : false;
    }, 'bundled Whisper model warmup', 90000);
    if (health.error) throw health.error;
    const answer = await fetch(`http://127.0.0.1:${port}/smoke/health`);
    assert.equal(answer.headers.get('access-control-allow-origin'), null, 'Web pages cannot read the speech server');
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 404, 'The speech server answers only on its request path');
    const load = new FormData(); load.append('model', 'missing-model');
    assert.equal((await fetch(`http://127.0.0.1:${port}/smoke/load`, { method: 'POST', body: load })).status, 404, 'The bundled speech server has no model-loading route');
    pass('Bundled Whisper loads the default model and answers its local health check without a microphone');
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    let timeout;
    await Promise.race([exited, new Promise(resolve => { timeout = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 10000); })]);
    clearTimeout(timeout);
    await fs.writeFile(path.join(artifacts, 'listening.log'), output);
  }
}
async function launch(name) {
  const dir = await fs.realpath(await testTempDir('lumen-desktop-smoke-'));
  stations.push(dir);
  application = await _electron.launch({ executablePath, args: [...(sourceMode ? [path.join(root, 'desktop')] : []), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio'], env: { ...environment, LUMEN_DESKTOP_SMOKE_DIR: dir, ...(sourceMode ? { LUMEN_DESKTOP_RESOURCES: resources } : {}) }, timeout: 90000 });
  application.process().stdout?.on('data', chunk => { log += chunk; });
  application.process().stderr?.on('data', chunk => { log += chunk; });
  assert.equal(await application.evaluate(({ app }) => app.isPackaged), !sourceMode, `Exercise the selected ${mode} app mode`);
  if (sourceMode) {
    const expected = JSON.parse(await fs.readFile(path.join(root, 'desktop/package.json'), 'utf8')).devDependencies.electron;
    assert.equal(await application.evaluate(() => process.versions.electron), expected, 'Source smoke uses the pinned Electron version');
  }
  page = await application.firstWindow({ timeout: 90000 });
  page.setDefaultTimeout(30000);
  page.on('pageerror', error => errors.push(`${name}: ${error.message}`));
  await page.getByRole('heading', { name: sourceMode ? 'Sign in to your station' : 'Welcome back.', exact: true }).waitFor({ timeout: 90000 });
  const url = new URL(page.url());
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/studio');
  base = url.origin;
  const access = await (await page.request.get(base + '/api/access/status')).json();
  assert.equal(access.managed, !sourceMode, 'Packaged smoke cannot bypass activation');
  if (!sourceMode) assert.equal((await page.request.get(base + '/api/studio')).status(), 402, 'Production is gated until activation');
  if (sourceMode) {
    await page.getByLabel('Username', { exact: true }).fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('admin');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  } else {
    const account = smokeAccounts[stations.length - 1];
    await page.getByLabel('Email address', { exact: true }).fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: 'Sign in to Lumen', exact: true }).click();
    await page.getByRole('button', { name: 'Activate this computer', exact: true }).click();
    await page.getByRole('button', { name: 'Open Studio', exact: true }).click();
  }
  await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
  // Keep failure evidence independent of the operator's renderer/HTTP pool.
  // These are the real activated session cookies, held only in test memory.
  const diagnosticWindow = await application.browserWindow(page);
  try {
    diagnosticCookie = await diagnosticWindow.evaluate(async (window, url) =>
      (await window.webContents.session.cookies.get({ url })).map(cookie => `${cookie.name}=${cookie.value}`).join('; '), base);
  } finally { await diagnosticWindow.dispose(); }
  assert.deepEqual(await api('worship/songs'), [], 'A new package never ships the developer song library');
  assert.deepEqual((await api('studio')).sources, [], 'A new package never ships the developer capture sources');
  const userData = await application.evaluate(({ app }) => app.getPath('userData'));
  assert.ok(path.resolve(userData).startsWith(dir + path.sep), 'Electron profile belongs to the disposable station');
  await fs.access(path.join(dir, 'station', 'lumen.db'));
  pass(`${name}: ${mode} app boots and signs in to a fresh isolated station`);
  return dir;
}
async function close({ byWindow = false } = {}) {
  if (!application) return;
  const oldBase = base;
  if (byWindow) {
    // As the operator does: close the main window and expect the whole app to end.
    const child = application.process();
    const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise(resolve => child.once('exit', resolve));
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.isVisible())?.close());
    let timer;
    await Promise.race([exited, new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Lumen kept running after its window was closed, with its station stopped')), 30000);
    })]).finally(() => clearTimeout(timer));
  } else await application.close();
  application = undefined;
  await until(async () => {
    try { await fetch(`${oldBase}/api/studio`, { signal: AbortSignal.timeout(750) }); return false; }
    catch { return true; }
  }, 'backend exits with desktop app', 15000);
}
async function transferDialog() {
  await page.getByRole('button', { name: /^Account menu for / }).click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Data & defaults', exact: true }).click();
  await page.getByRole('button', { name: 'Open data settings', exact: true }).click();
  const dialog = page.getByTestId('transfer-dialog');
  await dialog.waitFor();
  return dialog;
}

try {
  const nativeProbe = `
    const { createRequire } = require('node:module');
    const dependency = createRequire(process.argv[1]);
    const Database = dependency('better-sqlite3');
    const db = new Database(':memory:');
    if (db.prepare('SELECT 42 AS value').get().value !== 42) throw new Error('SQLite failed');
    db.close();
    dependency('sharp')({ create: { width: 4, height: 4, channels: 4, background: '#234567' } }).png().toBuffer()
      .then(buffer => { if (!buffer.length) throw new Error('Sharp failed'); console.log(JSON.stringify({ node: process.version, sqlite: true, sharp: true })); })
      .catch(error => { console.error(error); process.exitCode = 1; });
  `;
  const native = await run(bundledNode, ['-e', nativeProbe, path.join(resources, 'lumen/backend/package.json')], { env: environment, timeout: 30000 });
  const versions = JSON.parse(native.stdout.trim());
  assert.match(versions.node, /^v22\./);
  assert.equal(versions.sqlite, true); assert.equal(versions.sharp, true);
  const ffmpeg = await run(bundledFfmpeg, ['-version'], { env: environment, timeout: 30000 });
  assert.match(ffmpeg.stdout, /ffmpeg version/);
  pass('Bundled Node, SQLite, image processing and FFmpeg work without developer tools on PATH');
  await probeListening();

  const sourceDir = await launch('Source');
  await page.getByRole('button', { name: 'Add source', exact: true }).first().click();
  const source = page.getByRole('dialog', { name: 'Add a source', exact: true });
  await source.waitFor();
  await source.getByRole('button', { name: 'Camera / capture card', exact: true }).click();
  await source.getByLabel('Video device', { exact: true }).waitFor();
  const startPreview = source.getByRole('button', { name: 'Start preview', exact: true });
  if (await startPreview.isVisible()) await startPreview.click();
  const camera = await until(() => source.getByTestId('source-camera-preview').evaluate(video => {
    const tracks = video.srcObject?.getVideoTracks() || [];
    if (video.readyState < 2 || !video.videoWidth || !tracks.length) return false;
    window.__desktopSmokeTracks = video.srcObject.getTracks();
    return { label: tracks[0].label, width: video.videoWidth, height: video.videoHeight };
  }), 'synthetic camera preview');
  assert.match(camera.label, /fake|dummy/i, 'Smoke preview uses the forced synthetic camera');
  await source.getByLabel('Resolution', { exact: true }).waitFor();
  await source.getByLabel('Frame rate', { exact: true }).waitFor();
  await source.getByRole('button', { name: 'Cancel', exact: true }).click();
  await until(() => page.evaluate(() => window.__desktopSmokeTracks.every(track => track.readyState === 'ended')), 'cancelled preview tracks stop');
  pass('Camera source setup previews a synthetic feed, exposes format controls and releases it on cancel');

  const listening = await api('worship/listening/status');
  assert.equal(listening.modelId, 'base.en');
  assert.notEqual(listening.state, 'unavailable', JSON.stringify(listening));
  assert.ok(listening.profiles.some(profile => profile.id === 'base.en' && profile.installed));
  pass('Fresh station discovers the bundled local English listening model');

  const song = await api('worship/songs', { id: 'desktop_smoke_song', title: 'Desktop package fixture', author: 'Synthetic fixture', sections: [{ id: 'verse', label: 'Verse', text: 'Lanterns glow beside the quiet courtyard.' }] });
  const dialog = await transferDialog();
  await dialog.getByTestId('transfer-export-tab').click();
  await dialog.getByTestId('transfer-clear-all').click();
  await dialog.getByTestId('transfer-category-songs').click();
  await dialog.getByTestId(`transfer-item-songs-${song.id}`).setChecked(true);
  const exported = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/data-transfer/export'));
  await dialog.getByTestId('transfer-export').click();
  assert.equal((await exported).status(), 200);
  const downloaded = await until(async () => {
    const files = await fs.readdir(path.join(sourceDir, 'downloads')).catch(() => []);
    const filename = files.find(file => file.endsWith('.lumen'));
    if (!filename) return false;
    const full = path.join(sourceDir, 'downloads', filename);
    return (await fs.stat(full)).size > 0 ? full : false;
  }, 'native .lumen export download');
  const archive = path.join(artifacts, 'desktop-fixture.lumen');
  await fs.copyFile(downloaded, archive);
  await close();
  pass('Native export saves a .lumen archive and closing Lumen stops its backend');

  const destinationDir = await launch('Destination');
  const importDialog = await transferDialog();
  await importDialog.getByTestId('transfer-import-tab').click();
  await importDialog.getByTestId('transfer-file').setInputFiles(archive);
  const preview = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/data-transfer/preview'));
  await importDialog.getByTestId('transfer-preview').click();
  assert.equal((await preview).status(), 200);
  await until(() => importDialog.getByTestId('transfer-import').isEnabled(), 'archive preview ready');
  const importing = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/data-transfer/import'));
  await importDialog.getByTestId('transfer-import').click();
  const imported = await importing;
  assert.equal(imported.status(), 200, await imported.text());
  assert.equal((await imported.json()).imported.songs, 1);
  await importDialog.getByTestId('transfer-result').waitFor();
  assert.equal((await api('worship/songs')).find(value => value.id === song.id)?.title, song.title);
  await importDialog.press('Escape');
  await page.getByRole('link', { name: 'Back to Studio', exact: true }).click();
  await page.getByRole('heading', { name: 'Production Studio', exact: true }).waitFor();
  pass('A second fresh installation imports the archive through Data settings');

  const motionPath = path.join(destinationDir, 'station', 'media', 'backgrounds', 'desktop-smoke-motion.mp4');
  await fs.mkdir(path.dirname(motionPath), { recursive: true });
  await run(bundledFfmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30',
    '-t', '6', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p', motionPath], { env: environment, timeout: 60000 });
  const fixture = await api('studio');
  fixture.sources = [{ id: 'desktop_motion', name: 'Generated desktop motion', kind: 'video',
    url: 'media/backgrounds/desktop-smoke-motion.mp4', loop: true, audio: { muted: true, volume: 1, mode: 'follow', delayMs: 0 } }];
  fixture.scenes = [{ id: 'desktop_motion_scene', name: 'Generated desktop motion', background: '#000000', layers: [{
    id: 'desktop_motion_layer', name: 'Generated motion', kind: 'source', sourceId: 'desktop_motion', visible: true,
    locked: false, x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'cover', text: '', color: '#ffffff',
    background: '#00000000', fontSize: 72, fontWeight: 500, align: 'center', radius: 0,
  }] }];
  if (remoteLoad) for (let i = 2; i <= 12; i++) fixture.scenes.push({ ...structuredClone(fixture.scenes[0]), id: `remote_scene_${i}`, name: `Remote preview ${i}` });
  fixture.previewSceneId = fixture.scenes[0].id;
  await api('studio', fixture, 'PUT');
  await page.getByRole('button', { name: 'Start engine', exact: true }).click();
  await until(async () => (await api('studio/status')).state === 'running', 'bundled production Chromium', 90000);
  const state = await api('studio');
  await api('studio/command', { revision: state.revision, command: { type: 'take', sceneId: state.scenes[0].id, transition: 'cut' } });
  await page.getByRole('button', { name: 'Open Outputs', exact: true }).click();
  const outputs = page.getByRole('dialog', { name: 'Outputs', exact: true });
  await outputs.getByRole('button', { name: 'More Program output options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Set up Program screen', exact: true }).click();
  await outputs.getByRole('radio', { name: /Movable window/ }).check();
  const [output] = await Promise.all([
    application.waitForEvent('window'),
    outputs.getByRole('button', { name: 'Open window', exact: true }).click(),
  ]);
  output.on('pageerror', error => errors.push(`Output: ${error.message}`));
  await output.waitForURL(url => url.pathname === '/studio/output/program');
  await page.getByRole('dialog', { name: 'Outputs', exact: true }).press('Escape');
  await until(() => output.locator('video').evaluate(video => video.readyState >= 2 && video.videoWidth > 0), 'desktop output receives Program');
  pass('Outputs creates a desktop output window and receives the live Program feed');
  const recording = await api('studio/recordings', { name: 'Desktop smoke fixture' });
  await until(async () => (await api('studio/status')).recording?.bytes > 0, 'bundled renderer records frames', 45000);
  if (remoteLoad) {
    remoteBrowser = await chromium.launch({ executablePath: resource(manifest.chromiumRelativePath), headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    for (let i = 0; i < remoteLoad; i++) {
      const pair = await api('mobile/manage/pair', { name: `Smoke device ${i + 1}`, permissions: { studio: true, channels: false, audio: false } });
      const context = await remoteBrowser.newContext({ viewport: { width: 390, height: 844 } });
      const paired = await context.request.post(`${base}/api/mobile/session`, { headers: { Origin: base }, data: { code: pair.code, name: `Smoke device ${i + 1}` } });
      assert.equal(paired.status(), 200);
      const remote = await context.newPage(); await remote.goto(`${base}/remote`);
      await until(() => remote.getByLabel('Muted live Program monitor', { exact: true }).evaluate(v => v.readyState >= 2 && !v.paused), 'remote Program monitor');
      await until(() => remote.locator('.mobile-scene-tile canvas.painted').count().then(n => n >= 2), 'rendered remote scene previews');
    }
    pass(`${remoteLoad} remote device(s) monitor Program and twelve rendered scene previews alongside recording`);
  }
  await measureOutput(output, `Output with operator controls, recording and ${remoteLoad} remote devices`);
  const operatorWindow = await application.browserWindow(page);
  try {
    await operatorWindow.evaluate(window => window.minimize());
    await until(() => operatorWindow.evaluate(window => window.isMinimized()), 'operator window minimized');
    await measureOutput(output, 'Output with operator minimized and recording');
  } finally {
    await operatorWindow.evaluate(window => { window.restore(); window.show(); });
    await operatorWindow.dispose();
  }
  await measureOutput(output, 'Output with operator restored and recording');
  // Finish the functional checks before validating the measured frame rates.
  // A constrained test machine must still prove recording, Notes and shutdown.
  await remoteBrowser?.close(); remoteBrowser = undefined;
  await output.close();
  await api(`studio/recordings/${recording.id}/stop`, {});
  await until(async () => (await api('studio/recordings')).some(value => value.id === recording.id && value.status === 'complete'), 'recording finalization', 60000);
  const mediaPath = path.join(artifacts, 'recording.webm');
  const downloadWindow = await application.browserWindow(page);
  try {
    // Keep the recording in the native download path. Sending its bytes as a
    // JSON number array through DevTools adds substantial memory and test time.
    await downloadWindow.evaluate((window, { url, destination }) => new Promise((resolve, reject) => {
      const session = window.webContents.session;
      let download;
      const timeout = setTimeout(() => {
        session.removeListener('will-download', received); download?.cancel();
        reject(new Error('Recording download timed out'));
      }, 120000);
      function received(_event, item) {
        if (item.getURL() !== url) return;
        download = item; session.removeListener('will-download', received);
        item.setSavePath(destination);
        item.once('done', (_event, state) => {
          clearTimeout(timeout);
          if (state === 'completed') resolve(); else reject(new Error(`Recording download ${state}`));
        });
      }
      session.on('will-download', received);
      window.webContents.downloadURL(url);
    }), { url: `${base}/api/studio/recordings/${recording.id}/download`, destination: mediaPath });
  } finally { await downloadWindow.dispose(); }
  assert.ok((await fs.stat(mediaPath)).size > 0, 'Native recording download has content');
  await run(bundledFfmpeg, ['-v', 'error', '-i', mediaPath, '-f', 'null', '-'], { env: environment, timeout: 30000 });
  pass('Bundled Chromium starts the production engine and records playable video');
  await page.screenshot({ path: path.join(artifacts, 'desktop-studio.png') });
  await page.getByRole('button', { name: 'Open Notes', exact: true }).click();
  await page.getByRole('button', { name: 'New creation', exact: true }).click();
  const notes = page.getByRole('dialog', { name: 'Notes workspace', exact: true });
  await notes.getByLabel('Notes draft text', { exact: true }).fill('Desktop verification note');
  await notes.getByLabel('Slide preview', { exact: true }).getByRole('img', { name: /Desktop verification note/ }).waitFor();
  await notes.getByRole('button', { name: 'Update slide', exact: true }).click();
  await notes.getByRole('button', { name: 'Present now', exact: true }).click();
  await notes.getByText('On screen · keep writing your next point', { exact: true }).waitFor();
  assert.equal(await notes.isVisible(), true, 'Present keeps the Notes workspace open');
  const notesProgram = await api('studio');
  assert.ok(notesProgram.program?.layers.some(layer => notesProgram.sources.some(source => source.id === layer.sourceId && source.kind === 'channel')), 'Notes is routed to Program');
  await page.screenshot({ path: path.join(artifacts, 'desktop-notes.png') });
  await notes.getByRole('button', { name: 'Back to visual library', exact: true }).click();
  pass('Packaged Notes opens, previews text, updates and presents without closing the workspace');
  // Studio guards its page while a camera, microphone or music is captured, and
  // editors guard unsaved work. A quit cancelled by such a page used to leave
  // Lumen running unseen with its station stopped, so the next launch showed a
  // window where every control failed ("Failed to fetch").
  await page.evaluate(() => window.addEventListener('beforeunload', event => { event.preventDefault(); event.returnValue = ''; }));
  await close({ byWindow: true });
  assert.deepEqual(errors, [], 'No unhandled application page errors');
  pass('Closing the window quits Lumen, its live engine and backend, even while a page guards its unload');
  validationStage = 'output-continuity';
  // Every phase retains the same floor; hardware-test artifacts never turn a
  // failed output check into a release qualification or a successful smoke run.
  for (const sample of outputContinuity) validateOutput(sample);
  await writeSmokeResult('passed');
  console.log(JSON.stringify({ result: 'PASS', mode, checks, versions,
    outputContinuity: outputContinuity.map(({ diagnostics, ...sample }) => sample), artifacts, stations }, null, 2));
} catch (error) {
  await writeSmokeResult('failed');
  // Preserve the engine and receiving-window state before teardown so a
  // missing Program feed can be distinguished from a packaging failure.
  const diagnostics = { error: String(error), pageErrors: errors, status: await independentDiagnostic('studio/status').catch(() => null), engine: await independentDiagnostic('studio/diagnostics').catch(() => null), windows: [] };
  console.error(`[desktop smoke] Failure performance: ${JSON.stringify(outputDiagnosticSummary(diagnostics.engine))}`);
  for (const window of application?.windows() ?? []) {
    diagnostics.windows.push(await window.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(0, 3000),
      videos: [...document.querySelectorAll('video')].map(video => ({ readyState: video.readyState, width: video.videoWidth, height: video.videoHeight, paused: video.paused, error: video.error?.message })) })).catch(cause => ({ error: String(cause) })));
  }
  await fs.writeFile(path.join(artifacts, 'failure.json'), JSON.stringify(diagnostics, null, 2));
  console.error(`[desktop smoke] Failure receivers: ${JSON.stringify(diagnostics.windows.map(window => ({ videos: window.videos })))}`);
  throw error;
} finally {
  await remoteBrowser?.close().catch(() => {});
  if (application) await application.close().catch(() => application.process().kill());
  await fs.writeFile(path.join(artifacts, 'desktop.log'), log);
  console.log(`[desktop smoke] Artifacts: ${artifacts}`);
}
