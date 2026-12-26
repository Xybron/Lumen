import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import sync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { NotesStore } from '../src/notes-store.js';
import { DataTransfer } from '../src/data-transfer.js';
import { DataClear } from '../src/data-clear.js';
import { WorshipLibrary } from '../src/worship-library.js';
import { ContentSchema, PlaylistSchema } from '../src/schema.js';
import { writeArchiveFile, readArchiveFile } from '../src/data-transfer-codec.js';
import { exportNotes } from '../src/notes-data-transfer.js';
import { draftSocial } from '../src/notes-social.js';
import { SourceSchema, LayerSchema } from '../src/production-schema.js';
import { ProductionStore } from '../src/production-store.js';
import { RecordingStore } from '../src/production-recordings.js';
import { ProductionDataTransfer } from '../src/production-data-transfer.js';
import { defaultRecapDesign } from '../../shared/recap.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const none = { bibles: [], songs: [], presentations: [], notes: [], media: [], scenes: [], recordings: [], setlists: [], clips: [], settings: false };
const selection = { ...none, notes: ['notes-deck'] };
const image = 'media/backgrounds/private-draft.png';
const now = '2026-12-03T00:00:00.000Z';
async function fixture() {
  const root = await testTempDir('lumen-notes-transfer-');
  const library = new WorshipLibrary(path.join(root, 'worship.db')), notes = new NotesStore(path.join(root, 'notes.db'));
  const content = ContentSchema.parse({ version: 2, updatedAt: now, settings: {}, playlists: [], channels: [], sources: [], destinations: [{ id: 'screen', kind: 'screen', label: 'Existing screen' }], routes: [], music: {}, program: {} });
  await fs.writeFile(path.join(root, 'content.json'), JSON.stringify(content));
  const production = new ProductionStore(root); await production.init();
  const recordings = new RecordingStore(path.join(root, 'recordings'), () => {}); await recordings.init();
  const adapter = new ProductionDataTransfer(production, recordings);
  return { root, library, notes, content, production, adapter,
    transfer: new DataTransfer(library, root, adapter, notes), clear: new DataClear(library, root, adapter, notes),
    close: async () => { notes.close(); library.close(); await fs.rm(root, { recursive: true, force: true }); } };
}
async function seed(f: Awaited<ReturnType<typeof fixture>>) {
  f.content.playlists.push(PlaylistSchema.parse({ id: 'notes-deck', name: 'Sunday Notes', items: [
    { id: 'root-note', type: 'notes', title: 'Published title', body: 'Published first point', background: { kind: 'gradient', color: '#151824', gradient: 'linear-gradient(135deg, #111111 0%, #333333 100%)' } },
    { id: 'second-slide', type: 'notes', title: 'Second point', body: 'Published second point', notesSourceId: 'root-note' },
  ] }));
  f.content.channels.push({ id: 'notes-channel', name: 'Sunday Notes', kind: 'notes', playlistId: 'notes-deck', defaultMode: 'auto' });
  await fs.writeFile(path.join(f.root, 'content.json'), JSON.stringify(f.content));
  await fs.mkdir(path.join(f.root, 'media/backgrounds'), { recursive: true });
  await fs.writeFile(path.join(f.root, image), 'synthetic draft image');
  f.notes.saveDraft('notes-channel', 'root-note', 0, { title: 'Unpublished draft', body: 'Private notes that have not been put on a slide.', reference: 'John 3:16', layout: 'key-points', grouping: 'pointers', background: { kind: 'image', src: `/${image}`, overlayOpacity: .3 }, typography: { align: 'right', size: 'xl', weight: 600 } });
  const removed = f.notes.appendSegment('notes-channel', 'root-note', 'old-session', 1, 'Cleared transcript must stay cleared.', false)!;
  f.notes.clearTranscript('notes-channel', 'root-note', removed.id);
  f.notes.appendSegment('notes-channel', 'root-note', 'session-one', 1, 'A retained first phrase.', false);
  f.notes.appendSegment('notes-channel', 'root-note', 'session-one', 2, 'An uncertain second phrase.', true);
  for (const title of ['Morning recap', 'Evening recap']) f.notes.saveRecap('notes-channel', 'root-note', 0, {
    content: { title, preacher: 'Test speaker', mainScripture: 'John 3:16', serviceDate: '2026-12-03', sections: [{ kind: 'summary', heading: 'A synthetic summary', paragraphs: ['Some saved recap text.'], points: ['A key point'] }], reviewNotes: ['Review the reference.'] },
    design: { ...defaultRecapDesign, theme: 'aurora', footer: 'Synthetic church' },
    source: { text: 'A retained first phrase.', hash: createHash('sha256').update('A retained first phrase.').digest('hex'), phrases: 1 }, model: 'synthetic-model', generatedAt: now,
  }, undefined, true);
  // One set has its Social cards and a background of its own; the other never wrote them.
  const social = f.notes.getRecap('notes-channel', 'root-note')!;
  f.notes.saveSocial('notes-channel', 'root-note', social.id!, draftSocial(social.content));
  f.notes.saveRecap('notes-channel', 'root-note', 2, { content: social.content, design: { ...social.design, theme: 'groove', background: 'lagoon' } }, social.id);
  f.notes.get('deleted-channel', 'deleted-note', { body: 'An orphan must never be exported.' });
}
const contentAt = async (f: Awaited<ReturnType<typeof fixture>>) => ContentSchema.parse(JSON.parse(await fs.readFile(path.join(f.root, 'content.json'), 'utf8')));

