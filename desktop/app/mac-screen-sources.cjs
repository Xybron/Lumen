'use strict';
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);

function createMacScreenSources({ desktopCapturer, helperPath, systemPreferences, log = () => {}, run = execute, platform = process.platform }) {
  return { async getSources(options) {
    if (platform !== 'darwin' || !options.types.includes('window')) return desktopCapturer.getSources(options);
    let original = [], originalError;
    try { original = await desktopCapturer.getSources(options); } catch (error) { originalError = error; }
    // The Electron request comes first so a fresh install can request consent.
    if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
      if (originalError) throw originalError;
      return original;
    }
    try {
      const { stdout } = await run(helperPath, options.fetchWindowIcons ? [] : ['--list'], { timeout: 8000, maxBuffer: 12 * 1024 * 1024, encoding: 'utf8', windowsHide: true });
      const extra = JSON.parse(stdout);
      if (!Array.isArray(extra)) throw Error('Invalid window list');
      const byId = new Map(original.map(source => [source.id, source]));
      for (const source of extra.slice(0, 200)) {
        if (!/^window:\d+:0$/.test(source.id) || typeof source.name !== 'string' || typeof source.appName !== 'string') continue;
        const previous = byId.get(source.id);
        byId.set(source.id, { ...previous, id: source.id, name: source.name.slice(0, 512), appName: source.appName.slice(0, 160), display_id: previous?.display_id || '', appIcon: previous?.appIcon || source.icon || '' });
      }
      return [...byId.values()];
    } catch (error) {
      log(`[screen-share] native window discovery unavailable (${error.code || error.name || 'error'}); using desktop windows\n`);
      if (originalError) throw originalError;
      return original;
    }
  } };
}
module.exports = { createMacScreenSources };
