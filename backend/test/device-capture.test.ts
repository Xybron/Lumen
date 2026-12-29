import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { avoidedCameraFormat, carryCameraFormatNote, inputCaptureError, liveInputStatus, openDeviceCapture } from '../../frontend/src/lib/studio/device-capture.js';

function devices(t: TestContext, capture: (constraints: MediaStreamConstraints) => Promise<MediaStream>) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: capture } } });
  t.after(() => { if (original) Object.defineProperty(globalThis, 'navigator', original); else delete (globalThis as any).navigator; });
}
function track(kind: 'video' | 'audio', live = true) {
  return { kind, readyState: live ? 'live' : 'ended', muted: false, stops: 0,
    stop() { this.stops++; this.readyState = 'ended'; }, getSettings: () => ({ width: 1280, height: 720, frameRate: 25 }) };
}
function stream(...tracks: ReturnType<typeof track>[]) {
  return { getTracks: () => tracks, getVideoTracks: () => tracks.filter(t => t.kind === 'video'), getAudioTracks: () => tracks.filter(t => t.kind === 'audio') } as unknown as MediaStream;
}

test('an HDMI card can negotiate a fixed 720p25 mode while retaining exact video and HDMI audio selections', async t => {
  const video = track('video'), audio = track('audio'), feed = stream(video, audio), calls: MediaStreamConstraints[] = [];
  devices(t, async constraints => { calls.push(constraints); return feed; });
  assert.equal(await openDeviceCapture('camera', { videoDeviceId: 'hdmi-video', audioDeviceId: 'hdmi-audio', includeAudio: true }), feed);
  const constraints = calls[0].video as MediaTrackConstraints, sound = calls[0].audio as MediaTrackConstraints;
  assert.deepEqual(constraints.deviceId, { exact: 'hdmi-video' });
  assert.deepEqual(sound.deviceId, { exact: 'hdmi-audio' });
  for (const setting of [constraints.width, constraints.height, constraints.frameRate] as any[]) {
    assert.equal(setting.exact, undefined); assert.equal(setting.min, undefined, 'No required HD mode excludes inexpensive capture cards');
  }
  assert.equal(sound.echoCancellation, false); assert.equal(sound.noiseSuppression, false); assert.equal(sound.autoGainControl, false);
  assert.equal(video.stops + audio.stops, 0);
});

/** Chrome's list and capture: "default" stands for one of the named microphones. */
function namedDevices(t: TestContext, options: { permitted: boolean; busy?: boolean }) {
  const microphones = [{ id: 'mac-mic', label: 'MacBook Pro Microphone (Built-in)' }, { id: 'mixer', label: 'Mixer Stereo (19f7:0082)' }];
  const calls: MediaStreamConstraints[] = [], opened: Array<{ deviceId: string; stops: number }> = [];
  let permitted = options.permitted;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const entry = (deviceId: string, label: string, groupId: string) => ({ kind: 'audioinput', deviceId: permitted ? deviceId : '', label: permitted ? label : '', groupId: permitted ? groupId : '' });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
    enumerateDevices: async () => [entry('default', `Default - ${microphones[0].label}`, 'mac-mic'), ...microphones.map(item => entry(item.id, item.label, item.id))],
    getUserMedia: async (constraints: MediaStreamConstraints) => {
      calls.push(constraints); permitted = true;
      const deviceId = ((constraints.audio as MediaTrackConstraints).deviceId as { exact?: string } | undefined)?.exact ?? 'default';
      if (options.busy && deviceId !== 'default') throw new DOMException('Busy', 'NotReadableError');
      const sound = { kind: 'audio', readyState: 'live', deviceId, stops: 0, stop() { this.stops++; this.readyState = 'ended'; }, getSettings: () => ({ deviceId }) };
      opened.push(sound);
      const tracks = [...(constraints.video ? [track('video')] : []), sound] as any[];
      return { getTracks: () => tracks, getVideoTracks: () => tracks.filter(item => item.kind === 'video'), getAudioTracks: () => tracks.filter(item => item.kind === 'audio'),
        addTrack: (item: unknown) => { tracks.push(item); }, removeTrack: (item: unknown) => { tracks.splice(tracks.indexOf(item), 1); } } as unknown as MediaStream;
    },
  } } });
  t.after(() => { if (original) Object.defineProperty(globalThis, 'navigator', original); else delete (globalThis as any).navigator; });
  return { calls, opened };
}
const soundOf = (feed: MediaStream) => feed.getAudioTracks().map(item => item.getSettings().deviceId);

