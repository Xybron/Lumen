'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const giveIdentity = require('../scripts/app-identity.cjs');
const { setProgramIdentity } = giveIdentity;

const ARM = 0x0100000c, INTEL = 0x01000007;
function thin(cpu, commands = [[0x19, 72], [0x1b, 24], [0x32, 24]]) {
  const program = Buffer.alloc(32 + commands.reduce((sum, [, size]) => sum + size, 0) + 64, 0xee);
  program.writeUInt32LE(0xfeedfacf, 0); program.writeUInt32LE(cpu, 4); program.writeUInt32LE(commands.length, 16);
  let at = 32;
  for (const [command, size] of commands) { program.writeUInt32LE(command, at); program.writeUInt32LE(size, at + 4); at += size; }
  return program;
}
const changed = (before, after) => [...before.keys()].filter(index => before[index] !== after[index]);

test('only the identifier changes, and it is the same for every version', () => {
  const before = thin(ARM), after = Buffer.from(before), again = Buffer.from(before);
  const [id] = setProgramIdentity(after, 'app.lumen.studio');
  assert.ok(changed(before, after).every(index => index >= 32 + 72 + 8 && index < 32 + 72 + 24));
  assert.deepEqual(after.subarray(32 + 72 + 8, 32 + 72 + 24), id);
  assert.deepEqual(setProgramIdentity(again, 'app.lumen.studio')[0], id);
  assert.notDeepEqual(setProgramIdentity(Buffer.from(before), 'app.other')[0], id);
  assert.notDeepEqual(setProgramIdentity(thin(INTEL), 'app.lumen.studio')[0], id);
});

test('a program for two processors gets one for each', () => {
  const arm = thin(ARM), intel = thin(INTEL), header = Buffer.alloc(4096);
  header.writeUInt32BE(0xcafebabe, 0); header.writeUInt32BE(2, 4);
  [[ARM, 4096, arm], [INTEL, 8192, intel]].forEach(([cpu, offset, part], index) => {
    header.writeUInt32BE(cpu, 8 + index * 20); header.writeUInt32BE(offset, 16 + index * 20); header.writeUInt32BE(part.length, 20 + index * 20);
  });
  const both = Buffer.concat([header, arm, Buffer.alloc(4096 - arm.length), intel]);
  const ids = setProgramIdentity(both, 'app.lumen.studio');
  assert.equal(ids.length, 2);
  assert.notDeepEqual(ids[0], ids[1]);
  assert.deepEqual(both.subarray(4096 + 112, 4096 + 128), ids[0]);
  assert.deepEqual(both.subarray(8192 + 112, 8192 + 128), ids[1]);
});

test('a program it does not understand stops the build instead of shipping unchanged', () => {
  assert.throws(() => setProgramIdentity(Buffer.alloc(64), 'app.lumen.studio'), /64-bit Mac program/);
  assert.throws(() => setProgramIdentity(thin(ARM, [[0x19, 72]]), 'app.lumen.studio'), /no identifier/);
});

test('macOS reads the new identifier, and the program still signs and starts', { skip: process.platform !== 'darwin' }, async t => {
  const electron = path.join(__dirname, '../node_modules/electron/dist/Electron.app');
  if (!await fs.stat(electron).catch(() => null)) return t.skip('Electron is not installed');
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-identity-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  execFileSync('cp', ['-cR', electron, folder]);
  const program = path.join(folder, 'Electron.app/Contents/MacOS/Electron');
  const uuid = () => execFileSync('dwarfdump', ['--uuid', program], { encoding: 'utf8' }).match(/[0-9A-F-]{36}/)[0];
  const before = uuid();
  await giveIdentity({ electronPlatformName: 'darwin', appOutDir: folder, packager: { appInfo: { productFilename: 'Electron', id: 'app.lumen.studio' } } });
  assert.notEqual(uuid(), before);
  execFileSync('codesign', ['--force', '--sign', '-', path.join(folder, 'Electron.app')], { stdio: 'ignore' });
  assert.match(execFileSync(program, ['-p', 'process.versions.electron'], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }), /^\d+\./);
});

test('other systems are left alone', () => giveIdentity({ electronPlatformName: 'win32', get appOutDir() { throw new Error('not touched'); } }));
