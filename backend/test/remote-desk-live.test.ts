import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { WebSocket } from 'ws';
import type { RemoteAction, RemoteChannel } from '../../shared/remote-control.js';
import type { CueSelection } from '../../shared/worship.js';
import type { StudioStatus } from '../../shared/production.js';
import type { Content } from '../src/schema.js';
import { REMOTE_AREAS } from '../../shared/remote-control.js';
import { presentationItem } from '../../frontend/src/lib/presentation-state.js';
import { acceptChannelProjection } from '../../frontend/src/lib/studio/program-cue-gate.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// What goes live on a channel, with everything real that has a say in it: the worship library and service, the
// relay with a signed-in window and a screen, Notes, and Lumen Listen with words that were "heard".
const directory = await testTempDir('lumen-remote-live-'); process.env.LUMEN_DATA_DIR = directory;
const { CONTENT_FILE } = await import('../src/paths.js');
const db = (await import('../src/db.js')).initDb();
const cookie = `lumen_session=${(await import('../src/auth.js')).login('admin', 'admin')!.sessionId}`;
const { ContentSchema } = await import('../src/schema.js');
const { attachWebSocket } = await import('../src/ws.js');
const { SharedListeningHub } = await import('../src/shared-listening.js');
const { createWorship } = await import('../src/worship.js');
const { createNotes } = await import('../src/notes.js');
const { initialProduction } = await import('../src/production-schema.js');
const { ProductionError } = await import('../src/production-store.js');
const { createRemoteDesk } = await import('../src/remote/desk.js');

const note = (id: string, title: string, body: string, notesSourceId?: string) => ({ id, type: 'notes', title, body, ...(notesSourceId && { notesSourceId }) });
const slide = (id: string, title: string, body = '', rest = {}) => ({ id, type: 'text', title, body, durationMs: 4000, ...rest });
const saved = { version: 2, updatedAt: 'now', settings: {}, music: {},
  channels: [['verses', 'scripture'], ['more-verses', 'scripture'], ['songs', 'lyrics'], ['notes', 'notes'], ['talk', 'presentation'], ['prayer', 'prayer'], ['speech', 'notes']].map(([id, kind]) => ({ id, name: id, kind, playlistId: id })),
  playlists: [
    { id: 'notes', name: 'notes', items: [note('old', 'First Sunday', 'Old words'), note('new', 'Second Sunday', 'One'), note('old-2', 'First Sunday', 'More old words', 'old'), note('new-2', 'Second Sunday', 'Two', 'new'), note('empty', 'Not ready', ' ')] },
    { id: 'talk', name: 'talk', groups: [{ id: 'part', name: 'Part one' }], items: [slide('head', 'Welcome', '', { type: 'section' }), slide('a', 'Good morning', 'Glad you’re here'), slide('b', '', 'Coffee after'), slide('middle', '', '', { type: 'section' }), slide('c', 'In a part', 'Words', { groupId: 'part' })] },
    { id: 'prayer', name: 'prayer', items: [slide('p1', 'Peace', 'In the world', { type: 'prayer', reference: 'John 14:27' }), slide('p2', 'Healing', 'For the sick', { type: 'prayer' })] },
    { id: 'speech', name: 'speech', items: [note('sermon', 'Sermon', 'Draft'), note('sermon-2', 'Sermon', 'Second', 'sermon')] },
  ] };
const save = (content: unknown) => fs.writeFile(CONTENT_FILE, JSON.stringify(content)); await save(saved);
let read: { text: string; content: Content } | undefined;
const content = async () => { const text = await fs.readFile(CONTENT_FILE, 'utf8'); return (read?.text === text ? read : read = { text, content: ContentSchema.parse(JSON.parse(text)) }).content; };

