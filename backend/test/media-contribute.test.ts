import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('Contributed uploads are checked before they are stored and stay private until approved', { timeout: 60_000 }, async t => {
  const dir = await testTempDir('lumen-contribute-');
  process.env.LUMEN_DATA_DIR = dir; delete process.env.LUMEN_DISTRIBUTION;
  const { default: sharp } = await import('sharp');
  const { initDb, getDb } = await import('../src/db.js'); initDb();
  const { createUser, login, setGrant } = await import('../src/auth.js');
  const { createMediaRouter } = await import('../src/media-routes.js');
  const incoming = path.join(dir, 'media', 'incoming'), thumbnails = path.join(dir, 'media', 'thumbnails');
  await fs.mkdir(incoming, { recursive: true });
  const announced: unknown[] = [], relay = { injectRemote: (frame: unknown) => announced.push(frame) } as unknown as Parameters<typeof createMediaRouter>[0];
  const app = express(), open = { perMinute: 1000, freeBytes: 0 };
  app.use('/api', createMediaRouter(relay, open));
  app.use('/slow', createMediaRouter(relay, { ...open, perMinute: 2 }));
  app.use('/few', createMediaRouter(relay, { ...open, pending: 0 }));
  app.use('/full', createMediaRouter(relay, { ...open, bytes: 10 }));
  app.use('/disk', createMediaRouter(relay, { ...open, freeBytes: Number.MAX_SAFE_INTEGER }));
  app.use((error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(500).json({ error: error.message }); });
  const server = await new Promise<ReturnType<typeof app.listen>>(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); });
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); getDb().close(); });
  const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
  createUser('admin-user', 'Admin', 'test-password', true); createUser('looker', 'Looker', 'test-password');
  const viewer = createUser('viewer-user', 'Viewer', 'test-password')!; setGrant(viewer.id, '*', 'viewer');
  const author = createUser('author-user', 'Author', 'test-password')!; setGrant(author.id, '*', 'author');
  const as = (name: string) => ({ Cookie: `lumen_session=${login(name, 'test-password')!.sessionId}` });
  const png = await sharp({ create: { width: 640, height: 360, channels: 3, background: 'red' } }).png().toBuffer();
  const send = (bytes: Uint8Array, name: string, kind = 'backgrounds', prefix = '/api') => {
    const form = new FormData(); form.append('file', new Blob([bytes], { type: 'image/png' }), name); form.append('targetKind', kind); form.append('contributor', 'Ann');
    return fetch(`${base}${prefix}/contribute`, { method: 'POST', body: form });
  };
  const files = (folder: string) => fs.readdir(folder).catch(() => [] as string[]);
  const pending = async () => (await (await fetch(`${base}/api/staging`, { headers: as('admin-user') })).json()).pending as Array<{ id: string; thumbnail: string; rawUrl: string }>;

  await t.test('the installed app does not have the upload address at all', async () => {
    process.env.LUMEN_DISTRIBUTION = '1';
    try { assert.equal((await send(png, 'a.png')).status, 404); } finally { delete process.env.LUMEN_DISTRIBUTION; }
    assert.deepEqual(await files(incoming), []);
  });

  await t.test('a malformed form gets an answer and the station keeps running', async () => {
    for (const name of ['targetKind[a]', 'targetKind[toString]', 'targetKind[]']) {
      const form = new FormData(); form.append(name, 'x');
      assert.equal((await fetch(`${base}/api/contribute`, { method: 'POST', body: form })).status, 400);
    }
    assert.equal((await fetch(`${base}/api/contribute`, { method: 'POST', body: 'x' })).status, 400);
  });

  await t.test('rate, waiting count, total size and free space are checked before anything is stored', async () => {
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await send(Buffer.from('not media'), 'a.png', 'backgrounds', '/slow')).status);
    assert.deepEqual(statuses, [415, 415, 429]);
    assert.equal((await send(png, 'a.png', 'backgrounds', '/few')).status, 429);
    assert.equal((await send(png, 'a.png', 'backgrounds', '/full')).status, 507);
    assert.equal((await send(png, 'a.png', 'backgrounds', '/disk')).status, 507);
    assert.deepEqual(await files(incoming), []);
  });

  await t.test('the contents must match the name', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'), playlist = Buffer.from('#EXTM3U\n#EXTINF:1,\nfile:///etc/hosts\n');
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(40)]);
    for (const [bytes, name, kind] of [[svg, 'pic.png', 'backgrounds'], [playlist, 'clip.mp4', 'backgrounds'], [heic, 'photo.jpg', 'backgrounds'], [heic, 'photo.mp4', 'backgrounds'], [png, 'song.mp3', 'music'], [png, 'pic.png', 'music'], [png, 'pic.png', 'thumbnails'], [png, 'page.html', 'backgrounds']] as const)
      assert.equal((await send(bytes, name, kind)).status, 415, name);
    assert.deepEqual(await files(incoming), []); assert.equal(announced.length, 0);
  });

  await t.test('the thumbnail is private, and moves with an approval', async () => {
    const sent = await send(png, 'my..photo.png'); assert.equal(sent.status, 200);
    const { id, status } = await sent.json(); assert.equal(status, 'pending'); assert.deepEqual(announced, [{ t: 'media-added', kind: 'backgrounds', pendingId: id, contributor: 'Ann' }]);
    assert.deepEqual(await files(thumbnails), [], 'no public thumbnail before approval'); assert.equal((await files(incoming)).length, 2);
    const [item] = await pending();
    assert.equal((await fetch(base + item.thumbnail)).status, 401);
    const thumb = await fetch(base + item.thumbnail, { headers: as('admin-user') });
    assert.equal(thumb.status, 200); assert.equal(thumb.headers.get('content-type'), 'image/jpeg'); assert.equal(thumb.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await fetch(base + item.rawUrl, { headers: as('admin-user') })).status, 200);
    for (const action of ['approve', 'reject']) for (const name of ['viewer-user', 'looker'])
      assert.equal((await fetch(`${base}/api/staging/${id}/${action}`, { method: 'POST', headers: as(name) })).status, 403);
    const decisions = await Promise.all(['approve', 'approve'].map(action => fetch(`${base}/api/staging/${id}/${action}`, { method: 'POST', headers: as('author-user') })));
    assert.deepEqual(decisions.map(value => value.status).sort(), [200, 409]);
    const approved = await decisions.find(value => value.status === 200)!.json();
    for (const file of [approved.path, approved.thumbnail]) assert.ok((await fs.stat(path.join(dir, file))).size > 0);
    assert.deepEqual(await files(incoming), []);
    const { listMediaLibrary } = await import('../src/media-library.js');
    assert.equal((await listMediaLibrary('backgrounds'))[0].thumbnail, approved.thumbnail, 'the library shows the same thumbnail');
  });

  await t.test('rejecting deletes the file and its thumbnail', async () => {
    const before = await files(thumbnails), { id } = await (await send(png, 'no.png')).json();
    assert.equal((await fetch(`${base}/api/staging/${id}/reject`, { method: 'POST', headers: as('author-user') })).status, 200);
    assert.deepEqual(await files(incoming), []); assert.deepEqual(await files(thumbnails), before);
    assert.equal((await fetch(`${base}/api/staging/${id}/raw`, { headers: as('admin-user') })).status, 404);
  });

  await t.test('an upload that is cut off leaves nothing behind', async () => {
    for (let i = 0; i < 3; i++) {
      const socket = net.connect(port, '127.0.0.1');
      socket.write(`POST /api/contribute HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: multipart/form-data; boundary=x\r\nContent-Length: 900000\r\n\r\n--x\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`);
      socket.write(Buffer.alloc(200_000, 1));
      while (!(await files(incoming)).length) await new Promise(resolve => setTimeout(resolve, 5));
      socket.destroy();
      const deadline = Date.now() + 5000;
      while ((await files(incoming)).length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
      assert.deepEqual(await files(incoming), []);
    }
  });

  await t.test('startup removes only old unfinished uploads without a staging row', async () => {
    const { sweepStaleIncoming } = await import('../src/media-staging.js');
    const { id } = await (await send(png, 'waiting.png')).json(), waiting = await files(incoming);
    const orphan = '1700000000000-abcdef-cut.mp4', fresh = '1700000000001-abcdef-now.mp4', other = 'operators-own.mp4', old = new Date(Date.now() - 25 * 3600_000);
    for (const name of [orphan, fresh, other]) await fs.writeFile(path.join(incoming, name), 'x');
    await fs.writeFile(path.join(thumbnails, orphan), 'x'); await fs.mkdir(path.join(incoming, '1700000000002-abcdef-folder'));
    for (const file of [...waiting, orphan, other].map(name => path.join(incoming, name)).concat(path.join(thumbnails, orphan))) await fs.utimes(file, old, old);
    assert.equal(await sweepStaleIncoming(), 1);
    assert.deepEqual((await files(incoming)).sort(), [...waiting, fresh, other, '1700000000002-abcdef-folder'].sort());
    assert.ok(await fs.stat(path.join(thumbnails, orphan)));
    assert.ok((await pending()).some(item => item.id === id));
  });
});
