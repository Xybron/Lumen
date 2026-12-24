import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => fs.readFile(path.join(root, file), 'utf8');
const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });

test('private keys, certificates and environment files stay out of Git', { skip: git('rev-parse').status !== 0 }, async () => {
  for (const file of ['signing.pem', 'desktop/build/lumen.key', 'AuthKey.p8', 'cert.p12', 'cert.pfx', 'developer.cer', 'a.mobileprovision', '.env', '.env.production', 'cloud/.env.staging', 'data/remote-control/tls/ca.json'])
    assert.equal(git('check-ignore', '-q', '--no-index', file).status, 0, `${file} is ignored`);
  for (const file of ['watch-relay/.env.example', 'backend/src/server.ts', 'downloads-site/content/releases.json'])
    assert.equal(git('check-ignore', '-q', '--no-index', file).status, 1, `${file} is not ignored`);
});
test('the credential check finds keys without flagging code that mentions them', async () => {
  // Imported by URL: the script has no type declarations.
  const { secretName, secretText } = await import(new URL('../../scripts/check-secrets.mjs', import.meta.url).href);
  for (const name of ['a/b.pem', 'x.P12', '.env', 'cloud/.env.production']) assert.ok(secretName(name), name);
  for (const name of ['.env.example', 'watch-relay/.env.example', 'src/environment.ts', 'src/key.ts']) assert.ok(!secretName(name), name);
  const kind = 'PRIVATE KEY';
  assert.ok(secretText(`-----BEGIN ${kind}-----\n${'MIIE'.repeat(16)}\n`));
  assert.ok(secretText('token = "' + 'ghp_' + 'a1'.repeat(18) + '"'));
  assert.ok(!secretText(`if (text.startsWith('-----BEGIN ${kind}-----')) refuse();`));
});
test('build downloads are used only with the expected checksum', async () => {
  const { verifiedDownload } = await import(new URL('../../scripts/verified-download.mjs', import.meta.url).href);
  const directory = await testTempDir('lumen-download-'), file = path.join(directory, 'tool.tar.gz');
  let served = 'good', requests = 0;
  const server = http.createServer((_req, res) => { requests++; res.end(served); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}/tool.tar.gz`, expected = createHash('sha256').update('good').digest('hex');
  const log = console.log; console.log = () => {};
  try {
    served = 'altered';
    await assert.rejects(verifiedDownload(url, file, expected), /was not used.*Expected SHA-256/s);
    assert.deepEqual(await fs.readdir(directory), [], 'an altered download leaves nothing behind');
    served = 'good';
    assert.equal(await verifiedDownload(url, file, expected), true);
    const before = requests;
    assert.equal(await verifiedDownload(url, file, expected), false); assert.equal(requests, before, 'a good saved file needs no internet');
    await fs.writeFile(file, 'altered on disk');
    assert.equal(await verifiedDownload(url, file, expected), true, 'an altered saved file is downloaded again');
    assert.equal(await fs.readFile(file, 'utf8'), 'good');
  } finally { console.log = log; server.close(); }
});
test('the development speech setup pins the same files as the packaged app', async () => {
  const setup = await read('scripts/setup-listening.mjs'), packaged = await read('desktop/scripts/prepare-listening.mjs');
  const pins = [...setup.matchAll(/verifiedDownload\('(https:[^']+)',archive,\s*'([a-f0-9]{64})'\)/g)];
  assert.equal(pins.length, 2);
  for (const [, url, hash] of pins) { assert.ok(packaged.includes(url), url); assert.ok(packaged.includes(hash), `${url} has the packaged checksum`); }
});
test('the relay image and every GitHub action are pinned', async () => {
  assert.match(await read('watch-relay/Dockerfile'), /^FROM node:22-alpine@sha256:[a-f0-9]{64}$/m);
  const folder = path.join(root, '.github/workflows');
  for (const name of await fs.readdir(folder)) for (const [, ref] of (await fs.readFile(path.join(folder, name), 'utf8')).matchAll(/uses: \S+@(\S+)/g)) assert.match(ref, /^[a-f0-9]{40}$/, name);
});
