import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { RemoteAnswers, RemoteArea, RemoteQuestion } from '../../shared/remote-control.js';
import type { CueSelection } from '../../shared/worship.js';
import type { StudioStatus } from '../../shared/production.js';
import type { RemoteVisitor } from '../src/remote/types.js';
import { REMOTE_AREAS, REMOTE_LIMITS } from '../../shared/remote-control.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// What phones look for before they show it: verses, songs, notes and slides, from the real worship library.
process.env.LUMEN_DATA_DIR = await testTempDir('lumen-remote-questions-');
const { createRemoteDesk } = await import('../src/remote/desk.js');
const { ContentSchema } = await import('../src/schema.js');
const { ProductionError } = await import('../src/production-store.js');
const { initialProduction } = await import('../src/production-schema.js');
const { WorshipLibrary } = await import('../src/worship-library.js');
const { attachWebSocket } = await import('../src/ws.js');

const JOHN = 43, PSALMS = 19, words = ['For God so loved the world', 'Everyone who believes in him', 'God did not send his Son to condemn the world'];
const verses = (book: number, chapter: number, count: number, text = (verse: number) => `Line ${verse} of chapter ${chapter}`) => Array.from({ length: count }, (_, index) => ({ book, chapter, verse: index + 1, text: text(index + 1) }));
const note = (id: string, title: string, body: string, notesSourceId?: string) => ({ id, type: 'notes', title, body, ...(notesSourceId && { notesSourceId }) });
const text = (id: string, title: string, body = '', rest = {}) => ({ id, type: 'text', title, body, ...rest });
const content = ContentSchema.parse({ version: 2, updatedAt: 'now', settings: {}, music: {},
  channels: [['verses', 'scripture'], ['songs', 'lyrics'], ['notes', 'notes'], ['talk', 'presentation'], ['clock', 'timer'], ['long', 'announcement']].map(([id, kind]) => ({ id, name: `The ${id}`, kind, playlistId: id })),
  playlists: [
    { id: 'notes', name: 'x', items: [note('old', 'First Sunday', 'Grace for today'), note('new', '', 'Hope'), text('stray', 'Not a note'), note('new-2', '', 'Hope\nand more', 'new'), note('draft', 'Being written', ' '), note('lost', 'Its note is gone', 'Left over', 'deleted')] },
    { id: 'talk', name: 'x', groups: [{ id: 'part', name: 'Part one' }, { id: 'inside', name: 'Inside', parentId: 'part' }, { id: 'headings', name: 'Only headings' }],
      items: [text('head', 'Welcome', '', { type: 'section' }), text('a', 'Good morning', 'Glad you’re here'), text('b', 'Offering', 'Thank you', { groupId: 'inside' }), text('c', '', 'Coffee after'), text('d', 'Prayer', 'For the city', { type: 'prayer', reference: 'Jeremiah 29:7', groupId: 'part' }), text('only', 'A heading', '', { type: 'section', groupId: 'headings' }),
        text('e', 'Song', '', { type: 'lyrics', stanzas: [{ id: 's1', label: 'Verse', lines: 'First\nSecond' }, { id: 's2', label: 'Chorus', lines: 'Third' }] }), text('f', 'Picnic', 'Bring food', { type: 'announcement', subtitle: 'Sunday' })] },
    { id: 'long', name: 'x', items: Array.from({ length: 620 }, (_, index) => text(`s${index + 1}`, `Notice ${index + 1}`, 'Common words')) },
  ] });

