import test from 'node:test';
import assert from 'node:assert/strict';
import { InputHealthMonitor, InputHealthTracker, inputHealthWarning, readPublisherVideoStats, type InputHealthSample, type InputHealthWarning } from '../../frontend/src/lib/studio/input-health.js';

test('a slow camera names its frame rate and size and asks for a direct USB 3 connection', () => {
  const warning = inputHealthWarning('RODECaster', { width: 1920, height: 1080, formatFps: 5, cameraFps: 4.6 });
  assert.equal(warning?.kind, 'camera');
  assert.equal(warning?.label, 'Only 4.6 fps from camera');
  assert.match(warning!.message, /RODECaster is only sending 4\.6 frames per second at 1920 × 1080/);
  assert.match(warning!.message, /USB 3 port on this computer with a USB 3 cable, not through a hub/);
  assert.equal(warning?.hint, 'Plug it straight into a USB 3 port, not through a hub.');
  // A format that claims 30 fps but delivers 4 is reported by what it delivers.
  assert.equal(inputHealthWarning('Cam', { formatFps: 30, cameraFps: 4 })?.label, 'Only 4 fps from camera');
});

test('a healthy camera that cannot be sent smoothly blames the computer or link, never the cable', () => {
  const cpu = inputHealthWarning('Cam', { formatFps: 30, cameraFps: 30, sentFps: 12, limitation: 'cpu' });
  assert.equal(cpu?.kind, 'sending');
  assert.equal(cpu?.label, 'Only 12 fps reaching Program');
  assert.match(cpu!.message, /too busy/);
  assert.equal(cpu?.hint, 'This computer is too busy to send it smoothly.');
  assert.doesNotMatch(cpu!.message, /USB/);
  assert.match(inputHealthWarning('Cam', { formatFps: 30, sentFps: 12, limitation: 'bandwidth' })!.message, /connection to the engine is limited/);
  assert.equal(inputHealthWarning('Cam', { formatFps: 30, cameraFps: 29.7, sentFps: 29 }), null);
  assert.equal(inputHealthWarning('Cam', { formatFps: 25 }), null, 'PAL-rate cameras are smooth');
  assert.equal(inputHealthWarning('Cam', {}), null, 'Missing statistics are not zero frames');
});

test('a reduced Auto format explains the trade and how to get full quality back', () => {
  const warning = inputHealthWarning('Cam', { width: 640, height: 480, formatFps: 30, avoided: { width: 1920, height: 1080, frameRate: 5 } });
  assert.equal(warning?.kind, 'reduced');
  assert.equal(warning?.label, 'Reduced to 640 × 480 for smooth motion');
  assert.match(warning!.message, /only manages 5 fps at 1920 × 1080 on this connection, so Lumen is using 640 × 480 at 30 fps/);
  assert.match(warning!.message, /connect it straight to a USB 3 port/);
});

test('one slow second never warns, a slow device format warns at once, and recovery needs agreement', () => {
  const tracker = new InputHealthTracker();
  const slow: InputHealthSample = { formatFps: 30, cameraFps: 30, sentFps: 10 }, good: InputHealthSample = { formatFps: 30, cameraFps: 30, sentFps: 30 };
  assert.equal(tracker.update('a', 'Cam', slow), null);
  assert.equal(tracker.update('a', 'Cam', good), null);
  assert.equal(tracker.update('a', 'Cam', slow), null);
  assert.equal(tracker.update('a', 'Cam', slow)?.kind, 'sending');
  assert.equal(tracker.update('a', 'Cam', good)?.kind, 'sending', 'One good second does not clear it');
  assert.equal(tracker.update('a', 'Cam', good), null);
  assert.equal(tracker.update('b', 'Cam', { formatFps: 5 })?.kind, 'camera');
  tracker.retain(['a']);
  assert.equal(tracker.update('b', 'Cam', { formatFps: 30, cameraFps: 12 }), null, 'A removed input starts afresh');
});

test('sender statistics separate camera delivery from frames sent and leave missing values undefined', async () => {
  const stats = new Map<string, Record<string, unknown>>([
    ['source', { type: 'media-source', kind: 'video', framesPerSecond: 30 }],
    ['rtp', { type: 'outbound-rtp', kind: 'video', framesPerSecond: 18, qualityLimitationReason: 'cpu',
      encoderImplementation: 'MediaFoundationVideoEncodeAccelerator', powerEfficientEncoder: true, codecId: 'codec' }],
    ['codec', { type: 'codec', mimeType: 'video/H264' }],
    ['audio', { type: 'outbound-rtp', kind: 'audio', framesPerSecond: 99 }],
  ]);
  const pc = { getStats: async () => stats } as unknown as RTCPeerConnection;
  assert.deepEqual(await readPublisherVideoStats(pc), { cameraFps: 30, sentFps: 18, limitation: 'cpu',
    encoder: 'MediaFoundationVideoEncodeAccelerator', powerEfficientEncoder: true, codec: 'video/H264' });
  const starting = { getStats: async () => new Map([['rtp', { type: 'outbound-rtp', kind: 'video' }]]) } as unknown as RTCPeerConnection;
  assert.deepEqual(await readPublisherVideoStats(starting), {});
});

test('the monitor samples only cameras, announces each problem once and stops without inputs', async () => {
  let settings = { width: 1920, height: 1080, frameRate: 5 };
  const track = { readyState: 'live', getSettings: () => settings };
  const feed = { getVideoTracks: () => [track] } as unknown as MediaStream;
  let inputs = [{ id: 'cam', stream: feed, peer: null }, { id: 'mic', stream: feed, peer: null }];
  const announced: string[] = [];
  let last: { samples: Record<string, InputHealthSample>; warnings: Record<string, InputHealthWarning> } | undefined;
  const monitor = new InputHealthMonitor({ inputs: () => inputs, cameraName: id => id === 'cam' ? 'RODECaster' : undefined,
    onUpdate: (samples, warnings) => { last = { samples, warnings }; }, onNewWarning: (id, warning) => announced.push(`${id}:${warning.kind}`), intervalMs: 60_000 });
  try {
    await monitor.sample(); await monitor.sample();
    assert.deepEqual(announced, ['cam:camera']);
    assert.deepEqual(Object.keys(last!.samples), ['cam']);
    assert.equal(last!.warnings.cam.kind, 'camera');
    settings = { width: 1920, height: 1080, frameRate: 30 };
    await monitor.sample();
    assert.equal(last!.warnings.cam?.kind, 'camera', 'Recovery is confirmed before the warning clears');
    await monitor.sample();
    assert.deepEqual(last!.warnings, {});
    inputs = [];
    monitor.ensureRunning();
    await monitor.sample();
    assert.deepEqual(last, { samples: {}, warnings: {} });
  } finally { monitor.stop(); }
});
