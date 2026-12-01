import test from 'node:test';
import assert from 'node:assert/strict';
import { WorshipLibrary } from '../src/worship-library.js';
import { matchScriptureEvent } from '../src/scripture-event-retrieval.js';

type Verse = { book: number; chapter: number; verse: number; endVerse?: number; text: string };
const row = (text: string, verse = 10, patch: Partial<Verse> = {}): Verse => ({ book: 40, chapter: 14, verse, text, ...patch });
const selected = (verse = 10, endVerse?: number) => ({ kind: 'scripture' as const, versionId: 'SELECTED', book: 40, chapter: 14, verse, ...(endVerse === undefined ? {} : { endVerse }) });
function add(library: WorshipLibrary, id: string, verses: Verse[], language = 'en') {
  library.importBible({ version: { id, name: id, language, attribution: `Synthetic ${id}` }, verses });
}
function fixture(t: any, verses: Verse[]) {
  const library = new WorshipLibrary(':memory:'); t.after(() => library.close()); add(library, 'SELECTED', verses); return library;
}
const find = (library: WorshipLibrary, text: string) => matchScriptureEvent(library.db, 'SELECTED', text);

test('explicit generic event identity gives a review suggestion without changing live state', t => {
  const library = fixture(t, [row('Clara fell.')]), before = library.workspace('s');
  const result = find(library, 'Clara fell.');
  assert.deepEqual(result?.selection, selected()); assert.equal(result?.eligible, false);
  const integrated = library.matchScriptureQuote('SELECTED', 'Clara fell.');
  assert.deepEqual(integrated.selection, selected()); assert.equal(integrated.eligible, false);
  assert.deepEqual(library.workspace('s'), before);
});

test('a locally established pronoun may continue only through adjacent source verses', t => {
  const first = 'And when Peter was come down out of the ship, he walked on the water, to go to Jesus.';
  const second = 'But when he saw the wind, he was afraid; and beginning to sink, he cried, saying, Lord, save me.';
  const library = fixture(t, [row(first), row(second, 11)]);
  assert.deepEqual(find(library, 'That is why Peter sank.')?.selection, selected(10, 11));
  for (const verses of [[row(first), row(second, 13)], [row('Peter walked on the water.'), row(second, 11)], [row('The boats sank near Peter.'), row(second, 11)]])
    assert.equal(find(fixture(t, verses), 'Peter sank.'), null);
});

test('direct objects, wrong actors, denials and hypotheticals cannot supply the event', t => {
  for (const source of ['Clara sank.', 'Peter sank the boat.', 'The boats were sinking near Peter.', 'If Peter sank, others would help.', 'Peter never sank.', 'Peter almost sank.'])
    assert.equal(find(fixture(t, [row(source)]), 'Peter sank.'), null, source);
  const library = fixture(t, [row('Peter sank.')]);
  for (const heard of ['Clara sank.', 'Peter did not sink.', 'Peter would sink.', 'Peter sank the boat.', 'Did Peter sink?'])
    assert.equal(find(library, heard), null, heard);
  for (const source of ["Nina's death didn't happen.", "The death of Nina wasn't real.", "Nina's death has not occurred.", "Nina's death was not a real event."])
    assert.equal(find(fixture(t, [row(source)]), 'Nina died.'), null, source);
  assert.equal(find(fixture(t, [row('Clara walked and she wept. We called Nina. She sank.')]), 'Clara sank.'), null);
  assert.equal(find(fixture(t, [row('Clara walked and she wept. We called Nina.'), row('She sank.', 11)]), 'Clara sank.'), null);
});

test('ordinary event places, time details and numbers cannot disappear from the governing sentence', t => {
  const library = fixture(t, [row('Peter sank.'), row('Moses died.', 20)]);
  for (const text of ['Peter sank in his exam.', 'Peter sank in the swimming pool.', 'Peter sank in 2026.', 'Moses died last night.', 'Moses died today.', 'Moses died yesterday.', 'Moses is dead now.', 'Moses died at eighteen years old.'])
    assert.equal(find(library, text), null, text);
  const located = fixture(t, [row('Clara fell in the courtyard.')]);
  assert.deepEqual(find(located, 'Clara fell in the courtyard.')?.selection, selected());
  const counted = fixture(t, [row('Clara fell at three years old.')]);
  assert.deepEqual(find(counted, 'Clara fell at 3 years old.')?.selection, selected());
  assert.equal(find(counted, 'Clara fell at 3.5 years old.'), null, 'A decimal cannot become two sentences and lose its fractional detail.');
});

