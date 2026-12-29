import { SMOOTH_CAMERA_FPS, type CameraFormat } from './input-health';
import { isStandIn, realSound } from './input-sound';

export interface InputSelection {
  videoDeviceId?: string;
  audioDeviceId?: string;
  includeAudio?: boolean;
  width?: number;
  height?: number;
  frameRate?: number;
}

/** Auto lets fixed-mode HDMI adapters negotiate. Explicit choices must succeed
 * as requested so the preview never silently uses a different format. */
export function cameraVideoConstraints(selection: InputSelection = {}): MediaTrackConstraints {
  return {
    width: selection.width === undefined ? { ideal: 1920 } : { exact: selection.width },
    height: selection.height === undefined ? { ideal: 1080 } : { exact: selection.height },
    frameRate: selection.frameRate === undefined ? { ideal: 30 } : { exact: selection.frameRate },
    ...(selection.videoDeviceId ? { deviceId: { exact: selection.videoDeviceId } } : {}),
  };
}

/** Capture cards exposed by the OS use the same device API as webcams. */
export function deviceConstraints(kind: 'camera' | 'microphone', selection: InputSelection = {}): MediaStreamConstraints {
  return {
    video: kind === 'camera' ? cameraVideoConstraints(selection) : false,
    audio: kind === 'microphone' || selection.includeAudio ? {
      echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      ...(selection.audioDeviceId ? { deviceId: { exact: selection.audioDeviceId } } : {}),
    } : false,
  };
}

export function inputCaptureError(cause: unknown): string {
  const { name, constraint } = (cause as { name?: string; constraint?: string } | null) ?? {};
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Allow camera/microphone access in browser and system privacy settings, then reconnect.';
  if (name === 'OverconstrainedError' && ['width', 'height', 'frameRate'].includes(constraint ?? '')) {
    const setting = constraint === 'frameRate' ? 'frame rate' : 'resolution';
    return `The selected ${setting} is not supported with this camera format. Choose another resolution or frame rate, or use Auto.`;
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'The selected input is unavailable. Check the capture card connection and driver, or add a source with another device. No default input was substituted.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'The input could not start. Close other apps using the capture card or camera, check its HDMI signal, then reconnect.';
  return 'Device access failed. Check the input connection, driver and browser permissions, then reconnect.';
}

// Formats Auto declined because they could not run smoothly, keyed by the
// track (and its clones) now using a smoother format.
const avoidedFormats = new WeakMap<MediaStreamTrack, CameraFormat>();
export function avoidedCameraFormat(track: MediaStreamTrack | undefined): CameraFormat | undefined {
  return track ? avoidedFormats.get(track) : undefined;
}
/** Clones made for previews or a separate owned handle keep the explanation. */
export function carryCameraFormatNote(from: MediaStreamTrack, to: MediaStreamTrack) {
  const avoided = avoidedFormats.get(from);
  if (avoided) avoidedFormats.set(to, avoided);
}

/** Auto asks for 1080p30 as a preference. A device on a slow link (USB 2,
 * a hub) can then deliver 1080p at about 5 fps, which looks like a slideshow.
 * Prefer a smooth format the device offers; if there is none, keep the first
 * format unchanged. Explicit frame rates are never altered. */
async function preferSmoothAutoFormat(track: MediaStreamTrack, selection: InputSelection) {
  if (selection.frameRate !== undefined || typeof track.applyConstraints !== 'function') return;
  const first = track.getSettings();
  if (!first.frameRate || first.frameRate >= SMOOTH_CAMERA_FPS) return;
  // The track already belongs to the selected device; only its format changes.
  const { width, height } = cameraVideoConstraints(selection);
  try { await track.applyConstraints({ width, height, frameRate: { ideal: 30, min: SMOOTH_CAMERA_FPS } }); }
  catch { return; /* No smooth format: the original format remains in use and is reported. */ }
  const next = track.getSettings();
  if (!next.frameRate || next.frameRate < SMOOTH_CAMERA_FPS) return;
  // Only a smaller picture needs explaining; the same size at a higher rate is simply better.
  if (first.width && first.height && (!next.width || !next.height || next.width * next.height < first.width * first.height)) {
    avoidedFormats.set(track, { width: first.width, height: first.height, frameRate: first.frameRate });
  }
}

async function listDevices(): Promise<MediaDeviceInfo[]> {
  try { return await navigator.mediaDevices.enumerateDevices(); } catch { return []; }
}
/** Names stay hidden until access is allowed, so the first sound can only be
 * opened as "Default". Swap it for the device itself as soon as it has a name. */
async function keepRealSound(stream: MediaStream) {
  const track = stream.getAudioTracks()[0], opened = track?.getSettings().deviceId;
  const real = isStandIn(opened) ? realSound(await listDevices(), opened) : undefined;
  if (!real) return;
  try {
    const sound = await navigator.mediaDevices.getUserMedia(deviceConstraints('microphone', { audioDeviceId: real.deviceId }));
    stream.removeTrack(track); track.stop();
    for (const next of sound.getAudioTracks()) stream.addTrack(next);
  } catch { /* The same microphone keeps working through "Default". */ }
}

export async function openDeviceCapture(kind: 'camera' | 'microphone', selection: InputSelection = {}): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Device access requires localhost or HTTPS and a browser with camera support.');
  // "Default" follows the computer's sound settings: a headset connected during
  // a service would take over the sound. Open the device behind it instead.
  const unnamed = (kind === 'microphone' || !!selection.includeAudio) && (!selection.audioDeviceId || isStandIn(selection.audioDeviceId));
  if (unnamed) selection = { ...selection, audioDeviceId: realSound(await listDevices(), selection.audioDeviceId)?.deviceId ?? selection.audioDeviceId };
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia(deviceConstraints(kind, selection)); }
  catch (cause) { throw new Error(inputCaptureError(cause)); }
  const live = (tracks: MediaStreamTrack[]) => tracks.some(track => track.readyState === 'live');
  const videoLive = live(stream.getVideoTracks()), audioLive = live(stream.getAudioTracks());
  if (!(kind === 'camera' ? videoLive : audioLive) || (kind === 'camera' && selection.includeAudio && !audioLive)) {
    stream.getTracks().forEach(track => track.stop());
    throw new Error(kind === 'camera' && !videoLive
      ? 'The input returned no live video track. Check the camera, HDMI cable and capture card.'
      : 'The input returned no live audio track. Select an available audio device or add the camera without audio.');
  }
  if (unnamed) await keepRealSound(stream);
  const video = kind === 'camera' ? stream.getVideoTracks().find(track => track.readyState === 'live') : undefined;
  if (video) {
    // Cameras carry people moving; encoders keep frame rate ahead of sharpness.
    try { video.contentHint = 'motion'; } catch { /* Optional hint. */ }
    await preferSmoothAutoFormat(video, selection);
  }
  return stream;
}

/** A live audio track alone does not mean a camera picture has arrived. */
export function liveInputStatus(kind: 'camera' | 'screen' | 'microphone', stream: MediaStream | null,
  picture?: { readyState: number; videoWidth: number; videoHeight: number } | null): 'ready' | 'loading' | 'missing' {
  const tracks = kind === 'microphone' ? stream?.getAudioTracks() : stream?.getVideoTracks();
  const track = tracks?.find(track => track.readyState === 'live');
  if (!track) return 'missing';
  if (track.muted) return 'loading';
  if (kind !== 'microphone' && (!picture || picture.readyState < 2 || !picture.videoWidth || !picture.videoHeight)) return 'loading';
  return 'ready';
}
