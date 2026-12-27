'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { FIRST, createSpaces, partitionOf, releaseActivation } = require('../app/spaces.cjs');

const secret = 'a'.repeat(64), deviceId = '11111111-1111-4111-8111-111111111111';
async function temporary(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-spaces-'));
  try { await run(directory, createSpaces(directory)); } finally { await fs.rm(directory, { recursive: true, force: true }); }
}
async function fill(spaces, id, email, lastSeen = 1, name = 'Church') {
  const folder = spaces.directoryOf(id);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'activation.json'), JSON.stringify({ deviceId, secret, email, lastSeen, complete: true }));
  await fs.writeFile(path.join(folder, 'workspace-settings.json'), JSON.stringify({ workspace: { name } }));
}

test('the station Lumen always had is the first space, in place and with its browser storage', () => temporary(async (directory, spaces) => {
  assert.equal(await spaces.current(), FIRST);
  assert.equal(spaces.directoryOf(FIRST), path.join(directory, 'station'));
  assert.equal(partitionOf(FIRST), 'persist:lumen-desktop');
  await fill(spaces, FIRST, 'media@church.test', 5, 'Grace');
  assert.deepEqual(await spaces.list(), [{ id: FIRST, email: 'media@church.test', avatar: '108148686a25be9fa04c4c2c', name: 'Grace', lastUsed: 5 }]);
  assert(!JSON.stringify(await spaces.list()).includes(secret));
}));

test('a new account gets its own folder and storage, and an unused one is taken again', () => temporary(async (directory, spaces) => {
  await fill(spaces, FIRST, 'media@church.test');
  const id = await spaces.fresh();
  assert.notEqual(id, FIRST); assert.equal(await spaces.fresh(), id);
  assert.equal(path.dirname(spaces.directoryOf(id)), path.join(directory, 'stations'));
  assert.notEqual(partitionOf(id), partitionOf(FIRST));
  await fill(spaces, id, 'other@church.test', 9);
  assert.notEqual(await spaces.fresh(), id);
  assert.deepEqual((await spaces.list()).filter(space => space.email).map(space => space.email), ['other@church.test', 'media@church.test']);
}));

test('the open space is remembered beside the port, and one that is gone is not opened', () => temporary(async (_directory, spaces) => {
  await fill(spaces, FIRST, 'media@church.test');
  const id = await spaces.fresh();
  await Promise.all([spaces.saveSettings({ port: 43117 }), spaces.saveSettings({ space: id, entry: 'signup' })]);
  assert.deepEqual(await spaces.settings(), { port: 43117, space: id, entry: 'signup' });
  assert.equal(await spaces.current(), id);
  await spaces.saveSettings({ entry: undefined }); assert.deepEqual(await spaces.settings(), { port: 43117, space: id });
  await fs.rm(spaces.directoryOf(id), { recursive: true });
  assert.equal(await spaces.current(), FIRST);
  // The first space can be removed as well. Then the last used one opens.
  const next = await spaces.fresh(); await fill(spaces, next, 'other@church.test');
  await fs.rm(spaces.directoryOf(FIRST), { recursive: true }); await spaces.saveSettings({ space: undefined });
  assert.equal(await spaces.current(), next);
}));

test('only known spaces can be named, and links are not followed', () => temporary(async (directory, spaces) => {
  for (const id of ['../station', '', 'station', null, `${deviceId}/..`]) assert.throws(() => spaces.directoryOf(id));
  await fs.mkdir(path.join(directory, 'elsewhere')); await fs.mkdir(path.join(directory, 'stations'));
  await fs.symlink(path.join(directory, 'elsewhere'), path.join(directory, 'stations', deviceId), 'junction');
  assert.equal(await spaces.exists(deviceId), false); assert.deepEqual(await spaces.list(), []);
  await fill(spaces, FIRST, 'media@church.test'); assert(await spaces.size(FIRST) > 100);
}));

test('removing an account frees its license first', () => temporary(async (_directory, spaces) => {
  await fill(spaces, FIRST, 'media@church.test');
  const folder = spaces.directoryOf(FIRST), service = { url: 'https://service.test', publishableKey: 'public' }, asked = [];
  const answer = (status, body) => async (url, init) => { asked.push([url, JSON.parse(init.body)]); return new Response(JSON.stringify(body), { status }); };
  await releaseActivation(folder, service, answer(200, { released: true }));
  assert.deepEqual(asked, [['https://service.test/functions/v1/lumen-distribution/release', { deviceId, secret }]]);
  await releaseActivation(folder, service, answer(403, { error: 'unknown' }));
  await assert.rejects(releaseActivation(folder, service, answer(503, {})), /try again/);
  await assert.rejects(releaseActivation(folder, service, answer(200, {})), /try again/);
  await assert.rejects(releaseActivation(folder, service, async () => { throw new Error('offline'); }), /internet/);
  await fs.rm(path.join(folder, 'activation.json')); await releaseActivation(folder, service, async () => assert.fail('Nothing to free.'));
}));
