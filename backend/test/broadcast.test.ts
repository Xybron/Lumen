import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { z } from 'zod';
import { createBroadcast, broadcastDestinationUrl, BroadcastError } from '../src/broadcast.js';
import { BROADCAST_SINK_LIMIT, BROADCAST_CHUNK_LIMIT, broadcastEncoderArguments, spawnBroadcastProcess, writeBroadcastSink } from '../src/broadcast-process.js';
import { runClipMedia } from '../src/clip-media.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

/** Stands in for FFmpeg where a test is about the service: it reads its input, ends with it, and `report` is its
 * progress. Nothing connects to a platform, real media has its own tests below. */
function fixtureChild(write: (done: () => void) => void = done => setImmediate(done)) {
  const child = new EventEmitter(), output = new PassThrough(), stderr = new PassThrough(), progress = new PassThrough(), received: Buffer[] = [];
  const input = new Writable({ highWaterMark: 1, write(chunk, _encoding, done) { received.push(chunk); write(done); } });
  input.on('finish', () => child.emit('close', 0));
  const running = Object.assign(child, { stdin: input, stdout: output, stderr, stdio: [input, output, stderr, progress], kill() { child.emit('close', 1); return true; } });
  return { child: running as unknown as ChildProcess, input, output, received, report: (line: string) => progress.write(`${line}\nprogress=continue\n`) };
}
/** 'encoder', or the platform a child sends to. */
const fixtureKind = (args: readonly string[]) => args.at(-1) === 'pipe:1' ? 'encoder' : args[args.indexOf('-rtmp_tcurl') + 1]!.includes('youtube.com') ? 'youtube' : 'facebook';
async function eventually(check: () => boolean, label: string) {
  const end = Date.now() + 5000;
  while (!check()) { if (Date.now() > end) throw new Error(`Timed out: ${label}`); await new Promise(resolve => setImmediate(resolve)); }
}

test('broadcast destinations keep fixed RTMPS authorities and bounded codec arguments', () => {
  assert.equal(new URL(broadcastDestinationUrl('youtube', 'opaque-key')).hostname, 'a.rtmps.youtube.com');
  assert.equal(new URL(broadcastDestinationUrl('facebook', 'opaque?s=1&ds=1')).hostname, 'live-api-s.facebook.com');
  for (const key of ['rtmp://127.0.0.1/private', '//elsewhere/path', 'file:/etc/passwd', 'key\n-injected', ' ']) assert.throws(() => broadcastDestinationUrl('youtube', key), BroadcastError);
  const args = broadcastEncoderArguments('720p'); assert.ok(args.includes('libx264')); assert.ok(args.includes('aac')); assert.ok(args.includes('pipe:1')); assert.ok(args.includes('pipe:3'));
  const windows = broadcastEncoderArguments('720p', 'mediafoundation');
  assert.ok(windows.includes('h264_mf')); assert.ok(windows.includes('nv12')); assert.ok(windows.includes('1')); assert.ok(!windows.includes('libx264'));
  assert.match(args[args.indexOf('-vf') + 1], /1280:720/); assert.equal(args.filter(value => value === 'libx264').length, 1);
});
test('a blocked destination cannot grow beyond its independent queue or backpressure the encoder', () => {
  const blocked = new Writable({ highWaterMark: 1, write(_chunk, _encoding, _done) { /* Deliberately never drain. */ } });
  blocked.on('error', () => {});
  let accepted = 0; const chunk = Buffer.alloc(64 * 1024);
  while (writeBroadcastSink(blocked, chunk)) accepted += chunk.length;
  assert.equal(accepted, BROADCAST_SINK_LIMIT); assert.ok(blocked.writableLength <= BROADCAST_SINK_LIMIT); blocked.destroy();
});

