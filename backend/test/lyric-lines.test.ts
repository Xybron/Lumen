import test from 'node:test';
import assert from 'node:assert/strict';
import { headingOf, withoutAdLibs, withoutMarks } from '../../shared/lyric-lines.js';

type Options = Parameters<typeof withoutAdLibs>[1];
const sung = (parts: string[], options?: Options) => withoutAdLibs(parts.map(part => part.split('\n')), options).parts.map(lines => lines.join('\n'));
/** One part of a song, as it is sung. */
const part = (text: string, options?: Options) => sung([text], options)[0];
const stays = (...lines: string[]) => assert.equal(part(lines.join('\n')), lines.join('\n'));

test('an echo in brackets goes: of its own line, of another one, with a "yes" or twice', () => {
  assert.equal(part('We walk in light (we walk in light)\nWe sing (we sing) together'), 'We walk in light\nWe sing together');
  assert.equal(part('We walk in the morning light\n(in the morning light)\nWe sing together'), 'We walk in the morning light\nWe sing together');
  assert.equal(part('We walk in the morning\nLight is around us\n(in the morning light)'), 'We walk in the morning\nLight is around us', 'Its words can go over the end of a line');
  assert.equal(part('We walk in light (yes, we walk in light, oh)\nMorning has come (and morning has come, Lord)'), 'We walk in light\nMorning has come');
  assert.equal(part('We walk in light (light, light)\nMorning has come (come come)'), 'We walk in light\nMorning has come');
  assert.equal(part('We walk in light (oh we walk in light)\nMorning has come (morning has come oh yeah)\nLight (light) of the morning'), 'We walk in light\nMorning has come\nLight of the morning');
  assert.equal(part('We walk in light [we walk in light]\n{We sing} we sing'), 'We walk in light\nwe sing');
  assert.deepEqual(sung(['We walk in light (morning has come)', 'Morning has come']), ['We walk in light', 'Morning has come'], 'Also of another part');
});

test('new words in brackets stay', () => {
  stays('We walk in light (we walk in light, all day long)', 'We walk in light (never alone)', '(Open every window)', 'Morning (has come)', 'We will stand (together)', 'He will come (again)', 'We sing (yes)', 'We rise (yes, Lord)');
  stays('(Good news) (good news)', 'We sing');
  assert.deepEqual(sung(['Light (bright) of the morning', 'The bright day has come']), ['Light (bright) of the morning', 'The bright day has come'], 'One word can belong to its line');
  assert.deepEqual(sung(['We sing (good evening friends)', 'Good evening friends'], { names: ['', 'Spoken'] }), ['We sing (good evening friends)', ''], 'What is only said is not sung');
});

test('sounds, shouts and directions in brackets go', () => {
  assert.equal(part('We walk in light (oh yeah)\nWe (hey!) sing (ooh, ooh)\n(Oh) we rise ()'), 'We walk in light\nWe sing\nwe rise');
  assert.equal(part('We walk in light (come on, sing it)\n(Everybody)\nWe sing (one more time)\nMorning (choir)\nWe rise (x2) again'), 'We walk in light\nWe sing\nMorning\nWe rise again');
  assert.equal(part('We walk in light (in light), always\nMorning (oh), evening\nWe sing, (we sing)'), 'We walk in light, always\nMorning, evening\nWe sing,', 'The signs around it close up');
});

test('lines without words go, in English and only there', () => {
  assert.equal(part('Oh, oh, oh\nWe walk in light\nOoooh ooooh\nWhoa-oh-oh-oh\nWe sing\nYeah, yeah, yeah\nHmm\nEh eh eh\nOo oo oo'), 'We walk in light\nWe sing');
  stays('La la la la', 'We walk in light', 'Na na na');
  stays('Daa daa', 'Wo wo ho', 'Ye ye', 'Aha yi', 'Me do woo', 'Maria woo', 'Enti woa', 'Yah, wo ye kese');
});

test('lines that only call out to the people go, unless the song is called so', () => {
  assert.equal(part('Come on, everybody\nWe walk in light\nLet me hear you say\nWe sing\nOne more time!\nSing it again, church\nOh yeah, come on\nHere we go'), 'We walk in light\nWe sing');
  stays('Come on let us walk in light', 'Sing it from the hills', 'Everybody sing for joy', 'Let me hear you in the morning', 'People say', 'Once again', 'Clap your hands');
  assert.equal(part('One more time\nWe walk in light\nCome on', { title: 'One More Time (Live)' }), 'One more time\nWe walk in light');
});

test('"oh" and "yeah" around the words of a line go, but not the ones that belong to them', () => {
  assert.equal(part('We walk in light, yeah\nWe sing, oh oh\nMorning has come yeah\nWe rise together oh oh oh\nWho is awake? Oh, yeah!\nWe go home – hey\nWe stand, oh'),
    'We walk in light\nWe sing\nMorning has come\nWe rise together\nWho is awake?\nWe go home\nWe stand');
  assert.equal(part('Oh, oh, oh, we walk in light\nYeah, we sing\nOh oh oh how we sing\noh-oh-oh, we rise,\nWhoa! We stand'), 'We walk in light\nWe sing\nOh how we sing\nwe rise,\nWe stand');
  stays('Oh, how we love the light', 'Oh what a morning', 'O light of the world', 'Ah, Lord of the morning', 'Hey there morning');
  stays('We walk in light oh', 'Wo ho ye oo', 'We walk in light o', 'Everybody say yeah to the light', 'Let them all shout hey');
});

