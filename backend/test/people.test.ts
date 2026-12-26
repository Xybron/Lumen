import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import sharp from 'sharp';
import { testTempDir } from '../../scripts/test-temp.mjs';

const directory = await testTempDir('lumen-people-');
process.env.LUMEN_DATA_DIR = directory;
const { initDb, getDb } = await import('../src/db.js');
const { createUser, login, SESSION_COOKIE } = await import('../src/auth.js');
const { createPeopleRouter } = await import('../src/people-routes.js');
const { avatarSeed, keptPhoto, normalizePhoto, photoOf } = await import('../src/people.js');
const { createWorkspaceBrandRouter, WorkspaceBranding } = await import('../src/workspace-brand.js');
const { WorkspaceSettingsStore } = await import('../src/workspace-settings.js');
const { resolveStationWorkspace } = await import('../src/workspace.js');
initDb();

const plain = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } });
let heard = 0, fail = false;
const settings = new WorkspaceSettingsStore(directory, await resolveStationWorkspace(directory, {}));
const app = express();
app.use(express.json()); app.use('/api', createWorkspaceBrandRouter(new WorkspaceBranding(settings)));
app.use('/api', createPeopleRouter(async () => { heard++; if (fail) throw new Error('Disk full'); }));
app.use((_error: unknown, _req: Request, res: Response, _next: NextFunction) => { res.status(500).json({ error: 'It could not be saved.' }); });
const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
test.after(async () => { await new Promise(resolve => server.close(resolve)); getDb().close(); });
createUser('ama', 'Ama', 'old-password', false); createUser('kofi', 'Kofi', 'other-password', false);
const ama = login('ama', 'old-password')!, kofi = login('kofi', 'other-password')!;
const call = (route: string, session = '', init: RequestInit = {}) => fetch(base + route, { ...init, headers: { ...(session ? { Cookie: `${SESSION_COOKIE}=${session}` } : {}), ...init.headers } });
const send = (session: string, body: Buffer, type = 'image/png') => call('/api/settings/account/photo', session, { method: 'PUT', headers: { 'Content-Type': type }, body: new Uint8Array(body) });

