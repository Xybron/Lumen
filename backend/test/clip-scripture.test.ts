import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorshipLibrary } from '../src/worship-library.js';
import { createClipScripture } from '../src/clip-scripture.js';
import { testTempDirSync } from '../../scripts/test-temp.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const kjv = JSON.parse(fs.readFileSync(path.join(root, 'assets/kjv.source.json'), 'utf8').replace(/^﻿/, '')) as { chapters: string[][] }[];
// A few whole chapters of the real King James text, so the search sees real neighbouring verses.
const chapters: [number, number][] = [[1, 1], [19, 23], [19, 103], [43, 3], [45, 8]];
function library(t: { after: (fn: () => void) => void }) {
  const value = new WorshipLibrary(':memory:'); t.after(() => value.close());
  value.importBible({ version: { id: 'KJV', name: 'King James Version', language: 'en', attribution: 'King James Version (KJV)' },
    verses: chapters.flatMap(([book, chapter]) => kjv[book - 1]!.chapters[chapter - 1]!.map((text, index) => ({ book, chapter, verse: index + 1, text }))) });
  return value;
}
/** Words a third of a second apart, with a breath after each sentence. */
function speech(sentences: string[]) {
  let at = 0;
  return sentences.flatMap(sentence => { const words = sentence.split(' ').map(text => { const word = { text, startMs: at, endMs: at + 280 }; at += 330; return word; }); at += 900; return words; });
}
const sermon = speech([
  'Good morning church, it is good to be here today.',
  'Having said that, he said, bless the Lord, oh my soul, and forget not all his benefits.',
  'That is one thing we do not know.',
  'For God so loved the world, that he gave his only begotten Son.',
  'Thank you Jesus.',
]);
const folders: string[] = [];
const folder = () => { const value = testTempDirSync('lumen-scripture-'); folders.push(value); return value; };
test.after(() => { for (const value of folders) fs.rmSync(value, { recursive: true, force: true }); });

test('finds the verses a sermon quotes, paraphrased or word for word, and where they are said', async t => {
  const finder = createClipScripture(library(t), folder());
  const result = await finder.find('rec_1', sermon, 'v1');
  assert.equal(result.version, 'KJV');
  assert.deepEqual(result.quotes.map(quote => quote.reference), ['Psalms 103:2', 'John 3:16']);
  const [psalm, john] = result.quotes;
  assert.equal(psalm!.text, 'Bless the LORD, O my soul, and forget not all his benefits.');
  // The quote starts at "bless", not at the words that introduce it.
  assert.equal(sermon.find(word => word.startMs === psalm!.startMs)?.text, 'bless');
  assert.equal(sermon.find(word => word.endMs === psalm!.endMs)?.text, 'benefits.');
  assert.equal(sermon.find(word => word.startMs === john!.startMs)?.text, 'For');
  assert.match(john!.text, /^For God so loved the world/);
});

test('keeps what it found until the transcript changes', async t => {
  const dir = folder(), finder = createClipScripture(library(t), dir);
  const first = await finder.find('rec_1', sermon, 'v1');
  assert.ok(fs.existsSync(path.join(dir, 'rec_1.json')));
  assert.deepEqual(await finder.find('rec_1', [], 'v1'), first);
  assert.deepEqual((await finder.find('rec_1', [], 'v2')).quotes, []);
  await finder.forget('rec_1');
  assert.equal(fs.existsSync(path.join(dir, 'rec_1.json')), false);
});

test('without a Bible on the station there is nothing to suggest', async () => {
  assert.deepEqual(await createClipScripture(undefined, folder()).find('rec_1', sermon, 'v1'), { version: null, quotes: [] });
});