let producing = true, now = 5_000_000, words = '';
const relay = attachWebSocket(() => producing), shared = new SharedListeningHub(), worship = await createWorship(relay, shared), { library } = worship;
worship.listener.start = async () => {};
worship.listener.transcribe = async () => ({ text: words, elapsedMs: 1, recognition: { status: 'clear', reason: 'Fixture', avgLogprob: 0, noSpeechProbability: 0, rejectedSegments: 0, totalSegments: 1 } });
const notes = createNotes({ relay, shared, library, listener: worship.listener, otherListeningActive: worship.hasActiveListening });
worship.setExternalListeningGuard(notes.hasActive);
const app = express(); app.use(express.json()); app.use('/api', shared.router, worship.router, notes.router);
const server = createServer(app);
server.on('upgrade', (request, socket, head) => relay.wss.handleUpgrade(request, socket, head, ws => relay.wss.emit('connection', ws, request)));
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const host = `127.0.0.1:${(server.address() as AddressInfo).port}`, window = new WebSocket(`ws://${host}`, { headers: { Cookie: cookie } }), screen = new WebSocket(`ws://${host}?surface=output`);
const received = { window: [] as any[], screen: [] as any[] };
for (const [who, socket] of [['window', window], ['screen', screen]] as const) socket.on('message', bytes => {
  const message = JSON.parse(String(bytes));
  if (['state', 'mobile-channel-state'].includes(message.t)) received[who].push(message);
});
await Promise.all([once(window, 'open'), once(screen, 'open')]);

const state = initialProduction(), nothing = async () => { throw new Error('not asked'); };
const desk = createRemoteDesk({ production: { get: () => state, status: () => ({ state: 'running', levels: {}, sources: {}, recording: null }) as unknown as StudioStatus, subscribe: () => () => {}, take: nothing, takeChannel: nothing, audio: nothing },
  worship, relay, content, rest: () => null, onrest: () => () => {}, assertProduction: () => { if (!producing) throw new Error('paused'); }, clock: () => now });
desk.look({ phone: 'a', name: 'Phone a' }, { visible: true, areas: ['scripture'] }); await desk.available();
after(async () => {
  desk.close(); window.terminate(); screen.terminate(); for (const client of relay.wss.clients) client.terminate();
  notes.close(); shared.close(); worship.close(); server.closeAllConnections(); await new Promise<void>(resolve => relay.wss.close(() => resolve()));
  await new Promise<void>(resolve => server.close(() => resolve())); db.close();
  await fs.rm(directory, { recursive: true, force: true });
});

