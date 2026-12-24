import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { distribution } from '../../shared/distribution.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('an activated computer accepts only its owner, even when admin / admin was left in the folder', async t => {
  const directory = await testTempDir('lumen-managed-accounts-');
  process.env.LUMEN_DATA_DIR = directory; delete process.env.LUMEN_DISTRIBUTION; delete process.env.HOST;
  const { initDb, getDb } = await import('../src/db.js');
  const { login, sessionUser } = await import('../src/auth.js');
  initDb(); const old = login('admin', 'admin')!; assert.ok(old); getDb().close();

  process.env.LUMEN_DISTRIBUTION = '1';
  const { DistributionAccess } = await import('../src/distribution-access.js');
  const { identityRouter } = await import('../src/identity-routes.js');
  const nativeFetch = globalThis.fetch, lookup = dns.lookup, email = 'operator@example.invalid', password = 'owner-password';
  dns.lookup = (async () => [{ address: '192.0.2.1', family: 4 }]) as unknown as typeof dns.lookup; syncBuiltinESMExports();
  let online = true;
  globalThis.fetch = async (input, options) => {
    if (!String(input).startsWith(distribution.url)) return nativeFetch(input, options);
    if (!online) throw new Error('offline');
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    if (String(input).includes('/token?')) return json({ access_token: 'fixture', user: { id: '3be6cf05-c388-4456-a6f5-2decd2fe18de', email, email_confirmed_at: new Date().toISOString() } });
    return String(input).endsWith('/workspace') ? json({ workspace: null }) : json({}, 503);
  };
  const station = { id: randomUUID(), createdAt: new Date().toISOString(), mode: 'local' } as never;
  initDb(); let access = new DistributionAccess(directory, station); await access.init();
  const app = express(); app.use(express.json());
  app.use('/api', (req, res, next) => access.router(req, res, next)); app.use('/api', identityRouter); app.use('/api', (req, res, next) => access.middleware(req, res, next));
  app.post('/api/studio/engine/start', (_req, res) => res.json({ ok: true })); app.post('/api/notes', (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(async () => {
    access.close(); globalThis.fetch = nativeFetch; dns.lookup = lookup; syncBuiltinESMExports(); delete process.env.LUMEN_DISTRIBUTION;
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); getDb().close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const post = (route: string, body: unknown, cookie = '') => nativeFetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });
  const cookieOf = (response: Response) => response.headers.getSetCookie().find(value => value.startsWith('lumen_session='))!.split(';')[0];

  assert.equal(sessionUser(old.sessionId), null, 'a session from before is ended');
  assert.equal((await post('/auth/login', { username: 'admin', password: 'admin' })).status, 401, 'nobody signs in before the owner is known');

  const first = await post('/access/signin', { email, password });
  assert.equal(first.status, 200, await first.clone().text());
  const me = await nativeFetch(base + '/auth/me', { headers: { Cookie: cookieOf(first) } });
  assert.equal(me.status, 200); assert.equal((await me.json()).user.username, email);
  assert.equal((await post('/auth/login', { username: 'admin', password: 'admin' })).status, 401);

  // Restart without internet: the owner can still sign in, and stays signed in.
  online = false; access.close(); access = new DistributionAccess(directory, station); await access.init();
  assert.equal((await nativeFetch(base + '/auth/me', { headers: { Cookie: cookieOf(first) } })).status, 200);
  assert.equal((await post('/auth/login', { username: email, password })).status, 200);
  assert.equal((await post('/auth/login', { username: 'admin', password: 'admin' })).status, 401);
  assert.ok(getDb().prepare("SELECT id FROM users WHERE username = 'admin'").get(), 'the old account keeps its notes and clips');
  assert.ok((await fs.readFile(path.join(directory, 'activation.json'), 'utf8')).includes('localUserId'));

  // Routes ignore letter case, so the check for paused production must as well.
  access.admitted = true; assert.equal(access.productionAllowed, false);
  for (const route of ['/studio/engine/start', '/Studio/Engine/Start', '/studio/engine/start/']) assert.equal((await post(route, {}, cookieOf(first))).status, 426, route);
  assert.equal((await post('/notes', {}, cookieOf(first))).status, 200);
});
