import type { AnimationPose, LayerMediaFrame, ProductionState, SceneLayer, StudioScene, StudioSource } from '../../../../shared/production';
import { sampleAnimation } from './animation';
import { layerPixelBox, resolveLayerClip, resolveMediaDrawRect, type PixelRect, type ResolvedClip } from './layer-crop';
import type { ProgramPicture } from './program-picture';
import { arrangeFadeLayers, layerLook, type ArrivingLayer, type LeavingLayer, type SteadyMorphLayer } from './steady-layers';
import type { SceneWeight } from './transition';
import { transitionProgress } from './transition';

export interface SceneBackgroundAppearance {
  color: string;
  gradient?: string | null;
}

export interface CapturedMorphLayer {
  layer: SceneLayer;
  sourceId?: string;
  z: number;
  opacity: number;
  box: PixelRect;
  rotation: number;
  clip: ResolvedClip;
  /** Exact on-screen media draw rect when captured mid-morph, preventing jumps on interrupt. */
  drawOverride?: PixelRect;
}

export interface MorphSnapshot {
  backgrounds: Array<SceneBackgroundAppearance & { alpha: number }>;
  layers: CapturedMorphLayer[];
}

export interface MatchedMorphPair {
  from: CapturedMorphLayer;
  to: SceneLayer;
  toZ: number;
}

export interface ProgramMorph {
  startedAt: number;
  durationMs: number;
  fromBackgrounds: Array<SceneBackgroundAppearance & { alpha: number }>;
  fromScenes: SceneWeight[];
  fromPictures: ProgramPicture[];
  fromSources: StudioSource[];
  toScene: StudioScene;
  matched: MatchedMorphPair[];
  /** Text and colour layers that look the same in both scenes: drawn once, at full strength. */
  steady: SteadyMorphLayer[];
  outgoingOnly: CapturedMorphLayer[];
  incomingOnly: Array<{ layer: SceneLayer; toZ: number }>;
}

export type MorphRenderItem =
  | {
      kind: 'outgoing';
      z: number;
      alpha: number;
      captured: CapturedMorphLayer;
    }
  | {
      kind: 'incoming';
      z: number;
      alpha: number;
      layer: SceneLayer;
    }
  | {
      kind: 'matched';
      z: number;
      progress: number;
      from: CapturedMorphLayer;
      to: SceneLayer;
      box: PixelRect;
      clip: ResolvedClip;
      opacity: number;
      rotation: number;
      draw?: PixelRect;
    }
  | {
      kind: 'steady';
      z: number;
      layer: SceneLayer;
      pose: AnimationPose;
    };

export interface MorphFrame {
  progress: number;
  eased: number;
  backgrounds: Array<SceneBackgroundAppearance & { alpha: number }>;
  items: MorphRenderItem[];
}

export type MediaSizeResolver = (sourceId: string) => { width: number; height: number } | null;
/** Live media focus for a layer this frame (speaker tracking), or null for its saved framing. */
export type LiveFrameResolver = (layer: SceneLayer, box: PixelRect, mediaWidth: number, mediaHeight: number) => LayerMediaFrame | null;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpRect = (a: PixelRect, b: PixelRect, t: number): PixelRect => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  w: lerp(a.w, b.w, t),
  h: lerp(a.h, b.h, t),
});
const lerpClip = (a: ResolvedClip, b: ResolvedClip, t: number): ResolvedClip => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  w: lerp(a.w, b.w, t),
  h: lerp(a.h, b.h, t),
  rx: lerp(a.rx, b.rx, t),
  ry: lerp(a.ry, b.ry, t),
  shape: t < 0.5 ? a.shape : b.shape,
});
const lerpPose = (a: AnimationPose, b: AnimationPose, t: number): AnimationPose => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  scale: lerp(a.scale, b.scale, t),
  opacity: lerp(a.opacity, b.opacity, t),
  rotation: lerp(a.rotation, b.rotation, t),
});
const AT_REST = sampleAnimation(undefined, null);

