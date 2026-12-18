import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClipTimeline, ClipTimelineItem, ClipTranscriptWord } from '../../shared/clips.js';
import { applyCaptions, captionItem, presetStyle, timelineWords } from '../../frontend/src/lib/clip-captions.js';
import { copyTimeline, endOf, makeItem, makeTrack } from '../../frontend/src/lib/clip-timeline.js';
import { applyTransition } from '../../frontend/src/lib/clip-transitions.js';
import { clipRoom, cutRanges, keepSource, pauseCut, pauseCuts, pauseSpan, stumbleCuts, textEdit, transcriptPassages, wordsCut, wordsSpan, type Passage } from '../../frontend/src/lib/clip-text-edit.js';
import { timelineSchema } from '../src/clip-timeline.js';

// Recording A: a numbered word every half second for two minutes.
const steady: ClipTranscriptWord[] = Array.from({ length: 240 }, (_, index) => ({ text: `w${index}`, startMs: index * 500, endMs: index * 500 + 400 }));
// Recording B: words of 300 ms, 150 ms apart, with three long pauses, a filler and a word said twice.
const paced = ((entries: [string, number][]) => { let at = 0; return entries.map(([text, gap]) => { at += gap; const word = { text, startMs: at, endMs: at + 300 }; at += 300; return word; }); })([
  ['Give', 150], ['thanks', 150], ['always.', 150], ['He', 900], ['is', 150], ['good.', 150], ['um', 150], ['And', 1500], ['I', 150], ['I', 150], ['know', 150],
  ['his', 150], ['mercy', 150], ['endures.', 150], ['Praise', 2000], ['him.', 150],
]);
// Recording C: one caption line with a pause in it, then a word on its own.
const line = [{ text: 'loads', startMs: 0, endMs: 300 }, { text: 'us', startMs: 450, endMs: 700 }, { text: 'daily', startMs: 1370, endMs: 1700 }, { text: 'Amen.', startMs: 2600, endMs: 2900 }];
const transcripts = new Map([['rec_a', steady], ['rec_b', paced], ['rec_c', line]]);
const transcript = (id: string) => transcripts.get(id);
const settings = { sourceDuration: () => 120_000, transcript };

function clip(name: string, startMs: number, inMs: number, durationMs: number, recording = 'rec_a') {
  return Object.assign(makeItem('video', name, durationMs, { kind: 'recording', id: recording }), { startMs, inMs });
}
function project(clips: ClipTimelineItem[]): ClipTimeline {
  const main = makeTrack('video', 'Main video'), overlay = makeTrack('video', 'Overlay'), text = makeTrack('text', 'Text');
  main.items.push(...clips);
  const end = Math.max(...clips.map(endOf));
  overlay.items.push(Object.assign(makeItem('image', 'Logo', end, { kind: 'asset', id: 'asset_logo' }), { startMs: 0 }));
  text.items.push(Object.assign(makeItem('text', 'Hook', 3500), { text: 'Hook' }));
  const timeline: ClipTimeline = { version: 1, background: '#000000', tracks: [main, overlay, text] };
  assert.ok(applyCaptions(timeline, '9:16', timelineWords(timeline, transcripts), presetStyle('bold')));
  return timeline;
}
const named = (timeline: ClipTimeline, name: string) => timeline.tracks.flatMap(track => track.items).find(value => value.name === name)!;
const main = (timeline: ClipTimeline) => timeline.tracks[0]!.items.map(item => [item.startMs, item.inMs, item.durationMs]);
const captions = (timeline: ClipTimeline) => { const item = captionItem(timeline)!; return item.captions!.segments.flatMap(segment => segment.words.map(word => ({ ...word, startMs: word.startMs + item.startMs }))); };
const said = (timeline: ClipTimeline) => captions(timeline).map(word => word.text);
const at = (passage: Passage, text: string) => passage.words.findIndex(word => word.text === text);
const phrases = (timeline: ClipTimeline) => captionItem(timeline)!.captions!.segments.map(segment => [segment.startMs, segment.endMs, segment.words.map(word => word.text).join(' ')]);
/** Every caption word is spoken under it, and the timeline is one the station accepts. */
function assertSound(timeline: ClipTimeline) {
  assert.equal(timelineSchema.safeParse(timeline).success, true, JSON.stringify(timelineSchema.safeParse(timeline).error?.issues.slice(0, 3)));
  for (const word of captions(timeline)) {
    const under = timeline.tracks[0]!.items.filter(item => word.startMs >= item.startMs && word.startMs < endOf(item));
    const spoken = under.map(item => transcripts.get(item.source!.id)!.find(entry => Math.abs(entry.startMs - (item.inMs + word.startMs - item.startMs)) <= 1 || (entry.startMs < item.inMs + word.startMs - item.startMs && entry.endMs > item.inMs + word.startMs - item.startMs))?.text);
    assert.ok(spoken.includes(word.text), `${word.text} at ${word.startMs} is not spoken there (${spoken.join(', ') || 'nothing'})`);
  }
}

