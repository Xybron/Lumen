// macOS integration check: covers a connected display for about 15 seconds with disposable windows.
// Run with Electron, not Node; no backend or station data is opened.
const { app, BrowserWindow, Menu, screen } = require('electron');
const { registerDisplayOutputs } = require('../app/display-outputs.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const scratch = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lumen-output-check-'));
app.setPath('userData', scratch);
const pause = ms => new Promise(r => setTimeout(r, ms));
let server, manager;
app.whenReady().then(async () => {
  assert.equal(process.platform, 'darwin', 'This integration check is for macOS');
  server = http.createServer((_q, r) => r.end('<!doctype html><style>html{background:#14212b;color:white;font:30px system-ui}body{margin:5vw}</style><h1>Lumen output check</h1><p>Fullscreen stability test. It ends by itself in a few seconds.</p>'));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const operator = new BrowserWindow({ width: 650, height: 440, show:false, title:'Lumen output test controls' });
  const origin = `http://127.0.0.1:${server.address().port}`;
  await operator.loadURL(origin); operator.show(); app.focus({ steal: true }); await pause(500);
  const handlers = new Map();
  const connected = screen.getAllDisplays();
  const display = connected.find(d => d.id !== screen.getDisplayMatching(operator.getBounds()).id) || connected[0];
  manager = registerDisplayOutputs({BrowserWindow, screen, ipcMain: {handle:(n,f)=>handlers.set(n,f),removeHandler:n=>handlers.delete(n)}, origin, trustedSender:()=>true, webPreferences:()=>({sandbox:true}),attachWindow:()=>{}});
  const handled = name => handlers.get(`lumen:displays:${name}`)({ sender: output.webContents });
  const operatorFullscreen = async value => {
    const done = new Promise(r => operator.once(value ? 'enter-full-screen' : 'leave-full-screen', r));
    operator.setFullScreen(value); await Promise.race([done, pause(4000)]); assert.equal(operator.isFullScreen(), value);
  };
  const open = displayId => handlers.get('lumen:displays:open')({sender:operator.webContents},{outputId:'test',displayId});
  // As before a service: the operator's window is in macOS's own fullscreen when the output opens.
  await operatorFullscreen(true);
  await open(`desktop-${display.id}`);
  const output = BrowserWindow.getAllWindows().find(w => w !== operator);
  const checks = [];
  const { execFileSync } = require('node:child_process');
  const assertNativeLevel = () => {
    const windowId = output.getMediaSourceId().split(':')[1];
    const layer = Number(execFileSync('/usr/bin/swift', ['-e', 'import CoreGraphics; let id = Int(CommandLine.arguments[1])!; let ws = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] ?? []; for w in ws { if (w[kCGWindowNumber as String] as? Int) == id { print(w[kCGWindowLayer as String] as? Int ?? -1) } }', windowId], {encoding:'utf8', timeout:30000}).trim());
    assert.equal(layer, 1000, 'Native audience window must be at the screen-saver level, above the menu bar');
  };
  const covered = name => {
    assert.equal(output.isFullScreen(),false,'macOS put its own fullscreen on the output');
    assert.equal(output.isSimpleFullScreen(),true);
    assert.equal(output.isAlwaysOnTop(),true);
    assert.equal(output.isVisibleOnAllWorkspaces(),true);
    assert.deepEqual(output.getBounds(),display.bounds);
    checks.push(name);
  };
  await pause(1200); covered('Assigned display opens fullscreen at exact screen bounds beside a fullscreen operator window');
  output.setBounds({ ...display.bounds, height: display.bounds.height - 40 }); screen.emit('display-added'); await pause(500);
  covered('Output covers its display again after another one was connected');
  handled('exit-fullscreen'); output.focus(); await pause(300);
  Menu.sendActionToFirstResponder('toggleFullScreen:'); await pause(1200);
  assert.equal(output.isFullScreen(), false, 'The green button put macOS fullscreen on the output'); checks.push('The green button cannot put the output in macOS fullscreen');
  handled('toggle-fullscreen'); await pause(300); covered('Output returns to its own fullscreen');
  await operatorFullscreen(false); await pause(300); covered('Leaving the fullscreen that the operator window had first does not disturb output');
  operator.focus(); await pause(600); covered('Output stays covered when focus returns to controls');
  assertNativeLevel(); checks.push('macOS confirms output layer 1000 above system menu chrome while controls have focus');
  operator.setFullScreen(true); await pause(1500); covered('Operator native fullscreen does not disturb output');
  operator.setFullScreen(false); await pause(1500); covered('Leaving operator native fullscreen does not disturb output');
  await open(`desktop-${display.id}`); covered('Reopening output retains fullscreen');
  const second = new BrowserWindow({width:400,height:300,show:false});
  await second.loadURL(origin); second.show(); second.focus(); await pause(600); covered('Opening another app window does not disturb output');
  second.destroy();
  handlers.get('lumen:displays:exit-fullscreen')({sender:output.webContents});
  assert.equal(output.isSimpleFullScreen(),false); assert.equal(output.isAlwaysOnTop(),false); assert.equal(output.isVisibleOnAllWorkspaces(),false);
  checks.push('Escape action releases fullscreen and window priority');
  manager.toggleFullscreen(output.webContents); covered('Menu action re-enters the same output fullscreen mode');
  await open(null);
  assert.equal(output.isSimpleFullScreen(),false); assert.equal(output.isAlwaysOnTop(),false);
  checks.push('Manual output stays windowed');
  console.log(JSON.stringify({ok:true,checks}));
}).catch(error => {console.error(error);process.exitCode=1;}).finally(() => {manager?.close(); for(const w of BrowserWindow.getAllWindows())w.destroy();server?.close(); app.exit(process.exitCode||0);});
