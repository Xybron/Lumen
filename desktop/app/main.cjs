'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, desktopCapturer, shell, session, systemPreferences, powerSaveBlocker, screen } = require('electron');
const fs = require('node:fs/promises');
const syncFs = require('node:fs');
const path = require('node:path');
const inspector = require('node:inspector');
const { pathToFileURL } = require('node:url');
const { spawn, spawnSync } = require('node:child_process');
const { unsafeSwitches, isLocalUrl, isExternalUrl, isPreviewUrl, canGrantPermission, childEnvironment, runtimePaths, availablePort } = require('./runtime.cjs');
const { registerVirtualDevices } = require('./virtual-devices.cjs');
const { preventDisplaySleepWhileLive } = require('./power.cjs');
const { registerDisplayOutputs } = require('./display-outputs.cjs');
const { registerProductionTelemetry } = require('./production-telemetry.cjs');
const { validateSmokeDirectory } = require('./smoke-directory.cjs');
const { createScreenPicker } = require('./screen-picker.cjs');
const { createMacScreenSources } = require('./mac-screen-sources.cjs');
const { createMediaAccess } = require('./media-access.cjs');
const { FIRST, createSpaces, partitionOf, releaseActivation, validId } = require('./spaces.cjs');

app.setName('Lumen');
// Another program could start Lumen with switches that open Chromium's debugger,
// replace its helpers or redirect its pages, and so borrow Lumen's camera,
// microphone and screen access. Only the inspectable copy used by checks, which
// is never shipped, keeps them.
if (app.isPackaged && !(process.env.LUMEN_DESKTOP_SMOKE_DIR && inspector.url())) for (const name of unsafeSwitches(process.argv)) app.commandLine.removeSwitch(name);
// A minimized operator window must not lower the process priority of live
// receivers. backgroundThrottling:false protects timers, not OS scheduling.
if (process.platform === 'win32') app.commandLine.appendSwitch('disable-renderer-backgrounding');
const smokeDirectory = process.env.LUMEN_DESKTOP_SMOKE_DIR;
if (smokeDirectory) {
  const canonical = validateSmokeDirectory(smokeDirectory);
  syncFs.mkdirSync(path.join(canonical, 'app'), { recursive: true });
  app.setPath('userData', path.join(canonical, 'app'));
  // Smoke tests must never open the operator's camera or microphone.
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
  app.commandLine.appendSwitch('mute-audio');
}

let backend;
let mainWindow;
let origin;
let quitting = false;
let quitRequested = false;
let screenPicker;
let sleepBlocker;
let stopDisplaySleepProtection;
let logFile;
let virtualDevices;
let displayOutputs;
let productionTelemetry;
// Set once in start(), before the first window: the open space's own storage.
let desktopSessionName = partitionOf(FIRST);
let spaces, currentSpace = FIRST, entry = null, distribution;
const webPreferences = () => ({
  nodeIntegration: false, nodeIntegrationInWorker: false, contextIsolation: true,
  sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
  webviewTag: false, backgroundThrottling: false,
  partition: desktopSessionName, preload: path.join(__dirname, 'preload.cjs'),
});

let logLineStart = true;
function log(value) {
  // Every line is timestamped so a report can be matched to what happened then.
  const stamp = `${new Date().toISOString()} `;
  let text = String(value).replace(/\n(?=.)/g, `\n${stamp}`);
  if (logLineStart && text) text = stamp + text;
  if (text) logLineStart = text.endsWith('\n');
  if (logFile) void fs.appendFile(logFile, text).catch(() => {});
  if (smokeDirectory) process.stdout.write(text);
}

// On Windows child.kill() terminates only the station's Node process, so its
// exit handlers never run and its Chrome renderer, speech server and FFmpeg
// children keep running. Take the whole tree when a forced stop is needed.
function killBackend(child) {
  if (process.platform === 'win32' && child.pid) {
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }); return; } catch { /* fall back */ }
  }
  child.kill();
}

async function stopBackend() {
  if (!backend || backend.exitCode !== null || backend.signalCode !== null) return;
  const child = backend;
  await new Promise(resolve => {
    const timeout = setTimeout(() => { killBackend(child); resolve(); }, 22000);
    child.once('exit', () => { clearTimeout(timeout); resolve(); });
    if (child.connected) child.send({ type: 'shutdown' }); else killBackend(child);
  });
}