test('an unnamed or "Default" sound opens the microphone behind it, so later sound settings cannot swap it', async t => {
  const { calls, opened } = namedDevices(t, { permitted: true });
  for (const audioDeviceId of [undefined, '', 'default']) assert.deepEqual(soundOf(await openDeviceCapture('microphone', { audioDeviceId })), ['mac-mic']);
  assert.deepEqual(soundOf(await openDeviceCapture('camera', { includeAudio: true })), ['mac-mic']);
  assert.ok(calls.every(call => ((call.audio as MediaTrackConstraints).deviceId as any).exact === 'mac-mic'));
  assert.equal(calls.length, 4, 'Each input is opened once'); assert.ok(opened.every(item => item.stops === 0));
  assert.deepEqual(soundOf(await openDeviceCapture('microphone', { audioDeviceId: 'mixer' })), ['mixer'], 'A chosen device is untouched');
});

test('before access is allowed the first sound is replaced by the named device, and released', async t => {
  const { calls, opened } = namedDevices(t, { permitted: false });
  const feed = await openDeviceCapture('camera', { includeAudio: true });
  assert.deepEqual(soundOf(feed), ['mac-mic']); assert.equal(feed.getVideoTracks().length, 1, 'The picture stays');
  assert.equal(calls.length, 2); assert.equal((calls[0].audio as MediaTrackConstraints).deviceId, undefined);
  assert.deepEqual(opened.map(item => [item.deviceId, item.stops]), [['default', 1], ['mac-mic', 0]]);
});

test('a microphone that cannot be opened a second time keeps its first, working sound', async t => {
  const { opened } = namedDevices(t, { permitted: false, busy: true });
  assert.deepEqual(soundOf(await openDeviceCapture('microphone')), ['default']); assert.equal(opened[0].stops, 0);
});

test('video-only capture does not require microphone access or invent a sound track', async t => {
  const video = track('video'), feed = stream(video);
  devices(t, async constraints => { assert.equal(constraints.audio, false); return feed; });
  assert.equal(await openDeviceCapture('camera', { videoDeviceId: 'usb-hdmi' }), feed);
  assert.equal(video.stops, 0);
});

test('an explicit camera format requests exact dimensions and fractional frame rate', async t => {
  const feed = stream(track('video')), calls: MediaStreamConstraints[] = [];
  devices(t, async constraints => { calls.push(constraints); return feed; });
  await openDeviceCapture('camera', { videoDeviceId: 'card', width: 1280, height: 720, frameRate: 29.97 });
  assert.deepEqual(calls[0].video, {
    deviceId: { exact: 'card' }, width: { exact: 1280 }, height: { exact: 720 }, frameRate: { exact: 29.97 },
  });
  await openDeviceCapture('camera', { videoDeviceId: 'card', frameRate: 60 });
  assert.deepEqual(calls[1].video, {
    deviceId: { exact: 'card' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { exact: 60 },
  });
});

test('unsupported format constraints report a format choice error and never retry a different mode', async t => {
  const calls: MediaStreamConstraints[] = []; let constraint = 'width';
  devices(t, async constraints => { calls.push(constraints); throw { name: 'OverconstrainedError', constraint }; });
  for (constraint of ['width', 'height', 'frameRate']) {
    await assert.rejects(openDeviceCapture('camera', { videoDeviceId: 'card', width: 3840, height: 2160, frameRate: 60 }),
      constraint === 'frameRate' ? /selected frame rate.*Choose another.*Auto/ : /selected resolution.*Choose another.*Auto/);
  }
  assert.equal(calls.length, 3, 'Each request fails once without relaxing its exact constraints');
  assert.match(inputCaptureError({ name: 'OverconstrainedError', constraint: 'deviceId' }), /selected input is unavailable/);
});

test('missing or busy selected hardware fails without retrying the default webcam', async t => {
  const calls: MediaStreamConstraints[] = [];
  devices(t, async constraints => { calls.push(constraints); throw new DOMException('Driver detail', 'OverconstrainedError'); });
  await assert.rejects(openDeviceCapture('camera', { videoDeviceId: 'removed-card' }), /selected input is unavailable/);
  assert.equal(calls.length, 1); assert.deepEqual((calls[0].video as MediaTrackConstraints).deviceId, { exact: 'removed-card' });
  assert.match(inputCaptureError({ name: 'NotReadableError' }), /Close other apps/);
  assert.match(inputCaptureError({ name: 'NotAllowedError' }), /system privacy settings/);
});

test('partial camera captures release every track and report the missing video or requested audio', async t => {
  const video = track('video'), audio = track('audio'); let feed = stream(audio);
  devices(t, async () => feed);
  await assert.rejects(openDeviceCapture('camera'), /no live video track/); assert.equal(audio.stops, 1);
  feed = stream(video);
  await assert.rejects(openDeviceCapture('camera', { includeAudio: true }), /no live audio track/); assert.equal(video.stops, 1);
});

test('camera readiness requires a live unmuted video track and decoded pixels, independently of audio', () => {
  const video = track('video'), audio = track('audio'), feed = stream(video, audio);
  const picture = { readyState: 2, videoWidth: 1280, videoHeight: 720 };
  assert.equal(liveInputStatus('camera', feed, null), 'loading');
  assert.equal(liveInputStatus('camera', feed, { ...picture, readyState: 1 }), 'loading');
  assert.equal(liveInputStatus('camera', feed, { ...picture, videoWidth: 0 }), 'loading');
  assert.equal(liveInputStatus('camera', feed, picture), 'ready');
  video.muted = true; assert.equal(liveInputStatus('camera', feed, picture), 'loading');
  video.stop(); assert.equal(liveInputStatus('camera', feed, picture), 'missing', 'Live HDMI audio cannot mask a lost camera track');
  assert.equal(liveInputStatus('microphone', feed), 'ready');
  assert.equal(liveInputStatus('screen', stream(audio), picture), 'missing');
  assert.equal(liveInputStatus('camera', null, picture), 'missing');
});

type Format = { width: number; height: number; frameRate: number };
/** A capture device whose first negotiated format is slow; a smoother one exists only if `smooth` is given. */
function formatTrack(first: Format, smooth?: Format) {
  let current = first;
  return { kind: 'video', readyState: 'live', muted: false, stops: 0, contentHint: '', applied: [] as MediaTrackConstraints[],
    stop() { this.stops++; this.readyState = 'ended'; },
    getSettings: () => ({ ...current }),
    async applyConstraints(constraints: MediaTrackConstraints) {
      this.applied.push(constraints);
      if (!smooth) throw { name: 'OverconstrainedError', constraint: 'frameRate' };
      current = smooth;
    } };
}

test('Auto replaces a slideshow format (1080p at 5 fps over a slow USB link) with a smooth one and explains why', async t => {
  const video = formatTrack({ width: 1920, height: 1080, frameRate: 5 }, { width: 640, height: 480, frameRate: 30 });
  const feed = stream(video as any), calls: MediaStreamConstraints[] = [];
  devices(t, async constraints => { calls.push(constraints); return feed; });
  assert.equal(await openDeviceCapture('camera', { videoDeviceId: 'rodecaster' }), feed);
  assert.equal(calls.length, 1, 'The device is opened once');
  assert.equal((calls[0].video as any).frameRate.min, undefined, 'The first request still lets fixed-mode cards negotiate');
  assert.deepEqual(video.applied, [{ width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, min: 20 } }]);
  assert.deepEqual(avoidedCameraFormat(video as unknown as MediaStreamTrack), { width: 1920, height: 1080, frameRate: 5 });
  assert.equal(video.contentHint, 'motion');
  assert.equal(video.stops, 0);
  const clone = {} as MediaStreamTrack;
  carryCameraFormatNote(video as unknown as MediaStreamTrack, clone);
  assert.deepEqual(avoidedCameraFormat(clone), { width: 1920, height: 1080, frameRate: 5 }, 'Preview copies keep the explanation');
});

