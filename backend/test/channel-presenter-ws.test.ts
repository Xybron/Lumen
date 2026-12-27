import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket as Client } from 'ws';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('cue barrier echoes its nonce after caching and forwarding the preceding channel cue', async t => {
  const directory = await testTempDir('lumen-cue-barrier-');
  const previous = process.env.LUMEN_DATA_DIR; process.env.LUMEN_DATA_DIR = directory;
  const { initDb } = await import('../src/db.js'); const db = initDb();
  const { login } = await import('../src/auth.js');
  const { attachWebSocket } = await import('../src/ws.js');
  const relay = attachWebSocket(), server = createServer();
  server.on('upgrade', (request, socket, head) => relay.wss.handleUpgrade(request, socket, head, ws => relay.wss.emit('connection', ws, request)));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  const socket = new Client(`ws://127.0.0.1:${address.port}`, { headers: { Cookie: `lumen_session=${login('admin', 'admin')!.sessionId}` } });
  t.after(async () => {
    socket.terminate(); for (const client of relay.wss.clients) client.terminate();
    await new Promise<void>(resolve => relay.wss.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve())); db.close();
    if (previous === undefined) delete process.env.LUMEN_DATA_DIR; else process.env.LUMEN_DATA_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  });
  const pongs: Array<Record<string, unknown>> = [], forwarded: string[] = [];
  socket.on('message', bytes => { const message = JSON.parse(bytes.toString()); if (message.t === 'pong') pongs.push(message); });
  relay.onLocalMessage(message => { if (message.t === 'state') forwarded.push((message.payload as { itemId: string }).itemId); });
  await once(socket, 'open');
  // A signed-out operator window is not a projection; anything else without a user may be one.
  assert.equal(relay.hasOutputs!(), false);
  for (const [query, output] of [['?surface=operator', false], ['', true], ['?surface=output', true]] as const) {
    const guest = new Client(`ws://127.0.0.1:${address.port}/ws${query}`); await once(guest, 'open');
    assert.equal(relay.hasOutputs!(), output, query || 'unnamed'); guest.terminate();
    while (relay.wss.clients.size > 1) await new Promise(resolve => setTimeout(resolve, 5));
  }
  const waitFor = async (count: number) => {
    const deadline = Date.now() + 2000;
    while (pongs.length < count && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(pongs.length, count);
  };
  socket.send(JSON.stringify({ t: 'ping' })); await waitFor(1);
  assert.deepEqual(pongs[0], { t: 'pong' }, 'ordinary heartbeat has no cue nonce');
  const seen = '2026-01-01T00:00:00.000Z';
  db.prepare('UPDATE sessions SET last_seen = ?').run(seen);
  const changesBeforeCues = (db.prepare('SELECT total_changes() AS count').get() as { count: number }).count;
  for (const [index, itemId] of ['first-note', 'next-note'].entries()) {
    socket.send(JSON.stringify({ t: 'state', channel: 'notes', payload: { channelId: 'notes', itemId, index, listeningManual: true } }));
    socket.send(JSON.stringify({ t: 'ping', nonce: `cue-${index}` })); await waitFor(index + 2);
    assert.deepEqual(pongs[index + 1], { t: 'pong', nonce: `cue-${index}` });
    assert.equal(relay.getChannelSnapshot!('notes')?.itemId, itemId);
    assert.equal(forwarded.at(-1), itemId, 'cue was forwarded before its acknowledgement');
  }
  assert.equal((db.prepare('SELECT last_seen FROM sessions').get() as { last_seen: string }).last_seen, seen, 'Cue validation does not write session activity');
  assert.equal((db.prepare('SELECT total_changes() AS count').get() as { count: number }).count, changesBeforeCues, 'Live cue checks add no database writes');
  db.prepare('DELETE FROM sessions').run();
  socket.send(JSON.stringify({ t: 'state', channel: 'notes', payload: { itemId: 'revoked-session-cue' } }));
  socket.send(JSON.stringify({ t: 'ping', nonce: 'after-revocation' })); await waitFor(4);
  assert.equal(relay.getChannelSnapshot!('notes')?.itemId, 'next-note', 'An already-connected operator cannot publish after its session is revoked');
  assert.deepEqual(forwarded, ['first-note', 'next-note']);
});

test('client cue barrier ignores heartbeat pongs, resolves matching nonce, and rejects timeout or disconnect', async () => {
  const keys = ['WebSocket', 'window', 'location'] as const;
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  class FakeSocket {
    static OPEN = 1; static CONNECTING = 0;
    static last: FakeSocket;
    readyState = 0; sent: string[] = [];
    listeners = new Map<string, Array<(event?: unknown) => void>>();
    constructor() { FakeSocket.last = this; }
    addEventListener(type: string, fn: (event?: unknown) => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
    emit(type: string, event?: unknown) { for (const fn of this.listeners.get(type) ?? []) fn(event); }
    send(value: string) { this.sent.push(value); }
    close() { this.readyState = 3; this.emit('close'); }
  }
  // Timers belong only to this fixture. Suppress reconnect retries on teardown.
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const timer = (fn: () => void, ms: number) => { const id = setTimeout(fn, ms); timers.add(id); return id; };
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: FakeSocket });
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol: 'http:', host: 'localhost' } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener() {}, setTimeout: timer, setInterval: () => 0 } });
  try {
    const { startWs, flushWs } = await import('../../frontend/src/lib/ws.ts');
    startWs(); const socket = FakeSocket.last; socket.readyState = 1; socket.emit('open');
    let ready = false;
    const pending = flushWs(2000).then(() => { ready = true; });
    socket.emit('message', { data: JSON.stringify({ t: 'pong' }) });
    socket.emit('message', { data: JSON.stringify({ t: 'pong', nonce: 'wrong-cue' }) });
    await Promise.resolve(); assert.equal(ready, false);
    const { nonce } = JSON.parse(socket.sent.at(-1)!);
    socket.emit('message', { data: JSON.stringify({ t: 'pong', nonce }) });
    await pending; assert.equal(ready, true);
    await assert.rejects(flushWs(10), /did not confirm/);
    const closing = assert.rejects(flushWs(2000), /connection closed/);
    socket.close(); await closing;
    await assert.rejects(flushWs(2000), /disconnected/);
  } finally {
    for (const id of timers) clearTimeout(id);
    for (const key of keys) {
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  }
});