async function quit() {
  if (quitRequested || quitting) return;
  quitRequested = true;
  try {
    if (!smokeDirectory && backend && origin) {
      let active = true;
      try {
        const status = await (await fetch(`${origin}/api/studio/status`, { signal: AbortSignal.timeout(1500) })).json();
        active = status.state === 'running' || status.state === 'starting' || !!status.recording;
      } catch { /* Ask before closing a station whose state cannot be read. */ }
      if (active) {
        const answer = await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
          type: 'question', title: 'Quit Lumen?', message: 'Quit Lumen and stop its outputs?',
          detail: 'Stop any recording in Studio first so it can finish saving.',
          buttons: ['Keep Lumen open', 'Quit Lumen'], defaultId: 0, cancelId: 0,
        });
        if (answer.response !== 1) return;
      }
    }
    quitting = true;
    await shutDown();
  } finally { quitRequested = false; }
}

async function shutDown() {
  // The station can take a few seconds to save and stop. Leave nothing on
  // screen that looks usable meanwhile: controls would reach a station that
  // is shutting down and fail.
  for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.hide();
  screenPicker?.close();
  virtualDevices?.close();
  displayOutputs?.close();
  productionTelemetry?.close();
  await stopBackend();
  stopDisplaySleepProtection?.();
  if (sleepBlocker !== undefined) powerSaveBlocker.stop(sleepBlocker);
  app.quit();
}

function attachWindow(window, { primary = false, preview = false } = {}) {
  const contents = window.webContents;
  const permitted = url => isLocalUrl(url, origin) || preview && isPreviewUrl(url, origin);
  contents.on('will-navigate', (event, url) => { if (!permitted(url ?? event.url)) event.preventDefault(); });
  contents.on('will-redirect', (event, url) => { if (!permitted(url ?? event.url)) event.preventDefault(); });
  contents.on('will-attach-webview', event => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (!isLocalUrl(contents.getURL(), origin) || !(isLocalUrl(url, origin) || isPreviewUrl(url, origin))) return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: {
      title: 'Lumen', width: 1280, height: 800, backgroundColor: '#101113', autoHideMenuBar: true,
      webPreferences: webPreferences(),
    } };
  });
  contents.on('did-create-window', (child, details) => attachWindow(child, { preview: isPreviewUrl(details.url, origin) }));
  contents.on('render-process-gone', (_event, details) => log(`[desktop] Window renderer stopped: ${details.reason}\n`));
  if (primary) window.on('close', event => { if (!quitting) { event.preventDefault(); void quit(); } });
}

function trustedSender(event) {
  return event.senderFrame && event.senderFrame === event.sender.mainFrame && isLocalUrl(event.senderFrame.url, origin);
}

function configurePermissions(desktopSession) {
  const captureSources = createMacScreenSources({ desktopCapturer, systemPreferences, log,
    helperPath: path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, '../build/resources'), 'screen-share/LumenScreenSources') });
  screenPicker = createScreenPicker({ BrowserWindow, desktopCapturer: captureSources, ipcMain, systemPreferences, shell, log });
  desktopSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    !!contents && canGrantPermission(permission, details.requestingUrl || requestingOrigin, contents.getURL(), origin));
  const mediaAccess = createMediaAccess({ systemPreferences, shell, ipcMain, trustedSender, log });
  desktopSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!canGrantPermission(permission, details.requestingUrl, contents.getURL(), origin)) return callback(false);
    // Windows never asks; with its switch off the input opens but stays silent.
    // The operator windows explain that; this line keeps it in desktop.log.
    if (permission === 'media' && process.platform === 'win32' && details.mediaTypes?.includes('audio') && mediaAccess.blocked('microphone')) {
      log('[desktop] Windows privacy settings block microphone access for desktop apps; audio inputs will be silent.\n');
    }
    if (permission !== 'media' || process.platform !== 'darwin' || smokeDirectory) return callback(true);
    const kinds = (details.mediaTypes || []).filter(kind => kind === 'audio' || kind === 'video');
    void Promise.all(kinds.map(kind => systemPreferences.askForMediaAccess(kind === 'video' ? 'camera' : 'microphone')))
      .then(results => callback(results.every(Boolean)), () => callback(false));
  });
  desktopSession.setDisplayMediaRequestHandler((request, callback) => {
    if (!request.userGesture || !request.videoRequested || !request.frame || request.frame !== request.frame.top
      || !isLocalUrl(request.frame.url, origin) || !isLocalUrl(request.securityOrigin, origin) || screenPicker.active || quitting) {
      callback(null); return;
    }
    const parent = BrowserWindow.getAllWindows().find(window => window.webContents.mainFrame === request.frame.top) || mainWindow;
    void screenPicker.choose(request, parent).then(choice => {
      try {
        if (!request.frame || request.frame !== request.frame.top || !isLocalUrl(request.frame.url, origin)) callback(null);
        else callback(choice);
      } catch { /* Chromium discards a request after its frame closes. */ }
    }, () => { try { callback(null); } catch {} });
  });
  desktopSession.on('will-download', (_event, item) => {
    if (!smokeDirectory) return;
    const directory = path.join(smokeDirectory, 'downloads'); syncFs.mkdirSync(directory, { recursive: true });
    item.setSavePath(path.join(directory, `${Date.now()}-${path.basename(item.getFilename()).replace(/[<>:"/\\|?*]/g, '_')}`));
  });
}

