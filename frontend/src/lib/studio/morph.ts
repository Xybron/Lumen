import type { LayerMediaFrame, ProductionState, SceneLayer, StudioScene, StudioSource } from '../../../../shared/production';
import { sampleAnimation } from './animation';
import { layerPixelBox, resolveLayerClip, resolveMediaDrawRect, type PixelRect, type ResolvedClip } from './layer-crop';
import type { ProgramPicture } from './program-picture';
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
    const base = layerPixelBox(layer);
    const w = base.w * pose.scale;
    const h = base.h * pose.scale;
    const box: PixelRect = {
      x: base.x + pose.x + (base.w - w) / 2,
      y: base.y + pose.y + (base.h - h) / 2,
      w,
      h,
    };
    layers.push({
      layer,
      sourceId: layer.kind === 'source' ? layer.sourceId : undefined,
      z: (index + 0.5) / count,
      opacity,
      box,
      rotation: pose.rotation,
      clip: resolveLayerClip(layer, box),
    });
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
      const base = layerPixelBox(item.layer);
      const w = base.w * pose.scale;
      const h = base.h * pose.scale;
      const box: PixelRect = {
        x: base.x + pose.x + (base.w - w) / 2,
        y: base.y + pose.y + (base.h - h) / 2,
        w,
        h,
      };
      layers.push({
        layer: item.layer,
        sourceId: item.layer.kind === 'source' ? item.layer.sourceId : undefined,
        z: item.z,
        opacity,
        box,
        rotation: pose.rotation,
        clip: resolveLayerClip(item.layer, box),
      });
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
  return { backgrounds: frame.backgrounds, layers };
}

/** Pairs outgoing captured layers with incoming scene layers by shared `sourceId` (1-to-1 in layer order). */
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
  const outgoingBySource = new Map<string, CapturedMorphLayer[]>();
  for (const captured of snapshot.layers) {
    if (!captured.sourceId) continue;
    const list = outgoingBySource.get(captured.sourceId);
    if (list) list.push(captured);
    else outgoingBySource.set(captured.sourceId, [captured]);
  }
  const matchedOutgoing = new Set<CapturedMorphLayer>();
  const matched: MatchedMorphPair[] = [];
  const incomingOnly: Array<{ layer: SceneLayer; toZ: number }> = [];

  incomingVisible.forEach((layer, index) => {
    const toZ = (index + 0.5) / incomingCount;
    if (layer.kind === 'source' && layer.sourceId) {
      const queue = outgoingBySource.get(layer.sourceId);
      const from = queue?.shift();
      if (from) {
        matchedOutgoing.add(from);
        matched.push({ from, to: layer, toZ });
        return;
      }
    }
    incomingOnly.push({ layer, toZ });
  });

  if (!matched.length) return null;
  const outgoingOnly = snapshot.layers.filter(layer => !matchedOutgoing.has(layer));
  return {
    startedAt,
    durationMs,
    fromBackgrounds: snapshot.backgrounds,
    fromScenes,
    fromPictures,
    fromSources,
    toScene,
    matched,
    outgoingOnly,
    incomingOnly,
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

  // Stable sort by z-rank; break ties naturally (outgoing behind matched behind incoming).
  const kindOrder = { outgoing: 0, matched: 1, incoming: 2 } as const;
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
