import test from 'node:test';
import assert from 'node:assert/strict';
import { WorshipLibrary } from '../src/worship-library.js';
import { searchLyrics, suggestSongQuery } from '../src/lyrics-search.js';

// Manual song finding should forgive how operators actually type, including
// Twi typed on an ordinary keyboard and lyrics imported with ASCII stand-ins.
function library() {
  const db = new WorshipLibrary(':memory:');
  const songs: { id: string; title: string; author?: string; text: string[] }[] = [
    { id: 'okronkron', title: ')kronkron mu ni', text: [')b) adze Nyame ne wo\nY3som Nyame daa', 'Aseda nka wo'] },
    { id: 'eyedo', title: 'Ɛyɛ ɔdɔ', text: ['Ɔdɔ a ɛyɛ me dɛ\nYɛwɔ ha'] },
    { id: 'question', title: 'Owia Hyerɛn', text: ['W’aniama hyr?n te s? owia yi'] },
    { id: 'dontknow', title: "I Don't Know Why", text: ["I don't know why You love me so"] },
    { id: 'rock', title: "You're the Solid Rock", text: ['On Christ the solid rock I stand'] },
    { id: 'none', title: 'There Is None Like You', text: ['No one else can touch my heart like You do'] },
    { id: 'shepherds', title: 'Angels From The Realms', text: ['Shepherds in the fields abiding,\nWatching o’er your flocks by night'] },
    { id: 'faithful', title: 'O Come All Ye Faithful', text: ['Joyful and triumphant'] },
    { id: 'reasons', title: '10,000 Reasons (Bless the Lord)', text: ['Bless the Lord, O my soul'] },
    { id: 'waymaker', title: 'Way Maker', author: 'Sinach', text: ['You are here, moving in our midst\nI worship You, I worship You'] },
    { id: 'joined', title: 'Waymaker Medley', text: ['A different medley of praise'] },
    { id: 'hallelujah', title: 'Hallelujah Chorus', text: ['Hallelujah, hallelujah, for the Lord God omnipotent reigneth'] },
    { id: 'hosanna', title: 'Hosanna', text: ['Hosanna in the highest'] },
    { id: 'great', title: 'How Great Is Our God', text: ['The splendour of a King, clothed in majesty'] },
    { id: 'victory', title: 'Victory Belongs To Jesus', text: ['Victory belongs to Him'] },
    { id: 'hymn', title: 'Blessed Hymn', text: ['O vict’ry in Jesus, my Saviour forever', 'He sought me and bought me'] },
    { id: 'hymn2', title: 'Another Hymn', text: ['Vict’ry is mine today'] },
    { id: 'hymn3', title: 'Third Hymn', text: ['Through vict’ry we sing'] },
    { id: 'magesty', title: 'You Laid Aside Your Magesty', text: ['Gave up everything for me'] },
    { id: 'majesty', title: 'Majesty', text: ['Worship His majesty'] },
    { id: 'name', title: 'Praise Your Name', text: ['I will praise Your name forever\nAnd lift it up on high'] },
  ];
  for (const song of songs) db.saveSong({ id: song.id, title: song.title, author: song.author ?? '', sections: song.text.map((text, index) => ({ id: `${song.id}-${index}`, label: `Verse ${index + 1}`, text })) });
  // Common words make victory/majesty the usual spelling, as in a real library.
  for (let index = 0; index < 48; index++) db.saveSong({ id: `filler-${index}`, title: `Filler ${index}`, sections: [{ id: 'v', label: 'Verse', text: 'Victory and majesty, we lift our voices high' }] });
  return db;
}
const first = (db: WorshipLibrary, query: string) => searchLyrics(db.db, query)[0];