function station(t: TestContext) {
  const library = new WorshipLibrary(':memory:'); let paused = false;
  library.importBible({ version: { id: 'KJV', name: 'King James Version', attribution: 'x' }, verses: [...verses(JOHN, 3, 3, verse => words[verse - 1]), ...verses(JOHN, 4, 14), ...verses(PSALMS, 118, 2), ...verses(PSALMS, 119, 176), ...verses(7, 1, 1), ...verses(65, 1, 2)] });
  library.importBible({ version: { id: 'ASV', name: 'American Standard Version', attribution: 'x' }, verses: [{ book: JOHN, chapter: 3, verse: 1, endVerse: 2, text: 'Two verses in one' }] });
  library.importBible({ version: { id: 'ALL', name: 'One verse of each book', attribution: 'x' }, verses: Array.from({ length: 66 }, (_, index) => verses(index + 1, 1, 1)[0]) });
  const relay = attachWebSocket(), nothing = async () => { throw new Error('not asked'); }, state = initialProduction();
  const desk = createRemoteDesk({ production: { get: () => state, status: () => ({ state: 'running', levels: {}, sources: {} }) as unknown as StudioStatus, subscribe: () => () => {}, take: nothing, takeChannel: nothing, audio: nothing },
    worship: { library, mobile: { workspace: id => library.workspace(id), versions: () => library.versions(), search: () => { throw new Error('not asked'); }, command: () => { throw new Error('not asked'); } } },
    relay, content: async () => content, rest: () => null, onrest: () => () => {}, assertProduction: () => { if (paused) throw new Error('paused'); } });
  t.after(() => { desk.close(); library.close(); });
  const ask = <K extends RemoteQuestion['ask']>(question: Extract<RemoteQuestion, { ask: K }>, phone = 'a', areas: readonly RemoteArea[] = REMOTE_AREAS, check = () => {}): Promise<RemoteAnswers[K]> =>
    desk.ask<K>({ phone, name: 'Someone', areas: () => new Set(areas), check } as RemoteVisitor, question);
  const search = (channel: string, text: string, phone?: string) => ask<'search'>({ ask: 'search', channel, text }, phone);
  return { library, desk, ask, search, pause: () => { paused = true; } };
}
/** Refused in words for the person, and nothing of what went wrong inside. */
const refuses = (asked: Promise<unknown>, status: number, message?: RegExp) => assert.rejects(asked, (error: InstanceType<typeof ProductionError>) => {
  assert(error instanceof ProductionError, String(error)); assert.equal(error.status, status, error.message); assert.match(error.message, message ?? /^[A-Z][^{}]+\.$/);
  return true;
});
const at = (book: number, chapter: number, verse: number, versionId = 'KJV'): CueSelection => ({ kind: 'scripture', versionId, book, chapter, verse });

test('a search for verses: a place, a range, words, and a name that could be two books', async t => {
  const { library, search, ask } = station(t), titles = async (query: string) => (await search('verses', query)).cues.map(cue => cue.title);
  assert.deepEqual(await search('verses', 'John 3:2'), { cues: [{ title: 'John 3:2', text: words[1], selection: at(JOHN, 3, 2) }], choices: [], songs: [], slides: [], more: false });
  assert.deepEqual(await titles('jn 3'), ['John 3:1', 'John 3:2', 'John 3:3']); assert.equal((await search('verses', 'psalm 119')).cues.length, 176);
  const range = await search('verses', 'john 3:2-3');
  assert.deepEqual(range.cues[0], { title: 'John 3:2–3', text: library.cue({ ...at(JOHN, 3, 2), endVerse: 3 } as CueSelection).text, selection: { ...at(JOHN, 3, 2), endVerse: 3 } });
  assert(words.slice(1).every(line => range.cues[0].text.includes(line))); assert.deepEqual(range.cues.slice(1).map(cue => cue.title), ['John 3:2', 'John 3:3']);
  assert.deepEqual(await titles('loved the world'), ['John 3:1']);
  assert.deepEqual(await search('verses', 'nowhere to be found'), { cues: [], choices: [], songs: [], slides: [], more: false });
  assert.deepEqual(await titles('  '), []);
  const many = await search('verses', 'line chapter'); assert.deepEqual([many.cues.length, many.more], [80, true], 'the first ones, and it says so');
  assert.equal((await search('verses', 'line 7 chapter')).more, false);
  // Which one did they mean? Picking one searches for its name.
  const unclear = await search('verses', 'ju 1'); assert.deepEqual([unclear.cues, unclear.more], [[], false]);
  assert.deepEqual(unclear.choices, [{ label: 'Judges 1', text: 'Judges 1' }, { label: 'Jude 1:1', text: 'Jude 1:1' }]);
  assert.deepEqual(await titles(unclear.choices[1].text), ['Jude 1:1']);
  const anything = await ask<'search'>({ ask: 'search', channel: 'verses', text: 'j 1', versionId: 'ALL' });
  assert.deepEqual([anything.choices.length, anything.more, anything.choices.some(({ text }) => text === 'John 1')], [8, true, true]);
  // In the channel's own version, unless the phone looks in another one.
  library.command('verses', 0, { type: 'version', versionId: 'ASV' });
  assert.deepEqual((await search('verses', 'john 3')).cues, [{ title: 'John 3:1–2', text: 'Two verses in one', selection: { ...at(JOHN, 3, 1, 'ASV'), endVerse: 2 } }]);
  assert.equal((await ask<'search'>({ ask: 'search', channel: 'verses', text: 'john 3', versionId: 'KJV' })).cues.length, 3);
  await refuses(ask<'search'>({ ask: 'search', channel: 'verses', text: 'john 3', versionId: 'NIV' }), 409, /version/);
});

