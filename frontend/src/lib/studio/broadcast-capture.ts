// A dedicated, bounded Program transport. It never owns/stops the compositor's
// tracks or the independent recording encoder.
import type { BroadcastProfile } from '../../../../shared/broadcast';

export function streamVideoBitrate(profile: BroadcastProfile) { return profile === '720p' ? 2_500_000 : 4_500_000; }

export function broadcastCaptureSettings(profile: BroadcastProfile) {
  return { profile, width: profile === '720p' ? 1280 : 1920, height: profile === '720p' ? 720 : 1080,
    frameRate: 30, videoBitsPerSecond: profile === '720p' ? 3_000_000 : 6_000_000, audioBitsPerSecond: 192_000 };
}
export function broadcastRecorderOptions(profile: BroadcastProfile, supports = (mime: string) => MediaRecorder.isTypeSupported(mime)): MediaRecorderOptions {
  // The compatibility transport is WebM. Never fall back to a costly VP9 encoder.
  const mimeType = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp8'].find(supports);
  if (!mimeType) throw new Error('This renderer cannot encode the Program stream with VP8.');
  const { videoBitsPerSecond, audioBitsPerSecond } = broadcastCaptureSettings(profile);
  return { mimeType, videoBitsPerSecond, audioBitsPerSecond };
}

/** Where supported, capture exactly when the compositor has finished a frame. */
export function captureCanvasFrames(canvas: HTMLCanvasElement, frameRate: number) {
  try {
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
    if (typeof track?.requestFrame === 'function') return { stream, requestFrame: () => track.requestFrame() };
    stream.getVideoTracks().forEach(video => video.stop());
  } catch { /* Older canvas implementations only accept automatic capture. */ }
  return { stream: canvas.captureStream(frameRate), requestFrame: undefined };
}

export type StreamFrameRate = 15 | 20 | 30;
/** Chooses the optional 720p stream's cadence from one-second Program samples.
 * Stream frames are shed only after a sustained slowdown (two samples below
 * 24 fps), never for one late second, and come back once Program is close to
 * its target (three samples at 27 fps or more). A Program that settles at
 * 27–28 fps therefore streams at its full rate again instead of staying at
 * 15–20 fps for the rest of the service. */
export class StreamCadence {
  private slow = 0;
  private healthy = 0;
  next(current: StreamFrameRate, programFps: number): StreamFrameRate {
    if (programFps < 24) {
      this.healthy = 0;
      if (++this.slow < 2 || current === 15) return current;
      this.slow = 0;
      return current === 30 ? 20 : 15;
    }
    this.slow = 0;
    if (programFps < 27 || current === 30) { this.healthy = 0; return current; }
    if (++this.healthy < 3) return current;
    this.healthy = 0;
    return current === 15 ? 20 : 30;
  }
  reset() { this.slow = this.healthy = 0; }
}

/** One small broadcast-only surface, painted by the compositor's existing tick. */
export class BroadcastVideoSource {
  readonly stream: MediaStream;
  readonly settings: ReturnType<typeof broadcastCaptureSettings>;
  private canvas: HTMLCanvasElement | null = null;
  private context: CanvasRenderingContext2D | null = null;
  private closed = false;
  private requestFrame?: () => void;
  private nextFrameAt: number | null = null;
  private cadence: StreamFrameRate = 30;
  get frameRate(): StreamFrameRate { return this.cadence; }
  setFrameRate(rate: StreamFrameRate) {
    if (rate === this.cadence) return;
    if (this.nextFrameAt !== null) this.nextFrameAt += 1000 / rate - 1000 / this.cadence;
    this.cadence = rate;
  }
  constructor(private source: HTMLCanvasElement, program: MediaStream, profile: BroadcastProfile,
    createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')) {
    this.settings = broadcastCaptureSettings(profile);
    if (profile === '1080p') { this.stream = program; return; }
    const canvas = createCanvas();
    canvas.width = this.settings.width; canvas.height = this.settings.height;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('The streaming canvas is unavailable.');
    this.canvas = canvas; this.context = context;
    // Manual frames let the renderer shed stream work if Program becomes busy.
    // Program's own 30 fps canvas and audio route remain untouched.
    const capture = captureCanvasFrames(canvas, this.settings.frameRate);
    this.stream = capture.stream; this.requestFrame = capture.requestFrame;
    // The existing Program mix is shared, not cloned, reconfigured or owned.
    try {
      for (const track of program.getAudioTracks()) this.stream.addTrack(track);
      this.draw();
    } catch (error) { this.close(); throw error; }
  }
  draw(now = performance.now()) {
    if (this.closed || !this.canvas || !this.context) return;
    const period = 1000 / this.cadence;
    const due = this.nextFrameAt ?? now;
    if (now + 1 < due) return;
    // Keep the clock's phase when a tick is a little late. Anchoring the
    // next frame to this draw makes 20 fps on a 30 fps clock run at 15 fps.
    this.nextFrameAt = due + (Math.floor((now + 1 - due) / period) + 1) * period;
    this.context.drawImage(this.source, 0, 0, this.settings.width, this.settings.height);
    this.requestFrame?.();
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.canvas) {
      // Do not stop shared audio (or 1080p Program) when streaming ends.
      for (const track of this.stream.getVideoTracks()) track.stop();
      this.canvas.width = this.canvas.height = 0;
      this.canvas = null; this.context = null;
    }
  }
}

