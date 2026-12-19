import { verify } from 'node:crypto';
import type { LicenseGrant, Release, SignedDocument } from '../../shared/distribution.js';

const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const validProTime = (t: any) => t === undefined || t === null || (typeof t === 'object' && ['allowanceSeconds', 'usedSeconds', 'graceSeconds', 'aiQuickSeconds', 'aiLongSeconds', 'resetsAt'].every(k => count(t[k]))
  && (t.graceUntil === null || count(t.graceUntil)) && typeof t.cloudPaused === 'boolean');
const validFairUse = (f: any) => f === undefined || f === null || (typeof f === 'object' && ['cloudListenSeconds', 'cloudListenLimitSeconds', 'resetsAt'].every(k => count(f[k])));

export function readSigned(document: SignedDocument, publicKey: string): any {
  if (!document || typeof document.payload !== 'string' || document.payload.length > 16000 || typeof document.signature !== 'string'
    || !verify(null, Buffer.from(document.payload), publicKey, Buffer.from(document.signature, 'base64url'))) throw new Error('Invalid signed permission. Connect to the internet and sign in again.');
  return JSON.parse(Buffer.from(document.payload, 'base64url').toString('utf8'));
}
export function verifyLicense(document: SignedDocument, publicKey: string, expected: { issuer: string; deviceId: string; ownerId: string }, now = Date.now(), lastSeen = 0): LicenseGrant {
  const value = readSigned(document, publicKey);
  if (value.kind !== 'license' || value.version !== 1 || value.issuer !== expected.issuer || value.deviceId !== expected.deviceId || value.ownerId !== expected.ownerId
    || (value.plan !== undefined && value.plan !== 'free' && value.plan !== 'pro')
    || (value.proExpiresAt != null && (!Number.isSafeInteger(value.proExpiresAt) || value.proExpiresAt <= 0))
    || !validProTime(value.proTime) || !validFairUse(value.fairUse)
    || typeof value.workspaceId !== 'string' || typeof value.name !== 'string' || !Number.isSafeInteger(value.issuedAt) || !Number.isSafeInteger(value.expiresAt)
    || value.expiresAt <= value.issuedAt || value.expiresAt - value.issuedAt > 30 * 86400) throw new Error('This activation does not belong to this computer. Sign in to activate it.');
  if (now + 5 * 60000 < lastSeen || value.issuedAt * 1000 > now + 5 * 60000) throw new Error('Check this computer’s date and time, then reconnect to renew your license.');
  if (value.expiresAt * 1000 <= now) throw new Error('Your offline allowance has ended. Connect to the internet to renew it.');
  return value;
}
export function compareVersions(a: string, b: string) {
  if (!/^\d+\.\d+\.\d+$/.test(a) || !/^\d+\.\d+\.\d+$/.test(b)) throw new Error('Invalid release version.');
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}
export function releasePolicy(document: SignedDocument, publicKey: string, expected: { issuer: string; platform: string; arch: string; channel: string; version: string }) {
  const value = readSigned(document, publicKey);
  if (value.kind !== 'release' || value.issuer !== expected.issuer || value.platform !== expected.platform || value.arch !== expected.arch || value.channel !== expected.channel || !Number.isSafeInteger(value.checkedAt)) throw new Error('Invalid release information.');
  const release = value.release as Release | null;
  if (!release) return null;
  if (release.platform !== expected.platform || release.arch !== expected.arch || release.channel !== expected.channel
    || !/^https:\/\//.test(release.download_url) || !/^[a-f0-9]{64}$/.test(release.sha256)
    || compareVersions(release.version, release.minimum_version) < 0) throw new Error('Invalid release information.');
  const u = new URL(release.download_url);
  if (u.username || u.password) throw new Error('Invalid download address.');
  return compareVersions(release.version, expected.version) > 0 ? { release, required: compareVersions(expected.version, release.minimum_version) < 0 } : null;
}