test('Notes round-trip carries private drafts, active transcript, creative sets and media with fresh linked IDs', async () => {
  const source = await fixture(), target = await fixture();
  try {
    await seed(source); await seed(target);
    const beforeContent = await contentAt(target), beforeNotes = exportNotes(target.notes, beforeContent);
    const catalog = await source.transfer.catalog(); assert.equal(catalog.notes.length, 1); assert.equal(catalog.presentations.length, 0);
    assert.match(catalog.notes[0].detail!, /1 draft · 1 transcript · 2 creative sets/);
    const bytes = await source.transfer.export(selection); assert.equal(bytes.subarray(0, 8).toString(), 'LUMEN2\r\n');
    const preview = await target.transfer.preview(bytes);
    assert.equal(preview.catalog.notes.length, 1); assert.equal(preview.catalog.presentations.length, 0);
    assert.deepEqual(preview.catalog.media.map(m => m.id), [image]);
    const result = await target.transfer.import(preview.archive, selection);
    assert.equal(result.imported.notes, 1); assert.equal(result.imported.presentations, 0); assert.equal(result.imported.media, 1);
    const after = await contentAt(target), channel = after.channels.at(-1)!, playlist = after.playlists.at(-1)!;
    assert.notEqual(channel.id, 'notes-channel'); assert.equal(channel.defaultMode, 'manual');
    assert.equal(playlist.items[1].notesSourceId, playlist.items[0].id);
    assert.deepEqual(playlist.items[0].background, source.content.playlists[0].items[0].background);
    const note = target.notes.get(channel.id, playlist.items[0].id);
    assert.equal(note.draft.body, beforeNotes[0].draft.body); assert.equal(note.draft.grouping, 'pointers');
    assert.deepEqual(note.draft.typography, beforeNotes[0].draft.typography);
    assert.deepEqual(note.segments.map(({ id, ...segment }) => segment), exportNotes(source.notes, source.content)[0].segments);
    assert.equal(note.clearedThrough, 0); assert.equal(note.revision, 0);
    assert.notEqual(note.draft.background!.src, image);
    assert.equal(await fs.readFile(path.join(target.root, note.draft.background!.src!), 'utf8'), 'synthetic draft image');
    assert.equal(await fs.readFile(path.join(target.root, image), 'utf8'), 'synthetic draft image');
    assert.deepEqual(target.notes.listRecaps(channel.id, playlist.items[0].id).map(s => s.title), ['Evening recap', 'Morning recap']);
    assert.deepEqual(target.notes.getRecap(channel.id, playlist.items[0].id), source.notes.getRecap('notes-channel', 'root-note'));
    const moved = target.notes.getRecap(channel.id, playlist.items[0].id)!; assert.equal(moved.design.background, 'lagoon'); assert.deepEqual(moved.social!.scriptures!.refs, ['John 3:16']);
    assert.deepEqual(exportNotes(target.notes, beforeContent), beforeNotes, 'Existing documents are not overwritten');
    for (const key of ['program', 'routes', 'destinations', 'music', 'settings'] as const) assert.deepEqual(after[key], beforeContent[key]);
    const backup = new NotesStore(path.join(result.backupPath, 'notes.db'));
    try { assert.deepEqual(exportNotes(backup, beforeContent), beforeNotes); } finally { backup.close(); }
    const reopened = new NotesStore(path.join(target.root, 'notes.db'));
    try { assert.equal(reopened.get(channel.id, playlist.items[0].id).draft.title, 'Unpublished draft'); } finally { reopened.close(); }
  } finally { await source.close(); await target.close(); }
});