export interface BroadcastCaptureRecorder {
  readonly state: string;
  readonly videoEncoder?: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onerror: (() => void) | null;
  start(timeslice: number): void;
  stop(): void;
}
export interface BroadcastCaptureOptions {
  createRecorder?: (stream: MediaStream, profile: BroadcastProfile) => BroadcastCaptureRecorder;
  upload: (id: string, sequence: number, data: Blob, signal: AbortSignal) => Promise<unknown>;
  onFailure: (id: string, message: string) => Promise<unknown> | void;
  /** Everything the encoder delivers, as it comes. */
  onDelivered?: (data: Blob) => void;
  maxQueuedBytes?: number;
  maxChunkBytes?: number;
  requestTimeoutMs?: number;
  retryDelayMs?: number;
}
function recorderFor(stream: MediaStream, profile: BroadcastProfile): BroadcastCaptureRecorder {
  return new MediaRecorder(stream, broadcastRecorderOptions(profile)) as unknown as BroadcastCaptureRecorder;
}
export interface BroadcastCaptureSource { stream: MediaStream; release?: () => void; }
interface Capture {
  id: string; recorder: BroadcastCaptureRecorder; controller: AbortController;
  queued: number; sequence: number; chain: Promise<void>; stopped: boolean; release: () => void;
  settings: ReturnType<typeof broadcastCaptureSettings>;
}
export class ProgramBroadcastCapture {
  private current: Capture | null = null;
  constructor(private options: BroadcastCaptureOptions) {}
  get videoEncoder() { return this.current?.recorder.videoEncoder ?? null; }
  get activeId() { return this.current?.id ?? null; }
  get queuedBytes() { return this.current?.queued ?? 0; }
  get settings() {
    const active = this.current;
    if (!active) return null;
    const mode = active.recorder.videoEncoder;
    if (mode === 'worker-hardware' || mode === 'worker-software') {
      return { ...active.settings, videoBitsPerSecond: streamVideoBitrate(active.settings.profile),
        audioBitsPerSecond: 48000 * 2 * 16, audioCodec: 'pcm-s16' };
    }
    return active.settings;
  }
  start(id: string, source: MediaStream | (() => BroadcastCaptureSource), profile: BroadcastProfile = '1080p') {
    if (this.current?.id === id) return;
    this.stop();
    let capture: Capture | undefined;
    let release: () => void = () => {};
    try {
      const input = typeof source === 'function' ? source() : { stream: source };
      let released = false;
      release = () => { if (!released) { released = true; try { input.release?.(); } catch { /* Teardown must not affect production. */ } } };
      const recorder = (this.options.createRecorder ?? recorderFor)(input.stream, profile);
      capture = { id, recorder, controller: new AbortController(), queued: 0, sequence: 0, chain: Promise.resolve(), stopped: false, release, settings: broadcastCaptureSettings(profile) };
      this.current = capture;
      const active = capture;
      recorder.ondataavailable = event => this.queue(active, event.data);
      recorder.onerror = () => this.fail(active, 'The streaming encoder stopped. Local recording is independent.');
      recorder.start(500);
    } catch {
      if (capture) this.fail(capture, 'The Program feed could not start streaming. Local recording is independent.');
      else { release(); void Promise.resolve().then(() => this.options.onFailure(id, 'The Program feed could not start streaming. Local recording is independent.')).catch(() => {}); }
    }
  }
  stop(id?: string) {
    const active = this.current;
    if (!active || id && active.id !== id) return;
    this.current = null; active.stopped = true; active.controller.abort();
    active.recorder.ondataavailable = null; active.recorder.onerror = null;
    try { if (active.recorder.state !== 'inactive') active.recorder.stop(); } catch { /* Encoder already stopped. */ }
    active.release();
  }
  private fail(active: Capture, message: string) {
    if (active.stopped || this.current !== active) return;
    this.stop(active.id);
    void Promise.resolve().then(() => this.options.onFailure(active.id, message)).catch(() => {});
  }
  private queue(active: Capture, data: Blob) {
    if (active.stopped || this.current !== active || !data.size) return;
    this.options.onDelivered?.(data);
    if (data.size > (this.options.maxChunkBytes ?? 8 * 1024 * 1024) || active.queued + data.size > (this.options.maxQueuedBytes ?? 16 * 1024 * 1024)) {
      this.fail(active, 'The streaming connection is too slow. Streaming stopped to protect Program and local recording.'); return;
    }
    active.queued += data.size;
    const sequence = active.sequence++;
    active.chain = active.chain.then(async () => {
      if (active.stopped) return;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (active.stopped) return;
        const request = new AbortController(), abort = () => request.abort();
        // The station permits a bounded 16-second drain only while its encoder
        // still makes progress. Do not retry that same in-flight chunk at 8s.
        const timeout = setTimeout(abort, this.options.requestTimeoutMs ?? 25_000);
        active.controller.signal.addEventListener('abort', abort, { once: true });
        try {
          await this.withAbort(this.options.upload(active.id, sequence, data, request.signal), request.signal);
          active.queued -= data.size; return;
        } catch {
          if (active.stopped) return;
          if (attempt) throw new Error('The station could not accept the Program stream. Streaming stopped; local recording is independent.');
        } finally { clearTimeout(timeout); active.controller.signal.removeEventListener('abort', abort); }
        await this.delay(this.options.retryDelayMs ?? 250, active.controller.signal);
      }
    }).catch(error => this.fail(active, (error as Error).message));
  }
  private withAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
      const abort = () => reject(new Error('The streaming connection was interrupted.'));
      if (signal.aborted) { operation.catch(() => {}); abort(); return; }
      signal.addEventListener('abort', abort, { once: true });
      operation.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
    });
  }
  private delay(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise(resolve => {
      if (signal.aborted) { resolve(); return; }
      const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, ms); signal.addEventListener('abort', done, { once: true });
    });
  }
}
