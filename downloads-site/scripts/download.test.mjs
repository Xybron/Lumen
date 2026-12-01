import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../functions/downloads/[[path]].js';

const sha = 'a'.repeat(64);
const key = 'v1.1.2/Lumen-1.1.2-mac-arm64.dmg';
const bytes = new TextEncoder().encode('0123456789');
function fixture({ path = key, exists = true, changed = false, verified = true } = {}) {
  const calls = [];
  const metadata = { size: 10, etag: 'r2-etag', uploaded: new Date('2026-12-01T12:00:00Z'), customMetadata: verified ? { sha256: sha } : {} };
  const env = { INSTALLERS: {
    async head(k) { calls.push(['head', k]); return exists ? metadata : null; },
    async get(k, options) {
      calls.push(['get', k, options]);
      if (changed) return metadata;
      const r = options.range;
      return { ...metadata, body: new Blob([r ? bytes.slice(r.offset, r.offset + r.length) : bytes]).stream() };
    },
  } };
  return { calls, run: (headers = {}, method = 'GET') => onRequest({ request: new Request('https://lumen-downloads.pages.dev/downloads/' + path, { headers, method }), env, params: { path: path.split('/') } }) };
}

test('downloads stream bytes with checksum, filename and no upload access', async () => {
  const f = fixture(); const response = await f.run();
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '0123456789');
  assert.equal(response.headers.get('X-Checksum-Sha256'), sha);
  assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="Lumen-1.1.2-mac-arm64.dmg"');
  assert.deepEqual(f.calls[1][2].onlyIf, { etagMatches: 'r2-etag' });
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await f.run({}, method)).status, 405);
});
test('HEAD reads metadata without fetching the installer', async () => {
  const f = fixture(); const r = await f.run({ Range: 'bytes=0-1' }, 'HEAD');
  assert.equal(r.status, 200); assert.equal(r.headers.get('Content-Length'), '10');
  assert.equal(await r.text(), ''); assert.equal(f.calls.length, 1);
});
test('resume supports closed, open-ended and suffix ranges', async () => {
  for (const [range, expected, contentRange] of [
    ['bytes=2-4', '234', 'bytes 2-4/10'], ['bytes=8-', '89', 'bytes 8-9/10'],
    ['bytes=-3', '789', 'bytes 7-9/10'], ['bytes=7-100', '789', 'bytes 7-9/10'],
  ]) {
    const r = await fixture().run({ Range: range }); assert.equal(r.status, 206);
    assert.equal(r.headers.get('Content-Range'), contentRange);
    assert.equal(r.headers.get('Content-Length'), String(expected.length));
    assert.equal(await r.text(), expected);
  }
});
test('unsatisfiable ranges return 416; unsupported ranges use full response', async () => {
  for (const range of ['bytes=10-', 'bytes=4-2', 'bytes=-0', 'bytes=99999999999999999999-']) {
    const r = await fixture().run({ Range: range }); assert.equal(r.status, 416);
    assert.equal(r.headers.get('Content-Range'), 'bytes */10');
  }
  for (const range of ['bytes=0-1,4-5', 'items=0-1', 'invalid']) assert.equal((await fixture().run({ Range: range })).status, 200);
});
test('conditional downloads and resumed downloads respect validators', async () => {
  assert.equal((await fixture().run({ 'If-None-Match': `W/"${sha}"` })).status, 304);
  assert.equal((await fixture().run({ 'If-Modified-Since': 'Tue, 01 Dec 2026 12:00:00 GMT' })).status, 304);
  assert.equal((await fixture().run({ 'If-None-Match': '"other"', 'If-Modified-Since': 'Tue, 01 Dec 2026 12:00:00 GMT' })).status, 200);
  assert.equal((await fixture().run({ 'If-Match': '"old"' })).status, 412);
  assert.equal((await fixture().run({ Range: 'bytes=1-2', 'If-Range': '"old"' })).status, 200);
  assert.equal((await fixture().run({ Range: 'bytes=1-2', 'If-Range': `"${sha}"` })).status, 206);
});
test('unpublished paths, missing objects and unverified uploads fail closed', async () => {
  for (const path of ['credentials.json', '../private', 'v1.1.2/Lumen-9.9.9-mac-arm64.dmg', 'v1.1.2/source.zip']) {
    const f = fixture({ path }); assert.equal((await f.run()).status, 404); assert.equal(f.calls.length, 0);
  }
  assert.equal((await fixture({ exists: false }).run()).status, 404);
  assert.equal((await fixture({ verified: false }).run()).status, 503);
  assert.equal((await fixture({ changed: true }).run()).status, 503);
});
