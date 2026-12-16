import type { SpeakerFollowSpeed, SpeakerTrackingStatus } from '../../../../../shared/production';
import { FOLLOW_TUNING, type TrackedView, type VisibleWindow } from './framing';
import { FrameSampler } from './frame-sampler';
import { estimateShift, type DetailFrame } from './motion-estimator';
import { PoseDetector } from './pose-detector';
import { SpeakerLock, type Offset } from './speaker-lock';
import { observePose, selectSubject, type PosePoint, type SubjectObservation } from './subject';
import { VirtualCamera } from './virtual-camera';

const DETECT_INTERVAL_MS = 100;
/** While the speaker walks, or was just missed, detection runs about 15 times a second. */
const DETECT_MOVING_INTERVAL_MS = 66;
/** Walking faster than this (picture widths per second) counts as moving. */
const MOVING_PACE = 0.05;
/** How long after a miss detection keeps its faster rate. */
const RECOVER_MS = 1000;
const DETECT_SIZE = 512;
/**
 * Missed detections for this long mean the speaker is not seen right now, and
 * the status says so. The frame keeps holding their place, which camera-motion
 * compensation keeps current, so a speaker hidden by the pulpit or blurred by
 * a whip pan is picked up again without the picture moving.
 */
const MISSING_AFTER_MS = 2000;
/**
 * Unseen this long, the speaker is forgotten and the whole shot is searched
 * again. Until then only a detection where they were can continue the follow:
 * the frame never swings to a congregant or the camera operator meanwhile.
 */
const FORGET_AFTER_MS = 8000;

/**
 * The pose detector shrinks its input to a square, misses a face narrower
 * than about a twelfth of that square and reports the most prominent people,
 * so a whole 16:9 shot hides a distant speaker behind the congregation's
 * heads. Searching sweeps full-height squares (close shots), smaller squares
 * along the upper part of the shot (a speaker on a stage) and, across the
 * middle of that band, squares small enough for a speaker in a wide shot of
 * the whole room. Centre x and y are fractions of the picture's width and
 * height; size is a fraction of its shorter side.
 */
export const SEARCH_SWEEP: readonly { x: number; y: number; size: number }[] = [
  { x: 0.5, y: 0.5, size: 1 }, { x: 0.5, y: 0.3, size: 0.6 },
  { x: 0, y: 0.5, size: 1 }, { x: 0.2, y: 0.3, size: 0.6 },
  { x: 1, y: 0.5, size: 1 }, { x: 0.8, y: 0.3, size: 0.6 },
  // A face must sit well inside a square to be found: two overlapping rows.
  ...[0.22, 0.36].flatMap(y => [0.35, 0.45, 0.55, 0.65].map(x => ({ x, y, size: 0.22 }))),
];

/** Someone seen while searching: where, with the camera at `offset`, in a frame captured at `at`. */
interface Sighting { subject: SubjectObservation; offset: Offset; at: number }
/** A square crop of the camera picture, in source pixels. */
export interface DetectionCrop { x: number; y: number; size: number }

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * While following, a close crop of about four shoulder widths, however small,
 * keeps the speaker's face large enough for the detector, and is centred on
 * their eye line. Below it the front rows usually fill the shot: any wider,
 * and the detector reports their heads instead of a distant speaker. After a
 * miss, a crop twice as wide (up to full height, reaching lower) finds a
 * speaker who stepped out of the close one or grew in a close-up.
 */
export function detectionCrop(width: number, height: number, subject: Pick<SubjectObservation, 'x' | 'y' | 'size'> | null, sweep: number, wide = false): DetectionCrop {
  const side = Math.min(width, height);
  let size: number, centreX: number, centreY: number;
  if (subject) {
    const close = clamp(subject.size * width * 4, side * 0.15, side * 0.75);
    size = wide ? Math.min(side, close * 2) : close;
    centreX = subject.x * width;
    centreY = subject.y * height + (wide ? size * 0.2 : 0);
  } else {
    const step = SEARCH_SWEEP[sweep % SEARCH_SWEEP.length];
    size = side * step.size;
    centreX = step.x * width;
    centreY = step.y * height;
  }
  return { x: clamp(centreX - size / 2, 0, width - size), y: clamp(centreY - size / 2, 0, height - size), size };
}

/** Landmarks arrive normalized to the crop; tracking works in the whole picture. */
export function fromCrop(points: readonly PosePoint[], crop: DetectionCrop, width: number, height: number): PosePoint[] {
  return points.map(point => ({ x: (crop.x + point.x * crop.size) / width, y: (crop.y + point.y * crop.size) / height, visibility: point.visibility }));
}

