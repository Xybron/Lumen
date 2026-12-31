'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { registerDisplayOutputs } = require('../app/display-outputs.cjs');
function fixture(t, platform = 'darwin') {
  const laptop = { id: 1, label: 'Laptop', internal: true, bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 25, width: 1512, height: 930 } };
  const projector = { id: 2, label: 'Projector', bounds: { x: -1920, y: -100, width: 1920, height: 1080 }, workArea: { x: -1920, y: -100, width: 1920, height: 1080 } };
  let displays = [laptop, projector]; const windows = [], handlers = new Map();
  class Window extends EventEmitter {
    constructor(options) { super(); this.options = options; this.bounds = { ...laptop.bounds }; this.webContents = new EventEmitter(); this.webContents.send = () => {}; this.full = false; this.destroyed = false; this.events = [];
      this.macOS = false; this.macOSMay = options.fullscreenable !== false; windows.push(this); }
    getBounds() { return this.bounds; } setBounds(bounds) { this.bounds = bounds; this.events.push('bounds'); }
    isSimpleFullScreen() { return this.full; } isFullScreen() { return this.full; }
    setSimpleFullScreen(value) {
      // Electron puts the old window style back as it was. If macOS's own fullscreen came on in between, macOS ends the app.
      if (value && !this.full) this.macOSBefore = this.macOS;
      if (!value && this.full && this.macOS !== this.macOSBefore) throw new Error('NSWindowStyleMaskFullScreen cleared on a window outside of a full screen transition');
      this.full = value; this.events.push('simple:' + value);
    }
    setFullScreen(value) { this.full = value; this.events.push('native:' + value); }
    setAlwaysOnTop(value, level) { this.top = value; this.level = value ? level : 'normal'; }
    setVisibleOnAllWorkspaces(value, options) { this.allSpaces = value; this.workspaceOptions = options; if (!options.visibleOnFullScreen) this.macOSMay = true; }
    setFullScreenable(value) { this.macOSMay = value; }
    pressGreenButton() { if (this.macOSMay) this.macOS = !this.macOS; }
    isDestroyed() { return this.destroyed; } isMinimized() { return false; }
    show() { this.fullWhenShown = this.full; if (windows[0].macOS) this.macOS ||= this.macOSMay; } focus() {} async loadURL(url) { this.url = url; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    static fromWebContents(sender) { return windows.find(w => w.webContents === sender); }
    static getAllWindows() { return windows.filter(w => !w.destroyed); }
  }
  const operator = new Window({}); const screen = new EventEmitter();
  Object.assign(screen, { getAllDisplays: () => displays, getPrimaryDisplay: () => laptop, getDisplayMatching: bounds => bounds.x < 0 ? projector : laptop });
  const ipcMain = { handle: (key, fn) => handlers.set(key, fn), removeHandler: key => handlers.delete(key) };
  const manager = registerDisplayOutputs({ BrowserWindow: Window, screen, ipcMain, origin: 'http://127.0.0.1:43117', trustedSender: e => e.trusted === true, webPreferences: () => ({ sandbox: true }), attachWindow() {}, platform });
  t.after(() => manager.close());
  const call = (name, args, sender = operator.webContents, trusted = true) => handlers.get('lumen:displays:' + name)({ sender, trusted }, args);
  return { operator, windows, laptop, projector, screen, call, manager, removeProjector() { displays = [laptop]; screen.emit('display-removed'); } };
}
for (const platform of ['darwin', 'win32']) test(`${platform}: assigned outputs place before fullscreen, reuse their window, and leave operator untouched`, async t => {
  const f = fixture(t, platform); assert.equal(f.call('list')[1].id, 'desktop-2');
  const result = await f.call('open', { outputId: 'screen_main', displayId: 'desktop-2' });
  assert.equal(result.status, 'opened'); assert.equal(result.fullscreenRequired, false);
  const output = f.windows[1]; assert.deepEqual(output.bounds, f.projector.bounds); assert.equal(output.full, true); assert.equal(f.operator.full, false);
  assert.equal(output.fullWhenShown, true, 'Assigned output must enter fullscreen before it is shown');
  const eventCount = output.events.length; f.screen.emit('display-metrics-changed');
  assert.equal(output.events.length, eventCount, 'Unrelated display events must not interrupt fullscreen');
  assert.ok(output.events.indexOf('bounds') < output.events.indexOf(platform === 'darwin' ? 'simple:true' : 'native:true'));
  assert.match(output.url, /^http:\/\/127.0.0.1:43117\/studio\/output\/screen_main\?display=1$/);
  f.call('exit-fullscreen', undefined, output.webContents); assert.equal(output.full, false);
  f.call('toggle-fullscreen', undefined, output.webContents); assert.equal(output.full, true);
  f.call('toggle-fullscreen', undefined, output.webContents); assert.equal(output.full, false);
  await f.call('open', { outputId: 'screen_main', displayId: 'desktop-2' }); assert.equal(f.windows.length, 2); assert.equal(output.full, true);
  f.removeProjector(); assert.equal(output.destroyed, true); assert.equal(f.operator.destroyed, false);
  assert.equal((await f.call('open', { outputId: 'screen_main', displayId: 'desktop-2' })).status, 'disconnected'); assert.equal(f.windows.length, 2);
});
test('manual outputs remain windowed and privilege checks reject foreign senders and unsafe destinations', async t => {
  const f = fixture(t);
  assert.throws(() => f.call('list', undefined, f.operator.webContents, false), /main frame/);
  for (const outputId of ['../studio', 'https://example.com', 'a/b', '']) assert.equal((await f.call('open', { outputId, displayId: null })).status, 'invalid-url');
  assert.equal((await f.call('open', { outputId: 'program', displayId: null })).status, 'opened');
  assert.equal(f.windows[1].full, false);
  assert.equal(f.windows[1].top, false);
  assert.equal(f.windows[1].allSpaces, false);
  assert.deepEqual(f.call('toggle-fullscreen', undefined, f.operator.webContents), { managed: false });
});
test('macOS output stays above system chrome across focus and display changes; explicit exit releases it', async t => {
  const f = fixture(t);
  await f.call('open', { outputId: 'program', displayId: 'desktop-2' });
  const output = f.windows[1];
  const assertCovered = () => {
    assert.equal(output.full, true);
    assert.equal(output.top, true);
    assert.equal(output.level, 'screen-saver');
    assert.equal(output.allSpaces, true);
    assert.deepEqual(output.workspaceOptions, { visibleOnFullScreen: true, skipTransformProcessType: true });
    assert.deepEqual(output.bounds, f.projector.bounds);
    assert.equal(f.operator.top, undefined, 'The operator window must retain normal window ordering');
  };
  assertCovered();
  output.emit('blur'); f.operator.emit('focus');
  assertCovered();
  const before = [...output.events];
  await f.call('open', { outputId: 'program', displayId: 'desktop-2' });
  assert.deepEqual(output.events, before, 'Reopening an already-fullscreen output must not drop fullscreen');
  f.projector.bounds = { x: 1512, y: 100, width: 2560, height: 1440 };
  f.screen.emit('display-metrics-changed'); assertCovered();
  f.manager.toggleFullscreen(output.webContents);
  assert.equal(output.full, false); assert.equal(output.top, false); assert.equal(output.allSpaces, false);
  f.screen.emit('display-metrics-changed');
  assert.equal(output.full, false, 'Do not undo an intentional exit');
  f.manager.toggleFullscreen(output.webContents); assertCovered();
  await f.call('open', { outputId: 'program', displayId: null });
  assert.equal(output.full, false); assert.equal(output.top, false); assert.equal(output.allSpaces, false);
  assert.deepEqual(f.manager.toggleFullscreen(f.operator.webContents), { managed: false });
});
for (const displayId of ['desktop-1', 'desktop-2']) test(`macOS never puts its own fullscreen on an output on ${displayId}, so a new display cannot end the app`, async t => {
  const f = fixture(t), display = () => displayId === 'desktop-1' ? f.laptop : f.projector;
  f.operator.pressGreenButton(); assert.equal(f.operator.macOS, true);
  await f.call('open', { outputId: 'program', displayId });
  const output = f.windows[1], covered = () => { assert.equal(output.full, true); assert.equal(output.macOS, false); assert.deepEqual(output.bounds, display().bounds); };
  covered();
  // A display that joins moves the others, and macOS can resize windows with it.
  display().bounds = { ...display().bounds, x: display().bounds.x - 1920 }; f.screen.emit('display-added'); covered();
  f.call('exit-fullscreen', undefined, output.webContents); assert.equal(output.full, false);
  output.pressGreenButton(); assert.equal(output.macOS, false, 'The green button only makes the window larger');
  f.call('toggle-fullscreen', undefined, output.webContents); covered();
  f.operator.pressGreenButton(); f.call('exit-fullscreen', undefined, output.webContents); assert.equal(output.full, false);
});
test('a manual output opened beside a fullscreen operator window stays a window that can be moved', async t => {
  const f = fixture(t); f.operator.pressGreenButton();
  await f.call('open', { outputId: 'program', displayId: null });
  assert.deepEqual([f.windows[1].full, f.windows[1].macOS], [false, false]);
  f.call('toggle-fullscreen', undefined, f.windows[1].webContents); assert.equal(f.windows[1].full, true);
  f.screen.emit('display-added'); f.call('exit-fullscreen', undefined, f.windows[1].webContents); assert.equal(f.windows[1].full, false);
});
test('windows: outputs keep the fullscreen of the system', async t => {
  const f = fixture(t, 'win32'); await f.call('open', { outputId: 'program', displayId: 'desktop-2' });
  assert.equal(f.windows[1].options.fullscreenable, true); assert.ok(f.windows[1].events.includes('native:true'));
});