test('Auto keeps the only available format, and explicit or already smooth formats are never changed', async t => {
  const onlySlow = formatTrack({ width: 1920, height: 1080, frameRate: 5 });
  devices(t, async () => stream(onlySlow as any));
  await openDeviceCapture('camera', { videoDeviceId: 'slow' });
  assert.equal(onlySlow.applied.length, 1);
  assert.deepEqual(onlySlow.getSettings(), { width: 1920, height: 1080, frameRate: 5 });
  assert.equal(avoidedCameraFormat(onlySlow as unknown as MediaStreamTrack), undefined);
  assert.equal(onlySlow.stops, 0, 'A failed upgrade keeps the working capture');

  const explicit = formatTrack({ width: 1920, height: 1080, frameRate: 5 }, { width: 640, height: 480, frameRate: 30 });
  devices(t, async () => stream(explicit as any));
  await openDeviceCapture('camera', { videoDeviceId: 'chosen', frameRate: 5 });
  assert.equal(explicit.applied.length, 0, 'A chosen frame rate is respected');

  const smooth = formatTrack({ width: 1920, height: 1080, frameRate: 25 }, { width: 640, height: 480, frameRate: 30 });
  devices(t, async () => stream(smooth as any));
  await openDeviceCapture('camera', { videoDeviceId: 'pal' });
  assert.equal(smooth.applied.length, 0, '25 fps is already smooth');
});

test('a higher frame rate at the same size needs no reduced-quality note', async t => {
  const video = formatTrack({ width: 1280, height: 720, frameRate: 10 }, { width: 1280, height: 720, frameRate: 30 });
  devices(t, async () => stream(video as any));
  await openDeviceCapture('camera', { videoDeviceId: 'card' });
  assert.equal(video.getSettings().frameRate, 30);
  assert.equal(avoidedCameraFormat(video as unknown as MediaStreamTrack), undefined);
});
