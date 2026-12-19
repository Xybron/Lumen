import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import type { ClipCaptions, ClipTimeline, ClipTimelineItem, ClipTranscriptWord } from '../../shared/clips.js';
import { exportTimelineArguments, prepareTimelineText, timelineSchema } from '../src/clip-timeline.js';
import { captionStates, prepareCaptionSequence } from '../src/clip-captions.js';
import { reframeCentreExpression, reframeCropX, reframeWindow, simplifyKeyframes } from '../src/clip-reframe.js';
import { mergeWhisperWords, transcriptChunks } from '../src/clip-transcripts.js';
import { aiShorts, buildCandidates, mergeShorts, quickShorts, transcriptSentences } from '../src/clip-shorts.js';
import { authoringRequest } from '../../shared/authoring-cloud.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const execute = promisify(execFile);
const item = (patch: Partial<ClipTimelineItem> = {}): ClipTimelineItem => ({
  id: 'item_video', name: 'Sermon', kind: 'video', source: { kind: 'recording', id: 'rec_test' },
  startMs: 0, inMs: 10_000, durationMs: 6000, x: 0, y: 0, width: 1, height: 1, fit: 'cover', positionX: .5, positionY: .5,
  opacity: 1, volume: 1, muted: false, text: '', fontSize: 64, fontWeight: 600, color: '#ffffff', background: '#00000000', align: 'center', ...patch,
});
const captions = (patch: Partial<ClipCaptions['style']> = {}): ClipCaptions => ({
  style: { preset: 'pop', fontSize: 72, fontWeight: 900, color: '#ffffff', highlight: '#ffe14d', outline: '#000000', background: '#00000000', uppercase: true, animation: 'pop', maxWords: 4, ...patch },
  segments: [
    { id: 'seg_a', startMs: 500, endMs: 2000, words: [{ text: 'Grace', startMs: 500, endMs: 900 }, { text: 'is', startMs: 950, endMs: 1100 }, { text: 'enough.', startMs: 1200, endMs: 1900 }] },
    { id: 'seg_b', startMs: 3000, endMs: 4000, words: [{ text: 'Amen', startMs: 3100, endMs: 3900 }] },
  ],
});
const captionItem = (value: ClipCaptions = captions()) => item({ id: 'item_captions', name: 'Captions', kind: 'text', source: undefined, inMs: 0, durationMs: 6000, x: .05, y: .6, width: .9, height: .25, captions: value });
const timeline = (items: { video?: ClipTimelineItem[]; text?: ClipTimelineItem[] }): ClipTimeline => ({
  version: 1, background: '#000000', tracks: [
    { id: 'track_main', name: 'Main', kind: 'video', muted: false, hidden: false, locked: false, items: items.video ?? [item()] },
    { id: 'track_text', name: 'Captions', kind: 'text', muted: false, hidden: false, locked: false, items: items.text ?? [] },
  ],
});
const sources = new Map([['recording:rec_test', { path: '/tmp/source.webm', kind: 'video' as const, durationMs: 60_000, width: 1920, height: 1080, hasAudio: true }]]);

test('captions and speaker framing validate only where they belong', () => {
  const reframe = { mode: 'speaker' as const, keyframes: [{ atMs: 10_000, x: .3 }, { atMs: 12_000, x: .6 }] };
  assert.equal(timelineSchema.safeParse(timeline({ video: [item({ reframe })], text: [captionItem()] })).success, true);
  assert.equal(timelineSchema.safeParse(timeline({ video: [item({ captions: captions() })] })).success, false, 'Captions are not allowed on video.');
  assert.equal(timelineSchema.safeParse(timeline({ text: [{ ...captionItem(), reframe }] })).success, false, 'Speaker framing is not allowed on text.');
  assert.equal(timelineSchema.safeParse(timeline({ video: [item({ reframe: { ...reframe, keyframes: [...reframe.keyframes].reverse() } })] })).success, false, 'Keyframes must ascend.');
  const overlapping = captions(); overlapping.segments[1]!.startMs = 1500;
  assert.equal(timelineSchema.safeParse(timeline({ text: [captionItem(overlapping)] })).success, false, 'Phrases must not overlap.');
  const outside = captions(); outside.segments[0]!.words[0]!.startMs = 100;
  assert.equal(timelineSchema.safeParse(timeline({ text: [captionItem(outside)] })).success, false, 'Words stay in their phrase.');
  const late = captions(); late.segments[1]!.endMs = 7000; late.segments[1]!.words[0]!.endMs = 6900;
  assert.equal(timelineSchema.safeParse(timeline({ text: [captionItem(late)] })).success, false, 'Captions end within the item.');
  const control = captions(); control.segments[0]!.words[0]!.text = 'bad\u0007';
  assert.equal(timelineSchema.safeParse(timeline({ text: [captionItem(control)] })).success, false);
  assert.equal(timelineSchema.safeParse(timeline({ text: [captionItem(captions({ animation: 'spin' as never }))] })).success, false);
});

