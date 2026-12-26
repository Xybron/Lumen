import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { assertLocalPortAvailable } from '../../scripts/local-port.mjs';

test('occupied local ports fail without interrupting their existing service', async () => {
  let requests = 0;
  const server = http.createServer((_req, res) => { requests++; res.end('existing service still running'); });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    assert.equal(await (await fetch(origin)).text(), 'existing service still running');
    await assert.rejects(assertLocalPortAvailable(address.port, 'Studio'), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(`Studio port ${address.port} is already in use`));
      assert.match(error.message, /no running process was changed/);
      return true;
    });
    assert.equal(server.listening, true);
    assert.equal(await (await fetch(origin)).text(), 'existing service still running');
    assert.equal(requests, 2);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  await assertLocalPortAvailable(address.port, 'Studio');
});
