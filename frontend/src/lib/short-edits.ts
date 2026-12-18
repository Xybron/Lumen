import type { ClipDraft, ClipFormat, ClipShortInfo, ClipTimeline, ClipTimelineItem } from '../../../shared/clips';
import { captionBox, captionItem, formatScale, presetStyle, repage } from './clip-captions';
import { HOOK_MS, HOOK_NAME, hookItem } from './clip-shorts';
import { findItem, timelineDuration } from './clip-timeline';

/** Words at a time on screen: 1, 3 or a full line. */
export const CAPTION_WORDS = [{ id: 'one', label: '1 word', words: 1 }, { id: 'three', label: '3 words', words: 3 }, { id: 'line', label: 'Line', words: 6 }] as const;
/** Where the captions sit: the centre of the box, as a share of the height. Portrait keeps clear of app controls. */
export const CAPTION_PLACES = [{ label: 'Top', centre: .3 }, { label: 'Middle', centre: .5 }, { label: 'Bottom', centre: .72 }] as const;
const WIDE_PLACES = [{ label: 'Top', centre: .16 }, { label: 'Middle', centre: .5 }, { label: 'Bottom', centre: .84 }] as const;
const SQUARE_PLACES = [{ label: 'Top', centre: .2 }, { label: 'Middle', centre: .5 }, { label: 'Bottom', centre: .79 }] as const;
export const captionPlaces = (format: ClipFormat = '9:16') => format === '16:9' ? WIDE_PLACES : format === '1:1' ? SQUARE_PLACES : CAPTION_PLACES;
export const CAPTION_SIZE = { min: 24, max: 140, step: 4 } as const;
const round = (value: number) => Math.round(value * 1000) / 1000;
const hookOf = (timeline: ClipTimeline) => timeline.tracks.flatMap(track => track.items).find(item => item.kind === 'text' && item.name === HOOK_NAME) ?? null;
const pictureMs = (timeline: ClipTimeline) => timelineDuration({ ...timeline, tracks: timeline.tracks.slice(0, 1) });

export const wordsChoice = (maxWords: number) => maxWords <= 1 ? 'one' : maxWords <= 3 ? 'three' : 'line';
export function placeOf(item: Pick<ClipTimelineItem, 'x' | 'y' | 'width' | 'height'>, format: ClipFormat = '9:16') {
  const centred = Math.abs(item.x + item.width / 2 - .5) < .01, centre = item.y + item.height / 2;
  return centred ? captionPlaces(format).find(place => Math.abs(place.centre - centre) < .03)?.label ?? null : null;
}

/** A new template keeps the words, placement and a colour chosen on purpose. */
export function setCaptionTemplate(timeline: ClipTimeline, id: string, format: ClipFormat = '9:16') {
  const item = captionItem(timeline); if (!item?.captions) return;
  const current = item.captions.style, next = presetStyle(id, format);
  if (current.preset && current.highlight !== presetStyle(current.preset, format).highlight) next.highlight = current.highlight;
  item.captions.style = next;
  if (current.maxWords !== next.maxWords) repage(item.captions, next.maxWords, item.durationMs);
}
export function setCaptionSize(timeline: ClipTimeline, fontSize: number) {
  const item = captionItem(timeline); if (!item?.captions) return;
  item.captions.style = { ...item.captions.style, fontSize: Math.round(Math.min(CAPTION_SIZE.max, Math.max(CAPTION_SIZE.min, fontSize))) };
}
export function setCaptionWords(timeline: ClipTimeline, words: number) {
  const item = captionItem(timeline); if (item?.captions && item.captions.style.maxWords !== words) repage(item.captions, words, item.durationMs);
}
export function setCaptionColour(timeline: ClipTimeline, highlight: string) {
  const item = captionItem(timeline); if (item?.captions) item.captions.style = { ...item.captions.style, highlight };
}
export function placeCaptions(timeline: ClipTimeline, centre: number) {
  const item = captionItem(timeline); if (!item) return;
  item.x = round((1 - item.width) / 2); item.y = round(Math.min(1 - item.height, Math.max(0, centre - item.height / 2)));
}
/** When the frame changes shape, captions keep their place (top, middle, bottom) and their size relative to the frame. */
export function reshapeCaptions(timeline: ClipTimeline, from: ClipFormat, to: ClipFormat) {
  const item = captionItem(timeline); if (!item?.captions || from === to) return;
  const place = placeOf(item, from), style = item.captions.style;
  style.fontSize = Math.round(Math.min(CAPTION_SIZE.max, Math.max(CAPTION_SIZE.min, style.fontSize * formatScale(to) / formatScale(from))));
  if (!place) return;
  const box = captionBox(to); item.width = box.width; item.height = box.height;
  placeCaptions(timeline, captionPlaces(to).find(value => value.label === place)!.centre);
}
export function moveItem(timeline: ClipTimeline, id: string, x: number, y: number) {
  const entry = findItem(timeline, id); if (!entry) return;
  entry.item.x = round(Math.min(1 - entry.item.width, Math.max(0, x))); entry.item.y = round(Math.min(1 - entry.item.height, Math.max(0, y)));
}

