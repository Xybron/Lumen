import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClipTimeline, ClipTimelineItem, ClipTranscriptWord } from '../../shared/clips.js';
import { applyCaptions, captionItem, presetStyle, timelineWords } from '../../frontend/src/lib/clip-captions.js';
import { carryLifted, followMain, isPacked, packSequence, type FollowOptions } from '../../frontend/src/lib/clip-ripple.js';
import { copyTimeline, endOf, makeItem, makeTrack, reorderSequence } from '../../frontend/src/lib/clip-timeline.js';
import { applyTransition } from '../../frontend/src/lib/clip-transitions.js';
import { timelineSchema } from '../src/clip-timeline.js';

// One numbered word every half second of a two-minute recording.
const speech: ClipTranscriptWord[] = Array.from({ length: 240 }, (_, index) => ({ text: `w${index}`, startMs: index * 500, endMs: index * 500 + 400 }));
const transcripts = new Map([['rec_a', speech]]);
const options = (patch: Partial<FollowOptions> = {}): FollowOptions => ({ packed: true, ordered: true, sourceDuration: () => 120_000, transcript: id => transcripts.get(id), ...patch });

function clip(name: string, startMs: number, inMs: number, durationMs: number) {
  return Object.assign(makeItem('video', name, durationMs, { kind: 'recording', id: 'rec_a' }), { startMs, inMs });
}
function layer(kind: ClipTimelineItem['kind'], name: string, startMs: number, durationMs: number) {
  return Object.assign(makeItem(kind, name, durationMs, kind === 'text' ? undefined : { kind: 'asset', id: `asset_${name}` }), { startMs, text: kind === 'text' ? name : '' });
}
/** A cut of the given clips, captioned from its speech, with a hook, a logo, music and a title per extra entry. */
function project(clips: ClipTimelineItem[], titles: [string, number, number][] = []): ClipTimeline {
  const main = makeTrack('video', 'Main video'), overlay = makeTrack('video', 'Overlay'), text = makeTrack('text', 'Text'), audio = makeTrack('audio', 'Audio');
  main.items.push(...clips);
  const end = Math.max(...clips.map(endOf));
  overlay.items.push(layer('image', 'Logo', 0, end));
  text.items.push(layer('text', 'Hook', 0, 3500), ...titles.map(([name, start, length]) => layer('text', name, start, length)));
  audio.items.push(layer('audio', 'Music', 0, end));
  const timeline: ClipTimeline = { version: 1, background: '#000000', tracks: [main, overlay, text, audio] };
  assert.ok(applyCaptions(timeline, '9:16', timelineWords(timeline, transcripts), presetStyle('bold')));
  return timeline;
}
const item = (timeline: ClipTimeline, name: string) => timeline.tracks.flatMap(track => track.items).find(value => value.name === name)!;
const span = (timeline: ClipTimeline, name: string) => { const value = item(timeline, name); return [value.startMs, endOf(value)]; };
const words = (timeline: ClipTimeline) => { const captions = captionItem(timeline)!; return captions.captions!.segments.flatMap(segment => segment.words.map(word => ({ ...word, startMs: word.startMs + captions.startMs }))); };
/** Every caption word is the word spoken under it on the main track. */
function assertCaptionsMatchSpeech(timeline: ClipTimeline) {
  for (const word of words(timeline)) {
    const under = timeline.tracks[0]!.items.filter(value => word.startMs >= value.startMs && word.startMs < endOf(value));
    const spoken = under.map(value => speech.find(entry => entry.startMs === value.inMs + word.startMs - value.startMs)?.text);
    assert.ok(spoken.includes(word.text), `${word.text} at ${word.startMs} is not spoken there (${spoken.join(', ') || 'nothing'})`);
  }
}
function edit(timeline: ClipTimeline, change: (after: ClipTimeline) => void, settings = options()) {
  const after = copyTimeline(timeline);
  change(after);
  if (settings.packed && settings.ordered) packSequence(after.tracks[0]!);
  const place = followMain(timeline, after, settings);
  assert.equal(timelineSchema.safeParse(after).success, true, JSON.stringify(timelineSchema.safeParse(after).error?.issues.slice(0, 3)));
  return { after, place };
}

