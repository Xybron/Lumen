import test from 'node:test';
import assert from 'node:assert/strict';
import { WorshipLibrary } from '../src/worship-library.js';
import { matchScriptureQuoteInEdition, type ScriptureQuoteMatch } from '../src/scripture-quote-match.js';
import { matchCrossEditionQuote } from '../src/scripture-cross-edition.js';

const kjv = 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.';
const modern = 'God loved the whole world so deeply that he gave his one and only Son to save everyone who believes in him.';
type Verse = { book: number; chapter: number; verse: number; endVerse?: number; text: string };
const john = (text: string, patch: Partial<Verse> = {}): Verse => ({ book: 43, chapter: 3, verse: 16, text, ...patch });
const empty = (): ScriptureQuoteMatch => ({ selection: null, score: 0, eligible: false, reason: 'No reliable quotation.' });
function add(library: WorshipLibrary, id: string, verses: Verse[], language = 'en') {
  library.importBible({ version: { id, name: id, attribution: 'Synthetic test edition', language }, verses });
}
function cross(library: WorshipLibrary, text: string, initial?: ScriptureQuoteMatch) {
  return matchCrossEditionQuote(library.db, 'KJV', text, initial ?? matchScriptureQuoteInEdition(library.db, 'KJV', text),
    (version, input) => matchScriptureQuoteInEdition(library.db, version, input));
}

test('exact alternate wording resolves the canonical passage in the selected edition without output mutation', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'KJV', [john(kjv)]);
    add(library, 'MODERN', [john(modern)]);
    const result = cross(library, modern);
    assert.equal(result.eligible, true, result.reason);
    assert.deepEqual(result.selection, { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse: 16 });
    assert.equal(library.cue(result.selection!).text, kjv);
    assert.equal(library.workspace('scripture').live, null);
    assert.match(result.reason, /another installed edition/);
    const integrated = library.matchScriptureQuote('KJV', modern);
    assert.equal(integrated.eligible, true, integrated.reason);
    assert.deepEqual(integrated.selection, result.selection);
    assert.equal(library.cue(integrated.selection!).text, kjv, 'The production wrapper resolves selected-edition text.');
  } finally { library.close(); }
});

test('the same reference in several editions is one candidate, while distinct references remain ambiguous', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'KJV', [john(kjv), john('A distinct selected passage with its own wording.', { verse: 17 })]);
    add(library, 'ONE', [john(modern)]);
    add(library, 'TWO', [john(modern)]);
    assert.equal(cross(library, modern).eligible, true);
    add(library, 'RIVAL', [john(modern, { verse: 17 })]);
    const result = cross(library, modern);
    assert.equal(result.eligible, false);
    assert.equal(result.ambiguous, true);
  } finally { library.close(); }
});

test('missing selected text and incompatible merged intervals never substitute source edition text', () => {
  for (const target of [john(kjv, { verse: 17 }), john(kjv, { endVerse: 17 })]) {
    const library = new WorshipLibrary(':memory:');
    try {
      add(library, 'KJV', [target]);
      add(library, 'MODERN', [john(modern)]);
      const initial = empty();
      assert.strictEqual(cross(library, modern, initial), initial);
    } finally { library.close(); }
  }
});

test('a merged source range may resolve only to complete exact coverage by selected rows', () => {
  for (const complete of [true, false]) {
    const library = new WorshipLibrary(':memory:');
    try {
      add(library, 'KJV', [john(kjv), ...(complete ? [john('God sent his Son to save the world.', { verse: 17 })] : [])]);
      add(library, 'MODERN', [john(modern, { endVerse: 17 })]);
      const initial = empty(), result = cross(library, modern, initial);
      if (complete) {
        assert.equal(result.eligible, true, result.reason);
        assert.deepEqual(result.selection, { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse: 16, endVerse: 17 });
      } else assert.strictEqual(result, initial);
    } finally { library.close(); }
  }
});

