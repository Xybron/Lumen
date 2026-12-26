// Local developer updater. Station data and media are never installation targets.
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { trashAppBackups } from './update-retention.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const backups = path.join(root, 'desktop/backups'), installed = '/Applications/Lumen.app';
const pending = path.join(backups, 'pending-update.json');
const verify = app => execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
const isOpen = app => execFileSync('ps', ['-axo', 'command='], { encoding: 'utf8' }).split('\n').some(line => line.startsWith(app));
if (process.platform !== 'darwin') throw Error('This updater is for macOS.');
await fs.mkdir(backups, { recursive: true });
if (process.argv[2] === '--confirm-working') {
  const record = JSON.parse(await fs.readFile(pending, 'utf8'));
  // Only invoke after launching the new app and checking Studio and Notes. While an
  // old copy is open, that copy was checked, not the new one.
  if (isOpen(path.join(backups, 'Lumen-before-'))) throw Error('An old Lumen from desktop/backups is open. Quit it, then check the new one in /Applications.');
  verify(installed);
  // If the Trash refuses, this stops here: the update stays unconfirmed and can be confirmed again.
  const trashed = await trashAppBackups(backups);
  await fs.writeFile(path.join(backups, 'last-update.json'), JSON.stringify({ ...record, confirmedAt: new Date().toISOString(), trashed }, null, 2));
  await fs.unlink(pending);
  console.log('Confirmed update. Moved to the Trash:', trashed.join(', ') || 'nothing, no old app was left');
} else {
  if (!process.argv[2]) throw Error('Usage: node desktop/scripts/update-mac.mjs /path/to/Lumen.app | --confirm-working');
  try { await fs.access(pending); throw Error('Confirm the previous update works before installing another build.'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const source = await fs.realpath(process.argv[2]);
  if (source === await fs.realpath(installed) || path.basename(source) !== 'Lumen.app') throw Error('Choose a separate staged Lumen.app.');
  verify(source); verify(installed);
  if (isOpen(installed + '/Contents/MacOS/Lumen')) throw Error('Quit Lumen before installing.');
  const stamp = new Date().toISOString().replace(/:/g, '-'), backup = `Lumen-before-${stamp}.app`, stage = `/Applications/.Lumen-update-${stamp}.app`;
  // Native APFS clone avoids copying gigabytes of unchanged runtime files.
  try { execFileSync('/bin/cp', ['-cR', source, stage]); verify(stage); }
  catch (e) { await fs.rm(stage, { recursive: true, force: true }); throw e; }
  await fs.writeFile(pending, JSON.stringify({ backup, installedAt: new Date().toISOString(), source }, null, 2));
  await fs.rename(installed, path.join(backups, backup));
  try { await fs.rename(stage, installed); verify(installed); }
  catch (e) {
    await fs.rm(installed, { recursive: true, force: true });
    await fs.rename(path.join(backups, backup), installed);
    await fs.rm(stage, { recursive: true, force: true }); await fs.unlink(pending); throw e;
  }
  console.log('Installed. Launch and check Studio and Notes, then run with --confirm-working. The previous app stays in desktop/backups until then.');
}
