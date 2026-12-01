import test from 'node:test';
import assert from 'node:assert/strict';
import { WorshipLibrary } from '../src/worship-library.js';
import { hasTranslationEvidence } from '../src/scripture-translation-evidence.js';
import { matchScriptureClause } from '../src/scripture-clause-match.js';

const witnessTexts = [
  'They lifted the scarlet banner over the northern tower.',
  'The workers stitched scarlet cloth beside the ancient fountain.',
  'Her robe was scarlet silk with golden embroidery.',
  'Caravans carried the scarlet fabric across the mountain pass.',
];
const original = 'You are the scarlet banner above the city.';
type Verse = { book: number; chapter: number; verse: number; endVerse?: number; text: string };
const verse = (text: string, n: number): Verse => ({ book: 1, chapter: 1, verse: n, text });
function setup(t: any, count = 4) {
  const library = new WorshipLibrary(':memory:'); t.after(() => library.close());
  library.importBible({ replace: true, version: { id: 'SELECTED', name: 'Selected', language: 'en', attribution: 'Selected text' },
    verses: [...witnessTexts.slice(0, count).map((text, index) => verse(text, index + 1)), verse(original, 10)] });
  library.importBible({ replace: true, version: { id: 'ALTERNATE', name: 'Alternate', language: 'en', attribution: 'Alternate text' },
    verses: witnessTexts.slice(0, count).map((text, index) => verse(text.replace('scarlet', 'crimson'), index + 1)) });
  return library;
}

test('a whole short clause may use a substitution attested in other canonical passages, for review only', t => {
  const library = setup(t), before = library.workspace('s');
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson', { book: 1, chapter: 1, verse: 10 }), true);
  const result = matchScriptureClause(library.db, 'SELECTED', 'You, you are the crimson banner above the city.');
  assert.deepEqual(result?.selection, { kind: 'scripture', versionId: 'SELECTED', book: 1, chapter: 1, verse: 10 });
  assert.equal(result.eligible, false); assert.equal(result.ambiguous, false);
  assert.equal(library.cue(result.selection!).text, original);
  assert.deepEqual(library.workspace('s'), before);
});

test('unattested nouns, negations, reordered meaning and multiple changes do not become substitutions', t => {
  const library = setup(t);
  for (const text of [
    'You are the plastic banner above the city.',
    'You are the crimson flag below the city.',
    'The city above you is the crimson banner.',
    'You are not the crimson banner above the city.',
  ]) assert.equal(matchScriptureClause(library.db, 'SELECTED', text), null, text);
  assert.equal(hasTranslationEvidence(library.db, 'not', 'never'), false);
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', '" OR *'), false);
});

test('one passage or the candidate itself cannot attest its own substitution', t => {
  const library = setup(t, 2);
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson'), false);
  library.importBible({ replace: true, version: { id: 'ALTERNATE', name: 'Alternate', language: 'en', attribution: 'Synthetic test edition' },
    verses: [...witnessTexts.slice(0, 2).map((text, index) => verse(text.replace('scarlet', 'crimson'), index + 1)), verse(original.replace('scarlet', 'crimson'), 10)] });
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson'), true);
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson', { book: 1, chapter: 1, verse: 10 }), false);
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson', { book: 1, chapter: 1, verse: 9, endVerse: 10 }), false,
    'An overlapping merged target cannot use its own single-verse witness.');
});

test('identical editions with both words in repeated contexts do not attest substitution', t => {
  const library = new WorshipLibrary(':memory:'); t.after(() => library.close());
  const both = [
    'The small child speaks gentle words. The large child speaks gentle words.',
    'The small animal rests beside the path. The large animal rests beside the path.',
    'The small vessel carries wooden crates. The large vessel carries wooden crates.',
  ].map((text, index) => verse(text, index + 1));
  for (const id of ['SELECTED', 'ALTERNATE']) library.importBible({ replace: true,
    version: { id, name: id, language: 'en', attribution: 'Synthetic test edition' },
    verses: [...both, verse('The small servant carried seven copper lamps.', 10)] });
  assert.equal(hasTranslationEvidence(library.db, 'small', 'large'), false);
  assert.equal(matchScriptureClause(library.db, 'SELECTED', 'The large servant carried seven copper lamps.'), null);
});

