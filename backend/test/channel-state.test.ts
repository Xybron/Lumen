import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';
import { WebSocket as Client } from 'ws';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('the station hears every change of what is live, whoever made it', async t => {
  const directory = await testTempDir('lumen-channel-state-');
  const previous = process.env.LUMEN_DATA_DIR; process.env.LUMEN_DATA_DIR = directory;
  const { initDb } = await import('../src/db.js'); const db = initDb();
  const { login } = await import('../src/auth.js');
  const { attachWebSocket } = await import('../src/ws.js');
  let producing = true;
  const relay = attachWebSocket(() => producing), server = createServer();
  server.on('upgrade', (request, socket, head) => relay.wss.handleUpgrade(request, socket, head, ws => relay.wss.emit('connection', ws, request)));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
  const desktop = new Client(url, { headers: { Cookie: `lumen_session=${login('admin', 'admin')!.sessionId}` } }), screen = new Client(url);
  t.after(async () => {
    for (const socket of [desktop, screen]) socket.terminate(); for (const client of relay.wss.clients) client.terminate();
    await new Promise<void>(resolve => relay.wss.close(() => resolve())); await new Promise<void>(resolve => server.close(() => resolve())); db.close();
    if (previous === undefined) delete process.env.LUMEN_DATA_DIR; else process.env.LUMEN_DATA_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  });
  const shown: unknown[] = [];
  screen.on('message', bytes => { const message = JSON.parse(bytes.toString()); if (message.t === 'state') shown.push(message.payload.itemId); });
  await Promise.all([once(desktop, 'open'), once(screen, 'open')]);
  const heard: [string, unknown][] = [], errors: unknown[] = [], consoleError = console.error;
  console.error = (...values) => { errors.push(values); }; t.after(() => { console.error = consoleError; });
  const broken = relay.onChannelState!(() => { throw new Error('a listener failed'); });
  const stop = relay.onChannelState!((channel, payload) => { heard.push([channel, payload.itemId]); assert.equal(relay.getChannelSnapshot!(channel)?.itemId, payload.itemId, 'already the latest state'); });
  const until = async (count: number) => { for (let i = 0; i < 400 && heard.length < count; i++) await new Promise(resolve => setTimeout(resolve, 5)); assert.equal(heard.length, count); };

  desktop.send(JSON.stringify({ t: 'state', channel: 'notes', payload: { itemId: 'desktop' } })); await until(1);
  assert.equal(relay.injectRemote({ t: 'state', channel: 'notes', payload: { itemId: 'phone' } }), true);
  relay.publishListeningChannel!('notes', { itemId: 'speech', cue: {} });
  relay.setAuthoritativeChannel('scripture', { itemId: 'verse' });
  assert.deepEqual(heard, [['notes', 'desktop'], ['notes', 'phone'], ['notes', 'speech'], ['scripture', 'verse']]);

  screen.send(JSON.stringify({ t: 'state', channel: 'notes', payload: { itemId: 'not allowed' } }));
  desktop.send(JSON.stringify({ t: 'tick', channel: 'notes', payload: { elapsedMs: 5 } }));
  relay.injectRemote({ t: 'mobile-channel-state', channel: 'notes', payload: { itemId: 'copy' } });
  producing = false; assert.equal(relay.injectRemote({ t: 'state', channel: 'notes', payload: { itemId: 'blocked' } }), false, 'and whoever asked hears that it wasn’t shown'); producing = true;
  desktop.send(JSON.stringify({ t: 'state', channel: 'notes', payload: { itemId: 'last' } })); await until(5);
  assert.deepEqual(heard.at(-1), ['notes', 'last'], 'only accepted states are announced');

  broken(); stop(); relay.injectRemote({ t: 'state', channel: 'notes', payload: { itemId: 'after' } });
  for (let i = 0; i < 400 && shown.at(-1) !== 'after'; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(shown, ['desktop', 'phone', 'speech', 'verse', 'last', 'after'], 'a failing listener never keeps anything off the screens');
  assert.equal(heard.length, 5); assert.equal(errors.length, 5);

  // Phones, links and workflows are the operators' business. A screen without a sign-in doesn't even hear that something changed.
  const told: [string, string][] = [];
  for (const [who, socket] of [['desktop', desktop], ['screen', screen]] as const) socket.on('message', bytes => { const { t: type } = JSON.parse(bytes.toString()); if (['remote-links', 'workflow-state', 'library-updated'].includes(type)) told.push([who, type]); });
  screen.send(JSON.stringify({ t: 'remote-links' })); desktop.send(JSON.stringify({ t: 'remote-links' })); desktop.send(JSON.stringify({ t: 'workflow-state', payload: {} }));
  relay.injectRemote({ t: 'remote-links' }); relay.injectRemote({ t: 'workflow-state', payload: {} }); relay.injectRemote({ t: 'library-updated' });
  for (let i = 0; i < 400 && told.length < 4; i++) await new Promise(resolve => setTimeout(resolve, 5));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(told.sort(), [['desktop', 'library-updated'], ['desktop', 'remote-links'], ['desktop', 'workflow-state'], ['screen', 'library-updated']]);
});
