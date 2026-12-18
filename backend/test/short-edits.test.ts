import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClipRecording, ClipShortCandidate } from '../../shared/clips.js';
import { captionItem } from '../../frontend/src/lib/clip-captions.js';
import { buildShort, DEFAULT_SHORT_STYLE, HOOK_MS } from '../../frontend/src/lib/clip-shorts.js';
import { captionPlaces, editWord, hookAlways, moveItem, parseHashtags, placeCaptions, placeOf, reshapeCaptions, setCaptionColour, setCaptionSize, setCaptionTemplate, setCaptionWords, setHookSpan, setHookText, setPost, toggleEmphasis } from '../../frontend/src/lib/short-edits.js';
import { timelineSchema } from '../src/clip-timeline.js';

const words = (text: string, start = 0, step = 300) => text.split(' ').map((word, index) => ({ text: word, startMs: start + index * step, endMs: start + index * step + 250 }));
const recording = { id: 'rec_a', durationMs: 600_000 } as Pick<ClipRecording, 'id' | 'durationMs'>;
const transcript = words('Learn to thank God for the little things. He loads us daily with benefits and opens doors for greater things.', 30_000, 400);
const candidate: ClipShortCandidate = { id: 'short_a', kind: 'moment', title: 'Gratitude opens doors', hook: 'Learn to thank God for the little things', caption: 'Thank Him today.', hashtags: ['faith'], score: 90, reason: '', excerpt: '', durationMs: 8000, ranges: [{ startMs: 30_000, endMs: 38_000 }] };
const made = () => buildShort(candidate, recording, transcript, { format: '9:16', style: DEFAULT_SHORT_STYLE, framing: null });
const hookOf = (input: ReturnType<typeof made>) => input.timeline!.tracks.flatMap(track => track.items).find(item => item.name === 'Hook')!;

test('a new caption template keeps the placement and a colour chosen on purpose', () => {
  const { timeline } = made(), item = captionItem(timeline!)!;
  placeCaptions(timeline!, .3);
  setCaptionColour(timeline!, '#ff8fd0');
  setCaptionTemplate(timeline!, 'karaoke');
  assert.equal(item.captions!.style.preset, 'karaoke');
  assert.equal(item.captions!.style.highlight, '#ff8fd0', 'the pink chosen before stays');
  assert.equal(placeOf(item), 'Top');
  setCaptionColour(timeline!, '#ddfb73'); setCaptionTemplate(timeline!, 'bold'); setCaptionTemplate(timeline!, 'boxed');
  assert.equal(item.captions!.style.highlight, '#ffd84d', 'the style’s own colour follows the style');
  assert.ok(item.captions!.segments.every(segment => segment.words.length <= 5), 'Boxed shows up to 5 words');
  setCaptionWords(timeline!, 1);
  assert.ok(item.captions!.segments.every(segment => segment.words.length === 1));
  setCaptionSize(timeline!, 500);
  assert.equal(item.captions!.style.fontSize, 140, 'size stays readable');
  moveItem(timeline!, item.id, .5, 2);
  assert.equal(item.y, Number((1 - item.height).toFixed(3)), 'a box never leaves the picture');
  assert.equal(placeOf(item), null);
  assert.doesNotThrow(() => timelineSchema.parse(timeline));
});

test('caption words can be changed and coloured, but never emptied', () => {
  const { timeline } = made(), item = captionItem(timeline!)!, segment = item.captions!.segments[0]!;
  editWord(timeline!, segment.id, 0, '  Learning ');
  editWord(timeline!, segment.id, 1, '   ');
  toggleEmphasis(timeline!, segment.id, 0);
  assert.equal(segment.words[0]!.text, 'Learning');
  assert.equal(segment.words[1]!.text, 'to');
  assert.equal(segment.words[0]!.emphasis, true);
  toggleEmphasis(timeline!, segment.id, 0);
  assert.equal('emphasis' in segment.words[0]!, false);
});

test('the hook grows upward for longer words, stays where it was moved, and can stay on', () => {
  const input = made(), timeline = input.timeline!, hook = hookOf(input), before = hook.height;
  setHookText(timeline, input.short!, 'Thank God for the little things, and watch Him open doors for greater things in your life');
  assert.ok(hook.height > before, 'longer words get a taller box');
  assert.equal(hook.y, .08, 'it grows upward, but never into the app bar at the top');
  assert.equal(input.short!.hook, hook.text);
  moveItem(timeline, hook.id, hook.x, .5);
  setHookText(timeline, input.short!, 'Gratitude opens doors');
  assert.equal(hook.y, .5, 'a moved hook stays put');
  assert.equal(hookAlways(timeline), false);
  setHookSpan(timeline, true);
  assert.equal(hookAlways(timeline), true);
  setHookSpan(timeline, false);
  assert.equal(hook.durationMs, HOOK_MS);
});

test('the post renames the project with its title and keeps hashtags tidy', () => {
  const input = made(), draft = { name: input.name };
  setPost(input.short!, draft, { title: '  Gratitude, in one minute ', hashtags: 'faith, #Gratitude ##faith #give-thanks' });
  assert.equal(input.short!.title, 'Gratitude, in one minute');
  assert.equal(draft.name, 'Gratitude, in one minute');
  assert.deepEqual(input.short!.hashtags, ['faith', 'Gratitude', 'givethanks']);
  const renamed = { name: 'Sunday highlight' };
  setPost(input.short!, renamed, { title: 'Another title', caption: ' Line one\nLine two ' });
  assert.equal(renamed.name, 'Sunday highlight', 'a project named by hand keeps its name');
  assert.equal(input.short!.caption, 'Line one\nLine two');
  assert.deepEqual(parseHashtags('#a '.repeat(40) + Array.from({ length: 40 }, (_, index) => `#t${index}`).join(' ')).length, 30);
});

test('changing the frame shape keeps captions in their place and the same size relative to the frame', () => {
  const { timeline } = made(), item = captionItem(timeline!)!;
  placeCaptions(timeline!, captionPlaces('9:16').find(place => place.label === 'Top')!.centre);
  const portraitSize = item.captions!.style.fontSize;
  reshapeCaptions(timeline!, '9:16', '16:9');
  assert.equal(placeOf(item, '16:9'), 'Top', 'top captions stay at the top of a wide frame');
  assert.equal(item.width, .8);
  assert.equal(item.captions!.style.fontSize, Math.round(portraitSize * .72));
  reshapeCaptions(timeline!, '16:9', '1:1');
  assert.equal(placeOf(item, '1:1'), 'Top');
  reshapeCaptions(timeline!, '1:1', '9:16');
  assert.equal(placeOf(item, '9:16'), 'Top');
  assert.ok(Math.abs(item.captions!.style.fontSize - portraitSize) <= 2, 'a round trip comes back to about the same size');
  // Captions dragged somewhere of the operator's own keep that spot; only their size follows the frame.
  item.x = .05; item.y = .41;
  reshapeCaptions(timeline!, '9:16', '16:9');
  assert.deepEqual([item.x, item.y], [.05, .41]);
  assert.equal(timelineSchema.safeParse(timeline).success, true);
});
