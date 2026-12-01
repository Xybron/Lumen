import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import ffmpeg from 'ffmpeg-static';
import { broadcastRemuxInput, timeout } from '../src/broadcast-process.js';

// All media is generated in memory with one CPU encoder thread. These checks
// exercise the production demux/remux arguments without a browser or network.
function launch(args: string[]) {
  const child = spawn(ffmpeg!, args, { stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
  const output: Buffer[] = []; let diagnostics = '';
  child.stdin.on('error', () => {});
  (child.stdio[3] as Readable).resume();
  child.stdout.on('data', (bytes: Buffer) => output.push(bytes));
  child.stderr.on('data', bytes => { diagnostics = (diagnostics + bytes.toString()).slice(-16_384); });
  const done = new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
  return { child, done, result: () => ({ bytes: Buffer.concat(output), diagnostics }) };
}
async function complete(args: string[], input?: Buffer) {
  const process = launch(args);
  process.child.stdin.end(input);
  try { return { code: await timeout(process.done, 8000), ...process.result() }; }
  finally { if (process.child.exitCode === null) process.child.kill('SIGKILL'); }
}
async function fixture(videoDelay: number) {
  const result = await complete(['-hide_banner', '-nostdin', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=5', '-itsoffset', String(videoDelay),
    '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=5', '-map', '1:v:0', '-map', '0:a:0',
    '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-tune', 'zerolatency', '-g', '60', '-bf', '0',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-mpegts_flags', '+resend_headers',
    '-muxdelay', '0', '-muxpreload', '0', '-flush_packets', '1', '-f', 'mpegts', 'pipe:1']);
  assert.equal(result.code, 0, result.diagnostics);
  return result.bytes;
}
const remuxArgs = () => [...broadcastRemuxInput(), '-flvflags', 'no_duration_filesize', '-f', 'flv', 'pipe:1'];
async function assertDecodes(bytes: Buffer) {
  const decoded = await complete(['-hide_banner', '-nostdin', '-loglevel', 'info', '-xerror', '-threads', '1',
    '-i', 'pipe:0', '-map', '0:v:0', '-map', '0:a:0', '-progress', 'pipe:1', '-nostats', '-f', 'null', '-'], bytes);
  assert.equal(decoded.code, 0, decoded.diagnostics);
  assert.match(decoded.diagnostics, /Video: h264/);
  assert.match(decoded.diagnostics, /160x90/);
  assert.match(decoded.diagnostics, /Audio: aac.*48000 Hz, stereo/);
  assert.match(decoded.bytes.toString(), /frame=150\b/, 'All five seconds of video must survive remuxing');
}

test('audio-leading H264 reaches FLV on the first process instead of failing its header', { timeout: 20_000 }, async () => {
  for (const delay of [1.4, 2.4]) {
    const input = await fixture(delay);
    const original = remuxArgs(); original[original.indexOf('-analyzeduration') + 1] = '1000000';
    const failed = await complete(original, input);
    assert.notEqual(failed.code, 0, `The original one-second limit must reproduce the ${delay}s lead failure`);
    assert.match(failed.diagnostics, /dimensions not set/);
    assert.equal(failed.bytes.length, 0);

    const result = await complete(remuxArgs(), input);
    assert.equal(result.code, 0, result.diagnostics);
    assert.equal(result.diagnostics, '');
    assert.equal(result.bytes.subarray(0, 3).toString(), 'FLV');
    await assertDecodes(result.bytes);
  }
});

// Find an MPEG-TS packet boundary at a media timestamp, retaining transport and
// elementary-stream order. This avoids pacing assumptions and wall-clock sleeps.
function prefixBeforeTimestamp(bytes: Buffer, seconds: number) {
  for (let at = 0; at + 188 <= bytes.length; at += 188) {
    const packet = bytes.subarray(at, at + 188);
    assert.equal(packet[0], 0x47);
    if (!(packet[1] & 0x40) || !(packet[3] & 0x10)) continue;
    const offset = 4 + (packet[3] & 0x20 ? 1 + packet[4] : 0);
    if (offset + 14 > 188) continue;
    const pes = packet.subarray(offset);
    if (pes[0] !== 0 || pes[1] !== 0 || pes[2] !== 1 || !(pes[7] & 0x80)) continue;
    const timestamp = ((pes[9] >> 1) & 7) * 2 ** 30 + pes[10] * 2 ** 22
      + (pes[11] >> 1) * 2 ** 15 + pes[12] * 2 ** 7 + (pes[13] >> 1);
    if (timestamp / 90_000 >= seconds) return at;
  }
  throw new Error('Generated fixture did not reach the expected timestamp.');
}

test('aligned live input publishes within its bounded media window, before EOF', { timeout: 15_000 }, async () => {
  const input = await fixture(0), prefix = prefixBeforeTimestamp(input, 3.5);
  const args = remuxArgs();
  assert.equal(args[args.indexOf('-probesize') + 1], '1048576');
  assert.equal(args[args.indexOf('-analyzeduration') + 1], '3000000');
  assert.ok(prefix < input.length && prefix < 1048576);
  const process = launch(args);
  let produced = 0;
  const firstPicture = new Promise<void>(resolve => process.child.stdout.on('data', bytes => {
    produced += bytes.length; if (produced > 1024) resolve();
  }));
  try {
    process.child.stdin.write(input.subarray(0, prefix));
    await timeout(firstPicture, 2000, 'Aligned input waited beyond the media analysis window.');
    assert.equal(process.child.stdin.writableEnded, false);
    assert.equal(process.child.exitCode, null);
    process.child.stdin.end(input.subarray(prefix));
    assert.equal(await timeout(process.done, 8000), 0, process.result().diagnostics);
    assert.equal(process.result().diagnostics, '');
    await assertDecodes(process.result().bytes);
  } finally { if (process.child.exitCode === null) process.child.kill('SIGKILL'); }
});

test('a video header beyond the bounded probe window still fails visibly', { timeout: 15_000 }, async () => {
  const result = await complete(remuxArgs(), await fixture(4.2));
  assert.notEqual(result.code, 0);
  assert.match(result.diagnostics, /dimensions not set/);
  assert.equal(result.bytes.length, 0);
});
