import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHealthReport } from '../../frontend/src/lib/studio/health-report.js';

test('the Program health report summarises cameras, screens and the stream without private details', () => {
  const report = buildHealthReport({
    now: new Date('2026-12-16T12:00:00Z'), platform: 'Win32', userAgent: 'Lumen test',
    renderer: {
      timing: { fps: 30, pauses: 3, longestPauseMs: 2436, lastPauseAt: Date.parse('2026-12-16T11:54:07Z'), longestDrawMs: 41, slowDraws: 2, lastSlowDrawAt: null },
      renderedOutputs: ['program', 'screen_tv'],
      broadcast: { id: 'session', queuedBytes: 0, capture: { profile: '720p', videoEncoder: 'hardware', effectiveFrameRate: 30 } },
      closedPeers: [{ key: 'out:screen_tv', closedAt: Date.parse('2026-12-16T11:50:00Z'), state: 'failed', videoEncoding: { state: 'fallback', reason: 'no-frames' } }],
      peers: [
        { key: 'in:rode', state: 'connected', codecs: [{ id: 'c1', mimeType: 'video/H264' }],
          stats: [{ type: 'inbound-rtp', kind: 'video', framesPerSecond: 4, freezeCount: 1, frameWidth: 1920, frameHeight: 1080, codecId: 'c1', decoderImplementation: 'ExternalDecoder' }] },
        { key: 'out:screen_tv', state: 'connected', codecs: [{ id: 'c2', mimeType: 'video/H264' }], videoMaxBitrate: 8_000_000, videoDegradationPreference: 'maintain-framerate',
          stats: [{ type: 'outbound-rtp', kind: 'video', framesPerSecond: 10, frameWidth: 1920, frameHeight: 1080, codecId: 'c2',
            encoderImplementation: 'MediaFoundationVideoEncodeAccelerator', powerEfficientEncoder: true, qualityLimitationReason: 'none', framesEncoded: 400, totalEncodeTime: 2 }] },
      ],
    },
    lastStreamFailure: null,
    sources: [{ id: 'rode', name: 'RODECaster', kind: 'camera' }, { id: 'mic', name: 'Pulpit mic', kind: 'microphone' }],
    outputs: [{ id: 'screen_tv', name: 'Preacher TV', mode: 'scene', blanked: false }],
    destinations: [{ id: 'youtube', state: 'live', retries: 4 }],
    local: { rode: { width: 1920, height: 1080, formatFps: 5, cameraFps: 4.6, sentFps: 4.5 } },
    warnings: { rode: { kind: 'camera', label: 'Only 4.6 fps from camera', hint: 'Plug it straight into a USB 3 port, not through a hub.', message: 'RODECaster is only sending 4.6 frames per second.' } },
  });
  assert.equal(report.generatedAt, '2026-12-16T12:00:00.000Z');
  assert.deepEqual(report.program, { fps: 30, pausesOver100ms: 3, longestPauseMs: 2436, lastPauseAt: '2026-12-16T11:54:07.000Z', longestDrawMs: 41, slowDraws: 2 });
  assert.equal(report.cameras.length, 1, 'Only cameras are listed');
  assert.deepEqual(report.cameras[0], {
    name: 'RODECaster', warning: 'RODECaster is only sending 4.6 frames per second.',
    thisComputer: { width: 1920, height: 1080, formatFps: 5, cameraFps: 4.6, sentFps: 4.5 },
    engineReceived: { connection: 'connected', fps: 4, width: 1920, height: 1080, codec: 'video/H264', decoder: 'ExternalDecoder', freezes: 1 },
  });
  assert.deepEqual(report.screens, [{ screen: 'Preacher TV', connection: 'connected', fps: 10, width: 1920, height: 1080, codec: 'video/H264',
    encoder: 'MediaFoundationVideoEncodeAccelerator', gpuEncoder: true, limitedBy: 'none', encodeMsPerFrame: 5, maxBitrate: 8_000_000, degradation: 'maintain-framerate' }]);
  assert.deepEqual(report.stream, { capture: { profile: '720p', videoEncoder: 'hardware', effectiveFrameRate: 30 }, queuedBytes: 0, destinations: [{ id: 'youtube', state: 'live', retries: 4 }] });
  assert.deepEqual(report.replacedConnections, [{ key: 'out:screen_tv', at: '2026-12-16T11:50:00.000Z', state: 'failed', encoder: 'fallback', reason: 'no-frames' }]);
});

test('a report still copies when the engine cannot be reached', () => {
  const report = buildHealthReport({ renderer: null, lastStreamFailure: null, sources: [{ id: 'cam', name: 'Camera', kind: 'camera' }],
    outputs: [], destinations: [], local: {}, warnings: {} });
  assert.equal(report.engineReachable, false);
  assert.equal(report.program, undefined);
  assert.deepEqual(report.cameras, [{ name: 'Camera' }]);
  assert.deepEqual(report.screens, []);
});

test('measured microphones appear with the sound this computer sent; unmeasured music does not', () => {
  const report = buildHealthReport({ renderer: null, lastStreamFailure: null, outputs: [], destinations: [],
    sources: [{ id: 'mic', name: 'RODECaster audio', kind: 'microphone' }, { id: 'lumen_presentation_music', name: 'Presentation music', kind: 'microphone' }],
    local: { mic: { audioLevel: 0, microphoneAccess: 'denied' } },
    warnings: { mic: { kind: 'microphone-blocked', label: 'Windows is blocking the microphone', hint: '', message: 'Blocked.', action: 'microphone-settings' } } });
  assert.deepEqual(report.microphones, [{ name: 'RODECaster audio', warning: 'Blocked.', thisComputer: { audioLevel: 0, microphoneAccess: 'denied' } }]);
});
