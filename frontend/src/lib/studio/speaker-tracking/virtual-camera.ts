import type { FollowTuning, FramingPoint, TrackedView, VisibleWindow } from './framing';

/** Keep the last framing this long after losing the speaker before easing back. */
export const HOLD_AFTER_LOSS_MS = 2500;
const ENGAGE_SECONDS = 0.45;
const RELEASE_SECONDS = 0.9;
const MAX_STEP_SECONDS = 0.1;
/** Past this part of the window from centre, the frame catches up faster the further the speaker is out. */
const URGENT_ERROR = 0.18;
/** At the window's edge the spring is this much stiffer, and the pan this much faster. */
const MAX_URGENCY = 1.7;
/** While the speaker walks, the frame may pan this much faster than they do, to close the gap. */
const PACE_HEADROOM = 1.3;
/** How firmly the frame matches the speaker's pace, relative to critical damping: no overshoot. */
const PACE_GRIP = 1.5;
/** Ahead of a speaker who slowed or stopped, the frame brakes this much harder. */
const BRAKE = 1.6;
/** Walking at half a window per second or faster, the frame holds on this much tighter. */
const WALK_GRIP = 1.5;

interface Axis { position: number; velocity: number; moving: boolean }

/**
 * A digital camera operator for one source. It holds a framing point in the
 * camera picture and eases it toward the speaker: small drift inside a dead
 * zone is ignored, larger moves start a damped spring that recentres fully.
 * Once moving, it pans at the speaker's own pace, so a steady walk is
 * followed without trailing behind, and it is quicker still when the speaker
 * nears the edge of the window. Camera-operator pans are applied directly
 * through shift(), never smoothed, so the picture stays steady while the
 * physical camera moves.
 */
export class VirtualCamera {
  private x: Axis | null = null;
  private y: Axis | null = null;
  private target: FramingPoint | null = null;
  /** How fast the speaker crosses the picture, per second (camera pans excluded). */
  private pace: FramingPoint = { x: 0, y: 0 };
  private lostAt: number | null = null;
  private weight = 0;
  private steppedAt: number | null = null;

  constructor(private readonly tuning: FollowTuning) {}

  /** A camera at this one's framing and motion that follows at another speed. */
  copy(tuning: FollowTuning) {
    const camera = new VirtualCamera(tuning);
    camera.x = this.x && { ...this.x };
    camera.y = this.y && { ...this.y };
    camera.target = this.target;
    camera.pace = this.pace;
    camera.lostAt = this.lostAt;
    camera.weight = this.weight;
    camera.steppedAt = this.steppedAt;
    return camera;
  }

  /** The scene moved by (dx, dy) in the camera picture: move the frame with it. */
  shift(dx: number, dy: number) {
    if (!this.x || !this.y) return;
    this.x.position += dx;
    this.y.position += dy;
  }

  setTarget(point: FramingPoint | null, now: number, pace?: FramingPoint) {
    this.target = point;
    this.pace = point && pace ? pace : { x: 0, y: 0 };
    if (point) this.lostAt = null;
    else if (this.lostAt === null) this.lostAt = now;
  }

  step(now: number, window: VisibleWindow): TrackedView | null {
    const dt = this.steppedAt === null ? 0 : Math.min(MAX_STEP_SECONDS, Math.max(0, (now - this.steppedAt) / 1000));
    this.steppedAt = now;
    const target = this.target;
    if (target && (!this.x || !this.y || this.weight < 0.02)) {
      // A fresh lock starts on the speaker; the weight blends it in from the
      // saved framing, so acquiring never snaps the picture.
      this.x = { position: target.x, velocity: 0, moving: false };
      this.y = { position: target.y, velocity: 0, moving: false };
    }
    if (!this.x || !this.y) return null;
    const holding = !target && this.lostAt !== null && now - this.lostAt < HOLD_AFTER_LOSS_MS;
    const engaged = !!target || holding;
    const rate = engaged ? dt / ENGAGE_SECONDS : dt / RELEASE_SECONDS;
    this.weight = engaged ? Math.min(1, this.weight + rate) : Math.max(0, this.weight - rate);
    if (target) {
      this.follow(this.x, target.x, this.pace.x, window.w, dt);
      this.follow(this.y, target.y, this.pace.y, window.h, dt);
    } else {
      this.coast(this.x, dt);
      this.coast(this.y, dt);
    }
    if (this.weight <= 0) { this.x = this.y = null; return null; }
    return { x: this.x.position, y: this.y.position, weight: smooth(this.weight) };
  }

  reset() {
    this.x = this.y = this.target = null;
    this.pace = { x: 0, y: 0 };
    this.lostAt = this.steppedAt = null;
    this.weight = 0;
  }

  private follow(axis: Axis, target: number, pace: number, span: number, dt: number) {
    const { startZone, settleZone, frequency, maxSpeed } = this.tuning;
    const error = target - axis.position, scale = Math.max(0.05, span);
    const still = Math.abs(pace) < 0.05 * scale;
    if (!axis.moving && Math.abs(error) > startZone * scale) axis.moving = true;
    else if (axis.moving && still && Math.abs(error) < settleZone * scale && Math.abs(axis.velocity) < 0.05 * scale) axis.moving = false;
    if (!axis.moving) { this.coast(axis, dt); return; }
    // An overdamped spring toward the speaker, moving at their pace: no
    // overshoot, continuous velocity, and no lag behind a steady walk. Once
    // the frame is moving away from them (they slowed or stopped), it brakes
    // instead of carrying on at their old pace.
    const ahead = axis.velocity !== 0 && Math.sign(error) !== Math.sign(axis.velocity);
    const urgency = 1 + Math.min(MAX_URGENCY - 1, Math.max(0, Math.abs(error) / scale - URGENT_ERROR) * 3);
    const walking = Math.min(1, Math.abs(pace) / (0.5 * scale));
    const stiffness = frequency * urgency * (ahead ? BRAKE : 1 + (WALK_GRIP - 1) * walking);
    const lead = ahead ? 0 : pace;
    const acceleration = stiffness * stiffness * error + 2 * PACE_GRIP * stiffness * (lead - axis.velocity);
    const limit = Math.max(maxSpeed * scale, Math.abs(lead) * PACE_HEADROOM) * urgency;
    axis.velocity = Math.max(-limit, Math.min(limit, axis.velocity + acceleration * dt));
    axis.position += axis.velocity * dt;
  }

  private coast(axis: Axis, dt: number) {
    axis.velocity *= Math.exp(-dt * this.tuning.frequency * 2.5);
    if (Math.abs(axis.velocity) < 1e-5) axis.velocity = 0;
    axis.position += axis.velocity * dt;
  }
}

function smooth(value: number) { return value * value * (3 - 2 * value); }