const until = async (what: () => unknown, why = 'it never happened') => { for (let i = 0; i < 600 && !what(); i++) await new Promise(resolve => setTimeout(resolve, 5)); assert(what(), why); };
const see = (id: string) => desk.sections().get(`channel:${id}`)!.d as RemoteChannel, key = (id: string) => see(id).live?.key;
const act = (action: RemoteAction, phone = 'a', allowed = () => {}) => desk.act({ phone, name: `Phone ${phone}`, areas: () => new Set(REMOTE_AREAS), check: allowed }, action, now++);
const ok = async (action: RemoteAction, phone?: string) => assert.deepEqual(await act(action, phone), { ok: true }, JSON.stringify(action));
const no = async (why: string, action: RemoteAction, phone?: string, allowed?: () => void) => {
  const done = await act(action, phone, allowed); assert.equal(done.ok ? 'ok' : done.why, why, JSON.stringify(action));
};
const step = (channel: string, by: 1 | -1, from: string): RemoteAction => ({ do: 'step', channel, by, from }), hide = (channel: string, hidden = true): RemoteAction => ({ do: 'hide', channel, hidden });
const verse = (number: number, chapter = 3, book = 43): CueSelection => ({ kind: 'scripture', versionId: 'KJV', book, chapter, verse: number });
const show = (channel: string, item: CueSelection | string): RemoteAction => ({ do: 'show', channel, item: typeof item === 'string' ? { kind: 'slide', id: item } : item });
async function api(url: string, body: unknown, method = 'POST') {
  const answer = await fetch(`http://${host}/api${url}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) }), value = await answer.json();
  assert.equal(answer.status, 200, JSON.stringify(value)); return value;
}
/** The person at the computer, through the desktop's own route. */
const operator = (channel: string, command: unknown) => api(`/worship/channels/${channel}/command`, { revision: library.workspace(channel).revision, command });
/** What a window sends when someone uses it. The desk has it once the relay does, or for a slide it doesn't know once it looked at the file. */
async function fromWindow(channel: string, payload: Record<string, unknown>) {
  const mark = Math.random(); window.send(JSON.stringify({ t: 'state', channel, payload: { channelId: channel, ...payload, mark } }));
  await until(() => relay.getChannelSnapshot!(channel)?.mark === mark); await desk.available();
}

test('Next, Next, Next all count, until someone else changes it', async () => {
  await ok(show('verses', verse(16))); const saw = key('verses')!; assert.equal(saw, 'KJV:43:3:16-16');
  assert.deepEqual(see('verses').live, { key: saw, title: 'John 3:16', reference: 'John 3:16 · KJV', text: library.workspace('verses').live!.text, selection: verse(16) });
  assert.deepEqual(await Promise.all([1, 2, 3].map(() => act(step('verses', 1, saw)))), [{ ok: true }, { ok: true }, { ok: true }], 'the phone saw verse 16 at every tap');
  assert.equal(key('verses'), 'KJV:43:3:19-19');
  await operator('verses', { type: 'step', direction: 1 }); assert.equal(key('verses'), 'KJV:43:3:20-20'); await no('changed', step('verses', 1, saw));
  await operator('verses', { type: 'step', direction: -1 }); assert.equal(key('verses'), 'KJV:43:3:19-19'); await no('changed', step('verses', 1, saw));
  assert.equal(key('verses'), 'KJV:43:3:19-19', 'back where they left it, but not by them');
  await ok(step('verses', 1, key('verses')!)); await ok(step('verses', -1, saw)); assert.equal(key('verses'), 'KJV:43:3:19-19');
  // Hiding says nothing about what they see: here they still see verse 19.
  await operator('verses', { type: 'step', direction: 1 }); await ok(hide('verses')); await no('changed', step('verses', 1, 'KJV:43:3:19-19'));
  await ok(step('verses', -1, 'KJV:43:3:20-20'));
  // Another phone's own last result is another phone's.
  await ok({ do: 'hold', area: 'scripture', take: true }, 'b'); await no('changed', step('verses', 1, saw), 'b'); await ok(step('verses', 1, 'KJV:43:3:19-19'), 'b');
  await ok({ do: 'hold', area: 'scripture', take: true }); await no('changed', step('verses', 1, saw));
  // Picking a verse is a clear instruction, whatever is live. After it, the person's old screen counts again.
  await ok(show('verses', verse(36))); await ok(step('verses', 1, saw)); assert.equal(key('verses'), 'KJV:43:4:1-1', 'into the next chapter');
  await ok(show('verses', { ...verse(1), endVerse: 3 } as CueSelection)); assert.deepEqual([key('verses'), see('verses').live!.title], ['KJV:43:3:1-3', 'John 3:1–3']);
});

test('hiding, showing again and sending again are about the same words', async () => {
  await ok(show('verses', verse(16))); const saw = key('verses')!, version = () => desk.sections().get('channel:verses')!.v;
  await ok(hide('verses')); assert.deepEqual([see('verses').hidden, key('verses')], [true, saw]); await ok(hide('verses')); assert.equal(see('verses').hidden, true);
  await ok(hide('verses', false)); assert.deepEqual([see('verses').hidden, key('verses')], [false, saw]);
  const shown = version(), { revision } = library.workspace('verses'); await ok(hide('verses', false));
  assert.equal(library.workspace('verses').revision, revision, 'nothing to do, so nothing plays again');
  await operator('verses', { type: 'theme', theme: { ...library.workspace('verses').theme, scale: 1.2 } });
  await (await fetch(`http://${host}/api/worship/channels/verses`)).json(); assert.equal(version(), shown, 'a new look and a new window are no news');
  await operator('verses', { type: 'take', selection: verse(16) }); assert.equal(version(), shown);
  await ok(hide('verses')); await ok(step('verses', 1, saw));
  assert.deepEqual([see('verses').hidden, key('verses')], [false, 'KJV:43:3:17-17'], 'Next shows the words again');
  // Nothing is live, so there is nothing to hide, and that is fine.
  await ok(hide('more-verses')); assert.deepEqual([see('more-verses').hidden, see('more-verses').live], [false, null]); await no('gone', step('more-verses', 1, ''));
  await no('gone', show('verses', verse(99))); await no('gone', show('verses', { ...verse(1), versionId: 'NONE' } as CueSelection));
  assert.equal(key('verses'), 'KJV:43:3:17-17');
  await ok(show('verses', verse(21, 22, 66))); await no('gone', step('verses', 1, 'KJV:66:22:21-21')); await ok(show('verses', verse(1, 1, 1)));
  await no('gone', step('verses', -1, 'KJV:1:1:1-1'));
});

