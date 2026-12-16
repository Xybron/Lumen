// One detection worker per tracked camera. Pose inference (about 15–30 ms on
// the CPU) stays off the Program thread; the renderer sends a small square crop
// ten times a second and receives only landmark coordinates back. Image mode:
// the crop follows the speaker, so no state is carried between calls.
import { PoseLandmarker } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import type { PoseWorkerRequest, PoseWorkerResponse } from './pose-protocol';

const port = self as unknown as {
  onmessage: ((event: MessageEvent<PoseWorkerRequest>) => void) | null;
  postMessage(message: PoseWorkerResponse): void;
};
let landmarker: PoseLandmarker | null = null;

async function initialise(modelUrl: string) {
  const response = await fetch(modelUrl);
  // A missing static file falls through to the app page instead of a 404.
  if (!response.ok || (response.headers.get('content-type') ?? '').includes('text/html')) {
    throw new Error('The speaker detection model is missing from this Lumen build.');
  }
  const model = new Uint8Array(await response.arrayBuffer());
  const origin = self.location.href;
  landmarker = await PoseLandmarker.createFromOptions({
    wasmLoaderPath: new URL(wasmLoaderPath, origin).href,
    wasmBinaryPath: new URL(wasmBinaryPath, origin).href,
  }, {
    baseOptions: { modelAssetBuffer: model, delegate: 'CPU' },
    runningMode: 'IMAGE',
    // A preacher with an interpreter or worship leader beside them: detect
    // several people so the tracker can keep following the same one.
    numPoses: 3,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    outputSegmentationMasks: false,
  });
}

function detect(id: number, frame: ImageBitmap) {
  try {
    if (!landmarker) throw new Error('Speaker detection is not ready.');
    const started = performance.now();
    const result = landmarker.detect(frame);
    const poses = result.landmarks.map(points => points.map(point => ({ x: point.x, y: point.y, visibility: point.visibility ?? 0 })));
    port.postMessage({ t: 'result', id, poses, ms: performance.now() - started });
  } catch (error) {
    port.postMessage({ t: 'error', id, message: error instanceof Error ? error.message : String(error) });
  } finally {
    frame.close();
  }
}

port.onmessage = ({ data }) => {
  if (data.t === 'init') {
    void initialise(data.modelUrl).then(
      () => port.postMessage({ t: 'ready' }),
      error => port.postMessage({ t: 'error', message: error instanceof Error ? error.message : String(error) }),
    );
  } else if (data.t === 'detect') detect(data.id, data.frame);
};
