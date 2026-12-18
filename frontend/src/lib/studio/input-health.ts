// Health of the inputs this window captures and publishes to the engine.
// Cameras: the negotiated capture format, the frames the camera actually
// delivered and the frames this window sent towards the engine are separate
// claims; a warning names the weakest of them and how to fix it.
// Sound: an input that delivers complete digital silence is not a quiet room.
// A blocked privacy switch, the wrong endpoint of a multi-output mixer or an
// input muted in the operating system all look like that.
import { accessBlocked, microphoneSettingsSteps, type MediaAccessState } from './media-access';

/** Below this, people moving on camera look like a slideshow. */
export const SMOOTH_CAMERA_FPS = 20;
/** Consecutive measured samples required to raise or clear a warning. */
const SUSTAIN_SAMPLES = 2;
/** Pauses between songs are not silence: only this many silent samples in a row
 * (about 8 s) raise a sound warning. The first sound clears it. */
const SILENT_SAMPLES = 4;

export interface CameraFormat { width: number; height: number; frameRate: number }

export interface InputHealthSample {
  width?: number;
  height?: number;
  /** Frame rate of the format the browser negotiated with the device. */
  formatFps?: number;
  /** Frames the camera delivered during the last second (sender media-source). */
  cameraFps?: number;
  /** Frames this window encoded and sent to the engine during the last second. */
  sentFps?: number;
  /** RTCOutboundRtpStreamStats.qualityLimitationReason of that sender. */
  limitation?: string;
  codec?: string;
  encoder?: string;
  powerEfficientEncoder?: boolean;
  /** The sharper format Auto avoided because it could not run smoothly. */
  avoided?: CameraFormat;
  /** Sound this window sent to the engine since the last sample, 0–1 (RMS of
   * WebRTC's level readings). 0 is complete digital silence. */
  audioLevel?: number;
  /** The operating system's microphone switch, read only while an input is silent. */
  microphoneAccess?: MediaAccessState;
}

export interface InputHealthWarning {
  kind: 'camera' | 'sending' | 'reduced' | 'silent' | 'microphone-blocked';
  /** Short status for the source list. */
  label: string;
  /** One-line fix, for the source list row. */
  hint: string;
  /** Full explanation and the fix, for tooltips, notices and Program health. */
  message: string;
  /** A fix Lumen can open for the operator. */
  action?: 'microphone-settings';
}

const rate = (fps: number) => String(fps >= 10 ? Math.round(fps) : Math.round(fps * 10) / 10);
const size = (width?: number, height?: number) => width && height ? `${width} × ${height}` : '';
const DIRECT_USB = 'Connect it straight to a USB 3 port on this computer with a USB 3 cable, not through a hub';

/** The fps a warning is about: the device format, else the camera's measured delivery. */
function cameraRate(sample: InputHealthSample) {
  const rates = [sample.formatFps, sample.cameraFps].filter((value): value is number => typeof value === 'number' && value > 0);
  return rates.length ? Math.min(...rates) : undefined;
}

const defaultPlatform = () => typeof navigator === 'undefined' ? '' : navigator.platform;

/** A silent input: Lumen measured sound and found none. */
export function soundHealthWarning(name: string, sample: InputHealthSample, platform = defaultPlatform()): InputHealthWarning | null {
  if (sample.audioLevel !== 0) return null;
  const windows = /Win/i.test(platform);
  if (accessBlocked(sample.microphoneAccess)) {
    const system = windows ? 'Windows' : 'macOS';
    return { kind: 'microphone-blocked', label: `${system} is blocking the microphone`, action: 'microphone-settings',
      hint: windows ? 'Turn on microphone access for desktop apps.' : 'Allow Lumen to use the microphone.',
      message: `${name} is connected, but ${system} privacy settings block microphone access, so Lumen receives only silence. ${microphoneSettingsSteps(platform)}. Then reconnect the input in Source settings.` };
  }
  const settings = windows ? 'In Windows Sound settings, check that this input is enabled and its volume is not 0'
    : 'In System Settings › Sound › Input, check that its input level is not at the minimum';
  return { kind: 'silent', label: 'No sound from this input', hint: 'Lumen receives only silence. Check the audio device choice.',
    message: `${name} is connected, but Lumen receives complete silence from it. Check that the device is sending sound to this computer. If it offers several audio inputs, such as Stereo, Multitrack or Chat, choose another one in Source settings. ${settings}, and close other apps that may be holding it.` };
}