test('a melody without words stays where the song comes back to it', () => {
  const song = (...parts: string[]) => { const { parts: left, hooks } = withoutAdLibs(parts.map(text => text.split('\n'))); return [left.map(lines => lines.join('\n')), hooks]; };
  assert.deepEqual(song('We walk in light', 'Ooh ooh ooh ooh', 'Morning has come', 'Oh oh oh\nOh oh oh', 'Ooh'), [['We walk in light', 'Ooh ooh ooh ooh', 'Morning has come', '', ''], [1]], 'In its first place');
  assert.deepEqual(song('Whoa oh oh oh', 'We walk in light', 'Whoa oh oh oh oh\nOh oh oh oh oh', 'Hey hey hey hey', 'Hey, hey, hey, hey'), [['', 'We walk in light', 'Whoa oh oh oh oh\nOh oh oh oh oh', 'Hey hey hey hey', ''], [2, 3]], 'But not where it is only a hint of it');
  assert.deepEqual(song('We walk in light', 'Oh oh oh oh\nOh oh oh oh'), [['We walk in light', ''], []], 'Once is no reason to stay');
  assert.deepEqual(song('We walk in light', 'Ooh ooh', 'Morning has come', 'Ooh ooh'), [['We walk in light', '', 'Morning has come', ''], []], 'Two sounds are no melody');
  assert.deepEqual(song('We walk in light', 'Whoa oh oh oh', 'Yeah yeah yeah yeah'), [['We walk in light', '', ''], []], 'Two different ones');
  assert.deepEqual(song('Oh oh oh\nHmm', 'Yeah'), [['Oh oh oh\nHmm', 'Yeah'], []], 'A song is never emptied');
});

test('a melody without words stays where its name says that it belongs to the song', () => {
  for (const name of ['Chorus', 'Post-Chorus', 'Hook', 'Refrain 2', 'Bridge', 'Vamp', 'Tag'])
    assert.deepEqual(sung(['We walk in light', 'Oh oh oh'], { names: ['Verse 1', name] }), ['We walk in light', 'Oh oh oh'], name);
  for (const name of ['', 'Verse 2', 'Intro', 'Outro', 'Interlude', 'Instrumental'])
    assert.deepEqual(sung(['We walk in light', 'Oh oh oh'], { names: ['Verse 1', name] }), ['We walk in light', ''], name);
  const named = withoutAdLibs([['We walk in light'], ['Whoa oh oh oh'], ['Whoa oh oh oh oh']], { names: ['', 'Chorus', 'Outro'] });
  assert.deepEqual([named.parts, named.hooks], [[['We walk in light'], ['Whoa oh oh oh'], []], []], 'It has its name already');
});

test('what the artist only says goes', () => {
  assert.deepEqual(sung(['We walk in light', 'Good evening, friends\nI am glad'], { names: ['', 'Spoken'] }), ['We walk in light', '']);
  assert.deepEqual(sung(['We walk in light', 'Good evening', 'I am glad'], { names: ['', 'Ad-libs', 'Outro (spoken)'] }), ['We walk in light', '', '']);
  assert.equal(part('We walk in light\nSpoken: good evening\n(Ad-lib) I am glad\nWe sing'), 'We walk in light\nWe sing');
  assert.deepEqual(['[Spoken]', 'Post-Chorus', 'Pre Chorus 2:'].map(row => headingOf(row)?.name), ['Spoken', 'Post-chorus', 'Pre-chorus 2']);
  assert.equal(headingOf('Spoken: good evening'), undefined, 'Only this line is spoken, not the ones after it');
});

test('a part that has to stay is not emptied, but cleaned', () => {
  const keep = (at: number) => at === 1;
  assert.deepEqual(sung(['We walk in light', 'Oh oh oh'], { keep }), ['We walk in light', 'Oh oh oh']);
  assert.deepEqual(sung(['We walk in light', 'We sing (we sing)\nYeah'], { keep }), ['We walk in light', 'We sing']);
});

test('every ad-lib is counted once', () => {
  const count = (...parts: string[]) => withoutAdLibs(parts.map(text => text.split('\n'))).adLibs;
  assert.equal(count('We walk in light (we walk in light)\nWe sing, yeah\nOh oh oh\n(Come on)'), 4);
  assert.equal(count('We walk in light', 'Oh oh oh\nYeah'), 1, 'A part without words is one');
  assert.equal(count('We walk in light', 'We sing (all day long)'), 0);
});

test('who sings a line is no part of it', () => {
  const marks: [string, string][] = [['Leader: We walk in light', 'We walk in light'], ['All: We sing', 'We sing'], ['(Choir) We sing', 'We sing'], ['[Leader & Choir]: We sing', 'We sing'],
    ['Resp: We sing', 'We sing'], ['CALL 2: We sing (x2)', 'We sing'], ['Lead vocals: We sing', 'We sing'], ['(All)', ''], ['[Choir]', ''], ['Response:', ''], ['||: We sing :||', 'We sing'], ['We sing (2x)', 'We sing'], ['Choir: ♪ ♪', ''], ['Repeat chorus x2', ''], ['x2', '']];
  for (const [line, words] of marks) assert.equal(withoutMarks(line), words, line);
  for (const line of ['All my days', '(All) my days', '(Call) upon the light', '(Lead) me home', 'Call upon the light: it is near', 'Men of the morning', 'Church, arise: the light is here', 'All the people said: morning', 'Lead us: we follow'])
    assert.equal(withoutMarks(line), line);
});