test('a song goes from part to part, and stops where it ends or was changed', async () => {
  const song = library.saveSong({ title: 'Morning', sections: [{ id: 'one', label: 'Verse 1', text: 'First line\nSecond line' }, { id: 'two', label: 'Chorus', text: 'All sing' }] }), part = (sectionId: string, songId = song.id): CueSelection => ({ kind: 'lyrics', songId, sectionId });
  await ok(show('songs', part('one'))); assert.deepEqual([key('songs'), see('songs').live!.text], [`${song.id}:one`, 'First line\nSecond line']);
  await no('gone', step('songs', -1, `${song.id}:one`)); await ok(step('songs', 1, `${song.id}:one`)); await no('gone', step('songs', 1, `${song.id}:one`));
  assert.equal(key('songs'), `${song.id}:two`);
  for (const item of [part('three'), part('one', 'no-song'), verse(16)]) await no('gone', show('songs', item)); await no('gone', show('songs', 'a'));
  await no('gone', show('verses', part('one')));
  // The setlist, and every change of a song, make the phone ask again.
  const { list } = see('songs'); await operator('songs', { type: 'setlist', songIds: [song.id] });
  assert.deepEqual(see('songs').setlist, [{ id: song.id, title: 'Morning' }]); assert.notEqual(see('songs').list, list);
  const before = see('songs').list;
  library.saveSong({ ...song, title: 'Morning again', sections: [song.sections[0], { id: 'new', label: 'Chorus', text: 'All sing' }] });
  await until(() => see('songs').list !== before, 'the look a second hears of it'); assert.deepEqual(see('songs').setlist, [{ id: song.id, title: 'Morning again' }]);
  await no('gone', step('songs', 1, `${song.id}:two`)); assert.equal(see('songs').hidden, false); await ok(hide('songs'));
  assert.deepEqual([see('songs').hidden, key('songs')], [true, `${song.id}:two`], 'it can still be hidden');
  await ok(show('songs', part('new'))); await ok(step('songs', -1, key('songs')!)); assert.equal(key('songs'), `${song.id}:one`);
});

test('before anything was sent people see the first slide, so it is what phones see and can hide', async () => {
  // Windows say nothing until someone uses them, and the screens draw this from the moment Lumen starts.
  for (const { id, items } of saved.playlists.slice(0, 3)) {
    assert.equal(relay.getChannelSnapshot!(id), null); assert.equal(key(id), presentationItem(items as never)!.id, id);
  }
  assert.deepEqual(see('prayer').live, { key: 'p1', title: 'Peace', reference: 'John 14:27', text: 'In the world', slide: 'p1', place: { group: 'prayer', title: 'prayer', at: 1, of: 2 } });
  assert.deepEqual(see('notes').live, { key: 'old', title: 'First Sunday', reference: '', text: 'Old words', slide: 'old' }, 'a phone opens the newest note, not where this one is');
  const { decksOf } = await import('../src/remote/decks.js'), { shownSlide } = await import('../src/remote/live.js');
  const alone = decksOf(ContentSchema.parse({ ...saved, playlists: [{ ...saved.playlists[0], items: saved.playlists[0].items.filter(({ title }) => title === 'Second Sunday') }] })).get('notes')!;
  assert.deepEqual(shownSlide(alone, null).live!.place, { group: 'new', title: 'Second Sunday', at: 1, of: 2 }, 'with only one note both are the same');
  received.window.length = received.screen.length = 0; await ok(hide('prayer', false)); await ok(hide('prayer')); assert.deepEqual([see('prayer').hidden, key('prayer')], [true, 'p1']);
  const payload = { channelId: 'prayer', playlistId: 'prayer', index: 0, itemId: 'p1', mode: 'manual', playing: false, blanked: true, startedAt: null, elapsedMs: 0, durationMs: 4000, listeningManual: true };
  const got = () => [received.window, received.screen].map(messages => messages.filter(({ channel }) => channel === 'prayer')); await until(() => got().every(({ length }) => length > 1));
  for (const messages of got()) assert.deepEqual(messages, [{ t: 'state', channel: 'prayer', payload }, { t: 'mobile-channel-state', channel: 'prayer', payload }]);
  assert(acceptChannelProjection('prayer', undefined, got()[1][0].payload), 'or the screens would go on showing it');
  await ok(hide('prayer', false)); assert.deepEqual([see('prayer').hidden, key('prayer')], [false, 'p1']);
  await no('changed', step('talk', 1, '')); await no('gone', step('talk', -1, 'head')); await ok(step('talk', 1, 'head')); assert.equal(key('talk'), 'a', 'and the next one is the second');
});