test('Twi typed with plain letters matches ɛ/ɔ and the ASCII stand-ins imported lyrics use', () => {
  const db = library();
  try {
    for (const query of ['okronkron', ')kronkron', 'OKRONKRON MU']) {
      assert.equal(first(db, query).song.id, 'okronkron', query);
      assert.equal(first(db, query).match.corrected, false, query);
    }
    assert.equal(first(db, 'obo adze nyame').match.sectionId, 'okronkron-0');
    for (const query of ['yesom nyame', 'y3som nyame', 'yɛsom']) assert.equal(first(db, query).song.id, 'okronkron', query);
    for (const query of ['eye odo', 'ɛyɛ ɔdɔ', 'EYE ODO']) assert.equal(first(db, query).song.id, 'eyedo', query);
    assert.equal(first(db, 'odo a eye me de').match.sectionId, 'eyedo-0');
    const lost = first(db, 'hyren te se owia');
    assert.equal(lost.song.id, 'question');
    assert.equal(lost.match.kind, 'lyrics');
  } finally { db.close(); }
});

test('a song is found the same way before and after its letters are written out', () => {
  const db = new WorshipLibrary(':memory:');
  const typed = { id: 'song', title: ')kronkron hene', sections: [{ id: 'v', label: '', text: 'Wo y3 me d)fo\nW) ho y3 f3' }] };
  const written = { id: 'song', title: 'Ɔkronkron hene', sections: [{ id: 'v', label: '', text: 'Wo yɛ me dɔfo\nWɔ ho yɛ fɛ' }] };
  try {
    db.saveSong({ id: 'other', title: 'Morning', sections: [{ id: 'v', label: '', text: 'Nothing here' }] });
    for (const song of [typed, written]) {
      db.saveSong({ ...db.db.prepare('SELECT revision FROM songs WHERE id=?').get('song') as object, ...song });
      for (const query of ['okronkron', 'kronkron', ')kronkron', 'ɔkronkron', 'kronkron hene', 'me dofo', 'me d)fo', 'me dɔfo', 'wo ho ye fe', 'w) ho y3 f3']) {
        assert.equal(first(db, query)?.song.id, 'song', `${query} in ${song.title}`);
        assert.equal(first(db, query).match.corrected, false, query);
      }
    }
  } finally { db.close(); }
});

test('apostrophes, contractions, hymn elisions and O/Oh are spelled either way', () => {
  const db = library();
  try {
    for (const [query, song] of [['i dont know why', 'dontknow'], ["i don't know", 'dontknow'], ['youre the solid rock', 'rock'], ['theres none like you', 'none'],
      ["there's none like you", 'none'], ['oh come all ye faithful', 'faithful'], ['o come all ye', 'faithful'], ['lets go', null]] as const) {
      if (song) { assert.equal(first(db, query)?.song.id, song, query); assert.equal(first(db, query).match.kind, 'title', query); }
    }
    const flocks = first(db, 'watching over your flocks');
    assert.equal(flocks.song.id, 'shepherds');
    assert.equal(flocks.match.corrected, false);
    // A whole word does not begin a negation: "do" is not "don't".
    assert.ok(!searchLyrics(db.db, 'i do know why').some(hit => hit.song.id === 'dontknow' && !hit.match.partial));
    assert.ok(!searchLyrics(db.db, 'can touch').some(hit => hit.match.excerpt.includes("can't")));
  } finally { db.close(); }
});

test('numbers, words typed together or apart, sound-alikes and swapped letters', () => {
  const db = library();
  try {
    for (const query of ['10000 reasons', '10,000 reasons', '10000 rea']) assert.equal(first(db, query).song.id, 'reasons', query);
    assert.equal(first(db, 'waymaker').song.id, 'joined', 'an exact joined word wins');
    assert.ok(searchLyrics(db.db, 'waymaker').some(hit => hit.song.id === 'waymaker'), 'Way Maker is found from waymaker');
    assert.ok(searchLyrics(db.db, 'way maker').slice(0, 2).some(hit => hit.song.id === 'joined'), 'Waymaker is found from way maker');
    assert.equal(first(db, 'way maker sinach').song.id, 'waymaker', 'title plus author');
    assert.equal(first(db, 'haleluya').song.id, 'hallelujah');
    assert.equal(first(db, 'haleluya').match.corrected, true);
    assert.equal(first(db, 'hossana in the highest').song.id, 'hosanna');
    for (const query of ['how grate is our god', 'hw great is our god', 'how great is our gd']) {
      const hit = first(db, query);
      assert.equal(hit.song.id, 'great', query);
      assert.equal(hit.match.kind, 'title', query);
      assert.equal(hit.match.corrected, true, query);
    }
  } finally { db.close(); }
});