test('caption states cover the item with gaps, phrases and active words', () => {
  const states = captionStates(captions(), 6000);
  assert.deepEqual(states.map(state => [state.startMs, state.endMs, state.segment, state.active]), [
    [0, 500, -1, -1], [500, 950, 0, 0], [950, 1200, 0, 1], [1200, 2000, 0, 2], [2000, 3000, -1, -1], [3000, 3100, 1, -1], [3100, 4000, 1, 0], [4000, 6000, -1, -1],
  ]);
  assert.deepEqual(captionStates(captions({ animation: 'none' }), 6000).map(state => [state.startMs, state.endMs, state.segment]), [[0, 500, -1], [500, 2000, 0], [2000, 3000, -1], [3000, 4000, 1], [4000, 6000, -1]]);
});

test('a caption layer is one concat input of generated PNGs', async () => {
  const dir = await testTempDir('lumen-captions-');
  try {
    const document = timeline({ text: [captionItem()] });
    const prepared = await prepareTimelineText(document, '9:16', dir);
    const list = prepared.get('item_captions')!;
    assert.match(list, /\.ffconcat$/);
    const body = await fs.readFile(list, 'utf8');
    const files = body.split('\n').filter(line => line.startsWith('file ')).map(line => line.slice(5));
    assert.ok(files.every(name => /^captions-item_captions-\d{6}\.png$/.test(name)), 'Only relative generated names (concat safe mode).');
    assert.equal(new Set(files).size, 6, 'Blank, three active words, then the second phrase before and during its word.');
    const args = exportTimelineArguments(document, '9:16', sources, path.join(dir, 'out.mp4'), prepared);
    assert.equal(args.filter(arg => arg === '-i').length, 2, 'Video plus one caption input.');
    assert.equal(args[args.indexOf(list) - 1], '-i');
    assert.deepEqual(args.slice(args.indexOf(list) - 7, args.indexOf(list) - 1), ['-f', 'concat', '-safe', '1', '-t', '6.000']);
    assert.ok(args.includes('concat,png_pipe,image2'));
    // Real decode through the bundled FFmpeg with the same whitelist.
    const { stderr } = await execute(ffmpeg!, ['-hide_banner', '-protocol_whitelist', 'file,pipe', '-format_whitelist', 'concat,png_pipe,image2', '-f', 'concat', '-safe', '1', '-i', list, '-f', 'null', '-'], { timeout: 30_000 });
    assert.match(stderr, /Video: png/);
    // The static text path is unchanged and does not accept a concat list.
    assert.throws(() => exportTimelineArguments(document, '9:16', sources, path.join(dir, 'out.mp4'), new Map([['item_captions', path.join(dir, 'x.png')]])), /captions/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('prepared caption sequences honour a stop request', async () => {
  const dir = await testTempDir('lumen-captions-');
  try { await assert.rejects(prepareCaptionSequence('item_x', captions(), 6000, 400, 200, 1920, dir, () => true), /interrupted/); }
  finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('speaker framing becomes a flat crop expression on timeline time', async () => {
  const framed = item({ startMs: 2000, reframe: { mode: 'speaker', keyframes: [{ atMs: 9000, x: .2 }, { atMs: 11_000, x: .4 }, { atMs: 14_000, x: .4 }, { atMs: 30_000, x: .9 }] } });
  const expression = reframeCentreExpression(framed)!;
  // Source 9 s → timeline 2 + (9 − 10) = 1 s; source 30 s lies past the window but shapes its end.
  assert.match(expression, /^lt\(t,1\)\*0\.2\+gte\(t,1\)\*lt\(t,3\)\*\(0\.2\+\(t-1\)\*\(0\.1\)\)/);
  assert.ok(!/\(\(\(/.test(expression), 'No nesting that grows with the keyframes.');
  assert.equal(reframeWindow(framed).length, 4);
  assert.equal(reframeCropX(item()), null);
  const many = Array.from({ length: 2000 }, (_, index) => ({ atMs: 10_000 + index * 3, x: .5 + .3 * Math.sin(index / 50) }));
  assert.ok(reframeWindow(item({ reframe: { mode: 'speaker', keyframes: many } })).length <= 300);
  assert.equal(simplifyKeyframes([{ atMs: 0, x: .5 }, { atMs: 1, x: .5 }, { atMs: 2, x: .5 }], .001).length, 2);
  const args = exportTimelineArguments(timeline({ video: [framed] }), '9:16', sources, '/tmp/out.mp4');
  const graph = args[args.indexOf('-filter_complex') + 1]!;
  // The visible region is cropped from the source first, then only that is scaled.
  assert.match(graph, /crop=w='min\(iw,ih\*1080\/1920\)':h='min\(ih,iw\*1920\/1080\)':x='clip\(.*,0,iw-ow\)':y='\(ih-oh\)\*0\.5',scale=1080:1920/);
  assert.match(exportTimelineArguments(timeline({ video: [item()] }), '9:16', sources, '/tmp/out.mp4').join(' '), /crop=w='min\(iw,ih\*1080\/1920\)':h='min\(ih,iw\*1920\/1080\)':x='\(iw-ow\)\*0\.5':y='\(ih-oh\)\*0\.5',scale=1080:1920/, 'Unframed crops stay centred.');
  assert.doesNotMatch(exportTimelineArguments(timeline({ video: [{ ...framed, fit: 'contain' }] }), '9:16', sources, '/tmp/out.mp4').join(' '), /clip\(/);
  // The expression parses and moves the crop in the bundled FFmpeg.
  const filter = `crop=w=100:h=180:x='${reframeCropX(item({ startMs: 0, inMs: 0, durationMs: 2000, reframe: { mode: 'speaker', keyframes: [{ atMs: 0, x: 0 }, { atMs: 2000, x: 1 }] } }))}':y=0,cropdetect=limit=0:round=2:reset=1,showinfo`;
  const { stderr } = await execute(ffmpeg!, ['-hide_banner', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=10:d=2', '-vf', filter, '-f', 'null', '-'], { timeout: 30_000 });
  assert.match(stderr, /n:\s+19/);
});

test('whisper sub-word tokens merge into timed words without annotations', () => {
  const words = mergeWhisperWords({ segments: [
    { words: [{ word: ' I', start: 0, end: .1 }, { word: "'m", start: .1, end: .2 }, { word: ' [', start: .3, end: .3 }, { word: 'BL', start: .3, end: .4 }, { word: 'ANK_AUDIO]', start: .4, end: .5 }, { word: ' grateful.', start: .6, end: 1.1 }, { word: '[_TT_55]', start: 1.1, end: 1.1 }] },
    { words: [{ word: ' (upbeat', start: 2, end: 2.2 }, { word: ' music)', start: 2.2, end: 2.5 }, { word: ' Amen', start: 3, end: 3.4 }, { word: '!', start: 3.4, end: 3.45 }] },
  ] }, 60_000);
  assert.deepEqual(words, [
    { text: "I'm", startMs: 60_000, endMs: 60_200 }, { text: 'grateful.', startMs: 60_600, endMs: 61_100 }, { text: 'Amen!', startMs: 63_000, endMs: 63_450 },
  ]);
  assert.deepEqual(mergeWhisperWords({ nothing: true }, 0), []);
  const chunks = transcriptChunks(11 * 60_000);
  assert.deepEqual(chunks.map(chunk => [chunk.keepFrom, chunk.keepTo]), [[0, 300_000], [300_000, 600_000], [600_000, 660_000]]);
  assert.equal(chunks[1]!.startMs, 298_000);
});

function sermon(): ClipTranscriptWord[] {
  const lines = [
    'Good morning church, please be seated.', 'Today I want to talk about grace.', 'Listen, the grace of God is enough for you!', 'John 3:16 says God so loved the world.',
    'Faith comes by hearing and hearing by the word of God.', 'I tell you, your hope is not lost today.', 'Pray without ceasing and trust the Lord.', 'Somebody needs to hear this right now.',
  ];
  const words: ClipTranscriptWord[] = [];
  let at = 0;
  for (let repeat = 0; repeat < 12; repeat++) for (const line of lines) {
    for (const text of line.split(' ')) { words.push({ text, startMs: at, endMs: at + 300 }); at += 380; }
    at += 1200;
  }
  return words;
}

test('sentences, candidate validation and the offline analyzer', () => {
  const words = sermon(), sentences = transcriptSentences(words);
  assert.equal(sentences[0]!.text, 'Good morning church, please be seated.');
  assert.equal(sentences.length, 96);
  const durationMs = words.at(-1)!.endMs + 1000;
  const built = buildCandidates([
    { kind: 'moment', title: 'Grace is enough', hook: 'Grace is enough for you', caption: 'x', hashtags: ['grace', '#Faith!', ''], score: 140, reason: 'r', ranges: [{ start: 1, end: 9 }] },
    { kind: 'moment', title: 'Duplicate', hook: '', caption: '', hashtags: [], score: 20, reason: '', ranges: [{ start: 2, end: 9 }] },
    { kind: 'summary', title: 'Summary', hook: 'S', caption: '', hashtags: [], score: 60, reason: '', ranges: [{ start: 2, end: 3 }, { start: 40, end: 41 }, { start: 80, end: 81 }] },
    { kind: 'cut', title: 'Too short', hook: '', caption: '', hashtags: [], score: 90, reason: '', ranges: [{ start: 1, end: 1 }] },
    { kind: 'moment', title: 'Bad index', hook: '', caption: '', hashtags: [], score: 90, reason: '', ranges: [{ start: 500, end: 501 }] },
  ], sentences, words, durationMs);
  assert.deepEqual(built.map(value => value.kind), ['moment', 'summary']);
  assert.equal(built[0]!.score, 100);
  assert.deepEqual(built[0]!.hashtags, ['#grace', '#Faith']);
  assert.equal(built[0]!.ranges[0]!.startMs, sentences[1]!.startMs - 150);
  assert.ok(built[1]!.ranges.length === 3 && built[1]!.durationMs <= 90_000);
  const quick = quickShorts({ words, durationMs });
  assert.ok(quick.length >= 3);
  for (const candidate of quick) {
    const length = candidate.durationMs;
    if (candidate.kind === 'moment') assert.ok(length >= 15_000 && length <= 75_000);
    if (candidate.kind === 'cut') assert.ok(length >= 30_000 && length <= 90_000);
    if (candidate.kind === 'summary') assert.ok(candidate.ranges.length >= 2 && length <= 90_000);
    assert.ok(candidate.ranges.every(range => range.endMs > range.startMs && range.startMs >= 0 && range.endMs <= durationMs));
  }
  assert.ok(quick.some(value => value.kind === 'summary'));
});

test('AI shorts use sentence indexes, fall back when unavailable, and never trust raw output', async () => {
  const words = sermon(), transcript = { recordingId: 'rec_test', language: 'en', model: 'test', createdAt: new Date().toISOString(), durationMs: words.at(-1)!.endMs + 1000, words };
  let request: { model: string; messages: { content: string }[] } | null = null;
  const fetcher = (async (_url: string, init: RequestInit) => {
    request = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ candidates: [{ kind: 'moment', title: 'Grace', hook: 'Grace is enough', caption: 'c', hashtags: ['#grace'], score: 80, reason: 'r', ranges: [{ start: 1, end: 9 }] }] }) } }] }));
  }) as typeof fetch;
  const result = await aiShorts(transcript, 'grace', { key: async () => 'test-key', fetch: fetcher });
  assert.equal(result!.candidates.length, 1);
  const body = JSON.parse(request!.messages[1]!.content);
  assert.equal(body.sentences[0].i, 0);
  assert.equal(body.focus, 'grace');
  assert.equal(await aiShorts(transcript, '', { key: async () => '', assertAI: () => { throw new Error('plan'); } }), null);
  let remoteCalled = false;
  await assert.rejects(aiShorts(transcript, '', { key: async () => '', remote: async () => { remoteCalled = true; throw new Error('400'); } }));
  assert.ok(remoteCalled);
  assert.throws(() => authoringRequest('shorts', { sentences: [], focus: '', durationSeconds: 1 }));
  assert.equal((authoringRequest('shorts', { sentences: [{ i: 0, t: 'a', s: 0 }, { i: 1, t: 'b', s: 1 }, { i: 2, t: 'c', s: 2 }], focus: '', durationSeconds: 3 }) as { max_completion_tokens: number }).max_completion_tokens, 6000 + 8000);
});

test('finding more keeps earlier shorts and adds only new moments', () => {
  const short = (id: string, startMs: number, endMs: number) => ({ id, kind: 'moment' as const, title: id, hook: '', caption: '', hashtags: [], score: 80, reason: '', ranges: [{ startMs, endMs }], excerpt: '', durationMs: endMs - startMs });
  const previous = { recordingId: 'rec_test', createdAt: '2026-12-18T10:00:00.000Z', method: 'ai' as const, model: 'm', candidates: [short('short_a', 0, 30_000), short('short_b', 60_000, 90_000)] };
  const next = { recordingId: 'rec_test', createdAt: '2026-12-18T11:00:00.000Z', method: 'quick' as const, notice: 'offline', candidates: [short('short_c', 5000, 32_000), short('short_d', 100_000, 130_000), short('short_e', 85_000, 120_000)] };
  const merged = mergeShorts(previous, next);
  assert.deepEqual(merged.candidates.map(value => value.id), ['short_a', 'short_b', 'short_d', 'short_e'], 'A moment mostly inside one already found is left out.');
  assert.equal(merged.method, 'ai'); assert.equal(merged.model, 'm'); assert.equal(merged.notice, undefined); assert.equal(merged.createdAt, next.createdAt);
});