test('trimming the start of the cut closes the gap, and the captions keep to the speech', () => {
  const before = project([clip('Sermon', 0, 0, 60_000)], [['Name', 20_000, 5000]]);
  const { after, place } = edit(before, timeline => Object.assign(item(timeline, 'Sermon'), { inMs: 10_000, durationMs: 50_000 }));
  assert.deepEqual(span(after, 'Sermon'), [0, 50_000]);
  assert.deepEqual(span(after, 'Captions'), [0, 50_000]);
  assert.equal(words(after)[0]!.text, 'w20');
  assert.equal(words(after).length, 100);
  assertCaptionsMatchSpeech(after);
  // The hook stays at the start; the logo and music still run to the end; a title stays over its moment.
  assert.deepEqual(span(after, 'Hook'), [0, 3500]);
  assert.deepEqual(span(after, 'Logo'), [0, 50_000]);
  assert.deepEqual([...span(after, 'Music'), item(after, 'Music').inMs], [0, 50_000, 0]);
  assert.deepEqual(span(after, 'Name'), [10_000, 15_000]);
  // The playhead stays on the same picture, or moves to the join when its picture went.
  assert.equal(place(15_000), 5000);
  assert.equal(place(4000), 0);
});

test('trimming the end of the cut ends the captions and layers with the picture', () => {
  const before = project([clip('Sermon', 0, 0, 60_000)], [['Over the cut', 50_000, 4000], ['End card', 56_000, 4000]]);
  const { after } = edit(before, timeline => { item(timeline, 'Sermon').durationMs = 40_000; });
  assert.deepEqual(span(after, 'Captions'), [0, 40_000]);
  // A title over the cut-away picture goes with it; a card that ended the video still does.
  assert.equal(item(after, 'Over the cut'), undefined);
  assert.deepEqual(span(after, 'End card'), [36_000, 40_000]);
  assert.deepEqual(span(after, 'Logo'), [0, 40_000]);
  assert.deepEqual(span(after, 'Music'), [0, 40_000]);
  assert.equal(words(after).at(-1)!.text, 'w79');
  assertCaptionsMatchSpeech(after);
});

test('deleting a clip closes up; its phrases and a title over it go with it', () => {
  const before = project([clip('A', 0, 0, 20_000), clip('B', 20_000, 20_000, 20_000), clip('C', 40_000, 40_000, 20_000)], [['Over B', 25_000, 5000], ['Over C', 45_000, 5000]]);
  const { after, place } = edit(before, timeline => { const main = timeline.tracks[0]!; main.items = main.items.filter(value => value.name !== 'B'); });
  assert.deepEqual(span(after, 'C'), [20_000, 40_000]);
  assert.ok(!words(after).some(word => ['w40', 'w60', 'w79'].includes(word.text)));
  assert.equal(words(after).length, 80);
  assertCaptionsMatchSpeech(after);
  assert.equal(item(after, 'Over B'), undefined);
  assert.deepEqual(span(after, 'Over C'), [25_000, 30_000]);
  assert.deepEqual(span(after, 'Logo'), [0, 40_000]);
  assert.equal(place(30_000), 20_000);
  assert.equal(place(50_000), 30_000);
});

test('reordering clips keeps captions with their speech and titles with their clip', () => {
  const before = project([clip('A', 0, 0, 20_000), clip('B', 20_000, 20_000, 20_000)], [['Over B', 25_000, 3000]]);
  const { after } = edit(before, timeline => reorderSequence(timeline.tracks[0]!, item(timeline, 'B').id, 0), options({ ordered: false }));
  assert.deepEqual(span(after, 'B'), [0, 20_000]);
  assert.deepEqual(span(after, 'A'), [20_000, 40_000]);
  assert.equal(words(after)[0]!.text, 'w40');
  assertCaptionsMatchSpeech(after);
  assert.deepEqual(span(after, 'Over B'), [5000, 8000]);
  // Layers across the whole cut stay where they are.
  assert.deepEqual(span(after, 'Logo'), [0, 40_000]);
  assert.deepEqual(span(after, 'Hook'), [0, 3500]);
});

