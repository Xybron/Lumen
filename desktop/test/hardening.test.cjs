'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const desktop = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(desktop, '..', file), 'utf8');

test('the packaged app cannot run other programs\' code or a changed archive', () => {
  assert.deepEqual(require('../electron-builder.cjs').electronFuses, {
    runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true,
  });
});

test('the packaged app drops Chromium switches given by another program, before it is ready', () => {
  const { unsafeSwitches } = require('../app/runtime.cjs'), given = ['/Applications/Lumen', '--remote-debugging-port=9222', '--gpu-launcher=/tmp/x', '-proxy-server=http://127.0.0.1:1', '--disable-gpu', '--lang=fr', '/Users/ama/file.txt', 'plain'];
  assert.deepEqual(unsafeSwitches(given, 'darwin'), ['remote-debugging-port', 'gpu-launcher', 'proxy-server']);
  assert.deepEqual(unsafeSwitches(['Lumen.exe', '/Remote-Debugging-Port=1', '--LANG=fr'], 'win32'), ['Remote-Debugging-Port', 'remote-debugging-port']);
  const source = read('desktop/app/main.cjs'), drop = source.indexOf('app.commandLine.removeSwitch(name)');
  assert.match(source, /if \(app\.isPackaged && !\(process\.env\.LUMEN_DESKTOP_SMOKE_DIR && inspector\.url\(\)\)\)/);
  assert.ok(drop > 0 && drop < source.indexOf('appendSwitch') && drop < source.indexOf('whenReady'));
});

test('Electron is pinned to one exact, patched version in both files', () => {
  const pin = require('../package.json').devDependencies.electron, [major, minor, patch] = pin.split('.').map(Number);
  assert.match(pin, /^\d+\.\d+\.\d+$/);
  assert.ok(major > 45 || major === 45 && (minor > 8 || minor === 8 && patch >= 2), `Electron ${pin} is older than 45.8.2`);
  assert.equal(require('../package-lock.json').packages['node_modules/electron'].version, pin);
});

test('checks that drive a packaged app use the inspectable copy', () => {
  for (const file of fs.readdirSync(path.join(desktop, 'scripts')).filter(name => name.endsWith('.mjs'))) {
    const source = read(`desktop/scripts/${file}`);
    // These only ever start the plain development Electron.
    if (!source.includes('_electron.launch(') || ['check-account-spaces.mjs', 'check-electron-startup.mjs', 'check-output-continuity.mjs'].includes(file)) continue;
    assert.match(source, /await inspectableApp\(/, file);
  }
});

/** The layout Electron uses: a marker, the version, a length, then one character per switch. */
const binary = (wire, version = 1) => Buffer.concat([Buffer.from('code dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'), Buffer.from([version, wire.length]), Buffer.from(wire), Buffer.from(' code')]);
test('fuses are read from an Electron binary, and an unknown layout is refused', async () => {
  const { readFuses } = await import('../scripts/inspectable-app.mjs');
  assert.deepEqual(readFuses(binary('0000110r')), { runAsNode: false, enableCookieEncryption: false, enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false, enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true });
  assert.throws(() => readFuses(binary('00001100', 2)), /stores its fuses differently/);
  assert.throws(() => readFuses(Buffer.from('not electron')), /not an Electron application/);
});

const server = `int main() {
    svr->set_default_headers({{"Server", "whisper.cpp"},
                             {"Access-Control-Allow-Origin", "*"},
                             {"Access-Control-Allow-Headers", "content-type, authorization"}});
    svr->Post(sparams.request_path + sparams.inference_path, [&](const Request &req, Response &res){ infer(); });
    svr->Post(sparams.request_path + "/load", [&](const Request &req, Response &res){
        exit(1);
    });

    svr->Get(sparams.request_path + "/health", [&](const Request &, Response &res){ ready(); });
}
`;
test('the bundled speech server is built without model loading or cross-site access', async () => {
  const { hardenWhisperServer } = await import('../scripts/whisper-server-patch.mjs');
  const hardened = hardenWhisperServer(server);
  assert.doesNotMatch(hardened, /"\/load"|exit\(1\)|Access-Control/);
  assert.match(hardened, /inference_path/); assert.match(hardened, /"\/health"/); assert.match(hardened, /set_default_headers\(\{\{"Server", "whisper\.cpp"\}\}\);/);
  assert.equal(hardenWhisperServer(hardened), hardened, 'a reused build cache is left alone');
  assert.throws(() => hardenWhisperServer(server.replace('"*"', '"https://example.com"')), /source changed/);
  assert.throws(() => hardenWhisperServer(server.replace('"/load"', '"/reload"')), /source changed/);
  const build = read('desktop/scripts/prepare-listening.mjs');
  const [hash, patch, compile] = ["'ff1a9053feb509ff9d7729703355541ae9690073a6b1c40eb692c962e0dc1720'", 'await patchWhisperServer(source)', "'--build', build"].map(text => build.indexOf(text));
  assert.ok(hash > 0 && patch > hash && compile > patch, 'the download is verified, then patched, then built');
});

test('every update download link shows the signed installer hash', () => {
  for (const file of ['shell/UpdateBanner.vue', 'settings/LicenseStatus.vue', 'onboarding/WelcomeFlow.vue']) {
    const source = read(`frontend/src/components/${file}`);
    assert.match(source, /release\.download_url/, file); assert.match(source, /<ReleaseChecksum [^>]*:release="/, file);
  }
  assert.match(read('frontend/src/components/shell/ReleaseChecksum.vue'), /\{\{ release\.sha256 \}\}/);
});

test('setup guides never present admin / admin as a working sign-in', () => {
  for (const file of ['docs/DESKTOP.md', 'docs/WINDOWS-LOCAL-TESTING.md']) assert.doesNotMatch(read(file), /admin\s*\/\s*admin/i, file);
});
