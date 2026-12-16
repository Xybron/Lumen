import { detailFrame, lumaFromRgba, type DetailFrame } from './motion-estimator';

const SAMPLE_WIDTH = 128;

type SamplerContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Reads a tiny grayscale copy of the current video frame for camera-motion matching. */
export class FrameSampler {
  private context: SamplerContext | null = null;

  sample(video: HTMLVideoElement): DetailFrame | null {
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
    const width = SAMPLE_WIDTH;
    // Even dimensions keep the half-size pyramid level aligned.
    const height = Math.max(32, Math.min(128, Math.round(width * video.videoHeight / video.videoWidth))) & ~1;
    const context = this.contextFor(width, height);
    if (!context) return null;
    try {
      context.drawImage(video, 0, 0, width, height);
      const pixels = context.getImageData(0, 0, width, height).data;
      return detailFrame(lumaFromRgba(pixels, width, height), width, height);
    } catch {
      return null; // A frame that is not decodable yet, or a source that just closed.
    }
  }

  private contextFor(width: number, height: number): SamplerContext | null {
    const canvas = this.context?.canvas;
    if (canvas && canvas.width === width && canvas.height === height) return this.context;
    if (canvas) { canvas.width = width; canvas.height = height; return this.context; }
    const surface = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
    this.context = surface.getContext('2d', { willReadFrequently: true, alpha: false }) as SamplerContext | null;
    return this.context;
  }
}
