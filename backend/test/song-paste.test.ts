import test from 'node:test';
import assert from 'node:assert/strict';
import { cutSongLines, formatSongLyrics, joinSongLines, splitSongLyrics } from '../../frontend/src/lib/worship/song-paste.js';

test('pasted headings, Windows newlines and whitespace-only separators produce lyric sections', () => {
  const text = '  [Verse 1]\r\n\r\nFirst line\r\nSecond line\r\n \t\r\nChorus:\r\nWe sing a chorus\r\n\r\n\r\nFinal line [together]';
  const blank = splitSongLyrics(text);
  assert.deepEqual(blank.map(s => [s.label, s.text]), [
    ['Verse 1', 'First line\nSecond line'], ['Chorus', 'We sing a chorus'], ['', 'Final line [together]'],
  ]);
  const lines = cutSongLines(blank);
  assert.deepEqual(lines.map(s => s.label), ['Verse 1', 'Verse 1', 'Chorus', '']);
  assert.equal(new Set(lines.map(s => s.id)).size, 4);
  assert.deepEqual(splitSongLyrics('[Bridge]\r\n  \n'), []);
});

test('section identity follows reordered headings, repeated choruses and edits in place', () => {
  const original = splitSongLyrics('[Refrain]\nSing\n\n[Tag]\nSing\n\nRepeat\n\nRepeat');
  const reordered = splitSongLyrics('[Tag]\nSing\n\n[Refrain]\nSing\n\nRepeat\n\nRepeat',original);
  assert.deepEqual(reordered.map(s => s.id), [original[1].id, original[0].id, original[2].id, original[3].id]);
  const edited = splitSongLyrics('[New name]\nSing\n\n[Refrain]\nSing louder\n\nRepeat\n\nRepeat',reordered);
  assert.deepEqual(edited.map(s => s.id), reordered.map(s => s.id));
  const inserted = splitSongLyrics('Intro music\n\n[New name]\nSing\n\n[Refrain]\nSing louder\n\nRepeat\n\nRepeat',edited);
  assert.deepEqual(inserted.slice(1).map(s => s.id), edited.map(s => s.id));
  assert.ok(!edited.some(s => s.id === inserted[0].id));
});

test('existing songs roundtrip with names, literal headings, internal blanks and stable IDs', () => {
  const original = [
    { id: 'verse', label: 'Verse 1', text: 'First line\nChorus\n[Sing together]\n\n  An indented line  \n\\A literal slash' },
    { id: 'response', label: 'Response [all] \\ repeated\nsoftly', text: 'Sing together\nSing again' },
    { id: 'repeat', label: 'Response [all] \\ repeated\nsoftly', text: 'Sing together\nSing again' },
    { id: 'unnamed', label: '', text: 'A quiet ending' },
  ];
  const formatted = formatSongLyrics(original);
  assert.deepEqual(splitSongLyrics(formatted, original), original);
  const edited = splitSongLyrics(formatted.replace('A quiet ending', 'A new ending'), original);
  assert.deepEqual(edited.slice(0, 3), original.slice(0, 3), 'Editing another section preserves literal lyrics');
  assert.deepEqual(edited[3], { ...original[3], text: 'A new ending' });
  const lines = cutSongLines(splitSongLyrics(formatted, original), original);
  assert.ok(lines.every(section => section.text.trim()), 'Internal blank lines cannot create empty sections');
  assert.deepEqual(lines.slice(0, 5).map(section => section.text), [
    'First line', 'Chorus', '[Sing together]', '  An indented line  ', '\\A literal slash',
  ]);
  assert.deepEqual(splitSongLyrics(formatted, original), original, 'Returning to Blank line restores the saved boundaries');
});

test('ordinary songs format as readable pasted lyrics and retain 80-character custom headings', () => {
  const original = [
    { id: 'one', label: 'Verse 1', text: 'First line\nSecond line' },
    { id: 'two', label: '', text: 'Final line' },
    { id: 'three', label: ']'.repeat(80), text: 'Together' },
  ];
  assert.ok(formatSongLyrics(original).startsWith('[Verse 1]\nFirst line\nSecond line\n\nFinal line\n\n'));
  assert.deepEqual(splitSongLyrics(formatSongLyrics(original), original), original);
});

/** What the station keeps of a song: its parts, trimmed. Then the song is opened again. */
type Section = ReturnType<typeof splitSongLyrics>[number];
const saved = (sections: Section[]) => sections.map(section => ({ ...section, text: section.text.trim() }));
const reopened = (sections: Section[]) => joinSongLines(sections)?.map(({ verse }) => verse);
const shown = (sections?: Section[]) => sections?.map(section => [section.label, section.text]);

