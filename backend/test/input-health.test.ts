import test from 'node:test';
import assert from 'node:assert/strict';
import { InputHealthMonitor, InputHealthTracker, inputHealthWarning, publisherAudioTotals, readPublisherVideoStats, soundHealthWarning, type InputHealthSample, type InputHealthWarning } from '../../frontend/src/lib/studio/input-health.js';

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

test('a silent input names the likely Windows causes, and a blocked switch names the exact setting', () => {
  const silent = soundHealthWarning('RODECaster', { audioLevel: 0 }, 'Win32');
  assert.equal(silent?.kind, 'silent');
  assert.equal(silent?.label, 'No sound from this input');
  assert.match(silent!.message, /RODECaster is connected, but Lumen receives complete silence from it/);
  assert.match(silent!.message, /Stereo, Multitrack or Chat, choose another one in Source settings/);
  assert.match(silent!.message, /Windows Sound settings/);
  assert.equal(silent?.action, undefined);
  const blocked = soundHealthWarning('RODECaster', { audioLevel: 0, microphoneAccess: 'denied' }, 'Win32');
  assert.equal(blocked?.kind, 'microphone-blocked');
  assert.equal(blocked?.label, 'Windows is blocking the microphone');
  assert.equal(blocked?.action, 'microphone-settings');
  assert.match(blocked!.message, /Privacy & security › Microphone, turn on Microphone access and Let desktop apps access your microphone/);
  assert.equal(soundHealthWarning('Mic', { audioLevel: 0, microphoneAccess: 'restricted' }, 'Win32')?.kind, 'microphone-blocked', 'A computer-wide block counts');
  assert.match(soundHealthWarning('Mic', { audioLevel: 0, microphoneAccess: 'denied' }, 'MacIntel')!.message, /System Settings › Privacy & Security › Microphone, turn on Lumen/);
  assert.match(soundHealthWarning('Mic', { audioLevel: 0 }, 'MacIntel')!.message, /System Settings › Sound › Input/);
  assert.equal(soundHealthWarning('Mic', { audioLevel: 0, microphoneAccess: 'granted' }, 'Win32')?.kind, 'silent');
  assert.equal(soundHealthWarning('Mic', { audioLevel: 0.0001 }, 'Win32'), null, 'A noise floor is sound');
  assert.equal(soundHealthWarning('Mic', {}, 'Win32'), null, 'An unmeasured input is not silent');
});

test('pauses never warn, a blocked switch warns at once, sound clears at once and outranks a slow camera', () => {
  const tracker = new InputHealthTracker('Win32');
  for (let i = 0; i < 3; i++) assert.equal(tracker.update('m', 'Mic', { audioLevel: 0 }), null, `silent sample ${i + 1} is a pause`);
  assert.equal(tracker.update('m', 'Mic', { audioLevel: 0 })?.kind, 'silent');
  assert.equal(tracker.update('m', 'Mic', {})?.kind, 'silent', 'A sample without a measurement keeps the verdict');
  assert.equal(tracker.update('m', 'Mic', { audioLevel: 0.2 }), null, 'The first sound clears it');
  assert.equal(tracker.update('b', 'Mic', { audioLevel: 0, microphoneAccess: 'denied' })?.kind, 'microphone-blocked');
  tracker.forgetSound('b');
  assert.equal(tracker.update('b', 'Mic', {}), null, 'An input with no sound to measure carries no verdict');
  const slowAndSilent: InputHealthSample = { formatFps: 5, audioLevel: 0, microphoneAccess: 'denied' };
  assert.equal(tracker.update('c', 'Cam', slowAndSilent)?.kind, 'microphone-blocked');
  assert.equal(tracker.update('c', 'Cam', { formatFps: 5, audioLevel: 0.3 })?.kind, 'camera', 'The camera warning remains once sound returns');
  assert.equal(inputHealthWarning('Cam', { formatFps: 5, audioLevel: 0 }, 'Win32')?.kind, 'silent');
});