test('existing selected-edition ambiguity, negative wording and exact results cannot be overridden', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'KJV', [john(kjv)]);
    add(library, 'MODERN', [john(modern)]);
    for (const initial of [
      { ...empty(), ambiguous: true },
      { ...empty(), reason: 'Possible quoted verse, but negative wording differs. Review before sending live.' },
      { ...empty(), reason: 'More than one quoted verse was heard. Choose the intended passage.' },
      { ...empty(), reason: 'Quoted wording is shared by multiple verses in this version. Choose the intended passage.' },
    ]) {
      assert.strictEqual(matchCrossEditionQuote(library.db, 'KJV', modern, initial, () => { throw new Error('Must not evaluate alternatives'); }), initial);
    }
    const initial = { ...empty(), selection: { kind: 'scripture' as const, versionId: 'KJV', book: 43, chapter: 3, verse: 17 } };
    const result = cross(library, modern, initial);
    assert.equal(result.eligible, false);
    assert.equal(result.ambiguous, true);
    assert.deepEqual(result.selection, initial.selection);
  } finally { library.close(); }
});

test('source-edition negation and substituted words retain the exact matcher publication guard', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'KJV', [john('A wholly different sentence in the selected version.')]);
    add(library, 'SOURCE', [john(kjv)]);
    for (const text of [
      'For God so loved the world that he gave NOT his only begotten Son',
      'For God so loved the world that he gave his only begotten daughter',
      'For God so loved the world that he gave his only begotten Son they should perish',
    ]) assert.equal(cross(library, text).eligible, false, text);
  } finally { library.close(); }
});

test('an ambiguous source edition cannot be hidden by a unique match in another edition', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'KJV', [john('A wholly different sentence in the selected version.')]);
    add(library, 'UNIQUE', [john(modern)]);
    add(library, 'AMBIGUOUS', [john(modern), john(modern, { verse: 17 })]);
    const result = cross(library, modern);
    assert.equal(result.eligible, false);
    assert.equal(result.ambiguous, true);
  } finally { library.close(); }
});

test('an independent incomplete negative quotation cannot be hidden by an exact match in another edition', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'KJV', [john('The selected wording has no shared evidence for these synthetic quotations.'),
      { book: 19, chapter: 23, verse: 2, text: 'A separate selected passage.' }]);
    add(library, 'FIRST', [john(modern)]);
    add(library, 'SECOND', [{ book: 19, chapter: 23, verse: 2,
      text: 'Mighty angels gather around the heavenly throne but not ordinary worshippers who remain outside.' }]);
    const text = `${modern} Mighty angels gather around the heavenly throne but not`;
    const incomplete = matchScriptureQuoteInEdition(library.db, 'SECOND', text);
    assert.equal(incomplete.eligible, false);
    assert.match(incomplete.reason, /negative statement is incomplete/);
    const result = library.matchScriptureQuote('KJV', text);
    assert.equal(result.eligible, false, 'The independent negative quotation must retain its review requirement across editions.');
    assert.equal(result.ambiguous, true);
  } finally { library.close(); }
});

test('independent quotations from different editions cannot choose whichever source ranks first', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    const other = 'The faithful shepherd leads the flock beside quiet waters and restores their strength every morning.';
    add(library, 'KJV', [john(kjv), { book: 19, chapter: 23, verse: 2, text: 'He leadeth me beside the still waters.' }]);
    add(library, 'FIRST', [john(modern)]);
    add(library, 'SECOND', [{ book: 19, chapter: 23, verse: 2, text: other }]);
    const result = cross(library, `${modern} Also remember this: ${other}`, empty());
    assert.equal(result.eligible, false);
    assert.equal(result.ambiguous, true);
  } finally { library.close(); }
});

test('selected exact evidence retains its reference but an independent source-only quote prevents publication', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    const other = 'The faithful shepherd leads the flock beside quiet waters and restores their strength every morning.';
    add(library, 'KJV', [john(kjv), { book: 19, chapter: 23, verse: 2, text: 'He leadeth me beside the still waters.' }]);
    add(library, 'DUPLICATE', [john(kjv, { book: 40, chapter: 1, verse: 1 })]);
    add(library, 'SECOND', [{ book: 19, chapter: 23, verse: 2, text: other }]);
    assert.equal(cross(library, kjv).eligible, true, 'A duplicate of the same spoken span in another edition cannot change its established reference.');
    const result = cross(library, `${kjv} Also remember this: ${other}`);
    assert.equal(result.eligible, false);
    assert.equal(result.ambiguous, true);
    assert.deepEqual(result.selection, { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse: 16 });
    assert.match(result.reason, /More than one/);
  } finally { library.close(); }
});