test('without the magnet a trim keeps its gap and only the captions over cut picture go', () => {
  const before = project([clip('Sermon', 0, 0, 60_000)], [['Name', 20_000, 5000]]);
  const { after } = edit(before, timeline => Object.assign(item(timeline, 'Sermon'), { startMs: 10_000, inMs: 10_000, durationMs: 50_000 }), options({ packed: false }));
  assert.deepEqual(span(after, 'Sermon'), [10_000, 60_000]);
  assert.deepEqual(span(after, 'Captions'), [0, 60_000]);
  assert.equal(words(after)[0]!.startMs, 10_000);
  assertCaptionsMatchSpeech(after);
  assert.deepEqual(span(after, 'Name'), [20_000, 25_000]);
  assert.deepEqual(span(after, 'Logo'), [0, 60_000]);
});

test('a longer trim captions the speech it now shows', () => {
  const before = project([clip('Sermon', 0, 10_000, 30_000)]);
  const { after } = edit(before, timeline => Object.assign(item(timeline, 'Sermon'), { inMs: 5000, durationMs: 45_000 }));
  assert.deepEqual(span(after, 'Captions'), [0, 45_000]);
  assert.equal(words(after).length, 90);
  assert.equal(words(after)[0]!.text, 'w10');
  assertCaptionsMatchSpeech(after);
  // Layers that start the video stay at its start; ones that run to its end still do.
  assert.deepEqual(span(after, 'Hook'), [0, 3500]);
  assert.deepEqual(span(after, 'Logo'), [0, 45_000]);
});

test('a copy of a main clip goes in after it, captioned, and what follows moves along', () => {
  const before = project([clip('A', 0, 0, 20_000), clip('B', 20_000, 20_000, 20_000)], [['Over B', 25_000, 3000]]);
  const after = copyTimeline(before), main = after.tracks[0]!, original = main.items[0]!, copy = { ...copyTimeline(original), id: 'item_copy', name: 'A copy' };
  packSequence(main, [original, copy, main.items[1]!]);
  followMain(before, after, options());
  assert.equal(timelineSchema.safeParse(after).success, true);
  assert.deepEqual(span(after, 'A copy'), [20_000, 40_000]);
  assert.deepEqual(span(after, 'B'), [40_000, 60_000]);
  assert.deepEqual(span(after, 'Over B'), [45_000, 48_000]);
  assert.deepEqual(span(after, 'Captions'), [0, 60_000]);
  assert.equal(words(after).length, 120);
  assertCaptionsMatchSpeech(after);
});

test('a still keeps titles over it in place as its start is trimmed', () => {
  const before = project([Object.assign(layer('image', 'Card', 0, 10_000), { source: { kind: 'asset' as const, id: 'asset_card' } }), clip('Sermon', 10_000, 0, 20_000)], [['Over card', 5000, 2000], ['Over sermon', 12_000, 2000]]);
  const { after } = edit(before, timeline => { item(timeline, 'Card').durationMs = 6000; }, options({ heads: { [item(before, 'Card').id]: 4000 } }));
  assert.deepEqual(span(after, 'Sermon'), [6000, 26_000]);
  assert.deepEqual(span(after, 'Over card'), [1000, 3000]);
  assert.deepEqual(span(after, 'Over sermon'), [8000, 10_000]);
  assertCaptionsMatchSpeech(after);
});

