import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('individual station profiles and password changes remain local and scoped to the authenticated person', async t => {
  const directory = await testTempDir('lumen-account-settings-');
  const previous = process.env.LUMEN_DATA_DIR;
  process.env.LUMEN_DATA_DIR = directory;
  const { initDb, getDb } = await import('../src/db.js');
  const { login, createUser, setGrant, sessionUser, SESSION_COOKIE } = await import('../src/auth.js');
  const { createAccountSettingsRouter } = await import('../src/account-settings.js');
  const { identityRouter } = await import('../src/identity-routes.js');
  initDb();
  const person = createUser('ama', 'Ama', 'old-password', false)!;
  const other = createUser('kofi', 'Kofi', 'other-password', false)!;
  setGrant(person.id, 'scripture', 'author');
  const first = login('ama', 'old-password')!, second = login('ama', 'old-password')!, unrelated = login('kofi', 'other-password')!;
  const app = express();
  app.use(express.json({ strict: false })); app.use('/api', createAccountSettingsRouter()); app.use('/api', identityRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    getDb().close();
    if (previous === undefined) delete process.env.LUMEN_DATA_DIR; else process.env.LUMEN_DATA_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  });
  const request = (route: string, method: string, body: unknown, session = first.sessionId) => fetch(base + route, {
    method, headers: { 'Content-Type': 'application/json', ...(session ? { Cookie: `${SESSION_COOKIE}=${session}` } : {}) }, body: JSON.stringify(body),
  });

  await t.test('requires a valid local account and only accepts self-profile fields', async () => {
    assert.equal((await request('/settings/account', 'PATCH', { displayName: 'No access' }, '')).status, 401);
    for (const body of [{ displayName: '' }, { displayName: 'a'.repeat(61) }, { displayName: 'First\nLast' }, { displayName: 'Escalated', isAdmin: true }, { displayName: 'Other person', userId: other.id }, [], null]) {
      assert.equal((await request('/settings/account', 'PATCH', body)).status, 400, JSON.stringify(body));
    }
    const response = await request('/settings/account', 'PATCH', { displayName: '  Ama Mensah  ' });
    assert.equal(response.status, 200);
    const saved = await response.json(), { avatar } = saved.user; delete saved.user.avatar;
    assert.deepEqual(saved, { user: { ...person, displayName: 'Ama Mensah' }, grants: [{ channelId: 'scripture', role: 'author' }] });
    assert.match(avatar.seed, /^[0-9a-f]{24}$/); assert.equal(avatar.photo, null);
    assert.equal(sessionUser(unrelated.sessionId)?.displayName, 'Kofi');
    assert.equal(sessionUser(first.sessionId)?.isAdmin, false);
    assert.equal((getDb().prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 3);
  });

  await t.test('wrong credentials and the legacy route cannot bypass password verification', async () => {
    assert.equal((await request('/settings/account/password', 'POST', { currentPassword: 'old-password', newPassword: 'new-password' }, '')).status, 401);
    for (const body of [{ newPassword: 'new-password' }, { currentPassword: 'wrong', newPassword: 'new-password' }, { currentPassword: 'old-password', newPassword: 'short' }, { currentPassword: 'old-password', newPassword: 'old-password' }, { currentPassword: 'old-password', newPassword: 'new-password', userId: other.id }]) {
      assert.equal((await request('/settings/account/password', 'POST', body)).status, 400);
    }
    assert.equal((await request('/auth/password', 'POST', { password: 'bypass-password' })).status, 400);
    assert.equal((await request('/auth/password', 'POST', { currentPassword: 'wrong', password: 'bypass-password' })).status, 400);
    assert.ok(sessionUser(first.sessionId)); assert.ok(sessionUser(second.sessionId));
    assert.ok(login('ama', 'old-password'));
  });

  await t.test('changing a password preserves this session and revokes only that person’s other sessions', async () => {
    const response = await request('/settings/account/password', 'POST', { currentPassword: 'old-password', newPassword: 'new-password' });
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
    assert.ok(sessionUser(first.sessionId));
    assert.equal(sessionUser(second.sessionId), null);
    assert.ok(sessionUser(unrelated.sessionId));
    assert.equal(login('ama', 'old-password'), null);
    assert.ok(login('ama', 'new-password'));
    assert.equal(login('kofi', 'new-password'), null);
    assert.ok(login('kofi', 'other-password'));
  });

  await t.test('legacy callers require current verification and new credentials survive a local restart', async () => {
    const changed = await request('/auth/password', 'POST', { currentPassword: 'new-password', password: 'final-password' });
    assert.equal(changed.status, 200);
    getDb().close(); initDb();
    assert.equal(login('ama', 'new-password'), null);
    const signedIn = login('ama', 'final-password');
    assert.equal(signedIn?.user.displayName, 'Ama Mensah');
    assert.equal(signedIn?.user.isAdmin, false);
    assert.ok(sessionUser(first.sessionId));
  });
});