test('Studio-only export includes full Notes dependencies, while unrelated exports omit private notes', async () => {
  const source = await fixture(), target = await fixture();
  try {
    await seed(source);
    let state = source.production.get();
    state.sources.push(SourceSchema.parse({ id: 'notes-source', name: 'Notes', kind: 'channel', channelId: 'notes-channel', loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } }));
    state.scenes[0].layers.push(LayerSchema.parse({ ...state.scenes[0].layers[0], id: 'notes-layer', name: 'Notes', kind: 'source', sourceId: 'notes-source' }));
    state = await source.production.save(state);
    const sceneSelection = { ...none, scenes: [state.scenes[0].id] };
    const preview = await target.transfer.preview(await source.transfer.export(sceneSelection));
    assert.equal(preview.catalog.notes.length, 1);
    const result = await target.transfer.import(preview.archive, sceneSelection); assert.equal(result.imported.notes, 1);
    const content = await contentAt(target), note = exportNotes(target.notes, content)[0];
    assert.equal(note.creativeSets.length, 2); assert.equal(note.segments.length, 2);
    assert.equal(target.production.get().sources.at(-1)!.channelId, note.channelId);
    const unrelated = await target.transfer.preview(await source.transfer.export({ ...none, settings: true }));
    assert.deepEqual(unrelated.catalog.notes, []); assert.deepEqual(unrelated.catalog.media, []); await target.transfer.release(unrelated.archive);
  } finally { await source.close(); await target.close(); }
});

test('legacy Notes slides import through Notes category with an explicit missing-private-content notice', async () => {
  const f = await fixture();
  try {
    await seed(f);
    const bytes = gzipSync(JSON.stringify({ format: 'lumen', version: 1, createdAt: now, payload: { bibles: [], songs: [], media: [], settings: null,
      presentations: [{ playlist: f.content.playlists[0], channels: f.content.channels }],
    } }));
    const preview = await f.transfer.preview(bytes); assert.equal(preview.catalog.notes.length, 1); assert.match(preview.warnings.join(' '), /no private drafts/);
    const result = await f.transfer.import(preview.archive, selection); assert.equal(result.imported.notes, 1);
    const content = await contentAt(f), channel = content.channels.at(-1)!;
    assert.equal(f.notes.library(channel.id).length, 0, 'Old archives must not invent private content');
  } finally { await f.close(); }
});

