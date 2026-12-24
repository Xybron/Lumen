// Local HTTPS certificates for the phone remote, made with Node's own crypto so
// the installed app needs no OpenSSL (Windows has none). A small private
// authority signs a server certificate for this computer's local addresses.
import { createHash, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from 'node:crypto';
import { isIPv4 } from 'node:net';

const DAY = 86400000;
export interface CertificatePair { keyPem: string; certPem: string }

// Minimal DER writer: just the X.509 v3 shapes used here.
function tlv(tag: number, ...parts: Buffer[]) {
  const body = Buffer.concat(parts), size: number[] = [];
  for (let value = body.length; value > 0; value = Math.floor(value / 256)) size.unshift(value % 256);
  const length = body.length < 0x80 ? [body.length] : [0x80 | size.length, ...size];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}
const sequence = (...parts: Buffer[]) => tlv(0x30, ...parts);
const octets = (value: Buffer) => tlv(0x04, value);
const bits = (value: Buffer, unused = 0) => tlv(0x03, Buffer.from([unused]), value);
const yes = tlv(0x01, Buffer.from([0xff]));
function integer(value: Buffer) {
  let bytes = value;
  while (bytes.length > 1 && bytes[0] === 0 && !(bytes[1] & 0x80)) bytes = bytes.subarray(1);
  return tlv(0x02, bytes[0] & 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes);
}
function oid(dotted: string) {
  const [first, second, ...rest] = dotted.split('.').map(Number), bytes = [first * 40 + second];
  for (const arc of rest) {
    const chunk = [arc & 0x7f];
    for (let value = Math.floor(arc / 128); value > 0; value = Math.floor(value / 128)) chunk.unshift(0x80 | (value & 0x7f));
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}
function time(date: Date) {
  const digits = date.toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const year = date.getUTCFullYear();
  return year >= 1950 && year < 2050 ? tlv(0x17, Buffer.from(`${digits.slice(2)}Z`)) : tlv(0x18, Buffer.from(`${digits}Z`));
}
const commonName = (value: string) => sequence(tlv(0x31, sequence(oid('2.5.4.3'), tlv(0x0c, Buffer.from(value)))));
const extension = (id: string, value: Buffer, critical = false) => sequence(oid(id), ...(critical ? [yes] : []), octets(value));

// Minimal DER reader, used to copy an issuer's exact subject and public key.
function header(der: Buffer, offset: number) {
  let length = der[offset + 1], start = offset + 2;
  if (length & 0x80) { const count = length & 0x7f; length = 0; for (let index = 0; index < count; index++) length = length * 256 + der[start + index]; start += count; }
  if (start + length > der.length) throw new Error('Truncated certificate data.');
  return { tag: der[offset], start, end: start + length };
}
function children(der: Buffer) {
  const outer = header(der, 0), items: Buffer[] = [];
  for (let offset = outer.start; offset < outer.end;) { const item = header(der, offset); items.push(der.subarray(offset, item.end)); offset = item.end; }
  return items;
}
/** RFC 5280 key identifier: SHA-1 of the subjectPublicKey bits (what OpenSSL uses). */
function keyIdentifier(publicKey: KeyObject) {
  const [, key] = children(publicKey.export({ type: 'spki', format: 'der' })), body = header(key, 0);
  return createHash('sha1').update(key.subarray(body.start + 1, body.end)).digest();
}
function subjectOf(certificate: X509Certificate) {
  const fields = children(children(certificate.raw)[0]);
  return fields[(fields[0][0] === 0xa0 ? 1 : 0) + 4];
}
function signatureAlgorithm(key: KeyObject) {
  if (key.asymmetricKeyType === 'ec') return sequence(oid('1.2.840.10045.4.3.2'));
  if (key.asymmetricKeyType === 'rsa') return sequence(oid('1.2.840.113549.1.1.11'), tlv(0x05));
  throw new Error('Unsupported certificate authority key.');
}
function serial() { const value = randomBytes(16); value[0] = (value[0] & 0x7f) || 1; return value; }
const pem = (der: Buffer) => `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`;

function certificate(input: { subject: Buffer; issuer: Buffer; publicKey: KeyObject; signer: KeyObject; notBefore: Date; notAfter: Date; extensions: Buffer[] }) {
  const algorithm = signatureAlgorithm(input.signer);
  const body = sequence(tlv(0xa0, integer(Buffer.from([2]))), integer(serial()), algorithm, input.issuer,
    sequence(time(input.notBefore), time(input.notAfter)), input.subject,
    input.publicKey.export({ type: 'spki', format: 'der' }), tlv(0xa3, sequence(...input.extensions)));
  return pem(sequence(body, algorithm, bits(sign('sha256', body, input.signer))));
}
const keyPair = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const keyPem = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'pem' }).toString();

