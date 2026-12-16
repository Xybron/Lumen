/**
 * Global camera-motion estimate between two small frames. Frames are high-pass
 * luma ("detail"), so exposure changes and lighting fades do not read as
 * motion. A coarse search over a half-size pyramid level finds the pan, a
 * fine search refines it, and the speaker's region is excluded so their own
 * movement is never mistaken for the camera operator's.
 */

export interface DetailFrame { width: number; height: number; data: Float32Array }
/** Normalized (0–1) rectangle in the previous frame to leave out of matching. */
export interface ExcludeRect { x0: number; y0: number; x1: number; y1: number }
export interface ShiftEstimate {
  /** Content movement from the previous frame to this one, normalized by width/height. */
  dx: number;
  dy: number;
  confidence: number;
}

interface PixelRect { x0: number; y0: number; x1: number; y1: number }

const COARSE_RANGE_X = 9;
const COARSE_RANGE_Y = 6;
const FINE_RANGE = 2;
const MIN_CONTRAST = 0.12;
const MAX_RESIDUAL = 0.85;
const DEADBAND_PX = 0.18;
const MIN_COVERAGE = 0.18;

export function lumaFromRgba(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) luma[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  return luma;
}

/** Luma minus its 5 × 5 box blur: edges and texture without overall brightness. */
export function detailFrame(luma: Float32Array, width: number, height: number): DetailFrame {
  const horizontal = new Float32Array(luma.length), data = new Float32Array(luma.length);
  const radius = 2;
  for (let y = 0; y < height; y++) blurLine(luma, horizontal, y * width, 1, width, radius);
  for (let x = 0; x < width; x++) blurLine(horizontal, data, x, width, height, radius);
  for (let i = 0; i < data.length; i++) data[i] = luma[i] - data[i];
  return { width, height, data };
}

function blurLine(source: Float32Array, target: Float32Array, start: number, stride: number, length: number, radius: number) {
  let sum = 0;
  const at = (index: number) => source[start + Math.max(0, Math.min(length - 1, index)) * stride];
  for (let i = -radius; i <= radius; i++) sum += at(i);
  for (let i = 0; i < length; i++) {
    target[start + i * stride] = sum / (radius * 2 + 1);
    sum += at(i + radius + 1) - at(i - radius);
  }
}

function halfSize(frame: DetailFrame): DetailFrame {
  const width = frame.width >> 1, height = frame.height >> 1, data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * 2 * frame.width + x * 2;
      data[y * width + x] = (frame.data[i] + frame.data[i + 1] + frame.data[i + frame.width] + frame.data[i + frame.width + 1]) / 4;
    }
  }
  return { width, height, data };
}

function pixelRect(rect: ExcludeRect | null | undefined, width: number, height: number): PixelRect | null {
  if (!rect) return null;
  return { x0: Math.floor(rect.x0 * width), y0: Math.floor(rect.y0 * height), x1: Math.ceil(rect.x1 * width), y1: Math.ceil(rect.y1 * height) };
}

interface Cost { value: number; coverage: number }

function matchCost(prev: DetailFrame, curr: DetailFrame, ox: number, oy: number, margin: { x: number; y: number }, exclude: PixelRect | null): Cost {
  const { width, height } = prev, a = prev.data, b = curr.data;
  let sum = 0, count = 0, total = 0;
  for (let y = margin.y; y < height - margin.y; y++) {
    const row = y * width, shifted = (y + oy) * width + ox;
    const masked = !!exclude && y >= exclude.y0 && y < exclude.y1;
    for (let x = margin.x; x < width - margin.x; x++) {
      total++;
      if (masked && x >= exclude!.x0 && x < exclude!.x1) continue;
      sum += Math.abs(a[row + x] - b[shifted + x]);
      count++;
    }
  }
  return { value: count ? sum / count : Infinity, coverage: total ? count / total : 0 };
}