test('the transcript shows what is heard, where, with a little speech either side of the passage', () => {
  const timeline = project([clip('Sermon', 0, 10_000, 50_000)]), [passage] = transcriptPassages(timeline, transcript);
  assert.equal(passage!.words[0]!.text, 'w0');
  assert.equal(passage!.words.at(-1)!.text, 'w143');
  const kept = passage!.words.filter(word => word.clip);
  assert.deepEqual([kept.length, kept[0]!.text, kept[0]!.atMs, kept.at(-1)!.text], [100, 'w20', 0, 'w119']);
  assert.ok(passage!.words.filter(word => !word.clip).every(word => word.outside));
});

test('cutting words removes them and half the silence either side; putting them back restores the clip and its captions exactly', () => {
  const timeline = project([clip('Sermon', 0, 10_000, 50_000)]), [passage] = transcriptPassages(timeline, transcript), original = phrases(timeline);
  const range = wordsCut(timeline, passage!, at(passage!, 'w30'), at(passage!, 'w33'))!;
  assert.deepEqual([range.startMs, range.endMs], [4980, 6950]);
  assert.equal(textEdit(timeline, value => cutRanges(value, [range]), settings), true);
  assert.deepEqual(main(timeline), [[0, 10_000, 4980], [4980, 16_950, 43_050]]);
  assert.ok(!said(timeline).some(word => ['w30', 'w31', 'w32', 'w33'].includes(word)));
  assert.deepEqual(said(timeline).slice(8, 12), ['w28', 'w29', 'w34', 'w35']);
  assertSound(timeline);
  assert.equal(endOf(named(timeline, 'Logo')), 48_030);

  const [after] = transcriptPassages(timeline, transcript), cut = after!.words.filter(word => !word.clip && !word.outside).map(word => word.text);
  assert.deepEqual(cut, ['w30', 'w31', 'w32', 'w33']);
  const span = wordsSpan(timeline, after!, at(after!, 'w30'), at(after!, 'w33'))!;
  assert.deepEqual([span.startMs, span.endMs], [14_980, 16_950]);
  assert.equal(textEdit(timeline, value => keepSource(value, span), settings), true);
  assert.deepEqual(main(timeline), [[0, 10_000, 50_000]]);
  assert.equal(said(timeline).length, 100);
  assert.deepEqual(phrases(timeline), original);
  assertSound(timeline);
  assert.equal(endOf(named(timeline, 'Logo')), 50_000);
});

test('a cut across an earlier cut trims both sides of the join', () => {
  const timeline = project([clip('Sermon', 0, 10_000, 50_000)]);
  let [passage] = transcriptPassages(timeline, transcript);
  textEdit(timeline, value => cutRanges(value, [wordsCut(value, passage!, at(passage!, 'w30'), at(passage!, 'w33'))!]), settings);
  [passage] = transcriptPassages(timeline, transcript);
  const range = wordsCut(timeline, passage!, at(passage!, 'w28'), at(passage!, 'w36'))!;
  assert.equal(textEdit(timeline, value => cutRanges(value, [range]), settings), true);
  assert.equal(timeline.tracks[0]!.items.length, 2);
  assert.deepEqual(said(timeline).slice(6, 9), ['w26', 'w27', 'w37']);
  assertSound(timeline);
});

test('long pauses shrink to a breath either side, and one can be put back', () => {
  const timeline = project([clip('Talk', 0, 0, 13_000, 'rec_b')]), passages = transcriptPassages(timeline, transcript);
  assert.deepEqual(passages[0]!.words.filter(word => word.pause).map(word => [word.text, word.pause!.ms]), [['always.', 900], ['um', 1500], ['endures.', 2000]]);
  const cuts = pauseCuts(passages);
  assert.equal(cuts.length, 3);
  assert.equal(textEdit(timeline, value => cutRanges(value, cuts), settings), true);
  assert.equal(endOf(timeline.tracks[0]!.items.at(-1)!), 13_000 - (900 + 1500 + 2000 - 3 * 240));
  const [after] = transcriptPassages(timeline, transcript);
  assert.deepEqual(after!.words.filter(word => word.pause).map(word => word.pause!.removed), [true, true, true]);
  assert.equal(pauseCuts([after!]).length, 0);
  assertSound(timeline);

  const span = pauseSpan(timeline, after!, at(after!, 'um'))!;
  assert.equal(textEdit(timeline, value => keepSource(value, span), settings), true);
  const [restored] = transcriptPassages(timeline, transcript);
  assert.deepEqual(restored!.words.filter(word => word.pause).map(word => word.pause!.removed), [true, false, true]);
  assert.equal(timeline.tracks[0]!.items.length, 3);
  assertSound(timeline);
});

