import type { ClipFormat } from '../../../shared/clips';

/** Export frame size at 1080p, matching backend CLIP_SIZES. */
export const FRAME_SIZES: Record<ClipFormat, readonly [number, number]> = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080] };
const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
/** The export's pixel box for an item, so a preview canvas wraps text exactly as the export does. */
export function exportBox(format: ClipFormat, width: number, height: number) {
  const [frameWidth, frameHeight] = FRAME_SIZES[format];
  return { width: even(frameWidth * width), height: even(frameHeight * height), frameHeight };
}