test('large writes that drain between frames never trip the stalled-destination watchdog', { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
  const dir = await testTempDir('lumen-broadcast-drain-');
  let encoder!: ReturnType<typeof fixtureChild>, platform!: ReturnType<typeof fixtureChild>, stall = false;
  const service = await createBroadcast({ dir, spawn(_file, args) {
    if (fixtureKind(args) === 'encoder') return (encoder = fixtureChild()).child;
    return (platform = fixtureChild(done => { if (!stall) setImmediate(done); })).child;
  } });
  const retries = () => service.snapshot().session?.destinations.find(d => d.id === 'youtube')?.retries;
  try {
    await service.configure({ destinations: [{ id: 'youtube', enabled: true, streamKey: 'fixture-youtube' }] });
    const session = await service.start();
    await service.chunk(session.id, 0, Buffer.from('generated test input'), true);
    while (!platform) await new Promise(resolve => setImmediate(resolve));
    const frame = Buffer.alloc(8192);
    for (let second = 0; second < 10; second++) {
      const drained = once(platform.input, 'drain');
      encoder.output.write(frame);
      await drained;
      t.mock.timers.tick(1000);
      assert.equal(retries(), 0, 'A healthy pipe can signal high water on every write');
    }
    stall = true; encoder.output.write(frame); t.mock.timers.tick(9000);
    assert.equal(retries(), 1, 'A genuinely stalled pipe remains bounded in time');
  } finally { await service.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
test('broadcast configuration is private, secret-free in public snapshots, strict and crash safe', async () => {
  const dir = await testTempDir('lumen-broadcast-config-');
  const sentinel = path.join(dir, 'operator-notes.txt'); await fs.writeFile(sentinel, 'Preserve unrelated files.');
  const service = await createBroadcast({ dir });
  try {
    assert.equal(service.preflight().ready, false); assert.equal(service.snapshot().config.destinations.some(d => d.enabled), false);
    assert.equal(service.snapshot().config.recordOnStart, false);
    for (const invalid of [{ path: '/tmp/output' }, { destinations: [{ id: 'custom', enabled: true, streamKey: 'secret' }] }, { profile: '4k' }, { watch: { enabled: true } }, { destinations: [{ id: 'youtube', enabled: true, url: 'rtmp://127.0.0.1' }] }]) await assert.rejects(service.configure(invalid as never), { status: 422 });
    await assert.rejects(service.configure({ profile: '4k' } as never), { message: 'Choose supported Go Live settings and valid stream keys.' });
    const result = await service.configure({ destinations: [{ id: 'youtube', enabled: true, streamKey: 'private-test-key?private-query=123' }] });
    assert.equal(result.config.destinations.find(d => d.id === 'youtube')?.configured, true); assert.equal(result.preflight.ready, true);
    assert.equal(result.preflight.checks.find(check => check.id === 'destinations')?.message, 'Stream destinations selected.');
    assert.doesNotMatch(JSON.stringify(result), /private-test-key|private-query|rtmps:\/\//);
    const file = path.join(dir, 'broadcast-private.json'); assert.equal((await fs.stat(file)).mode & 0o777, 0o600); assert.match(await fs.readFile(file, 'utf8'), /private-test-key/);
    await service.configure({ destinations: [{ id: 'youtube', enabled: false, clearKey: true }] }); assert.equal(service.preflight().ready, false);
    assert.equal((await fs.readdir(dir)).filter(name => name.endsWith('.tmp')).length, 0); assert.equal(await fs.readFile(sentinel, 'utf8'), 'Preserve unrelated files.');
  } finally { await service.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
test('a corrupt private config is preserved, never reset or exposed in an exception', async () => {
  const dir = await testTempDir('lumen-broadcast-corrupt-'), source = '{private-secret-corrupt';
  try { await fs.writeFile(path.join(dir, 'broadcast-private.json'), source); await assert.rejects(createBroadcast({ dir }), error => error instanceof BroadcastError && error.status === 503 && !error.message.includes('private-secret')); assert.equal(await fs.readFile(path.join(dir, 'broadcast-private.json'), 'utf8'), source); }
  finally { await fs.rm(dir, { recursive: true, force: true }); }
});
test('settings saved by a version with Lumen Watch keep their platforms, and that version can still read them afterwards', async () => {
  const dir = await testTempDir('lumen-broadcast-watch-entry-'), file = path.join(dir, 'broadcast-private.json');
  // What versions before 1.1.22 read: every entry has to be there and nothing else may be. An update can be undone to one of them.
  const earlier = z.object({ version: z.literal(2), profile: z.enum(['720p', '1080p']), recordOnStart: z.boolean(),
    destinations: z.array(z.object({ id: z.string(), enabled: z.boolean(), key: z.string().optional() }).strict()).length(3), watch: z.object({ enabled: z.boolean() }).strict() }).strict();
  const destinations = [{ id: 'youtube', enabled: true, key: 'fixture-saved-youtube' }, { id: 'facebook', enabled: false }, { id: 'instagram', enabled: false }];
  try {
    for (const watch of [{ enabled: true }, { enabled: false }, undefined]) {
      const saved = JSON.stringify({ version: 2, profile: '1080p', recordOnStart: false, destinations, watch }); await fs.writeFile(file, saved);
      const service = await createBroadcast({ dir });
      try {
        const { config, preflight } = service.snapshot();
        assert.deepEqual(config.destinations.map(d => d.enabled), [true, false, false]); assert.equal(Object.hasOwn(config, 'watch'), false);
        assert.equal(preflight.ready, true); assert.equal(preflight.estimatedUploadKbps, Math.ceil(4660 * 1.15), 'Only YouTube counts as an upload');
        assert.equal(await fs.readFile(file, 'utf8'), saved, 'Reading leaves the saved file alone');
        await service.configure({ profile: '720p' });
        assert.deepEqual(earlier.parse(JSON.parse(await fs.readFile(file, 'utf8'))), { version: 2, profile: '720p', recordOnStart: false, destinations, watch: { enabled: false } });
      } finally { await service.close(); }
    }
    await fs.writeFile(file, JSON.stringify({ version: 2, profile: '720p', recordOnStart: false, destinations: destinations.map(({ id }) => ({ id, enabled: false })), watch: { enabled: true } }));
    const service = await createBroadcast({ dir });
    try { assert.deepEqual(service.preflight().checks.filter(check => !check.ok).map(check => check.message), ['Enable at least one destination.'], 'Watch alone no longer counts as somewhere to stream'); }
    finally { await service.close(); }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('one real encode reaches a platform while a second one that fails retries privately', { timeout: 60_000 }, async t => {
  const dir = await testTempDir('lumen-broadcast-media-'), source = path.join(dir, 'fixture.webm'), stateDir = path.join(dir, 'broadcast');
  await runClipMedia(['-hide_banner', '-nostdin', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=30:d=8', '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=8', '-map', '0:v', '-map', '1:a', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-threads', '1', '-c:a', 'libopus', source], 15_000).result;
  const bytes = await fs.readFile(source), sentinel = Buffer.from('Existing Program, scene drafts and persistent Main audio are unchanged.');
  await fs.writeFile(path.join(dir, 'production.json'), sentinel);
  let encodeCount = 0, facebookStarts = 0; const processes: number[] = [], statuses: string[] = [], diagnostics: string[] = [];
  const service = await createBroadcast({ dir: stateDir, onStatus: status => statuses.push(JSON.stringify(status)),
    spawn(file, arguments_, options) {
      const args = [...arguments_];
      if (args.at(-1) === 'pipe:1') encodeCount++;
      else if (args[args.indexOf('-rtmp_tcurl') + 1]?.startsWith('rtmps://a.rtmps.youtube.com')) { args[args.length - 1] = path.join(dir, 'youtube-fixture.flv'); args[args.lastIndexOf('-protocol_whitelist') + 1] = 'file'; args.splice(args.indexOf('-rtmp_tcurl'), 2); }
      else if (args[args.indexOf('-rtmp_tcurl') + 1]?.startsWith('rtmps://live-api-s.facebook.com')) { facebookStarts++; args[args.length - 1] = path.join(dir, 'absent', 'facebook-fixture.flv'); args[args.lastIndexOf('-protocol_whitelist') + 1] = 'file'; args.splice(args.indexOf('-rtmp_tcurl'), 2); }
      const child = spawn(file, args, options); if (child.pid) processes.push(child.pid); child.stderr?.on('data', b => diagnostics.push(b.toString()));
      child.stdio[3]?.on('data', b => diagnostics.push(`progress ${String(args.at(-1)).replace(/.*\//, '')}: ${b.toString()}`)); return child;
    } });
  t.after(async () => { await service.close(); await fs.rm(dir, { recursive: true, force: true }); });
  await service.configure({ profile: '720p', destinations: [{ id: 'youtube', enabled: true, streamKey: 'private-YT-key' }, { id: 'facebook', enabled: true, streamKey: 'private-FB-key?private-query=123' }] });
  assert.equal(service.preflight().estimatedUploadKbps, Math.ceil(2660 * 2 * 1.15));
  const attempts = await Promise.allSettled([service.start(), service.start()]); assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1); assert.equal(encodeCount, 0, 'encoding starts with the first valid chunk');
  const session = service.snapshot().session!; assert.equal(session.state, 'starting'); assert.equal(session.destinations[0].state, 'connecting'); assert.ok(session.id.startsWith('broadcast_'));
  await assert.rejects(service.configure({ profile: '1080p' }), { status: 409 });
  await assert.rejects(service.chunk(session.id, 2, bytes.subarray(0, 10)), { status: 409 });
  await assert.rejects(service.chunk('broadcast_unknown', 0, bytes.subarray(0, 10)), { status: 409 });
  await assert.rejects(service.chunk(session.id, -1, bytes), { status: 422 });
  await assert.rejects(service.chunk(session.id, 0, Buffer.alloc(BROADCAST_CHUNK_LIMIT + 1)), { status: 413 });
  let sequence = 0;
  for (let at = 0; at < bytes.length; at += 4096) {
    const piece = bytes.subarray(at, at + 4096); await service.chunk(session.id, sequence, piece);
    if (!sequence) assert.equal((await service.chunk(session.id, 0, piece)).nextSequence, 1);
    sequence++;
    // MediaRecorder delivers an ongoing stream over time. FFmpeg progress is
    // wall-clock sampled, so a whole eight-second file in one instant would
    // correctly have only its initial frame=0 report until its next packet.
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && service.snapshot().session?.destinations.find(d => d.id === 'youtube')?.state !== 'live') await new Promise(resolve => setTimeout(resolve, 30));
  const live = service.snapshot().session!; assert.equal(live.chunks, sequence); assert.equal(live.bytes, bytes.length); assert.equal(live.state, 'live', diagnostics.join('\n'));
  assert.equal(live.destinations.find(d => d.id === 'youtube')?.state, 'live', diagnostics.join('\n')); assert.ok(['retrying', 'connecting'].includes(live.destinations.find(d => d.id === 'facebook')!.state)); assert.ok(facebookStarts > 0);
  assert.deepEqual(await fs.readdir(stateDir), ['broadcast-private.json'], 'A running stream writes no files');
  assert.doesNotMatch(statuses.join('\n'), /private-YT-key|private-FB-key|private-query|rtmps:\/\//);
  const stopped = await service.stop(); assert.equal(stopped.session?.state, 'stopped'); assert.equal(encodeCount, 1);
  const diagnostic = await runClipMedia(['-hide_banner', '-nostdin', '-i', path.join(dir, 'youtube-fixture.flv'), '-map', '0:v', '-map', '0:a', '-t', '0.1', '-f', 'null', '-'], 15_000).result;
  assert.match(diagnostic, /Video: h264/); assert.match(diagnostic, /1280x720/); assert.match(diagnostic, /Audio: aac/); assert.match(diagnostic, /stereo/);
  assert.deepEqual(await fs.readFile(source), bytes); assert.deepEqual(await fs.readFile(path.join(dir, 'production.json')), sentinel);
  for (const pid of processes) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('real 1080p encoder produces high-profile H264 and stereo AAC with a single bounded process', { timeout: 30_000 }, async () => {
  const dir = await testTempDir('lumen-broadcast-1080-'), source = path.join(dir, 'source.webm'), output = path.join(dir, 'encoded.ts');
  let encoder: ReturnType<typeof spawnBroadcastProcess> | undefined;
  try {
    await runClipMedia(['-hide_banner', '-nostdin', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=30:d=2', '-f', 'lavfi', '-i', 'sine=f=330:r=48000:d=2', '-c:v', 'libvpx', '-deadline', 'realtime', '-threads', '1', '-c:a', 'libopus', source], 15_000).result;
    const chunks: Buffer[] = []; encoder = spawnBroadcastProcess(broadcastEncoderArguments('1080p'), () => {}); encoder.output.on('data', b => chunks.push(b)); encoder.input.end(await fs.readFile(source)); assert.equal(await encoder.done, 0);
    const encoded = Buffer.concat(chunks); assert.ok(encoded.length > 1000 && encoded.length < 4 * 1024 * 1024); await fs.writeFile(output, encoded);
    const diagnostics = await runClipMedia(['-hide_banner', '-nostdin', '-i', output, '-map', '0:v', '-map', '0:a', '-t', '0.1', '-f', 'null', '-'], 15_000).result;
    assert.match(diagnostics, /Video: h264 \(High\)/); assert.match(diagnostics, /1920x1080/); assert.match(diagnostics, /Audio: aac/); assert.match(diagnostics, /48000 Hz, stereo/);
  } finally { await encoder?.terminate(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('stopping and retrying one destination keeps the one encoder and never touches the other destination', { timeout: 15_000 }, async () => {
  const dir = await testTempDir('lumen-broadcast-retry-'), children: { kind: string; child: ReturnType<typeof fixtureChild> }[] = [];
  const service = await createBroadcast({ dir, spawn(_file, args) { const child = fixtureChild(); children.push({ kind: fixtureKind(args), child }); return child.child; } });
  const last = (kind: string) => children.filter(value => value.kind === kind).at(-1)?.child, count = (kind: string) => children.filter(value => value.kind === kind).length;
  const state = (id: string) => service.snapshot().session?.destinations.find(d => d.id === id)?.state;
  try {
    await service.configure({ destinations: [{ id: 'youtube', enabled: true, streamKey: 'fixture-youtube' }, { id: 'facebook', enabled: true, streamKey: 'fixture-facebook' }] });
    const session = await service.start(); await service.chunk(session.id, 0, Buffer.from('generated test input'), true);
    await eventually(() => !!last('youtube') && !!last('facebook'), 'both platforms are being connected');
    last('encoder')!.report('frame=1'); last('youtube')!.report('out_time_us=1000'); last('facebook')!.report('out_time_us=1000');
    await eventually(() => state('youtube') === 'live' && state('facebook') === 'live' && service.snapshot().session?.state === 'live', 'both platforms receive the stream');
    const facebook = last('facebook')!, before = Buffer.concat(facebook.received).length;
    await service.stopDestination('youtube'); assert.equal(state('youtube'), 'stopped');
    last('encoder')!.output.write(Buffer.alloc(1024));
    await eventually(() => Buffer.concat(facebook.received).length === before + 1024, 'the other platform keeps receiving');
    assert.equal(state('facebook'), 'live'); assert.equal(service.snapshot().session?.state, 'live');
    await service.retryDestination('youtube');
    await eventually(() => count('youtube') === 2, 'the retry connects anew'); assert.equal(state('youtube'), 'connecting');
    last('youtube')!.report('out_time_us=1000'); await eventually(() => state('youtube') === 'live', 'the retried platform receives the stream again');
    assert.equal(count('encoder'), 1); assert.equal(count('facebook'), 1); assert.equal(service.snapshot().session?.destinations.find(d => d.id === 'facebook')?.retries, 0);
    await service.stop(); assert.equal(service.snapshot().session?.state, 'stopped');
  } finally { await service.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('renderer failure stops only the broadcast, redacts details and clears media children', { timeout: 15_000 }, async () => {
  const dir = await testTempDir('lumen-broadcast-failure-'); let stoppedId = '';
  const service = await createBroadcast({ dir, onFatal: id => { stoppedId = id; }, spawn: () => fixtureChild().child });
  try {
    await service.configure({ destinations: [{ id: 'youtube', enabled: true, streamKey: 'fixture-youtube' }] }); const session = await service.start();
    const result = await service.error(session.id, 'secret-output-URL?streamKey=do-not-echo');
    assert.equal(result.session?.state, 'error'); assert.equal(stoppedId, session.id); assert.doesNotMatch(JSON.stringify(result), /do-not-echo|secret-output/);
    await assert.rejects(service.chunk(session.id, 0, Buffer.from('late media')), { status: 409 });
    assert.equal((await fs.readdir(dir)).some(name => name.startsWith('broadcast_')), false);
  } finally { await service.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
test('folders an earlier version kept for a stream are cleared at startup, and nothing else is', async () => {
  const dir = await testTempDir('lumen-broadcast-leftovers-'), old = 'broadcast_0b8a3a52-6a7e-4f0c-9d3e-2f6b1c7d8e90';
  await fs.mkdir(path.join(dir, old)); await fs.writeFile(path.join(dir, old, 'index.m3u8'), '#EXTM3U');
  await fs.mkdir(path.join(dir, 'broadcast_kept-by-the-operator')); await fs.writeFile(path.join(dir, 'operator-notes.txt'), 'Preserve unrelated files.');
  const service = await createBroadcast({ dir });
  try { assert.deepEqual((await fs.readdir(dir)).sort(), ['broadcast_kept-by-the-operator', 'operator-notes.txt']); }
  finally { await service.close(); await fs.rm(dir, { recursive: true, force: true }); }
});
