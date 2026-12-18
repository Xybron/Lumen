'use strict';

// macOS asks the operator before Lumen first opens a camera or microphone.
// Windows asks nothing: one switch in Settings covers every desktop app, and
// while it is off Windows hands desktop apps silence instead of an error. Let
// the operator windows read that switch and open the page that changes it.

const SETTINGS_PAGES = {
  win32: { microphone: 'ms-settings:privacy-microphone', camera: 'ms-settings:privacy-webcam' },
  darwin: {
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
  },
};
const STATES = new Set(['granted', 'denied', 'restricted', 'not-determined', 'unknown']);
const KINDS = new Set(['microphone', 'camera']);

function createMediaAccess({ platform = process.platform, systemPreferences, shell, ipcMain, trustedSender, log = () => {} }) {
  /** Electron reads the Windows switch for all desktop apps and the macOS per-app consent. */
  function status(kind) {
    if (!SETTINGS_PAGES[platform]) return 'granted';
    try {
      const state = systemPreferences.getMediaAccessStatus(kind);
      return STATES.has(state) ? state : 'unknown';
    } catch { return 'unknown'; }
  }
  const blocked = kind => ['denied', 'restricted'].includes(status(kind));

  ipcMain.handle('lumen:media-access', async (event, request) => {
    if (!trustedSender(event)) throw new Error('Media access request denied.');
    const kind = request?.kind;
    if (!KINDS.has(kind)) throw new Error('Unknown media kind.');
    if (request.action !== 'open-settings') return status(kind);
    const page = SETTINGS_PAGES[platform]?.[kind];
    if (!page) return false;
    try { await shell.openExternal(page); return true; }
    catch (error) { log(`[desktop] Cannot open ${kind} privacy settings: ${error.message}\n`); return false; }
  });

  return { status, blocked };
}

module.exports = { createMediaAccess, SETTINGS_PAGES };
