import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { testTempDir } from '../../scripts/test-temp.mjs';

// Set the isolated station before importing anything that resolves DATA_DIR.
const directory = await testTempDir('lumen-settings-test-');
process.env.LUMEN_DATA_DIR = directory;
const { WorkspaceSettingsStore, createWorkspaceSettingsRouter, workspaceSettings } = await import('../src/workspace-settings.js');
const { resolveStationWorkspace } = await import('../src/workspace.js');
const { initDb } = await import('../src/db.js');
const { createUser, login, SESSION_COOKIE } = await import('../src/auth.js');
const db = initDb();
after(async () => { db.close(); await fs.rm(directory, { recursive: true, force: true }); });

async function fixture() {
  const folder = await fs.mkdtemp(path.join(directory, 'station-'));
  const workspace = await resolveStationWorkspace(folder, {});
  const identity = await fs.readFile(path.join(folder, 'workspace.json'));
  const originals = new Map([
    ['content.json', '{"notes":"existing notes remain here"}'],
    ['production.json', '{"scene":"current service","volume":0.8}'],
  ]);
  for (const [filename, contents] of originals) await fs.writeFile(path.join(folder, filename), contents);
  return { folder, workspace, store: new WorkspaceSettingsStore(folder, workspace), async unchanged() {
    assert.deepEqual(await fs.readFile(path.join(folder, 'workspace.json')), identity);
    for (const [filename, contents] of originals) assert.equal(await fs.readFile(path.join(folder, filename), 'utf8'), contents);
  } };
}

test('a station folder has one store, also through a link, so every part of Lumen hears of a change', async () => {
  const f = await fixture(), link = `${f.folder}-link`, heard: string[] = [];
  await fs.symlink(f.folder, link, 'junction');
  const store = workspaceSettings(f.folder, f.workspace), linked = workspaceSettings(link, f.workspace);
  linked.subscribe(({ workspace }) => { heard.push(workspace.name); });
  await store.update({ revision: 0, name: 'Grace Chapel', location: '' });
  assert.deepEqual(heard, ['Grace Chapel']); assert.equal(linked, store); assert.notEqual(workspaceSettings(directory, f.workspace), store);
});

test('first local read persists one truthful workspace license, independent of operator accounts', async () => {
  const f = await fixture(), first = await f.store.read();
  assert.equal(first.workspace.id, f.workspace.id);
  assert.equal(first.workspace.name, 'Church workspace');
  assert.equal(first.workspace.revision, 0);
  assert.deepEqual(first.license, { workspaceId: f.workspace.id, scope: 'church-workspace', status: 'not-activated', activationAvailable: false });
  const files = await fs.readdir(f.folder);
  assert.equal(files.filter(file => file === 'workspace-settings.json').length, 1);
  assert.equal((await fs.stat(path.join(f.folder, 'workspace-settings.json'))).mode & 0o777, 0o600);
  assert.deepEqual(await new WorkspaceSettingsStore(f.folder, f.workspace).read(), first);
  await f.unchanged();
});

test('profile edits survive an offline restart without changing identity, license or production data', async () => {
  const f = await fixture(), initial = await f.store.read();
  const saved = await f.store.update({ revision: 0, name: '  Grace Church  ', location: '  Accra  ' });
  assert.equal(saved.workspace.name, 'Grace Church'); assert.equal(saved.workspace.location, 'Accra');
  assert.equal(saved.workspace.revision, 1); assert.deepEqual(saved.license, initial.license);
  assert.deepEqual(await new WorkspaceSettingsStore(f.folder, f.workspace).read(), saved);
  await f.unchanged();
});

