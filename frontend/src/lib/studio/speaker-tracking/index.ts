import type { LayerMediaFrame, ProductionState, SceneLayer, SpeakerFollowSpeed, SpeakerTrackingStatus } from '../../../../../shared/production';
import { layerPixelBox, type PixelRect } from '../layer-crop';
import type { MediaInput } from '../sources';
import { followSpeed, layerTracksSpeaker, layerVisibleWindow, trackedMediaFrame, TRACKABLE_SOURCE_KINDS, type VisibleWindow } from './framing';
import { SpeakerTracker } from './speaker-tracker';

/**
 * Speaker tracking for the Studio renderer: one tracker per camera that a
 * visible layer has asked to follow, in any scene, so a scene is already
 * framed when it is taken. Each follow speed has its own framing of that
 * camera, so Preview shows a scene at its own speed while Program follows at
 * its. Live framing is never written into the scene.
 */
export class SpeakerTracking {
  private trackers = new Map<string, SpeakerTracker>();
  private layers = new Map<string, SceneLayer[]>();
  /** Program's scene and the speed each of its tracked cameras followed at, as last synced. */
  private programSceneId: string | null = null;
  private programFollows = new Map<string, SpeakerFollowSpeed>();

  sync(state: ProductionState) {
    const layers = new Map<string, SceneLayer[]>();
    const kinds = new Map(state.sources.map(source => [source.id, source.kind]));
    // Program first: a new follow speed starts at Program's framing.
    const scenes = [state.program, ...state.outputs.map(output => output.scene), ...state.scenes];
    for (const scene of scenes) {
      for (const layer of scene?.layers ?? []) {
        if (!layer.visible || !layerTracksSpeaker(layer)) continue;
        const kind = kinds.get(layer.sourceId);
        if (!kind || !TRACKABLE_SOURCE_KINDS.includes(kind)) continue;
        layers.set(layer.sourceId, [...layers.get(layer.sourceId) ?? [], layer]);
      }
    }
    for (const [id, tracker] of this.trackers) {
      if (!layers.has(id)) { tracker.close(); this.trackers.delete(id); }
    }
    const programSceneId = state.program?.id ?? null;
    const programFollows = new Map<string, SpeakerFollowSpeed>();
    for (const layer of state.program?.layers ?? []) {
      if (layer.visible && layerTracksSpeaker(layer) && layers.has(layer.sourceId) && !programFollows.has(layer.sourceId)) {
        programFollows.set(layer.sourceId, followSpeed(layer.tracking));
      }
    }
    for (const [id, tracked] of layers) {
      const follows = [...new Set(tracked.map(layer => followSpeed(layer.tracking)))];
      // The speed of the scene already on Program changed: Program keeps its framing.
      const from = this.programFollows.get(id), to = programFollows.get(id);
      const handover = programSceneId !== null && programSceneId === this.programSceneId && from && to && from !== to ? { from, to } : undefined;
      const tracker = this.trackers.get(id);
      if (tracker) tracker.setFollows(follows, handover);
      else this.trackers.set(id, new SpeakerTracker(follows));
    }
    this.layers = layers;
    this.programSceneId = programSceneId;
    this.programFollows = programFollows;
  }

  tick(now: number, inputs: ReadonlyMap<string, MediaInput>) {
    for (const [id, tracker] of this.trackers) {
      const element = inputs.get(id)?.element;
      const video = element instanceof HTMLVideoElement ? element : null;
      tracker.tick(video, now, this.visibleWindows(id, video));
    }
  }

  /** The live media focus for a tracked layer, or null to keep its saved framing. */
  mediaFrame(layer: SceneLayer, box: PixelRect, mediaWidth: number, mediaHeight: number): LayerMediaFrame | null {
    if (!layerTracksSpeaker(layer)) return null;
    const view = this.trackers.get(layer.sourceId)?.view(followSpeed(layer.tracking));
    return view ? trackedMediaFrame(layer, box, mediaWidth, mediaHeight, view) : null;
  }

  status(): Record<string, SpeakerTrackingStatus> {
    return Object.fromEntries([...this.trackers].map(([id, tracker]) => [id, tracker.status()]));
  }

  close() {
    for (const tracker of this.trackers.values()) tracker.close();
    this.trackers.clear();
    this.layers.clear();
    this.programFollows.clear();
    this.programSceneId = null;
  }

  /** Dead zones and pan speed follow the narrowest crop of this camera framed at each speed. */
  private visibleWindows(id: string, video: HTMLVideoElement | null): Map<SpeakerFollowSpeed, VisibleWindow> {
    const windows = new Map<SpeakerFollowSpeed, VisibleWindow>();
    for (const layer of this.layers.get(id) ?? []) {
      const follow = followSpeed(layer.tracking);
      if (!video?.videoWidth || !video.videoHeight) { windows.set(follow, { w: 0.5, h: 1 }); continue; }
      const current = windows.get(follow) ?? { w: 1, h: 1 };
      const window = layerVisibleWindow(layer, layerPixelBox(layer), video.videoWidth, video.videoHeight);
      windows.set(follow, window ? { w: Math.min(current.w, window.w), h: Math.min(current.h, window.h) } : current);
    }
    return windows;
  }
}
