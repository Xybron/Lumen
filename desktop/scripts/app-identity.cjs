'use strict';
// macOS remembers who may reach the local network partly by the UUID inside an app's main
// program. Every app built on the same Electron version has the same one, so refusing another
// such app can silently cut Lumen off from phones in the room. Lumen gets its own, the same in
// every version, written before the app is signed.
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const THIN = 0xfeedfacf, FAT = 0xcafebabe, FAT_64 = 0xcafebabf, LC_UUID = 0x1b;

function appUuid(appId, cpu) {
  const id = createHash('sha256').update(`${appId}\n${cpu}`).digest().subarray(0, 16);
  id[6] = id[6] & 0x0f | 0x80; id[8] = id[8] & 0x3f | 0x80; // version 8: made by the application
  return id;
}
function writeSlice(program, start, appId) {
  if (program.readUInt32LE(start) !== THIN) throw new Error('The main program isn’t a 64-bit Mac program.');
  const uuid = appUuid(appId, program.readUInt32LE(start + 4)), commands = program.readUInt32LE(start + 16);
  for (let index = 0, at = start + 32; index < commands; index++) {
    const command = program.readUInt32LE(at), size = program.readUInt32LE(at + 4);
    if (command === LC_UUID && size === 24) { uuid.copy(program, at + 8); return uuid; }
    if (size < 8) break;
    at += size;
  }
  throw new Error('The main program has no identifier to replace.');
}
/** Writes Lumen's identifier into every processor's part of a Mac program, and returns them. */
function setProgramIdentity(program, appId) {
  const magic = program.readUInt32BE(0);
  if (magic !== FAT && magic !== FAT_64) return [writeSlice(program, 0, appId)];
  const wide = magic === FAT_64, size = wide ? 32 : 20;
  return Array.from({ length: program.readUInt32BE(4) }, (_, index) => {
    const entry = 8 + index * size;
    return writeSlice(program, wide ? Number(program.readBigUInt64BE(entry + 8)) : program.readUInt32BE(entry + 8), appId);
  });
}

module.exports = async context => {
  if (context.electronPlatformName !== 'darwin') return;
  const name = context.packager.appInfo.productFilename, file = path.join(context.appOutDir, `${name}.app/Contents/MacOS/${name}`);
  const program = await fs.readFile(file);
  setProgramIdentity(program, context.packager.appInfo.id);
  await fs.writeFile(file, program);
};
module.exports.setProgramIdentity = setProgramIdentity;