test('Notes import rolls back new documents/media on a later commit failure and remains retryable', async t => {
  const source = await fixture(), target = await fixture();
  try {
    await seed(source); await seed(target);
    const before = await fs.readFile(path.join(target.root, 'content.json')), documents = exportNotes(target.notes, await contentAt(target));
    const preview = await target.transfer.preview(await source.transfer.export(selection));
    const original = sync.renameSync;
    const mocked = t.mock.method(sync, 'renameSync', (from, to) => {
      if (String(from).includes('.lumen-content-')) throw new Error('Synthetic final rename failure');
      return original(from, to);
    });
    await assert.rejects(target.transfer.import(preview.archive, selection), /Synthetic final rename failure/); mocked.mock.restore();
    assert.deepEqual(await fs.readFile(path.join(target.root, 'content.json')), before);
    assert.deepEqual(exportNotes(target.notes, await contentAt(target)), documents);
    assert.equal((target.notes.db.prepare('SELECT COUNT(*) AS n FROM notes_documents').get() as { n: number }).n, 2);
    assert.deepEqual(await fs.readdir(path.join(target.root, 'media/backgrounds')), ['private-draft.png']);
    assert.equal((await target.transfer.import(preview.archive, selection)).imported.notes, 1);
  } finally { await source.close(); await target.close(); }
});

test('archive rejects orphan Notes documents, duplicate phrases, unsafe draft media and invalid creative sets', async () => {
  const source = await fixture(), target = await fixture();
  try {
    await seed(source); const file = path.join(source.root, 'valid.lumen'); await source.transfer.exportToFile(selection, file);
    const archive = await readArchiveFile(file, path.join(source.root, 'extracted'), () => {}), original = archive.manifest.payload as any;
    const mutate: ((data: any) => void)[] = [
      data => { data.notes[0].itemId = 'missing'; }, data => { data.notes.push(data.notes[0]); },
      data => { data.notes[0].segments.push(data.notes[0].segments[0]); },
      data => { data.notes[0].draft.background.src = 'file:///private/secrets.png'; },
      data => { data.notes[0].creativeSets[0].design.theme = 'unknown'; },
    ];
    for (const [index, change] of mutate.entries()) {
      const data = structuredClone(original); change(data); const invalid = path.join(source.root, `bad-${index}.lumen`);
      await writeArchiveFile(invalid, data, [...archive.files].map(([id, path]) => ({ id, path })));
      await assert.rejects(target.transfer.previewFile(invalid, path.join(target.root, `staging-${index}`)));
    }
    assert.equal((await contentAt(target)).channels.length, 0); assert.equal(target.notes.library('notes-channel').length, 0);
  } finally { await source.close(); await target.close(); }
});

test('clear protects draft-only media, rejects stale Notes reviews and retains recoverable Notes backups', async t => {
  const f = await fixture();
  try {
    await seed(f);
    const media = await f.clear.preview({ ...none, media: [image] }); assert.match(media.blockers.join(' '), /private Notes draft/);
    const stale = await f.clear.preview(selection);
    f.notes.appendSegment('notes-channel', 'root-note', 'session-one', 3, 'A later phrase.', false);
    await assert.rejects(f.clear.clear(stale), /Data changed/);
    const plan = await f.clear.preview(selection); assert.match(plan.warnings.join(' '), /Private Notes drafts/);
    const before = f.notes.get('notes-channel', 'root-note'), original = sync.renameSync;
    const mocked = t.mock.method(sync, 'renameSync', (from, to) => {
      if (String(from).endsWith('.next-content.json')) throw new Error('Synthetic clear failure'); return original(from, to);
    });
    await assert.rejects(f.clear.clear(plan), /Synthetic clear failure/); mocked.mock.restore();
    assert.deepEqual(f.notes.get('notes-channel', 'root-note'), before, 'Rollback preserves phrase IDs and cleared marker');
    const result = await f.clear.clear(await f.clear.preview(selection)); assert.equal(result.removed.notes, 1);
    assert.equal(f.notes.library('notes-channel').length, 0); assert.equal(f.notes.library('deleted-channel').length, 1);
    const backup = new NotesStore(path.join(result.backupPath, 'notes.db'));
    try { assert.deepEqual(backup.get('notes-channel', 'root-note'), before); assert.equal(backup.listRecaps('notes-channel', 'root-note').length, 2); } finally { backup.close(); }
  } finally { await f.close(); }
});