export function cameraHealthWarning(name: string, sample: InputHealthSample): InputHealthWarning | null {
  const camera = cameraRate(sample);
  if (camera !== undefined && camera < SMOOTH_CAMERA_FPS) {
    const at = size(sample.width, sample.height);
    return { kind: 'camera', label: `Only ${rate(camera)} fps from camera`, hint: 'Plug it straight into a USB 3 port, not through a hub.',
      message: `${name} is only sending ${rate(camera)} frames per second${at ? ` at ${at}` : ''}, so movement looks choppy on every screen and in the stream. ${DIRECT_USB}. If it is already connected that way, choose a lower resolution in Source settings or check the camera’s own frame-rate setting.` };
  }
  if (sample.sentFps !== undefined && sample.sentFps < SMOOTH_CAMERA_FPS && (camera === undefined || camera >= SMOOTH_CAMERA_FPS)) {
    const from = camera === undefined ? '' : `the camera sends ${rate(camera)} fps, but `;
    const cause = sample.limitation === 'cpu' ? ' because this computer is too busy. Close other apps and any screens you do not need'
      : sample.limitation === 'bandwidth' ? ' because the connection to the engine is limited. Keep the camera on the computer running the engine'
        : '';
    const hint = sample.limitation === 'cpu' ? 'This computer is too busy to send it smoothly.'
      : sample.limitation === 'bandwidth' ? 'The link to the engine is limited.' : 'Frames are lost before Program.';
    return { kind: 'sending', label: `Only ${rate(sample.sentFps)} fps reaching Program`, hint,
      message: `${name}: ${from}only ${rate(sample.sentFps)} fps reach Lumen’s engine${cause}.` };
  }
  if (sample.avoided && sample.width && sample.height) {
    const used = `${size(sample.width, sample.height)}${sample.formatFps ? ` at ${rate(sample.formatFps)} fps` : ''}`;
    return { kind: 'reduced', label: `Reduced to ${size(sample.width, sample.height)} for smooth motion`, hint: 'For full quality, plug it straight into a USB 3 port.',
      message: `${name} only manages ${rate(sample.avoided.frameRate)} fps at ${size(sample.avoided.width, sample.avoided.height)} on this connection, so Lumen is using ${used} to keep movement smooth. For full quality, ${DIRECT_USB.charAt(0).toLowerCase()}${DIRECT_USB.slice(1)}.` };
  }
  return null;
}

/** Missing sound outranks a choppy picture: the stream is unusable without it. */
export function inputHealthWarning(name: string, sample: InputHealthSample, platform = defaultPlatform()): InputHealthWarning | null {
  return soundHealthWarning(name, sample, platform) ?? cameraHealthWarning(name, sample);
}

/** Raises after `raise` agreeing samples (at once when certain) and clears after `clear` healthy ones. */
class Sustained {
  private bad = 0;
  private good = 0;
  value: InputHealthWarning | null = null;
  constructor(private raise: number, private clear: number) {}
  update(candidate: InputHealthWarning | null, certain = false) {
    if (candidate) {
      this.good = 0;
      this.bad++;
      if (certain || this.bad >= this.raise || this.value) this.value = candidate;
    } else {
      this.bad = 0;
      this.good++;
      if (this.good >= this.clear) this.value = null;
    }
    return this.value;
  }
}

/** Ignore single slow seconds (startup, a reconnect, a busy moment): a warning
 * appears or clears only after consecutive samples agree. A low device format
 * or an avoided format is certain and is reported at once, as is silence while
 * the operating system blocks the microphone. A sample without a sound
 * measurement leaves the sound verdict as it was. */
