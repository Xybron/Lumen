import type { PosePoint } from './subject';

export type PoseWorkerRequest =
  | { t: 'init'; modelUrl: string }
  | { t: 'detect'; id: number; frame: ImageBitmap };

export type PoseWorkerResponse =
  | { t: 'ready' }
  | { t: 'result'; id: number; poses: PosePoint[][]; ms: number }
  | { t: 'error'; id?: number; message: string };
