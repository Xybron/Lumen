import type { FramingPoint } from './framing';

/** One pose landmark from the detector, normalized to the camera picture. */
export interface PosePoint { x: number; y: number; visibility: number }

export interface SubjectObservation extends FramingPoint {
  /** Shoulder width (or head scale), normalized by picture width. */
  size: number;
  /** 0–1: how clearly the face is visible. The congregation's backs score low. */
  facing: number;
  /** Extent of the visible body, normalized, for leaving the speaker out of camera-motion matching. */
  box: { x0: number; y0: number; x1: number; y1: number };
}

// MediaPipe pose landmark indices.
const NOSE = 0, LEFT_EYE = 2, RIGHT_EYE = 5, LEFT_EAR = 7, RIGHT_EAR = 8;
const LEFT_SHOULDER = 11, RIGHT_SHOULDER = 12, LEFT_HIP = 23, RIGHT_HIP = 24;
const SEEN = 0.35;
const ACQUIRE_MAX_EYE_LINE = 0.75;

function visible(points: readonly PosePoint[], indices: readonly number[]) {
  return indices.map(index => points[index]).filter((point): point is PosePoint => !!point && point.visibility >= SEEN
    && Number.isFinite(point.x) && Number.isFinite(point.y));
}
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * The framing point is the head, steadied by the shoulders so a turned or
 * lowered head (reading notes) does not swing the frame. The eye line is
 * what sits at portrait headroom.
 */
export function observePose(points: readonly PosePoint[], aspect: number): SubjectObservation | null {
  const head = visible(points, [NOSE, LEFT_EYE, RIGHT_EYE, LEFT_EAR, RIGHT_EAR]);
  const eyes = visible(points, [LEFT_EYE, RIGHT_EYE]);
  const shoulders = visible(points, [LEFT_SHOULDER, RIGHT_SHOULDER]);
  if (!head.length && shoulders.length < 2) return null;
  const shoulderWidth = shoulders.length === 2 ? Math.abs(shoulders[0].x - shoulders[1].x) : 0;
  const shoulderX = shoulders.length === 2 ? mean(shoulders.map(point => point.x)) : null;
  const shoulderY = shoulders.length === 2 ? mean(shoulders.map(point => point.y)) : null;
  const headX = head.length ? mean(head.map(point => point.x)) : shoulderX!;
  // Without a visible face, the eyes sit about one shoulder width above the shoulders.
  const eyeY = eyes.length ? mean(eyes.map(point => point.y)) : head.length ? mean(head.map(point => point.y))
    : shoulderY! - shoulderWidth * aspect * 0.9;
  const x = shoulderX === null ? headX : headX * 0.6 + shoulderX * 0.4;
  const body = visible(points, [NOSE, LEFT_EYE, RIGHT_EYE, LEFT_EAR, RIGHT_EAR, LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP]);
  const xs = body.map(point => point.x), ys = body.map(point => point.y);
  const size = Math.max(shoulderWidth, head.length > 1 ? (Math.max(...head.map(point => point.x)) - Math.min(...head.map(point => point.x))) * 2 : 0, 0.02);
  const padX = size * 0.6, padY = size * aspect * 0.6;
  const facing = mean([NOSE, LEFT_EYE, RIGHT_EYE].map(index => Math.max(0, Math.min(1, points[index]?.visibility ?? 0))));
  return {
    x, y: eyeY, size, facing,
    box: {
      x0: Math.max(0, Math.min(...xs) - padX), x1: Math.min(1, Math.max(...xs) + padX),
      // The head extends above the eyes; the body continues below the hips or frame.
      y0: Math.max(0, Math.min(...ys) - padY * 1.5), y1: 1,
    },
  };
}

/**
 * How far a re-detection may land from the prediction and still be the same
 * person. Detections are a tenth of a second apart and camera motion is
 * already compensated, so a distant speaker's gate is small: the seated
 * heads just below them in a wide shot are other people.
 */
export function matchGate(subject: Pick<SubjectObservation, 'size'>): number {
  return Math.max(0.04, Math.min(0.25, subject.size * 1.6));
}

/** How far a detection may land from the prediction across (x) and down (y) the picture. */
export interface MatchGate { x: number; y: number }

/**
 * Keeps following the same person: the nearest detection inside the gate.
 * Acquiring prefers the person the operator framed: central, facing the
 * camera and standing in the upper part of the shot, over the backs of the
 * congregation's heads along the bottom edge, an interpreter or a passer-by.
 */
export function selectSubject(observations: readonly SubjectObservation[], predicted: SubjectObservation | null, gate?: MatchGate): SubjectObservation | null {
  if (!observations.length) return null;
  if (predicted) {
    const size = matchGate(predicted), reach = gate ?? { x: size, y: size };
    let best: SubjectObservation | null = null, bestDistance = Infinity;
    for (const observation of observations) {
      // In fractions of the picture, so height counts more per pixel than width:
      // a speaker walks across the stage, but their eye line holds.
      const distance = Math.hypot((observation.x - predicted.x) / reach.x, (observation.y - predicted.y) / reach.y);
      if (distance < bestDistance) { best = observation; bestDistance = distance; }
    }
    return best && bestDistance <= 1 ? best : null;
  }
  // Eyes in the bottom quarter of the shot are the congregation, not the speaker.
  const eligible = observations.filter(observation => observation.y <= ACQUIRE_MAX_EYE_LINE && !cutOffAtSide(observation));
  if (!eligible.length) return null;
  return eligible.reduce((best, observation) =>
    acquisitionScore(observation) > acquisitionScore(best) ? observation : best);
}

/**
 * Someone at the side of the shot and cut off by its edge, such as the camera
 * operator beside the lens or a passer-by, is not who the operator framed,
 * however near the lens and however clearly seen.
 */
function cutOffAtSide({ x, box }: SubjectObservation) {
  return Math.abs(x - 0.5) > 0.3 && (box.x0 <= 0.01 || box.x1 >= 0.99);
}

function acquisitionScore(observation: SubjectObservation) {
  // Size alone would favour whoever is nearest the lens: in a back-of-hall
  // shot every congregant is bigger than the speaker, so it barely counts.
  // The eye line matters more: a speaker standing on a stage has their eyes
  // higher in the shot than the seated congregation's heads, which fill its
  // middle and bottom. Face visibility is a weak hint; the detector can rate
  // the back of a head as highly as a face.
  const central = Math.max(0.1, 1 - 1.2 * Math.abs(observation.x - 0.5));
  const raised = Math.max(0.05, Math.min(1, 1.3 - 1.6 * observation.y));
  return Math.pow(observation.size, 0.125) * central * raised * (0.7 + 0.3 * observation.facing);
}