// People trust this authority on personal phones, so it may only vouch for private
// IPv4 networks and localhost. A stolen key then can't pose as a bank or mail site.
// Critical: a device that can't enforce the limit must refuse the authority.
// scripts/mobile-local.mjs asks OpenSSL for the same bytes.
const LOCAL_NETWORKS_ONLY = extension('2.5.29.30', sequence(tlv(0xa0,
  ...[[10, 0, 0, 0, 255, 0, 0, 0], [172, 16, 0, 0, 255, 240, 0, 0], [192, 168, 0, 0, 255, 255, 0, 0], [127, 0, 0, 0, 255, 0, 0, 0]].map(range => sequence(tlv(0x87, Buffer.from(range)))),
  sequence(tlv(0x82, Buffer.from('localhost'))))), true);
/** False for authorities made before the limit existed: those could sign for any website. */
export function localNetworksOnly(certificate: X509Certificate) {
  const extensions = children(children(certificate.raw)[0]).find(field => field[0] === 0xa3);
  return !!extensions && children(children(extensions)[0]).some(item => item.equals(LOCAL_NETWORKS_ONLY));
}

/** A private authority that may only sign end certificates (path length 0) for local addresses. */
export function issueAuthority(options: { name: string; now?: number; days?: number }): CertificatePair {
  const now = options.now ?? Date.now(), { publicKey, privateKey } = keyPair(), name = commonName(options.name.slice(0, 64));
  return { keyPem: keyPem(privateKey), certPem: certificate({ subject: name, issuer: name, publicKey, signer: privateKey,
    notBefore: new Date(now - DAY), notAfter: new Date(now + (options.days ?? 365) * DAY), extensions: [
      extension('2.5.29.19', sequence(yes, integer(Buffer.from([0]))), true),
      extension('2.5.29.15', bits(Buffer.from([0x06]), 1), true), // keyCertSign, cRLSign
      LOCAL_NETWORKS_ONLY,
      extension('2.5.29.14', octets(keyIdentifier(publicKey))),
    ] }) };
}

/** A TLS server certificate for exact IPv4 addresses and DNS names, never longer than its authority. */
export function issueServerCertificate(options: { authority: { certPem: string | Buffer; key: KeyObject }; addresses: string[]; dnsNames?: string[]; now?: number; days?: number }): CertificatePair {
  const now = options.now ?? Date.now(), authority = new X509Certificate(options.authority.certPem), { publicKey, privateKey } = keyPair();
  const addresses = [...new Set(options.addresses)], dnsNames = [...new Set(options.dnsNames ?? [])];
  if (!addresses.length || addresses.some(address => !isIPv4(address)) || dnsNames.some(name => !/^[a-z0-9.-]{1,253}$/i.test(name))) throw new Error('Choose valid local addresses for the certificate.');
  const notAfter = Math.min(now + (options.days ?? 90) * DAY, Date.parse(authority.validTo));
  const names = sequence(...addresses.map(address => tlv(0x87, Buffer.from(address.split('.').map(Number)))), ...dnsNames.map(name => tlv(0x82, Buffer.from(name))));
  return { keyPem: keyPem(privateKey), certPem: certificate({ subject: commonName('Lumen phone access'), issuer: subjectOf(authority), publicKey,
    signer: options.authority.key, notBefore: new Date(now - DAY), notAfter: new Date(notAfter), extensions: [
      extension('2.5.29.19', sequence(), true),
      extension('2.5.29.15', bits(Buffer.from([0x80]), 7), true), // digitalSignature
      extension('2.5.29.37', sequence(oid('1.3.6.1.5.5.7.3.1'))), // serverAuth
      extension('2.5.29.17', names),
      extension('2.5.29.14', octets(keyIdentifier(publicKey))),
      extension('2.5.29.35', sequence(tlv(0x80, keyIdentifier(authority.publicKey)))),
    ] }) };
}
