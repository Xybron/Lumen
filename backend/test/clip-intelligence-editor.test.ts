import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClipRecording, ClipShortCandidate, ClipTimeline } from '../../shared/clips.js';
import { applyCaptions, buildSegments, editSegmentText, fitCaptions, mergeWithNext, presetStyle, repage, splitSegment, timelineWords } from '../../frontend/src/lib/clip-captions.js';
import { cameraPath, cropPosition, framedPositionX, reframeCentre, visibleWidth } from '../../frontend/src/lib/clip-reframe.js';
import { applyShortStyle, buildShort, DEFAULT_SHORT_STYLE, emphasiseKeywords, trimRanges } from '../../frontend/src/lib/clip-shorts.js';
import { makeItem, makeTrack } from '../../frontend/src/lib/clip-timeline.js';
import { timelineSchema } from '../src/clip-timeline.js';
import { fitCaptionFont } from '../../shared/caption-render.js';

const words = (text: string, start = 0, step = 300) => text.split(' ').map((word, index) => ({ text: word, startMs: start + index * step, endMs: start + index * step + 250 }));
function assertOrdered(segments: ReturnType<typeof buildSegments>, durationMs: number) {
  for (const [index, segment] of segments.entries()) {
    assert.ok(segment.startMs >= 0 && segment.endMs <= durationMs && segment.endMs > segment.startMs, 'segment inside the item');
    if (index) assert.ok(segment.startMs >= segments[index - 1]!.endMs, 'segments never overlap');
    for (const word of segment.words) assert.ok(word.startMs >= segment.startMs && word.endMs <= segment.endMs && word.endMs > word.startMs, 'words inside their segment');
  }
}

test('captions group words into short phrases at punctuation, pauses and the word limit', () => {
  const source = [...words('God is faithful. He will never leave you', 0), ...words('Amen and amen', 5000)];
  const segments = buildSegments(source, 3, 8000);
  assert.deepEqual(segments.map(segment => segment.words.map(word => word.text).join(' ')), ['God is faithful.', 'He will never', 'leave you', 'Amen and amen']);
  assertOrdered(segments, 8000);
});

test('caption words never share a start, so phrases cannot overlap', () => {
  const source = [{ text: 'a', startMs: 100, endMs: 400 }, { text: 'b', startMs: 100, endMs: 400 }, { text: 'c.', startMs: 100, endMs: 400 }, { text: 'd', startMs: 100, endMs: 400 }];
  const segments = buildSegments(source, 1, 1000);
  assert.equal(segments.length, 4);
  assertOrdered(segments, 1000);
});

test('timeline words follow each recording clip trim and order', () => {
  const main = makeTrack('video', 'Main');
  const first = Object.assign(makeItem('video', 'A', 2000, { kind: 'recording', id: 'rec_a' }), { startMs: 0, inMs: 10_000 });
  const second = Object.assign(makeItem('video', 'B', 1000, { kind: 'recording', id: 'rec_a' }), { startMs: 2000, inMs: 1000 });
  main.items.push(first, second);
  const timeline: ClipTimeline = { version: 1, background: '#000000', tracks: [main] };
  const transcript = [{ text: 'early', startMs: 1200, endMs: 1500 }, { text: 'late', startMs: 10_500, endMs: 10_900 }, { text: 'outside', startMs: 50_000, endMs: 50_400 }];
  assert.deepEqual(timelineWords(timeline, new Map([['rec_a', transcript]])), [
    { text: 'late', startMs: 500, endMs: 900 },
    { text: 'early', startMs: 2200, endMs: 2500 },
  ]);
});

test('editing a phrase keeps timings for the same word count and spreads new words otherwise', () => {
  const [segment] = buildSegments(words('grace upon grace'), 5, 2000);
  const before = segment!.words.map(word => word.startMs);
  editSegmentText(segment!, 'Grace upon Grace!');
  assert.deepEqual(segment!.words.map(word => word.startMs), before);
  assert.equal(segment!.words[2]!.text, 'Grace!');
  editSegmentText(segment!, 'His grace is enough today');
  assert.equal(segment!.words.length, 5);
  assert.equal(segment!.words[4]!.endMs, segment!.endMs);
});

