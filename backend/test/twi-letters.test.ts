import test from 'node:test';
import assert from 'node:assert/strict';
import { writeTwiLetters } from '../../shared/twi-letters.js';

/** Everyday words and made-up lines, one text for each part of a song. */
const written = (...texts: string[]) => writeTwiLetters(texts).texts;
const stays = (...texts: string[]) => assert.deepEqual(writeTwiLetters(texts), { texts, words: 0 });

test('")" and "3" become ɔ and ɛ, small or capital like the letters around them', () => {
  assert.deepEqual(written(')kronkron ne wo', 'Wo y3 me d)fo', 'Me d) wo. )y3'), ['Ɔkronkron ne wo', 'Wo yɛ me dɔfo', 'Me dɔ wo. Ɔyɛ']);
  assert.deepEqual(written(')D) NE AD)', 'W) SORO', 'S))RE'), ['ƆDƆ NE ADƆ', 'WƆ SORO', 'SƆƆRE']);
  assert.deepEqual(written('wo y3 me hene', 'na wo d) me', ')kronkron'), ['wo yɛ me hene', 'na wo dɔ me', 'ɔkronkron'], 'A song in small letters stays small');
  assert.deepEqual(written('me w) h) s3 wo b3ba', 'Onyankop)n', '3d3n na wo p3?'), ['me wɔ hɔ sɛ wo bɛba', 'Onyankopɔn', 'Ɛdɛn na wo pɛ?']);
  assert.deepEqual(written('🎵 Wo y3 papa', 'Me d) wo 🎵 na w) ho y3 f3'), ['🎵 Wo yɛ papa', 'Me dɔ wo 🎵 na wɔ ho yɛ fɛ']);
  assert.equal(writeTwiLetters([')kronkron ne wo', 'Wo y3 me d)fo']).words, 3);
});

test('brackets stay brackets', () => {
  assert.deepEqual(written('(Me d) wo)', 'Wo y3 kese (ampa)', '(W) ho y3 f3)'), ['(Me dɔ wo)', 'Wo yɛ kese (ampa)', '(Wɔ ho yɛ fɛ)']);
  assert.deepEqual(written('(Me ne w))', 'M)pa ne 3da'), ['(Me ne wɔ)', 'Mɔpa ne ɛda']);
  assert.deepEqual(written('(Me kra\nto dwom y3)', 'Me d) wo'), ['(Me kra\nto dwom yɛ)', 'Me dɔ wo'], 'Also over the end of a line');
  assert.deepEqual(written('(Wo y3 papa)Me da wo ase', 'Me d) wo'), ['(Wo yɛ papa)Me da wo ase', 'Me dɔ wo']);
  assert.deepEqual(written('Me d) wo papa)', 'You are the road)', 'Wo y3 kronkron)'), ['Me dɔ wo papa)', 'You are the road)', 'Wo yɛ kronkronɔ'], 'Without the first one, the word before it tells');
});

test('numbers, lists and marks stay', () => {
  assert.deepEqual(written('Wo y3 papa (x3)', 'Y3 da wo ase 3x', 'S3 wo [x3]', 'Me d)fo 3da(x2)'), ['Wo yɛ papa (x3)', 'Yɛ da wo ase 3x', 'Sɛ wo [x3]', 'Me dɔfo ɛda(x2)']);
  assert.deepEqual(written('y£ ne w£ £5', 'm£ da'), ['yɛ ne wɛ £5', 'mɛ da']);
  stays('a) Praise God', 'b) Pray', 'c) Give');
  assert.deepEqual(written('a) Wo y3 papa\nb) Me d) wo\nc) W) ho y3 f3'), ['a) Wo yɛ papa\nb) Me dɔ wo\nc) Wɔ ho yɛ fɛ'], 'Also in Twi');
  stays('1)Praise', '2)Prayer', 'John3:16 and Ps3', 'V3', 'Verse3: Praise');
  stays('Couplet 3', 'Le 3e jour', 'La 3ème fois', 'Gloire à Dieu');
});

test('an English song is left alone, a single Twi word in it is not', () => {
  stays('Sing it (oh)', 'You are good x3', '3rd verse');
  stays('The mountain (high)', 'My song)', 'The end of)the road');
  stays('Oh happy day', 'When Jesus washed my sins', 'He taught me h3w to sing');
  assert.deepEqual(written('You are the King of glory', 'You are my )hene and my God'), ['You are the King of glory', 'You are my ɔhene and my God']);
  assert.deepEqual(written('You are the King of glory, y3 da wo ase', 'You are the Lord of all'), ['You are the King of glory, yɛ da wo ase', 'You are the Lord of all']);
  assert.deepEqual(written('Yesu ne d3', 'Onyame ne me hene'), ['Yesu ne dɛ', 'Onyame ne me hene'], 'One sign is enough where nothing is English');
});

test('a letter that an old import lost comes back where the same word has it', () => {
  assert.deepEqual(written('Wo y3 hyr3n', 'W’ani hyr?n', 'wo y? me', 'WO Y? HYR?N'), ['Wo yɛ hyrɛn', 'W’ani hyrɛn', 'wo yɛ me', 'WO YƐ HYRƐN']);
  assert.deepEqual(written('Wo y3 )d)', '?d? ne wo\nMe ne ?d?'), ['Wo yɛ ɔdɔ', 'Ɔdɔ ne wo\nMe ne ɔdɔ'], 'Capital where a line begins');
  assert.deepEqual(written('Hwan? Wo y3 hwan?', 'Me d)fo ne hwan? Me d?fo?'), ['Hwan? Wo yɛ hwan?', 'Me dɔfo ne hwan? Me dɔfo?'], 'A question stays one');
  assert.deepEqual(written('Wo y3 ade d)d)', 'Me p? wo, k)m ne k?m'), ['Wo yɛ ade dɔdɔ', 'Me p? wo, kɔm ne kɔm'], 'Nobody guesses a word that is nowhere else');
  assert.deepEqual(written('b) b3', 'b? wo'), ['bɔ bɛ', 'b? wo'], 'Nor one that could be either');
});

test('letters that only look right are replaced, and right ones stay', () => {
  assert.deepEqual(written('wo yε me dɔfo', 'mε da wo ase'), ['wo yɛ me dɔfo', 'mɛ da wo ase']);
  stays('Ɔdɔ ne wo', 'Yɛ ma wo so', 'Χριστός ἀνέστη, λέξεις');
});