function moved(subject: SubjectObservation, dx: number, dy: number): SubjectObservation {
  const { box } = subject;
  return { ...subject, x: subject.x + dx, y: subject.y + dy, box: { x0: box.x0 + dx, y0: box.y0 + dy, x1: box.x1 + dx, y1: box.y1 + dy } };
}

/**
 * Tracks the speaker in one camera. Every Program frame it measures how the
 * operator moved the camera (sub-pixel, from a 128-pixel-wide copy) and moves
 * the virtual frames with the scene. Ten times a second (fifteen while the
 * speaker walks) a pose worker looks at a square crop of the picture where the
 * speaker should be by then; each detection is compared at the camera position
 * it was captured with, so a pan never leaves the lock behind. Searching
 * collects everyone seen across one sweep, then locks onto the most likely
 * speaker. Once locked, it follows only that person, holding their place
 * through missed detections until FORGET_AFTER_MS. Each follow speed that a
 * layer asks for has its own virtual camera, all aimed by the same lock.
 */
export class SpeakerTracker {
  private readonly sampler = new FrameSampler();
  private readonly cameras = new Map<SpeakerFollowSpeed, VirtualCamera>();
  private readonly views = new Map<SpeakerFollowSpeed, TrackedView | null>();
  private readonly detector = new PoseDetector();
  private element: HTMLVideoElement | null = null;
  private previous: DetailFrame | null = null;
  /** Total scene movement in the picture since tracking began (normalized). */
  private offset: Offset = { x: 0, y: 0 };
  private lock: SpeakerLock | null = null;
  private candidates: Sighting[] = [];
  private sweep = 0;
  /** Follow with the full-height crop: the close one last missed the speaker. */
  private wide = false;
  private missedSince: number | null = null;
  /** Locked, but unseen for MISSING_AFTER_MS: the frame holds while detection looks where they were. */
  private missing = false;
  private detecting = false;
  private detectedAt = -Infinity;
  private closed = false;

  constructor(follows: readonly SpeakerFollowSpeed[]) { this.setFollows(follows); }

  /**
   * The follow speeds this camera's layers ask for, Program's first. A speed
   * new to this camera starts at the framing of the one it replaces (`handover`,
   * when Program's own layer changed speed), else of Program's, so changing
   * speed never jumps the picture.
   */
  setFollows(follows: readonly SpeakerFollowSpeed[], handover?: { from: SpeakerFollowSpeed; to: SpeakerFollowSpeed }) {
    const wanted = new Set(follows);
    const from = handover && this.cameras.get(handover.from);
    if (from && handover && wanted.has(handover.to)) this.cameras.set(handover.to, from.copy(FOLLOW_TUNING[handover.to]));
    const model = this.cameras.get(follows[0]) ?? this.cameras.values().next().value;
    for (const follow of wanted) {
      if (!this.cameras.has(follow)) this.cameras.set(follow, model ? model.copy(FOLLOW_TUNING[follow]) : new VirtualCamera(FOLLOW_TUNING[follow]));
    }
    for (const follow of [...this.cameras.keys()]) {
      if (!wanted.has(follow)) { this.cameras.delete(follow); this.views.delete(follow); }
    }
  }

  /** Steps every virtual camera; `windows` is the narrowest crop each follow speed frames. */
  tick(video: HTMLVideoElement | null, now: number, windows: ReadonlyMap<SpeakerFollowSpeed, VisibleWindow>) {
    if (video !== this.element) {
      // A replaced or reconnected camera is a new picture: start over.
      this.element = video; this.previous = null; this.release();
      for (const camera of this.cameras.values()) camera.reset();
    }
    if (video && video.readyState >= 2 && video.videoWidth > 0) {
      this.followCameraMotion(video, now);
      this.requestDetection(video, now);
    } else this.previous = null;
    const target = this.predicted(now);
    const pace = target && this.lock ? { x: this.lock.speed, y: 0 } : undefined;
    this.missing = this.missedSince !== null && now - this.missedSince > MISSING_AFTER_MS;
    for (const [follow, camera] of this.cameras) {
      camera.setTarget(target, now, pace);
      this.views.set(follow, camera.step(now, windows.get(follow) ?? { w: 0.5, h: 1 }));
    }
  }

  view(follow: SpeakerFollowSpeed): TrackedView | null { return this.views.get(follow) ?? null; }

