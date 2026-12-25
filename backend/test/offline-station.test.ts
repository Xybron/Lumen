import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('a station boots offline, authenticates locally, saves content and notes, and blocks only cloud work', async t => {
  const directory = await testTempDir('lumen-offline-station-');
  const keys = ['LUMEN_DATA_DIR', 'LUMEN_VPS_URL', 'LUMEN_MEDIA_CTRL', 'LUMEN_TEAM_LOCAL_TEST', 'LUMEN_MOBILE_ORIGIN', 'LUMEN_MOBILE_PORT', 'LUMEN_MOBILE_HOST', 'LUMEN_MOBILE_TLS_KEY', 'LUMEN_MOBILE_TLS_CERT'] as const;
  const old = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.LUMEN_DATA_DIR = directory;
  const { startLumenServer } = await import('../src/server.js');
  const reserve = net.createServer();
  await new Promise<void>(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = (reserve.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => reserve.close(() => resolve()));
  let probes = 0;
  const station = await startLumenServer({ port, host: '127.0.0.1', development: false,
    connectivity: { fetch: async () => { probes++; throw new Error('No internet in test'); } },
  });
  t.after(async () => {
    await station.close();
    (await import('../src/db.js')).getDb().close();
    for (const key of keys) { if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key]; }
    await fs.rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const request = (route: string, method = 'GET', body?: unknown) => fetch(`${base}${route}`, {
    method, headers: { cookie, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert.equal((await (await request('/api/connectivity/check', 'POST')).json()).state, 'offline');
  assert.equal(probes, 2);
  assert.equal((await request('/api/auth/me')).status, 200);
  const fixture = await (await request('/api/content')).json();
  const notesChannel = fixture.channels.find((channel: { kind: string }) => channel.kind === 'notes');
  const scriptureChannel = fixture.channels.find((channel: { kind: string }) => channel.kind === 'scripture')
    ?? { id: 'scripture', name: 'Scripture', kind: 'scripture', playlistId: 'p_scripture', defaultMode: 'manual' };
  assert.ok(notesChannel);
  if (!fixture.channels.includes(scriptureChannel)) {
    fixture.channels.push(scriptureChannel);
    fixture.playlists.push({ id: scriptureChannel.playlistId, name: 'Scripture', items: [] });
  }
  fixture.playlists.find((playlist: { id: string }) => playlist.id === notesChannel.playlistId).items = [
    { id: 'note', type: 'notes', title: 'Offline service', body: 'Ready without internet', layout: 'statement' },
  ];
  const saved = await request('/api/content', 'PUT', fixture);
  assert.equal(saved.status, 200, await saved.text());
  const content = await (await request('/api/content')).json();
  assert.equal(content.playlists.find((p: { id: string }) => p.id === notesChannel.playlistId).items[0].body, 'Ready without internet');
  const notesPath = `/api/notes/channels/${notesChannel.id}/items/note`;
  const note = await (await request(notesPath)).json();
  const updated = await request(notesPath, 'PUT', { revision: note.revision, draft: { ...note.draft, body: 'Saved while offline' } });
  assert.equal(updated.status, 200, await updated.text());
  assert.equal((await (await request(notesPath)).json()).draft.body, 'Saved while offline');
  assert.equal((await request('/api/worship/versions/import', 'POST', { version: { id: 'OFFLINE', name: 'Offline test', attribution: 'Test fixture' }, verses: [{ book: 43, chapter: 3, verse: 16, text: 'Local scripture stays available.' }] })).status, 200);
  assert.equal((await request('/api/worship/scripture?version=OFFLINE&q=John%203%3A16')).status, 200);
  assert.equal((await request('/api/worship/songs')).status, 200);
  const songResponse = await request('/api/worship/songs', 'POST', { title: 'Offline song', sections: [{ id: 'verse', label: 'Verse', text: 'Original test lyrics saved locally' }] });
  assert.equal(songResponse.status, 201);
  const song = await songResponse.json();
  assert.equal((await (await request(`/api/worship/songs/${song.id}`)).json()).sections[0].text, 'Original test lyrics saved locally');
  assert.equal((await request('/api/studio')).status, 200);
  assert.equal((await request('/api/worship/listening/status')).status, 200);
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  await fs.writeFile(path.join(directory, 'media/backgrounds/offline.png'), image);
  const media = await fetch(`${base}/media/backgrounds/offline.png`);
  assert.equal(media.status, 200); assert.deepEqual(Buffer.from(await media.arrayBuffer()), image);
  for (const [route, method, body] of [
    ['/api/worship/online-songs?q=hope', 'GET'], ['/api/worship/web-songs?q=hope', 'GET'],
    ['/api/worship/cleanup', 'POST', { kind: 'notes', text: 'Keep my original' }],
    ['/api/worship/song-link', 'POST', { url: 'https://example.org/song' }],
    [`/api/worship/channels/${scriptureChannel.id}/listening`, 'POST', { provider: 'assemblyai', mode: 'assisted' }],
    [`${notesPath}/listening`, 'POST', { provider: 'assemblyai' }],
  ] as const) {
    const result = await request(route, method, body);
    assert.equal(result.status, 503, route);
    assert.equal((await result.json()).code, 'INTERNET_OFFLINE');
  }
  assert.equal((await (await request(notesPath)).json()).draft.body, 'Saved while offline');
  assert.equal((await (await request('/api/studio/status')).json()).state, 'offline');
});