test('a search costs what a short one costs, whatever arrives', async t => {
  const { library, search } = station(t), asked: string[] = []; const { searchSongs, searchScripture } = library;
  library.searchSongs = query => { asked.push(query!); return searchSongs.call(library, query); };
  library.searchScripture = (version, query) => { asked.push(query); return searchScripture.call(library, version, query); };
  await search('songs', 'one two three four five six seven eight nine ten'); await search('songs', 'don’t won\'t — it’s, a b c d e f');
  await search('verses', 'x'.repeat(5000)); await search('songs', ` ${'long '.repeat(3)}${'y'.repeat(200)}`); await search('verses', 'I'.concat(' John 3:1-2'));
  assert.deepEqual(asked, ['one two three four five six seven eight', 'don’t won\'t — it’s, a b c d e', 'x'.repeat(REMOTE_LIMITS.search), `long long long ${'y'.repeat(REMOTE_LIMITS.search - 16)}`, 'I John 3:1-2']);
  await search('talk', 'z'.repeat(100_000)); assert.equal(asked.length, 5);
});

test('someone who types on hears only about what they typed last, and others wait their turn', async t => {
  const { library, search } = station(t), ran: string[] = [], { searchSongs } = library;
  library.searchSongs = query => { ran.push(query!); return searchSongs.call(library, query); };
  library.saveSong({ title: 'Grace', sections: [{ id: 'one', label: 'Verse', text: 'Grace for all' }] }); let turns = 0;
  const turn = () => { turns++; if (ran.length < 3) setImmediate(turn); }; setImmediate(turn);
  const answers = await Promise.all([search('songs', 'g'), search('songs', 'gr'), search('songs', 'grace', 'b'), search('songs', 'gra'), search('songs', 'for all', 'c')]);
  assert.deepEqual(ran, ['grace', 'gra', 'for all'], 'one after the other, and the older ones never'); assert(turns >= 3, 'with room for everything else in between');
  assert.deepEqual(answers.map(answer => answer.songs.length), [0, 0, 1, 1, 1]);
  // The same question once more, because the phone's connection moved. It believes whichever answer comes first, so both have to be right.
  const twice = await Promise.all([search('songs', 'grace'), search('songs', 'grace')]);
  assert.deepEqual(twice.map(answer => answer.songs.length), [1, 1]); assert.equal(ran.length, 4, 'for one search');
  assert.deepEqual((await Promise.all([search('songs', 'grace'), search('songs', 'gra'), search('songs', 'grace')])).map(answer => answer.songs.length), [0, 0, 1], 'and not one from before the last');
  // One that fails is not in the way of the next.
  library.searchSongs = () => { throw new Error('secret words'); }; const log: unknown[] = [], consoleError = console.error;
  console.error = (...values) => { log.push(values); }; t.after(() => { console.error = consoleError; });
  const broken = search('songs', 'a'), next = search('verses', 'john 3', 'b'); await refuses(broken, 500, /^Something went wrong on the computer\. Try again\.$/);
  assert.equal((await next).cues.length, 3); assert.equal(log.length, 1);
});

