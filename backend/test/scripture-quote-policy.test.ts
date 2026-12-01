import test from 'node:test';
import assert from 'node:assert/strict';
import { WorshipLibrary } from '../src/worship-library.js';
import { matchScriptureQuoteInEdition } from '../src/scripture-quote-match.js';

const acts = 'And at midnight Paul and Silas prayed, and sang praises unto God: and the prisoners heard them.';
const romans = 'Nor height, nor depth, nor any other creature, shall be able to separate us from the love of God, which is in Christ Jesus our Lord.';
const colossians = 'We give thanks to God and the Father of our Lord Jesus Christ, praying always for you,';
function library() {
  const library = new WorshipLibrary(':memory:');
  library.importBible({ version: { id: 'KJV', name: 'KJV', attribution: 'Public domain' }, verses: [
    { book: 44, chapter: 16, verse: 25, text: acts },
    { book: 44, chapter: 16, verse: 26, text: 'And suddenly there was a great earthquake, so that the foundations of the prison were shaken: and immediately all the doors were opened, and every one\'s bands were loosed.' },
    { book: 45, chapter: 8, verse: 39, text: romans },
    { book: 51, chapter: 1, verse: 3, text: colossians },
    { book: 52, chapter: 5, verse: 16, text: 'Rejoice evermore.' },
    { book: 52, chapter: 5, verse: 17, text: 'Pray without ceasing.' },
    { book: 52, chapter: 5, verse: 18, text: 'In every thing give thanks: for this is the will of God in Christ Jesus concerning you.' },
  ] });
  library.importBible({ version: { id: 'OTHER', name: 'Other', attribution: 'Synthetic test wording' }, verses: [
    { book: 45, chapter: 8, verse: 39, text: 'Neither heights nor depths and no other created thing will be able to separate us from the love of God in Christ Jesus our Lord.' },
  ] });
  return library;
}

test('later narration does not hide a changed ending immediately after an exact quotation prefix', () => {
  const db = library();
  try {
    const text = 'At midnight Paul and Silas prayed and sang hymns in prison. An earthquake shook the foundations, opened the doors, and loosened the prisoners chains.';
    const result = db.matchScriptureQuote('KJV', text);
    assert.equal(result.selection?.book, 44);
    assert.equal(result.selection?.chapter, 16);
    assert.equal(result.eligible, false);
    assert.match(result.reason, /different wording/);
    assert.equal(db.matchScriptureQuote('KJV', acts).eligible, true, 'The unaltered quotation remains automatic.');
    assert.equal(db.matchScriptureQuote('KJV', 'At midnight Paul and Silas prayed and sang praises unto God. What a promise for the church!').eligible, true,
      'A sentence boundary after the unchanged quotation still permits separate commentary.');
  } finally { db.close(); }
});

test('an exact inner tail cannot authorize a rewritten negative prefix in another edition', () => {
  const db = library();
  try {
    const text = 'Neither death nor life, angels nor rulers, things happening now nor things still ahead can separate us from the love of God in Christ Jesus.';
    const source = matchScriptureQuoteInEdition(db.db, 'OTHER', text);
    assert.equal(source.eligible, false);
    assert.match(source.reason, /negative wording/);
    const result = db.matchScriptureQuote('KJV', text);
    assert.deepEqual(result.selection, { kind: 'scripture', versionId: 'KJV', book: 45, chapter: 8, verse: 39 });
    assert.equal(result.eligible, false, 'Cross-edition retrieval may prepare this passage, never promote it.');
    assert.equal(db.matchScriptureQuote('KJV', romans).eligible, true, 'The complete exact negative quotation remains automatic.');
  } finally { db.close(); }
});

test('generic time adverbs cannot turn common devotional words into an unrelated paraphrase', () => {
  const db = library();
  try {
    const text = 'Always rejoice, keep praying, and give thanks in every circumstance; this is Gods will for you in Christ Jesus.';
    const local = matchScriptureQuoteInEdition(db.db, 'KJV', text);
    assert.notEqual(local.selection?.book, 51, 'Always is not the fourth distinctive anchor for give/thanks/praying.');
    const result = db.matchScriptureQuote('KJV', text);
    assert.notEqual(result.selection?.book, 51);
    assert.equal(result.eligible, false);
    assert.equal(db.matchScriptureQuote('KJV', colossians).eligible, true, 'Exact identification of the other passage is preserved.');
  } finally { db.close(); }
});

test('sentence-local changed endings and rewritten negative prefixes are general wording guards', () => {
  const db = new WorshipLibrary(':memory:');
  try {
    const first = 'Faithful messengers gathered beside the city gates and carried heavy burdens into the royal courtyard.';
    const second = 'Neither storms nor dangers will separate travellers from the shelter of the ancient stone fortress.';
    db.importBible({ version: { id: 'TEST', name: 'Test', attribution: 'Synthetic' }, verses: [
      { book: 1, chapter: 1, verse: 1, text: first }, { book: 1, chapter: 1, verse: 2, text: second },
    ] });
    assert.equal(db.matchScriptureQuote('TEST', 'Faithful messengers gathered beside the city gates and carried fresh baskets. The crowd watched them move along the road.').eligible, false);
    assert.equal(db.matchScriptureQuote('TEST', 'Neither hunger nor cold can separate travellers from the shelter of the ancient stone fortress.').eligible, false);
    assert.equal(db.matchScriptureQuote('TEST', first).eligible, true);
    assert.equal(db.matchScriptureQuote('TEST', second).eligible, true);
  } finally { db.close(); }
});
