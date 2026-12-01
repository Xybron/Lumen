import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePassageWords, normalizePassageWord, passageWordForms, isPassageNumber } from '../src/scripture-passage-words.js';

test('spoken compounds, hyphens and digit grouping preserve the complete numeric evidence', () => {
  for (const [text, value] of [
    ['twenty one', '21'], ['twenty-one', '21'], ['21', '21'],
    ['one hundred and eighteen', '118'], ['a hundred and eighteen', '118'], ['an hundred eighteen', '118'], ['118', '118'],
    ['one thousand one hundred and eighteen', '1118'], ['1,118', '1118'],
    ['ten thousand', '10000'], ['10 thousand', '10000'], ['10,000', '10000'],
    ['two hundred and twenty-one thousand and eighteen', '221018'],
    ['one million two hundred thousand', '1200000'],
  ]) assert.deepEqual(normalizePassageWords(text), [value], text);
  assert.notDeepEqual(normalizePassageWords('one hundred and eighteen years'), normalizePassageWords('eighteen years'));
});

test('punctuation and invalid number sequences do not collapse separate counts', () => {
  for (const [text, expected] of [
    ['18, 19; 21', ['18','19','21']], ['eighteen. Twenty-one', ['18','21']],
    ['one two', ['1','2']], ['twenty eleven', ['20','11']],
    ['one thousand three thousand', ['1000','3000']],
    ['one hundred, eighteen', ['100','18']], ['18.5 years', ['18.5','year']],
  ] as [string, string[]][]) assert.deepEqual(normalizePassageWords(text), expected, text);
  assert.equal(isPassageNumber('18.5'), true);
  assert.equal(isPassageNumber('eighteen'), false);
});

test('pronoun one is filler while explicit cardinal and compound one retain counts', () => {
  assert.deepEqual(normalizePassageWords('the one who called me'), ['call']);
  assert.deepEqual(normalizePassageWords('he is the one'), []);
  assert.deepEqual(normalizePassageWords('one child'), ['1','child']);
  assert.deepEqual(normalizePassageWords('only one child'), ['1','child']);
  assert.deepEqual(normalizePassageWords('the one hundred children'), ['100','child']);
});

test('irregular forms, base forms and normalized keys use one stable key', () => {
  for (const group of [
    ['give','gave','given','giveth'], ['die','dead','died','dying','dies'],
    ['see','saw','seen','seeing'], ['sink','sank','sunk','sinking'],
    ['fly','flew','flown','flies'], ['call','called','calling'],
    ['run','ran','running'], ['stop','stopped','stopping'],
    ['bless','blessed','blessing'], ['create','created','creates'],
    ['add','added','adding'], ['study','studied','studies','studying'], ['try','tried','tries'],
  ]) {
    const key = normalizePassageWord(group[0]);
    for (const word of group) {
      assert.equal(normalizePassageWord(word), key, word);
      assert.equal(normalizePassageWord(normalizePassageWord(word)), key, `Reprocessed ${word}`);
    }
  }
  assert.ok(passageWordForms('giv').includes('gave'));
  assert.ok(passageWordForms('give').includes('given'));
  assert.ok(passageWordForms('die').includes('dead'));
  assert.ok(passageWordForms('study').includes('studied'));
  assert.ok(passageWordForms('try').includes('tries'));
});

test('numeric query forms include ordinary word spellings and FTS comma-token boundaries', () => {
  assert.ok(passageWordForms('21').includes('twenty one'));
  for (const form of ['one hundred eighteen', 'one hundred and eighteen', 'an hundred and eighteen'])
    assert.ok(passageWordForms('118').includes(form), form);
  assert.ok(passageWordForms('10000').includes('ten thousand'));
  assert.ok(passageWordForms('10000').includes('10 thousand'));
  assert.ok(passageWordForms('10000').includes('10 000'));
  assert.ok(passageWordForms('18.5').includes('18 5'));
  assert.ok(passageWordForms('10000').length <= 12);
});

test('generic stop words remain excluded and large inputs have bounded output', () => {
  assert.deepEqual(normalizePassageWords('Now church, the scripture says that this is really just a thing.'), []);
  assert.ok(normalizePassageWords('dominion '.repeat(10000)).length <= 384);
});