test('whatever a window sends is read the way the screens draw it', async () => {
  const at = (group: string, title: string, position: number, of: number) => ({ group, title, at: position, of });
  await fromWindow('talk', { playlistId: 'talk', index: 1, itemId: 'a', mode: 'auto', playing: true, blanked: false, startedAt: 5, elapsedMs: 100, durationMs: 4000 });
  assert.deepEqual(see('talk').live, { key: 'a', title: 'Good morning', reference: '', text: 'Glad you’re here', slide: 'a', place: at('talk', 'talk', 1, 2) });
  await fromWindow('talk', { playlistId: 'talk', index: 2, blanked: true });
  assert.deepEqual([see('talk').hidden, see('talk').live], [true, { key: 'b', title: 'Slide 2', reference: '', text: 'Coffee after', slide: 'b', place: at('talk', 'talk', 2, 2) }], 'only a position');
  await fromWindow('talk', { playlistId: 'talk', index: 0, itemId: 'c' });
  assert.deepEqual([see('talk').hidden, see('talk').live!.key, see('talk').live!.place], [false, 'c', at('part', 'Part one', 1, 1)], 'the id wins over a position from an older list');
  await fromWindow('talk', { playlistId: 'talk', index: 1, itemId: 'deleted' }); assert.equal(see('talk').live, null); await no('gone', step('talk', 1, 'a'));
  await ok(hide('talk')); assert.equal(relay.getChannelSnapshot!('talk')!.blanked, undefined);
  await fromWindow('talk', { playlistId: 'another', index: 1 }); assert.equal(see('talk').live, null); await fromWindow('talk', { playlistId: null, index: 1 });
  assert.equal(key('talk'), 'a'); await fromWindow('talk', { index: 99 }); assert.equal(see('talk').live, null);
  await fromWindow('prayer', { playlistId: 'prayer', index: 0, itemId: 'p1' });
  assert.deepEqual([see('prayer').live!.title, see('prayer').live!.reference, see('prayer').live!.text], ['Peace', 'John 14:27', 'In the world']);
  // The list starts with a heading. A window that just opened is there, and Next goes to the first slide.
  await fromWindow('talk', { playlistId: 'talk', index: 0, itemId: 'head' });
  assert.deepEqual(see('talk').live, { key: 'head', title: 'Welcome', reference: '', text: '', slide: 'head' });
  await no('gone', step('talk', -1, 'head')); await ok(step('talk', 1, 'head')); assert.equal(key('talk'), 'a'); await no('gone', step('talk', -1, 'a'));
  await ok(step('talk', 1, 'head')); await ok(step('talk', 1, 'head')); assert.equal(key('talk'), 'c', 'over the heading in between');
  await no('gone', step('talk', 1, 'c')); await no('gone', show('talk', 'middle'));
  // Spoken words are in no list, so nothing comes after them.
  relay.publishListeningChannel!('talk', { cue: { id: 'spoken', body: 'Just said' } }); assert.equal(see('talk').live!.speech, true); await no('gone', step('talk', 1, 'spoken'));
});

