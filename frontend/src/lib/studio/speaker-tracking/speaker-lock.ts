import { matchGate, selectSubject, type MatchGate, type SubjectObservation } from './subject';

/** Total camera movement in the picture (normalized), as SpeakerTracker measures it. */
export interface Offset { x: number; y: number }

/**
 * Alpha-beta gains for the speaker's position and pace across the stage.
 * Beta follows the Benedict–Bordner relation so the estimate settles without
 * ringing; alpha is high because a detection is precise but already old.
 */
const ALPHA = 0.75;
const BETA = (ALPHA * ALPHA) / (2 - ALPHA);
/** No one preaches faster than this; a misread must not fling the frame. */
const MAX_PACE = 1.2;
/** Past this, the speaker has probably stopped or turned: hold the last estimate. */
const MAX_EXTRAPOLATION_SECONDS = 0.35;
/** Each detection that misses the speaker trusts their last pace this much less. */
const MISS_PACE_DECAY = 0.6;
/**
 * A sighting further than this from the prediction (picture widths, plus a
 * share per second unseen) is a jump no walk explains: a whip pan the motion
 * estimate missed. The lock moves there without taking it as a sprint.
 */
const JUMP = 0.06;
const JUMP_PER_SECOND = 0.3;
/** Detections arrive about this often while the speaker is seen; only a longer gap widens the gate. */
const EXPECTED_GAP_SECONDS = 0.15;
/**
 * Below this pace (picture widths per second) the speaker is swaying or
 * gesturing, not walking: the frame does not lead them. Full pace is used
 * from WALKING_PACE; between the two it eases in.
 */
const STANDING_PACE = 0.03;
const WALKING_PACE = 0.08;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * The speaker being followed, kept in scene coordinates (the picture position
 * minus the camera operator's movement at capture), so a walk across the stage
 * and a pan of the camera are told apart. It remembers the speaker's pace, so
 * the frame aims where they are now rather than where the last detection, a
 * tenth of a second old, saw them, and the next detection looks there.
 */
export class SpeakerLock {
  private sceneX: number;
  private sceneY: number;
  private size: number;
  private facing: number;
  private box: SubjectObservation['box'];
  /** Picture widths per second, positive to the right. Camera pans are not included. */
  private pace = 0;
  /** When the frame of the last sighting was captured (ms, the renderer's clock). */
  private seenAt: number;

  constructor(subject: SubjectObservation, offset: Offset, at: number) {
    this.sceneX = subject.x - offset.x;
    this.sceneY = subject.y - offset.y;
    this.size = subject.size;
    this.facing = subject.facing;
    this.box = relativeBox(subject);
    this.seenAt = at;
  }

  /** How fast the speaker is walking across the picture, in widths per second; 0 while they stand. */
  get speed() { return walking(this.pace); }

  /** Milliseconds since the speaker was last seen, at time `at`. */
  unseenFor(at: number) { return Math.max(0, at - this.seenAt); }

  /** The speaker as they should stand in the picture at `at`, with the camera at `offset`. */
  predict(offset: Offset, at: number): SubjectObservation {
    const ahead = clamp((at - this.seenAt) / 1000, 0, MAX_EXTRAPOLATION_SECONDS);
    const x = this.sceneX + walking(this.pace) * ahead + offset.x, y = this.sceneY + offset.y;
    const { box } = this;
    return { x, y, size: this.size, facing: this.facing, box: { x0: x + box.x0, y0: y + box.y0, x1: x + box.x1, y1: Math.min(1, y + box.y1) } };
  }

  /**
   * How far a detection captured at `at` may land from the prediction and still
   * be the speaker. The pace already explains a steady walk. While they go
   * unseen, the gate widens across the stage only, for a speaker who started,
   * stopped or turned: the seated heads just below a distant speaker stay out.
   */
  gate(at: number): MatchGate {
    const base = matchGate({ size: this.size });
    const unseen = this.unseenFor(at) / 1000 - EXPECTED_GAP_SECONDS;
    return { x: base + clamp(unseen * 0.3, 0, 0.12), y: base };
  }

  /** The speaker among detections in a frame captured at `at` with the camera at `offset`, if seen. */
  match(seen: readonly SubjectObservation[], offset: Offset, at: number) {
    return selectSubject(seen, this.predict(offset, at), this.gate(at));
  }

  /** A detection of the speaker in a frame captured at `at`, with the camera at `offset`. */
  observe(subject: SubjectObservation, offset: Offset, at: number) {
    const elapsed = Math.max(0.02, (at - this.seenAt) / 1000);
    const predicted = this.sceneX + this.pace * Math.min(elapsed, MAX_EXTRAPOLATION_SECONDS);
    const residual = subject.x - offset.x - predicted;
    if (Math.abs(residual) > JUMP + JUMP_PER_SECOND * elapsed) {
      this.sceneX = subject.x - offset.x;
      this.pace = 0;
    } else {
      this.sceneX = predicted + ALPHA * residual;
      this.pace = clamp(this.pace + (BETA * residual) / elapsed, -MAX_PACE, MAX_PACE);
    }
    // Apparent size and the eye line change slowly, unlike where a speaker
    // walks. One noisy estimate (a distant face is often placed from the
    // shoulders) must not resize the close crop or walk it down until the
    // detector sees the seated heads below instead of the speaker.
    this.sceneY = this.sceneY * 0.7 + (subject.y - offset.y) * 0.3;
    this.size = this.size * 0.75 + subject.size * 0.25;
    this.facing = subject.facing;
    this.box = relativeBox(subject);
    this.seenAt = at;
  }

  /** A detection that did not find the speaker. */
  miss() { this.pace *= MISS_PACE_DECAY; }
}

/** The pace, eased to 0 for a speaker who is only swaying or gesturing. */
function walking(pace: number) {
  const amount = clamp((Math.abs(pace) - STANDING_PACE) / (WALKING_PACE - STANDING_PACE), 0, 1);
  return amount > 0 ? pace * amount * amount * (3 - 2 * amount) : 0;
}

function relativeBox({ x, y, box }: SubjectObservation): SubjectObservation['box'] {
  return { x0: box.x0 - x, y0: box.y0 - y, x1: box.x1 - x, y1: box.y1 - y };
}