test('a photo is kept small and without where it was taken, and everyone here sees it', async () => {
  const camera = await plain(800, 600, '#aa5533').composite([{ input: await plain(800, 80, '#ffffff').png().toBuffer(), top: 0, left: 0 }])
    .withExif({ IFD0: { Make: 'Camera' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '5/1 36/1 0/1' } }).jpeg().toBuffer();
  assert.ok(camera.includes('Camera'));
  const answer = await send(ama.sessionId, camera, 'image/jpeg'), { user } = await answer.json(); assert.equal(answer.status, 200); assert.equal(heard, 1);
  const { people } = await (await call('/api/people', kofi.sessionId)).json();
  assert.deepEqual(people.find((person: { id: string }) => person.id === ama.user.id).avatar, user.avatar);
  assert.equal(people.find((person: { id: string }) => person.id === kofi.user.id).avatar.photo, null);
  assert.ok(!JSON.stringify(people).includes('username'), 'nothing people sign in with');
  const photo = await call(user.avatar.photo, kofi.sessionId), image = Buffer.from(await photo.arrayBuffer()), { format, width, height, exif } = await sharp(image).metadata();
  assert.deepEqual([format, width, height, exif], ['webp', 320, 320, undefined]); assert.match(photo.headers.get('cache-control')!, /immutable/);
  assert.match((await call(user.avatar.photo.replace(/[^/]+$/, 'older'), kofi.sessionId)).headers.get('cache-control')!, /no-store/);
  for (const route of ['/api/people', user.avatar.photo]) assert.equal((await call(route)).status, 401, 'only for people who are signed in');
});
test('people change only their own photo, and a file that is no photo changes nothing', async () => {
  const before = photoOf(ama.user.id)!.version;
  assert.equal((await send('', await plain(10, 10, 'red').png().toBuffer())).status, 401);
  assert.equal((await send(ama.sessionId, Buffer.from('not a picture'))).status, 400);
  assert.equal((await send(ama.sessionId, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml')).status, 415);
  assert.equal((await send(ama.sessionId, Buffer.alloc(10_500_000, 1))).status, 500); // The app's own error handler says 413; see server.ts.
  assert.equal(photoOf(ama.user.id)!.version, before);
  await send(kofi.sessionId, await plain(500, 500, 'green').png().toBuffer()); assert.equal(photoOf(ama.user.id)!.version, before);
  const { user } = await (await call('/api/settings/account/photo', ama.sessionId, { method: 'DELETE' })).json();
  assert.deepEqual(user.avatar, { seed: avatarSeed('ama'), photo: null }); assert.equal(photoOf(ama.user.id), null); assert.ok(photoOf(kofi.user.id));
});
test('a change that could not be noted for the account is an error, not a crash', async () => {
  fail = true;
  try { assert.equal((await send(ama.sessionId, await plain(50, 50, 'blue').png().toBuffer())).status, 500); assert.equal((await call('/api/settings/account/photo', ama.sessionId, { method: 'DELETE' })).status, 500); } finally { fail = false; }
  assert.equal((await call('/api/people', ama.sessionId)).status, 200);
});
test('a photo from the account stays the very same picture, and a drawn one depends only on who it is', async () => {
  const photo = await normalizePhoto(await plain(900, 300, 'navy').png().toBuffer()); assert.equal(await keptPhoto(photo), photo);
  assert.equal((await sharp(await keptPhoto(await plain(320, 320, 'navy').png().toBuffer())).metadata()).format, 'webp'); await assert.rejects(keptPhoto(photo.subarray(0, 60)), /could not be opened/);
  assert.equal(avatarSeed(' Ama '), avatarSeed('ama')); assert.notEqual(avatarSeed('ama'), avatarSeed('kofi')); assert.ok(!avatarSeed('ama').includes('ama'));
});
test('the church’s name and logo are there before anyone signs in, and nothing else is', async () => {
  const read = async () => (await call('/api/workspace/brand')).json(); assert.deepEqual(await read(), { name: '', location: '', logo: null, tile: null });
  const logo = async (color: string) => `data:image/png;base64,${(await sharp({ create: { width: 300, height: 100, channels: 4, background: color } }).png().toBuffer()).toString('base64')}`;
  await settings.update({ revision: 0, name: 'Grace Community Church', location: 'Accra', logo: await logo('#12603c') });
  const brand = await read(); assert.deepEqual(Object.keys(brand).sort(), ['location', 'logo', 'name', 'tile']); assert.equal(brand.name, 'Grace Community Church'); assert.equal(brand.tile, '#12603c');
  const picture = await call(brand.logo); assert.equal(picture.headers.get('content-type'), 'image/png'); assert.match(picture.headers.get('cache-control')!, /immutable/);
  assert.equal((await sharp(Buffer.from(await picture.arrayBuffer())).metadata()).width, 300);
  await settings.update({ revision: 1, name: 'Grace Community Church', location: 'Accra', logo: await logo('#ffffff') });
  const next = await read(); assert.notEqual(next.logo, brand.logo, 'a new logo has a new address, so it shows at once'); assert.match((await call(brand.logo)).headers.get('cache-control')!, /no-store/);
  const phones = await new WorkspaceBranding(settings).forPhones(); assert.equal(phones.name, 'Grace Community Church'); assert.match(phones.logo!.image, /^data:image\/webp;base64,/);
  assert.equal((await sharp(Buffer.from(phones.logo!.image.split(',')[1], 'base64')).metadata()).width, 132); assert.ok(phones.logo!.image.length < 30_000);
  await settings.update({ revision: 2, name: 'Grace Community Church', location: 'Accra', logo: '' }); assert.equal((await read()).logo, null); assert.equal((await call(next.logo)).status, 404);
  await fs.writeFile(path.join(directory, 'workspace-settings.json'), '{broken'); assert.equal((await call('/api/workspace/brand')).status, 503);
});
