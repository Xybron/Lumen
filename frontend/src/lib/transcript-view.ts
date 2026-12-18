import type { ClipTimelineItem } from '../../../shared/clips';
import type { Passage, WordView } from './clip-text-edit';

/** The caption word shown for a heard word: its text as edited and whether it is coloured. */
export interface CaptionLink { segment: string; index: number; text: string; emphasis: boolean }
/** Words chosen in the transcript: a run within one passage, by position. */
export interface TextSelection { passage: string; from: number; to: number }

const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/** Pairs each heard word with the caption word shown for it, matched by time and, where it still reads the same, by text. */
export function captionLinks(passages: readonly Passage[], item: ClipTimelineItem | null) {
  const links = new Map<string, CaptionLink & { startMs: number }>();
  if (!item?.captions) return links;
  const all = item.captions.segments.flatMap(segment => segment.words.map((word, index) => ({ segment: segment.id, index, text: word.text, emphasis: !!word.emphasis, startMs: item.startMs + word.startMs })));
  let cursor = 0;
  for (const word of passages.flatMap(passage => passage.words)) {
    if (word.atMs === null) continue;
    while (cursor < all.length && all[cursor]!.startMs < word.atMs - 250) cursor++;
    let best = -1;
    for (let index = cursor; index < all.length && all[index]!.startMs <= word.atMs + 250; index++) {
      if (bare(all[index]!.text) === bare(word.text)) { best = index; break; }
      if (best < 0) best = index;
    }
    if (best >= 0) { links.set(word.key, all[best]!); cursor = best + 1; }
  }
  return links;
}

/** Running text in paragraphs: a break after a sentence of a long paragraph, at a long silence, and where the passage starts or ends. */
export function paragraphs(passage: Passage) {
  const result: { id: string; words: { index: number; word: WordView }[] }[] = [];
  let current: (typeof result)[number] | null = null;
  for (const [index, word] of passage.words.entries()) {
    const previous = passage.words[index - 1];
    const breaks = !current || !previous || previous.outside !== word.outside || word.startMs - previous.endMs > 2000 || (/[.!?]["')\]]?$/.test(previous.text) && current.words.length >= 28);
    if (breaks) result.push(current = { id: word.key, words: [] });
    current!.words.push({ index, word });
  }
  return result;
}

/** What a selection holds: how many words, how long they are heard, and whether every one is already cut. */
export type SelectionSummary = NonNullable<ReturnType<typeof selectionSummary>>;
export function selectionSummary(passages: readonly Passage[], selection: TextSelection | null) {
  const passage = selection ? passages.find(value => value.id === selection.passage) : undefined;
  if (!passage || !selection) return null;
  const words = passage.words.slice(selection.from, selection.to + 1), heard = words.filter(word => word.atMs !== null);
  return {
    passage, words, cut: heard.length === 0,
    heardMs: heard.length ? heard.at(-1)!.endAtMs! - heard[0]!.atMs! : 0,
  };
}
