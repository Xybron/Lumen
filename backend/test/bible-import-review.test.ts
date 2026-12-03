import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewBibleFile } from '../../frontend/src/lib/worship/bible-import.js';
import { BibleImportSchema, WorshipLibrary } from '../src/worship-library.js';
const edition = () => ({ version: { id: 'test', name: 'Test edition', attribution: 'Synthetic test data' }, verses: [{ book: 43, chapter: 3, verse: 16, endVerse: 17, text: 'Synthetic text for two verses.' }, { book: 19, chapter: 23, verse: 1, text: 'Synthetic text for another book.' }] });
test('file review counts ranged verses, preserves text and produces a station-valid import', () => {
  const input = { ...edition(), replace: true }, review = reviewBibleFile('\uFEFF' + JSON.stringify(input));
  assert.equal(review.verseCount, 3); assert.equal(review.bookCount, 2); assert.equal(review.input.version.id, 'TEST');
  assert.equal(review.input.version.language, 'en'); assert.equal('replace' in review.input, false);
  assert(BibleImportSchema.safeParse(review.input).success);
  const library = new WorshipLibrary(':memory:');
  try { assert.equal(library.importBible(review.input).verseCount, 3); assert.throws(() => library.importBible(review.input), /installed/); }
  finally { library.close(); }
});
test('invalid and overlapping files receive actionable messages before any write', () => {
  assert.throws(() => reviewBibleFile('not JSON'), /not valid JSON/);
  assert.throws(() => reviewBibleFile('null'), /translation details/);
  assert.throws(() => reviewBibleFile(JSON.stringify({ ...edition(), verses: [] })), /no verses/);
  const missingCredit = edition(); missingCredit.version.attribution = '';
  assert.throws(() => reviewBibleFile(JSON.stringify(missingCredit)), /publisher or source credit/);
  const overlapping = edition(); overlapping.verses.push({ book: 43, chapter: 3, verse: 17, text: 'Repeated verse.' });
  assert.throws(() => reviewBibleFile(JSON.stringify(overlapping)), /repeats or overlaps/);
  for (const invalid of [{ book: 67 }, { chapter: 0 }, { verse: 201 }, { endVerse: null }, { endVerse: 15 }, { endVerse: 28 }, { text: '' }]) {
    const file = edition(); Object.assign(file.verses[0], invalid);
    assert(!BibleImportSchema.safeParse(file).success);
    assert.throws(() => reviewBibleFile(JSON.stringify(file)));
  }
});
