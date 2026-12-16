import type { LayerMediaFrame, LayerTracking, SceneLayer, SpeakerFollowSpeed, StudioSource } from '../../../../../shared/production';
import { normalizeMediaFrame, resolveLayerClip, type PixelRect } from '../layer-crop';

/** Where the speaker's eye line sits in the visible frame: portrait headroom. */
export const EYE_LINE = 0.36;

/** A framing point in normalized source coordinates (0–1 across the camera picture). */
export interface FramingPoint { x: number; y: number }

export interface TrackedView extends FramingPoint {
  /** 0 keeps the layer's saved framing, 1 follows the speaker fully. */
  weight: number;
}

/** The part of the camera picture a tracked layer shows, as a fraction of its width and height. */
export interface VisibleWindow { w: number; h: number }

export interface FollowTuning {
  /** Drift allowed before the frame moves, as a fraction of the visible window. */
  startZone: number;
  /** The frame settles once the speaker is this close to centre. */
  settleZone: number;
  /** Spring frequency in rad/s: higher catches up sooner. */
  frequency: number;
  /** Fastest pan, in visible windows per second. */
  maxSpeed: number;
}

export const FOLLOW_TUNING: Readonly<Record<SpeakerFollowSpeed, FollowTuning>> = {
  gentle: { startZone: 0.14, settleZone: 0.03, frequency: 1.5, maxSpeed: 0.35 },
  normal: { startZone: 0.1, settleZone: 0.02, frequency: 2.2, maxSpeed: 0.55 },
  quick: { startZone: 0.06, settleZone: 0.015, frequency: 3.4, maxSpeed: 0.9 },
};

export const TRACKABLE_SOURCE_KINDS: readonly StudioSource['kind'][] = ['camera', 'video'];

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const lerp = (from: number, to: number, amount: number) => from + (to - from) * amount;

export function followSpeed(tracking?: LayerTracking | null): SpeakerFollowSpeed {
  return tracking?.follow === 'gentle' || tracking?.follow === 'quick' ? tracking.follow : 'normal';
}

export function layerTracksSpeaker(layer: Pick<SceneLayer, 'kind' | 'sourceId' | 'tracking'>): layer is Pick<SceneLayer, 'kind' | 'tracking'> & { sourceId: string } {
  return layer.kind === 'source' && !!layer.sourceId && layer.tracking?.enabled === true;
}

function drawnMediaSize(layer: Pick<SceneLayer, 'fit' | 'mediaFrame'>, box: PixelRect, mediaWidth: number, mediaHeight: number) {
  const mw = mediaWidth > 0 ? mediaWidth : 1920, mh = mediaHeight > 0 ? mediaHeight : 1080;
  const base = layer.fit === 'cover' ? Math.max(box.w / mw, box.h / mh) : Math.min(box.w / mw, box.h / mh);
  const zoom = normalizeMediaFrame(layer.mediaFrame).zoom;
  return { w: mw * base * zoom, h: mh * base * zoom };
}

/** The visible fraction of the camera picture, or null when this layer has no room to pan. */
export function layerVisibleWindow(layer: Pick<SceneLayer, 'fit' | 'mediaFrame'>, box: PixelRect, mediaWidth: number, mediaHeight: number): VisibleWindow | null {
  const media = drawnMediaSize(layer, box, mediaWidth, mediaHeight);
  const w = Math.min(1, box.w / media.w), h = Math.min(1, box.h / media.h);
  return w < 0.98 || h < 0.98 ? { w, h } : null;
}

/**
 * The media focus that puts the speaker's framing point at the centre (and
 * the eye line at portrait headroom) of the layer's visible crop window.
 * The media always still covers the whole layer, exactly like manual focus.
 */
export function trackedMediaFrame(
  layer: Pick<SceneLayer, 'fit' | 'mediaFrame' | 'crop' | 'radius'>,
  box: PixelRect,
  mediaWidth: number,
  mediaHeight: number,
  view: TrackedView,
): LayerMediaFrame {
  const manual = normalizeMediaFrame(layer.mediaFrame);
  const media = drawnMediaSize(layer, box, mediaWidth, mediaHeight);
  const clip = resolveLayerClip({ crop: layer.crop, radius: layer.radius }, { x: 0, y: 0, w: box.w, h: box.h });
  // Alignment f places the media's leading edge at (box - media) * f. Only an
  // overflowing (cropped) axis can pan; a letterboxed axis keeps its focus.
  const align = (boxSize: number, mediaSize: number, point: number, target: number, saved: number) => {
    const travel = boxSize - mediaSize;
    if (travel > -0.5) return saved;
    return clamp((target - point * mediaSize) / travel, 0, 1);
  };
  const x = align(box.w, media.w, view.x, clip.x + clip.w / 2, manual.x);
  const y = align(box.h, media.h, view.y, clip.y + clip.h * EYE_LINE, manual.y);
  const weight = clamp(view.weight, 0, 1);
  return { x: lerp(manual.x, x, weight), y: lerp(manual.y, y, weight), zoom: manual.zoom };
}