test('phones that search without a pause leave as much time for everything else', async t => {
  const { library, search } = station(t), ran: { from: number; to: number }[] = []; let on = true; t.after(() => { on = false; });
  library.searchSongs = () => { const from = performance.now(); while (performance.now() < from + 20); ran.push({ from, to: performance.now() }); return []; };
  // Nothing else happens during a search. What the person at the computer does takes many small steps, and would wait for one search after each.
  const nonstop = async (phone: string) => { while (on) await search('songs', 'a', phone); }, phones = ['a', 'b', 'c'].map(nonstop);
  while (ran.length < 6) await new Promise(resolve => setImmediate(resolve));
  on = false; await Promise.all(phones);
  for (const [index, { from }] of ran.slice(1).entries()) { const before = ran[index], pause = from - before.to, took = before.to - before.from; assert(pause > took - 3, `${pause} ms after ${took} ms`); }
});

test('songs come with the line that fits best, not as loose parts', async t => {
  const { library, search, ask } = station(t), save = (title: string, ...parts: string[]) => library.saveSong({ title, sections: parts.map((text, index) => ({ id: `p${index}`, label: index ? '' : 'Verse 1', text })) });
  const morning = save('Morning has come', 'The night is over\nand the sun is up', 'Sing for the morning\nSing for the day'), river = save('River', 'Peace like a river\nflows through the valley', 'Morning by morning\nmercy I see');
  const hits = await search('songs', 'morning'); assert.deepEqual(hits.songs.map(song => song.id), [morning.id, river.id]);
  assert.deepEqual(hits.songs[0], { id: morning.id, title: 'Morning has come', line: 'The night is over' }); assert.match(hits.songs[1].line, /Morning by morning/);
  assert.equal(hits.more, false);
  const { songs: [found] } = await search('songs', 'mercy i see'); assert.deepEqual([found.id, found.title], [river.id, 'River']);
  assert.match(found.line, /mercy I see/); assert.doesNotMatch(found.line, /[<>\[\]]/, 'plain words, whatever marks the desktop draws');
  assert.deepEqual(await ask({ ask: 'song', channel: 'songs', song: river.id }), { id: river.id, title: 'River', sections: [{ id: 'p0', label: 'Verse 1', text: 'Peace like a river\nflows through the valley' }, { id: 'p1', label: 'Section 2', text: 'Morning by morning\nmercy I see' }] });
  const counted = library.saveSong({ ...river, sections: river.sections.map(section => ({ ...section, label: 'Section 7' })) });
  assert.deepEqual((await ask({ ask: 'song', channel: 'songs', song: river.id }) as { sections: { label: string }[] }).sections.map(({ label }) => label), counted.sections.map((_, i) => `Section ${i + 1}`), 'A part without a name goes by its place');
  await refuses(ask({ ask: 'song', channel: 'songs', song: 'gone' }), 404);
  for (let index = 0; index < 40; index++) save(`Harvest ${index}`, 'We bring the harvest'); const many = await search('songs', 'harvest');
  assert.deepEqual([many.songs.length, many.more], [30, true]);
});

test('a chapter is complete, with the ones beside it', async t => {
  const { ask } = station(t), chapter = (book: number, number: number, versionId = 'KJV') => ask<'chapter'>({ ask: 'chapter', channel: 'verses', versionId, book, chapter: number });
  const psalm = await chapter(PSALMS, 119); assert.equal(psalm.title, 'Psalms 119');
  assert.deepEqual(psalm.cues.map(cue => (cue.selection as { verse: number }).verse), Array.from({ length: 176 }, (_, index) => index + 1));
  assert.deepEqual(psalm.cues[175], { title: 'Psalms 119:176', text: 'Line 176 of chapter 119', selection: at(PSALMS, 119, 176) });
  assert.deepEqual([psalm.before, psalm.after], [{ book: PSALMS, chapter: 118 }, { book: JOHN, chapter: 3 }], 'also into another book');
  assert.equal((await chapter(7, 1)).before, null); assert.equal((await chapter(65, 1)).after, null);
  assert.deepEqual((await chapter(JOHN, 3, 'ASV')).cues, [{ title: 'John 3:1–2', text: 'Two verses in one', selection: { ...at(JOHN, 3, 1, 'ASV'), endVerse: 2 } }]);
  await refuses(chapter(JOHN, 5), 404, /chapter/); await refuses(chapter(JOHN, 3, 'NIV'), 409, /version/);
  assert.deepEqual(await ask({ ask: 'versions' }), [{ id: 'ALL', name: 'One verse of each book' }, { id: 'ASV', name: 'American Standard Version' }, { id: 'KJV', name: 'King James Version' }]);
});

