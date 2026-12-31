import test from 'node:test';
import assert from 'node:assert/strict';
import { partName } from '../../shared/song-parts.js';
import { cleanSong, cleanSummary } from '../../frontend/src/lib/worship/song-cleanup.js';
import { cutSongLines, formatSongLyrics, splitSongLyrics } from '../../frontend/src/lib/worship/song-paste.js';

type Part = [label: string, text: string];
const song = (...parts: Part[]) => parts.map(([label, text], i) => ({ id: `p${i + 1}`, label, text }));
const cleaned = (...parts: Part[]) => cleanSong(song(...parts));
const texts = (...parts: Part[]) => cleaned(...parts)?.verses.map(({ text }) => text);
/** One part with these words, cleaned. The second part keeps the song from being empty. */
const line = (text: string) => cleaned(['', text], ['', 'Another verse'])?.verses[0].text ?? text;

const VERSE = 'Morning comes over the river\nBoats go out on the tide\nSomebody opens a window\nLight is on every side';
const CHORUS = 'Sing with the whole of the city\nSing till the evening is near\nHands that were empty are open\nLook who is with us here';
const SECOND = 'Evening comes over the river\nBoats come home on the tide\nSomebody lights a candle\nNobody stays outside';

test('a part that comes again is there once, in its first place, however it is written', () => {
  const result = cleaned(['Section 1', VERSE], ['Section 2', CHORUS], ['Section 3', SECOND], ['Section 4', `${CHORUS.toUpperCase()}!`],
    ['Section 5', CHORUS.replace(/\n/g, ',\n')], ['Section 6', `${CHORUS} (x2)`]);
  assert.deepEqual(result, { title: '', repeats: 3, adLibs: 0, marks: 1, words: 0, verses: [
    { id: 'p1', label: '', text: VERSE }, { id: 'p2', label: '', text: CHORUS }, { id: 'p3', label: '', text: SECOND },
  ] });
  assert.deepEqual(texts(['', 'We won’t go home'], ['', VERSE], ['', 'We wont go home'], ['', "We won't go home"]), ['We won’t go home', VERSE]);
});

test('the part that stays takes a real name from the one that goes', () => {
  const result = cleaned(['Section 1', VERSE], ['Section 2', CHORUS], ['Chorus:', CHORUS], ['Verse 1 (continued 1)', SECOND]);
  assert.deepEqual(result?.verses.map(({ label }) => label), ['', 'Chorus', '']);
});

test('what is live or prepared stays a part of the song', () => {
  const parts = song(['', VERSE], ['', `${CHORUS} (x2)`], ['', SECOND], ['', CHORUS], ['', `${VERSE}\n${CHORUS}`], ['', 'Look who is with us here']);
  const ids = (...inUse: string[]) => cleanSong(parts, inUse)?.verses.map(({ id }) => id);
  assert.deepEqual(ids(), ['p1', 'p2', 'p3']);
  assert.deepEqual(ids('p4'), ['p1', 'p4', 'p3'], 'The chorus on screen is the later one');
  assert.deepEqual(ids('p2', 'p4'), ['p1', 'p2', 'p3'], 'What is live goes before what is prepared');
  assert.deepEqual(ids('p4', 'p2'), ['p1', 'p4', 'p3']);
  assert.deepEqual(ids('p5'), ['p5', 'p2', 'p3'], 'A verse with its chorus is the verse');
  assert.deepEqual(ids('p3', 'other'), ['p1', 'p2', 'p3']);
});

test('names that only count are no names', () => {
  for (const label of ['', 'Section 1', 'section 12', 'Slide 3', 'Chorus (continued 1)', 'Chorus: (continued 2)', 'Verse 1 (continued)']) assert.equal(partName(label), '', label);
  for (const label of ['Chorus', 'Verse 2', 'Pre-Chorus', 'Section leader', 'All sing']) assert.equal(partName(label), label);
  assert.equal(partName(' Chorus 2: '), 'Chorus 2');
});

test('marks for the band go from the end and the start of a line', () => {
  for (const text of ['We are home (x2)', 'We are home x2', 'We are home 2x', 'We are home, [2 x]', 'We are home ×3', 'We are home (repeat)', 'We are home [Repeat x2]',
    'We are home (2 times)', 'We are home (bis)', 'We are home (repeat) x2', '(x2) We are home', 'Leader: We are home', '(Choir) We are home', '[All]: We are home (x2)', 'We are home (Repeat all...)', 'We are home {x2}', '|: We are home :|', '//We are home// x2', '1. We are home', '1) We are home', '(1) We are home'])
    assert.equal(line(text).replace(/,$/, ''), 'We are home', text);
  assert.equal(line('(We are home x2)'), '(We are home)');
});