test('hymn elisions and the library’s own misspellings are found from correct spelling', () => {
  const db = library();
  try {
    const victory = searchLyrics(db.db, 'victory in jesus');
    assert.equal(victory[0].song.id, 'hymn', 'vict’ry in Jesus is a consecutive phrase');
    assert.equal(victory[0].match.corrected, false);
    assert.equal(first(db, 'victry belongs to jesus').song.id, 'victory', 'a short spelling also finds the full word');
    const majesty = searchLyrics(db.db, 'majesty').map(hit => hit.song.id);
    assert.equal(majesty[0], 'majesty', 'the exact title comes first');
    assert.ok(majesty.includes('magesty'), 'a title misspelled in the library is still found');
    assert.equal(first(db, 'you laid aside your majesty').song.id, 'magesty');
  } finally { db.close(); }
});

test('one misremembered word in a longer line still finds the song, after complete matches', () => {
  const db = library();
  try {
    const hits = searchLyrics(db.db, 'i will exalt your name forever');
    assert.equal(hits[0].song.id, 'name');
    assert.equal(hits[0].match.partial, true);
    assert.equal(hits[0].match.sectionId, 'name-0');
    db.saveSong({ id: 'exalt', title: 'Exalted', sections: [{ id: 'v', label: 'Verse', text: 'I will exalt Your name forever and ever' }] });
    const complete = searchLyrics(db.db, 'i will exalt your name forever');
    assert.equal(complete[0].song.id, 'exalt');
    assert.equal(complete[0].match.partial, undefined);
    // Short queries keep every word: a stray word is not quietly ignored.
    assert.deepEqual(searchLyrics(db.db, 'majesty xyzzy'), []);
    assert.deepEqual(searchLyrics(db.db, 'praise name xyzzyq'), [], 'a distinctive unknown word cannot be dropped');
  } finally { db.close(); }
});

test('highlights mark the matched words inside the excerpt, preserving original text', () => {
  const db = library();
  try {
    const hit = first(db, 'watchng flocks');
    assert.equal(hit.match.kind, 'lyrics');
    assert.deepEqual(hit.match.highlights!.map(([start, end]) => hit.match.excerpt.slice(start, end)), ['Watching', 'flocks']);
    const title = first(db, 'great god');
    assert.deepEqual(title.match.highlights!.map(([start, end]) => title.match.excerpt.slice(start, end)), ['Great', 'God']);
    db.saveSong({ id: 'long', title: 'Long Song', sections: [{ id: 'v', label: 'Verse', text: `${'Morning   breaks\n\nover the hills. '.repeat(12)}Radiant   hope\nrises again. ${'Evening falls. '.repeat(12)}` }] });
    const long = first(db, 'radiant hope rises');
    assert.match(long.match.excerpt, /^….*…$/);
    assert.deepEqual(long.match.highlights!.map(([start, end]) => long.match.excerpt.slice(start, end)), ['Radiant', 'hope', 'rises']);
  } finally { db.close(); }
});

test('catalogue spelling suggestions use the library’s words and keep real words as typed', () => {
  const db = library();
  try {
    assert.equal(suggestSongQuery(db.db, 'how grate is our god'), 'how great is our god');
    assert.equal(suggestSongQuery(db.db, 'haleluya chorus'), 'hallelujah chorus');
    assert.equal(suggestSongQuery(db.db, 'way mak'), 'way maker');
    assert.equal(suggestSongQuery(db.db, 'Victory belongs'), null, 'a correct query needs no suggestion');
    assert.equal(suggestSongQuery(db.db, 'qwzx'), null);
  } finally { db.close(); }
});

