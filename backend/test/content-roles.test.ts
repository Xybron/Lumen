import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { testTempDir } from '../../scripts/test-temp.mjs';

const directory = await testTempDir('lumen-content-roles-');
process.env.LUMEN_DATA_DIR = directory; delete process.env.LUMEN_DISTRIBUTION; delete process.env.HOST;
const { initDb, getDb } = await import('../src/db.js');
const { createUser, login, setGrant } = await import('../src/auth.js');
const { router } = await import('../src/routes.js');
const { defaultTimerConfig } = await import('../../shared/timers.js');
const contentFile = path.join(directory, 'content.json');

// Written without channel sources, destinations or slide defaults, as an older
// version or another tool may leave it. Filled-in values are not edits.
const slide = (id: string) => ({ id, type: 'text', title: id });
const stored = { version: 2, updatedAt: '2026-01-01T00:00:00.000Z', settings: {}, music: {},
  playlists: [{ id: 'p-word', name: 'Word', items: [slide('w1'), slide('w2')] }, { id: 'p-youth', name: 'Youth', items: [slide('y1')] }, { id: 'p-loose', name: 'Loose', items: [] }],
  channels: [{ id: 'word', name: 'Word', kind: 'presentation', playlistId: 'p-word' }, { id: 'youth', name: 'Youth', kind: 'presentation', playlistId: 'p-youth' }] };
type Doc = Record<string, any>;

