import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import type os from 'node:os';
import type { AddressInfo } from 'node:net';
import { execFileSync, spawnSync } from 'node:child_process';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { issueAuthority, issueServerCertificate, localNetworksOnly } from '../src/local-certificates.js';
import { loadStationRemote, privateNetworks, setupStationRemote, stationRemoteCertificate, type StationRemote } from '../src/station-remote.js';
import { remoteAccessStatus, remoteHelp } from '../../frontend/src/lib/mobile/remote-access';
import { testTempDir } from '../../scripts/test-temp.mjs';

const DAY = 86400000;
const entry = (address: string, internal = false): os.NetworkInterfaceInfo => ({ address, netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal, cidr: `${address}/24` });
// The Mac at today's service: wired LAN through a USB adapter, shared as a Wi-Fi hotspot (Internet Sharing).
const church = { lo0: [entry('127.0.0.1', true)], en7: [entry('192.168.1.20')], bridge100: [entry('192.168.2.1')], utun4: [entry('10.8.0.2')] };
const ready = (remote: StationRemote) => { assert.equal(remote.status, 'ready', JSON.stringify(remote)); return remote as Extract<StationRemote, { status: 'ready' }>; };
const covers = (remote: StationRemote, address: string) => new X509Certificate(ready(remote).cert).checkIP(address) === address;

function get(port: number, ca: string | Buffer) {
  return new Promise<string>((resolve, reject) => https.get({ host: '127.0.0.1', port, path: '/', ca, agent: false }, response => { let body = ''; response.on('data', chunk => { body += chunk; }); response.once('end', () => resolve(body)); }).once('error', reject));
}

test('phone networks are the LAN, Wi-Fi and this computer’s own hotspot, never VPNs or virtual adapters', () => {
  assert.deepEqual(privateNetworks(church), [{ address: '192.168.1.20', hotspot: false }, { address: '192.168.2.1', hotspot: true }]);
  assert.deepEqual(privateNetworks({ Ethernet: [entry('192.168.0.15')], 'Local Area Connection* 10': [entry('192.168.137.1')], 'vEthernet (WSL)': [entry('172.20.0.1')] }),
    [{ address: '192.168.0.15', hotspot: false }, { address: '192.168.137.1', hotspot: true }], 'Windows Mobile hotspot counts; WSL does not.');
  assert.deepEqual(privateNetworks({ en0: [entry('169.254.3.4'), entry('8.8.8.8')], vboxnet0: [entry('192.168.56.1')] }), []);
  // The Windows church PC: wired LAN, Mobile hotspot on a custom address, and the adapters VPNs and packet capture add.
  assert.deepEqual(privateNetworks({ Ethernet: [entry('192.168.0.15')], 'Local Area Connection* 2': [entry('192.168.50.1')], 'ZeroTier One [8056c2e21c000001]': [entry('10.147.17.5')], NordLynx: [entry('10.5.0.2')], 'Npcap Loopback Adapter': [entry('10.0.0.9')] }),
    [{ address: '192.168.0.15', hotspot: false }, { address: '192.168.50.1', hotspot: true }]);
});

test('local certificates work over TLS for exactly the addresses they name', async t => {
  const authority = issueAuthority({ name: 'Lumen Local Mobile CA (QA)' });
  const leaf = issueServerCertificate({ authority: { certPem: authority.certPem, key: createPrivateKey(authority.keyPem) }, addresses: ['127.0.0.1', '192.168.2.1'], dnsNames: ['localhost'] });
  const ca = new X509Certificate(authority.certPem), certificate = new X509Certificate(leaf.certPem);
  assert.equal(ca.ca, true); assert.equal(certificate.ca, false);
  assert.ok(certificate.verify(ca.publicKey)); assert.ok(certificate.checkPrivateKey(createPrivateKey(leaf.keyPem)));
  assert.equal(certificate.checkIP('192.168.2.1'), '192.168.2.1'); assert.equal(certificate.checkIP('192.168.1.20'), undefined);
  assert.deepEqual(certificate.keyUsage, ['1.3.6.1.5.5.7.3.1'], 'Server authentication only.');
  assert.ok(Date.parse(certificate.validTo) - Date.now() <= 91 * DAY, 'Short-lived server certificate.');
  const server = https.createServer({ key: leaf.keyPem, cert: leaf.certPem, minVersion: 'TLSv1.2' }, (_req, res) => res.end('ok'));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as AddressInfo).port;
  assert.equal(await get(port, authority.certPem), 'ok');
  await assert.rejects(get(port, issueAuthority({ name: 'Someone else' }).certPem), 'A different authority is not trusted.');
});

