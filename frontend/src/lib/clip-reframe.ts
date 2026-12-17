import type { ClipFormat, ClipReframe, ClipReframeKeyframe, ClipTimelineItem } from '../../../shared/clips';
import { PoseDetector } from './studio/speaker-tracking/pose-detector';
import { observePose, selectSubject, type SubjectObservation } from './studio/speaker-tracking/subject';

export const MAX_REFRAME_KEYFRAMES = 4000;
const SAMPLE_MS = 400;
const DETECT_WIDTH = 640;
const LOST_AFTER_MS = 2400;

/** The speaker's horizontal centre at a source time, following the contract in shared/clips.d.ts. */
export function reframeCentre(reframe: ClipReframe | undefined, sourceMs: number): number | null {
  const frames = reframe?.keyframes;
  if (!frames?.length) return null;
  if (sourceMs <= frames[0]!.atMs) return frames[0]!.x;
  const last = frames[frames.length - 1]!;
  if (sourceMs >= last.atMs) return last.x;
  let low = 0, high = frames.length - 1;
  while (high - low > 1) { const middle = (low + high) >> 1; if (frames[middle]!.atMs <= sourceMs) low = middle; else high = middle; }
  const a = frames[low]!, b = frames[high]!, progress = (sourceMs - a.atMs) / Math.max(1, b.atMs - a.atMs);
  return a.x + (b.x - a.x) * progress;
}
/** Fraction of the source width a cover crop shows inside the item's box. */
export function visibleWidth(item: Pick<ClipTimelineItem, 'width' | 'height' | 'fit'>, format: ClipFormat, sourceAspect: number) {
  if (item.fit !== 'cover') return 1;
  const [w, h] = format.split(':').map(Number) as [number, number];
  const boxAspect = (w * item.width) / (h * item.height);
  return Math.min(1, boxAspect / sourceAspect);
}
/** objectPosition / crop position (0–1) that centres the crop on `centre`. */
export function cropPosition(centre: number, visible: number) {
  if (visible >= .999) return .5;
  return Math.min(1, Math.max(0, (centre - visible / 2) / (1 - visible)));
}
export function framedPositionX(item: ClipTimelineItem, format: ClipFormat, sourceAspect: number, timelineMs: number) {
  const centre = reframeCentre(item.reframe, item.inMs + Math.max(0, timelineMs - item.startMs));
  return centre === null ? item.positionX : cropPosition(centre, visibleWidth(item, format, sourceAspect));
}
export const canReframe = (item: ClipTimelineItem, format: ClipFormat, sourceAspect = 16 / 9) => item.kind === 'video' && visibleWidth(item, format, sourceAspect) < .97;

interface Sample { atMs: number; x: number | null }

/**
 * A calm virtual camera operator: hold still while the speaker moves within a
 * comfort zone, then pan smoothly (never faster than a real operator would) to
 * bring them back to the middle. Outputs few keyframes: holds and pans.
 */
export function cameraPath(samples: readonly Sample[], visible: number): ClipReframeKeyframe[] {
  if (!samples.length) return [];
  // Fill gaps (no detection) by holding the last seen position, then the first seen one.
  const firstSeen = samples.find(sample => sample.x !== null)?.x ?? .5;
  let held = firstSeen;
  const filled = samples.map(sample => { if (sample.x !== null) held = sample.x; return { atMs: sample.atMs, x: held }; });
  // A median of five removes single-frame detection jumps (a raised arm, a passer-by).
  const steady = filled.map((sample, index) => {
    const window = filled.slice(Math.max(0, index - 2), index + 3).map(value => value.x).sort((a, b) => a - b);
    return { atMs: sample.atMs, x: window[Math.floor(window.length / 2)]! };
  });
  const comfort = Math.max(.015, visible * .14), maxSpeed = Math.max(.08, visible * 1.1) / 1000;
  let camera = steady[0]!.x, velocity = 0;
  const path: ClipReframeKeyframe[] = [{ atMs: steady[0]!.atMs, x: round(camera) }];
  for (let index = 1; index < steady.length; index++) {
    const sample = steady[index]!, dt = Math.max(1, sample.atMs - steady[index - 1]!.atMs);
    const offset = sample.x - camera;
    // Outside the comfort zone, aim to re-centre; inside it, ease to a stop.
    const target = Math.abs(offset) > comfort ? offset : offset * .15;
    const desired = Math.max(-maxSpeed, Math.min(maxSpeed, target / 700));
    velocity += (desired - velocity) * Math.min(1, dt / 500);
    camera = Math.max(0, Math.min(1, camera + velocity * dt));
    path.push({ atMs: sample.atMs, x: round(camera) });
  }
  return simplify(path, Math.max(.002, visible * .012)).slice(0, MAX_REFRAME_KEYFRAMES);
}
const round = (value: number) => Math.round(value * 10000) / 10000;
/** Ramer–Douglas–Peucker on x over time: drops keyframes a straight pan already covers. */
export function simplify(points: ClipReframeKeyframe[], tolerance: number): ClipReframeKeyframe[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length); keep[0] = 1; keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!, a = points[first]!, b = points[last]!;
    let worst = 0, index = -1;
    for (let i = first + 1; i < last; i++) {
      const p = points[i]!, expected = a.x + (b.x - a.x) * ((p.atMs - a.atMs) / Math.max(1, b.atMs - a.atMs)), distance = Math.abs(p.x - expected);
      if (distance > worst) { worst = distance; index = i; }
    }
    if (index > 0 && worst > tolerance) { keep[index] = 1; stack.push([first, index], [index, last]); }
  }
  return points.filter((_, index) => keep[index]);
}