test('a dissolve moves the speech after the cut and its captions together', () => {
  const before = project([clip('A', 0, 0, 20_000), clip('B', 20_000, 20_000, 20_000)]);
  const { after } = edit(before, timeline => { assert.equal(applyTransition(timeline.tracks[0]!, item(timeline, 'B').id, { kind: 'dissolve', durationMs: 1000 }).applied, true); });
  assert.deepEqual(span(after, 'B'), [19_000, 39_000]);
  assert.deepEqual(span(after, 'Captions'), [0, 39_000]);
  assertCaptionsMatchSpeech(after);
});

test('the magnet packs a cut with gaps, keeping transitions', () => {
  const timeline = project([clip('A', 2000, 0, 10_000), Object.assign(clip('B', 11_000, 20_000, 10_000), { transitionIn: { kind: 'dissolve' as const, durationMs: 1000 } }), clip('C', 25_000, 40_000, 10_000)]);
  const main = timeline.tracks[0]!;
  assert.equal(isPacked(main), false);
  packSequence(main);
  assert.equal(isPacked(main), true);
  assert.deepEqual(main.items.map(value => [value.startMs, endOf(value), value.transitionIn?.durationMs ?? 0]), [[0, 10_000, 0], [9000, 19_000, 1000], [19_000, 29_000, 0]]);
});

test('phrase edits survive a trim, and an end card after the video stays after it', () => {
  const before = project([clip('Sermon', 0, 0, 60_000)]);
  const phrase = captionItem(before)!.captions!.segments.find(segment => segment.words.some(word => word.text === 'w30'))!;
  phrase.words = phrase.words.map(word => ({ ...word, text: word.text.toUpperCase(), emphasis: true }));
  before.tracks[2]!.items.push(layer('text', 'End card', 62_000, 3000));
  const { after } = edit(before, timeline => Object.assign(item(timeline, 'Sermon'), { inMs: 10_000, durationMs: 50_000 }));
  const edited = captionItem(after)!.captions!.segments.find(segment => segment.id === phrase.id)!;
  assert.deepEqual(edited.words.map(word => [word.text, word.emphasis]), phrase.words.map(word => [word.text, true]));
  assert.equal(edited.startMs, phrase.startMs - 10_000);
  assert.deepEqual(span(after, 'End card'), [52_000, 55_000]);
});

test('closing a gap moves a title over it to the join, keeping its length', () => {
  const before = project([clip('A', 0, 0, 10_000), clip('B', 15_000, 20_000, 10_000)], [['Over the gap', 11_000, 2000], ['Over B', 16_000, 2000]]);
  const { after } = edit(before, () => undefined);
  assert.deepEqual(span(after, 'B'), [10_000, 20_000]);
  assert.deepEqual(span(after, 'Over the gap'), [10_000, 12_000]);
  assert.deepEqual(span(after, 'Over B'), [11_000, 13_000]);
  assertCaptionsMatchSpeech(after);
});

test('a layer that a trim drag passes over comes back when the drag returns', () => {
  const before = project([clip('Sermon', 0, 0, 60_000)], [['Name', 20_000, 5000]]);
  const trim = (inMs: number, from: ClipTimeline) => {
    const after = copyTimeline(from);
    after.tracks[0] = copyTimeline(before.tracks[0]!);
    Object.assign(item(after, 'Sermon'), { inMs, durationMs: 60_000 - inMs });
    packSequence(after.tracks[0]!);
    followMain(before, after, options());
    return after;
  };
  const far = trim(30_000, before);
  assert.equal(item(far, 'Name'), undefined);
  const back = trim(10_000, far);
  assert.deepEqual(span(back, 'Name'), [10_000, 15_000]);
  assert.equal(words(back)[0]!.text, 'w20');
});

/** A drag of B, worked out from the state the drag began in, as the editor does on every pointer move. */
function lift(before: ClipTimeline, name: string, startMs: number, onto: 'Overlay' | 'main') {
  const after = copyTimeline(before), main = after.tracks[0]!, overlay = after.tracks.find(track => track.name === 'Overlay')!, moved = item(after, name);
  main.items = main.items.filter(value => value !== moved);
  if (onto === 'main') { main.items.push(moved); reorderSequence(main, moved.id, startMs); followMain(before, after, options({ ordered: false })); }
  else { overlay.items.push(Object.assign(moved, { startMs })); packSequence(main); followMain(before, after, options()); carryLifted(before, after, moved.id); }
  assert.equal(timelineSchema.safeParse(after).success, true, JSON.stringify(timelineSchema.safeParse(after).error?.issues.slice(0, 3)));
  return after;
}

