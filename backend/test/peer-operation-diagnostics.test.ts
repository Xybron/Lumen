import test from 'node:test';
import assert from 'node:assert/strict';
import { PeerOperationDiagnostics } from '../../frontend/src/lib/studio/peer-operation-diagnostics.js';

const peer = { peerId: 'audience', key: 'out:program' };
test('a blocking close remains timed after replacement while history stays bounded', () => {
  let now = 0;
  const diagnostics = new PeerOperationDiagnostics(3, () => now, () => 100_000 + now);
  const result = diagnostics.measure(peer, 'close-peer', () => {
    assert.equal(diagnostics.snapshot()[0].state, 'pending');
    now += 17_238;
    return 'closed';
  });
  assert.equal(result, 'closed');
  diagnostics.measure(peer, 'create-peer', () => {});
  assert.equal(diagnostics.snapshot()[0].elapsedMs, 17_238);
  assert.equal(diagnostics.snapshot()[0].startedAt, 100_000);
  diagnostics.measure(peer, 'create-offer', () => {});
  diagnostics.measure(peer, 'set-local-offer', () => {});
  assert.equal(diagnostics.snapshot().length, 3);
  assert.equal(diagnostics.snapshot()[0].sequence, 2);
  const detached = diagnostics.snapshot(); detached[0].state = 'failed';
  assert.equal(diagnostics.snapshot()[0].state, 'complete');
});

test('pending and rejected browser calls retain outcomes without replacing their results', async () => {
  let now = 0;
  const diagnostics = new PeerOperationDiagnostics(3, () => now);
  let resolve!: (value: number) => void;
  const pending = diagnostics.measureAsync(peer, 'set-remote-answer', () => new Promise<number>(done => { resolve = done; }));
  assert.equal(diagnostics.snapshot()[0].state, 'pending');
  now = 150; resolve(42);
  assert.equal(await pending, 42);
  assert.equal(diagnostics.snapshot()[0].elapsedMs, 150);
  const error = Error('Browser encoder rejected parameters');
  await assert.rejects(diagnostics.measureAsync(peer, 'set-encoding-parameters', async () => { throw error; }), value => value === error);
  assert.equal(diagnostics.snapshot()[1].state, 'failed');
});

test('routine stats do not erase startup evidence while slow or failed reads remain visible', async () => {
  let now = 0;
  const diagnostics = new PeerOperationDiagnostics(3, () => now);
  diagnostics.measure(peer, 'create-peer', () => {});
  for (let i = 0; i < 60; i++) await diagnostics.measureSlowAsync(peer, 'encoding-stats', async () => { now++; });
  assert.equal(diagnostics.snapshot().length, 1);
  await diagnostics.measureSlowAsync(peer, 'encoding-stats', async () => { now += 250; });
  await assert.rejects(diagnostics.measureSlowAsync(peer, 'encoding-stats', async () => { throw Error('Unavailable'); }));
  assert.deepEqual(diagnostics.snapshot().map(event => [event.operation, event.state, event.elapsedMs]), [
    ['create-peer', 'complete', 0], ['encoding-stats', 'complete', 250], ['encoding-stats', 'failed', 0],
  ]);
});
