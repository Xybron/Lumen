import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import ffmpeg from 'ffmpeg-static';
import { EncodedRate } from '../../frontend/src/lib/studio/encoded-rate.js';

/** Real files, as an encoder that can't be rewound writes them. `pictures` picks the frames of a 30 fps picture that are kept. */
function made(format: 'webm' | 'matroska', pictures: string, seconds = 6, more: string[] = []) {
  const codecs = format === 'webm' ? ['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-ar', '48000'] : ['-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-c:a', 'pcm_s16le'];
  return new Uint8Array(execFileSync(String(ffmpeg), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${seconds}`,
    '-vf', `select='${pictures}'`, '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p', ...codecs, ...more, '-f', format, '-live', '1', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 }));
}
/** The same random numbers every time. */
function random(seed: number) { let state = seed; return () => (state = state * 48271 % 2147483647) / 2147483647; }
/** Cut anywhere, also in the middle of a number. */
function* pieces(bytes: Uint8Array, seed: number, most: number) {
  const next = random(seed);
  for (let at = 0; at < bytes.length;) { const end = at + Math.floor(next() * most); yield bytes.subarray(at, end); at = end; }
}
const near = (value: number | null, wanted: number) => assert.ok(value !== null && Math.abs(value - wanted) <= 1, `${value}, not ${wanted}`);

test('the pictures in a recording and in a stream are counted, wherever the pieces end', () => {
  for (const format of ['webm', 'matroska'] as const) for (const [pictures, wanted] of [['1', 30], ['not(mod(n,3))', 10], ['not(mod(n,15))', 2]] as const) {
    const file = made(format, pictures);
    for (const [seed, most] of [[1, 5], [2, 700], [3, 60_000]]) {
      const counted = new EncodedRate(() => 0);
      for (const piece of pieces(file, seed, most)) counted.read(piece);
      near(counted.rate, wanted);
    }
  }
});

test('it says what the last two seconds were like, and nothing before there were two', () => {
  // Thirty a second for four seconds, then one every half second.
  const counted = new EncodedRate(() => 0), seen: (number | null)[] = [];
  for (const piece of pieces(made('webm', 'lt(t,4)+not(mod(n,15))', 9), 4, 2000)) { counted.read(piece); if (seen.at(-1) !== counted.rate) seen.push(counted.rate); }
  assert.equal(seen[0], null); near(Math.max(...seen.map(Number)), 30); near(counted.rate, 2);
});

test('an encoder that stands still delivers no pictures', async () => {
  let now = 0; const counted = new EncodedRate(() => now), file = made('webm', '1');
  assert.equal(counted.rate, null, 'It only just started.');
  counted.add(new Blob([file])); await new Promise(resolve => setTimeout(resolve, 20)); near(counted.rate, 30);
  now = 5000; near(counted.rate, 30);
  now = 6001; assert.equal(counted.rate, 0);
  counted.add(new Blob([])); near(counted.rate, 30);
});

test('what it can’t read it knows nothing about, for good, and nobody hears of it', async () => {
  for (const wrong of [new Uint8Array(64), new TextEncoder().encode('<!doctype html><title>Not a recording</title>'), made('webm', '1').map((byte, at) => at > 300 && at < 3000 ? 0 : byte)]) {
    const counted = new EncodedRate(() => 0);
    counted.add(new Blob([wrong])); counted.add(new Blob([made('webm', '1')])); await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(counted.rate, null);
  }
  const unreadable = new EncodedRate(() => 0);
  unreadable.add({ arrayBuffer: () => Promise.reject(new Error('gone')) } as unknown as Blob); await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(unreadable.rate, null);
});
