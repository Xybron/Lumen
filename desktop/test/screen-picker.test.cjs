'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const { createScreenPicker } = require('../app/screen-picker.cjs');
const picture = { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,preview' };
const source = (id, name) => ({ id, name, thumbnail: picture, appIcon: id.startsWith('window:') ? picture : null });
function fixture(t, platform = 'darwin') {
  const handlers = new Map(), listeners = new Map(), windows = [], calls = [], links = [];
  let sources = [source('screen:1:0', 'Built-in display'), source('window:2:0', 'Sermon.pdf — Preview'), source('window:999:0', 'Share a screen or window')];
  let status = 'granted', enumeration;
  class Window extends EventEmitter {
    constructor(options) { super(); this.options = options; this.webContents = new EventEmitter(); this.webContents.mainFrame = {}; this.webContents.setWindowOpenHandler = () => {}; this.webContents.session = { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} }; windows.push(this); }
    isDestroyed() { return !!this.destroyed; }
    getMediaSourceId() { return 'window:999:0'; }
    show() {}
    async loadFile(file) { this.webContents.mainFrame.url = pathToFileURL(file).href; }
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => listeners.set(name, fn), removeHandler: name => handlers.delete(name), removeListener: name => listeners.delete(name) };
  const picker = createScreenPicker({ BrowserWindow: Window, ipcMain, platform,
    desktopCapturer: { getSources: async options => { calls.push(options); return enumeration ? enumeration(options) : sources; } },
    systemPreferences: { getMediaAccessStatus: () => status }, shell: { openExternal: async url => links.push(url) } });
  t.after(() => picker.close());
  const event = () => ({ sender: windows.at(-1).webContents, senderFrame: windows.at(-1).webContents.mainFrame });
  const call = (name, value, sender = event()) => handlers.get('lumen:picker:' + name)(sender, value);
  return { picker, windows, calls, links, call, event, start: () => picker.choose({ audioRequested: true }, {}),
    cancel: () => listeners.get('lumen:picker:cancel')(event()), sources: value => sources = value,
    permission: value => status = value, enumerate: value => enumeration = value };
}

test('lists app windows and screens with icons, excludes the picker, and grants only the chosen window', async t => {
  const f = fixture(t), result = f.start();
  assert.equal(await f.start(), null, 'Concurrent capture cannot open another picker');
  const list = await f.call('sources');
  assert.deepEqual(list.sources.map(s => s.kind), ['screen', 'window']);
  assert.equal(list.sources[1].icon, picture.toDataURL());
  assert.equal(list.audio, false);
  assert.deepEqual(f.calls[0].types, ['screen', 'window']);
  assert.equal((await f.call('choose', { id: 'window:unknown' })).ok, false);
  assert.equal((await f.call('choose', { id: 'window:2:0', audio: true })).ok, true);
  const choice = await result;
  assert.equal(choice.video.id, 'window:2:0');
  assert.equal(choice.audio, undefined);
  assert.equal(f.calls.at(-1).thumbnailSize.width, 0);
  assert.equal(f.picker.active, false);
});

test('permission guidance and refreshed windows are available without cancelling capture', async t => {
  const f = fixture(t); f.permission('denied'); const result = f.start();
  const denied = await f.call('sources');
  assert.equal(denied.permission, 'denied');
  assert.equal(denied.issue, 'access');
  assert.equal(f.calls.length, 1, 'Preflight denial must not prevent macOS from requesting access');
  assert.equal(await f.call('settings'), true);
  assert.deepEqual(f.links, ['x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture']);
  f.permission('granted'); f.sources([source('window:3:0', 'Slides — Keynote')]);
  const refreshed = await f.call('sources');
  assert.equal(refreshed.permission, 'granted'); assert.equal(refreshed.sources[0].name, 'Slides — Keynote');
  f.cancel(); assert.equal(await result, null);
});

