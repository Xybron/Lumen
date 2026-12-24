import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const support = new Map<string, Promise<boolean>>();
function supportsRequestPath(executable: string): Promise<boolean> {
  let known = support.get(executable);
  if (!known) {
    known = new Promise<boolean>(resolve => execFile(executable, ['--help'], { timeout: 10_000, windowsHide: true }, (_error, stdout, stderr) => {
      const help = `${stdout}${stderr}`, supported = help.includes('--request-path');
      if (!supported) {
        // No help text at all (slow disk, antivirus scan) proves nothing: ask again at the next launch.
        if (!help.includes('--port')) support.delete(executable);
        console.warn(`[listening] The speech engine does not offer --request-path, so web pages open on this computer may be able to reach it while it runs. Update the speech engine: ${executable}`);
      }
      resolve(supported);
    }));
    support.set(executable, known);
  }
  return known;
}

/**
 * whisper-server has no sign-in, and any website open on this computer can send
 * requests to a local port. A secret path, new for every launch, keeps them out.
 * An engine too old for the option still runs, with a warning in the log.
 */
export async function speechServerPath(executable: string): Promise<{ prefix: string; args: string[] }> {
  if (!await supportsRequestPath(executable)) return { prefix: '', args: [] };
  const prefix = `/${randomBytes(24).toString('hex')}`;
  return { prefix, args: ['--request-path', prefix] };
}