test('simultaneous saves do not silently overwrite another administrator’s revision', async () => {
  const f = await fixture(); await f.store.read();
  const results = await Promise.allSettled([
    f.store.update({ revision: 0, name: 'First church', location: '' }),
    f.store.update({ revision: 0, name: 'Second church', location: '' }),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const conflict = results.find(result => result.status === 'rejected');
  assert.equal(conflict?.status === 'rejected' && conflict.reason.status, 409);
  assert.equal((await f.store.read()).workspace.name, 'First church');
  assert.equal((await fs.readdir(f.folder)).some(file => file.endsWith('.tmp')), false);
});

test('what the church’s account says is applied to whatever is here by then', async () => {
  const f = await fixture();
  const [saved, taken] = await Promise.all([f.store.update({ revision: 0, name: 'Grace Chapel', location: 'Tema' }), f.store.adopt(here => ({ location: `${here.location}, Ghana` }))]);
  assert.equal(saved.workspace.location, 'Tema'); assert.deepEqual([taken.workspace.name, taken.workspace.location, taken.workspace.revision], ['Grace Chapel', 'Tema, Ghana', 2]);
  assert.deepEqual(await f.store.adopt(() => null), taken, 'nothing new, nothing written');
  await assert.rejects(f.store.adopt(() => ({ name: '' })), { status: 400 }); await assert.rejects(f.store.update(null), { status: 400 });
  assert.deepEqual(await f.store.read(), taken); await f.unchanged();
});

test('invalid edits and attempts to alter identity or license leave the previous file intact', async () => {
  const f = await fixture(); await f.store.read();
  const before = await fs.readFile(path.join(f.folder, 'workspace-settings.json'));
  for (const invalid of [
    { revision: 0, name: '', location: '' }, { revision: 0, name: 'x'.repeat(81), location: '' },
    { revision: 0, name: 'Church', location: 'x'.repeat(121) }, { revision: 0, name: 'Church\u0000Name', location: '' },
    { revision: 0, name: 'Church', location: '', workspaceId: 'another-church' },
    { revision: 0, name: 'Church', location: '', license: { status: 'active' } },
    { revision: -1, name: 'Church', location: '' }, { revision: '0', name: 'Church', location: '' },
  ]) await assert.rejects(f.store.update(invalid), error => (error as { status: number }).status === 400);
  assert.deepEqual(await fs.readFile(path.join(f.folder, 'workspace-settings.json')), before);
  await f.unchanged();
});

test('corrupt, foreign and unsafe settings are preserved instead of silently reset', async () => {
  const f = await fixture(), other = await fixture(), filename = path.join(f.folder, 'workspace-settings.json');
  await f.store.read(); const original = await fs.readFile(filename, 'utf8');
  const foreign = JSON.parse(original); foreign.license.workspaceId = other.workspace.id;
  for (const bytes of ['{invalid', 'x'.repeat(8193), JSON.stringify(foreign)]) {
    await fs.writeFile(filename, bytes, { mode: 0o600 });
    await assert.rejects(f.store.read(), /could not be read safely/);
    await assert.rejects(f.store.update({ revision: 0, name: 'Replacement', location: '' }), /could not be read safely/);
    assert.equal(await fs.readFile(filename, 'utf8'), bytes);
  }
  await fs.unlink(filename);
  const protectedFile = path.join(f.folder, 'protected.json'); await fs.writeFile(protectedFile, original, { mode: 0o600 });
  await fs.symlink(protectedFile, filename);
  await assert.rejects(f.store.read(), /could not be read safely/);
  assert.equal((await fs.lstat(filename)).isSymbolicLink(), true);
  assert.equal(await fs.readFile(protectedFile, 'utf8'), original);
  await f.unchanged();
});

test('settings API requires local identity and admin writes; multiple operators share the same workspace license', async () => {
  const f = await fixture(), app = express();
  app.use(express.json()); app.use('/api', createWorkspaceSettingsRouter(f.folder, f.workspace));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/settings/workspace`;
  createUser('operator-settings-test', 'Operator', 'temporary-test-password');
  const cookie = (username: string, password: string) => `${SESSION_COOKIE}=${login(username, password)!.sessionId}`;
  const admin = cookie('admin', 'admin'), operator = cookie('operator-settings-test', 'temporary-test-password');
  try {
    assert.equal((await fetch(url)).status, 401);
    await assert.rejects(fs.access(path.join(f.folder, 'workspace-settings.json')), { code: 'ENOENT' });
    const denied = await fetch(url, { method: 'PATCH', headers: { Cookie: operator, 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: 0, name: 'Unauthorized', location: '' }) });
    assert.equal(denied.status, 403);
    const adminResponse = await fetch(url, { headers: { Cookie: admin } }), first = await adminResponse.json();
    assert.match(adminResponse.headers.get('cache-control')!, /no-store/);
    const second = await (await fetch(url, { headers: { Cookie: operator } })).json();
    assert.deepEqual(first.license, second.license);
    assert.equal(first.access.canManageWorkspace, true); assert.equal(second.access.canManageWorkspace, false);
    const saved = await fetch(url, { method: 'PATCH', headers: { Cookie: admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: 0, name: 'Saved church', location: 'Accra' }) });
    assert.equal(saved.status, 200); assert.equal((await saved.json()).workspace.name, 'Saved church');
    const stale = await fetch(url, { method: 'PATCH', headers: { Cookie: admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: 0, name: 'Lost update', location: '' }) });
    assert.equal(stale.status, 409);
    await f.unchanged();
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('church logo is normalized, retained by older clients, and removable without changing other settings',async()=>{
  const sharp=(await import('sharp')).default,f=await fixture();await f.store.read();
  const data=await sharp({create:{width:600,height:200,channels:4,background:'#80a078'}}).png().toBuffer();
  const saved=await f.store.update({revision:0,name:'Grace Church',location:'Accra',logo:`data:image/png;base64,${data.toString('base64')}`});
  const logo=saved.workspace.logo!;assert(logo.startsWith('data:image/png;base64,'));
  const meta=await sharp(Buffer.from(logo.split(',')[1],'base64')).metadata();assert.equal(meta.width,384);assert.equal(meta.height,128);
  const retained=await f.store.update({revision:1,name:'Grace Church',location:'Ghana'});assert.equal(retained.workspace.logo,logo);
  await assert.rejects(f.store.update({revision:2,name:'Grace Church',location:'Ghana',logo:'data:image/png;base64,YmFk'}),/valid image/);
  await assert.rejects(f.store.update({revision:2,name:'Grace Church',location:'Ghana',logo:'https://example.com/logo.png'}));
  const cleared=await f.store.update({revision:2,name:'Grace Church',location:'Ghana',logo:''});assert.equal(cleared.workspace.logo,'');await f.unchanged();
});
