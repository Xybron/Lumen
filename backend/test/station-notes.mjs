import fs from 'node:fs/promises';
import path from 'node:path';

// Every station gains one permanent Notes channel the first time it starts
// (src/notes-channel-migration.ts) and then refuses content that drops or
// replaces it. These helpers let a test seed its own fixture all the same.

/** Adds the station's own Notes channel, and its playlist and source, to a
 * fixture that defines no Notes channel. Returns the same fixture. */
export async function withStationNotes(request, base, fixture) {
  const response = await request.get(`${base}/api/content`);
  if (!response.ok()) throw new Error(`Reading the station's content failed (${response.status()}): ${await response.text()}`);
  const station = await response.json();
  for (const channel of station.channels.filter(item => item.kind === 'notes')) {
    if (fixture.channels.some(item => item.id === channel.id)) continue;
    fixture.channels.push(channel);
    const playlist = station.playlists.find(item => item.id === channel.playlistId);
    if (playlist && !fixture.playlists.some(item => item.id === playlist.id)) fixture.playlists.push(playlist);
    if (!Array.isArray(fixture.sources)) continue;
    for (const source of station.sources ?? [])
      if (source.kind === 'channel' && source.ref === channel.id && !fixture.sources.some(item => item.id === source.id)) fixture.sources.push(source);
  }
  return fixture;
}

/** For a fixture that brings its own Notes channel: call before the server
 * starts, so the station begins as if its Notes migration had already run and
 * the fixture's channel becomes its only Notes channel. */
export async function skipNotesMigration(dataDir) {
  const folder = path.join(dataDir, 'migrations');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'notes-channel-v1.json'), JSON.stringify({ version: 1 }));
  // That migration also leaves saved content, which timers need at startup.
  // Keep any content the test has already written.
  const blank = { version: 2, updatedAt: new Date().toISOString(), settings: {}, playlists: [], music: {} };
  try { await fs.writeFile(path.join(dataDir, 'content.json'), JSON.stringify(blank), { flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
}

/** For a fixture with more than one Notes channel, like a station that had
 * them before Notes became permanent: no save can add a second one, so call
 * before the server starts to make the fixture the station's saved content.
 * The station keeps those channels, and later saves must keep them too. */
export async function seedStationContent(dataDir, fixture) {
  await fs.writeFile(path.join(dataDir, 'content.json'), JSON.stringify(fixture));
}
