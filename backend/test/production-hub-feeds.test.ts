import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { WebSocket } from 'ws';
import { ProductionHub } from '../src/production-hub.js';
import { initialProduction } from '../src/production-schema.js';
import { PROGRAM_MONITOR_OUTPUT_ID } from '../../shared/program-monitor.js';
import { rendererHeartbeatSchema } from '../src/renderer-heartbeat-schema.js';

class Socket extends EventEmitter {
  readyState = WebSocket.OPEN;
  messages: Record<string, unknown>[] = [];
  send(value: string) { this.messages.push(JSON.parse(value)); }
  ping() {}
  close() { if (this.readyState === WebSocket.CLOSED) return; this.readyState = WebSocket.CLOSED; this.emit('close'); }
  terminate() { this.close(); }
  frame(value: unknown) { this.emit('message', Buffer.from(JSON.stringify(value))); }
}

test('only the current authenticated renderer can report validated liveness over signaling', t => {
  const state = initialProduction();
  const status = { state: 'running' as const, fps: 30, levels: {}, sources: {}, sourceErrors: {}, recording: null };
  const hub = new ProductionHub(req => req.headers['x-engine'] === 'yes', () => state, () => status);
  t.after(() => hub.close());
  const received: unknown[] = [];
  hub.onEngineHeartbeat = input => { received.push(rendererHeartbeatSchema.parse(input)); };
  const engine = new Socket(), anonymous = new Socket(), output = new Socket();
  hub.wss.emit('connection', engine, { headers: { 'x-engine': 'yes' } });
  hub.wss.emit('connection', anonymous, { headers: {} });
  hub.attachOutputViewer(output as unknown as WebSocket, 'screen_main');
  const heartbeat = { fps: 30, levels: { master: .5 }, sources: { camera: 'ready' }, sourceErrors: {}, mediaSettledRevision: 12 };
  for (const socket of [anonymous, output]) socket.frame({ t: 'heartbeat', heartbeat });
  assert.deepEqual(received, [], 'Viewer and controller channels cannot keep a failed engine alive');
  for (const forged of [{ ...heartbeat, state: 'running' }, { ...heartbeat, recording: null }, { ...heartbeat, fps: -1 }, { ...heartbeat, levels: { master: 2 } }]) engine.frame({ t: 'heartbeat', heartbeat: forged });
  assert.deepEqual(received, [], 'Malformed measurements and production-control fields are rejected');
  engine.frame({ t: 'heartbeat', heartbeat });
  assert.deepEqual(received, [{ ...heartbeat, backgroundErrors: {} }]);
  engine.close();
  engine.frame({ t: 'heartbeat', heartbeat });
  assert.equal(received.length, 1, 'Late messages from a closed engine cannot refresh liveness');
});

test('meter fanout updates controllers but only engine or audio changes wake projector clients', t => {
  const state = initialProduction();
  const status = { state: 'running' as const, fps: 30, levels: { master: 0 }, sources: {}, sourceErrors: {}, recording: null };
  const hub = new ProductionHub(req => req.headers['x-engine'] === 'yes', () => state, () => status);
  t.after(() => hub.close());
  const connect = (engine = false) => {
    const socket = new Socket();
    hub.wss.emit('connection', socket, { headers: engine ? { 'x-engine': 'yes' } : {} });
    return socket;
  };
  const engine = connect(true), control = connect(), monitor = connect(), output = new Socket();
  monitor.frame({ t: 'watch', outputId: 'screen_main', monitorOnly: true });
  hub.attachOutputViewer(output as unknown as WebSocket, 'screen_main');
  hub.broadcast({ t: 'status', status });
  for (const socket of [engine, control, monitor, output]) socket.messages = [];
  for (let i = 0; i < 100; i++) {
    hub.broadcast({ t: 'status', status: { ...status, levels: { master: i / 100 } } });
  }
  assert.equal(control.messages.length, 100);
  assert.deepEqual([engine.messages.length, monitor.messages.length, output.messages.length], [0, 0, 0]);
  state.outputs[0].audioEnabled = true;
  hub.broadcast({ t: 'state', state }); hub.broadcast({ t: 'state', state });
  assert.deepEqual(output.messages, [{ t: 'output-status', outputId: 'screen_main', engineState: 'running', audioEnabled: true }]);
  hub.broadcast({ t: 'status', status: { ...status, state: 'offline' } });
  assert.equal(output.messages.at(-1)?.engineState, 'offline');
  assert.equal((monitor.messages.at(-1)?.status as typeof status).state, 'offline');
  state.outputs.shift();
  hub.broadcast({ t: 'state', state });
  assert.equal(output.readyState, WebSocket.CLOSED, 'An output removed from the document immediately revokes its scoped connection');
});

test('an output link never reaches the operator’s own feeds', t => {
  const hub = new ProductionHub(() => false, initialProduction, () => ({ state: 'running', fps: 30, levels: {}, sources: {}, sourceErrors: {}, recording: null })); t.after(() => hub.close());
  for (const outputId of [PROGRAM_MONITOR_OUTPUT_ID, 'preview', 'multiview', 'recording']) {
    const viewer = new Socket(); hub.attachOutputViewer(viewer as unknown as WebSocket, outputId);
    assert.deepEqual([viewer.readyState, viewer.messages], [WebSocket.CLOSED, []], outputId);
  }
});