test('windows and screens get what a timer would send, and hiding changes nothing else', async () => {
  const last = async (count: number) => {
    await until(() => received.screen.length >= count && received.window.length >= count);
    const messages = received.screen.slice(-count); assert.deepEqual(received.window.slice(-count), messages);
    received.window.length = received.screen.length = 0; return messages;
  };
  await fromWindow('talk', { playlistId: 'talk', index: 1, itemId: 'a' }); await until(() => received.screen.at(-1)?.payload.itemId === 'a');
  received.window.length = received.screen.length = 0;
  const payload = { channelId: 'talk', playlistId: 'talk', index: 2, itemId: 'b', mode: 'manual', playing: false, blanked: false, startedAt: null, elapsedMs: 0, durationMs: 4000, listeningManual: true };
  await ok(show('talk', 'b')); assert.deepEqual(await last(2), [{ t: 'state', channel: 'talk', payload }, { t: 'mobile-channel-state', channel: 'talk', payload }]);
  // An operator's own state, with whatever this version of the desktop puts in it.
  const theirs = { channelId: 'talk', playlistId: 'talk', index: 4, itemId: 'c', mode: 'auto', playing: true, blanked: false, startedAt: 812.5, elapsedMs: 1200, durationMs: 4000, later: { version: 9 } };
  await fromWindow('talk', theirs); received.window.length = received.screen.length = 0; const live = relay.getChannelSnapshot!('talk')!;
  await ok(hide('talk')); const hidden = { ...live, blanked: true, listeningManual: true };
  assert.deepEqual((await last(2)).map(message => [message.t, message.payload]), [['state', hidden], ['mobile-channel-state', hidden]]);
  await ok(hide('talk', false)); assert.deepEqual((await last(2)).map(message => message.payload), Array(2).fill({ ...hidden, blanked: false }));
  assert.deepEqual([key('talk'), see('talk').hidden], ['c', false]);
  await ok(hide('talk', false)); await ok(show('talk', 'a'));
  assert.deepEqual((await last(2)).map(message => message.payload.itemId), ['a', 'a'], 'and nothing for what was no change');
  await ok(show('verses', verse(16))); const [verses] = await last(1); assert.equal(verses.t, 'state');
  assert.equal(verses.payload.cue.title, 'John 3:16', 'Scripture and Lyrics come from the library');
  await no('gone', show('talk', 'nowhere')); producing = false; await no('paused', show('talk', 'b')); producing = true;
  await new Promise(resolve => setTimeout(resolve, 20)); assert.deepEqual(received.screen, []);
});

test('a tap that was long on its way never undoes what someone else did meanwhile', async () => {
  const visitor = { phone: 'a', name: 'Phone a', areas: () => new Set(REMOTE_AREAS), check() {} };
  const arrives = async (why: string, action: RemoteAction, at: number) => { const done = await desk.act(visitor, action, at); assert.equal(done.ok ? 'ok' : done.why, why, JSON.stringify(action)); };
  /** Tapped now, and here after `ms`, in the middle of which someone does something else. */
  const slow = async (why: string, action: RemoteAction, meanwhile: () => unknown = () => {}, ms = 2000) => { const at = now; now += ms / 2; await meanwhile(); now += ms / 2; await arrives(why, action, at); };
  const send = (number: number) => () => operator('verses', { type: 'take', selection: verse(number) }), blank = () => operator('verses', { type: 'blank', value: true });
  await ok(show('verses', verse(16))); await slow('ok', show('verses', verse(17))); assert.equal(key('verses'), 'KJV:43:3:17-17', 'nobody did anything');
  await slow('changed', show('verses', verse(18)), send(30)); assert.equal(key('verses'), 'KJV:43:3:30-30');
  await slow('changed', step('verses', 1, 'KJV:43:3:30-30'), async () => { await send(31)(); await send(30)(); }); assert.equal(key('verses'), 'KJV:43:3:30-30', 'they went back to it on purpose');
  await slow('ok', show('verses', verse(31)), send(31)); await slow('ok', show('verses', verse(18)), send(31)); assert.equal(key('verses'), 'KJV:43:3:18-18', 'sending the same again is no change');
  // At the same moment a pick is a clear instruction, whatever is live.
  await slow('ok', show('verses', verse(22)), send(21), 200); assert.equal(key('verses'), 'KJV:43:3:22-22');
  // Words that someone hid stay hidden, however fast the tap was. One that was made after it shows them again.
  await slow('changed', show('verses', verse(23)), blank, 200); assert.deepEqual([key('verses'), see('verses').hidden], ['KJV:43:3:22-22', true]);
  await ok(hide('verses', false)); await slow('changed', step('verses', 1, 'KJV:43:3:22-22'), blank, 200); assert.equal(see('verses').hidden, true);
  await slow('changed', hide('verses', false), async () => { await operator('verses', { type: 'blank', value: false }); await blank(); }, 200); assert.equal(see('verses').hidden, true);
  await slow('ok', step('verses', 1, 'KJV:43:3:22-22'), () => {}, 200); assert.deepEqual([key('verses'), see('verses').hidden], ['KJV:43:3:23-23', false]);
  // Whoever wants words gone gets that.
  await slow('ok', hide('verses'), send(24)); assert.deepEqual([key('verses'), see('verses').hidden], ['KJV:43:3:24-24', true]);
  // What became of their own earlier taps isn’t someone else’s, however late those came.
  const at = now; now += 2000; await arrives('ok', show('verses', verse(25)), at); await arrives('ok', hide('verses'), at + 1); await arrives('ok', show('verses', verse(26)), at + 2); await arrives('ok', step('verses', 1, 'KJV:43:3:25-25'), at + 3);
  assert.deepEqual([key('verses'), see('verses').hidden], ['KJV:43:3:27-27', false]);
  // The same on slides. The computer went on to another one while nothing was shown, and nobody asked for that one.
  const slideOf = (index: number, itemId: string) => () => fromWindow('talk', { playlistId: 'talk', index, itemId, blanked: true });
  await slideOf(1, 'a')(); await slow('changed', hide('talk', false), slideOf(2, 'b')); assert.deepEqual([key('talk'), see('talk').hidden], ['b', true]);
  await slow('changed', show('talk', 'c'), slideOf(1, 'a')); await slow('ok', show('talk', 'c'), slideOf(1, 'a'), 200); assert.deepEqual([key('talk'), see('talk').hidden], ['c', false]);
});