test('split, merge, re-page and trims keep captions valid', () => {
  const style = presetStyle('pop');
  const captions = { style, segments: buildSegments(words('Trust in the Lord with all your heart'), 8, 4000) };
  const id = captions.segments[0]!.id;
  const right = splitSegment(captions, id);
  assert.ok(right);
  assert.equal(captions.segments.length, 2);
  assert.ok(mergeWithNext(captions, id));
  assert.equal(captions.segments.length, 1);
  repage(captions, 2, 4000);
  assert.equal(captions.segments.length, 4);
  const trimmed = fitCaptions(captions, 700, 1500);
  assertOrdered(trimmed.segments, 1500);
  assert.equal(trimmed.segments[0]!.words[0]!.text, 'the');
});

test('a 16:9 source in a 9:16 frame shows under a third of its width; the crop centres on the speaker', () => {
  const visible = visibleWidth({ width: 1, height: 1, fit: 'cover' }, '9:16', 16 / 9);
  assert.ok(Math.abs(visible - (9 / 16) / (16 / 9)) < 1e-9);
  assert.equal(cropPosition(.5, visible), .5);
  assert.equal(cropPosition(.05, visible), 0);
  assert.equal(cropPosition(.98, visible), 1);
  assert.equal(visibleWidth({ width: 1, height: 1, fit: 'cover' }, '16:9', 16 / 9), 1);
});

test('the camera path holds still for small movement and pans after a walk', () => {
  const visible = 9 / 16 / (16 / 9);
  const still = cameraPath(Array.from({ length: 40 }, (_, index) => ({ atMs: index * 400, x: .5 + (index % 2 ? .01 : -.01) })), visible);
  assert.ok(still.length <= 3, `a still speaker needs few keyframes, got ${still.length}`);
  assert.ok(still.every(frame => Math.abs(frame.x - .5) < .02));
  const walk = cameraPath(Array.from({ length: 60 }, (_, index) => ({ atMs: index * 400, x: index < 15 ? .3 : .7 })), visible);
  assert.ok(walk.every((frame, index) => !index || frame.atMs > walk[index - 1]!.atMs));
  assert.ok(Math.abs(walk[walk.length - 1]!.x - .7) < .06, 'the camera catches up with the speaker');
  const gaps = cameraPath([{ atMs: 0, x: null }, { atMs: 400, x: .6 }, { atMs: 800, x: null }], visible);
  assert.ok(gaps.every(frame => Number.isFinite(frame.x)));
});

test('framing interpolates the path in source time and follows trims', () => {
  const item = Object.assign(makeItem('video', 'A', 4000, { kind: 'recording', id: 'rec_a' }), { startMs: 1000, inMs: 10_000, reframe: { mode: 'speaker' as const, keyframes: [{ atMs: 10_000, x: .3 }, { atMs: 12_000, x: .7 }] } });
  assert.equal(reframeCentre(item.reframe, 11_000), .5);
  assert.equal(reframeCentre(item.reframe, 9_000), .3);
  assert.equal(framedPositionX(item, '9:16', 16 / 9, 2000), .5);
});

