import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorshipLibrary } from '../src/worship-library.js';
import { getScriptureLexicon } from '../src/scripture-lexicon.js';
import { testTempDirSync } from '../../scripts/test-temp.mjs';

function add(library: WorshipLibrary, id: string, texts: string[], replace = false) {
  library.importBible({ version: { id, name: id, attribution: 'Synthetic fixture' }, replace,
    verses: texts.map((text, index) => ({ book: 1, chapter: 1, verse: index + 1, text })) });
}

test('lexicon queries document frequency and prefix sums from the existing FTS vocabulary', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'TEST', ['Crown crown crown goodness', 'Crowned with goodness', 'Crowning crown crowned']);
    const lexicon = getScriptureLexicon(library.db);
    assert.strictEqual(getScriptureLexicon(library.db), lexicon);
    assert.equal(lexicon.documentCount(), 3);
    assert.equal(lexicon.frequency('crown'), 2, 'Repeated words count once per verse.');
    assert.equal(lexicon.frequency('crown', true), 5, 'Prefix count conservatively sums term document counts.');
    assert.equal(lexicon.frequency('goodness'), 2);
    assert.equal(lexicon.frequency('missing'), 0);
    assert.equal(lexicon.frequency(''), 0);
    assert.equal(library.db.prepare("SELECT 1 FROM main.sqlite_master WHERE name='lumen_scripture_vocab'").get(), undefined, 'No persistent schema addition.');
  } finally { library.close(); }
});

test('retained lexicon objects invalidate cached hits and misses after edition replacement', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'TEST', ['Crown the year']);
    const lexicon = getScriptureLexicon(library.db);
    assert.equal(lexicon.frequency('crown'), 1);
    assert.equal(lexicon.documentCount(), 1);
    assert.equal(lexicon.frequency('goodness'), 0);
    add(library, 'TEST', ['Goodness and mercy', 'Goodness and truth'], true);
    assert.equal(lexicon.frequency('crown'), 0);
    assert.equal(lexicon.frequency('goodness'), 2);
    assert.equal(lexicon.documentCount(), 2);
  } finally { library.close(); }
});

test('lexicon cache notices edition replacement through another database connection', () => {
  const directory = testTempDirSync('lumen-lexicon-');
  const filename = path.join(directory, 'worship.db');
  const first = new WorshipLibrary(filename), second = new WorshipLibrary(filename);
  try {
    add(first, 'TEST', ['Crown the year']);
    const lexicon = getScriptureLexicon(first.db);
    assert.equal(lexicon.frequency('crown'), 1);
    add(second, 'TEST', ['Goodness and mercy'], true);
    assert.equal(lexicon.frequency('crown'), 0);
    assert.equal(lexicon.frequency('goodness'), 1);
  } finally { first.close(); second.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});
