'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

// The picker owns each request and its source list. A renderer may select only
// a source shown by that picker; refresh and cancellation cannot leak into the
// next request or silently substitute an entire display for a closed window.
function createScreenPicker({ BrowserWindow, desktopCapturer, ipcMain, systemPreferences, shell, log = () => {}, platform = process.platform }) {
  const pickerFile = path.join(__dirname, 'picker.html');
  let active;
  const permission = () => platform === 'darwin' ? systemPreferences.getMediaAccessStatus('screen') : 'granted';
  const valid = event => active && !active.picker.isDestroyed()
    && event.sender === active.picker.webContents && event.senderFrame === event.sender.mainFrame
    && event.senderFrame.url === pathToFileURL(pickerFile).href;
  const report = (stage, error) => log(`[screen-share] ${stage}; permission=${permission()}; ${String(error?.message || error).replace(/[\r\n]/g, ' ').slice(0, 300)}\n`);
  // One unavailable thumbnail must not hide every window in the picker.
  const image = value => { try { return typeof value === 'string' ? (value.startsWith('data:image/png;base64,') ? value : '') : value && !value.isEmpty() ? value.toDataURL() : ''; } catch { return ''; } };

  async function refresh(state) {
    if (state.loading) return state.loading;
    state.loading = (async () => {
      try {
        // macOS's preflight status may be "denied" before the first request.
        // Always let enumeration request access; never gate it on that status.
        let sources;
        try {
          sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 360, height: 220 }, fetchWindowIcons: true });
        } catch (error) {
          report('preview enumeration failed', error);
          if (active !== state) throw error;
          if (['denied', 'restricted', 'not-determined'].includes(permission())) throw error;
          // Some macOS versions fail while generating previews. Retry without
          // images and keep working source types available if just one fails.
          const results = await Promise.allSettled(['screen', 'window'].map(type => desktopCapturer.getSources({ types: [type], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false })));
          sources = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
          if (!sources.length) throw error;
        }
        if (active !== state) throw Error('The screen picker is no longer active.');
        const pickerId = state.picker.getMediaSourceId();
        state.sources = sources.filter(source => source.id !== pickerId);
        const status = permission();
        if (['denied', 'restricted', 'not-determined'].includes(status)) {
          state.sources = [];
          return { audio: state.audio, permission: status, issue: 'access', sources: [] };
        }
        log(`[screen-share] sources ready; permission=${status}; windows=${state.sources.filter(source => source.id.startsWith('window:')).length}; screens=${state.sources.filter(source => source.id.startsWith('screen:')).length}\n`);
        return { audio: state.audio, permission: status, issue: '', sources: state.sources.map(source => ({
          id: source.id, kind: source.id.startsWith('screen:') ? 'screen' : 'window', name: source.name, appName: source.appName || '',
          thumbnail: image(source.thumbnail), icon: image(source.appIcon),
        })) };
      } catch (error) {
        if (active !== state) throw error;
        state.sources = [];
        report('enumeration failed', error);
        const access = permission();
        return { audio: state.audio, permission: access, sources: [], issue: ['denied', 'restricted', 'not-determined'].includes(access) ? 'access' : 'unavailable' };
      }
    })();
    try { return await state.loading; } finally { state.loading = null; }
  }

  ipcMain.handle('lumen:picker:sources', event => {
    if (!valid(event)) throw Error('The screen picker is no longer active.');
    return refresh(active);
  });
  ipcMain.handle('lumen:picker:choose', async (event, value) => {
    if (!valid(event)) return { ok: false, error: 'The screen picker is no longer active.' };
    const state = active, selected = state.sources.find(source => source.id === value?.id);
    if (state.selecting || state.loading || !selected) return { ok: false, error: 'Choose an available screen or window.' };
    state.selecting = true;
    try {
      // Enumeration is inexpensive without previews. Verify again immediately
      // before granting capture so a window closed after selection is rejected.
      const sources = await desktopCapturer.getSources({ types: [selected.id.startsWith('screen:') ? 'screen' : 'window'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
      if (active !== state) return { ok: false, error: 'Screen selection was cancelled.' };
      const source = sources.find(item => item.id === selected.id);
      if (!source) return { ok: false, error: 'That screen or window is no longer available. Refresh and choose another.' };
      state.finish({ video: source, ...(state.audio && value.audio === true ? { audio: 'loopback' } : {}) });
      return { ok: true };
    } catch (error) {
      report('selection failed', error);
      return { ok: false, error: 'This screen or window could not be shared. Refresh and try again.' };
    } finally { state.selecting = false; }
  });
  ipcMain.handle('lumen:picker:settings', async event => {
    if (!valid(event) || platform !== 'darwin') return false;
    // A fixed destination, exposed only to this local picker, never a URL from
    // the page. Opening Settings does not grant or change any OS permission.
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
    return true;
  });
  const cancel = event => { if (valid(event)) active.finish(null); };
  ipcMain.on('lumen:picker:cancel', cancel);

  return {
    get active() { return !!active; },
    async choose(request, parent) {
      if (active) return Promise.resolve(null);
      const picker = new BrowserWindow({
        width: 860, height: 620, minWidth: 560, minHeight: 500, title: 'Screen share',
        parent, modal: true, show: false, backgroundColor: '#17181a', autoHideMenuBar: true,
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, preload: path.join(__dirname, 'picker-preload.cjs'), partition: 'lumen-picker' },
      });
      picker.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      picker.webContents.on('will-navigate', event => event.preventDefault());
      picker.webContents.session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
      picker.webContents.session.setPermissionCheckHandler(() => false);
      return new Promise(resolve => {
        const state = { picker, sources: [], loading: null, selecting: false, audio: request.audioRequested && platform === 'win32' };
        const finish = value => {
          if (active !== state) return;
          active = undefined; resolve(value);
          if (!picker.isDestroyed()) picker.destroy();
        };
        state.finish = finish;
        active = state;
        picker.on('closed', () => finish(null));
        picker.webContents.on('render-process-gone', () => finish(null));
        picker.once('ready-to-show', () => picker.show());
        void picker.loadFile(pickerFile).catch(() => finish(null));
      });
    },
    cancel() { active?.finish(null); },
    close() {
      active?.finish(null);
      for (const name of ['sources', 'choose', 'settings']) ipcMain.removeHandler('lumen:picker:' + name);
      ipcMain.removeListener('lumen:picker:cancel', cancel);
    },
  };
}

module.exports = { createScreenPicker };
