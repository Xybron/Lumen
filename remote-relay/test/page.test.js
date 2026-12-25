import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { build, headersFor } from '../scripts/build.mjs';
import { startRelay, writePage } from './helpers.js';

// The files, and the cookie that keeps a phone joined.

/** @type {import('./helpers.js').Relay} */
let relay, folder;
before(async () => { [relay, folder] = await Promise.all([startRelay(), mkdtemp(path.join(tmpdir(), 'lumen-relay-page-'))]); });
after(() => Promise.all([relay.close(), rm(folder, { recursive: true, force: true })]));

test('the page is served with the policy it needs, and with nothing that changes it on the way', async () => {
  const page = await relay.request('/'), policy = Object.fromEntries(page.headers['content-security-policy'].split('; ').map(rule => [rule.split(' ')[0], rule.split(' ').slice(1).join(' ')]));
  assert.equal(page.status, 200); assert.match(page.body, /<div id="app">/);
  assert.deepEqual(policy, {
    'default-src': "'none'", 'script-src': "'self'", 'style-src': "'self'", 'img-src': "'self' data: blob:", 'media-src': "'self' blob:", 'font-src': "'self'",
    'connect-src': "'self' wss://remote.lumenlive.app http:", 'base-uri': "'none'", 'form-action': "'none'", 'frame-ancestors': "'none'",
  });
  assert.equal(page.headers['referrer-policy'], 'no-referrer'); assert.equal(page.headers['x-content-type-options'], 'nosniff');
  // Local network access isn't named, so it stays allowed.
  assert.equal(page.headers['permissions-policy'], 'camera=(), microphone=(), geolocation=()');
  assert.equal(page.headers['cache-control'], 'public, max-age=0, must-revalidate, no-transform');
  for (const [name, type] of [['/check.js', /javascript/], ['/assets/index-1a2b.js', /javascript/], ['/assets/index-1a2b.css', /^text\/css/]]) {
    const file = await relay.request(name); assert.equal(file.status, 200); assert.match(file.headers['content-type'], type); assert.equal(file.headers['x-content-type-options'], 'nosniff');
    assert.equal(file.headers['cache-control'], name.startsWith('/assets/') ? 'public, max-age=31536000, immutable, no-transform' : 'public, max-age=0, must-revalidate, no-transform');
  }
  for (const name of ['/_headers', '/assets/index-1a2b.js.map', '/assets/gone.js', '/assets']) assert.equal((await relay.request(name)).status, 404, name);
});

test('a build takes only what belongs on the page, and starts from nothing', async () => {
  const from = path.join(folder, 'from'), to = path.join(folder, 'to');
  await writePage(from, { 'assets/index-1a2b.js.map': '{}', '.env': 'x', 'assets/.DS_Store': 'x', '_redirects': '/* /elsewhere', '_worker.js': 'x', '_headers': '/*\n  X: 1', 'icons/180.png': 'x' });
  await symlink('/etc/hosts', path.join(from, 'assets/hosts')); await writePage(to, { 'old.js': 'x' });
  const files = await build({ origin: 'https://remote.lumenlive.app', from, to });
  assert.deepEqual(files, ['_headers', 'assets/index-1a2b.css', 'assets/index-1a2b.js', 'check.js', 'icons/180.png', 'index.html']);
  assert.deepEqual((await readdir(to, { recursive: true })).sort(), [...files, 'assets', 'icons'].sort());
  assert.equal(await readFile(path.join(to, '_headers'), 'utf8'), headersFor('https://remote.lumenlive.app'));
  assert.match(headersFor('http://127.0.0.1:8787'), / ws:\/\/127\.0\.0\.1:8787 /);
});

test('a build refuses a page that can’t work, and leaves the last one alone', async () => {
  const to = path.join(folder, 'kept'); await writePage(to);
  const attempt = async (name, files, origin = 'https://remote.lumenlive.app') => { const from = path.join(folder, name); await writePage(from, files); return build({ origin, from, to }); };
  await assert.rejects(attempt('empty', { 'index.html': null }), /no index\.html/);
  for (const [at, html] of ['<script>go()</script>', '<script type="module">go()</script>', '<style>a{}</style>', '<div style="color:red">', '<body onload="go()">'].entries()) await assert.rejects(attempt(`inline${at}`, { 'index.html': html }), /own policy forbids/);
  for (const origin of [undefined, '', 'remote.lumenlive.app', 'https://remote.lumenlive.app/', 'https://remote.lumenlive.app/x', 'http://remote.lumenlive.app', 'https://user@remote.lumenlive.app', 'ftp://127.0.0.1', "https://a.b; script-src 'unsafe-inline'"]) await assert.rejects(attempt('good', {}, origin ?? ''), /Say which address/, origin);
  assert.ok((await readdir(to)).includes('index.html'));
});

test('the ticket becomes a cookie that only this address gets, and nothing is kept here', async () => {
  const good = { Origin: relay.origin, 'Content-Type': 'application/json' }, post = (body, headers = good) => relay.request('/v1/ticket', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const name = 'Ab0_-Ab0_-12', ticket = 'x'.repeat(400), kept = await post({ name, ticket });
  assert.deepEqual([kept.status, kept.body, kept.headers['set-cookie']], [204, '', [`__Host-lumen-${name}=${ticket}; Path=/; Max-Age=34560000; Secure; SameSite=Strict`]]);
  assert.equal(kept.headers['cache-control'], 'no-store');
  assert.deepEqual((await post({ name, ticket: '' })).headers['set-cookie'], [`__Host-lumen-${name}=; Path=/; Max-Age=0; Secure; SameSite=Strict`]);
  assert.equal((await post({ name, ticket }, { ...good, 'Content-Type': 'application/json; charset=utf-8' })).status, 204);
  for (const [status, body, headers] of [
    [403, { name, ticket }, { 'Content-Type': 'application/json' }], [403, { name, ticket }, { ...good, Origin: 'https://example.com' }], [403, { name, ticket }, { ...good, Origin: 'null' }],
    [415, { name, ticket }, { Origin: relay.origin }], [415, { name, ticket }, { ...good, 'Content-Type': 'text/plain' }], [415, { name, ticket }, { ...good, 'Content-Type': 'application/jsonx' }],
    [413, { name, ticket, more: 'x'.repeat(1024) }], [413, ' '.repeat(100_000)], [400, ''], [400, 'null'], [400, '[]'], [400, '{'], [400, { name }], [400, { ticket }], [400, { name, ticket: 7 }], [400, { name, ticket: `${ticket}x` }], [400, { name, ticket: 'a; Domain=lumenlive.app' }], [400, { name, ticket: 'a\nb' }],
    [400, { name: name.slice(1), ticket }], [400, { name: `${name}x`, ticket }], [400, { name: 'a=b;c=d;e=f;', ticket }], [400, { name: [name], ticket }],
  ]) { const answer = await post(body, headers); assert.equal(answer.status, status, JSON.stringify(body).slice(0, 80)); assert.equal(answer.headers['set-cookie'], undefined); }
  assert.deepEqual(await relay.harness.getWorker().listDurableObjectIds('STATION'), []);
});