ipcMain.on('lumen:open-external', (event, url) => {
  if (trustedSender(event) && isExternalUrl(url) && !isLocalUrl(url, origin)) void shell.openExternal(url).catch(error => log(`[desktop] Cannot open link: ${error.message}\n`));
});

// Opening another account's space starts Lumen again on that account's folder, so
// nothing of the one before stays in memory, in a window or on an output.
async function reopenIn(id, mode) {
  if (quitting || quitRequested) throw new Error('Lumen is closing.');
  let blocked = 'Lumen could not check what is running. Please try again.';
  try {
    const response = await fetch(`${origin}/api/access/status`, { signal: AbortSignal.timeout(5000) });
    if (response.ok) blocked = (await response.json()).releaseBlockedReason;
  } catch { /* Never close a station whose state cannot be read. */ }
  if (blocked) throw new Error(blocked);
  await spaces.saveSettings({ space: id, entry: mode });
  // Coming back asks for the password again.
  const storage = session.fromPartition(desktopSessionName);
  await storage.cookies.remove(origin, 'lumen_session').catch(() => {});
  await storage.cookies.flushStore().catch(() => {});
  log('[desktop] Opening another account on this computer.\n');
  quitting = true;
  relaunchAfterQuit = true;
  app.relaunch();
  // Let the page hear that it worked before its window goes.
  setTimeout(() => void shutDown(), 50);
}

async function removeSpace(id) {
  if (id === currentSpace) throw new Error('Open another account first, then remove this one.');
  if (!await spaces.exists(id)) return;
  const folder = spaces.directoryOf(id), { email } = await spaces.describe(id);
  await releaseActivation(folder, distribution);
  // To the Trash, never gone at once: these are someone's notes and recordings.
  await shell.trashItem(folder);
  await session.fromPartition(partitionOf(id)).clearStorageData().catch(() => {});
  log(`[desktop] Moved ${email ? 'an account' : 'an unused space'} to the Trash.\n`);
}

ipcMain.handle('lumen:spaces', async (event, request) => {
  if (!trustedSender(event) || !spaces || !request || typeof request !== 'object') return { error: 'Unavailable.' };
  const { action, id } = request;
  try {
    if (action === 'list') return { current: currentSpace, entry, spaces: (await spaces.list()).filter(space => space.email || space.id === currentSpace) };
    if (action === 'create') {
      const target = await spaces.fresh();
      if (target !== currentSpace) await reopenIn(target, request.mode === 'signup' ? 'signup' : 'signin');
      return { reopening: target !== currentSpace };
    }
    if (!validId(id) || !await spaces.exists(id)) return { error: 'That account is no longer on this computer.' };
    if (action === 'open') { if (id !== currentSpace) await reopenIn(id, 'signin'); return { reopening: id !== currentSpace }; }
    if (action === 'size') return { bytes: await spaces.size(id) };
    if (action === 'remove') { await removeSpace(id); return { removed: true }; }
    return { error: 'Unavailable.' };
  } catch (error) { return { error: error.message }; }
});

