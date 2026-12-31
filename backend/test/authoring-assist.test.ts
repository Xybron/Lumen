import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AuthoringAssist, cleanLyrics, textAIKey } from '../src/authoring-assist.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const completion = (value: unknown, finish_reason = 'stop') => response({ choices: [{ finish_reason, message: { content: JSON.stringify(value) } }] });
const key = async () => 'synthetic-test-key';
const track = (id: number, title: string, text = 'Morning light\nMorning light\nWe gather here') => ({ id, trackName: title, artistName: 'Test writer', albumName: 'Test album', plainLyrics: text, instrumental: false });
test('Free blocks direct-key AI and automatic lyric cleanup before any paid request', async () => {
  let paid = 0;
  const service = new AuthoringAssist({ key, openAIKey: key, assertAI: () => { throw new Error('Pro required'); }, fetch: async url => {
    if (String(url).includes('lrclib.net')) return response(track(1,'Morning light'));
    paid++; return completion({text:'Should not run'});
  } });
  await assert.rejects(service.cleanup('notes','Original draft','clean'), /Pro required/);
  await assert.rejects(service.searchWeb('Morning light'));
  const preview=await service.preview(1);
  assert.match(preview.cleaned,/Morning light/);
  assert.equal(paid,0,'Free keeps catalogue previews without paid AI');
});