const recording = { id: 'rec_a', name: 'Sunday', status: 'complete', durationMs: 600_000, posterReady: true } as unknown as ClipRecording;
const transcript = words('Faith comes by hearing and hearing by the word of God. So keep listening and keep believing today.', 30_000, 400);
test('a summary becomes an editable short with dissolves, a hook, captions and framing that pass server validation', () => {
  const candidate: ClipShortCandidate = { id: 'short_1', kind: 'summary', title: 'Faith comes by hearing', hook: 'Where does faith come from?', caption: 'Faith grows as we listen.', hashtags: ['faith'], score: 90, reason: 'Clear', excerpt: '', durationMs: 7000,
    ranges: [{ startMs: 30_000, endMs: 34_400 }, { startMs: 35_200, endMs: 37_800 }] };
  const input = buildShort(candidate, recording, transcript, { format: '9:16', style: DEFAULT_SHORT_STYLE, framing: [[{ atMs: 30_000, x: .4 }, { atMs: 34_000, x: .6 }], [{ atMs: 35_200, x: .5 }]] });
  const timeline = input.timeline!;
  assert.equal(input.format, '9:16');
  assert.equal(timeline.tracks[0]!.items.length, 2);
  assert.equal(timeline.tracks[0]!.items[1]!.transitionIn?.kind, 'dissolve');
  assert.ok(timeline.tracks[0]!.items.every(item => item.reframe?.keyframes.length));
  const caption = timeline.tracks.flatMap(track => track.items).find(item => item.captions);
  assert.ok(caption && caption.captions!.segments.length > 2);
  const hook = timeline.tracks.flatMap(track => track.items).find(item => item.name === 'Hook');
  assert.equal(hook?.font, 'montserrat', 'The hook is drawn by the shared renderer.');
  assert.deepEqual(input.short, { candidateId: 'short_1', title: 'Faith comes by hearing', hook: 'Where does faith come from?', caption: 'Faith grows as we listen.', hashtags: ['faith'] });
  assert.equal(caption!.captions!.style.font, 'montserrat');
  const parsed = timelineSchema.safeParse(timeline);
  assert.ok(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3)));
});

test('the shared short style changes the look but keeps edits', () => {
  const candidate: ClipShortCandidate = { id: 'short_2', kind: 'moment', title: 'Faith', hook: 'Faith comes by hearing', caption: '', hashtags: [], score: 80, reason: '', excerpt: '', durationMs: 6000, ranges: [{ startMs: 30_000, endMs: 36_000 }] };
  const input = buildShort(candidate, recording, transcript, { format: '9:16', style: DEFAULT_SHORT_STYLE, framing: null }), timeline = input.timeline!;
  const caption = () => timeline.tracks.flatMap(track => track.items).find(item => item.captions)!;
  const hook = () => timeline.tracks.flatMap(track => track.items).find(item => item.name === 'Hook');
  caption().y = .2; caption().captions!.segments[0]!.words[0]!.text = 'Edited';
  applyShortStyle(timeline, { ...DEFAULT_SHORT_STYLE, template: 'boxed', highlight: '#67e8f9', hook: false }, '9:16', input.short!);
  assert.equal(caption().captions!.style.background, '#0a0a0ccc'); assert.equal(caption().captions!.style.highlight, '#67e8f9');
  assert.equal(caption().y, .2, 'A moved caption stays where it was put.');
  assert.ok(caption().captions!.segments.some(segment => segment.words.some(word => word.text === 'Edited')), 'Edited words survive a new template.');
  assert.equal(hook(), undefined);
  const logo = { id: 'asset_logo', width: 400, height: 200 };
  applyShortStyle(timeline, { ...DEFAULT_SHORT_STYLE, hook: true, logo: true, logoAsset: logo }, '9:16', input.short!);
  const placed = timeline.tracks.flatMap(track => track.items).find(item => item.name === 'Logo')!;
  assert.equal(placed.source?.id, 'asset_logo'); assert.equal(placed.durationMs, 6000); assert.ok(placed.x + placed.width <= 1);
  assert.ok(hook(), 'Switching the hook back on restores it.');
  applyShortStyle(timeline, { ...DEFAULT_SHORT_STYLE, logo: false, logoAsset: logo }, '9:16', input.short!);
  assert.equal(timeline.tracks.flatMap(track => track.items).filter(item => item.name === 'Logo').length, 0);
  assert.ok(timelineSchema.safeParse(timeline).success);
});