test('Notes stay within one note, newest first, and a new one is there at once', async () => {
  await ok(show('notes', 'new')); assert.deepEqual(see('notes').live!.place, { group: 'new', title: 'Second Sunday', at: 1, of: 2 });
  await ok(step('notes', 1, 'new')); assert.deepEqual([key('notes'), see('notes').live!.place!.at], ['new-2', 2]); await no('gone', step('notes', 1, 'new'));
  await no('gone', step('notes', 1, 'new-2')); await ok(step('notes', -1, 'new-2')); await no('gone', step('notes', -1, 'new'));
  await no('gone', show('notes', 'empty')); await no('gone', show('notes', 'a')); assert.equal(key('notes'), 'new');
  // Someone adds a slide and shows it from the computer. Half a file must not matter, nor a list that moved.
  const { list } = see('notes'), more = structuredClone(saved) as { playlists: { items: unknown[] }[] }; more.playlists[0].items.unshift(note('newest', 'Third Sunday', 'Fresh'));
  await fs.writeFile(CONTENT_FILE, JSON.stringify(more).slice(0, 900));
  await ok(step('notes', 1, 'new')); assert.equal(key('notes'), 'new-2'); assert.equal(see('notes').list, list);
  await save(more); await fromWindow('notes', { playlistId: 'notes', index: 0, itemId: 'newest' }); await until(() => key('notes') === 'newest');
  assert.notEqual(see('notes').list, list);
  await ok(show('notes', 'new')); await ok(step('notes', 1, 'new')); assert.equal(relay.getChannelSnapshot!('notes')!.index, 4, 'where the slide is now');
  await save(saved);
});