test('audio sender statistics give running sound totals and stay undefined without them', () => {
  const report = new Map<string, Record<string, unknown>>([
    ['video', { type: 'media-source', kind: 'video', framesPerSecond: 30 }],
    ['audio', { type: 'media-source', kind: 'audio', audioLevel: 0.1, totalAudioEnergy: 0.25, totalSamplesDuration: 12.5 }],
  ]) as unknown as RTCStatsReport;
  assert.deepEqual(publisherAudioTotals(report), { energy: 0.25, duration: 12.5 });
  assert.equal(publisherAudioTotals(new Map([['audio', { type: 'media-source', kind: 'audio' }]]) as unknown as RTCStatsReport), undefined);
});

function fakeSoundInput(totals: () => { energy: number; duration: number }) {
  const track = { readyState: 'live' };
  const stream = { getVideoTracks: () => [], getAudioTracks: () => [track] } as unknown as MediaStream;
  const pc = { connectionState: 'connected', getStats: async () => {
    const { energy, duration } = totals();
    return new Map([['a', { type: 'media-source', kind: 'audio', totalAudioEnergy: energy, totalSamplesDuration: duration }]]);
  } } as unknown as RTCPeerConnection;
  return { stream, pc };
}

test('the monitor hears silence from published inputs, reads the microphone switch only then, and skips music', async () => {
  let energy = 0, duration = 0, accessReads = 0, access: 'granted' | 'denied' = 'granted';
  const mic = fakeSoundInput(() => ({ energy, duration: duration += 2 }));
  const music = fakeSoundInput(() => ({ energy: 0, duration: duration }));
  const inputs = [{ id: 'mic', stream: mic.stream, peer: { pc: mic.pc } }, { id: 'music', stream: music.stream, peer: { pc: music.pc } }];
  const announced: string[] = [];
  let last: { samples: Record<string, InputHealthSample>; warnings: Record<string, InputHealthWarning> } | undefined;
  const monitor = new InputHealthMonitor({ inputs: () => inputs, cameraName: () => undefined, platform: 'Win32',
    soundName: id => id === 'mic' ? 'RODECaster' : undefined,
    microphoneAccess: async () => { accessReads++; return access; },
    onUpdate: (samples, warnings) => { last = { samples, warnings }; }, onNewWarning: (id, warning) => announced.push(`${id}:${warning.kind}`), intervalMs: 60_000 });
  try {
    await monitor.sample();
    assert.deepEqual(last!.samples, { mic: {} }, 'The first reading is only a baseline; music is not checked');
    assert.equal(accessReads, 0);
    for (let i = 0; i < 4; i++) await monitor.sample();
    assert.equal(last!.samples.mic.audioLevel, 0);
    assert.equal(last!.samples.mic.microphoneAccess, 'granted');
    assert.deepEqual(announced, ['mic:silent']);
    energy += 2 * 0.04; // RMS 0.2 over two seconds
    await monitor.sample();
    assert.equal(last!.samples.mic.audioLevel, 0.2);
    assert.deepEqual(last!.warnings, {});
    const reads = accessReads;
    await monitor.sample();
    assert.equal(accessReads, reads + 1, 'Silence reads the switch again');
    energy += 2 * 0.04; await monitor.sample();
    assert.equal(accessReads, reads + 1, 'Sound does not read the switch');
    access = 'denied';
    await monitor.sample();
    assert.equal(last!.warnings.mic.kind, 'microphone-blocked', 'A blocked switch is reported at the first silent sample');
    assert.deepEqual(announced, ['mic:silent', 'mic:microphone-blocked']);
    inputs[0] = { id: 'mic', stream: mic.stream, peer: null };
    await monitor.sample();
    assert.deepEqual(last!.warnings, {}, 'Nothing is claimed while the input cannot reach the engine');
  } finally { monitor.stop(); }
});