test('a clip lifted off the main track leaves no gap, and the title over it goes with it', () => {
  const before = project([clip('A', 0, 0, 20_000), clip('B', 20_000, 20_000, 20_000), clip('C', 40_000, 40_000, 20_000)], [['Over B', 25_000, 5000], ['Over C', 45_000, 5000]]);
  const after = lift(before, 'B', 22_000, 'Overlay');
  assert.deepEqual(after.tracks[0]!.items.map(value => [value.name, value.startMs]), [['A', 0], ['C', 20_000]]);
  assert.equal(after.tracks[1]!.items.some(value => value.name === 'B'), true);
  assert.deepEqual(span(after, 'B'), [22_000, 42_000]);
  // The title over B keeps its place on it; the one over C closes up with C; layers on B's new track are left to follow the cut.
  assert.deepEqual(span(after, 'Over B'), [27_000, 32_000]);
  assert.deepEqual(span(after, 'Over C'), [25_000, 30_000]);
  assert.deepEqual(span(after, 'Logo'), [0, 40_000]);
  // B's speech is no longer in the cut, so its captions go.
  assert.ok(!words(after).some(word => ['w40', 'w60', 'w79'].includes(word.text)));
  assertCaptionsMatchSpeech(after);
});

test('a lifted clip dragged back onto the main track goes back into the cut as it was', () => {
  const before = project([clip('A', 0, 0, 20_000), clip('B', 20_000, 20_000, 20_000), clip('C', 40_000, 40_000, 20_000)], [['Over B', 25_000, 5000]]);
  lift(before, 'B', 22_000, 'Overlay');
  const back = lift(before, 'B', 25_000, 'main');
  assert.deepEqual(back.tracks[0]!.items.map(value => [value.name, value.startMs]).sort((a, b) => Number(a[1]) - Number(b[1])), [['A', 0], ['B', 20_000], ['C', 40_000]]);
  assert.deepEqual(span(back, 'Over B'), [25_000, 30_000]);
  assert.deepEqual(words(back).map(word => word.text), words(before).map(word => word.text));
  assertCaptionsMatchSpeech(back);
});

test('a clip dragged from an overlay onto the main track goes into the cut once, and leaves the overlay', () => {
  const before = project([clip('A', 0, 0, 20_000), clip('C', 20_000, 40_000, 20_000)], [['Over C', 25_000, 5000]]);
  const overlay = before.tracks.find(track => track.name === 'Overlay')!, extra = clip('B', 2000, 20_000, 20_000);
  overlay.items.push(extra);
  const after = copyTimeline(before), main = after.tracks[0]!, moved = item(after, 'B'), lifted = after.tracks.find(track => track.name === 'Overlay')!;
  lifted.items = lifted.items.filter(value => value.id !== moved.id);
  main.items.push(moved); reorderSequence(main, moved.id, 21_000);
  followMain(before, after, options({ ordered: false }));
  assert.equal(timelineSchema.safeParse(after).success, true, JSON.stringify(timelineSchema.safeParse(after).error?.issues.slice(0, 3)));
  assert.equal(after.tracks.flatMap(track => track.items).filter(value => value.id === moved.id).length, 1);
  assert.deepEqual(main.items.map(value => [value.name, value.startMs]).sort((a, b) => Number(a[1]) - Number(b[1])), [['A', 0], ['B', 20_000], ['C', 40_000]]);
  assert.deepEqual(span(after, 'Over C'), [45_000, 50_000]);
  assert.deepEqual(span(after, 'Logo'), [0, 40_000]);
});
