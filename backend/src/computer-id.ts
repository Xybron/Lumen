import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';

// Free Pro time counts per computer, so the service must recognise one again
// after Lumen's data was removed. It only ever gets this hash of a hardware ID:
// the ID itself is random, stays here, and can't be worked out from the hash.
const run = (file: string, args: string[]) => new Promise<string>(resolve => {
  execFile(file, args, { timeout: 8000, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) => resolve(error ? '' : stdout));
});
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** A hardware ID, or null for the placeholders some makers leave on every board. */
export function usableId(text: string): string | null {
  const id = uuid.exec(text)?.[0].toLowerCase();
  if (!id || new Set(id.replace(/-/g, '')).size < 5 || id === '03000200-0400-0500-0006-000700080009') return null;
  return id;
}
async function hardwareId(platform = process.platform): Promise<string | null> {
  if (platform === 'darwin') return usableId(/"IOPlatformUUID" = "([^"]+)"/.exec(await run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']))?.[1] ?? '');
  if (platform !== 'win32') return null;
  const system = `${process.env.SystemRoot || 'C:\\Windows'}\\System32`;
  // The board's own ID outlives a new Windows; Windows' own is the fallback.
  return usableId(await run(`${system}\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_ComputerSystemProduct).UUID']))
    ?? usableId(await run(`${system}\\reg.exe`, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64']));
}
export const hashComputer = (id: string) => createHash('sha256').update(`lumen-computer-v1:${id}`).digest('hex');

let known: Promise<string | null> | undefined;
/** Null when this computer can't be recognised. Lumen works the same then. */
export function computerId(): Promise<string | null> {
  known ??= hardwareId().then(id => { if (!id) known = undefined; return id && hashComputer(id); }, () => { known = undefined; return null; });
  return known;
}
