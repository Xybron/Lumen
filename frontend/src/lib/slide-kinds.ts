import { mediaExtensions } from './studio/media-library';
import type { Background, Item, ItemType } from '@/types';

export const isMediaSlide = (type?: ItemType) => type === 'image' || type === 'video';
/** Images and videos are one kind of slide: the chosen file decides which of the two it is. */
export const slideKind = (type: ItemType): ItemType => type === 'video' ? 'image' : type === 'prayer-sub' ? 'prayer' : type;
/** A slide that shows its own words, so layout and text settings mean something. */
export const hasWords = (type: ItemType) => !isMediaSlide(type) && type !== 'section';
export const isPicture = (background?: Background): background is Background & { kind: 'image' | 'video'; src: string } =>
  !!background?.src && (background.kind === 'image' || background.kind === 'video');
export const mediaKind = (path: string): 'image' | 'video' | null => mediaExtensions.video.test(path) ? 'video' : mediaExtensions.image.test(path) ? 'image' : null;
/** What a new slide starts on. A media slide starts empty: its file is the slide. */
export const startingBackground = (type: ItemType): Background | undefined => isMediaSlide(type) ? undefined
  : type === 'prayer' ? { kind: 'color', color: '#831843', overlayOpacity: 0 }
    : { kind: 'gradient', gradient: 'linear-gradient(135deg, #182b45 0%, #0b111e 100%)', overlayOpacity: 0 };

/** How far a picture is darkened behind words until someone sets it. */
const BEHIND_WORDS = 0.35;
/** A chosen file as a slide's background, keeping how the last one was shown and played. */
export function pictureBackground(path: string, kind: 'image' | 'video', slide: ItemType, previous?: Background): Background {
  const before = isPicture(previous) ? previous : undefined, video = before?.kind === 'video' ? before : undefined;
  return {
    kind, src: path, fit: before?.fit ?? 'cover',
    overlayOpacity: isMediaSlide(slide) ? 0 : before?.overlayOpacity ?? BEHIND_WORDS,
    ...(kind === 'video' ? { loop: video ? video.loop ?? true : false, muted: video?.muted ?? false, volume: video?.volume ?? 1 } : {}),
  };
}

export interface KeptSlideKinds { media?: Pick<Item, 'background' | 'document'>; words?: Pick<Item, 'background' | 'document'> }
/** Switches a slide to another kind and remembers what it leaves behind, so a look at
 * another kind and back loses nothing. `kept` lives as long as the open window. */
export function switchSlideKind(item: Item, type: ItemType, kept: KeptSlideKinds): Partial<Item> {
  const media = isMediaSlide(type);
  if (isMediaSlide(item.type) === media) return { type, document: undefined };
  kept[media ? 'words' : 'media'] = { background: item.background, document: item.document };
  const picture = isPicture(item.background) ? item.background : undefined;
  if (!media) {
    // A file chosen as media stays, as the backdrop of the words: as dark as it was behind them before.
    const before = isPicture(kept.words?.background) ? kept.words.background : undefined;
    const overlayOpacity = before && before.src === picture?.src ? before.overlayOpacity : BEHIND_WORDS;
    return { type, document: undefined, background: picture ? { ...picture, overlayOpacity } : kept.words?.background ?? startingBackground(type) };
  }
  const before = isPicture(kept.media?.background) ? kept.media.background : undefined, shown = picture ?? before;
  if (!shown) return { type: 'image', document: undefined, background: undefined };
  // Media is shown as it is: a slide of its own has no words to keep readable.
  const same = shown.src === before?.src;
  return { type: shown.kind, background: { ...shown, overlayOpacity: same ? before?.overlayOpacity : 0 }, document: same ? kept.media?.document : undefined };
}