test('what was shown before and what is pinned, as the computer has them', async t => {
  const { library, ask } = station(t), take = (channel: string, selection: CueSelection) => library.command(channel, library.workspace(channel).revision, { type: 'take', selection });
  assert.deepEqual(await ask({ ask: 'recent', channel: 'verses' }), []); for (let verse = 1; verse <= 12; verse++) take('verses', at(PSALMS, 119, verse));
  take('verses', { ...at(JOHN, 3, 1), endVerse: 3 } as CueSelection); take('verses', at(PSALMS, 119, 12));
  const recent = await ask<'recent'>({ ask: 'recent', channel: 'verses' });
  assert.deepEqual(recent.map(cue => cue.title), ['Psalms 119:12', 'John 3:1–3', ...[11, 10, 9, 8, 7, 6].map(verse => `Psalms 119:${verse}`)]);
  assert.deepEqual(recent[1], { title: 'John 3:1–3', text: library.cue(recent[1].selection).text, selection: { ...at(JOHN, 3, 1), endVerse: 3 } });
  const song = library.saveSong({ title: 'Grace', sections: [{ id: 'one', label: 'Verse', text: 'Grace for all' }, { id: 'two', label: 'Chorus', text: 'Sing' }] });
  for (const sectionId of ['one', 'two']) take('songs', { kind: 'lyrics', songId: song.id, sectionId });
  assert.deepEqual((await ask<'recent'>({ ask: 'recent', channel: 'songs' })).map(cue => cue.text), ['Sing', 'Grace for all']);
  library.saveSong({ ...song, sections: [song.sections[0]] });
  assert.deepEqual((await ask<'recent'>({ ask: 'recent', channel: 'songs' })).map(cue => cue.text), ['Grace for all'], 'a part that is gone isn’t offered');
  assert.deepEqual(await ask({ ask: 'pinned', channel: 'verses' }), []); library.pinScripture(at(JOHN, 3, 1)); library.pinScripture({ ...at(JOHN, 4, 13), endVerse: 14 });
  assert.deepEqual((await ask<'pinned'>({ ask: 'pinned', channel: 'verses' })).map(({ title, text, selection }) => [title, text, selection]), library.scripturePins().map(({ reference, text, selection }) => [reference, text, selection]));
});

test('notes are listed newest first without what isn’t published, and slides in the presentation’s own groups', async t => {
  const { ask } = station(t);
  const rows = async (channel: string, group: string) => {
    const { slides } = await ask<'slides'>({ ask: 'slides', channel, group });
    return slides.map(slide => [slide.id, slide.title, slide.text, ...(slide.heading ? ['heading'] : [])]);
  };
  assert.deepEqual(await ask({ ask: 'groups', channel: 'notes' }), [{ id: 'lost', title: 'Its note is gone', count: 1 }, { id: 'new', title: 'Untitled notes', count: 2 }, { id: 'old', title: 'First Sunday', count: 1 }]);
  assert.deepEqual(await ask({ ask: 'slides', channel: 'notes', group: 'new' }), { group: { id: 'new', title: 'Untitled notes', count: 2 }, slides: [{ id: 'new', title: 'Slide 1', text: 'Hope' }, { id: 'new-2', title: 'Slide 2', text: 'Hope\nand more' }], more: false });
  assert.deepEqual(await ask({ ask: 'groups', channel: 'talk' }), [{ id: 'talk', title: 'The talk', count: 4 }, { id: 'inside', title: 'Part one · Inside', count: 1 }, { id: 'part', title: 'Part one', count: 1 }], 'a group with only headings has nothing to show');
  assert.deepEqual(await rows('talk', 'talk'), [['head', 'Welcome', '', 'heading'], ['a', 'Good morning', 'Glad you’re here'], ['c', 'Slide 2', 'Coffee after'], ['e', 'Song', 'First\nSecond\n\nThird'], ['f', 'Picnic', 'Sunday\nBring food']]);
  assert.deepEqual(await rows('talk', 'part'), [['d', 'Prayer', 'For the city\nJeremiah 29:7']]);
  const long = await ask<'slides'>({ ask: 'slides', channel: 'long', group: 'long' });
  assert.deepEqual([long.group.count, long.slides.length, long.more], [620, 500, true]); await refuses(ask({ ask: 'slides', channel: 'notes', group: 'draft' }), 404);
  await refuses(ask({ ask: 'slides', channel: 'talk', group: 'headings' }), 404);
});