test('spoken words can be hidden and shown again, and only a person’s tap stops Auto publish', async () => {
  const mode = (channel: string) => shared.snapshot().session?.linkedChannels.find(link => link.channelId === channel)?.mode;
  const lease = await api('/worship/channels/verses/listening', { provider: 'local', mode: 'assisted', inputLabel: 'Desk' });
  const publish = (channel: string) => channel === 'speech' ? api('/notes/channels/speech/items/sermon/listening/link', { sessionId: lease.id, mode: 'automatic' })
    : api(`/worship/channels/${channel}/listening/link`, { sessionId: lease.id, mode: 'automatic' }, 'PATCH');
  let turn = 0;
  const say = async (text: string) => {
    words = text; const url = `http://${host}/api/worship/channels/verses/listening/audio?session=${lease.id}&sequence=${turn++}`;
    const answer = await fetch(url, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'audio/wav' }, body: Buffer.from('fixture') });
    assert.equal(answer.status, 200, await answer.text());
  };
  await publish('speech'); await say('Grace is a gift that nobody can earn'); const { live } = see('speech');
  assert.deepEqual({ ...live, key: '' }, { key: '', title: 'Sermon', reference: '', text: 'Grace is a gift that nobody can earn', speech: true });
  assert.match(live!.key, /^listen_/);
  // A tap that is refused is as if it never happened.
  await no('gone', step('speech', 1, live!.key)); await no('changed', step('speech', 1, 'sermon')); await no('gone', show('speech', 'nowhere'));
  await no('error', hide('speech'), 'a', () => { throw new ProductionError(403, 'This link was turned off.'); });
  await ok({ do: 'hold', area: 'notes', take: true }, 'b'); await no('held', hide('speech')); await no('held', show('speech', 'sermon'));
  await ok({ do: 'hold', area: 'notes', take: true }); assert.equal(mode('speech'), 'automatic'); assert.equal(see('speech').hidden, false);

  received.screen.length = received.window.length = 0; const spoken = relay.getChannelSnapshot!('speech')!; await ok(hide('speech'));
  await until(() => received.window.length && received.screen.length); await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(received.window, [{ t: 'state', channel: 'speech', payload: { ...spoken, blanked: true, listeningManual: true } }], 'exactly the same words, and no slide of a list');
  assert.deepEqual(received.screen, received.window);
  assert.deepEqual([see('speech').hidden, key('speech')], [true, live!.key]); assert.equal(mode('speech'), 'assisted');
  await say('More words that nobody should see now');
  assert.deepEqual([see('speech').hidden, key('speech')], [true, live!.key], 'hidden stays hidden while people speak');
  await ok(hide('speech', false)); assert.deepEqual([see('speech').hidden, see('speech').live], [false, live]);
  await publish('speech'); await say('A new sentence about hope for every morning'); assert.notEqual(key('speech'), live!.key);
  await no('changed', step('speech', 1, live!.key));
  await ok(show('speech', 'sermon')); assert.deepEqual([key('speech'), see('speech').live!.speech, mode('speech')], ['sermon', undefined, 'assisted']);
  await ok(step('speech', 1, 'sermon')); assert.equal(key('speech'), 'sermon-2');

  // The same for a channel that follows the reader.
  await ok(show('verses', verse(16))); await publish('verses'); assert.equal(mode('verses'), 'automatic'); await say('John chapter three verse eighteen');
  assert.equal(key('verses'), 'KJV:43:3:18-18');
  await no('changed', step('verses', 1, 'KJV:43:3:16-16')); await no('gone', show('verses', verse(99)));
  await no('late', step('verses', 1, 'KJV:43:3:18-18'), 'a', () => { now += 6000; }); assert.equal(mode('verses'), 'automatic');
  await ok(step('verses', 1, 'KJV:43:3:18-18')); assert.equal(mode('verses'), 'assisted'); assert(shared.snapshot().session, 'and listening goes on');
});

test('what is sent in the seconds while listening ends is on the screens at once', async () => {
  const id = '11111111-1111-4111-8111-111111111111', screens = () => (relay.getChannelSnapshot!('verses') as { cue?: { reference?: string } } | undefined)?.cue?.reference;
  const before = shared.snapshot().session; if (before) shared.end(before.id);
  await ok(show('verses', verse(16)));
  shared.reserve({ id, channelId: 'songs', source: 'lyrics', ownerId: 'u', provider: 'assemblyai', mode: 'assisted', startedAt: Date.now() }, () => {});
  shared.ready(id); shared.link(id, 'verses', 'scripture', 'automatic'); shared.stop(id); assert.equal(shared.snapshot().session?.state, 'finishing');
  try {
    await ok(step('verses', 1, 'KJV:43:3:16-16')); assert.deepEqual([key('verses'), screens()], ['KJV:43:3:17-17', library.cue(verse(17)).reference], 'a phone');
    await operator('verses', { type: 'take', selection: verse(18) }); assert.deepEqual([key('verses'), screens()], ['KJV:43:3:18-18', library.cue(verse(18)).reference], 'the computer');
  } finally { shared.end(id); }
});
