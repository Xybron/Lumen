import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('an operator upload that is cut off does not leave a partial file in the library', { timeout: 30_000 }, async t => {
  const dir = await testTempDir('lumen-upload-abort-'); process.env.LUMEN_DATA_DIR = dir;
  const { initDb, getDb } = await import('../src/db.js'); initDb();
  const { createUser, login } = await import('../src/auth.js'); createUser('upload-admin', 'Admin', 'test-password', true);
  const { router } = await import('../src/routes.js');
  const app = express(); app.use('/api', router);
  const server = await new Promise<ReturnType<typeof app.listen>>(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); });
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); getDb().close(); });
  const port = (server.address() as AddressInfo).port, folder = path.join(dir, 'media', 'backgrounds'), files = () => fs.readdir(folder).catch(() => [] as string[]);
  const socket = net.connect(port, '127.0.0.1');
  socket.write(`POST /api/media/backgrounds HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: lumen_session=${login('upload-admin', 'test-password')!.sessionId}\r\nContent-Type: multipart/form-data; boundary=x\r\nContent-Length: 900000\r\n\r\n--x\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n\x89PNG`, 'latin1');
  socket.write(Buffer.alloc(200_000, 1));
  while (!(await files()).length) await new Promise(resolve => setTimeout(resolve, 5));
  socket.destroy();
  const deadline = Date.now() + 5000;
  while ((await files()).length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(await files(), []);
});
