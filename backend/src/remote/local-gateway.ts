import fs from 'node:fs/promises';
import path from 'node:path';

// An administrator can give this computer a name and a certificate of its own for phones, in its environment.

export interface RemoteGateway { origin: string; host: string; port: number; key: Buffer; cert: Buffer }
const NAMES = ['LUMEN_MOBILE_ORIGIN', 'LUMEN_MOBILE_PORT', 'LUMEN_MOBILE_HOST', 'LUMEN_MOBILE_TLS_KEY', 'LUMEN_MOBILE_TLS_CERT'];

/** Undefined without any of the settings. With a mistake in them Lumen doesn't start, so that nobody finds out on a Sunday. */
export async function remoteGatewayFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<RemoteGateway | undefined> {
  if (!NAMES.some(name => env[name] !== undefined)) return undefined;
  if (!env.LUMEN_MOBILE_ORIGIN || !env.LUMEN_MOBILE_TLS_KEY || !env.LUMEN_MOBILE_TLS_CERT) throw new Error('Mobile access needs an HTTPS origin, private TLS key and certificate. No insecure phone listener was started.');
  const port = Number(env.LUMEN_MOBILE_PORT ?? '4433');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Choose a valid mobile HTTPS port.');
  const origin = new URL(env.LUMEN_MOBILE_ORIGIN);
  if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/` || port !== Number(origin.port || 443)) throw new Error('Mobile access requires an exact HTTPS origin matching its listener port.');
  const keyPath = path.resolve(env.LUMEN_MOBILE_TLS_KEY), certPath = path.resolve(env.LUMEN_MOBILE_TLS_CERT), info = await fs.lstat(keyPath);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 65536 || process.platform !== 'win32' && (info.mode & 0o077)) throw new Error('Mobile TLS key must be a private regular file (mode 600).');
  return { origin: origin.origin, host: env.LUMEN_MOBILE_HOST ?? '0.0.0.0', port, key: await fs.readFile(keyPath), cert: await fs.readFile(certPath) };
}
