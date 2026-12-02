// Fast source diagnostic, not installer qualification. Uses the real production
// engine and Electron receivers with generated media and a disposable station.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { outputDiagnosticSummary } from './output-diagnostic-summary.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const arguments_ = process.argv.slice(2);
assert.ok(arguments_.every(value => ['--software-encoder', '--software-canvas'].includes(value)));
const softwareEncoder = arguments_.includes('--software-encoder');
const softwareCanvas = arguments_.includes('--software-canvas');
if (softwareEncoder || softwareCanvas) assert.ok(process.platform === 'win32' && process.env.CI === 'true', 'Graphics comparisons only run in the disposable Windows CI build');
const builtBackend = path.join(root, 'backend/dist/production.js');
let originalBackend;
const require = createRequire(path.join(root, 'backend/package.json'));
const { chromium, _electron } = require('playwright-core');
const ffmpeg = require('ffmpeg-static');
const executablePath = createRequire(path.join(root, 'desktop/package.json'))('electron');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-output-diagnostic-'));
const port = await new Promise((resolve, reject) => {
  const server = net.createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); });
});
const base = `http://127.0.0.1:${port}`;
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(LUMEN_|VITE_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|NODE_OPTIONS$|ELECTRON_RUN_AS_NODE$)/i.test(key)));
Object.assign(environment, { NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
  LUMEN_DATA_DIR: path.join(directory, 'station'), LUMEN_CHROME_PATH: process.env.LUMEN_CHROME_PATH || chromium.executablePath() });
