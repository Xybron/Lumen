import type { ClipFormat, ClipTimeline, ClipTimelineItem } from '../../../shared/clips';
import { findItem, makeItem } from './clip-timeline';

/** Tools in the editor's rail; each opens its own panel. */
export type EditorPanel = 'media' | 'transcript' | 'text' | 'captions' | 'audio';

/** What the properties panel edits for the current selection. */
export type InspectorKind = 'clip' | 'overlay' | 'audio' | 'text' | 'captions' | 'transition';
export function inspectorKind(timeline: ClipTimeline, id: string | null, join: boolean): InspectorKind | null {
  const entry = findItem(timeline, id); if (!entry) return null;
  if (join) return entry.item.transitionIn || entry.track.kind === 'video' ? 'transition' : null;
  if (entry.item.kind === 'audio') return 'audio';
  if (entry.item.kind === 'text') return entry.item.captions ? 'captions' : 'text';
  return timeline.tracks.indexOf(entry.track) === 0 ? 'clip' : 'overlay';
}

export type TextStyleId = 'title' | 'lower' | 'verse';
type Box = Pick<ClipTimelineItem, 'x' | 'y' | 'width' | 'height'>;
interface TextStyle { id: TextStyleId; label: string; text: string; look: Pick<ClipTimelineItem, 'fontSize' | 'fontWeight' | 'color' | 'background' | 'align'> & { font: NonNullable<ClipTimelineItem['font']> }; boxes: Record<ClipFormat, Box> }
/** Text layers to start from. Sizes are for a 1080-high frame; portrait frames get smaller type. */
export const TEXT_STYLES: TextStyle[] = [
  { id: 'title', label: 'Title', text: 'SUNDAY SERVICE', look: { font: 'montserrat', fontSize: 84, fontWeight: 900, color: '#ffffff', background: '#00000000', align: 'center' },
    boxes: { '16:9': { x: .08, y: .08, width: .84, height: .2 }, '9:16': { x: .08, y: .1, width: .84, height: .16 }, '1:1': { x: .08, y: .08, width: .84, height: .18 } } },
  { id: 'lower', label: 'Lower third', text: 'Speaker name', look: { font: 'inter', fontSize: 40, fontWeight: 700, color: '#ffffff', background: '#111214db', align: 'left' },
    boxes: { '16:9': { x: .05, y: .76, width: .5, height: .12 }, '9:16': { x: .06, y: .62, width: .82, height: .07 }, '1:1': { x: .06, y: .74, width: .7, height: .1 } } },
  { id: 'verse', label: 'Verse', text: 'Come unto me, all ye that labour. Matthew 11:28', look: { font: 'serif', fontSize: 46, fontWeight: 600, color: '#f6efd9', background: '#111214d1', align: 'left' },
    boxes: { '16:9': { x: .2, y: .22, width: .6, height: .32 }, '9:16': { x: .08, y: .3, width: .84, height: .24 }, '1:1': { x: .1, y: .26, width: .8, height: .32 } } },
];
export const typeScale = (format: ClipFormat) => format === '9:16' ? .72 : format === '1:1' ? .9 : 1;

/** A new text layer in one of the starting styles, sized for the frame. */
export function textItem(id: TextStyleId, format: ClipFormat, durationMs: number): ClipTimelineItem {
  const style = TEXT_STYLES.find(value => value.id === id) ?? TEXT_STYLES[0]!;
  return Object.assign(makeItem('text', style.label, durationMs), style.boxes[format], style.look, { text: style.text, fontSize: Math.round(style.look.fontSize * typeScale(format)) });
}

/** Text colours and backgrounds offered in the properties panel. */
export const TEXT_COLOURS = ['#ffffff', '#f6efd9', '#ddfb73', '#ffd84d', '#111214'] as const;
export const TEXT_BACKGROUNDS = [{ label: 'None', value: '#00000000' }, { label: 'Dark', value: '#111214db' }, { label: 'Light', value: '#ffffffeb' }] as const;
export const TEXT_FONTS = [{ id: 'inter', label: 'Sans' }, { id: 'montserrat', label: 'Bold' }, { id: 'serif', label: 'Serif' }, { id: 'mono', label: 'Mono' }] as const;

/** Sound fades offered as one choice; a fade is half a second unless set longer. */
export type FadeChoice = 'none' | 'in' | 'out' | 'both';
export const FADE_MS = 500;
export const fadeChoice = (item: ClipTimelineItem): FadeChoice => item.audioFadeInMs && item.audioFadeOutMs ? 'both' : item.audioFadeInMs ? 'in' : item.audioFadeOutMs ? 'out' : 'none';
export function fadePatch(item: ClipTimelineItem, choice: FadeChoice): Partial<ClipTimelineItem> {
  const length = Math.min(2000, Math.floor(item.durationMs / 2)), keep = (ms?: number) => Math.min(length, ms || FADE_MS);
  return { audioFadeInMs: choice === 'in' || choice === 'both' ? keep(item.audioFadeInMs) : 0, audioFadeOutMs: choice === 'out' || choice === 'both' ? keep(item.audioFadeOutMs) : 0 };
}

/** A short clock for the editor: 4:05, 1:02:09, or 4:05.3 with tenths. */
export function clock(ms: number, tenths = false) {
  const total = Math.max(0, ms), seconds = Math.floor(total / 1000), hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60, rest = String(seconds % 60).padStart(2, '0');
  const base = hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
  return tenths ? `${base}.${Math.floor(total % 1000 / 100)}` : base;
}
