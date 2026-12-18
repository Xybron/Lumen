import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import type { ClipTimeline, ClipTimelineItem, ClipTranscriptWord } from '../../shared/clips.js';
import { drawTitle, layoutTitle, type CaptionContext } from '../../shared/caption-render.js';
import { applyCaptions, captionItem, captionTrack, presetStyle, timelineWords } from '../../frontend/src/lib/clip-captions.js';
import { endOf, makeItem, makeTrack } from '../../frontend/src/lib/clip-timeline.js';
import { addScriptureCard, hasCard, placeQuotes, removeScriptureCard, scriptureCards, type PlacedQuote } from '../../frontend/src/lib/clip-scripture.js';
import { registerCaptionFonts } from '../src/clip-captions.js';
import { timelineSchema } from '../src/clip-timeline.js';

const words: ClipTranscriptWord[] = Array.from({ length: 120 }, (_, index) => ({ text: `w${index}`, startMs: index * 500, endMs: index * 500 + 400 }));
const clip = (startMs: number, inMs: number, durationMs: number) => Object.assign(makeItem('video', 'Sermon', durationMs, { kind: 'recording', id: 'rec_a' }), { startMs, inMs });
/** A short: two passages of one recording, a hook for its first seconds, and captions. */
function short(): ClipTimeline {
  const main = makeTrack('video', 'Main video'), text = makeTrack('text', 'Text');
  main.items.push(clip(0, 10_000, 10_000), clip(10_000, 30_000, 10_000));
  text.items.push(Object.assign(makeItem('text', 'Hook', 3000), { text: 'Hook', x: .08, y: .13, width: .84, height: .12 }));
  const timeline: ClipTimeline = { version: 1, background: '#000000', tracks: [main, text] };
  assert.ok(applyCaptions(timeline, '9:16', timelineWords(timeline, new Map([['rec_a', words]])), presetStyle('bold')));
  return timeline;
}
const quote = (startMs: number, endMs: number, recordingId = 'rec_a'): PlacedQuote['quote'] =>
  ({ id: `19.103.2@${startMs}`, reference: 'Psalms 103:2', version: 'KJV', text: 'Bless the LORD, O my soul, and forget not all his benefits.', startMs, endMs, recordingId });
const valid = (timeline: ClipTimeline) => { const result = timelineSchema.safeParse(timeline); assert.equal(result.success, true, JSON.stringify(result.error?.issues.slice(0, 3))); };

test('a quote is offered where the cut plays most of it', () => {
  const placed = placeQuotes(short(), [quote(12_000, 15_000), quote(19_000, 31_000), quote(25_000, 27_000), quote(12_000, 15_000, 'rec_b'), quote(31_000, 34_000)]);
  // Said inside the first passage, and inside the second; the one across the cut is mostly cut, and the others are not in the short.
  assert.deepEqual(placed.map(value => [value.startMs, value.endMs]), [[2000, 5000], [11_000, 14_000]]);
});

test('a verse card goes under the captions, clear of the hook, for as long as it takes to read', () => {
  const timeline = short(), [placed] = placeQuotes(timeline, [quote(12_000, 15_000)]);
  const id = addScriptureCard(timeline, placed!, '9:16');
  valid(timeline);
  const track = timeline.tracks.find(value => value.items.some(item => item.id === id))!, card = track.items[0]!;
  // The hook holds the text track until 3 s, so the card gets a track of its own, under the captions.
  assert.equal(track.name, 'Scripture');
  assert.equal(timeline.tracks.indexOf(track), timeline.tracks.indexOf(captionTrack(timeline)!) - 1);
  assert.deepEqual([card.startMs, card.durationMs, card.text, card.label], [2000, 4800, 'Bless the LORD, O my soul, and forget not all his benefits.', { text: 'Psalms 103:2 · KJV', color: '#ddfb73' }]);
  assert.deepEqual([card.font, card.x, card.width], ['serif', .09, .82]);
  assert.ok(hasCard(timeline, placed!));
  assert.deepEqual(placeQuotes(timeline, [quote(12_000, 15_000)]).filter(value => !hasCard(timeline, value)), []);
  // A second card at a free moment shares the track.
  const [later] = placeQuotes(timeline, [{ ...quote(32_000, 35_000), id: 'later', reference: 'John 3:16' }]);
  const second = addScriptureCard(timeline, later!, '9:16');
  assert.equal(track.items.map(item => item.id).join(), [id, second].join());
  assert.deepEqual(scriptureCards(timeline).map(item => item.name), ['Psalms 103:2', 'John 3:16']);
  // Taking the cards off takes their track too.
  assert.ok(removeScriptureCard(timeline, id!) && removeScriptureCard(timeline, second!));
  assert.equal(timeline.tracks.some(value => value.name === 'Scripture'), false);
  valid(timeline);
});