test('governing names and explicit naming context remain required while independent commentary stays separate', t => {
  const library = fixture(t, [row('After the death of Moses, the teacher spoke to Joshua.')]);
  assert.deepEqual(find(library, 'Moses is dead. We were discussing an unrelated meeting.')?.selection, selected());
  assert.deepEqual(find(library, 'Moses is dead. A man by the name of Joshua.')?.selection, selected());
  assert.deepEqual(find(library, 'Now that Moses is dead. A man by the name of Joshua.')?.selection, selected());
  assert.deepEqual(find(library, 'Moses is dead. Our meeting is today.')?.selection, selected());
  assert.equal(find(library, 'Moses is dead. A man by the name of Clara.'), null);
  assert.equal(find(library, 'Moses died beside Clara.'), null);
});

test('all required names constrain indexed discovery before the cap without hiding qualifying rivals', t => {
  const library = fixture(t, [row('After the death of Moses, Joshua spoke.')]);
  add(library, 'SOURCE', Array.from({ length: 100 }, (_, index) => row('After the death of Clara, Joshua spoke.', 10, { chapter: index + 20 })));
  const text = 'Moses is dead. A man by the name of Joshua.';
  assert.deepEqual(find(library, text)?.selection, selected());
  add(library, 'RIVAL', [row('After the death of Moses, Joshua spoke.', 30)]);
  assert.equal(find(library, text), null, 'A verified rival stays ambiguous even when the selected edition omits it.');
});

test('all heard named events need verified support within one bounded passage', t => {
  const library = fixture(t, [row('Clara fell. David arrived.')]);
  assert.deepEqual(find(library, 'Clara fell. David arrived.')?.selection, selected());
  assert.equal(find(library, 'Clara fell. David slept.'), null);
});

test('repeated editions corroborate one canonical interval but distinct events abstain', t => {
  const library = fixture(t, [row('Selected canonical wording.')]);
  add(library, 'SOURCE', [row('Clara fell.')]); add(library, 'ANOTHER', [row('Clara fell.')], 'en-GB');
  const result = find(library, 'Clara fell.'); assert.deepEqual(result?.selection, selected());
  assert.equal(library.cue(result!.selection!).text, 'Selected canonical wording.');
  add(library, 'RIVAL', [row('Clara fell.', 30)]);
  assert.equal(find(library, 'Clara fell.'), null, 'A rival remains a rival even when absent from the selected edition.');
});

test('selected edition coverage cannot manufacture missing verses or split merged rows', t => {
  for (const target of [[row('Missing event.', 11)], [row('A merged selected row.', 9, { endVerse: 11 })]]) {
    const library = fixture(t, target); add(library, 'SOURCE', [row('Clara fell.')]);
    assert.equal(find(library, 'Clara fell.'), null);
  }
  const complete = fixture(t, [row('Selected start.'), row('Selected end.', 11)]);
  add(complete, 'SOURCE', [row('Clara fell.', 10, { endVerse: 11 })]);
  assert.deepEqual(find(complete, 'Clara fell.')?.selection, selected(10, 11));
});

test('truncated discovery, unsupported language and overlong input abstain', t => {
  const library = fixture(t, [row('Selected canonical text.')]);
  for (let index = 0; index < 97; index++) add(library, `SOURCE_${index}`, [row('Clara fell.')]);
  assert.equal(find(library, 'Clara fell.'), null);
  const french = fixture(t, [row('Selected canonical text.')]); add(french, 'FRENCH', [row('Clara fell.')], 'fr');
  assert.equal(find(french, 'Clara fell.'), null);
  assert.equal(find(french, 'Clara fell. ' + 'word '.repeat(385)), null);
});