test('lines that are only a mark, a sign or a web address go', () => {
  for (const mark of ['x2', '(2x)', '{x2}', 'Repeat', '[repeat]', '(Repeat Chorus)', 'Repeat chorus x2', '[Repeat chorus without last line]', 'Repeat verses 1 and 2', 'Repeat (We are…)', 'Chorus', '(chorus)', '---', '♪ ♪', '…',
    'www.example.com', 'https://example.com/song/12', 'You might also like', '12 Embed', '[All]', 'Leader:', 'Choir: ♪ ♪', '– (x2) …'])
    assert.equal(line(`We are home\n${mark}`), 'We are home', mark);
});

test('words that only look like a mark stay', () => {
  for (const text of ['We sing it (all the time)', 'Repeat the happy story', 'And we repeat', '(the second time)', 'Once or twice', '10,000 voices', '7 days a week', 'Call on the name',
    'All of us', '(Hallelujah)', 'Room for 4', 'Bridge over the river', 'A song: we are home', 'Three times a day (3 times a day)', '(All) of us', 'Lead us: we follow', '“We are home”', '- and we answer\nWe are home'])
    assert.equal(line(text), text);
});

test('a heading or a verse number inside the words begins a new part', () => {
  assert.deepEqual(cleaned(['Section 1', `1. ${VERSE}\n(chorus)\n${CHORUS}\n2. ${SECOND}\nChorus`])?.verses.map(({ label, text }) => [label, text]),
    [['', VERSE], ['Chorus', CHORUS], ['', SECOND]]);
  assert.deepEqual(cleaned(['Section 1', `Chorus: ${CHORUS}`], ['Section 2', `# Verse 2:\n${SECOND}`], ['Verse 3', `[Bridge: choir]\n${VERSE}`])?.verses.map(({ id, label, text }) => [id, label, text]),
    [['p1', 'Chorus', CHORUS], ['p2', 'Verse 2', SECOND], ['p3', 'Bridge', VERSE]]);
  assert.deepEqual(cleaned(['', `[Verse 1: Ama & the choir]\n${VERSE}\n(Chorus: from the top)\n${CHORUS}`])?.verses.map(({ label, text }) => [label, text]),
    [['Verse 1', VERSE], ['Chorus', CHORUS]], 'Who sings a part is no line of it');
  assert.deepEqual(texts(['', '1. We are here\n2. We are home\n3. We are glad']), ['We are here\nWe are home\nWe are glad'], 'Numbers on every line are a list');
  assert.deepEqual(texts(['', '1\n2\n3\nWe are home (x2)']), ['1\n2\n3\nWe are home'], 'Counting is singing');
  assert.deepEqual(texts(['', '- We are here\n- We are home']), ['We are here\nWe are home']);
});

test('what is sung again right away is there once', () => {
  assert.deepEqual(texts(['', 'We are home\nWe are home\nWe are home\nWe are home'], ['', 'Another verse']), ['We are home', 'Another verse']);
  assert.deepEqual(texts(['', 'We are here\nWe are home\nWe are here\nWe are home']), ['We are here\nWe are home']);
  assert.deepEqual(cleaned(['', 'We are here\nWe are here\nWe are home\nWe are here\nWe are here\nWe are home\nAnd glad']), { title: '', repeats: 3, adLibs: 0, marks: 0, words: 0, verses: [{ id: 'p1', label: '', text: 'We are here\nWe are home\nAnd glad' }] });
  assert.deepEqual(texts(['', VERSE], ['', 'Light is on every side'], ['', SECOND]), [VERSE, SECOND], 'Also over the border of a part');
});

test('a verse keeps the line that it shares with the chorus, and a short ending stays', () => {
  const shared = `${SECOND}\nLook who is with us here`;
  assert.equal(cleaned(['', VERSE], ['', CHORUS], ['', shared], ['Ending', 'Hands that were empty are open']), undefined);
  assert.deepEqual(texts(['', VERSE], ['', CHORUS], ['', shared], ['', CHORUS]), [VERSE, CHORUS, shared]);
});

test('two parts that come again as one are there once', () => {
  const [a, b] = [CHORUS.split('\n').slice(0, 2).join('\n'), CHORUS.split('\n').slice(2).join('\n')];
  assert.deepEqual(texts(['', a], ['', b], ['', VERSE], ['', CHORUS]), [a, b, VERSE]);
  assert.deepEqual(cleanSong(song(['', a], ['', b], ['', VERSE], ['', CHORUS]), ['p4'])?.verses.map(({ id }) => id), ['p4', 'p2', 'p3'], 'On screen, it goes on at the first of them');
  const [here, home] = ['We are here', 'We are home'];
  assert.deepEqual(texts(['', here], ['', home], ['', here], ['', home], ['', `${here}\n${home}`], ['', here]), [here, home], 'Also what only stands together after that');
});