export class InputHealthTracker {
  private entries = new Map<string, { video: Sustained; sound: Sustained }>();
  constructor(private platform = defaultPlatform()) {}
  update(id: string, name: string, sample: InputHealthSample): InputHealthWarning | null {
    const entry = this.entries.get(id) ?? { video: new Sustained(SUSTAIN_SAMPLES, SUSTAIN_SAMPLES), sound: new Sustained(SILENT_SAMPLES, 1) };
    this.entries.set(id, entry);
    const camera = cameraHealthWarning(name, sample);
    const video = entry.video.update(camera, sample.formatFps !== undefined && sample.formatFps < SMOOTH_CAMERA_FPS || camera?.kind === 'reduced');
    let sound = entry.sound.value;
    if (sample.audioLevel !== undefined) {
      const silent = soundHealthWarning(name, sample, this.platform);
      sound = entry.sound.update(silent, silent?.kind === 'microphone-blocked');
    }
    return sound ?? video;
  }
  /** The input has no sound to measure now: drop any verdict about it. */
  forgetSound(id: string) {
    const entry = this.entries.get(id);
    if (entry) entry.sound = new Sustained(SILENT_SAMPLES, 1);
  }
  forget(id: string) { this.entries.delete(id); }
  retain(ids: Iterable<string>) {
    const keep = new Set(ids);
    for (const id of this.entries.keys()) if (!keep.has(id)) this.entries.delete(id);
  }
}

export interface MonitoredInput {
  id: string;
  stream: MediaStream;
  peer: { pc: RTCPeerConnection } | null;
  avoided?: CameraFormat;
}
export interface InputHealthMonitorOptions {
  inputs: () => MonitoredInput[];
  /** Camera name, or undefined for inputs that are not cameras. */
  cameraName: (id: string) => string | undefined;
  /** Name of a device input whose sound is checked (a camera with audio, a
   * microphone), or undefined for inputs that may be silent by design. */
  soundName?: (id: string) => string | undefined;
  /** The operating system's microphone switch, where this app can read it. */
  microphoneAccess?: () => Promise<MediaAccessState | undefined>;
  onUpdate: (samples: Record<string, InputHealthSample>, warnings: Record<string, InputHealthWarning>) => void;
  /** Called once when an input starts warning, or its kind of warning changes. */
  onNewWarning?: (id: string, warning: InputHealthWarning) => void;
  intervalMs?: number;
  platform?: string;
}

const liveTrack = (tracks: MediaStreamTrack[]) => tracks.find(track => track.readyState === 'live');