test('a pause taken out and put back leaves the short as it was', () => {
  const timeline = project([clip('Talk', 0, 0, 13_000, 'rec_b')]), original = [main(timeline), phrases(timeline)];
  let [passage] = transcriptPassages(timeline, transcript);
  assert.equal(textEdit(timeline, value => cutRanges(value, [pauseCut(passage!, at(passage!, 'um'))!]), settings), true);
  assert.equal(timeline.tracks[0]!.items.length, 2);
  [passage] = transcriptPassages(timeline, transcript);
  assert.equal(textEdit(timeline, value => keepSource(value, pauseSpan(value, passage!, at(passage!, 'um'))!), settings), true);
  assert.deepEqual([main(timeline), phrases(timeline)], original);
});

test('a pause inside a caption line leaves the line whole, taken out or put back', () => {
  const timeline = project([clip('Line', 0, 0, 3400, 'rec_c')]), original = [main(timeline), phrases(timeline)];
  const lines = () => phrases(timeline).map(phrase => phrase[2]);
  assert.deepEqual(lines(), ['loads us daily', 'Amen.']);
  let [passage] = transcriptPassages(timeline, transcript);
  assert.equal(textEdit(timeline, value => cutRanges(value, [pauseCut(passage!, at(passage!, 'us'))!]), settings), true);
  assert.deepEqual(lines(), ['loads us daily', 'Amen.']);
  assertSound(timeline);
  [passage] = transcriptPassages(timeline, transcript);
  assert.equal(textEdit(timeline, value => keepSource(value, pauseSpan(value, passage!, at(passage!, 'us'))!), settings), true);
  assert.deepEqual([main(timeline), phrases(timeline)], original);
});

test('filler sounds and words said twice are marked and can go', () => {
  const timeline = project([clip('Talk', 0, 0, 13_000, 'rec_b')]), passages = transcriptPassages(timeline, transcript);
  assert.deepEqual(passages[0]!.words.filter(word => word.stumble).map(word => word.text), ['um', 'I']);
  assert.equal(textEdit(timeline, value => cutRanges(value, stumbleCuts(value, passages)), settings), true);
  assert.deepEqual(said(timeline), ['Give', 'thanks', 'always.', 'He', 'is', 'good.', 'And', 'I', 'know', 'his', 'mercy', 'endures.', 'Praise', 'him.']);
  assertSound(timeline);
});

test('speech just after the passage can be added, and layers that ran to the end still do', () => {
  const timeline = project([clip('Sermon', 0, 10_000, 50_000)]), [passage] = transcriptPassages(timeline, transcript);
  const span = wordsSpan(timeline, passage!, at(passage!, 'w120'), at(passage!, 'w123'))!;
  assert.deepEqual([span.startMs, span.endMs, span.before], [60_000, 61_950, null]);
  assert.equal(textEdit(timeline, value => keepSource(value, span), settings), true);
  assert.deepEqual(main(timeline), [[0, 10_000, 51_950]]);
  assert.deepEqual(said(timeline).slice(-4), ['w120', 'w121', 'w122', 'w123']);
  assert.equal(endOf(named(timeline, 'Logo')), 51_950);
  assertSound(timeline);
});

test('cutting the first words after a dissolve leaves the passage before it whole', () => {
  const timeline = project([clip('A', 0, 0, 20_000), clip('B', 20_000, 80_000, 20_000)]);
  assert.equal(applyTransition(timeline.tracks[0]!, named(timeline, 'B').id, { kind: 'dissolve', durationMs: 500 }).applied, true);
  assert.ok(applyCaptions(timeline, '9:16', timelineWords(timeline, transcripts), presetStyle('bold')));
  const passages = transcriptPassages(timeline, transcript);
  assert.equal(passages.length, 2);
  const second = passages[1]!, first = second.words.findIndex(word => word.clip);
  const range = wordsCut(timeline, second, first, first + 1)!;
  assert.equal(textEdit(timeline, value => cutRanges(value, [range]), settings), true);
  assert.deepEqual(main(timeline)[0], [0, 0, 20_000]);
  assert.equal(named(timeline, 'B').transitionIn?.durationMs, 500);
  assert.equal(named(timeline, 'B').startMs, 19_500);
  assertSound(timeline);
});

test('a cut that needs more clips than the project has room for changes nothing', () => {
  const timeline = project([clip('Sermon', 0, 10_000, 50_000)]);
  const text = timeline.tracks[2]!;
  while (clipRoom(timeline) > 1) text.items.push(Object.assign(makeItem('text', `Note ${text.items.length}`, 1000), { text: 'Note', startMs: 40_000 }));
  const before = copyTimeline(timeline);
  assert.equal(textEdit(timeline, value => cutRanges(value, [{ startMs: 5000, endMs: 6000 }, { startMs: 9000, endMs: 10_000 }]), settings), false);
  assert.deepEqual(timeline, before);
  assert.equal(textEdit(timeline, value => cutRanges(value, [{ startMs: 5000, endMs: 6000 }]), settings), true);
  assert.equal(pauseCuts(transcriptPassages(project([clip('Talk', 0, 0, 13_000, 'rec_b')]), transcript), 2).length, 2);
});
