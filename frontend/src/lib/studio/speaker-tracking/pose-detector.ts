import type { PoseWorkerRequest, PoseWorkerResponse } from './pose-protocol';
import type { PosePoint } from './subject';

export const POSE_MODEL_PATH = '/vendor/mediapipe/pose_landmarker_lite.task';
const DETECT_TIMEOUT_MS = 3000;

type Pending = { resolve: (poses: PosePoint[][] | null) => void; timer: number };

/** Main-thread handle for one pose worker. A failed worker reports an error; it never throws into Program. */
export class PoseDetector {
  state: 'loading' | 'ready' | 'error' = 'loading';
  error = '';
  /** Recent inference time, for diagnostics. */
  inferenceMs = 0;
  private worker: Worker | null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor(modelUrl = new URL(POSE_MODEL_PATH, location.href).href) {
    try {
      this.worker = new Worker(new URL('./pose-worker.ts', import.meta.url), { type: 'module', name: 'lumen-speaker-tracking' });
    } catch (error) {
      this.worker = null;
      this.fail(error instanceof Error ? error.message : 'Speaker detection could not start.');
      return;
    }
    this.worker.onmessage = ({ data }: MessageEvent<PoseWorkerResponse>) => this.receive(data);
    this.worker.onerror = event => { event.preventDefault(); this.fail(event.message || 'Speaker detection stopped.'); };
    this.post({ t: 'init', modelUrl });
  }

  /** Resolves null when detection is unavailable; the frame is always transferred or closed. */
  detect(frame: ImageBitmap): Promise<PosePoint[][] | null> {
    if (this.state !== 'ready' || !this.worker) { frame.close(); return Promise.resolve(null); }
    const id = this.nextId++;
    return new Promise(resolve => {
      const timer = window.setTimeout(() => { this.pending.delete(id); resolve(null); }, DETECT_TIMEOUT_MS);
      this.pending.set(id, { resolve, timer });
      this.post({ t: 'detect', id, frame }, [frame]);
    });
  }

  close() {
    this.worker?.terminate();
    this.worker = null;
    for (const [id, entry] of this.pending) { clearTimeout(entry.timer); entry.resolve(null); this.pending.delete(id); }
  }

  private post(message: PoseWorkerRequest, transfer: Transferable[] = []) {
    this.worker?.postMessage(message, transfer);
  }

  private receive(message: PoseWorkerResponse) {
    if (message.t === 'ready') { this.state = 'ready'; return; }
    const entry = message.id === undefined ? undefined : this.pending.get(message.id);
    if (entry && message.id !== undefined) { clearTimeout(entry.timer); this.pending.delete(message.id); }
    if (message.t === 'result') {
      this.inferenceMs = message.ms;
      entry?.resolve(message.poses);
    } else if (message.id === undefined) this.fail(message.message);
    else entry?.resolve(null);
  }

  private fail(message: string) {
    this.state = 'error';
    this.error = message.slice(0, 280);
    for (const [id, entry] of this.pending) { clearTimeout(entry.timer); entry.resolve(null); this.pending.delete(id); }
  }
}