test('different-language editions, overlong input and capped source searches cannot authorize publication', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'KJV', [john(kjv)]);
    add(library, 'DIFFERENT_LANGUAGE', [john(modern)], 'fr');
    const initial = empty();
    assert.strictEqual(cross(library, modern, initial), initial);
    add(library, 'MODERN', [john(modern)]);
    assert.strictEqual(cross(library, modern + ' word'.repeat(97), initial), initial);
    for (let i = 0; i < 8; i++) add(library, `EDITION_${i}`, [john(modern)]);
    let calls = 0;
    const capped = matchCrossEditionQuote(library.db, 'KJV', modern, initial, () => { calls++; return { ...initial, eligible: true }; });
    assert.strictEqual(capped, initial);
    assert.equal(calls, 0, 'A truncated source search cannot grant publication or create unbounded work.');
  } finally { library.close(); }
});

test('source discovery uses the FTS index and bounds callback work by matching editions', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'KJV', [john(kjv)]);
    add(library, 'MODERN', [john(modern)]);
    for (let i = 0; i < 10; i++) add(library, `UNRELATED_${i}`, [john(`Unrelated edition number ${i} without the searched phrase.`)]);
    let calls = 0;
    const result = matchCrossEditionQuote(library.db, 'KJV', modern, empty(), (version, input) => {
      calls++;
      return matchScriptureQuoteInEdition(library.db, version, input);
    });
    assert.equal(result.eligible, true);
    assert.equal(calls, 1);
    const plan = library.db.prepare(`EXPLAIN QUERY PLAN SELECT DISTINCT v.versionId FROM verses_fts f
      JOIN verses v ON v.id=f.rowid JOIN bible_versions b ON b.id=v.versionId
      JOIN bible_versions selected ON selected.id=?
      WHERE verses_fts MATCH ? AND v.versionId<>? AND lower(b.language)=lower(selected.language) LIMIT 9`)
      .all('KJV', '"God loved the whole world so deeply that"', 'KJV') as { detail: string }[];
    assert.ok(plan.some(row => /VIRTUAL TABLE INDEX/.test(row.detail)), JSON.stringify(plan));
    assert.ok(!plan.some(row => /SCAN v\b/.test(row.detail)), JSON.stringify(plan));
  } finally { library.close(); }
});

test('coarse probe overflow falls back to exact discovery instead of hiding a quotation or rival', () => {
  for (const rival of [false, true]) {
    const library = new WorshipLibrary(':memory:');
    try {
      add(library, 'KJV', [john(kjv), john('A separate selected passage.', { verse: 17 })]);
      if (rival) add(library, 'FIRST', [john(modern)]);
      // These rows match a contained five-word probe, but none of the original
      // eight-word evidence. They fill the probe cap before the later edition.
      add(library, 'NOISE', Array.from({ length: 600 }, (_, index) => ({
        book: 1, chapter: Math.floor(index / 200) + 1, verse: index % 200 + 1,
        text: 'Whole world so deeply that qzxv ordinary unrelated prose.',
      })));
      add(library, 'LAST', [john(modern, { verse: rival ? 17 : 16 })]);
      const result = cross(library, modern, empty());
      if (rival) {
        assert.equal(result.eligible, false, 'A rival beyond the coarse cap must prevent publication.');
        assert.equal(result.ambiguous, true);
      } else {
        assert.equal(result.eligible, true, result.reason);
        assert.equal(result.selection?.verse, 16, 'Exact fallback retains a source beyond the coarse cap.');
      }
    } finally { library.close(); }
  }
});

test('a contained probe never supplies shorter evidence to the edition matcher', () => {
  const library = new WorshipLibrary(':memory:');
  try {
    add(library, 'KJV', [john(kjv)]);
    add(library, 'SHORT', [john('Whole world so deeply that qzxv ordinary unrelated prose.')]);
    const initial = empty();
    const result = matchCrossEditionQuote(library.db, 'KJV', modern, initial, () => {
      throw new Error('Five matching words cannot establish an eight-word source quotation.');
    });
    assert.strictEqual(result, initial);
  } finally { library.close(); }
});
