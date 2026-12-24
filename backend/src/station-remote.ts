// One-click phone access for an installed station. A private authority lives in
// <station>/remote-control; this computer's certificate is re-issued whenever its
// local addresses change (LAN, Wi-Fi or its own hotspot), so a phone that trusts
// the authority once keeps working. Never changes network, firewall or OS trust.
import { createPrivateKey, randomBytes, X509Certificate, type KeyObject } from 'node:crypto';
import fs from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { issueAuthority, issueServerCertificate, localNetworksOnly } from './local-certificates.js';
import { ProductionError } from './production-store.js';

export const REMOTE_PORT = 4433;
const DAY = 86400000, RENEW_BEFORE = 30 * DAY;
export type RemoteAccessIssue = 'not-set-up' | 'no-network' | 'address-changed' | 'expired' | 'replaced' | 'damaged';
export interface RemoteNetwork { address: string; hotspot: boolean }
export type StationRemote =
  | { status: 'ready'; port: number; networks: RemoteNetwork[]; key: Buffer; cert: Buffer; fingerprint: string }
  | { status: 'off'; reason: RemoteAccessIssue };
type Interfaces = NodeJS.Dict<os.NetworkInterfaceInfo[]>;
export interface StationRemoteOptions { interfaces?: Interfaces; now?: number; hostname?: string }

const files = { key: 'server-key.pem', cert: 'server-cert.pem', ca: 'lumen-mobile-ca.crt', caKey: 'ca-key.pem' } as const;
const privateV4 = (value: string) => isIPv4(value) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(value);
const ipv4 = (entry: os.NetworkInterfaceInfo) => !entry.internal && (entry.family === 'IPv4' || (entry.family as unknown) === 4);
// VPNs, virtual machines and containers are never how a phone in the room reaches this computer.
const virtual = /^(utun|ipsec|ppp|tun|tap|gif|stf|vmnet|vboxnet|docker|br-|veth|virbr|zt|wg|tailscale)|virtual|vmware|vbox|hyper-v|vethernet|wsl|bluetooth|vpn|zerotier|nordlynx|loopback/i;
/** macOS Internet Sharing uses bridge100 and up; Windows Mobile hotspot uses 192.168.137.1
 * on a "Local Area Connection* N" adapter. */
const hotspot = (name: string, address: string) => /^bridge1\d\d$/.test(name) || /^Local Area Connection\* ?\d+$/i.test(name) || address === '192.168.137.1';
const off = (reason: RemoteAccessIssue): StationRemote => ({ status: 'off', reason });
const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;
const validPort = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1024 && (value as number) <= 65535;

/** Private IPv4 networks a phone can share with this computer, its hotspot last. */
export function privateNetworks(interfaces: Interfaces = os.networkInterfaces()): RemoteNetwork[] {
  const found = new Map<string, RemoteNetwork>();
  for (const [name, entries] of Object.entries(interfaces)) for (const entry of entries ?? []) {
    if (!ipv4(entry) || !privateV4(entry.address) || virtual.test(name) || found.has(entry.address)) continue;
    found.set(entry.address, { address: entry.address, hotspot: hotspot(name, entry.address) });
  }
  return [...found.values()].sort((a, b) => Number(a.hotspot) - Number(b.hotspot));
}

async function readPrivate(file: string) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 65536 || process.platform !== 'win32' && (info.mode & 0o077)) throw new Error('Invalid remote configuration');
  return fs.readFile(file);
}
async function realDirectory(directory: string) {
  const info = await fs.lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Invalid remote directory');
}
async function privateDirectory(directory: string) {
  const info = await fs.lstat(directory).catch(error => { if (errorCode(error) === 'ENOENT') return null; throw error; });
  if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new ProductionError(409, 'Lumen’s phone access folder is not a normal folder, so it was left alone.');
  if (!info) await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') await fs.chmod(directory, 0o700);
}
/** Write beside, then rename: a reader sees the old file or the new one, never half. */
async function writePrivate(file: string, data: string) {
  const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(temporary, data, { mode: 0o600, flag: 'wx' });
  try { await fs.rename(temporary, file); } catch (error) { await fs.rm(temporary, { force: true }); throw error; }
}
/** Rename, never delete or overwrite: a unique name per replaced file. */
async function setAside(file: string, stamp: string) {
  const parsed = path.parse(file);
  await fs.rename(file, path.join(parsed.dir, `${parsed.name}.replaced-${stamp}-${randomBytes(3).toString('hex')}${parsed.ext}`)).catch(error => { if (errorCode(error) !== 'ENOENT') throw error; });
}