function seek(video: HTMLVideoElement, seconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const done = () => { cleanup(); resolve(); }, fail = () => { cleanup(); reject(new Error('The recording could not be read for speaker framing.')); };
    const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = window.setTimeout(fail, 8000);
    function cleanup() { clearTimeout(timer); video.removeEventListener('seeked', done); video.removeEventListener('error', fail); signal.removeEventListener('abort', abort); }
    video.addEventListener('seeked', done, { once: true }); video.addEventListener('error', fail, { once: true }); signal.addEventListener('abort', abort, { once: true });
    video.currentTime = seconds;
  });
}
function loaded(video: HTMLVideoElement, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (video.readyState >= 1) { resolve(); return; }
    const timer = window.setTimeout(() => reject(new Error('The recording did not load for speaker framing.')), 15000);
    video.addEventListener('loadedmetadata', () => { clearTimeout(timer); resolve(); }, { once: true });
    video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('The recording could not be opened for speaker framing.')); }, { once: true });
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); }, { once: true });
  });
}
async function ready(detector: PoseDetector, signal: AbortSignal) {
  const started = performance.now();
  while (detector.state === 'loading') {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (performance.now() - started > 20000) throw new Error('Speaker detection took too long to start.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (detector.state === 'error') throw new Error(detector.error || 'Speaker detection is unavailable in this browser.');
}

export interface SpeakerAnalysis { paths: ClipReframeKeyframe[][]; sourceAspect: number; found: number; samples: number }
/**
 * Find the speaker through source ranges of one video (source milliseconds)
 * and return one framing path per range, so a pan never drifts across a cut.
 * Runs in this browser with the same pose model as Studio's live speaker
 * tracking; the station's media worker is not used.
 */
export async function analyzeSpeaker(url: string, ranges: readonly { startMs: number; endMs: number }[], options: { format: ClipFormat; item?: Pick<ClipTimelineItem, 'width' | 'height' | 'fit'>; signal: AbortSignal; onProgress?: (fraction: number) => void }): Promise<SpeakerAnalysis> {
  const { signal } = options;
  const video = document.createElement('video');
  video.muted = true; video.preload = 'auto'; video.playsInline = true; video.src = url;
  const detector = new PoseDetector();
  try {
    await loaded(video, signal); await ready(detector, signal);
    const sourceAspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
    const aspect = video.videoHeight / Math.max(1, video.videoWidth);
    const visible = visibleWidth(options.item ?? { width: 1, height: 1, fit: 'cover' }, options.format, sourceAspect);
    const plans = ranges.map(range => { const list: number[] = []; for (let at = range.startMs; at < range.endMs; at += SAMPLE_MS) list.push(at); list.push(Math.max(range.startMs, range.endMs - 1)); return list; });
    const total = plans.reduce((sum, list) => sum + list.length, 0);
    const paths: ClipReframeKeyframe[][] = [];
    let done = 0, found = 0;
    for (const times of plans) {
      const samples: Sample[] = [];
      let subject: SubjectObservation | null = null, lastSeen = -Infinity;
      for (const atMs of times) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        await seek(video, atMs / 1000, signal);
        const frame = await createImageBitmap(video, { resizeWidth: DETECT_WIDTH, resizeHeight: Math.round(DETECT_WIDTH * aspect), resizeQuality: 'medium' });
        const poses = await detector.detect(frame);
        const observations = (poses ?? []).map(points => observePose(points, aspect)).filter((value): value is SubjectObservation => !!value);
        // Keep following the same person; re-acquire only after losing them for a while.
        let match = selectSubject(observations, atMs - lastSeen < LOST_AFTER_MS ? subject : null);
        if (!match && atMs - lastSeen >= LOST_AFTER_MS) match = selectSubject(observations, null);
        if (match) { subject = match; lastSeen = atMs; found++; }
        samples.push({ atMs: Math.round(atMs), x: match ? match.x : null });
        options.onProgress?.(++done / total);
      }
      paths.push(cameraPath(samples, visible));
    }
    return { paths, sourceAspect, found, samples: total };
  } finally {
    detector.close();
    video.removeAttribute('src'); video.load();
  }
}