test('a search in notes and slides looks at every word on them', async t => {
  const { search } = station(t), ids = async (channel: string, query: string) => (await search(channel, query)).slides.map(slide => `${slide.group}/${slide.id}`);
  assert.deepEqual(await search('talk', 'GLAD morning'), { cues: [], choices: [], songs: [], slides: [{ id: 'a', title: 'Good morning', text: 'Glad you’re here', group: 'talk' }], more: false });
  assert.deepEqual(await ids('talk', 'jeremiah'), ['part/d']); assert.deepEqual(await ids('talk', 'welcome'), [], 'a heading can’t be shown');
  assert.deepEqual(await ids('talk', 'glad city'), []); assert.deepEqual(await ids('talk', 'third'), ['talk/e']);
  assert.deepEqual(await ids('talk', 'slide 2'), ['talk/c']);
  assert.deepEqual(await ids('notes', 'first sunday'), ['old/old'], 'by the name of the note'); assert.deepEqual(await ids('notes', 'hope'), ['new/new', 'new/new-2']);
  assert.deepEqual(await ids('notes', 'written'), []); assert.deepEqual(await ids('notes', ''), []);
  const common = await search('long', 'common'); assert.deepEqual([common.slides.length, common.more], [50, true]);
  assert.deepEqual(await ids('long', 'notice 617'), ['long/s617'], 'also far behind what a list holds');
});

test('every question needs its area and its kind of channel, and the link itself', async t => {
  const { ask, pause } = station(t), questions: [RemoteQuestion, RemoteArea][] = [
    [{ ask: 'versions' }, 'scripture'], [{ ask: 'search', channel: 'verses', text: 'john' }, 'scripture'], [{ ask: 'chapter', channel: 'verses', versionId: 'KJV', book: JOHN, chapter: 3 }, 'scripture'],
    [{ ask: 'recent', channel: 'verses' }, 'scripture'], [{ ask: 'pinned', channel: 'verses' }, 'scripture'],
    [{ ask: 'search', channel: 'songs', text: 'x' }, 'lyrics'], [{ ask: 'recent', channel: 'songs' }, 'lyrics'], [{ ask: 'groups', channel: 'notes' }, 'notes'],
    [{ ask: 'search', channel: 'notes', text: 'x' }, 'notes'], [{ ask: 'groups', channel: 'talk' }, 'slides'], [{ ask: 'slides', channel: 'long', group: 'long' }, 'slides'],
  ];
  for (const [question, area] of questions) {
    await ask(question as never, 'a', [area]); await refuses(ask(question as never, 'a', REMOTE_AREAS.filter(other => other !== area)), 403, /link/);
    await refuses(ask(question as never, 'a', [area], () => { throw new ProductionError(403, 'This link was turned off.'); }), 403, /turned off/);
  }
  for (const wrong of [
    { ask: 'chapter', channel: 'songs', versionId: 'KJV', book: JOHN, chapter: 3 }, { ask: 'pinned', channel: 'songs' }, { ask: 'song', channel: 'verses', song: 'a' }, { ask: 'groups', channel: 'verses' },
    { ask: 'slides', channel: 'songs', group: 'a' }, { ask: 'recent', channel: 'notes' }, { ask: 'groups', channel: 'clock' }, { ask: 'groups', channel: 'nowhere' },
  ]) await refuses(ask(wrong as never), 404);
  // Someone may go on reading while phones can't control anything.
  pause(); assert.equal((await ask<'groups'>({ ask: 'groups', channel: 'talk' })).length, 3);
});