async function authorityIn(tls: string, now: number, margin = 0) {
  const pem = await readPrivate(path.join(tls, files.ca)), key = createPrivateKey(await readPrivate(path.join(tls, files.caKey))), certificate = new X509Certificate(pem);
  if (!certificate.ca || !certificate.checkPrivateKey(key) || !localNetworksOnly(certificate)) return null;
  return Date.parse(certificate.validTo) - now > margin ? { pem, key, certificate } : null;
}
async function serverCertificate(tls: string, authority: X509Certificate, networks: RemoteNetwork[], now: number) {
  try {
    const key = await readPrivate(path.join(tls, files.key)), cert = await readPrivate(path.join(tls, files.cert)), certificate = new X509Certificate(cert);
    const expires = Date.parse(certificate.validTo), lasting = expires - now > RENEW_BEFORE || expires >= Date.parse(authority.validTo);
    if (certificate.verify(authority.publicKey) && certificate.checkPrivateKey(createPrivateKey(key)) && Date.parse(certificate.validFrom) <= now && expires > now && lasting
      && networks.every(network => certificate.checkIP(network.address))) return { key, cert };
  } catch { /* Missing or unusable: issue a fresh one below. */ }
  return null;
}
async function issueFor(tls: string, authority: { pem: Buffer; key: KeyObject }, networks: RemoteNetwork[], now: number) {
  const pair = issueServerCertificate({ authority: { certPem: authority.pem, key: authority.key }, addresses: [...networks.map(network => network.address), '127.0.0.1'], dnsNames: ['localhost'], now });
  await writePrivate(path.join(tls, files.key), pair.keyPem);
  await writePrivate(path.join(tls, files.cert), pair.certPem);
  return { key: Buffer.from(pair.keyPem), cert: Buffer.from(pair.certPem) };
}

/** Set up in the app: covers every current local network and follows address changes. */
async function loadApp(config: Record<string, unknown>, directory: string, interfaces: Interfaces, now: number): Promise<StationRemote> {
  const tls = path.join(directory, 'tls');
  if (!validPort(config.port) || (Object.keys(files) as (keyof typeof files)[]).some(field => config[field] !== path.join(tls, files[field]))) return off('damaged');
  const ca = new X509Certificate(await readPrivate(path.join(tls, files.ca)));
  // An authority from before the local-network limit is no longer used:
  // turning phone access on again replaces it, and each phone trusts the new one once.
  if (!localNetworksOnly(ca)) return off('replaced');
  if (Date.parse(ca.validTo) <= now) return off('expired');
  const authority = await authorityIn(tls, now);
  if (!authority) return off('damaged');
  const networks = privateNetworks(interfaces);
  if (!networks.length) return off('no-network');
  const pair = await serverCertificate(tls, authority.certificate, networks, now) ?? await issueFor(tls, authority, networks, now);
  return { status: 'ready', port: config.port, networks, ...pair, fingerprint: authority.certificate.fingerprint256 };
}

/** Set up by scripts/mobile-local.mjs: one fixed address, as before. */
async function loadScript(config: Record<string, unknown>, directory: string, interfaces: Interfaces, now: number): Promise<StationRemote> {
  const address = String(config.address);
  if (!privateV4(address) || !validPort(config.port) || config.origin !== `https://${address}:${config.port}`) return off('damaged');
  for (const field of ['key', 'cert', 'ca'] as const) if (config[field] !== path.join(directory, 'tls', files[field])) return off('damaged');
  const key = await readPrivate(path.join(directory, 'tls', files.key)), cert = await readPrivate(path.join(directory, 'tls', files.cert));
  const ca = new X509Certificate(await readPrivate(path.join(directory, 'tls', files.ca))), certificate = new X509Certificate(cert);
  if (!certificate.checkPrivateKey(createPrivateKey(key)) || !certificate.verify(ca.publicKey) || !certificate.checkIP(address)) return off('damaged');
  if (!localNetworksOnly(ca)) return off('replaced');
  if (Date.parse(certificate.validTo) <= now || Date.parse(ca.validTo) <= now) return off('expired');
  const entry = Object.entries(interfaces).flatMap(([name, entries]) => (entries ?? []).filter(ipv4).map(value => ({ name, address: value.address }))).find(value => value.address === address);
  if (!entry) return off(privateNetworks(interfaces).length ? 'address-changed' : 'no-network');
  return { status: 'ready', port: config.port, networks: [{ address, hotspot: hotspot(entry.name, address) }], key, cert, fingerprint: ca.fingerprint256 };
}