test('capitalized names cannot supply or consume word-substitution evidence', t => {
  const library = setup(t);
  assert.equal(matchScriptureClause(library.db, 'SELECTED', 'You are the Crimson banner above the city.'), null);
  library.importBible({ replace: true, version: { id: 'ALTERNATE', name: 'Alternate', language: 'en', attribution: 'Synthetic test edition' },
    verses: witnessTexts.map((text, index) => verse(text.replace('scarlet', 'Crimson'), index + 1)) });
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson'), false);
  assert.equal(matchScriptureClause(library.db, 'SELECTED', 'You are the crimson banner above the city.'), null,
    'Lowercasing speech does not turn proper-name attestation into common-word evidence.');
});

test('oversized translation witnesses abstain rather than hiding a coexisting word beyond a token cap', t => {
  const library = setup(t);
  library.importBible({ replace: true, version: { id: 'ALTERNATE', name: 'Alternate', language: 'en', attribution: 'Synthetic test edition' },
    verses: witnessTexts.map((text, index) => verse(text.replace('scarlet', 'crimson') + ' filler'.repeat(384) + ' scarlet', index + 1)) });
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson'), false);
});

test('cached translation relationships invalidate after imports and require compatible ranges and language', t => {
  const library = setup(t);
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson'), true);
  library.importBible({ replace: true, version: { id: 'ALTERNATE', name: 'Alternate', language: 'en', attribution: 'Synthetic test edition' }, verses: [verse('Completely replaced text.', 1)] });
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson'), false);
  for (const language of ['fr', 'en']) {
    library.importBible({ replace: true, version: { id: 'ALTERNATE', name: 'Alternate', language, attribution: 'Synthetic test edition' },
      verses: witnessTexts.map((text, index) => ({ ...verse(text.replace('scarlet', 'crimson'), index * 2 + 1), ...(language === 'en' ? { endVerse: index * 2 + 2 } : {}) })) });
    assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson'), false);
  }
});

test('multiple canonical matches remain ambiguous and missing selected text is not substituted', t => {
  const library = setup(t);
  library.importBible({ replace: true, version: { id: 'SOURCE', name: 'Source', language: 'en', attribution: 'Synthetic test edition' }, verses: [verse(original, 10), verse(original, 20)] });
  assert.equal(matchScriptureClause(library.db, 'MISSING', original), null);
  assert.equal(matchScriptureClause(library.db, 'SELECTED', original.replace('scarlet', 'crimson'))?.ambiguous, true,
    'An unavailable competing passage must not make the available one look unique.');
  library.importBible({ replace: true, version: { id: 'SELECTED', name: 'Selected', language: 'en', attribution: 'Synthetic test edition' },
    verses: [...witnessTexts.map((text, index) => verse(text, index + 1)), verse(original, 10), verse(original, 20)] });
  const result = matchScriptureClause(library.db, 'SELECTED', original.replace('scarlet', 'crimson'));
  assert.equal(result?.ambiguous, true); assert.equal(result?.eligible, false);
  assert.equal(matchScriptureClause(library.db, 'SELECTED', 'word '.repeat(97)), null);
});

test('batched counterparts do not turn an edition outside the seed limit into new evidence', t => {
  const library = new WorshipLibrary(':memory:'); t.after(() => library.close());
  const seeds = Array.from({ length: 512 }, (_, index) => ({ book: 1, chapter: Math.floor(index / 100) + 1, verse: index % 100 + 1,
    text: 'The scarlet mineral cooled beneath the silent canyon walls.' }));
  library.importBible({ version: { id: 'EARLY', name: 'Early seed edition', language: 'en', attribution: 'Synthetic' }, verses: seeds });
  library.importBible({ version: { id: 'LATE', name: 'Later seed edition', language: 'en', attribution: 'Synthetic' },
    verses: witnessTexts.slice(0, 3).map((text, index) => verse(text, index + 1)) });
  // Keep scarlet the rarer term. The three useful scarlet rows fall beyond
  // the first 512 seed rows, even though batched counterpart reads see them.
  library.importBible({ version: { id: 'OTHER', name: 'Other wording', language: 'en', attribution: 'Synthetic' }, verses: [
    ...witnessTexts.slice(0, 3).map((text, index) => verse(text.replace('scarlet', 'crimson'), index + 1)),
    ...Array.from({ length: 600 }, (_, index) => ({ book: 2, chapter: Math.floor(index / 100) + 1, verse: index % 100 + 1,
      text: 'A crimson fragment rested beside a distant mountain trail.' })),
  ] });
  assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson'), false);
});