test('roles decide who may change station content and add media', async t => {
  initDb();
  const person = (name: string, grants: Array<[string, string]>) => {
    const user = createUser(name, name, 'test-password')!; for (const [channel, role] of grants) setGrant(user.id, channel, role);
    return `lumen_session=${login(name, 'test-password')!.sessionId}`;
  };
  const viewer = person('viewer', [['*', 'viewer']]), none = person('none', []), author = person('author', [['*', 'viewer'], ['word', 'author']]), all = person('all', [['*', 'author']]);
  const admin = `lumen_session=${login('admin', 'admin')!.sessionId}`;
  const app = express(); app.use(express.json()); app.use('/api', router);
  app.use((_error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(500).json({ error: 'failed' }); });
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); getDb().close(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const reset = () => fs.writeFile(contentFile, JSON.stringify(stored));
  const read = async (): Promise<Doc> => (await fetch(`${base}/content`)).json();
  const save = async (cookie: string, edit: (doc: Doc) => void, version = true) => {
    const doc = await read(); edit(doc);
    return fetch(`${base}/content`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json', ...(version ? { 'X-Lumen-Content-Version': doc.updatedAt } : {}) }, body: JSON.stringify(doc) });
  };
  const channel = (doc: Doc, id: string) => doc.channels.find((item: Doc) => item.id === id), playlist = (doc: Doc, id: string) => doc.playlists.find((item: Doc) => item.id === id);
  const shared: Array<[string, (doc: Doc) => void]> = [
    ['settings', doc => { doc.settings.transitionMs = 1; }],
    ['music', doc => { doc.music.volume = 0; }],
    ['destinations', doc => { doc.destinations = [{ id: 'd', kind: 'stream', label: 'Elsewhere' }]; }],
    ['sources', doc => { doc.sources.pop(); }],
    ['routes', doc => { doc.routes = [{ id: 'r', sourceId: 'src_word', destinationId: 'dst_main' }]; }],
    ['program', doc => { doc.program.programSourceId = 'src_word'; }],
    ['another channel', doc => { channel(doc, 'youth').name = 'Taken'; }],
    ['another channel’s slides', doc => { playlist(doc, 'p-youth').items = []; }],
    ['a playlist without a channel', doc => { playlist(doc, 'p-loose').name = 'Taken'; }],
    ['removing a channel', doc => { doc.channels.pop(); }],
    ['removing their own channel', doc => { doc.channels.shift(); }],
    ['removing another playlist', doc => { doc.playlists.splice(1, 1); }],
    ['adding a channel', doc => { doc.playlists.push({ id: 'p-new', name: 'New', items: [] }); doc.channels.push({ id: 'new', name: 'New', kind: 'presentation', playlistId: 'p-new' }); }],
    ['using another channel’s slides', doc => { channel(doc, 'word').playlistId = 'p-youth'; }],
    ['changing the kind of channel', doc => { channel(doc, 'word').kind = 'prayer'; }],
    ['a second copy of another channel', doc => { doc.channels.splice(1, 0, { ...channel(doc, 'youth'), name: 'Copy' }); }],
    ['a second copy of another playlist', doc => { doc.playlists.splice(1, 0, { ...playlist(doc, 'p-youth'), items: [] }); }],
    ['moving another channel', doc => { doc.channels.reverse(); }],
  ];

  await t.test('viewers cannot save, even without changing anything', async () => {
    await reset();
    for (const cookie of [viewer, none]) for (const edit of [() => {}, (doc: Doc) => { playlist(doc, 'p-word').items = []; }]) assert.equal((await save(cookie, edit)).status, 403);
    assert.deepEqual(JSON.parse(await fs.readFile(contentFile, 'utf8')), stored);
  });

  await t.test('a channel author edits that channel and its slides only', async () => {
    await reset();
    const allowed: Array<[string, (doc: Doc) => void]> = [
      ['nothing', () => {}],
      ['slides', doc => { const list = playlist(doc, 'p-word'); list.items.reverse(); list.items.push(slide('w3')); list.items[0].title = 'Edited'; list.groups = [{ id: 'g', name: 'Group' }]; }],
      ['name and graphics', doc => { channel(doc, 'word').name = 'Sunday'; playlist(doc, 'p-word').name = 'Sunday'; channel(doc, 'word').defaultMode = 'manual'; }],
    ];
    for (const [name, edit] of allowed) { const response = await save(author, edit); assert.equal(response.status, 200, `${name}: ${await response.text()}`); }
    const saved = await read(); assert.equal(channel(saved, 'word').name, 'Sunday'); assert.equal(playlist(saved, 'p-word').items.length, 3);
    for (const [name, edit] of shared) for (const version of [true, false]) {
      const before = await fs.readFile(contentFile, 'utf8');
      assert.equal((await save(author, edit, version)).status, 403, name);
      assert.equal(await fs.readFile(contentFile, 'utf8'), before, name);
    }
  });

  await t.test('people with access to all channels see no change', async () => {
    for (const cookie of [all, admin]) for (const [name, edit] of shared) { await reset(); const response = await save(cookie, edit); assert.equal(response.status, 200, `${name}: ${await response.text()}`); }
  });

  await t.test('only someone with access to Studio lets a timer change Program or a screen by itself', async () => {
    const keeper = person('keeper', [['*', 'viewer'], ['clock', 'author']]), timer = { ...defaultTimerConfig(), actions: [{ id: 'a', type: 'scene', sceneId: 'next' }] };
    await fs.writeFile(contentFile, JSON.stringify({ ...stored, playlists: [...stored.playlists, { id: 'p-clock', name: 'Clock', items: [] }], channels: [...stored.channels, { id: 'clock', name: 'Clock', kind: 'timer', playlistId: 'p-clock', timer }] }));
    const set = (cookie: string, change: Doc) => save(cookie, doc => { Object.assign(channel(doc, 'clock').timer, change); }), on = { after: { enabled: true, when: 'always', outputs: { a: 'stage' } } };
    assert.equal((await set(keeper, { durationMs: 5000 })).status, 200);
    for (const change of [on, { actionsEnabled: true }, { after: { enabled: true } }]) assert.equal((await set(keeper, change)).status, 403, JSON.stringify(change));
    assert.equal((await set(all, on)).status, 200); assert.equal((await set(keeper, { durationMs: 6000 })).status, 403, 'and afterwards that timer is theirs');
    const saved = channel(await read(), 'clock').timer; assert.equal(saved.after.enabled, true); assert.equal(saved.actionsEnabled, false); assert.equal(saved.durationMs, 5000);
  });

  await t.test('an unreadable station file answers with an error and keeps the station running', async () => {
    await fs.writeFile(contentFile, '{');
    const response = await fetch(`${base}/content`, { method: 'PUT', headers: { Cookie: admin, 'Content-Type': 'application/json' }, body: JSON.stringify(stored) });
    assert.equal(response.status, 500); assert.equal(await fs.readFile(contentFile, 'utf8'), '{');
    await reset(); assert.equal((await fetch(`${base}/content`)).status, 200);
  });

  await t.test('uploads need an author role and a playable file', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
    const upload = (cookie: string, kind: string, name: string, bytes: Buffer = png) => { const form = new FormData(); form.append('file', new Blob([new Uint8Array(bytes)]), name); return fetch(`${base}/media/${kind}`, { method: 'POST', headers: { Cookie: cookie }, body: form }); };
    for (const cookie of [viewer, none]) assert.equal((await upload(cookie, 'backgrounds', 'photo.png')).status, 403);
    assert.equal((await upload('', 'backgrounds', 'photo.png')).status, 401);
    assert.equal((await upload(author, 'music', 'song.mp3')).status, 403); assert.equal((await upload(author, 'thumbnails', 'photo.png')).status, 403);
    assert.equal((await upload(admin, 'incoming', 'photo.png')).status, 400);
    for (const [kind, name] of [['backgrounds', 'x.html'], ['backgrounds', 'x.svg'], ['backgrounds', 'x.png.htm'], ['backgrounds', 'x'], ['music', 'x.html'], ['thumbnails', 'x.svg']]) {
      const response = await upload(admin, kind, name, Buffer.alloc(300_000, 'a')); assert.equal(response.status, 415, name); assert.match((await response.json()).error, /^Choose /);
    }
    const files = async (kind: string) => (await fs.readdir(path.join(directory, 'media', kind)).catch(() => [])) as string[];
    assert.deepEqual([...await files('backgrounds'), ...await files('music')], [], 'nothing refused is written');
    for (const [cookie, kind, name] of [[author, 'backgrounds', 'Photo 1.PNG'], [all, 'backgrounds', 'photo.png'], [admin, 'music', 'song.mp3'], [admin, 'music', 'song.opus']]) assert.equal((await upload(cookie, kind, name)).status, 200, name);
    assert.equal((await files('backgrounds')).length, 2);
  });
});
