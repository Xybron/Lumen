'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMacScreenSources } = require('../app/mac-screen-sources.cjs');

test('merges windows from other desktops and preserves Electron preview images and screen IDs', async () => {
  const thumbnail = {}, appIcon = {}, calls = [];
  const provider = createMacScreenSources({ platform: 'darwin', helperPath: '/trusted/LumenScreenSources', systemPreferences: { getMediaAccessStatus: () => 'granted' },
    desktopCapturer: { getSources: async () => [{ id: 'screen:1:0', name: 'Display' }, { id: 'window:7:0', name: 'Current', thumbnail, appIcon }] },
    run: async (file, args) => { calls.push([file, args]); return { stdout: JSON.stringify([{ id: 'window:7:0', name: 'Current', appName: 'Preview', icon: 'new' }, { id: 'window:8:0', name: 'Other desktop', appName: 'Calculator', icon: 'data:image/png;base64,icon' }, { id: 'screen:injected', name: 'Invalid', appName: 'Invalid' }]) }; },
  });
  const list = await provider.getSources({ types: ['screen', 'window'], fetchWindowIcons: true });
  assert.deepEqual(list.map(s => s.id), ['screen:1:0', 'window:7:0', 'window:8:0']);
  assert.equal(list[1].thumbnail, thumbnail); assert.equal(list[1].appIcon, appIcon);
  assert.equal(list[2].appName, 'Calculator');
  assert.deepEqual(calls, [['/trusted/LumenScreenSources', []]]);
  await provider.getSources({ types: ['window'], fetchWindowIcons: false });
  assert.deepEqual(calls[1][1], ['--list']);
});

test('does not invoke a native helper without macOS capture consent', async () => {
  let ran = false, requested = false;
  const provider = createMacScreenSources({ platform: 'darwin', systemPreferences: { getMediaAccessStatus: () => 'denied' },
    desktopCapturer: { getSources: async () => { requested = true; throw Error('Permission required'); } },
    run: async () => { ran = true; },
  });
  await assert.rejects(provider.getSources({ types: ['window'] }), /Permission required/);
  assert.equal(requested, true); assert.equal(ran, false);
});

test('native discovery failures preserve the working desktop list', async () => {
  const original = [{ id: 'window:7:0', name: 'Current desktop' }];
  const provider = createMacScreenSources({ platform: 'darwin', systemPreferences: { getMediaAccessStatus: () => 'granted' },
    desktopCapturer: { getSources: async () => original }, run: async () => { throw Error('Timed out'); },
  });
  assert.deepEqual(await provider.getSources({ types: ['window'] }), original);
});

test('Windows and screen-only discovery keep using the original provider', async () => {
  for (const [platform, types] of [['win32', ['window']], ['darwin', ['screen']]]) {
    const provider = createMacScreenSources({ platform, desktopCapturer: { getSources: async options => options.types }, run: async () => { throw Error('Must not run'); } });
    assert.deepEqual(await provider.getSources({ types }), types);
  }
});
