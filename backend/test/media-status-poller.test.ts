import test from 'node:test';
import assert from 'node:assert/strict';
import { startMediaStatusPoller, type SidecarStatus } from '../src/media-engine.js';
import type { RelayHandle } from '../src/ws.js';

test('unreachable sidecar polls do not overlap; shutdown discards late replies', async () => {
  let calls = 0, release!: (value: SidecarStatus) => void;
  const messages: unknown[] = [];
  const stop = startMediaStatusPoller({ injectRemote: (value: unknown) => messages.push(value) } as RelayHandle, {
    intervalMs: 5,
    status: () => { calls++; return new Promise(resolve => { release = resolve; }); },
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.equal(calls, 1);
    stop(); release({ egress: [], ingest: [], programSourceUrl: null });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(calls, 1); assert.deepEqual(messages, []);
  } finally { stop(); }
});

test('a failed sidecar poll recovers without rejecting the background timer', async () => {
  let calls = 0;
  const messages: unknown[] = [];
  const stop = startMediaStatusPoller({ injectRemote: (value: unknown) => messages.push(value) } as RelayHandle, {
    intervalMs: 5,
    status: async () => { if (++calls === 1) throw new Error('Network down'); return { egress: [], ingest: [], programSourceUrl: null }; },
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.ok(calls >= 2); assert.ok(messages.length >= 1);
  } finally { stop(); }
});