test('duplicate seed editions reuse one indexed counterpart lookup per canonical start', t => {
  const library = new WorshipLibrary(':memory:'); t.after(() => library.close());
  for (const [id, text] of [
    ['SEED_A', 'The scarlet mineral cooled beneath the silent canyon walls.'],
    ['SEED_B', 'The scarlet mineral cooled beneath the silent canyon walls.'],
    ['OTHER_A', 'A crimson fragment rested beside a distant mountain trail.'],
    ['OTHER_B', 'A crimson fragment rested beside a distant mountain trail.'],
  ]) library.importBible({ version: { id, name: id, language: 'en', attribution: 'Synthetic' },
    verses: Array.from({ length: 4 }, (_, index) => verse(text, index + 1)) });
  const prepare = library.db.prepare.bind(library.db); let lookups = 0;
  library.db.prepare = ((sql: string) => {
    const statement = prepare(sql);
    if (!/SELECT versionId,book,chapter,verse,endVerse,text FROM verses WHERE versionId/.test(sql)) return statement;
    return new Proxy(statement, { get(target, property) {
      if (property === 'get' || property === 'all') return (...args: unknown[]) => {
        lookups++; return (target[property] as (...values: unknown[]) => unknown)(...args);
      };
      const value = Reflect.get(target, property); return typeof value === 'function' ? value.bind(target) : value;
    } });
  }) as typeof library.db.prepare;
  try {
    assert.equal(hasTranslationEvidence(library.db, 'scarlet', 'crimson'), false);
    assert.equal(lookups, 4, 'Eight seed rows at four canonical starts need only four counterpart reads.');
  } finally { library.db.prepare = prepare; }
});

test('extreme phrase probes retain a substitution at every position in a short clause', t => {
  const library = setup(t), filler = 'lanterns bright gather across distant mountains before dawn'.split(' ');
  const clauses = Array.from({ length: filler.length + 1 }, (_, index) => [...filler.slice(0, index), 'scarlet', ...filler.slice(index)].join(' '));
  library.importBible({ replace: true, version: { id: 'SELECTED', name: 'Selected', language: 'en', attribution: 'Synthetic' },
    verses: [...witnessTexts.map((text, index) => verse(text, index + 1)), ...clauses.map((text, index) => verse(text, index + 20))] });
  for (const [index, clause] of clauses.entries()) {
    const result = matchScriptureClause(library.db, 'SELECTED', clause.replace('scarlet', 'crimson'));
    assert.deepEqual(result?.selection, { kind: 'scripture', versionId: 'SELECTED', book: 1, chapter: 1, verse: index + 20 }, clause);
    assert.equal(result?.eligible, false); assert.equal(result?.ambiguous, false);
  }
});

test('source repetitions remain literal while heard stutters can be removed', t => {
  const library = setup(t);
  assert.ok(matchScriptureClause(library.db, 'SELECTED', 'You, you are the crimson banner above the city.')?.selection);
  library.importBible({ replace: true, version: { id: 'SELECTED', name: 'Selected', language: 'en', attribution: 'Synthetic' },
    verses: [...witnessTexts.map((text, index) => verse(text, index + 1)), verse('You are the scarlet scarlet banner above the city.', 10)] });
  assert.equal(matchScriptureClause(library.db, 'SELECTED', 'You are the crimson banner above the city.'), null,
    'An extra source word is not the single substitution supported by the indexed phrase guarantee.');
});