/** Samples the inputs this window publishes every few seconds while any exist. */
export class InputHealthMonitor {
  private timer: ReturnType<typeof setInterval> | undefined;
  private tracker: InputHealthTracker;
  private reported = new Map<string, InputHealthWarning['kind']>();
  /** Sound totals at the previous sample, per input and peer connection. */
  private soundTotals = new Map<string, { pc: RTCPeerConnection } & AudioTotals>();
  private running = false;
  constructor(private options: InputHealthMonitorOptions) { this.tracker = new InputHealthTracker(options.platform); }
  ensureRunning() {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => { void this.sample(); }, this.options.intervalMs ?? 2000);
  }
  stop() {
    clearInterval(this.timer); this.timer = undefined;
    this.tracker = new InputHealthTracker(this.options.platform); this.reported.clear(); this.soundTotals.clear();
    this.options.onUpdate({}, {});
  }
  async sample() {
    if (this.running) return;
    this.running = true;
    try {
      const inputs = this.options.inputs();
      if (!inputs.length) { this.stop(); return; }
      const samples: Record<string, InputHealthSample> = {}, warnings: Record<string, InputHealthWarning> = {};
      let access: Promise<MediaAccessState | undefined> | undefined;
      for (const input of inputs) {
        const cameraName = this.options.cameraName(input.id), soundName = this.options.soundName?.(input.id);
        const video = cameraName === undefined ? undefined : liveTrack(input.stream.getVideoTracks());
        const audio = soundName === undefined ? undefined : liveTrack(input.stream.getAudioTracks());
        if (!video && !audio) continue;
        const sample: InputHealthSample = {};
        if (video) {
          const settings = video.getSettings();
          Object.assign(sample, { width: settings.width, height: settings.height, formatFps: settings.frameRate, avoided: input.avoided });
        }
        const pc = input.peer?.pc.connectionState === 'connected' ? input.peer.pc : undefined;
        if (pc) {
          try {
            const report = await pc.getStats();
            if (video) Object.assign(sample, publisherVideoStats(report));
            if (audio) {
              const level = this.soundLevel(input.id, pc, publisherAudioTotals(report));
              if (level !== undefined) sample.audioLevel = level;
            }
          } catch { /* A closing peer has no statistics. */ }
        }
        // Sound is judged only while it reaches the engine and can be measured.
        if (!audio || !pc) { this.soundTotals.delete(input.id); this.tracker.forgetSound(input.id); }
        if (sample.audioLevel === 0 && this.options.microphoneAccess) {
          access ??= this.options.microphoneAccess().catch(() => undefined);
          const state = await access;
          if (state) sample.microphoneAccess = state;
        }
        samples[input.id] = sample;
        const warning = this.tracker.update(input.id, (cameraName ?? soundName)!, sample);
        if (!warning) { this.reported.delete(input.id); continue; }
        warnings[input.id] = warning;
        if (this.reported.get(input.id) !== warning.kind) {
          this.reported.set(input.id, warning.kind);
          this.options.onNewWarning?.(input.id, warning);
        }
      }
      const present = Object.keys(samples);
      this.tracker.retain(present);
      for (const id of this.reported.keys()) if (!present.includes(id)) this.reported.delete(id);
      for (const id of this.soundTotals.keys()) if (!present.includes(id)) this.soundTotals.delete(id);
      this.options.onUpdate(samples, warnings);
    } finally { this.running = false; }
  }
  /** Sound since the previous sample on the same connection; undefined until there is one. */
  private soundLevel(id: string, pc: RTCPeerConnection, totals: AudioTotals | undefined) {
    const last = this.soundTotals.get(id);
    if (!totals) { this.soundTotals.delete(id); return undefined; }
    this.soundTotals.set(id, { pc, ...totals });
    if (!last || last.pc !== pc || totals.duration < last.duration || totals.energy < last.energy) return undefined;
    const seconds = totals.duration - last.duration;
    // No audio frames at all while the track is live is silence too.
    const power = seconds > 0 ? (totals.energy - last.energy) / seconds : 0;
    return power > 0 ? Math.max(0.0001, Math.round(Math.sqrt(power) * 10_000) / 10_000) : 0;
  }
}

/** Sender-side measurements of one published camera. Missing statistics stay
 * undefined; they are never reported as zero frames. */
export function publisherVideoStats(report: RTCStatsReport): Partial<InputHealthSample> {
  const result: Partial<InputHealthSample> = {};
  report.forEach(stat => {
    if (stat.kind !== 'video') return;
    if (stat.type === 'media-source' && typeof stat.framesPerSecond === 'number') result.cameraFps = stat.framesPerSecond;
    if (stat.type === 'outbound-rtp') {
      if (typeof stat.framesPerSecond === 'number') result.sentFps = stat.framesPerSecond;
      if (typeof stat.qualityLimitationReason === 'string') result.limitation = stat.qualityLimitationReason;
      if (typeof stat.encoderImplementation === 'string') result.encoder = stat.encoderImplementation;
      if (typeof stat.powerEfficientEncoder === 'boolean') result.powerEfficientEncoder = stat.powerEfficientEncoder;
      const codec = stat.codecId ? report.get(stat.codecId) : undefined;
      if (typeof codec?.mimeType === 'string') result.codec = codec.mimeType;
    }
  });
  return result;
}
export async function readPublisherVideoStats(pc: RTCPeerConnection): Promise<Partial<InputHealthSample>> {
  return publisherVideoStats(await pc.getStats());
}

export interface AudioTotals { energy: number; duration: number }
/** Running totals of the sound a published input delivered (RTCAudioSourceStats). */
export function publisherAudioTotals(report: RTCStatsReport): AudioTotals | undefined {
  let totals: AudioTotals | undefined;
  report.forEach(stat => {
    if (stat.type !== 'media-source' || stat.kind !== 'audio') return;
    if (typeof stat.totalAudioEnergy !== 'number' || typeof stat.totalSamplesDuration !== 'number') return;
    totals = { energy: (totals?.energy ?? 0) + stat.totalAudioEnergy, duration: Math.max(totals?.duration ?? 0, stat.totalSamplesDuration) };
  });
  return totals;
}
