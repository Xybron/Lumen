// Frame-rate health for camera inputs that this window captures and publishes
// to the engine. The negotiated capture format, the frames the camera actually
// delivered and the frames this window sent towards the engine are separate
// claims; a warning names the weakest of them and how to fix it.

/** Below this, people moving on camera look like a slideshow. */
export const SMOOTH_CAMERA_FPS = 20;
/** Consecutive measured samples required to raise or clear a warning. */
const SUSTAIN_SAMPLES = 2;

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
}

export interface InputHealthWarning {
  kind: 'camera' | 'sending' | 'reduced';
  /** Short status for the source list. */
  label: string;
  /** One-line fix, for the source list row. */
  hint: string;
  /** Full explanation and the fix, for tooltips, notices and Program health. */
  message: string;
}

const rate = (fps: number) => String(fps >= 10 ? Math.round(fps) : Math.round(fps * 10) / 10);
const size = (width?: number, height?: number) => width && height ? `${width} × ${height}` : '';
const DIRECT_USB = 'Connect it straight to a USB 3 port on this computer with a USB 3 cable, not through a hub';

/** The fps a warning is about: the device format, else the camera's measured delivery. */
function cameraRate(sample: InputHealthSample) {
  const rates = [sample.formatFps, sample.cameraFps].filter((value): value is number => typeof value === 'number' && value > 0);
  return rates.length ? Math.min(...rates) : undefined;
}

export function inputHealthWarning(name: string, sample: InputHealthSample): InputHealthWarning | null {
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

/** Ignore single slow seconds (startup, a reconnect, a busy moment): a warning
 * appears or clears only after consecutive samples agree. A low device format
 * or an avoided format is certain and is reported at once. */
export class InputHealthTracker {
  private entries = new Map<string, { low: number; good: number; warning: InputHealthWarning | null }>();
  update(id: string, name: string, sample: InputHealthSample): InputHealthWarning | null {
    const entry = this.entries.get(id) ?? { low: 0, good: 0, warning: null };
    this.entries.set(id, entry);
    const candidate = inputHealthWarning(name, sample);
    const certain = sample.formatFps !== undefined && sample.formatFps < SMOOTH_CAMERA_FPS || candidate?.kind === 'reduced';
    if (candidate) {
      entry.good = 0;
      entry.low++;
      if (certain || entry.low >= SUSTAIN_SAMPLES || entry.warning) entry.warning = candidate;
    } else {
      entry.low = 0;
      entry.good++;
      if (entry.good >= SUSTAIN_SAMPLES) entry.warning = null;
    }
    return entry.warning;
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
  onUpdate: (samples: Record<string, InputHealthSample>, warnings: Record<string, InputHealthWarning>) => void;
  /** Called once when an input starts warning, or its kind of warning changes. */
  onNewWarning?: (id: string, warning: InputHealthWarning) => void;
  intervalMs?: number;
}

/** Samples the cameras this window publishes every few seconds while any exist. */
export class InputHealthMonitor {
  private timer: ReturnType<typeof setInterval> | undefined;
  private tracker = new InputHealthTracker();
  private reported = new Map<string, InputHealthWarning['kind']>();
  private running = false;
  constructor(private options: InputHealthMonitorOptions) {}
  ensureRunning() {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => { void this.sample(); }, this.options.intervalMs ?? 2000);
  }
  stop() {
    clearInterval(this.timer); this.timer = undefined;
    this.tracker = new InputHealthTracker(); this.reported.clear();
    this.options.onUpdate({}, {});
  }
  async sample() {
    if (this.running) return;
    this.running = true;
    try {
      const cameras = this.options.inputs().filter(input => this.options.cameraName(input.id) !== undefined);
      if (!cameras.length && !this.options.inputs().length) { this.stop(); return; }
      const samples: Record<string, InputHealthSample> = {}, warnings: Record<string, InputHealthWarning> = {};
      for (const input of cameras) {
        const track = input.stream.getVideoTracks().find(video => video.readyState === 'live');
        if (!track) continue;
        const settings = track.getSettings();
        const sample: InputHealthSample = { width: settings.width, height: settings.height, formatFps: settings.frameRate, avoided: input.avoided };
        if (input.peer?.pc.connectionState === 'connected') {
          try { Object.assign(sample, await readPublisherVideoStats(input.peer.pc)); } catch { /* A closing peer has no statistics. */ }
        }
        samples[input.id] = sample;
        const warning = this.tracker.update(input.id, this.options.cameraName(input.id)!, sample);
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
      this.options.onUpdate(samples, warnings);
    } finally { this.running = false; }
  }
}

/** Sender-side measurements of one published camera. Missing statistics stay
 * undefined; they are never reported as zero frames. */
export async function readPublisherVideoStats(pc: RTCPeerConnection): Promise<Partial<InputHealthSample>> {
  const report = await pc.getStats();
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
