import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { addressGroup, createLoginLimiter, SignInBusyError } from '../src/login-limits.js';

const directory = await testTempDir('lumen-login-security-');
process.env.LUMEN_DATA_DIR = directory; delete process.env.LUMEN_DISTRIBUTION; delete process.env.HOST;
const { initDb, getDb } = await import('../src/db.js');
const { createUser, login, parseCookie, sessionUser } = await import('../src/auth.js');
const { identityRouter } = await import('../src/identity-routes.js');
const { verifyPassword } = await import('../src/pw.js');
const databaseFile = path.join(directory, 'lumen.db');

test('sign-in slows down with each wrong password, never locks anyone out, and resets on success', async () => {
  let time = 1_000_000; const waits: number[] = [];
  const limited = createLoginLimiter({ now: () => time, wait: async ms => { waits.push(ms); time += ms; } });
  const attempt = async (name: string, right: boolean) => { waits.length = 0; await limited(name, 'a', async () => right); return waits[0] ?? 0; };
  const delays: number[] = []; for (let i = 0; i < 12; i++) delays.push(await attempt('Ama', false));
  assert.deepEqual(delays, [0, 0, 0, 0, 0, 500, 1000, 2000, 4000, 5000, 5000, 5000]);
  assert.equal(await attempt('kofi', false), 0, 'another account is not slowed');
  assert.equal(await limited('ama', 'a', async () => 'signed in'), 'signed in', 'the right password still works');
  assert.equal(await attempt('ama', false), 0, 'success clears the delay');
  for (let i = 0; i < 6; i++) await attempt('ama', false);
  time += 16 * 60_000; assert.equal(await attempt('ama', false), 0, 'old failures are forgotten');
  for (let i = 0; i < 60; i++) await attempt(`guess-${i}`, false);
  assert.equal(await attempt('someone-new', false), 1000, 'guessing across many names is slowed as well');
});

test('guesses sent together also slow down, and one address cannot use every place', async () => {
  const waits: number[] = []; let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
  const limited = createLoginLimiter({ now: () => 5, wait: async ms => { waits.push(ms); } });
  const running = Array.from({ length: 8 }, () => limited('ama', 'attacker', async () => { await held; return false; }));
  await assert.rejects(limited('ama', 'attacker', async () => true), SignInBusyError);
  assert.equal(await limited('ama', 'operator', async () => true), true);
  release(); await Promise.all(running);
  assert.deepEqual(waits.slice(0, 3), [500, 1000, 2000]);
  assert.equal(await limited('ama', 'attacker', async () => true), true, 'places are given back');
});