test('the phone authority can vouch only for private addresses and localhost, never a website', async t => {
  const directory = await testTempDir('lumen-authority-'); t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const authority = issueAuthority({ name: 'Lumen Local Mobile CA (QA)' }), file = (name: string) => path.join(directory, name);
  assert.equal(localNetworksOnly(new X509Certificate(authority.certPem)), true);
  await fs.writeFile(file('ca.crt'), authority.certPem); await fs.writeFile(file('ca.key'), authority.keyPem, { mode: 0o600 });
  const verify = async (certPem: string) => { await fs.writeFile(file('leaf.crt'), certPem); return spawnSync('openssl', ['verify', '-CAfile', file('ca.crt'), file('leaf.crt')], { encoding: 'utf8' }); };
  const leaf = (addresses: string[], dnsNames: string[] = []) => issueServerCertificate({ authority: { certPem: authority.certPem, key: createPrivateKey(authority.keyPem) }, addresses, dnsNames }).certPem;
  for (const address of ['192.168.1.20', '10.0.0.5', '172.16.0.1', '172.31.255.254', '127.0.0.1']) assert.equal((await verify(leaf([address], ['localhost']))).status, 0, address);
  for (const [name, certPem] of [['bank.example', leaf(['192.168.1.20'], ['bank.example'])], ['8.8.8.8', leaf(['8.8.8.8'])], ['172.32.0.1', leaf(['172.32.0.1'])], ['a mix', leaf(['192.168.1.20', '1.1.1.1'], ['localhost'])]] as const) {
    const result = await verify(certPem); assert.notEqual(result.status, 0, name); assert.match(result.stdout + result.stderr, /permitted subtree violation/, name);
  }
  // Only IPv4 ranges are permitted, so every IPv6 address is refused too.
  await fs.writeFile(file('v6.cnf'), 'subjectAltName=IP:2001:db8::1\n');
  execFileSync('openssl', ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=v6', '-keyout', file('v6.key'), '-out', file('v6.csr')], { stdio: 'ignore' });
  execFileSync('openssl', ['x509', '-req', '-in', file('v6.csr'), '-CA', file('ca.crt'), '-CAkey', file('ca.key'), '-CAcreateserial', '-out', file('v6.crt'), '-extfile', file('v6.cnf')], { stdio: 'ignore' });
  assert.notEqual((await verify(await fs.readFile(file('v6.crt'), 'utf8'))).status, 0);
});

test('an authority from before the limit is never served: turning phone access on sets it aside and makes a limited one', async t => {
  const station = await testTempDir('lumen-station-old-ca-'); t.after(() => fs.rm(station, { recursive: true, force: true }));
  const tls = path.join(station, 'remote-control', 'tls'), file = (name: string) => path.join(tls, name);
  ready(await setupStationRemote(station, { interfaces: church }));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-sha256', '-days', '365', '-subj', '/CN=Lumen Local Mobile CA (Church-Mac)', '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-keyout', file('ca-key.pem'), '-out', file('lumen-mobile-ca.crt')], { stdio: 'ignore' });
  const oldKey = await fs.readFile(file('ca-key.pem')), oldCertificate = await fs.readFile(file('lumen-mobile-ca.crt'));
  const pair = issueServerCertificate({ authority: { certPem: oldCertificate, key: createPrivateKey(oldKey) }, addresses: ['192.168.1.20', '192.168.2.1', '127.0.0.1'], dnsNames: ['localhost'] });
  await fs.writeFile(file('server-key.pem'), pair.keyPem); await fs.writeFile(file('server-cert.pem'), pair.certPem);
  assert.equal(localNetworksOnly(new X509Certificate(oldCertificate)), false);
  assert.deepEqual(await loadStationRemote(station, { interfaces: church }), { status: 'off', reason: 'replaced' });
  assert.ok((await fs.readFile(file('ca-key.pem'))).equals(oldKey), 'Loading changes nothing.');

  const renewed = ready(await setupStationRemote(station, { interfaces: church }));
  assert.equal(localNetworksOnly(new X509Certificate(await fs.readFile(file('lumen-mobile-ca.crt')))), true);
  assert.ok(new X509Certificate(renewed.cert).verify(new X509Certificate(await fs.readFile(file('lumen-mobile-ca.crt'))).publicKey), 'The server certificate comes from the new authority.');
  const names = await fs.readdir(tls), kept = async (pattern: RegExp) => fs.readFile(file(names.find(name => pattern.test(name))!));
  assert.ok((await kept(/^lumen-mobile-ca\.replaced-/)).equals(oldCertificate), 'The old certificate is kept for reference.');
  for (const name of names) assert.ok(!(await fs.readFile(file(name))).equals(oldKey), 'A key that could vouch for any website is not kept.');
  assert.equal(ready(await setupStationRemote(station, { interfaces: church })).fingerprint, renewed.fingerprint, 'A limited authority is kept from then on.');
});

test('turning on phone access covers the LAN and the hotspot, follows address changes and keeps the trusted authority', async t => {
  const station = await testTempDir('lumen-station-remote-'); t.after(() => fs.rm(station, { recursive: true, force: true }));
  const now = Date.now(), tls = path.join(station, 'remote-control', 'tls');
  assert.deepEqual(await loadStationRemote(station, { interfaces: church, now }), { status: 'off', reason: 'not-set-up' });
  await assert.rejects(setupStationRemote(station, { interfaces: { lo0: church.lo0 }, now }), { status: 409 });
  assert.deepEqual(await fs.readdir(station), [], 'Without a network nothing is written.');

  const first = ready(await setupStationRemote(station, { interfaces: church, now, hostname: 'Church-Mac.local' }));
  assert.deepEqual(first.networks, privateNetworks(church)); assert.equal(first.port, 4433);
  assert.ok(covers(first, '192.168.1.20') && covers(first, '192.168.2.1') && covers(first, '127.0.0.1'));
  const authority = new X509Certificate(await fs.readFile(path.join(tls, 'lumen-mobile-ca.crt')));
  assert.equal(authority.subject, 'CN=Lumen Local Mobile CA (Church-Mac)'); assert.equal(first.fingerprint, authority.fingerprint256);
  if (process.platform !== 'win32') {
    for (const name of await fs.readdir(tls)) assert.equal((await fs.stat(path.join(tls, name))).mode & 0o077, 0, `${name} stays private.`);
    assert.equal((await fs.stat(tls)).mode & 0o077, 0);
  }
  const download = String(await stationRemoteCertificate(station));
  assert.match(download, /BEGIN CERTIFICATE/); assert.doesNotMatch(download, /PRIVATE KEY/, 'Only the public authority is offered to phones.');

  const lanOnly = ready(await loadStationRemote(station, { interfaces: { en7: church.en7 }, now }));
  assert.deepEqual(lanOnly.networks, [{ address: '192.168.1.20', hotspot: false }]);
  assert.ok(lanOnly.cert.equals(first.cert), 'Turning the hotspot off reuses the same certificate.');
  const moved = ready(await loadStationRemote(station, { interfaces: { en0: [entry('10.0.0.5')] }, now }));
  assert.ok(covers(moved, '10.0.0.5') && !moved.cert.equals(first.cert), 'A new network gets a new certificate at once.');
  assert.equal(moved.fingerprint, first.fingerprint, 'From the same authority, so phones keep trusting it.');
  assert.deepEqual(await loadStationRemote(station, { interfaces: { lo0: church.lo0 }, now }), { status: 'off', reason: 'no-network' });

  const back = ready(await loadStationRemote(station, { interfaces: church, now }));
  assert.ok(ready(await loadStationRemote(station, { interfaces: church, now: now + 50 * DAY })).cert.equals(back.cert), 'Not renewed while it has weeks left.');
  const later = ready(await loadStationRemote(station, { interfaces: church, now: now + 75 * DAY }));
  assert.ok(!later.cert.equals(back.cert) && Date.parse(new X509Certificate(later.cert).validTo) > now + 120 * DAY, 'Renewed before it runs out.');
  assert.equal(later.fingerprint, first.fingerprint);
  await fs.writeFile(path.join(tls, 'server-cert.pem'), 'damaged', { mode: 0o600 });
  assert.ok(covers(await loadStationRemote(station, { interfaces: church, now }), '192.168.2.1'), 'A damaged server certificate repairs itself.');

  const expired = now + 400 * DAY;
  assert.deepEqual(await loadStationRemote(station, { interfaces: church, now: expired }), { status: 'off', reason: 'expired' });
  const renewed = ready(await setupStationRemote(station, { interfaces: church, now: expired }));
  assert.notEqual(renewed.fingerprint, first.fingerprint);
  const kept = await fs.readdir(tls);
  assert.ok(kept.some(name => /^lumen-mobile-ca\.replaced-.+\.crt$/.test(name)) && kept.some(name => /^ca-key\.replaced-.+\.pem$/.test(name)), 'The old authority is set aside, never deleted.');

  await fs.writeFile(path.join(tls, 'ca-key.pem'), 'damaged', { mode: 0o600 });
  assert.deepEqual(await loadStationRemote(station, { interfaces: church, now: expired }), { status: 'off', reason: 'damaged' });
  ready(await setupStationRemote(station, { interfaces: church, now: expired }));
});

test('an older single-address setup reports a network change, and turning it on again keeps its trusted authority', async t => {
  const station = await testTempDir('lumen-station-script-'); t.after(() => fs.rm(station, { recursive: true, force: true }));
  const directory = path.join(station, 'remote-control'), tls = path.join(directory, 'tls'), file = (name: string) => path.join(tls, name);
  await fs.mkdir(tls, { recursive: true, mode: 0o700 });
  // The same files scripts/mobile-local.mjs makes with OpenSSL (an RSA authority).
  const openssl = (args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' });
  await fs.writeFile(file('extensions.cnf'), 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:192.168.1.20,IP:127.0.0.1,DNS:localhost\n');
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '365', '-subj', '/CN=Lumen Local Mobile CA', '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-addext', 'nameConstraints=critical,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0,permitted;IP:192.168.0.0/255.255.0.0,permitted;IP:127.0.0.0/255.0.0.0,permitted;DNS:localhost', '-keyout', file('ca-key.pem'), '-out', file('lumen-mobile-ca.crt')]);
  openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-subj', '/CN=Lumen Local Mobile Controller', '-keyout', file('server-key.pem'), '-out', file('server.csr')]);
  openssl(['x509', '-req', '-in', file('server.csr'), '-CA', file('lumen-mobile-ca.crt'), '-CAkey', file('ca-key.pem'), '-CAcreateserial', '-out', file('server-cert.pem'), '-days', '90', '-sha256', '-extfile', file('extensions.cnf')]);
  for (const name of await fs.readdir(tls)) await fs.chmod(file(name), 0o600);
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ version: 1, address: '192.168.1.20', port: 4433, origin: 'https://192.168.1.20:4433', key: file('server-key.pem'), cert: file('server-cert.pem'), ca: file('lumen-mobile-ca.crt') }), { mode: 0o600 });
  const trusted = new X509Certificate(await fs.readFile(file('lumen-mobile-ca.crt'))).fingerprint256;

  assert.deepEqual(ready(await loadStationRemote(station, { interfaces: church })).networks, [{ address: '192.168.1.20', hotspot: false }], 'Still exactly one address.');
  const home = { en0: [entry('192.168.100.86')], bridge100: [entry('192.168.2.1')] };
  assert.deepEqual(await loadStationRemote(station, { interfaces: home }), { status: 'off', reason: 'address-changed' });
  const upgraded = ready(await setupStationRemote(station, { interfaces: home }));
  assert.equal(upgraded.fingerprint, trusted, 'Phones that trusted the old authority keep working.');
  assert.ok(covers(upgraded, '192.168.100.86') && covers(upgraded, '192.168.2.1'));
  assert.ok(new X509Certificate(upgraded.cert).verify(new X509Certificate(await fs.readFile(file('lumen-mobile-ca.crt'))).publicKey), 'Signed by the RSA authority.');
  assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'settings.json'), 'utf8')).version, 2);
  assert.ok((await fs.readdir(directory)).some(name => /^settings\.replaced-.+\.json$/.test(name)), 'The older settings are kept.');
});