/** Broadcast-smooth cubic ease-in-out for non-disruptive source morphs. */
export function easeInOutCubic(t: number): number {
  const p = Math.min(1, Math.max(0, t));
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

/** Morph on Fade is enabled by default unless explicitly turned off in station settings. */
export function morphOnFadeEnabled(state?: Pick<ProductionState, 'morphOnFade'> | null): boolean {
  return state?.morphOnFade !== false;
}

/** Returns unique shared visible source IDs between two scenes in target layer order. */
export function sharedMorphSourceIds(fromScene: StudioScene | null | undefined, toScene: StudioScene | null | undefined): string[] {
  if (!fromScene || !toScene) return [];
  const outgoing = new Set(
    fromScene.layers
      .filter(layer => layer.visible && layer.opacity > 0 && layer.kind === 'source' && !!layer.sourceId)
      .map(layer => layer.sourceId!),
  );
  if (!outgoing.size) return [];
  const shared: string[] = [];
  const seen = new Set<string>();
  for (const layer of toScene.layers) {
    if (!layer.visible || layer.opacity <= 0 || layer.kind !== 'source' || !layer.sourceId) continue;
    if (outgoing.has(layer.sourceId) && !seen.has(layer.sourceId)) {
      seen.add(layer.sourceId);
      shared.push(layer.sourceId);
    }
  }
  return shared;
}

/** A layer as `pose` puts it on screen, ready to morph or fade from there. */
function captureLayer(layer: SceneLayer, pose: AnimationPose, z: number, opacity: number): CapturedMorphLayer {
  const base = layerPixelBox(layer);
  const w = base.w * pose.scale;
  const h = base.h * pose.scale;
  const box: PixelRect = {
    x: base.x + pose.x + (base.w - w) / 2,
    y: base.y + pose.y + (base.h - h) / 2,
    w,
    h,
  };
  return {
    layer,
    sourceId: layer.kind === 'source' ? layer.sourceId : undefined,
    z,
    opacity,
    box,
    rotation: pose.rotation,
    clip: resolveLayerClip(layer, box),
  };
}

/** Captures the visible layers of a static or animating scene into morph-ready poses. */
export function captureSceneSnapshot(scene: StudioScene | null, elapsedMs: number | null): MorphSnapshot {
  if (!scene) {
    return { backgrounds: [{ color: '#000000', alpha: 1 }], layers: [] };
  }
  const visible = scene.layers.filter(layer => layer.visible);
  const count = Math.max(1, visible.length);
  const layers: CapturedMorphLayer[] = [];
  visible.forEach((layer, index) => {
    const pose = sampleAnimation(layer.animation, elapsedMs);
    const opacity = layer.opacity * pose.opacity;
    if (opacity <= 0.001) return;
    layers.push(captureLayer(layer, pose, (index + 0.5) / count, opacity));
  });
  return {
    backgrounds: [{ color: scene.background, gradient: scene.backgroundGradient ?? null, alpha: 1 }],
    layers,
  };
}

/** Captures an in-flight morph at `now` so interrupting with another Fade glides smoothly from current positions. */
export function captureActiveMorphSnapshot(morph: ProgramMorph, now: number, resolveMediaSize: MediaSizeResolver, liveFrame?: LiveFrameResolver): MorphSnapshot {
  const frame = sampleMorphFrame(morph, now, resolveMediaSize, liveFrame);
  const layers: CapturedMorphLayer[] = [];
  for (const item of frame.items) {
    if (item.kind === 'outgoing') {
      const opacity = item.captured.opacity * item.alpha;
      if (opacity <= 0.01) continue;
      layers.push({ ...item.captured, opacity, z: item.z });
    } else if (item.kind === 'incoming') {
      const elapsed = now - morph.startedAt;
      const pose = sampleAnimation(item.layer.animation, elapsed);
      const opacity = item.layer.opacity * pose.opacity * item.alpha;
      if (opacity <= 0.01) continue;
      layers.push(captureLayer(item.layer, pose, item.z, opacity));
    } else if (item.kind === 'steady') {
      const opacity = item.layer.opacity * item.pose.opacity;
      if (opacity <= 0.01) continue;
      layers.push(captureLayer(item.layer, item.pose, item.z, opacity));
    } else {
      if (item.opacity <= 0.01) continue;
      const sourceLayer = item.progress >= 0.5 ? item.to : item.from.layer;
      layers.push({
        layer: sourceLayer,
        sourceId: item.to.sourceId,
        z: item.z,
        opacity: item.opacity,
        box: item.box,
        rotation: item.rotation,
        clip: item.clip,
        drawOverride: item.draw,
      });
    }
  }
  // Layers of both scenes can share a depth. The next Fade must keep them in the order in which they were painted.
  layers.forEach((layer, index) => {
    if (index) layer.z = Math.max(layer.z, layers[index - 1].z + 1e-9);
  });
  return { backgrounds: frame.backgrounds, layers };
}

/** Pairs outgoing captured layers with incoming scene layers (1-to-1 in layer order): sources by shared `sourceId`,
 * text and colour layers by their look. */
export function createProgramMorph(
  snapshot: MorphSnapshot,
  toScene: StudioScene | null,
  startedAt: number,
  durationMs: number,
  fromScenes: SceneWeight[],
  fromPictures: ProgramPicture[],
  fromSources: StudioSource[],
): ProgramMorph | null {
  if (!toScene || durationMs <= 0) return null;
  const incomingVisible = toScene.layers.filter(layer => layer.visible);
  const incomingCount = Math.max(1, incomingVisible.length);
  const leaving: LeavingLayer[] = snapshot.layers.map(from => ({ from }));
  const leavingByKey = new Map<string, LeavingLayer[]>();
  for (const entry of leaving) {
    const { layer, sourceId } = entry.from;
    const key = layer.kind === 'source' ? sourceId : layerLook(layer);
    if (!key) continue;
    const list = leavingByKey.get(key);
    if (list) list.push(entry);
    else leavingByKey.set(key, [entry]);
  }

  const arriving = incomingVisible.map((to, index): ArrivingLayer => {
    const toZ = (index + 0.5) / incomingCount;
    // Text or colour with an entrance in the next scene makes that entrance instead of standing still.
    const key = to.kind === 'source' ? to.sourceId : to.animation?.enabled ? undefined : layerLook(to);
    const partner = key ? leavingByKey.get(key)?.shift() : undefined;
    return partner ? Object.assign(partner, { to, toZ }) : { to, toZ };
  });

  if (!arriving.some(({ from, to }) => from && to.kind === 'source')) return null;
  return {
    startedAt,
    durationMs,
    fromBackgrounds: snapshot.backgrounds,
    fromScenes,
    fromPictures,
    fromSources,
    toScene,
    ...arrangeFadeLayers(leaving, arriving),
  };
}

/** Evaluates all background blends and z-ordered layers for the current frame of an active morph. */
export function sampleMorphFrame(morph: ProgramMorph, now: number, resolveMediaSize: MediaSizeResolver, liveFrame?: LiveFrameResolver): MorphFrame {
  const progress = transitionProgress(morph.startedAt, morph.durationMs, now);
  const eased = easeInOutCubic(progress);
  const backgrounds: Array<SceneBackgroundAppearance & { alpha: number }> = [
    ...morph.fromBackgrounds.map(bg => ({ ...bg, alpha: bg.alpha * (1 - eased) })).filter(bg => bg.alpha > 0.001),
    { color: morph.toScene.background, gradient: morph.toScene.backgroundGradient ?? null, alpha: eased },
  ];

  const items: MorphRenderItem[] = [];
  for (const captured of morph.outgoingOnly) {
    const alpha = 1 - eased;
    if (alpha > 0.001) {
      items.push({ kind: 'outgoing', z: captured.z, alpha, captured });
    }
  }
  for (const entry of morph.incomingOnly) {
    const alpha = eased;
    if (alpha > 0.001) {
      items.push({ kind: 'incoming', z: entry.toZ, alpha, layer: entry.layer });
    }
  }
  for (const pair of morph.matched) {
    const toBox = layerPixelBox(pair.to);
    const toClip = resolveLayerClip(pair.to, toBox);
    const box = lerpRect(pair.from.box, toBox, eased);
    const clip = lerpClip(pair.from.clip, toClip, eased);
    const opacity = lerp(pair.from.opacity, pair.to.opacity, eased);
    const rotation = lerp(pair.from.rotation, 0, eased);
    let draw: PixelRect | undefined;
    const size = pair.to.sourceId ? resolveMediaSize(pair.to.sourceId) : null;
    if (size) {
      const fromDraw = pair.from.drawOverride ?? resolveMediaDrawRect(pair.from.layer, pair.from.box, size.width, size.height,
        liveFrame?.(pair.from.layer, pair.from.box, size.width, size.height));
      // A tracked destination lands exactly where tracking will hold it after the morph.
      const toDraw = resolveMediaDrawRect(pair.to, toBox, size.width, size.height, liveFrame?.(pair.to, toBox, size.width, size.height));
      draw = lerpRect(fromDraw, toDraw, eased);
    }
    items.push({
      kind: 'matched',
      z: lerp(pair.from.z, pair.toZ, eased),
      progress: eased,
      from: pair.from,
      to: pair.to,
      box,
      clip,
      opacity,
      rotation,
      draw,
    });
  }
  for (const { layer, z, start } of morph.steady) {
    items.push({ kind: 'steady', z, layer, pose: start ? lerpPose(start, AT_REST, eased) : AT_REST });
  }

  // Stable sort by z-rank; break ties naturally (outgoing behind matched behind incoming behind steady).
  const kindOrder = { outgoing: 0, matched: 1, incoming: 2, steady: 3 } as const;
  items.sort((a, b) => (a.z !== b.z ? a.z - b.z : kindOrder[a.kind] - kindOrder[b.kind]));

  return { progress, eased, backgrounds, items };
}

/** Checks whether two layers for the same channel source have identical internal styling (geometry-only morph). */
export function channelLayerStyleMatches(a: SceneLayer, b: SceneLayer): boolean {
  return (
    a.channelStyle === b.channelStyle &&
    a.timerUseChannelStyle === b.timerUseChannelStyle &&
    a.color === b.color &&
    a.background === b.background &&
    a.backgroundGradient === b.backgroundGradient &&
    a.fillOpacity === b.fillOpacity &&
    a.fontSize === b.fontSize &&
    a.fontWeight === b.fontWeight &&
    a.fontFamily === b.fontFamily &&
    a.align === b.align &&
    a.verticalAlign === b.verticalAlign &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.lineHeight === b.lineHeight &&
    a.letterSpacing === b.letterSpacing &&
    a.textTransform === b.textTransform &&
    JSON.stringify(a.textStroke) === JSON.stringify(b.textStroke) &&
    JSON.stringify(a.textShadow) === JSON.stringify(b.textShadow) &&
    JSON.stringify(a.textPadding) === JSON.stringify(b.textPadding) &&
    JSON.stringify(a.scripture) === JSON.stringify(b.scripture) &&
    JSON.stringify(a.lyrics) === JSON.stringify(b.lyrics) &&
    JSON.stringify(a.mediaBackground) === JSON.stringify(b.mediaBackground)
  );
}