test('the chorus is found in long parts', () => {
  assert.deepEqual(texts(['', `${VERSE}\n${CHORUS}`], ['', `${SECOND}\n${CHORUS}`]), [VERSE, CHORUS, SECOND], 'After each verse');
  assert.deepEqual(cleaned(['Verse 1', `${VERSE}\n${CHORUS}`], ['Chorus', CHORUS])?.verses, [{ id: 'p1', label: 'Verse 1', text: VERSE }, { id: '', label: 'Chorus', text: CHORUS }], 'And as a part of its own');
  assert.deepEqual(texts(['', CHORUS], ['', `${CHORUS}\nWe are here\nWe are home\nWe are glad`]), [CHORUS, 'We are here\nWe are home\nWe are glad'], 'Before what was added to it');
  const short = 'Boats go out on the tide\nWe are home\nLook who is with us here';
  assert.equal(cleaned(['', `Somebody opens a window\nLight is on every side\n${short}`], ['', `Nobody stays outside\nSing with the city\n${short}`]), undefined, 'A verse that fits stays whole');
  assert.equal(cleaned(['', `${VERSE}\n${short}`], ['', SECOND], ['Ending', 'We are home\nLook who is with us here']), undefined, 'Two lines are an ending, no chorus');
  assert.equal(cleaned(['', `We are here\n${CHORUS}\nWe are home\nWe are glad`], ['', SECOND], ['', `${CHORUS}\nWe are home\nWe are glad`]), undefined, 'One line is no verse of its own');
  const hymn = `Nobody stays outside\nThe road is open and wide\nThe lamps are lit in the street\nThe table is laid to eat\n${CHORUS.split('\n')[0]}\nBread for the ones who roam\nRoom for whoever we meet\nAll of us going home`;
  assert.equal(cleaned(['', `${VERSE}\n${CHORUS}`], ['', `${SECOND}\n${CHORUS}`], ['', hymn]), undefined, 'And so does a hymn where only two verses end the same');
  const other = CHORUS.replace(/\n[^\n]+$/, '\nAnd so it always was');
  assert.equal(cleaned(['', `${VERSE}\n${CHORUS}`], ['', `${VERSE}\n${other}`]), undefined, 'A last chorus with another ending stays whole');
});

test('a song that was saved line by line is cleaned as its verses', () => {
  const verses = splitSongLyrics(`[Verse 1]\n${VERSE}\n\n[Chorus]\n${CHORUS} x2\n\n${CHORUS}`), lines = cutSongLines(verses), result = cleanSong(lines);
  assert.deepEqual(result?.verses, [verses[0], { ...verses[1], text: CHORUS }]);
  assert.deepEqual(cutSongLines(result!.verses, lines).slice(0, 7), lines.slice(0, 7), 'The lines stay the same parts');
});

test('a song of single lines keeps a line that two verses share', () => {
  const rows = [...VERSE.split('\n'), 'We are home', ...SECOND.split('\n'), 'We are home', 'We are home'].map((text): Part => ['', text]);
  assert.deepEqual(texts(...rows)?.length, 10, 'Only the line right after itself goes');
  assert.deepEqual(texts(...[VERSE, CHORUS, SECOND, CHORUS].join('\n').split('\n').map((text): Part => ['', text])), [VERSE, CHORUS, SECOND].join('\n').split('\n'), 'A whole chorus goes');
  const chant = 'A A A B B A A A B B C D D C'.split(' ').map((name): Part => ['', `Line ${name}`]), once = cleaned(...chant);
  assert.deepEqual(once?.verses.map(({ text }) => text.at(-1)).join(''), 'ABCDC');
  assert.equal(cleanSong(once!.verses), undefined, 'Clean at once');
});

test('a clean song is left alone, and a cleaned one is clean', () => {
  assert.equal(cleaned(['Verse 1', VERSE], ['Chorus', CHORUS]), undefined);
  assert.equal(cleaned(['Section 1', ` ${VERSE}  `], ['Section 2', CHORUS.replace(/ /g, '  ')]), undefined, 'Names and spaces alone are not worth a question');
  assert.equal(cleaned(['', '(repeat)'], ['Chorus', 'x2']), undefined, 'A song is never emptied');
  const once = cleaned(['Section 1', `1. ${VERSE}  \nChorus\n${CHORUS} (x2)`], ['Section 2', `${SECOND}\n${CHORUS}`], ['Chorus', CHORUS]);
  assert.equal(cleanSong(once!.verses.map((verse, i) => ({ ...verse, id: `n${i}` }))), undefined);
  assert.deepEqual(splitSongLyrics(formatSongLyrics(once!.verses), once!.verses).map(({ label, text }) => [label, text]), once!.verses.map(({ label, text }) => [label, text]), 'The editor shows it as it is');
});