async function launchBackend(runtime, port, stationDirectory) {
  const bootstrap = app.isPackaged ? path.join(process.resourcesPath, 'backend.cjs') : path.join(__dirname, 'backend.cjs');
  const env = childEnvironment(process.env, {
    LUMEN_DESKTOP_RUNTIME_ROOT: runtime.root,
    // Only checks from source can turn accounts on or off; the shipped app always has them.
    LUMEN_DISTRIBUTION: !app.isPackaged && smokeDirectory && process.env.LUMEN_SMOKE_ACCOUNTS !== '1' ? '0' : '1',
    LUMEN_APP_VERSION: app.getVersion(),
    LUMEN_DATA_DIR: stationDirectory, LUMEN_CHROME_PATH: runtime.chromium,
    LUMEN_WHISPER_SERVER: runtime.whisper, LUMEN_DESKTOP_MODEL: runtime.model,
    ...(runtime.vad?{LUMEN_DESKTOP_VAD:runtime.vad}:{}),
    ...(runtime.soffice?{LUMEN_SOFFICE_PATH:runtime.soffice}:{}),
    PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'production',
    // Node's 4 default workers serve all file I/O and every hostname lookup. A
    // lookup on a network without internet can hang for tens of seconds; more
    // workers keep the local station answering meanwhile.
    UV_THREADPOOL_SIZE: '16',
  });
  const child = spawn(runtime.node, [bootstrap], { env, cwd: path.join(runtime.root, 'lumen'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  backend = child;
  child.stdout.on('data', log); child.stderr.on('data', log);
  return new Promise((resolve, reject) => {
    let ready = false;
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Lumen took too long to start. See desktop.log in the application data folder.')); }, 60000);
    child.once('error', error => { clearTimeout(timeout); reject(error); });
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      if (!ready) reject(new Error(`Lumen's backend stopped before startup (${signal || code}).`));
      else if (!quitting) {
        log(`[desktop] Backend exited (${signal || code}).\n`);
        if (!smokeDirectory) dialog.showErrorBox('Lumen stopped', 'The local station stopped unexpectedly. Close and reopen Lumen. Your saved library is retained.');
        quitting = true; app.exit(1);
      }
    });
    child.on('message', message => {
      if (message?.type === 'ready' && message.port === port) { ready = true; clearTimeout(timeout); resolve(); }
      if (message?.type === 'error') { clearTimeout(timeout); const error = new Error(message.message || 'Lumen could not start.'); error.code = message.code; reject(error); }
    });
  });
}

async function start() {
  const root = app.isPackaged ? process.resourcesPath : process.env.LUMEN_DESKTOP_RESOURCES || path.resolve(__dirname, '..', 'build', 'resources');
  const runtime = await runtimePaths(root);
  const userDirectory = app.getPath('userData');
  const configuredStationDirectory = process.env.LUMEN_DATA_DIR;
  if (!smokeDirectory && configuredStationDirectory && !path.isAbsolute(configuredStationDirectory)) {
    throw new Error('LUMEN_DATA_DIR must be an absolute folder path.');
  }
  // A folder chosen from outside holds one station and has no other accounts.
  const available = smokeDirectory || !configuredStationDirectory ? createSpaces(smokeDirectory || userDirectory, userDirectory) : null;
  if (available) { currentSpace = await available.current(); desktopSessionName = partitionOf(currentSpace); }
  const stationDirectory = available ? available.directoryOf(currentSpace) : configuredStationDirectory;
  await fs.mkdir(userDirectory, { recursive: true });
  logFile = path.join(userDirectory, 'desktop.log');
  try { if ((await fs.stat(logFile)).size > 2 * 1024 * 1024) await fs.rename(logFile, logFile + '.previous'); } catch (error) { if (error.code !== 'ENOENT') console.error(error); }
  const settings = available ?? createSpaces(userDirectory), saved = await settings.settings();
  const preferredPort = Number.isInteger(saved.port) && saved.port > 1024 && saved.port <= 65535 ? saved.port : 43117;
  if (['signin', 'signup'].includes(saved.entry)) entry = saved.entry;
  let port;
  for (let attempt = 0; attempt < 3; attempt++) {
    port = await availablePort(attempt ? 0 : preferredPort);
    try { await launchBackend(runtime, port, stationDirectory); break; }
    catch (error) { await stopBackend(); if (error.code !== 'EADDRINUSE' || attempt === 2) throw error; }
  }
  origin = `http://127.0.0.1:${port}`;
  await settings.saveSettings({ port, entry: undefined });
  ({ distribution } = await import(pathToFileURL(path.join(runtime.root, 'lumen', 'shared', 'distribution.js')).href));
  spaces = available;
  configurePermissions(session.fromPartition(desktopSessionName));
  displayOutputs = registerDisplayOutputs({ BrowserWindow, screen, ipcMain, origin, trustedSender, webPreferences, attachWindow });
  productionTelemetry = registerProductionTelemetry({ app, ipcMain, origin, trustedSender,
    session: session.fromPartition(desktopSessionName) });
  virtualDevices = registerVirtualDevices({ app, BrowserWindow, ipcMain, shell,
    session: session.fromPartition(desktopSessionName), origin, trustedSender, log });
  sleepBlocker = powerSaveBlocker.start('prevent-app-suspension');
  stopDisplaySleepProtection = preventDisplaySleepWhileLive({ powerSaveBlocker, readStatus: async signal => {
    const response = await fetch(`${origin}/api/studio/status`, { signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]) });
    if (!response.ok) throw new Error('Studio status unavailable.');
    return response.json();
  } });
  mainWindow = new BrowserWindow({ title: 'Lumen', width: 1440, height: 960, minWidth: 1000, minHeight: 680, show: false, backgroundColor: '#101113', webPreferences: webPreferences() });
  attachWindow(mainWindow, { primary: true });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  const template = [
    ...(process.platform === 'darwin' ? [{ label: 'Lumen', submenu: [{ role: 'about' }, { type: 'separator' }, { label: 'Quit Lumen', accelerator: 'Cmd+Q', click: () => void quit() }] }] : []),
    { label: 'File', submenu: [{ label: 'Open data folder', click: () => void shell.openPath(stationDirectory) }, { type: 'separator' }, { label: 'Quit Lumen', accelerator: process.platform === 'darwin' ? undefined : 'Ctrl+Q', click: () => void quit() }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, {
      label: 'Toggle Full Screen', accelerator: process.platform === 'darwin' ? 'Control+Command+F' : 'F11',
      click: (_item, window) => {
        if (!window || window.isDestroyed()) return;
        // Output shortcuts must use the same mode as F/Esc and the output
        // controls, rather than stacking native macOS fullscreen on top.
        if (!displayOutputs.toggleFullscreen(window.webContents).managed) window.setFullScreen(!window.isFullScreen());
      },
    }] },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  await mainWindow.loadURL(`${origin}/studio`);
  log(`[desktop] Lumen ready at ${origin}; station ${stationDirectory}\n`);
}