test('the Remote control dialog says what phone access needs, in plain words', () => {
  const base = { workspaceId: 'w', devices: [], lease: null };
  const off = remoteAccessStatus({ ...base, enabled: false, issue: 'not-set-up', canSetUp: true });
  assert.deepEqual(off, { title: 'Phone access is off', detail: 'Turn it on once for this computer. Your network is fine.', ready: false, canSetUp: true });
  assert.equal(remoteAccessStatus({ ...base, enabled: false, issue: 'no-network', canSetUp: false }).canSetUp, false);
  assert.match(remoteAccessStatus({ ...base, enabled: false, issue: 'port-busy' }).detail, /port 4433/);
  const hotspot = remoteAccessStatus({ ...base, enabled: true, networks: [{ address: '192.168.1.20', hotspot: false, url: 'https://192.168.1.20:4433/remote' }, { address: '192.168.2.1', hotspot: true, url: 'https://192.168.2.1:4433/remote' }] });
  assert.equal(hotspot.ready, true); assert.match(hotspot.detail, /hotspot/);
  assert.equal(remoteAccessStatus(null).title, 'Connection unavailable');
  for (const issue of ['not-set-up', 'address-changed', 'expired', 'damaged', 'no-network', 'port-busy', 'port-reserved'] as const) assert.doesNotMatch(remoteAccessStatus({ ...base, enabled: false, issue }).detail, /secure network access|Network setup/i);
});

