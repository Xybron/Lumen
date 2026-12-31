import type { SceneLayer, StudioSource } from './production.js';

/** One video of a card, by what is saved. */
export interface SavedVideo {
  url: string;
  loop: boolean;
  /** What people came to see, not something behind words. */
  own: boolean;
  /** It is only behind a layer. */
  backdrop?: boolean;
  /** Someone stopped it where it is, in Studio. */
  paused?: boolean;
}
/** Whether what a card shows has a video: one of its own, or only one behind words. */
export type CardVideo = 'own' | 'behind' | null;
/** What is read of a slide. */
export interface VideoSlide { type: string; background?: { kind?: string; src?: string; loop?: boolean } }

export function leadingVideos<T extends { loop: boolean; backdrop?: boolean }>(videos: readonly T[]): T[];
export function slideVideos(item: VideoSlide | undefined): SavedVideo[];
export function sceneVideos(layers: readonly SceneLayer[], sourceOf: (id: string) => StudioSource | undefined, slideOn?: (channelId: string | undefined) => VideoSlide | undefined): SavedVideo[];
export function endingVideo(videos: readonly SavedVideo[]): CardVideo;
