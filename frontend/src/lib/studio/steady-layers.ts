import type { AnimationPose, SceneLayer } from '../../../../shared/production';
import { layerPixelBox, normalizeLayerCrop, type PixelRect } from './layer-crop';
import type { MatchedMorphPair } from './morph';
import { textMetricsKey } from './text-style';

// Text and colour layers that both scenes of a Fade show. One copy fading out
// under another fading in covers only 75% half-way, so the picture behind them
// would shine through. Each is drawn once instead. Which ones, and at what
// depth, is settled when the Fade starts; a frame only draws the result.

export interface SteadyMorphLayer {
  layer: SceneLayer;
  z: number;
  /** How an entrance or another Fade had left it on screen; it settles from there. Null when it is at rest. */
  start: AnimationPose | null;
}

/** Everything a text or colour layer shows: two with the same answer cannot be told apart on screen. */
export function layerLook(layer: SceneLayer): string {
  const media = layer.mediaBackground, stroke = layer.textStroke;
  return JSON.stringify([
    layer.kind, layer.x, layer.y, layer.width, layer.height, layer.opacity, layer.radius, normalizeLayerCrop(layer.crop),
    layer.background.toLowerCase(), layer.backgroundGradient?.toLowerCase(), layer.fillOpacity ?? 1, media,
    // Every layer plays its own copy of a fill video, so another layer's copy is at another moment.
    media?.kind === 'video' ? layer.id : null,
    layer.kind === 'text' ? [layer.text, layer.color.toLowerCase(), layer.fontSize, layer.fontWeight, layer.align,
      textMetricsKey(layer), !!layer.underline, stroke?.width ? stroke : null, layer.textShadow] : null,
  ]);
}

/** The layers of the scene that goes and of the one that comes, bottom to top. A layer they share is one object in both lists. */
export type LeavingLayer = Pick<MatchedMorphPair, 'from'> & Partial<MatchedMorphPair>;
export type ArrivingLayer = Pick<MatchedMorphPair, 'to' | 'toZ'> & Partial<MatchedMorphPair>;

/** Gives every layer its part in the Fade and its depth: shared sources glide, shared text and colour stand still, the
 * rest fades. A steady layer needs one depth that suits both scenes. So both are put in an order that has it above and
 * below the same shared layers and still paints the same picture; without such an order it fades after all. The steady
 * layers then divide both scenes into the same bands: what is below one stays below, what is above stays above. */
export function arrangeFadeLayers(leaving: LeavingLayer[], arriving: ArrivingLayer[]) {
  const shared = arriving.filter((layer): layer is MatchedMorphPair => !!layer.from);
  const matched = shared.filter(layer => layer.to.kind === 'source'), steady: MatchedMorphPair[] = [];
  let order = { leaving, arriving }, rules: Array<[below: MatchedMorphPair, above: MatchedMorphPair]> = [];
  for (const layer of shared) {
    if (layer.to.kind === 'source') continue;
    const wanted = [...rules];
    for (const other of [...matched, ...steady]) {
      const below = (scene: object[]) => scene.indexOf(other) < scene.indexOf(layer);
      // The scene in which they touch decides which one is on top. If they only meet on the way, the steady one stays in
      // sight unless both scenes have it below. Steady layers always get an order among themselves.
      const under = touch(boxBefore(other), boxBefore(layer)) ? below(leaving) : touch(boxAfter(other), boxAfter(layer)) ? below(arriving)
        : steady.includes(other) || touch(path(other), path(layer)) ? below(leaving) || below(arriving) : null;
      if (under !== null) wanted.push(under ? [other, layer] : [layer, other]);
    }
    const before = reorder(leaving, boxBefore, wanted), after = before && reorder(arriving, boxAfter, wanted);
    if (!before || !after) continue;
    order = { leaving: before, arriving: after };
    rules = wanted;
    steady.push(layer);
  }

  const standing = new Set<object>(steady), kept = new Set<object>([...matched, ...steady]);
  // A layer that moved in the order takes over the depth of its new place.
  const depths = <T extends object>(layers: T[], z: number[]) => {
    let band = 0;
    return new Map(layers.map((layer, place) => [layer, (standing.has(layer) ? ++band : band + z[place]) / (steady.length + 1)]));
  };
  const from = depths(order.leaving, leaving.map(layer => layer.from.z)), to = depths(order.arriving, arriving.map(layer => layer.toZ));
  return {
    matched: matched.map(layer => ({ from: { ...layer.from, z: from.get(layer)! }, to: layer.to, toZ: to.get(layer)! })),
    steady: steady.map((layer): SteadyMorphLayer => ({ layer: layer.to, z: to.get(layer)!, start: startPose(layer) })),
    outgoingOnly: leaving.filter(layer => !kept.has(layer)).map(layer => ({ ...layer.from, z: from.get(layer)! })),
    incomingOnly: arriving.filter(layer => !kept.has(layer)).map(layer => ({ layer: layer.to, toZ: to.get(layer)! })),
  };
}

/** The layers in an order that follows `rules`, or null when there is none. No layer passes one it touches, so the
 * picture stays the same, and layers that follow the rules already keep their places. */
function reorder<T extends object>(layers: T[], box: (layer: T) => PixelRect | null, rules: Array<[object, object]>): T[] | null {
  const rest = [...layers], placed = new Set<object>();
  while (rest.length) {
    const next = rest.findIndex((layer, index) => !rest.slice(0, index).some(below => touch(box(below), box(layer)))
      && !rules.some(([below, above]) => above === layer && !placed.has(below)));
    if (next < 0) return null;
    placed.add(rest.splice(next, 1)[0]);
  }
  return [...placed] as T[];
}

/** The part of the picture a layer can cover, or null when that can be anywhere: while it turns or makes its entrance. */
const boxBefore = ({ from }: LeavingLayer) => from.rotation ? null : from.box;
const boxAfter = ({ from, to }: ArrivingLayer) => !from && to.animation?.enabled ? null : layerPixelBox(to);
function path(layer: MatchedMorphPair): PixelRect | null {
  const start = boxBefore(layer), end = boxAfter(layer);
  if (!start || !end) return null;
  const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
  return { x, y, w: Math.max(start.x + start.w, end.x + end.w) - x, h: Math.max(start.y + start.h, end.y + end.h) - y };
}
const touch = (a: PixelRect | null, b: PixelRect | null) =>
  !a || !b || (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h);

function startPose({ from: { box, opacity, rotation }, to }: MatchedMorphPair): AnimationPose | null {
  const home = layerPixelBox(to);
  const pose = { x: box.x - home.x + (box.w - home.w) / 2, y: box.y - home.y + (box.h - home.h) / 2,
    scale: box.w / home.w, opacity: opacity / to.opacity, rotation };
  return pose.x || pose.y || pose.scale !== 1 || pose.opacity !== 1 || pose.rotation ? pose : null;
}
