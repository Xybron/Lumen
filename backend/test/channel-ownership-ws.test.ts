import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket as Client } from 'ws';
import { testTempDir } from '../../scripts/test-temp.mjs';

// A channel owner persisted by an earlier session or account (kept across
// reinstalls) must not lock out the operator who is actually at the station.
test('persisted owners who are gone or offline do not block a claim; an online owner still does', async t => {
  const directory = await testTempDir('lumen-ownership-');
  const previous = process.env.LUMEN_DATA_DIR; process.env.LUMEN_DATA_DIR = directory;
  const { initDb } = await import('../src/db.js'); const db = initDb();
  const { login, createUser } = await import('../src/auth.js');
  const { loadOwners, saveOwner } = await import('../src/presence.js');
  const other = createUser('other', 'Other operator', 'other-password', true)!;
  saveOwner('scripture', 'usr_from_old_install');
  saveOwner('lyrics', other.id);
  assert.deepEqual(loadOwners(), { lyrics: other.id }, 'an owner whose account no longer exists is ignored');

  const { attachWebSocket } = await import('../src/ws.js');
  const relay = attachWebSocket(), server = createServer();
  server.on('upgrade', (request, socket, head) => relay.wss.handleUpgrade(request, socket, head, ws => relay.wss.emit('connection', ws, request)));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  const sockets: Client[] = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await new Promise<void>(resolve => relay.wss.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve())); db.close();
    if (previous === undefined) delete process.env.LUMEN_DATA_DIR; else process.env.LUMEN_DATA_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  });

  const connect = async (username: string, password: string) => {
    const session = login(username, password)!;
    const socket = new Client(`ws://127.0.0.1:${address.port}`, { headers: { Cookie: `lumen_session=${session.sessionId}` } });
    sockets.push(socket);
    const owners: Array<Record<string, string>> = [];
    socket.on('message', bytes => { const message = JSON.parse(bytes.toString()); if (message.t === 'presence') owners.push(message.owners); });
    await once(socket, 'open');
    return { userId: session.user.id, socket, latest: () => owners.at(-1) ?? {} };
  };
  const settle = async (check: () => boolean) => {
    const deadline = Date.now() + 2000;
    while (!check() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
    assert(check());
  };

  const admin = await connect('admin', 'admin');
  await settle(() => admin.latest().lyrics === other.id);
  assert.equal(admin.latest().scripture, undefined);

  admin.socket.send(JSON.stringify({ t: 'claim', channel: 'lyrics' }));
  await settle(() => admin.latest().lyrics === admin.userId);
  assert.equal(loadOwners().lyrics, admin.userId, 'the claim is persisted for the REST ownership checks');

  const rival = await connect('other', 'other-password');
  rival.socket.send(JSON.stringify({ t: 'claim', channel: 'lyrics' }));
  rival.socket.send(JSON.stringify({ t: 'claim', channel: 'scripture' }));
  await settle(() => rival.latest().scripture === rival.userId);
  assert.equal(rival.latest().lyrics, admin.userId, 'an online owner keeps the channel against a plain claim');

  rival.socket.send(JSON.stringify({ t: 'takeover', channel: 'lyrics' }));
  await settle(() => rival.latest().lyrics === rival.userId);
});
