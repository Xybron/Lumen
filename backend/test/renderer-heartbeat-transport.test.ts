import assert from 'node:assert/strict';
import test from 'node:test';
import { StudioSignal } from '../../frontend/src/lib/studio/signal.js';
import { createRendererHeartbeat } from '../../frontend/src/lib/studio/renderer-heartbeat.js';

test('signaling heartbeats keep their cadence without HTTP and never queue behind backpressure', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1000 });
  const sockets: Socket[] = [];
  class Socket {
    static OPEN = 1;
    readyState = 1; bufferedAmount = 0;
    messages: unknown[] = [];
    onclose?: () => void;
    constructor() { sockets.push(this); }
    send(value: string) { this.messages.push(JSON.parse(value)); }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  const replacement = { WebSocket: Socket, location: { protocol: 'http:', host: '127.0.0.1:1234' }, window: { setTimeout } };
  const saved = new Map(Object.keys(replacement).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(replacement)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const signal = new StudioSignal(), status = { fps: 30, levels: {}, sources: {}, sourceErrors: {} };
  let fallbackRequests = 0;
  const heartbeat = createRendererHeartbeat({ now: Date.now, send: async () => {
    if (signal.sendHeartbeat(status)) return;
    fallbackRequests++;
  } });
  t.after(() => {
    heartbeat.stop(); signal.close();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  heartbeat.start();
  for (let i = 0; i < 4; i++) { t.mock.timers.tick(250); await Promise.resolve(); await Promise.resolve(); }
  assert.equal(fallbackRequests, 0, 'Connected liveness does not compete for HTTP media sockets');
  assert.deepEqual(sockets[0].messages, Array.from({ length: 4 }, () => ({ t: 'heartbeat', heartbeat: status })));
  sockets[0].bufferedAmount = 1;
  t.mock.timers.tick(250); await Promise.resolve(); await Promise.resolve();
  assert.equal(fallbackRequests, 1);
  assert.equal(sockets[0].messages.length, 4, 'A congested socket does not accumulate stale liveness reports');
  sockets[0].bufferedAmount = 0; sockets[0].readyState = 0;
  assert.equal(signal.sendHeartbeat(status), false, 'Connecting sockets cannot report success');
  sockets[0].readyState = 1;
  assert.equal(signal.sendHeartbeat(status), true, 'Recovery immediately sends the current measurement');
});