test('Windows and Mac each get their own phone steps and firewall words', () => {
  const windows = remoteHelp('Win32'), mac = remoteHelp('MacIntel'), other = remoteHelp('Linux x86_64');
  // Lumen's engine is its bundled Node.js: that is the program Windows Firewall asks about.
  for (const text of [windows.setup, windows.firewall]) { assert.match(text, /Node\.js JavaScript Runtime/); assert.match(text, /Private and Public networks/); }
  assert.match(windows.blocked, /Allow an app through firewall/); assert.doesNotMatch(windows.send, /AirDrop/, 'Windows has no AirDrop.');
  assert.match(mac.send, /AirDrop/); assert.match(mac.firewall, /“node”/); assert.doesNotMatch(Object.values(mac).join(' '), /Windows/);
  assert.equal(mac.setup, 'One step on this computer. Your network settings stay the same.');
  assert.doesNotMatch(other.send, /AirDrop/);
  for (const help of [windows, mac, other]) assert.doesNotMatch(Object.values(help).join(' '), /→/, 'Settings paths use ›, like the rest of Lumen.');
  const reserved = { workspaceId: 'w', devices: [], lease: null, enabled: false, issue: 'port-reserved' as const };
  assert.equal(remoteAccessStatus(reserved, 'Win32').detail, 'Windows has reserved port 4433. Restart the computer, then try again.');
  assert.doesNotMatch(remoteAccessStatus(reserved, 'MacIntel').detail, /Windows/);
  assert.equal(remoteAccessStatus({ ...reserved, canSetUp: false }, 'Win32').canSetUp, false, 'Turning phone access on again cannot free a reserved port.');
});