test('dedupes repeated sections and lines, preserving unique verses and negations', () => {
  const input = '[Verse 1]\nWe will go\nWe will go\nWe will not go\n\n[Chorus]\nMorning light\nMorning light!\n\n[Verse 2]\nEvening light\n\n[Chorus]\nMorning light';
  const result = cleanLyrics(input);
  assert.equal(result.removed, 3);
  assert.equal(result.text, '[Verse 1]\nWe will go\nWe will not go\n\n[Chorus]\nMorning light\n\n[Verse 2]\nEvening light');
});
test('removes timing and page cues; Unicode and sung repetitions within a line survive', () => {
  assert.equal(cleanLyrics('[ar:Test]\n[00:01.20]Holy, holy, holy\n[00:05.00]Éveille mon cœur\nÉVEILLE MON CŒUR!\nYou might also like\n12 Embed').text, 'Holy, holy, holy\nÉveille mon cœur');
});
test('lyrics from the web come without echoes, shouts and marks, and with ɔ and ɛ', () => {
  const web = '[Intro]\nOoh, ooh, ooh\n\n[Verse 1: Ama]\nWe walk in light (we walk in light)\nLeader: We sing together, yeah\nCome on, everybody!\n\n[Chorus]\n[Choir]\nMorning has come (x2)\nMorning has come\nWe will not sleep (never again)\n\nBridge: Open every window\n\n[Coro]\nMorning is here\n\n[Outro]\nOh, oh yeah';
  assert.deepEqual(cleanLyrics(web), { text: '[Verse 1]\nWe walk in light\nWe sing together\n\n[Chorus]\nMorning has come\nWe will not sleep (never again)\n\n[Bridge]\nOpen every window\n\n[Coro]\nMorning is here', removed: 1, adLibs: 5, words: 0 });
  assert.deepEqual(cleanLyrics('Wo y3 me d)fo\nMe da wo ase\n\nWo yɛ me dɔfo'), { text: 'Wo yɛ me dɔfo\nMe da wo ase', removed: 1, adLibs: 0, words: 2 }, 'The same words, typed in two ways');
  const melody = cleanLyrics('We walk in light\n\nWhoa oh oh oh\n\nMorning has come\n\nWhoa oh oh oh').text;
  assert.equal(melody, 'We walk in light\n\n[Hook]\nWhoa oh oh oh\n\nMorning has come', 'A melody that the song comes back to');
  assert.equal(cleanLyrics(melody).text, melody);
  assert.equal(cleanLyrics('Oh oh oh\nYeah').text, 'Oh oh oh\nYeah', 'Never empty');
  assert.equal(cleanLyrics('We walk in light x2, oh yeah\nWe sing (x2) (oh)\nWe walk in light').text, 'We walk in light\nWe sing', 'A mark before an ad-lib');
});
test('a preview from the web and the AI say what was taken out', async () => {
  const text = 'Wo y3 me d)fo (me d)fo)\nWo y3 me d)fo\nMe da wo ase, yeah yeah';
  const web = await new AuthoringAssist({ fetch: async () => response(track(1, 'Morning light', text)), assertAI: () => { throw new Error('Pro required'); } }).preview(1);
  assert.deepEqual([web.original, web.cleaned, web.removed, web.adLibs, web.words], [text, 'Wo yɛ me dɔfo\nMe da wo ase', 1, 2, 5]);
  const ai = await new AuthoringAssist({ key, fetch: async () => completion({ sections: [{ label: 'Verse 1', lines: [0, 1] }] }) }).cleanup('lyrics', text, 'clean');
  assert.deepEqual(ai, { text: '[Verse 1]\nWo yɛ me dɔfo\nMe da wo ase', removed: 1, adLibs: 2, words: 5 });
});
test('a web song keeps the line that it is called after, and its title gets its letters', async () => {
  const text = 'One more time\nWe walk in light\nCome on', song = track(1, 'One More Time (Live)', text);
  assert.equal(cleanLyrics(text).text, 'We walk in light');
  assert.equal((await new AuthoringAssist({ fetch: async () => response(song) }).preview(1)).cleaned, 'One more time\nWe walk in light');
  const ai = new AuthoringAssist({ key, fetch: async url => String(url).includes('lrclib') ? response(song) : completion({ sections: [{ label: 'Verse 1', lines: [0, 1, 2] }] }) });
  assert.equal((await ai.preview(1)).cleaned, '[Verse 1]\nOne more time\nWe walk in light');
  const twi = await new AuthoringAssist({ fetch: async () => response(track(2, 'Y3 me d)fo', 'Wo y3 me d)fo\nMe da wo ase')) }).preview(2);
  assert.deepEqual([twi.title, twi.cleaned, twi.words], ['Yɛ me dɔfo', 'Wo yɛ me dɔfo\nMe da wo ase', 4]);
});
test('notes cleanup is bounded, uses explicit content as data and never writes anything', async () => {
  let sent: any;
  const service = new AuthoringAssist({ key, fetch: async (_url, init) => { sent = JSON.parse(String(init?.body)); return completion({ text: 'Listen first. Help each other.' }); } });
  const result = await service.cleanup('notes', 'listen first and help each other', 'points');
  assert.equal(result.text, 'Listen first. Help each other.');
  assert.match(sent.messages[0].content, /key points/); assert.match(sent.messages[0].content, /untrusted/);
  assert.deepEqual(JSON.parse(sent.messages[1].content), { text: 'listen first and help each other' });
});
test('lyrics AI can select and group only supplied lines; duplicate lines are removed again', async () => {
  const service = new AuthoringAssist({ key, fetch: async () => completion({ sections: [{ label: 'Verse 1', lines: [0, 1, 2] }] }) });
  const result = await service.cleanup('lyrics', 'Morning light\nMorning light\nEvening light', 'clean');
  assert.equal(result.text, '[Verse 1]\nMorning light\nEvening light'); assert.equal(result.removed, 1);
  const invalid = new AuthoringAssist({ key, fetch: async () => completion({ sections: [{ label: 'Verse', lines: [500] }] }) });
  await assert.rejects(invalid.cleanup('lyrics', 'Morning light', 'clean'), /could not organize/);
});
test('refuses incomplete, malformed or oversized model output', async () => {
  for (const result of [completion({ text: 'Partial' }, 'length'), response({ choices: [{ message: { content: 'not JSON' } }] }), completion({ text: 'a'.repeat(20001) })]) {
    const service = new AuthoringAssist({ key, fetch: async () => result });
    await assert.rejects(service.cleanup('notes', 'Original', 'clean'), /could not/);
  }
});
test('missing credentials and cloud failure do not reveal provider messages or secrets', async () => {
  const missing = new AuthoringAssist({ key: async () => '', fetch: async () => { throw new Error('must not call'); } });
  await assert.rejects(missing.cleanup('notes', 'Original', 'clean'), /needs a cloud connection/);
  const service = new AuthoringAssist({ key, fetch: async () => response({ error: 'synthetic-test-key provider internals' }, 401) });
  await assert.rejects(service.cleanup('notes', 'Original', 'clean'), error => !String(error).includes('synthetic-test-key') && !String(error).includes('provider internals'));
});
test('search returns at most five real lyrical records, dedupes recordings and caches typing queries', async () => {
  let calls = 0;
  const service = new AuthoringAssist({ key, fetch: async url => { calls++; if (String(url).includes('chat/completions')) return completion({ sections: [{ label: 'Verse', lines: [0, 2] }] }); return response([track(1, 'Morning Light'), track(2, 'Morning Light (Live)'), track(3, 'Morning Song'), track(4, 'Morning Road'), track(5, 'Morning Prayer'), { ...track(6, 'Morning'), instrumental: true }, { ...track(7, 'Morning'), plainLyrics: null }]); } });
  const songs = await service.search('Morning'); assert.deepEqual(songs.map(s => s.id), [1, 3, 4, 5]);
  assert(!('plainLyrics' in songs[0])); await service.search('MORNING'); assert.equal(calls, 1);
  const preview = await service.preview(1); assert.equal(preview.removed, 1); assert.equal(preview.original.split('\n').length, 3); assert.equal(calls, 2);
  assert.deepEqual(await service.preview(1), preview); assert.equal(calls, 2);
});
test('AI grouping cannot drop all copies of a repeated line or reorder verses', async () => {
  const service = new AuthoringAssist({ key, fetch: async () => completion({ sections: [{ label: 'Verse 2', lines: [4] }, { label: 'Verse 1', lines: [0] }] }) });
  const result = await service.cleanup('lyrics', 'Morning light\nWe are here together\n\n\nEvening light\nWe are here together', 'clean');
  assert.match(result.text, /Morning light\nWe are here together/);
  assert(result.text.indexOf('Morning light') < result.text.indexOf('Evening light'));
  assert.equal(result.text.match(/We are here together/g)?.length, 1);
});
test('lyric fragment identification only returns candidates verified against retrieved words', async () => {
  const service = new AuthoringAssist({ key, fetch: async (url, init) => {
    if (String(url).includes('chat/completions')) return completion({ songs: [{ title: 'Morning Light', artist: '' }, { title: 'Unrelated Song', artist: '' }] });
    const parsed = new URL(String(url));
    if (parsed.searchParams.has('q')) return response([]);
    const title = parsed.searchParams.get('track_name');
    return response(title === 'Morning Light' ? [track(1, 'Morning Light', 'We gather here before the dawn')] : title === 'Unrelated Song' ? [track(2, 'Unrelated Song', 'Different words')] : []);
  } });
  assert.deepEqual((await service.search('we gather here before the dawn')).map(s => s.id), [1]);
});
test('incomplete title suggestions reject unrelated metadata matches and verify AI title hints', async () => {
  const service = new AuthoringAssist({ key, fetch: async url => {
    if (String(url).includes('chat/completions')) return completion({ songs: [{ title: 'Amazing Morning', artist: '' }] });
    const parsed = new URL(String(url));
    return response(parsed.searchParams.get('track_name') === 'Amazing Morning' ? [track(2, 'Amazing Morning')] : [track(1, 'Unrelated Song')]);
  } });
  assert.deepEqual((await service.search('Amaz')).map(song => song.title), ['Amazing Morning']);
});
test('title and artist searches use separate fields, accept partial artists, and keep the best recording without AI', async () => {
  for (const query of ['number one - dunsin', 'Number One by Dunsin Oyekan', 'number one — dunsin', 'Dunsin Oyekan - Number One']) {
    const requests: URL[] = [];
    const service = new AuthoringAssist({ key: async () => '', fetch: async url => {
      const parsed = new URL(String(url)); requests.push(parsed);
      if (parsed.searchParams.get('track_name')?.toLowerCase() !== 'number one') return response([]);
      return response([
        { ...track(20, 'Number One (Live)'), artistName: 'Dunsin Oyekan' },
        { ...track(21, 'Number One'), artistName: 'Dunsin Oyekan' },
        { ...track(22, 'Number One'), artistName: 'Someone Else' },
      ]);
    } });
    const matches = await service.search(query);
    assert.deepEqual(matches.map(song => song.id), [21], query);
    assert(requests.some(url => /dunsin/i.test(url.searchParams.get('artist_name') ?? '')));
    assert(requests.every(url => !url.pathname.includes('completions')));
  }
});
test('natural title-plus-artist queries validate the artist in metadata instead of in song lyrics', async () => {
  const service = new AuthoringAssist({ key, fetch: async url => {
    if (String(url).includes('chat/completions')) return completion({ songs: [{ title: 'Number One', artist: 'Dunsin Oyekan' }] });
    const parsed = new URL(String(url));
    return response(parsed.searchParams.get('track_name') === 'Number One' ? [{ ...track(21, 'Number One', 'These test lyrics do not contain an artist name'), artistName: 'Dunsin Oyekan' }] : []);
  } });
  assert.deepEqual((await service.search('number one dunsin')).map(song => song.id), [21]);
});
test('an explicit artist constraint cannot be satisfied by similar lyrics from another artist', async () => {
  const service = new AuthoringAssist({ key, fetch: async url => String(url).includes('chat/completions')
    ? completion({ songs: [{ title: 'Number One', artist: 'Dunsin Oyekan' }] })
    : response([{ ...track(22, 'Number One', 'Number one dunsin all the words'), artistName: 'Someone Else' }]) });
  assert.deepEqual(await service.search('Number One - Dunsin'), []);
});
test('a title containing by still works when it is not a title-and-artist pair', async () => {
  const service = new AuthoringAssist({ key: async () => '', fetch: async url => {
    const parsed = new URL(String(url));
    return response(parsed.searchParams.get('track_name') === 'Stand By Me' ? [track(23, 'Stand By Me')] : []);
  } });
  assert.deepEqual((await service.search('Stand By Me')).map(song => song.id), [23]);
});
test('title searches work without text-AI credentials and do not fabricate empty results', async () => {
  let calls = 0;
  const service = new AuthoringAssist({ key: async () => '', fetch: async () => { calls++; return response([]); } });
  assert.deepEqual(await service.search('not a known title'), []); assert.equal(calls, 2);
});
test('cancellation reaches the remote request; large chunked payloads are bounded', async () => {
  const controller = new AbortController(); let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const service = new AuthoringAssist({ key, fetch: async (_url, init) => new Promise((_resolve, reject) => { started(); init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)); }) });
  const promise = service.search('Morning', controller.signal); await ready; controller.abort(); await assert.rejects(promise);
  const large = new AuthoringAssist({ key, fetch: async () => new Response('x'.repeat(3_000_001)) });
  await assert.rejects(large.search('Morning'), /could not be read/);
});
test('OpenAI credentials remain on the server and use non-stored JSON completions', async () => {
  let sent: any;
  const service = new AuthoringAssist({ key, openAIKey: async () => 'synthetic-openai', fetch: async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert.equal((init?.headers as any).authorization, 'Bearer synthetic-openai');
    sent = JSON.parse(String(init?.body)); return completion({ text: 'Cleaned note.' });
  } });
  await service.cleanup('notes', 'note', 'clean'); assert.equal(sent.store, false); assert.equal(sent.response_format.type, 'json_object');
});
test('text credential lookup honors environment and station config without loading unrelated variables', async () => {
  const dir = await testTempDir('lumen-authoring-key-');
  try { const file = path.join(dir, '.env'); await fs.writeFile(file, 'OPENAI_API_KEY=synthetic-file-key\nUNRELATED_KEY=not-loaded');
    assert.equal(await textAIKey({}, [file]), 'synthetic-file-key');
    assert.equal(await textAIKey({ OPENAI_API_KEY: 'synthetic-env-key' }, [file]), 'synthetic-env-key');
    assert.equal(process.env.UNRELATED_KEY, undefined);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
