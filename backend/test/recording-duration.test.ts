import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RecordingStore } from '../src/production-recordings.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// The engine reports a recording's length in fractional milliseconds. Clip
// projects need whole ones, or a new project from that sermon cannot be saved.
test('recording lengths load as whole milliseconds', async () => {
  const dir = await testTempDir('lumen-recording-duration-');
  try {
    const id = 'rec_fractional';
    await fs.mkdir(path.join(dir, id), { recursive: true });
    await fs.writeFile(path.join(dir, id, 'recording.json'), JSON.stringify({
      id, name: 'Service', createdAt: new Date().toISOString(), status: 'complete', durationMs: 2348803.0999999996, bytes: 10, nextChunk: 1, mimeType: 'video/webm',
    }));
    const recordings = new RecordingStore(dir, () => {}); await recordings.init();
    const loaded = recordings.list().find(item => item.id === id);
    assert.ok(loaded, 'the saved recording loads');
    assert.equal(loaded.durationMs, 2348803);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