test('long suggestions end at a sentence within the chosen length', () => {
  const words = Array.from({ length: 80 }, (_, index) => ({ text: index % 10 === 9 ? 'end.' : 'word', startMs: index * 1000, endMs: index * 1000 + 800 }));
  const cut = trimRanges([{ startMs: 0, endMs: 80_000 }], words, 30_000);
  assert.equal(cut.trimmed, true);
  assert.equal(cut.ranges[0]!.endMs, 29_800 + 250, 'It ends just after the last sentence inside 30 seconds.');
  assert.equal(trimRanges([{ startMs: 0, endMs: 20_000 }], words, 30_000).trimmed, false);
  const pieces = trimRanges([{ startMs: 0, endMs: 20_000 }, { startMs: 40_000, endMs: 70_000 }], words, 30_000);
  assert.equal(pieces.ranges.length, 2); assert.ok(pieces.ranges[1]!.endMs <= 50_250);
});

test('title words are emphasised where they are spoken, never back to back', () => {
  const captions = { style: DEFAULT_SHORT_STYLE as never, segments: [{ id: 'a', startMs: 0, endMs: 4000, words: ['Faith', 'is', 'faith', 'and', 'more', 'than', 'that', 'my', 'faith'].map((text, index) => ({ text, startMs: index * 400, endMs: index * 400 + 300 })) }] };
  emphasiseKeywords(captions as never, 'Faith over fear');
  assert.deepEqual(captions.segments[0]!.words.map(word => !!(word as { emphasis?: boolean }).emphasis), [true, false, false, false, false, false, false, false, true]);
});

test('a long hook shrinks and its box grows so the headline is never clipped', () => {
  const short = (hook: string) => buildShort({ id: 's', kind: 'moment', title: 't', hook, caption: '', hashtags: [], score: 1, reason: '', excerpt: '', durationMs: 4000, ranges: [{ startMs: 30_000, endMs: 34_000 }] }, recording, transcript, { format: '9:16', style: DEFAULT_SHORT_STYLE, framing: null })
    .timeline!.tracks.flatMap(track => track.items).find(item => item.name === 'Hook')!;
  const brief = short('Grace changes everything'), long = short('Focus on legacy, trust God’s preparation, praise always, and be grateful');
  assert.equal(brief.fontSize, 58);
  assert.ok(long.fontSize < brief.fontSize && long.fontSize >= 42);
  assert.ok(long.height > brief.height && long.height <= .32);
  // Three wrapped lines at 1.25 line height must fit the box.
  assert.ok(long.height * 1080 >= 3 * 1.25 * long.fontSize);
});

test('a caption phrase too tall for its box shrinks to fit, never below 60%', () => {
  const measure = (text: string, px: number) => text.length * px * .6;
  const style = { animation: 'pop' as const, background: '#00000000' };
  assert.equal(fitCaptionFont(['GRACE'], style, 600, 200, 100, measure), 100);
  const fitted = fitCaptionFont(['THIS', 'STATEMENT', 'THAT'], style, 600, 200, 100, measure);
  assert.ok(fitted < 100 && fitted >= 60);
  assert.equal(fitCaptionFont(['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT'], style, 100, 50, 100, measure), 61);
});

test('captions added to an existing project replace the previous caption layer', () => {
  const main = makeTrack('video', 'Main');
  main.items.push(Object.assign(makeItem('video', 'A', 6000, { kind: 'recording', id: 'rec_a' }), { inMs: 30_000 }));
  const timeline: ClipTimeline = { version: 1, background: '#000000', tracks: [main, makeTrack('text', 'Text')] };
  const source = timelineWords(timeline, new Map([['rec_a', transcript]]));
  const first = applyCaptions(timeline, '16:9', source, presetStyle('clean', '16:9'));
  const second = applyCaptions(timeline, '16:9', source, presetStyle('pop', '16:9'));
  assert.equal(first?.id, second?.id);
  assert.equal(timeline.tracks.filter(track => track.items.some(item => item.captions)).length, 1);
  assert.ok(timelineSchema.safeParse(timeline).success);
});