function word(timeline: ClipTimeline, segment: string, index: number) {
  return captionItem(timeline)?.captions?.segments.find(value => value.id === segment)?.words[index] ?? null;
}
/** Changes one caption word; an empty word is ignored. */
export function editWord(timeline: ClipTimeline, segment: string, index: number, text: string) {
  const value = text.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40), target = word(timeline, segment, index);
  if (value && target) target.text = value;
}
export function toggleEmphasis(timeline: ClipTimeline, segment: string, index: number) {
  const target = word(timeline, segment, index); if (!target) return;
  if (target.emphasis) delete target.emphasis; else target.emphasis = true;
}

/** New hook words: the box is sized for them and stays where it was put. */
export function setHookText(timeline: ClipTimeline, short: ClipShortInfo, text: string) {
  const value = text.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 160), item = hookOf(timeline);
  if (!value || !item) return;
  const fresh = hookItem(value, '9:16');
  // A hook still in its own place grows upward like a new one; a moved hook stays where it was put.
  const placed = Math.abs(item.y - Math.max(.08, .26 - item.height)) > .005;
  Object.assign(item, { text: fresh.text, fontSize: fresh.fontSize, height: fresh.height, y: placed ? round(Math.min(item.y, 1 - fresh.height)) : fresh.y });
  short.hook = value;
}
export const hookAlways = (timeline: ClipTimeline) => { const item = hookOf(timeline); return !!item && item.durationMs >= pictureMs(timeline) - 50; };
export function setHookSpan(timeline: ClipTimeline, always: boolean) {
  const item = hookOf(timeline), length = pictureMs(timeline); if (!item || length <= 0) return;
  item.startMs = 0; item.durationMs = always ? length : Math.min(HOOK_MS, length);
}

/** The post as pasted into TikTok, Reels or YouTube: the caption, then its hashtags; with the title first for the file saved beside the video. */
export const postText = (short: Pick<ClipShortInfo, 'title' | 'caption' | 'hashtags'>, withTitle = false) =>
  [withTitle ? short.title : '', short.caption, short.hashtags.map(tag => `#${tag}`).join(' ')].map(part => part.trim()).filter(Boolean).join('\n\n');
/** Hashtags as typed, with or without #, kept as plain words. */
export const parseHashtags = (text: string) => [...new Set(text.split(/[\s,]+/).map(tag => tag.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 60)).filter(Boolean))].slice(0, 30);
/** The post copied with the video. A new title also renames the project while it still has the old one. */
export function setPost(short: ClipShortInfo, draft: Pick<ClipDraft, 'name'>, patch: { title?: string; caption?: string; hashtags?: string }) {
  if (patch.title !== undefined) {
    const title = patch.title.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 160);
    if (title) { if (draft.name === short.title.slice(0, 120)) draft.name = title.slice(0, 120); short.title = title; }
  }
  if (patch.caption !== undefined) short.caption = patch.caption.replace(/[\u0000-\u0008\u000b-\u001f]+/g, '').trim().slice(0, 2200);
  if (patch.hashtags !== undefined) short.hashtags = parseHashtags(patch.hashtags);
}