function soundAlikes() {
  const db = new WorshipLibrary(':memory:');
  const songs: { id: string; title: string; text: string[] }[] = [
    { id: 'power', title: 'There Is Power In The Name Of Jesus', text: ['There is power in the name of Jesus\nTo break every chain'] },
    { id: 'none', title: 'There Is None Like You', text: ['No one else can touch my heart like You do'] },
    { id: 'worship', title: 'Here I Am To Worship', text: ['Here I am to worship, here I am to bow down'] },
    { id: 'heart', title: 'Heart Of Worship', text: ["I'm coming back to the heart of worship"] },
    { id: 'saviour', title: 'My Saviour Lives', text: ['My Saviour lives forevermore'] },
    { id: 'almighty', title: 'Almighty God', text: ['Almighty God, my Redeemer'] },
    { id: 'silent', title: 'Silent Night', text: ['Silent night, holy night, all is calm'] },
    { id: 'loveyou', title: 'I Love You Lord', text: ['I love You Lord and I lift my voice'] },
    { id: 'holyholy', title: 'Holy Holy Holy', text: ['Holy, holy, holy, Lord God Almighty!\nEarly in the morning our song shall rise to Thee'] },
    { id: 'holylord', title: 'Holy Is The Lord God Almighty', text: ['The earth is filled with His glory'] },
    { id: 'paid', title: 'Jesus Paid It All', text: ['And when before the throne I stand in Him complete'] },
    { id: 'above', title: 'Before The Throne Of God Above', text: ['Before the throne of God above I have a strong and perfect plea'] },
    { id: 'well', title: 'It Is Well With My Soul', text: ['When peace like a river attendeth my way\nIt is well, it is well with my soul'] },
  ];
  for (const song of songs) db.saveSong({ id: song.id, title: song.title, sections: song.text.map((text, index) => ({ id: `${song.id}-${index}`, label: `Verse ${index + 1}`, text })) });
  return db;
}

test('sound-alike words, British and American spellings and text-message spellings find the song', () => {
  const db = soundAlikes();
  try {
    for (const [query, song, corrected] of [['their is power in the name', 'power', true], ['hear i am to worship', 'worship', true], ['it is well with my sole', 'well', true],
      ['my savior lives', 'saviour', false], ['almity god', 'almighty', true], ['silent nite', 'silent', true], ['i luv u lord', 'loveyou', false]] as const) {
      const hit = first(db, query);
      assert.equal(hit?.song.id, song, query);
      assert.equal(hit.match.kind, 'title', query);
      assert.equal(hit.match.corrected, corrected, query);
    }
    assert.deepEqual(searchLyrics(db.db, 'before the thrown').slice(0, 2).map(hit => hit.song.id).sort(), ['above', 'paid']);
    // Exact words are never displaced by their sound-alikes.
    assert.equal(first(db, 'heart of worship').song.id, 'heart');
    assert.equal(first(db, 'there is none').song.id, 'none');
  } finally { db.close(); }
});

test('a remembered lyric line outranks a title that only scatters its words', () => {
  const db = soundAlikes();
  try {
    const hits = searchLyrics(db.db, 'holy holy holy lord god almighty');
    assert.equal(hits[0].song.id, 'holyholy');
    assert.equal(hits[0].match.sectionId, 'holyholy-0');
    assert.ok(hits.some(hit => hit.song.id === 'holylord'));
    // Short title searches still rank every title word first.
    assert.equal(first(db, 'lord god almighty').song.id, 'holylord');
  } finally { db.close(); }
});

test('catalogue suggestions choose sound-alike words from their neighbours', () => {
  const db = soundAlikes();
  try {
    assert.equal(suggestSongQuery(db.db, 'their is power'), 'there is power');
    assert.equal(suggestSongQuery(db.db, 'before the thrown'), 'before the throne');
    assert.equal(suggestSongQuery(db.db, 'it is well with my sole'), 'it is well with my soul');
    assert.equal(suggestSongQuery(db.db, 'i luv u lord'), 'i love you lord');
    assert.equal(suggestSongQuery(db.db, 'heart of worship'), null, 'real words stay when their neighbours agree');
  } finally { db.close(); }
});