test('a song saved line by line comes back as its verses', () => {
  const songs = {
    named: '[Verse 1]\nOne\nTwo\nThree\n\n[Chorus]\nSing\nSing\n\n[Verse 2]\nFour\nFive',
    unnamed: 'One\nTwo\n\nThree\n\nFour\nFive\nSix',
    'neighbours with one name': '[Chorus]\nSing\nLouder\n\n[Chorus]\nSing\nLouder\n\n[Chorus]\nAmen\n\n[Chorus]\nAmen',
    'the same line everywhere': 'Amen\n\nAmen\nAmen\n\nAmen',
    'lines that look like names': '[Verse 1]\n\\Chorus\n\\[Tag]\n\\\\ slash\n\nChorus:\nOne\nTwo',
  };
  for (const [name, text] of Object.entries(songs)) {
    const verses = splitSongLyrics(text), lines = saved(cutSongLines(verses, verses));
    assert.ok(lines.every(line => !line.text.includes('\n')) && new Set(lines.map(line => line.id)).size === lines.length, name);
    assert.ok(lines.every(line => /^[\w-]{1,80}$/.test(line.id)), 'The station, an export and an older Lumen take these ids');
    assert.deepEqual(reopened(lines), verses, `${name}: the same verses, also for what already points to them`);
    // Opened and saved without a change, or with a verse added at the end, no line is a different one.
    const again = splitSongLyrics(formatSongLyrics(reopened(lines)!), reopened(lines));
    assert.deepEqual(saved(cutSongLines(again, lines)), lines, name);
    const longer = splitSongLyrics(`${formatSongLyrics(verses)}\n\nA new line\nand another`, verses), more = saved(cutSongLines(longer, lines));
    assert.deepEqual(more.slice(0, lines.length), lines, name); assert.deepEqual(shown(reopened(more)), shown(longer), name);
  }
});

test('a name given to a single line stays with it, and does not cut its verse in two', () => {
  const verses = splitSongLyrics('[Verse 1]\nOne\nTwo\nThree\n\nFour\nFive'), lines = cutSongLines(verses, verses);
  lines[0].label = 'Opening'; lines[3].label = 'Soft';
  const joined = joinSongLines(lines)!;
  assert.deepEqual(joined.map(({ verse }) => verse), verses); assert.deepEqual(joined.map(({ lines }) => lines), [lines.slice(0, 3), lines.slice(3)]);
});

test('songs that Lumen 1.1.35 and older saved line by line are put together by their names', () => {
  const old = (...lines: [string, string][]) => lines.map(([label, text], i) => ({ id: `old${i}`, label, text }));
  const song = old(['Verse 1', 'One'], ['Verse 1', 'Two'], ['Chorus', 'Sing'], ['Chorus', 'Louder'], ['Verse 1', 'One'], ['', 'Amen']);
  assert.deepEqual(reopened(song), [{ id: 'old0', label: 'Verse 1', text: 'One\nTwo' }, { id: 'old2', label: 'Chorus', text: 'Sing\nLouder' },
    { id: 'old4', label: 'Verse 1', text: 'One' }, { id: 'old5', label: '', text: 'Amen' }]);
  const verses = splitSongLyrics(formatSongLyrics(reopened(song)!), reopened(song));
  assert.deepEqual(cutSongLines(verses, song), song, 'Opening and saving leaves every line as it is');
  const longer = splitSongLyrics(formatSongLyrics(verses).replace('Two', 'Two\nand a half'), verses), lines = cutSongLines(longer, song);
  assert.deepEqual(lines.filter(line => line.text !== 'and a half'), song, 'A new line leaves the others as they are'); assert.deepEqual(shown(reopened(lines)), shown(longer));
  // Without names nothing says which lines belong together, and songs with whole verses are left alone.
  assert.equal(joinSongLines(old(['', 'One'], ['', 'Two'])), undefined);
  assert.equal(joinSongLines(old(['Verse 1', 'One'], ['Chorus', 'Sing'], ['Verse 2', 'Two'])), undefined);
  assert.equal(joinSongLines(old(['Chorus', 'Sing\nLouder'], ['Chorus', 'Amen'], ['Chorus', 'Amen'])), undefined);
  assert.equal(joinSongLines([]), undefined);
});

test('whatever is changed in a song that goes line by line, its verses come back as they were written', () => {
  let seed = 7; const pick = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const words = ['Amen', 'Sing', 'Louder', 'One', 'Two', 'Chorus', ' indented', '[Tag]'], names = ['', '', 'Verse 1', 'Chorus'];
  const verse = () => ({ id: '', label: names[pick(4)], text: Array.from({ length: 1 + pick(4) }, () => words[pick(8)]).join('\n') });
  for (let song = 0; song < 400; song++) {
    let text = formatSongLyrics(Array.from({ length: 1 + pick(5) }, verse)), verses = splitSongLyrics(text), lines = cutSongLines(verses, verses);
    for (let change = 0; change < 6; change++) {
      const rows = text.split('\n'), at = pick(rows.length);
      // A line or a blank line comes in, goes, moves or changes.
      if (pick(4) === 0) rows.splice(at, 0, ['', words[pick(5)]][pick(2)]); else if (pick(3) === 0) rows.splice(at, 1); else if (pick(2)) rows.splice(pick(rows.length), 0, ...rows.splice(at, 1)); else rows[at] = words[pick(5)];
      text = rows.join('\n'); verses = splitSongLyrics(text, verses); lines = cutSongLines(verses, lines);
      const ids = lines.map(line => line.id); assert.ok(ids.every(Boolean) && new Set(ids).size === ids.length, text);
      // Spaces around a line go when a song is saved. A song of single lines is the same either way.
      const written = verses.map(({ label, text }) => [label, text.split('\n').map(line => line.trim()).filter(Boolean).join('\n')]).filter(([, text]) => text);
      assert.deepEqual(shown(reopened(saved(lines)) ?? saved(lines)), written, text);
      assert.deepEqual(cutSongLines(verses, lines), lines, 'Nothing changes by itself');
    }
  }
});
