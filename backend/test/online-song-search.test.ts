import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthoringAssist } from '../src/authoring-assist.js';
import { similarity, recordingTitle, baseTitle, catalogueQuery } from '../src/catalogue-match.js';

const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const completion = (value: unknown) => response({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] });
let nextId = 100;
const track = (title: string, artist = 'Test writer', text = 'Test lyrics line\nAnother line') => ({ id: nextId++, trackName: title, artistName: artist, albumName: '', plainLyrics: text, instrumental: false });
const noAI = async () => '';
// A catalogue that, like LRCLIB, only matches whole, correctly spelled words.
function catalogue(titles: Record<string, ReturnType<typeof track>[]>, seen: URL[] = []) {
  return async (url: string | URL | Request) => {
    const parsed = new URL(String(url)); seen.push(parsed);
    const value = parsed.searchParams.get('track_name') ?? parsed.searchParams.get('q') ?? '';
    return response(titles[value.toLowerCase()] ?? []);
  };
}

test('a misspelled title is searched in the station library spelling, in parallel with the typed one', async () => {
  const seen: URL[] = [];
  let active = 0, most = 0;
  const lookup = catalogue({ 'amazing grace': [track('Amazing Grace', 'Chris Tomlin'), track('Amazing Grace (My Chains Are Gone)', 'Chris Tomlin'), track('Amazing Love')] }, seen);
  const service = new AuthoringAssist({ key: noAI, spell: query => query === 'amazng grase' ? 'amazing grace' : null, fetch: async url => {
    active++; most = Math.max(most, active); await new Promise(resolve => setTimeout(resolve, 5)); active--; return lookup(url);
  } });
  const songs = await service.search('amazng grase');
  assert.deepEqual(songs.map(song => song.title), ['Amazing Grace', 'Amazing Grace (My Chains Are Gone)']);
  assert.equal(seen.length, 2, 'a clear title match needs no further lookups');
  assert.equal(most, 2, 'typed and corrected titles are looked up together');
});

test('an AI title suggestion is verified with forgiving matching, so typos no longer hide it', async () => {
  for (const [query, title] of [['amazng grase', 'Amazing Grace'], ['waymaker', 'Way Maker'], ['10000 reasons', '10,000 Reasons (Bless the Lord)']]) {
    const service = new AuthoringAssist({ key: async () => 'synthetic-test-key', fetch: async url => String(url).includes('chat/completions')
      ? completion({ songs: [{ title: baseTitle(title), artist: '' }, { title: 'Unrelated Song', artist: '' }] })
      : catalogue({ [baseTitle(title).toLowerCase()]: [track(title)], 'unrelated song': [track('Unrelated Song')] })(url) });
    assert.deepEqual((await service.search(query)).map(song => song.title), [title], query);
  }
});

test('an unfinished last word is completed from the catalogue without AI or library help', async () => {
  const service = new AuthoringAssist({ key: noAI, fetch: catalogue({ 'goodness of': [track('Goodness Of Mercy'), track('Goodness Of God', 'Bethel Music')] }) });
  assert.deepEqual((await service.search('goodness of g')).map(song => song.title), ['Goodness Of God']);
});

test('words such as lyrics are not sent as title words, and unrelated titles stay out', async () => {
  const seen: URL[] = [];
  const service = new AuthoringAssist({ key: noAI, fetch: catalogue({ 'way maker': [track('Way Maker', 'Sinach'), track('Way Maker (Live)', 'Sinach'), track('Waiting Here For You')] }, seen) });
  assert.deepEqual((await service.search('Way Maker lyrics')).map(song => song.title), ['Way Maker']);
  assert.equal(seen[0].searchParams.get('track_name'), 'Way Maker');
  assert.equal(catalogueQuery('lyrics'), 'lyrics', 'a query that is only a noise word is kept');
});

test('one failed lookup does not hide results from the others; a full outage is still reported', async () => {
  const service = new AuthoringAssist({ key: noAI, spell: () => 'how great is our god', fetch: async url => {
    const name = new URL(String(url)).searchParams.get('track_name');
    return name === 'how great is our god' ? response([track('How Great Is Our God', 'Chris Tomlin')]) : response({}, 500);
  } });
  assert.deepEqual((await service.search('how grate is our god')).map(song => song.title), ['How Great Is Our God']);
  const down = new AuthoringAssist({ key: noAI, fetch: async () => response({}, 500) });
  await assert.rejects(down.search('how great is our god'), /unavailable/);
});

test('recording and title helpers recognise the same song and run-together words', () => {
  assert.equal(recordingTitle('Way Maker - Live'), 'Way Maker');
  assert.equal(recordingTitle('Number One (Live at Lagos)'), 'Number One');
  assert.equal(recordingTitle('Oceans (Where Feet May Fail)'), 'Oceans (Where Feet May Fail)');
  assert.equal(baseTitle('Oceans (Where Feet May Fail)'), 'Oceans');
  assert.equal(similarity('waymaker', 'Way Maker'), 1);
  assert.ok(similarity('amayzin grayce', 'Amazing Grace') >= 0.6);
  assert.ok(similarity('blessed assurance', 'Amazing Grace') < 0.4);
});