/** Equiangular sub-pixel fit, suited to the V-shaped minimum of absolute differences. */
function subPixel(left: number, centre: number, right: number): number {
  const denominator = Math.max(left, right) - centre;
  if (!Number.isFinite(denominator) || denominator <= 1e-9) return 0;
  return Math.max(-0.5, Math.min(0.5, (left - right) / (2 * denominator)));
}

function meanAbs(frame: DetailFrame, exclude: PixelRect | null): number {
  let sum = 0, count = 0;
  for (let y = 0; y < frame.height; y++) {
    const masked = !!exclude && y >= exclude.y0 && y < exclude.y1;
    for (let x = 0; x < frame.width; x++) {
      if (masked && x >= exclude!.x0 && x < exclude!.x1) continue;
      sum += Math.abs(frame.data[y * frame.width + x]); count++;
    }
  }
  return count ? sum / count : 0;
}

/** Returns null when the frames cannot be matched reliably (flat picture, cut, mostly speaker). */
export function estimateShift(prev: DetailFrame, curr: DetailFrame, exclude?: ExcludeRect | null): ShiftEstimate | null {
  if (prev.width !== curr.width || prev.height !== curr.height || prev.width < 32 || prev.height < 24) return null;
  const coarsePrev = halfSize(prev), coarseCurr = halfSize(curr);
  const coarseExclude = pixelRect(exclude, coarsePrev.width, coarsePrev.height);
  const coarseMargin = { x: COARSE_RANGE_X, y: COARSE_RANGE_Y };
  let best = { x: 0, y: 0, value: Infinity }, sum = 0, samples = 0, coverage = 1;
  for (let oy = -COARSE_RANGE_Y; oy <= COARSE_RANGE_Y; oy++) {
    for (let ox = -COARSE_RANGE_X; ox <= COARSE_RANGE_X; ox++) {
      const cost = matchCost(coarsePrev, coarseCurr, ox, oy, coarseMargin, coarseExclude);
      coverage = cost.coverage;
      if (!Number.isFinite(cost.value)) continue;
      sum += cost.value; samples++;
      if (cost.value < best.value) best = { x: ox, y: oy, value: cost.value };
    }
  }
  if (!samples || coverage < MIN_COVERAGE) return null;
  const mean = sum / samples, contrast = mean > 0 ? (mean - best.value) / mean : 0;
  const fineExclude = pixelRect(exclude, prev.width, prev.height);
  const signal = meanAbs(prev, fineExclude);
  if (contrast < MIN_CONTRAST || signal <= 0 || best.value / signal > MAX_RESIDUAL * 2) return null;

  const fineMargin = { x: COARSE_RANGE_X * 2 + FINE_RANGE + 1, y: COARSE_RANGE_Y * 2 + FINE_RANGE + 1 };
  const costs = new Map<string, number>();
  const costAt = (x: number, y: number) => {
    const key = `${x},${y}`;
    let value = costs.get(key);
    if (value === undefined) { value = matchCost(prev, curr, x, y, fineMargin, fineExclude).value; costs.set(key, value); }
    return value;
  };
  let fine = { x: best.x * 2, y: best.y * 2, value: Infinity };
  for (let oy = best.y * 2 - FINE_RANGE; oy <= best.y * 2 + FINE_RANGE; oy++) {
    for (let ox = best.x * 2 - FINE_RANGE; ox <= best.x * 2 + FINE_RANGE; ox++) {
      const value = costAt(ox, oy);
      if (value < fine.value) fine = { x: ox, y: oy, value };
    }
  }
  if (!Number.isFinite(fine.value) || fine.value / signal > MAX_RESIDUAL) return null;
  let dx = fine.x + subPixel(costAt(fine.x - 1, fine.y), fine.value, costAt(fine.x + 1, fine.y));
  let dy = fine.y + subPixel(costAt(fine.x, fine.y - 1), fine.value, costAt(fine.x, fine.y + 1));
  if (Math.abs(dx) < DEADBAND_PX) dx = 0;
  if (Math.abs(dy) < DEADBAND_PX) dy = 0;
  return { dx: dx / prev.width, dy: dy / prev.height, confidence: Math.min(1, contrast / 0.5) };
}