test('many addresses guessing together do not shut out one that asks once', async () => {
  const limited = createLoginLimiter({ now: () => 5, places: 32, wait: () => new Promise(() => {}) });
  for (let i = 0; i < 5; i++) await limited('ama', 'warm-up', async () => false);
  const results = Array.from({ length: 32 }, (_, index) => limited('ama', `attacker-${index % 4}`, async () => false).then(() => 'answered', error => error.constructor.name));
  let turn = false; void limited('kofi', 'operator', async () => { turn = true; return true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(turn, true, 'the operator gets a place at once');
  assert.equal(await results[0], 'SignInBusyError', 'and the oldest guess gave it up');

  const spread = createLoginLimiter({ now: () => 5, places: 32, wait: () => new Promise(() => {}) });
  for (let i = 0; i < 5; i++) await spread('ama', 'warm-up', async () => false);
  const single = Array.from({ length: 32 }, (_, index) => spread('ama', `203.0.113.${index}`, async () => false).then(() => 'answered', error => error.constructor.name));
  assert.equal(await spread('kofi', '198.51.100.7', async () => 'in'), 'in', 'also when every place has its own address');
  assert.equal(await single[0], 'SignInBusyError');
  assert.equal(addressGroup('2001:db8:1:1::1'), addressGroup('2001:0db8:1:1:ffff::20'), 'one connection has a whole IPv6 network');
  assert.notEqual(addressGroup('2001:db8:1:1::1'), addressGroup('2001:db8:1:2::1'));
  assert.equal(addressGroup('::ffff:192.168.1.4'), '192.168.1.4'); assert.equal(addressGroup('::1'), '0:0:0:0::/64');
});

test('a malformed cookie is ignored', () => {
  assert.equal(parseCookie('lumen_session=%', 'lumen_session'), undefined);
  assert.equal(parseCookie('other=%; lumen_session=sess_a%20b', 'lumen_session'), 'sess_a b');
});

test('accounts and sessions at rest', async t => {
  initDb();
  t.after(() => getDb().close());
  const app = express(); app.use(express.json()); app.use('/api', identityRouter);
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const request = (route: string, body?: unknown, session?: string, headers: Record<string, string> = {}) => fetch(base + route, {
    method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(session ? { Cookie: `lumen_session=${session}` } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const person = createUser('ama', 'Ama', 'first-password')!;

  await t.test('the cookie stays with the station, and is Secure only behind HTTPS', async () => {
    const local = await request('/auth/login', { username: 'ama', password: 'first-password' });
    assert.equal(local.status, 200);
    const cookie = local.headers.getSetCookie()[0];
    assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/); assert.doesNotMatch(cookie, /Secure/);
    const proxied = await request('/auth/login', { username: 'ama', password: 'first-password' }, undefined, { Origin: 'https://lumen.church.example' });
    assert.match(proxied.headers.getSetCookie()[0], /Secure/);
  });

  await t.test('the database never holds a usable session', async () => {
    const { sessionId } = login('ama', 'first-password')!;
    const stored = (getDb().prepare('SELECT id FROM sessions').all() as Array<{ id: string }>).map(row => row.id);
    assert.ok(stored.length && !stored.includes(sessionId) && stored.every(id => !id.startsWith('sess_')));
    assert.equal(sessionUser(sessionId)?.id, person.id);
    for (const id of stored) assert.equal(sessionUser(id), null, 'a stored value is not a session');
    assert.equal((await request('/auth/logout', {}, sessionId)).status, 200);
    assert.equal(sessionUser(sessionId), null);
  });

  await t.test('sessions saved by an earlier version keep working after the update', async () => {
    const old = `sess_${'ab'.repeat(24)}`, now = new Date();
    getDb().prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen) VALUES (?,?,?,?,?)')
      .run(old, person.id, now.toISOString(), new Date(now.getTime() + 60_000).toISOString(), now.toISOString());
    getDb().close(); initDb();
    assert.equal(sessionUser(old)?.id, person.id);
    getDb().close(); initDb();
    assert.equal(sessionUser(old)?.id, person.id, 'a second start changes nothing');
    getDb().pragma('wal_checkpoint(TRUNCATE)');
    for (const suffix of ['', '-wal']) assert.equal((await fs.readFile(databaseFile + suffix).catch(() => Buffer.alloc(0))).includes(old), false, `lumen.db${suffix}`);
  });

  await t.test('only this computer account can read the database', { skip: process.platform === 'win32' }, async () => {
    getDb().close();
    for (const suffix of ['', '-wal', '-shm']) await fs.chmod(databaseFile + suffix, 0o644).catch(() => {});
    initDb(); getDb().prepare('UPDATE users SET display_name = display_name').run();
    for (const suffix of ['', '-wal', '-shm']) assert.equal((await fs.stat(databaseFile + suffix)).mode & 0o777, 0o600, `lumen.db${suffix}`);
  });

  await t.test('an unknown username takes as long as a wrong password', async () => {
    const median = async (username: string) => {
      const times: number[] = [];
      for (let i = 0; i < 5; i++) { const start = performance.now(); assert.equal((await request('/auth/login', { username, password: 'wrong' })).status, 401); times.push(performance.now() - start); }
      return times.sort((a, b) => a - b)[2];
    };
    const known = await median('ama'), unknown = await median('nobody');
    assert.ok(unknown > known / 3, `unknown ${unknown.toFixed(1)} ms, known ${known.toFixed(1)} ms`);
  });

  await t.test('both places that check a password slow down guessing, and the right one still works', async () => {
    const target = createUser('kwame', 'Kwame', 'right-password')!, session = login('kwame', 'right-password')!.sessionId;
    assert.equal(target.username, 'kwame');
    for (let i = 0; i < 3; i++) assert.equal((await request('/auth/login', { username: 'kwame', password: 'wrong' })).status, 401);
    for (let i = 0; i < 2; i++) assert.equal((await request('/auth/password', { currentPassword: 'wrong', newPassword: 'other-password' }, session)).status, 400);
    const timed = async (run: () => Promise<Response>) => { const start = performance.now(), { status } = await run(); return { status, slow: performance.now() - start > 450 }; };
    assert.deepEqual(await timed(() => request('/auth/password', { currentPassword: 'wrong', newPassword: 'other-password' }, session)), { status: 400, slow: true });
    assert.deepEqual(await timed(() => request('/auth/login', { username: 'kwame', password: 'right-password' })), { status: 200, slow: true });
    assert.deepEqual(await timed(() => request('/auth/login', { username: 'kwame', password: 'right-password' })), { status: 200, slow: false });
    const flood = await Promise.all(Array.from({ length: 12 }, () => request('/auth/login', { username: 'kwame', password: 'wrong' })));
    assert.ok(flood.some(response => response.status === 429 && response.headers.get('retry-after') === '5'));
  });

  await t.test('an administrator’s reset signs that person out, and nobody else', async () => {
    const admin = login('admin', 'admin')!, before = login('ama', 'first-password')!;
    assert.equal((await request(`/users/${person.id}/password`, { password: 'second-password' }, admin.sessionId)).status, 200);
    assert.equal((await request('/auth/me', undefined, before.sessionId)).status, 401);
    assert.equal((await request('/auth/me', undefined, admin.sessionId)).status, 200);
    assert.ok(login('ama', 'second-password'));
    const elsewhere = login('admin', 'admin')!;
    assert.equal((await request(`/users/${admin.user.id}/password`, { password: 'admin-password' }, admin.sessionId)).status, 200);
    assert.equal((await request('/auth/me', undefined, admin.sessionId)).status, 200, 'resetting your own keeps this session');
    assert.equal((await request('/auth/me', undefined, elsewhere.sessionId)).status, 401);
    assert.equal((await request('/users/usr_missing/password', { password: 'admin-password' }, admin.sessionId)).status, 404);
  });

  await t.test('a new station that other computers can reach does not start with admin / admin', async () => {
    const start = async (host: string) => {
      getDb().close(); for (const suffix of ['', '-wal', '-shm']) await fs.rm(databaseFile + suffix, { force: true });
      const lines: string[] = [], log = console.log; console.log = (...values) => { lines.push(values.join(' ')); };
      try { initDb(host); } finally { console.log = log; }
      return /password: (\S+)/.exec(lines.join('\n'))?.[1] ?? '';
    };
    for (const host of ['127.0.0.1', 'localhost', '::1']) assert.equal(await start(host), 'admin', host);
    const seen = new Set<string>();
    for (const host of ['0.0.0.0', '::', '192.168.1.20', '127.evil.example']) {
      const password = await start(host); seen.add(password);
      assert.ok(password.length >= 12, host);
      const row = getDb().prepare("SELECT pw_hash, pw_salt FROM users WHERE username = 'admin'").get() as { pw_hash: string; pw_salt: string };
      assert.equal(verifyPassword('admin', row.pw_hash, row.pw_salt), false); assert.equal(verifyPassword(password, row.pw_hash, row.pw_salt), true);
    }
    assert.equal(seen.size, 4);
  });
});
