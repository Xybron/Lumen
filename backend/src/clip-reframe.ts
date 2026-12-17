import type { ClipReframeKeyframe, ClipTimelineItem } from '../../shared/clips.js';

export const MAX_EXPRESSION_KEYFRAMES = 300;

/** Ramer–Douglas–Peucker on (time, x), keeping the first and last keyframe. */
export function simplifyKeyframes(keyframes: readonly ClipReframeKeyframe[], epsilon: number): ClipReframeKeyframe[] {
  if (keyframes.length <= 2) return [...keyframes];
  const keep = new Uint8Array(keyframes.length); keep[0] = 1; keep[keyframes.length - 1] = 1;
  const stack: [number, number][] = [[0, keyframes.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    const a = keyframes[first]!, b = keyframes[last]!, span = b.atMs - a.atMs;
    let worst = -1, distance = epsilon;
    for (let index = first + 1; index < last; index++) {
      const point = keyframes[index]!, expected = span > 0 ? a.x + (b.x - a.x) * (point.atMs - a.atMs) / span : a.x;
      const error = Math.abs(point.x - expected);
      if (error > distance) { distance = error; worst = index; }
    }
    if (worst > 0) { keep[worst] = 1; stack.push([first, worst], [worst, last]); }
  }
  return keyframes.filter((_, index) => keep[index]);
}

/** The keyframes that shape this item's visible source window, bounded for an ffmpeg expression. */
export function reframeWindow(item: Pick<ClipTimelineItem, 'inMs' | 'durationMs' | 'reframe'>, limit = MAX_EXPRESSION_KEYFRAMES): ClipReframeKeyframe[] {
  const keyframes = item.reframe?.keyframes ?? [];
  if (!keyframes.length) return [];
  const start = item.inMs, end = item.inMs + item.durationMs;
  let first = keyframes.findIndex(value => value.atMs >= start);
  if (first < 0) return [keyframes.at(-1)!];
  first = Math.max(0, first - 1);
  let last = keyframes.findIndex(value => value.atMs > end);
  last = last < 0 ? keyframes.length - 1 : last;
  let window = keyframes.slice(first, last + 1), epsilon = .001;
  while (window.length > limit && epsilon < 1) { window = simplifyKeyframes(window, epsilon); epsilon *= 2; }
  if (window.length > limit) window = [window[0]!, window.at(-1)!];
  return window;
}

const number = (value: number) => Number(value.toFixed(4)).toString();

/**
 * Speaker centre as a fraction of the source width at timeline time `t`
 * (seconds). A flat sum of mutually exclusive terms: no nesting depth grows
 * with the keyframe count. Returns null when no path applies.
 */
export function reframeCentreExpression(item: Pick<ClipTimelineItem, 'startMs' | 'inMs' | 'durationMs' | 'reframe'>): string | null {
  const keyframes = reframeWindow(item);
  if (!keyframes.length) return null;
  const at = (keyframe: ClipReframeKeyframe) => (item.startMs + keyframe.atMs - item.inMs) / 1000;
  if (keyframes.length === 1) return number(keyframes[0]!.x);
  const terms = [`lt(t,${number(at(keyframes[0]!))})*${number(keyframes[0]!.x)}`];
  for (let index = 0; index < keyframes.length - 1; index++) {
    const a = keyframes[index]!, b = keyframes[index + 1]!, ta = at(a), tb = at(b);
    const slope = (b.x - a.x) / (tb - ta);
    terms.push(Math.abs(slope) < 1e-7
      ? `gte(t,${number(ta)})*lt(t,${number(tb)})*${number(a.x)}`
      : `gte(t,${number(ta)})*lt(t,${number(tb)})*(${number(a.x)}+(t-${number(ta)})*(${Number(slope.toFixed(6))}))`);
  }
  const last = keyframes.at(-1)!;
  terms.push(`gte(t,${number(at(last))})*${number(last.x)}`);
  return terms.join('+');
}

/** Crop x for a cover-scaled source: centre on the speaker, clamped inside the picture. */
export function reframeCropX(item: Pick<ClipTimelineItem, 'startMs' | 'inMs' | 'durationMs' | 'reframe'>): string | null {
  const centre = reframeCentreExpression(item);
  return centre === null ? null : `clip((${centre})*iw-ow/2,0,iw-ow)`;
}
