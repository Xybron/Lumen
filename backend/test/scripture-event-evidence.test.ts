import test from 'node:test';
import assert from 'node:assert/strict';
import { extractEventEvidence as extract, compareEventEvidence as compare } from '../src/scripture-event-evidence.js';

const events = (text: string) => extract(text).events.map(event => [event.actor.key, event.action, event.polarity]);

test('generic death predicates and nominalizations retain the same named subject', () => {
  const heard = extract('Moses is dead.');
  for (const source of ['After the death of Moses, another leader spoke.', 'Moses my servant is dead.', 'After Moses died, another leader spoke.', 'Moses’s death was remembered.']) {
    const evidence = extract(source), result = compare(heard, evidence);
    assert.equal(result.matched.length, 1, `${source}: ${JSON.stringify(evidence)}`);
    assert.equal(result.conflicts.length, 0);
  }
  assert.deepEqual(events('After the death of Clara, David arrived.'), [['clara','die','affirmed'],['david','arrive','affirmed']]);
});

test('wrong actors and negative propositions produce conflicts without weakening identity', () => {
  const heard = extract('Moses died.');
  assert.equal(compare(heard, extract('Joshua died.')).conflicts[0]?.kind, 'actor');
  assert.equal(compare(heard, extract('Moses did not die.')).conflicts[0]?.kind, 'polarity');
  assert.equal(compare(extract('Moses did not die.'), heard).conflicts[0]?.kind, 'polarity');
  assert.equal(compare(heard, extract('Moses never died.')).matched.length, 0);
  assert.equal(compare(heard, extract('After the death of Joshua, Moses spoke.')).matched.length, 0);
  assert.equal(compare(heard, extract('The death of Moses did not happen.')).matched.length, 0);
  for (const text of ["Nina's death didn't happen.", "The death of Nina wasn't real.", "Nina's death has not occurred.", "Nina's death was not a real event."])
    assert.equal(compare(extract('Nina died.'), extract(text)).matched.length, 0, text);
});

test('hypotheticals, future statements, questions and uncertain reports never support asserted events', () => {
  const heard = extract('Moses died.');
  for (const text of ['If Moses died, Joshua would lead.', 'Suppose Moses died.', 'Moses would have died.', 'Moses will die.', 'Moses almost died.', 'Moses died ?', 'Moses died?', 'Moses died, perhaps.', 'Moses died if the report is true.', 'They falsely said that Moses died.', 'Before the death of Moses, another leader spoke.']) {
    const source = extract(text), result = compare(heard, source);
    assert.equal(result.matched.length, 0, `${text}: ${JSON.stringify(source)}`);
    assert.ok(source.incomplete || source.events.every(event => event.polarity !== 'affirmed'), text);
  }
});

test('subject/object and causative clauses cannot assign the nearest name as the undergoer', () => {
  const heard = extract('Peter sank.');
  for (const text of ['Peter sank the boat.', 'Peter sank ships.', 'Peter caused the boats to sink.', 'The boat carrying Peter sank.', 'The sailors watched Peter sink.', 'Sinking boats followed Peter.']) {
    const source = extract(text);
    assert.equal(compare(heard, source).matched.length, 0, `${text}: ${JSON.stringify(source)}`);
    assert.ok(source.incomplete, text);
  }
  const boats = extract('The boats were sinking. Peter watched them.');
  assert.equal(compare(heard, boats).conflicts[0]?.kind, 'actor');
  assert.deepEqual(events('The boat sank while Peter waited.'), [['boat','sink','affirmed'],['peter','wait','affirmed']]);
  assert.equal(compare(extract('Moses died.'), extract("The death of Moses's father was reported.")).matched.length, 0);
});

test('explicit event extraction supports generic names and ordinary intransitive verbs', () => {
  assert.deepEqual(events('That is why Peter sank.'), [['peter','sink','affirmed']]);
  assert.deepEqual(events('Alice fell. Clara arrived. David slept. The boat sank.'), [
    ['alice','fall','affirmed'], ['clara','arrive','affirmed'], ['david','sleep','affirmed'], ['boat','sink','affirmed'],
  ]);
  assert.deepEqual(events('Moses is dead, and Joshua arrived.'), [['moses','die','affirmed'], ['joshua','arrive','affirmed']]);
});

test('adjacent pronoun continuity requires an already observed matching local pronoun', () => {
  const prior = extract('And he said, Come. And when Peter was come down out of the ship, he walked on the water, to go to Jesus.');
  assert.deepEqual(prior.context, { actor: { key: 'peter', kind: 'named' }, pronouns: ['he'] });
  const text = 'But when he saw the wind boisterous, he was afraid; and beginning to sink, he cried, saying, Lord, save me.';
  const source = extract(text, { previous: prior.context });
  const matched = compare(extract('Peter sank.'), source).matched;
  assert.equal(matched.length, 1, JSON.stringify(source));
  assert.equal(matched[0].source.basis, 'implicit-continuation');
  assert.equal(compare(extract('Peter sank.'), extract(text)).matched.length, 0, 'No implicit name is supplied without explicit caller-provided adjacency.');
  assert.equal(extract('Peter walked on the water.').context, null, 'A bare name cannot silently enroll every following pronoun.');
});

test('multiple named subjects, incompatible pronouns and unrelated object names prevent pronoun guessing', () => {
  const heard = extract('Peter sank.');
  for (const text of ['Peter and John sank.', 'Peter came and John walked, he sank.', 'The boats sank, he began to sink.', 'The boats sank near Peter. He began to sink.']) {
    const source = extract(text);
    assert.equal(compare(heard, source).matched.length, 0, `${text}: ${JSON.stringify(source)}`);
    assert.ok(source.incomplete, text);
  }
  const prior = extract('Peter came, he walked on the water.');
  assert.equal(compare(heard, extract('She sank.', { previous: prior.context })).matched.length, 0);
  assert.equal(compare(heard, extract('And beginning to sink.', { previous: prior.context })).matched.length, 0, 'A fresh pronoun subject is required before implicit continuation.');
  assert.equal(compare(heard, extract('Peter came, he saw Clara, she sank.')).matched.length, 0, 'A new pronoun cannot silently inherit a different observed pronoun.');
  assert.equal(compare(heard, extract('Peter came, he walked. Clara smiles. He sank.')).matched.length, 0, 'Unknown intervening named predicates invalidate continuity.');
  const clara = extract('Clara sank.');
  for (const text of ['Clara walked and she wept. We called Nina. She sank.', 'Clara walked and she wept, and we called Nina, she sank.'])
    assert.equal(compare(clara, extract(text)).matched.length, 0, text);
  const interrupted = extract('Clara walked and she wept. We called Nina.');
  assert.equal(interrupted.context, null, 'An unsupported final sentence cannot export a stale subject to the next verse.');
  assert.equal(compare(clara, extract('She sank.', { previous: interrupted.context })).matched.length, 0);
});

test('unrelated events do not erase explicit agreement, and extraction stays bounded', () => {
  const heard = extract('Peter sank.'), source = extract('The boat sank. Peter sank. Clara arrived.');
  assert.equal(compare(heard, source).matched.length, 1);
  assert.equal(compare(heard, source).conflicts.length, 0);
  assert.equal(extract('word '.repeat(385)).incomplete, true);
  assert.deepEqual(extract('word '.repeat(385)).events, []);
  assert.deepEqual(extract('x'.repeat(12001)).events, []);
});
