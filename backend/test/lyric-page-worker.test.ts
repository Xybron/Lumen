import assert from 'node:assert/strict';
import test from 'node:test';
import { readLyricPageContent } from '../src/lyric-page-worker.js';

test('reads an ordinary lyrics page in its worker', async () => {
  const html = Buffer.from('<meta charset="utf-8"><title>Song | Site</title><div data-lyrics-container="true">One<br>Two<br>Ɔdɔ yɛ</div>');
  assert.deepEqual(await readLyricPageContent(html), { lines: ['One', 'Two', 'Ɔdɔ yɛ'], metadata: ['Song | Site'] });
});

test('a hostile page is stopped while the station keeps answering', async () => {
  const wide = Buffer.from(`<body>${'<p>a</p>'.repeat(200_000)}`), deep = Buffer.from(`<body>${'<div>'.repeat(16_000)}x`);
  let ticks = 0, longest = 0, last = performance.now();
  const timer = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; ticks++; }, 20);
  try {
    const results = await Promise.allSettled([readLyricPageContent(wide, undefined, 1200), readLyricPageContent(deep, undefined, 1200)]);
    for (const result of results) { assert.equal(result.status, 'rejected'); assert.match((result as PromiseRejectedResult).reason.message, /too complex/); }
  } finally { clearInterval(timer); }
  assert.ok(ticks > 20 && longest < 700, `event loop stalled for ${Math.round(longest)} ms`);
});

test('cancelling a search stops its page', async () => {
  const controller = new AbortController(), reading = readLyricPageContent(Buffer.from('<p>a</p>'.repeat(200_000)), controller.signal);
  setTimeout(() => controller.abort(new Error('Cancelled')), 50);
  await assert.rejects(reading, /Cancelled/);
});