let relaunchAfterQuit = false;
// Opening Lumen again (Dock icon, Start menu, a second launch) while it is still
// closing must not bring back a window whose station has stopped: every control
// would fail. Start a fresh Lumen once this one has exited instead.
function reopen() {
  if (quitting) {
    if (!relaunchAfterQuit) { relaunchAfterQuit = true; app.relaunch(); log('[desktop] Lumen will open again once it has finished closing.\n'); }
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show(); mainWindow.focus();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  // Pages guard their unload while sources are captured (Studio) or edits are
  // unsaved, and Electron then cancels the close, and with it the quit, without
  // a word. Once the operator has chosen to quit, the station has already
  // stopped: let every page go, or Lumen keeps running unseen and the next
  // launch shows a window that can reach nothing ("Failed to fetch").
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-prevent-unload', event => { if (quitting) event.preventDefault(); });
  });
  app.on('child-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') log(`[desktop] ${details.name || details.serviceName || details.type} process stopped: ${details.reason} (${details.exitCode})\n`);
  });
  app.on('second-instance', reopen);
  app.on('before-quit', event => { if (!quitting) { event.preventDefault(); void quit(); } });
  app.on('window-all-closed', () => { if (!quitting) void quit(); });
  app.on('activate', reopen);
  void app.whenReady().then(start).catch(async error => {
    log(`[desktop] ${error.stack || error.message}\n`);
    await stopBackend();
    if (!smokeDirectory) dialog.showErrorBox('Lumen could not start', error.message);
    quitting = true; app.exit(1);
  });
}
