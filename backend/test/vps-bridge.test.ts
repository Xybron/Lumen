import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { acceptRemoteFrame, startVpsBridge, vpsUrlAllowed } from '../src/vps-bridge.js';
import type { RelayHandle } from '../src/ws.js';

test('the VPS bridge refuses unencrypted addresses, except a relay on this computer', t => {
  for (const url of ['wss://vps.example.com/station', 'ws://127.0.0.1:9000', 'ws://localhost:9000/x', 'ws://[::1]:9000']) assert.equal(vpsUrlAllowed(url), true, url);
  for (const url of ['ws://vps.example.com/station', 'ws://192.168.1.9', 'ws://localhost.example.com', 'ws://127.0.0.1.example.com', 'http://127.0.0.1', 'vps.example.com', '']) assert.equal(vpsUrlAllowed(url), false, url);
  const saved = process.env.LUMEN_VPS_URL; t.after(() => { if (saved === undefined) delete process.env.LUMEN_VPS_URL; else process.env.LUMEN_VPS_URL = saved; });
  process.env.LUMEN_VPS_URL = 'ws://vps.invalid/station';
  const warnings: string[] = []; t.mock.method(console, 'warn', (text: string) => { warnings.push(text); });
  startVpsBridge({ onLocalMessage() { throw new Error('Must not connect'); } } as unknown as RelayHandle);
  assert.match(warnings.join(), /must start with wss/);
});

test('remote clients can drive an ordinary channel and nothing else', () => {
  const states: Record<string, Record<string, unknown>> = { slides: { channelId: 'slides', index: 1 }, scripture: { channelId: 'scripture', cue: null } };
  const accept = (frame: unknown) => acceptRemoteFrame({ getChannelSnapshot: id => states[id] ?? null }, JSON.stringify(frame));
  const payload = { channelId: 'slides', playlistId: 'p', index: 2, mode: 'manual', playing: false, blanked: false, startedAt: null, durationMs: 0 };
  assert.deepEqual(accept({ t: 'state', channel: 'slides', payload }), { t: 'state', channel: 'slides', payload });
  assert.deepEqual(accept({ t: 'tick', channel: 'slides', elapsedMs: 10, remainingMs: 90, extra: 'dropped' }), { t: 'tick', channel: 'slides', elapsedMs: 10, remainingMs: 90 });
  assert.deepEqual(accept({ t: 'cmd', channel: 'slides', cmd: 'jump', index: 3 }), { t: 'cmd', channel: 'slides', cmd: 'jump', index: 3 });
  for (const t of ['program', 'presence', 'agents', 'mediastatus', 'mobile-channel-state', 'remote-links', 'timer-state', 'worship-state', 'library-updated', 'data-cleared', 'content-updated', 'music', 'config', 'media-added', 'rtc-offer']) assert.equal(accept({ t, channel: 'slides', payload }), null, t);
  for (const frame of [null, [], 'state', { t: 'state', payload }, { t: 'state', channel: '__global__', payload: { ...payload, channelId: '__global__' } }, { t: 'state', channel: 'slides', payload: { ...payload, cue: { body: 'Injected' } } }, { t: 'state', channel: 'slides', payload: { ...payload, channelId: 'other' } }, { t: 'cmd', channel: 'slides', cmd: 'shutdown' }, { t: 'tick', channel: 'slides', elapsedMs: 'x', remainingMs: 1 }]) assert.equal(accept(frame), null, JSON.stringify(frame));
  assert.equal(accept({ t: 'cmd', channel: 'scripture', cmd: 'next' }), null, 'Only the station drives Scripture and Lyrics.');
  assert.equal(accept({ t: 'state', channel: 'scripture', payload: { ...payload, channelId: 'scripture' } }), null);
  assert.equal(acceptRemoteFrame({}, '{bad'), null);
});

test('a live bridge injects only accepted frames and closes on an oversized one', async t => {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 }); await new Promise<void>(resolve => wss.once('listening', resolve));
  const saved = process.env.LUMEN_VPS_URL; process.env.LUMEN_VPS_URL = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
  t.after(() => { if (saved === undefined) delete process.env.LUMEN_VPS_URL; else process.env.LUMEN_VPS_URL = saved; });
  const injected: unknown[] = [], connected = new Promise<import('ws').WebSocket>(resolve => wss.once('connection', resolve));
  const stop = startVpsBridge({ injectRemote: message => { injected.push(message); }, onLocalMessage: () => () => {}, getChannelSnapshot: () => null } as Partial<RelayHandle> as RelayHandle);
  const remote = await connected; remote.on('error', () => {});
  remote.send(JSON.stringify({ t: 'program', payload: { live: 'hijacked' } }));
  remote.send(JSON.stringify({ t: 'cmd', channel: 'slides', cmd: 'next' }));
  const code = new Promise<number>(resolve => remote.once('close', resolve));
  remote.send(JSON.stringify({ t: 'cmd', channel: 'slides', cmd: 'next', padding: 'x'.repeat(300 * 1024) }));
  assert.equal(await code, 1009);
  assert.deepEqual(injected, [{ t: 'cmd', channel: 'slides', cmd: 'next' }]);
  stop(); for (const client of wss.clients) client.terminate(); await new Promise<void>(resolve => wss.close(() => resolve()));
});