test('a card makes way for captions moved up into its place', () => {
  const timeline = short(), [placed] = placeQuotes(timeline, [quote(12_000, 15_000)]);
  Object.assign(captionItem(timeline)!, { y: .28 });
  addScriptureCard(timeline, placed!, '9:16');
  const card = scriptureCards(timeline)[0]!;
  // Captions now fill 28–48%; the card takes the room below them, still clear of the platforms' buttons.
  assert.deepEqual([card.y, card.height], [.5, .26]);
  Object.assign(captionItem(timeline)!, { y: .5 });
  removeScriptureCard(timeline, card.id); addScriptureCard(timeline, placed!, '9:16');
  // Captions now fill 50–70% while the hook holds 13–25%: the card fits between, a little shorter.
  assert.deepEqual([scriptureCards(timeline)[0]!.y, scriptureCards(timeline)[0]!.height], [.27, .21]);
});

test('a card stays clear of a tall hook shown the whole time, and of the captions', () => {
  const timeline = short(), [placed] = placeQuotes(timeline, [quote(12_000, 15_000)]), hook = timeline.tracks[1]!.items[0]!;
  Object.assign(hook, { y: .08, height: .222, durationMs: 20_000 });
  addScriptureCard(timeline, placed!, '9:16');
  // The hook fills 8–30% and the captions 60–80%: the card takes the band between, a little shorter.
  assert.deepEqual([scriptureCards(timeline)[0]!.y, scriptureCards(timeline)[0]!.height], [.322, .258]);
});

test('a card near the end stops with the short', () => {
  const timeline = short(), [placed] = placeQuotes(timeline, [quote(37_000, 39_500)]);
  const id = addScriptureCard(timeline, placed!, '16:9')!, card = scriptureCards(timeline).find(item => item.id === id)!;
  assert.deepEqual([card.startMs, endOf(card)], [17_000, 20_000]);
  valid(timeline);
});

test('the station accepts a label only on text drawn in a chosen font, as one line', () => {
  const timeline = short(), [placed] = placeQuotes(timeline, [quote(12_000, 15_000)]);
  addScriptureCard(timeline, placed!, '9:16');
  const card = scriptureCards(timeline)[0]!;
  delete card.font;
  assert.equal(timelineSchema.safeParse(timeline).success, false);
  card.font = 'serif'; card.label = { text: 'Psalms\n103:2', color: '#ddfb73' };
  assert.equal(timelineSchema.safeParse(timeline).success, false);
});

test('the export draws the card: its reference in the label colour above the verse, across the box', () => {
  registerCaptionFonts();
  const item: Pick<ClipTimelineItem, 'text' | 'font' | 'fontSize' | 'fontWeight' | 'color' | 'background' | 'align' | 'label'> = {
    text: 'Bless the LORD, O my soul, and forget not all his benefits.', font: 'serif', fontSize: 34, fontWeight: 600, color: '#f6efd9', background: '#111214cc', align: 'left', label: { text: 'Psalms 103:2 · KJV', color: '#ddfb73' },
  };
  const width = 886, height = 499, canvas = createCanvas(width, height), context = canvas.getContext('2d') as unknown as CaptionContext;
  const layout = layoutTitle(context, item, width, height, 1920);
  assert.equal(layout.label?.text, 'PSALMS 103:2 · KJV');
  assert.deepEqual([layout.left, layout.blockWidth], [0, width]);
  assert.ok(layout.lines.length >= 2 && layout.top > 0);
  drawTitle(context, item, width, height, 1920);
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const lime = (from: number, to: number) => { let count = 0; for (let y = Math.floor(from); y < to; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 4; if (pixels[i]! > 180 && pixels[i + 1]! > 220 && pixels[i + 2]! < 160) count++; } return count; };
  const labelTop = layout.top + layout.padY, textTop = labelTop + layout.label!.height;
  assert.ok(lime(labelTop, textTop) > 50, 'the reference is drawn in lime');
  assert.equal(lime(textTop, layout.top + layout.blockHeight), 0, 'the verse is not');
});