/** Never throws: a missing, moved or damaged setup leaves the local station running. */
export async function loadStationRemote(station: string, options: StationRemoteOptions = {}): Promise<StationRemote> {
  const directory = path.join(station, 'remote-control'), interfaces = options.interfaces ?? os.networkInterfaces(), now = options.now ?? Date.now();
  let config: Record<string, unknown>;
  try {
    await realDirectory(directory); await realDirectory(path.join(directory, 'tls'));
    config = JSON.parse((await readPrivate(path.join(directory, 'settings.json'))).toString());
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return off('not-set-up');
    console.warn('[remote] Local-network access is unavailable; local production remains available.');
    return off('damaged');
  }
  try {
    if (config?.version === 2) return await loadApp(config, directory, interfaces, now);
    if (config?.version === 1) return await loadScript(config, directory, interfaces, now);
  } catch { /* Reported below. */ }
  console.warn('[remote] Local-network access is unavailable; local production remains available.');
  return off('damaged');
}

/** Turn phone access on, or repair it. Reuses a working authority so phones
 * that already trust this computer keep working; anything replaced is renamed,
 * except the key of an authority without the local-network limit. Lumen never
 * uses that key again, and whoever reads it could pose as any website to a phone
 * that still trusts it, so it is removed. */
export async function setupStationRemote(station: string, options: StationRemoteOptions = {}): Promise<StationRemote> {
  const interfaces = options.interfaces ?? os.networkInterfaces(), now = options.now ?? Date.now();
  if (!privateNetworks(interfaces).length) throw new ProductionError(409, 'Connect this computer to a network or turn on its hotspot, then try again.');
  const directory = path.join(station, 'remote-control'), tls = path.join(directory, 'tls'), settings = path.join(directory, 'settings.json');
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  await privateDirectory(directory); await privateDirectory(tls);
  if (!await authorityIn(tls, now, RENEW_BEFORE).catch(() => null)) {
    const old = await readPrivate(path.join(tls, files.ca)).then(pem => new X509Certificate(pem)).catch(() => null);
    if (old && !localNetworksOnly(old)) await fs.rm(path.join(tls, files.caKey), { force: true });
    for (const name of [files.ca, files.caKey]) await setAside(path.join(tls, name), stamp);
    const computer = (options.hostname ?? os.hostname()).split('.')[0].replace(/[^\w -]/g, '').slice(0, 32);
    const authority = issueAuthority({ name: computer ? `Lumen Local Mobile CA (${computer})` : 'Lumen Local Mobile CA', now, days: 365 });
    await writePrivate(path.join(tls, files.caKey), authority.keyPem);
    await writePrivate(path.join(tls, files.ca), authority.certPem);
  }
  // An older script setup's settings are kept beside the new ones for reference.
  const previous = await readPrivate(settings).then(value => { try { return JSON.parse(value.toString()); } catch { return null; } }, error => errorCode(error) === 'ENOENT' ? undefined : null);
  if (previous !== undefined && previous?.version !== 2) await setAside(settings, stamp);
  await writePrivate(settings, `${JSON.stringify({ version: 2, port: REMOTE_PORT, key: path.join(tls, files.key), cert: path.join(tls, files.cert),
    ca: path.join(tls, files.ca), caKey: path.join(tls, files.caKey), createdAt: new Date(now).toISOString() }, null, 2)}\n`);
  return loadStationRemote(station, { interfaces, now });
}

/** The public authority certificate a phone trusts once. Never the private keys. */
export async function stationRemoteCertificate(station: string) {
  return readPrivate(path.join(station, 'remote-control', 'tls', files.ca)).catch(() => null);
}

export function stationRemoteAccess(station: string) {
  return { load: () => loadStationRemote(station), setup: () => setupStationRemote(station), certificate: () => stationRemoteCertificate(station) };
}
