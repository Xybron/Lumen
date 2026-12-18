// Fast Windows launch diagnostics before spending time compiling native codecs.
// This uses isolated temporary profiles and never opens a real station.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'backend/package.json'));
const { _electron } = require('playwright-core');
const executablePath = createRequire(path.join(root, 'desktop/package.json'))('electron');
const directory = await fs.realpath(await testTempDir('lumen-desktop-smoke-startup-'));
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(LUMEN_|VPS_|MEDIA_ENGINE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$|path$)/i.test(key)));
environment.PATH = process.platform === 'win32'
  ? `${process.env.SystemRoot || 'C:\\Windows'}\\System32;${process.env.SystemRoot || 'C:\\Windows'}`
  : '/usr/bin:/bin:/usr/sbin:/sbin';
let application;
try {
  // Run the real entry point with an intentionally absent runtime. Reaching
  // app.ready and reporting that missing file proves early initialization ran.
  const probe = path.join(directory, 'probe.cjs');
  await fs.writeFile(probe, `
    const { app } = require('electron');
    process.on('uncaughtException', error => { console.error('[startup exception]', error.stack); app.exit(1); });
    console.log('[startup paths]', JSON.stringify({ supplied: process.env.LUMEN_DESKTOP_SMOKE_DIR, temporary: require('os').tmpdir(), canonical: require('fs').realpathSync(process.env.LUMEN_DESKTOP_SMOKE_DIR), canonicalTemporary: require('fs').realpathSync(require('os').tmpdir()) }));
    app.once('ready', () => console.log('[startup] APP_READY'));
    require(${JSON.stringify(path.join(root, 'desktop/app/main.cjs'))});
  `);
  const result = await new Promise((resolve, reject) => {
    const child = spawn(executablePath, [probe], { env: { ...environment,
      LUMEN_DESKTOP_SMOKE_DIR: directory, LUMEN_DESKTOP_RESOURCES: path.join(directory, 'absent-runtime') }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const collect = chunk => { output += chunk; process.stdout.write(chunk); };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    const timer = setTimeout(() => { child.kill(); reject(new Error('Early desktop initialization timed out')); }, 30000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); resolve({ code, output }); });
  });
  assert.match(result.output, /\[startup\] APP_READY/, 'The real desktop entry point reaches Electron ready');
  assert.match(result.output, /ENOENT.*absent-runtime/, 'The source probe stops at its deliberately missing runtime');
  assert.equal(result.code, 1);

  // Exercise the same Playwright/Electron adapter separately from application
  // startup, so a debugger handshake failure is not mistaken for an app failure.
  const fixture = path.join(directory, 'fixture');
  await fs.mkdir(fixture);
  await fs.writeFile(path.join(fixture, 'package.json'), JSON.stringify({ name: 'lumen-startup-check', main: 'main.cjs' }));
  await fs.writeFile(path.join(fixture, 'main.cjs'), `
    const { app, BrowserWindow } = require('electron');
    app.setPath('userData', ${JSON.stringify(path.join(directory, 'app'))});
    app.whenReady().then(async () => {
      const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      await window.loadURL('data:text/html,<h1>Lumen startup check</h1>');
    });
  `);
  application = await _electron.launch({ executablePath, args: [fixture], env: environment, timeout: 30000 });
  const page = await application.firstWindow();
  await page.getByRole('heading', { name: 'Lumen startup check' }).waitFor();
  console.log('[startup] Playwright connects to Electron and its sandboxed renderer');
  await application.close(); application = undefined;
} finally {
  await application?.close().catch(() => application.process().kill());
  await fs.rm(directory, { recursive: true, force: true });
}