test('fresh macOS access can be granted during enumeration despite a denied preflight', async t => {
  const f = fixture(t), result = f.start();
  f.permission('denied');
  f.enumerate(() => { f.permission('granted'); return [source('window:6:0', 'Allowed after prompt')]; });
  const list = await f.call('sources');
  assert.equal(list.permission, 'granted');
  assert.equal(list.issue, '');
  assert.equal(list.sources.length, 1);
  f.cancel(); await result;
});

test('closed or unavailable windows never fall back to whole-screen capture', async t => {
  const f = fixture(t), result = f.start(); await f.call('sources');
  f.sources([source('screen:1:0', 'Display')]);
  assert.match((await f.call('choose', { id: 'window:2:0' })).error, /no longer available/);
  assert.equal(f.picker.active, true);
  f.enumerate(() => { throw Error('OS unavailable'); });
  assert.equal((await f.call('sources')).issue, 'unavailable');
  assert.equal((await f.call('choose', { id: 'window:2:0' })).ok, false);
  f.cancel(); assert.equal(await result, null);
});

test('preview failures retry each source type without previews and preserve working windows', async t => {
  const f = fixture(t), result = f.start();
  f.enumerate(options => {
    if (options.thumbnailSize.width || options.types.includes('screen')) throw Error('Preview service unavailable');
    return [source('window:4:0', 'Working window')];
  });
  const list = await f.call('sources');
  assert.equal(list.issue, '');
  assert.equal(list.sources[0].id, 'window:4:0');
  assert.equal(f.calls.length, 3);
  assert.equal((await f.call('choose', { id: 'window:4:0' })).ok, true);
  assert.equal((await result).video.id, 'window:4:0');
});

test('one broken image cannot erase otherwise available sources', async t => {
  const f = fixture(t), result = f.start();
  const broken = { isEmpty: () => false, toDataURL: () => { throw Error('Invalid native image'); } };
  f.sources([{ ...source('window:5:0', 'No preview'), thumbnail: broken, appIcon: broken }]);
  const list = await f.call('sources');
  assert.equal(list.sources.length, 1);
  assert.equal(list.sources[0].thumbnail, '');
  assert.equal(list.sources[0].icon, '');
  assert.equal(list.issue, '');
  f.cancel(); await result;
});

test('foreign pages and child frames cannot enumerate, select or open system settings', async t => {
  const f = fixture(t), result = f.start();
  for (const event of [{ sender: {}, senderFrame: {} }, { ...f.event(), senderFrame: { url: f.event().senderFrame.url } }]) {
    assert.throws(() => f.call('sources', undefined, event), /no longer active/);
    assert.equal((await f.call('choose', { id: 'window:2:0' }, event)).ok, false);
    assert.equal(await f.call('settings', undefined, event), false);
  }
  assert.equal(f.calls.length, 0); assert.equal(f.links.length, 0);
  f.cancel(); assert.equal(await result, null);
});

test('cancellation during enumeration cannot populate the next picker', async t => {
  const f = fixture(t); let release;
  f.enumerate(() => new Promise(resolve => { release = resolve; }));
  const first = f.start(), loading = f.call('sources');
  f.cancel(); assert.equal(await first, null);
  const next = f.start(); release([source('window:old:0', 'Old private window')]);
  await assert.rejects(loading, /no longer active/);
  assert.equal((await f.call('choose', { id: 'window:old:0' })).ok, false);
  f.cancel(); assert.equal(await next, null);
});

test('Windows system audio remains opt-in and cannot open macOS settings', async t => {
  const f = fixture(t, 'win32'), result = f.start();
  assert.equal((await f.call('sources')).audio, true);
  assert.equal(await f.call('settings'), false);
  await f.call('choose', { id: 'window:2:0', audio: true });
  assert.equal((await result).audio, 'loopback');
  const next = f.start(); await f.call('sources'); await f.call('choose', { id: 'screen:1:0' });
  assert.equal((await next).audio, undefined);
});