let backend, application, page, logs = '', cookie, profileFinished;
const samples = [], errors = [];
const run = promisify(execFile);
async function machineSample(phase) {
  console.log(JSON.stringify({ machine: phase, freeMemory: os.freemem(), totalMemory: os.totalmem(), availableCpus: os.availableParallelism(), backendExit: backend?.exitCode }));
  if (process.platform === 'win32') {
    // Diagnostic process totals only: no command lines, paths or account names.
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-Process | Where-Object { $_.ProcessName -in @('node','electron','chrome','ffmpeg','MsMpEng') } | Select-Object Id,ProcessName,CPU,WorkingSet64,PriorityClass | ConvertTo-Json -Compress"], { timeout: 15000 }).catch(() => ({ stdout: 'null' }));
    try { console.log(JSON.stringify({ processLoad: phase, processes: JSON.parse(stdout) })); } catch { /* evidence must not prevent cleanup */ }
  }
}
async function until(fn, label, timeout = 45000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { if (await fn()) return; } catch { /* retry during startup */ }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out: ${label}`);
}
async function api(endpoint, data, method = data === undefined ? 'GET' : 'POST') {
  const response = await fetch(`${base}/api/${endpoint}`, { method, headers: { cookie, Connection: 'close', ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }), signal: AbortSignal.timeout(45000) });
  assert.ok(response.ok, `${method} ${endpoint}: ${response.status}`);
  return response.json();
}
async function measure(output, phase) {
  await machineSample(phase);
  const before = await api('studio/diagnostics');
  const sample = await output.locator('video').evaluate(video => new Promise(resolve => {
    const start = performance.now(), initial = video.getVideoPlaybackQuality();
    let frames = 0, previous = start, longestGapMs = 0, callback;
    const resolutions = new Set();
    const frame = now => {
      frames++; longestGapMs = Math.max(longestGapMs, now - previous); previous = now;
      resolutions.add(`${video.videoWidth}x${video.videoHeight}`);
      callback = video.requestVideoFrameCallback(frame);
    };
    callback = video.requestVideoFrameCallback(frame);
    setTimeout(() => {
      video.cancelVideoFrameCallback(callback);
      const elapsedMs = performance.now() - start, quality = video.getVideoPlaybackQuality();
      resolve({ presentedFps: frames * 1000 / elapsedMs, elapsedMs, frames, paused: video.paused,
        longestGapMs: Math.max(longestGapMs, performance.now() - previous), resolutions: [...resolutions],
        width: video.videoWidth, height: video.videoHeight,
        decodedFrames: quality.totalVideoFrames - initial.totalVideoFrames,
        droppedFrames: quality.droppedVideoFrames - initial.droppedVideoFrames });
    }, 12000);
  }));
  const after = await api('studio/diagnostics');
  const performanceDetails = diagnostic => ({
    status: { state: diagnostic.status?.state, fps: diagnostic.status?.fps },
    diagnostics: diagnostic.rendererDiagnostics, health: diagnostic.rendererHealth,
    renderer: diagnostic.renderer,
  });
  samples.push({ phase, ...sample });
  console.log(JSON.stringify({ phase, ...sample, before: performanceDetails(before), after: performanceDetails(after) }));
}
try {
  if (process.platform === 'win32') {
    for (const mode of softwareCanvas ? ['default', 'software-canvas'] : ['default']) {
      const probe = await chromium.launch({ executablePath: environment.LUMEN_CHROME_PATH, headless: true,
        args: mode === 'software-canvas' ? ['--disable-gpu'] : [] });
      try {
        const session = await probe.newBrowserCDPSession();
        const { gpu } = await session.send('SystemInfo.getInfo');
        console.log(JSON.stringify({ graphicsProbe: mode, devices: gpu.devices.map(({ vendorId, deviceId, vendorString, deviceString, driverVendor, driverVersion }) =>
          ({ vendorId, deviceId, vendorString, deviceString, driverVendor, driverVersion })), features: gpu.featureStatus,
          renderer: gpu.auxAttributes?.glRenderer, softwareRendering: gpu.auxAttributes?.softwareRendering }));
      } finally { await probe.close(); }
    }
  }
  if (softwareEncoder || softwareCanvas) {
    originalBackend = await fs.readFile(builtBackend, 'utf8');
    let modified = originalBackend;
    const originalFlag = "process.platform === 'darwin' ? ',webrtc-hw-encoding' : ''";
    if (softwareEncoder) {
      assert.equal(modified.split(originalFlag).length, 2, 'Expected one existing platform-specific WebRTC flag');
      modified = modified.replace(originalFlag, "',webrtc-hw-encoding'");
    }
    if (softwareCanvas) {
      const launchArguments = "args: ['--autoplay-policy=no-user-gesture-required'";
      assert.equal(modified.split(launchArguments).length, 2, 'Expected one production renderer launch');
      modified = modified.replace(launchArguments, "args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required'");
    }
    await fs.writeFile(builtBackend, modified);
    console.log(JSON.stringify({ graphicsComparison: { softwareEncoder, softwareCanvas }, scope: 'Temporary diagnostic build only; never installer qualification' }));
  }
  const media = path.join(environment.LUMEN_DATA_DIR, 'media/backgrounds');
  await fs.mkdir(media, { recursive: true });
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30',
    '-t', '6', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p', path.join(media, 'motion.mp4')]);
  backend = spawn(process.execPath, ['--require', path.join(root, 'desktop/scripts/output-diagnostic-profile.cjs'), 'backend/dist/server.js'],
    { cwd: root, env: environment, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  profileFinished = new Promise(resolve => backend.on('message', message => {
    if (!['backend-loop', 'backend-profile', 'slow-socket-write'].includes(message?.diagnostic)) return;
    console.log(JSON.stringify(message));
    if (message.diagnostic === 'backend-profile') resolve();
  }));
  for (const stream of [backend.stdout, backend.stderr]) stream.on('data', data => { logs = (logs + data).slice(-12000); });
  await until(async () => (await fetch(`${base}/api/studio/status`)).ok, 'isolated backend');
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) });
  assert.equal(login.status, 200);
  cookie = login.headers.get('set-cookie').split(';')[0];
  const fixture = path.join(directory, 'main.cjs');
  await fs.writeFile(fixture, `
    const { app, BrowserWindow } = require('electron');
    app.setPath('userData', ${JSON.stringify(path.join(directory, 'app'))});
    if (process.platform === 'win32') app.commandLine.appendSwitch('disable-renderer-backgrounding');
    app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
    app.whenReady().then(() => {
      const operator = new BrowserWindow({ width: 1440, height: 900, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
      operator.loadURL(${JSON.stringify(base + '/studio')});
    });
  `);
  application = await _electron.launch({ executablePath, args: [fixture], env: environment, timeout: 45000 });
  page = await application.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await application.evaluate(async ({ session }, { base, cookie }) => {
    const split = cookie.indexOf('=');
    await session.defaultSession.cookies.set({ url: base, name: cookie.slice(0, split), value: cookie.slice(split + 1), httpOnly: true });
  }, { base, cookie });
  await page.reload();
  await page.getByRole('button', { name: 'Start engine', exact: true }).waitFor();
  const state = await api('studio');
  state.sources = [{ id: 'motion', name: 'Generated motion', kind: 'video', url: 'media/backgrounds/motion.mp4', loop: true, audio: { muted: true, volume: 1, mode: 'follow', delayMs: 0 } }];
  state.scenes = [{ id: 'motion', name: 'Generated motion', background: '#000000', layers: [{ id: 'layer', name: 'Motion', kind: 'source', sourceId: 'motion', visible: true, locked: false,
    x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'cover', text: '', color: '#ffffff', background: '#00000000', fontSize: 72, fontWeight: 500, align: 'center', radius: 0 }] }];
  state.previewSceneId = 'motion';
  await api('studio', state, 'PUT');
  await api('studio/engine/start', {});
  await until(async () => (await api('studio/status')).state === 'running', 'production engine');
  await api('studio/command', { revision: (await api('studio')).revision, command: { type: 'take', sceneId: 'motion', transition: 'cut' } });
  const opening = application.waitForEvent('window');
  await application.evaluate(({ BrowserWindow }, url) => {
    const output = new BrowserWindow({ width: 1280, height: 720, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    void output.loadURL(url);
  }, `${base}/studio/output/program`);
  const output = await opening;
  output.on('pageerror', error => errors.push(error.message));
  await until(() => output.locator('video').evaluate(video => video.readyState >= 2 && video.videoWidth > 0), 'Program receiver');
  await measure(output, 'before recording');
  const recording = await api('studio/recordings', { name: 'Generated diagnostic' });
  await until(async () => (await api('studio/status')).recording?.bytes > 0, 'recording frames');
  await measure(output, 'operator visible');
  const operator = await application.browserWindow(page);
  await operator.evaluate(window => window.minimize());
  await until(() => operator.evaluate(window => window.isMinimized()), 'operator minimized');
  await measure(output, 'operator minimized');
  await operator.evaluate(window => { window.restore(); window.show(); });
  await operator.dispose();
  await measure(output, 'operator restored');
  await api(`studio/recordings/${recording.id}/stop`, {});
  let lastRecordingState;
  await until(async () => {
    const current = (await api('studio/recordings')).find(value => value.id === recording.id);
    if (current?.status !== lastRecordingState) {
      lastRecordingState = current?.status;
      console.log(JSON.stringify({ recording: lastRecordingState, bytes: current?.bytes, error: current?.error }));
    }
    return current?.status === 'complete';
  }, 'recording finalization');
  const response = await fetch(`${base}/api/studio/recordings/${recording.id}/download`, { headers: { cookie } });
  assert.ok(response.ok);
  const file = path.join(directory, 'recording.webm');
  await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
  await run(ffmpeg, ['-v', 'error', '-i', file, '-f', 'null', '-'], { timeout: 45000 });
  await measure(output, 'after recording');
  assert.deepEqual(errors, []);
  for (const sample of samples) {
    assert.equal(sample.paused, false, sample.phase);
    assert.ok(sample.presentedFps >= 20, `${sample.phase}: ${sample.presentedFps.toFixed(1)} fps below 20 fps floor`);
    assert.ok(sample.longestGapMs < 1000, sample.phase);
  }
  console.log('[output diagnostic] PASS: output before, during and after playable recording; source diagnostic only');
} catch (error) {
  console.error('[output diagnostic]', error.stack, error.cause);
  await machineSample('failure');
  console.error(JSON.stringify({ failurePerformance: outputDiagnosticSummary(await api('studio/diagnostics').catch(() => null)) }));
  console.error(logs.replace(/eyJ[A-Za-z0-9_.-]{25,}/g, '[redacted JWT]').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]'));
  process.exitCode = 1;
} finally {
  if (backend?.connected) {
    backend.send('finish-output-profile');
    await Promise.race([profileFinished, new Promise(resolve => setTimeout(resolve, 15000))]);
  }
  await api('studio/engine/stop', {}).catch(() => {});
  await application?.close().catch(() => application.process().kill());
  if (backend && backend.exitCode === null) {
    backend.kill('SIGTERM');
    await Promise.race([new Promise(resolve => backend.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);
  }
  await fs.rm(directory, { recursive: true, force: true });
  if (originalBackend !== undefined) await fs.writeFile(builtBackend, originalBackend);
}
