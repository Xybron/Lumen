'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createMediaAccess, SETTINGS_PAGES } = require('../app/media-access.cjs');

function setup({ platform = 'win32', state = 'granted', trusted = true, openExternal } = {}) {
  const handlers = new Map(), opened = [], logs = [];
  const access = createMediaAccess({ platform, log: line => logs.push(line),
    systemPreferences: { getMediaAccessStatus: kind => typeof state === 'function' ? state(kind) : state },
    shell: { openExternal: openExternal ?? (async url => { opened.push(url); }) },
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    trustedSender: () => trusted });
  const invoke = request => handlers.get('lumen:media-access')({}, request);
  return { access, invoke, opened, logs };
}

test('the Windows switch is read for microphones and cameras and reported as blocked', async () => {
  const { access, invoke } = setup({ state: kind => kind === 'microphone' ? 'denied' : 'granted' });
  assert.equal(await invoke({ kind: 'microphone' }), 'denied');
  assert.equal(await invoke({ kind: 'camera' }), 'granted');
  assert.equal(access.blocked('microphone'), true);
  assert.equal(access.blocked('camera'), false);
  assert.equal(setup({ state: 'restricted' }).access.blocked('microphone'), true, 'A computer-wide block counts');
});

test('unreadable or unknown answers never claim a block, and other systems have no switch', async () => {
  assert.equal(await setup({ state: () => { throw new Error('WinRT unavailable'); } }).invoke({ kind: 'microphone' }), 'unknown');
  assert.equal(await setup({ state: 'surprising' }).invoke({ kind: 'microphone' }), 'unknown');
  assert.equal(setup({ state: () => { throw new Error('no'); } }).access.blocked('microphone'), false);
  assert.equal(await setup({ platform: 'linux', state: 'denied' }).invoke({ kind: 'microphone' }), 'granted');
});

test('the settings page for the switch opens on Windows and macOS only', async () => {
  const windows = setup();
  assert.equal(await windows.invoke({ kind: 'microphone', action: 'open-settings' }), true);
  assert.equal(await windows.invoke({ kind: 'camera', action: 'open-settings' }), true);
  assert.deepEqual(windows.opened, ['ms-settings:privacy-microphone', 'ms-settings:privacy-webcam']);
  const mac = setup({ platform: 'darwin' });
  await mac.invoke({ kind: 'microphone', action: 'open-settings' });
  assert.deepEqual(mac.opened, [SETTINGS_PAGES.darwin.microphone]);
  assert.equal(await setup({ platform: 'linux' }).invoke({ kind: 'microphone', action: 'open-settings' }), false);
  const failing = setup({ openExternal: async () => { throw new Error('no handler'); } });
  assert.equal(await failing.invoke({ kind: 'microphone', action: 'open-settings' }), false);
  assert.match(failing.logs[0], /Cannot open microphone privacy settings/);
});

test('only Lumen windows may ask, and only about cameras and microphones', async () => {
  await assert.rejects(setup({ trusted: false }).invoke({ kind: 'microphone' }), /denied/);
  await assert.rejects(setup().invoke({ kind: 'screen' }), /Unknown media kind/);
  await assert.rejects(setup().invoke(null), /Unknown media kind/);
});
