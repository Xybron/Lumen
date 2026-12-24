// Packaged Lumen ignores Node's inspector, which Playwright needs to drive an
// Electron app. Checks therefore run a temporary copy in which only that one
// switch is turned back on; the shipped app is never changed.
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { testTempDir } from '../../scripts/test-temp.mjs';

const run = promisify(execFile);
// Electron stores its switches ("fuses") after this marker as a version byte, a
// length byte, then one character each: 0 off, 1 on, r removed.
// https://www.electronjs.org/docs/latest/tutorial/fuses
const MARKER = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
const FUSES = ['runAsNode', 'enableCookieEncryption', 'enableNodeOptionsEnvironmentVariable', 'enableNodeCliInspectArguments', 'enableEmbeddedAsarIntegrityValidation', 'onlyLoadAppFromAsar'];
const INSPECT = FUSES.indexOf('enableNodeCliInspectArguments');

function fuseOffset(binary) {
  const marker = binary.indexOf(MARKER), start = marker + MARKER.length;
  if (marker === -1) throw new Error('This is not an Electron application.');
  if (binary[start] !== 1 || binary[start + 1] < FUSES.length) throw new Error('This Electron version stores its fuses differently. Update desktop/scripts/inspectable-app.mjs.');
  return start + 2;
}
export function readFuses(binary) {
  const offset = fuseOffset(binary);
  return Object.fromEntries(FUSES.map((name, index) => [name, String.fromCharCode(binary[offset + index]) === '1']));
}
const macApp = executable => path.resolve(executable, '../../..');
const fuseFile = executable => process.platform === 'darwin'
  ? path.join(macApp(executable), 'Contents/Frameworks/Electron Framework.framework/Electron Framework') : executable;
export async function appFuses(executable) { return readFuses(await fs.readFile(fuseFile(executable))); }

/** The executable a check should launch: the given one, or an inspectable temporary copy removed when the check ends. */
export async function inspectableApp(executable) {
  if ((await appFuses(executable)).enableNodeCliInspectArguments) return executable;
  const directory = await testTempDir('lumen-inspectable-app-');
  let copy;
  if (process.platform === 'darwin') {
    const app = macApp(executable), target = path.join(directory, path.basename(app));
    // An APFS clone takes no extra space; another volume needs a real copy.
    await run('/bin/cp', ['-cR', app, target]).catch(async () => { await fs.rm(target, { recursive: true, force: true }); await run('/bin/cp', ['-R', app, target]); });
    copy = path.join(target, path.relative(app, executable));
  } else {
    const target = path.join(directory, 'app');
    await fs.cp(path.dirname(executable), target, { recursive: true });
    copy = path.join(target, path.basename(executable));
  }
  const file = fuseFile(copy), binary = await fs.readFile(file);
  binary[fuseOffset(binary) + INSPECT] = '1'.charCodeAt(0);
  await fs.writeFile(file, binary);
  if (process.platform === 'darwin') {
    // macOS only runs code whose signature matches its contents.
    for (const target of [path.dirname(file), macApp(copy)]) await run('/usr/bin/codesign', ['--force', '--sign', '-', '--preserve-metadata=entitlements,flags', target]);
  }
  return copy;
}