test('echoes and what the artist only calls out go, and count as ad-libs', () => {
  const echo = VERSE.replace('Boats go out on the tide', 'Boats go out on the tide (on the tide)').replace(/$/, ', yeah');
  assert.deepEqual(cleaned(['', `Come on, everybody\n${echo}`], ['', `${CHORUS}\nOoooh ooooh`], ['Spoken', 'Good evening, friends'], ['', 'Oh oh oh oh oh oh']),
    { title: '', repeats: 0, adLibs: 6, marks: 0, words: 0, verses: [{ id: 'p1', label: '', text: VERSE }, { id: 'p2', label: '', text: CHORUS }] });
  assert.deepEqual(texts(['', VERSE], ['', CHORUS], ['', `${CHORUS.replace(/\n/g, ' (oh)\n')}\n(Look who is with us here)`]), [VERSE, CHORUS], 'Without them it is the chorus again');
  assert.equal(cleaned(['Verse', VERSE], ['', 'Look who is here (with bread in the hand)']), undefined, 'New words stay');
  const nested = cleaned(['', 'We are home ((oh) yeah)'], ['', 'And glad']);
  assert.deepEqual([nested?.adLibs, nested?.verses[0].text], [2, 'We are home'], 'Brackets in brackets');
});

test('a melody that the song comes back to stays, and says so for the next time', () => {
  const melody = 'Whoa oh oh oh\nWhoa oh oh oh', result = cleaned(['Section 1', VERSE], ['Section 2', melody], ['Section 3', SECOND], ['Section 4', melody], ['Section 5', 'Ooh']);
  assert.deepEqual(result, { title: '', repeats: 1, adLibs: 2, marks: 0, words: 0, verses: [{ id: 'p1', label: '', text: VERSE }, { id: 'p2', label: 'Hook', text: 'Whoa oh oh oh' }, { id: 'p3', label: '', text: SECOND }] });
  assert.equal(cleanSong(result!.verses), undefined, 'Clean at once');
  const parts = song(['', VERSE], ['', 'Ooh ooh'], ['', SECOND]);
  assert.deepEqual(cleanSong(parts)?.verses.map(({ id }) => id), ['p1', 'p3']);
  assert.equal(cleanSong(parts, ['p2']), undefined, 'What is live stays');
  assert.deepEqual(cleanSong([...parts, ...song(['', SECOND]).map(part => ({ ...part, id: 'p4' }))], ['p2'])?.verses.map(({ id }) => id), ['p1', 'p2', 'p3']);
});

test('the title is a line of the song: it gets its letters, and nobody takes it for a shout', () => {
  const twi = song(['', 'Wo y3 me d)fo\nMe da wo ase'], ['', ')kronkron ne wo']);
  assert.deepEqual(cleanSong(twi, [], ')D) NE WO'), { title: 'ƆDƆ NE WO', repeats: 0, adLibs: 0, marks: 0, words: 4, verses: [{ id: 'p1', label: '', text: 'Wo yɛ me dɔfo\nMe da wo ase' }, { id: 'p2', label: '', text: 'Ɔkronkron ne wo' }] });
  assert.equal(cleanSong(song(['', 'Me da wo ase']), [], 'Y3 me d)fo')?.title, 'Yɛ me dɔfo', 'Also when only the title has them');
  assert.deepEqual(texts(['', 'Wo y3 me d)fo'], ['', 'Me da wo ase'], ['', 'Wo yɛ me dɔfo']), ['Wo yɛ me dɔfo', 'Me da wo ase'], 'The same words, typed in two ways');
  assert.deepEqual(cleanSong(song(['', `One more time\n${VERSE}\nSing it again`]), [], 'One More Time')?.verses[0].text, `One more time\n${VERSE}`);
});

test('the editor says what was taken out', () => {
  const summary = (taken: Partial<Parameters<typeof cleanSummary>[0]>) => cleanSummary({ repeats: 0, adLibs: 0, marks: 0, words: 0, ...taken });
  assert.equal(summary({ repeats: 4, marks: 2 }), '4 repeats and 2 marks like “x2” taken out');
  assert.equal(summary({ repeats: 1 }), '1 repeat taken out');
  assert.equal(summary({ marks: 1 }), '1 mark like “x2” taken out');
  assert.equal(summary({ repeats: 8, adLibs: 3, marks: 2, words: 45 }), '8 repeats, 3 ad-libs and 2 marks like “x2” taken out · 45 words now with ɔ and ɛ');
  assert.equal(summary({ adLibs: 1, words: 1 }), '1 ad-lib taken out · 1 word now with ɔ or ɛ');
  assert.equal(summary({ words: 12 }), '12 words now with ɔ and ɛ');
});