  status(): SpeakerTrackingStatus {
    if (this.detector.state === 'error') return { state: 'error', error: this.detector.error || 'Speaker detection is unavailable.' };
    if (this.detector.state === 'loading') return { state: 'loading' };
    return { state: this.lock && !this.missing ? 'following' : 'searching' };
  }

  close() { this.closed = true; this.detector.close(); }

  private release() {
    this.lock = null; this.candidates = []; this.sweep = 0; this.wide = false;
    this.missedSince = null; this.missing = false;
  }

  /** A sighting as it stands in the picture now, after the camera moved since it was seen. */
  private aged(sighting: Sighting, offset = this.offset) {
    return moved(sighting.subject, offset.x - sighting.offset.x, offset.y - sighting.offset.y);
  }

  /** Where the speaker should be in the picture at `now`, at their walking pace. */
  private predicted(now: number): SubjectObservation | null {
    if (!this.lock) return null;
    const subject = this.lock.predict(this.offset, now);
    // The speaker has left the camera's picture; let the frame hold, then release.
    if (subject.x < -0.05 || subject.x > 1.05) { this.release(); return null; }
    return subject;
  }

  private followCameraMotion(video: HTMLVideoElement, now: number) {
    const frame = this.sampler.sample(video);
    const previous = this.previous;
    this.previous = frame;
    if (!frame || !previous) return;
    const estimate = estimateShift(previous, frame, this.predicted(now)?.box);
    if (!estimate || (!estimate.dx && !estimate.dy)) return;
    this.offset.x += estimate.dx;
    this.offset.y += estimate.dy;
    for (const camera of this.cameras.values()) camera.shift(estimate.dx, estimate.dy);
  }

  private detectInterval(now: number) {
    const walking = !!this.lock && Math.abs(this.lock.speed) > MOVING_PACE;
    const recovering = this.missedSince !== null && now - this.missedSince < RECOVER_MS;
    return walking || recovering ? DETECT_MOVING_INTERVAL_MS : DETECT_INTERVAL_MS;
  }

  private requestDetection(video: HTMLVideoElement, now: number) {
    if (this.detecting || this.detector.state !== 'ready' || now - this.detectedAt < this.detectInterval(now)) return;
    this.detecting = true;
    this.detectedAt = now;
    const captured = { ...this.offset };
    const width = video.videoWidth, height = video.videoHeight, aspect = width / height;
    // The frame read now is the one the prediction is for.
    const crop = detectionCrop(width, height, this.predicted(now), this.sweep, this.wide);
    const resize = Math.min(DETECT_SIZE, Math.round(crop.size));
    createImageBitmap(video, crop.x, crop.y, crop.size, crop.size, { resizeWidth: resize, resizeHeight: resize, resizeQuality: 'medium' })
      .then(frame => this.detector.detect(frame))
      .then(poses => {
        if (!poses || this.closed || video !== this.element) return;
        const seen = poses.map(points => observePose(fromCrop(points, crop, width, height), aspect))
          .filter((value): value is SubjectObservation => !!value);
        if (this.lock) this.follow(seen, captured, now, performance.now());
        else this.search(seen, captured, now);
      })
      .catch(() => { /* a frame that closed mid-read; the next request retries */ })
      .finally(() => { this.detecting = false; });
  }

  /** Detections describe the picture at capture time; compare them there. */
  private follow(seen: SubjectObservation[], captured: Offset, capturedAt: number, now: number) {
    const lock = this.lock;
    if (!lock) return;
    const match = lock.match(seen, captured, capturedAt);
    if (match) {
      lock.observe(match, captured, capturedAt);
      this.missedSince = null;
      return;
    }
    lock.miss();
    // Keep the crop size that last found the speaker; after a miss, try the other.
    this.wide = !this.wide;
    if (this.missedSince === null) this.missedSince = now;
    if (now - this.missedSince > FORGET_AFTER_MS) this.release();
  }

  private search(seen: SubjectObservation[], captured: Offset, capturedAt: number) {
    this.candidates.push(...seen.map(subject => ({ subject, offset: captured, at: capturedAt })));
    this.sweep++;
    if (this.sweep % SEARCH_SWEEP.length !== 0) return;
    const sightings = this.candidates, aged = sightings.map(sighting => this.aged(sighting));
    this.candidates = [];
    const best = selectSubject(aged, null);
    const sighting = best ? sightings[aged.indexOf(best)] : undefined;
    if (sighting) this.lock = new SpeakerLock(sighting.subject, sighting.offset, sighting.at);
  }
}
