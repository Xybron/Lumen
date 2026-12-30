import { z } from 'zod';
import { draftColumns, NotesDraftSchema, readDraft, type NotesStore } from './notes-store.js';
import { RecapContentSchema, RecapDesignSchema } from './notes-recap.js';
import { SocialContentSchema } from './notes-social.js';
import type { Content } from './schema.js';

const id = z.string().regex(/^[\w-]{1,160}$/);
const integer = z.number().int().nonnegative().safe();
// Listening leases and provider credentials are deliberately not portable.
export const PortableNotesSchema = z.object({
  channelId: id, itemId: id, updatedAt: z.string().datetime(), draft: NotesDraftSchema,
  segments: z.array(z.object({
    sessionId: id, sequence: integer, text: z.string().min(1).max(12000),
    receivedAt: z.string().datetime(), uncertain: z.boolean(),
  }).strict()).max(10000),
  creativeSets: z.array(z.object({
    id, revision: integer, updatedAt: z.string().datetime(), generatedAt: z.string().datetime(), model: z.string().max(300),
    source: z.object({ text: z.string().max(160000), hash: z.string().regex(/^[a-f\d]{64}$/), phrases: integer }).strict(),
    content: RecapContentSchema, design: RecapDesignSchema, social: SocialContentSchema.nullable().optional(),
  }).strict()).max(1000),
}).strict();
export type PortableNotes = z.infer<typeof PortableNotesSchema>;

export function isNotesPlaylist(content: Pick<Content, 'channels'>, playlistId: string) {
  return content.channels.some(channel => channel.playlistId === playlistId && channel.kind === 'notes');
}

/** Only export documents still reachable from the selected saved content. */
export function exportNotes(store: NotesStore | undefined, content: Pick<Content, 'channels' | 'playlists'>): PortableNotes[] {
  if (!store) return [];
  return store.db.transaction(() => content.channels.flatMap(channel => {
    const playlist = content.playlists.find(playlist => playlist.id === channel.playlistId);
    return (playlist?.items ?? []).filter(item => item.type === 'notes').flatMap(item => {
      const row = store.db.prepare('SELECT updatedAt,draft,look FROM notes_documents WHERE channelId=? AND itemId=?').get(channel.id, item.id) as { updatedAt: string; draft: string; look: string | null } | undefined;
      if (!row) return [];
      return [PortableNotesSchema.parse({ channelId: channel.id, itemId: item.id, updatedAt: row.updatedAt, draft: readDraft(row),
        segments: store.segmentsSince(channel.id, item.id).filter(segment => segment.text.trim()).map(({ id: _id, ...segment }) => segment),
        creativeSets: store.listRecaps(channel.id, item.id).reverse().map(recap => store.getRecap(channel.id, item.id, recap.id)),
      })];
    });
  }))();
}

export function notesDetail(slides: number, documents: PortableNotes[]) {
  const sets = documents.reduce((n, document) => n + document.creativeSets.length, 0);
  const transcripts = documents.filter(document => document.segments.length).length;
  return [`${slides} ${slides === 1 ? 'slide' : 'slides'}`, `${documents.length} ${documents.length === 1 ? 'draft' : 'drafts'}`,
    ...(transcripts ? [`${transcripts} ${transcripts === 1 ? 'transcript' : 'transcripts'}`] : []),
    ...(sets ? [`${sets} creative ${sets === 1 ? 'set' : 'sets'}`] : [])].join(' · ');
}

/** The picker needs counts, not entire sermon transcripts or recap bodies. */
export function notesCatalogDetail(store: NotesStore | undefined, content: Pick<Content, 'channels'>, playlist: Content['playlists'][number]) {
  const itemIds = new Set(playlist.items.filter(item => item.type === 'notes').map(item => item.id));
  let drafts = 0, transcripts = 0, sets = 0;
  for (const channel of content.channels.filter(channel => channel.playlistId === playlist.id)) {
    const rows = store?.db.prepare(`SELECT itemId,
      EXISTS(SELECT 1 FROM notes_segments s WHERE s.channelId=d.channelId AND s.itemId=d.itemId AND s.id>d.clearedThrough AND s.text!='') AS transcript,
      (SELECT COUNT(*) FROM notes_creative_sets c WHERE c.channelId=d.channelId AND c.itemId=d.itemId) AS sets
      FROM notes_documents d WHERE channelId=?`).all(channel.id) as { itemId: string; transcript: number; sets: number }[] | undefined;
    for (const row of rows ?? []) if (itemIds.has(row.itemId)) { drafts++; transcripts += row.transcript; sets += row.sets; }
  }
  return [`${playlist.items.length} ${playlist.items.length === 1 ? 'slide' : 'slides'}`, `${drafts} ${drafts === 1 ? 'draft' : 'drafts'}`,
    ...(transcripts ? [`${transcripts} ${transcripts === 1 ? 'transcript' : 'transcripts'}`] : []),
    ...(sets ? [`${sets} creative ${sets === 1 ? 'set' : 'sets'}`] : [])].join(' · ');
}

export function notesDraftMedia(store: NotesStore | undefined) {
  const rows = store?.db.prepare('SELECT channelId,draft FROM notes_documents').all() as { channelId: string; draft: string }[] | undefined;
  return (rows ?? []).map(row => ({ channelId: row.channelId, src: (JSON.parse(row.draft) as PortableNotes['draft']).background?.src }));
}

/** Call inside a Notes database transaction, after all IDs/media are remapped. */
export function insertNotes(store: NotesStore, documents: PortableNotes[]) {
  const document = store.db.prepare('INSERT INTO notes_documents(channelId,itemId,revision,updatedAt,draft,look,clearedThrough) VALUES(?,?,0,?,?,?,0)');
  const segment = store.db.prepare('INSERT INTO notes_segments(channelId,itemId,sessionId,sequence,text,receivedAt,uncertain) VALUES(?,?,?,?,?,?,?)');
  const recap = store.db.prepare('INSERT INTO notes_creative_sets(channelId,itemId,id,revision,payload) VALUES(?,?,?,?,?)');
  for (const note of documents) {
    document.run(note.channelId, note.itemId, note.updatedAt, ...draftColumns(note.draft));
    for (const value of note.segments) segment.run(note.channelId, note.itemId, value.sessionId, value.sequence, value.text, value.receivedAt, Number(value.uncertain));
    for (const value of note.creativeSets) recap.run(note.channelId, note.itemId, value.id, value.revision, JSON.stringify(value));
  }
}

/** Keep exact local row IDs for rollback, including cleared transcript markers. */
export function removeNotes(store: NotesStore, channels: string[]) {
  const tables = ['notes_documents', 'notes_segments', 'notes_recaps', 'notes_creative_sets'];
  const rows = tables.map(table => channels.flatMap(channel => store.db.prepare(`SELECT * FROM ${table} WHERE channelId=?`).all(channel)) as Record<string, string | number>[]);
  store.db.transaction(() => {
    for (const channel of channels) store.db.prepare('DELETE FROM notes_documents WHERE channelId=?').run(channel);
  })();
  return () => store.db.transaction(() => {
    tables.forEach((table, index) => {
      for (const row of rows[index]) {
        const columns = Object.keys(row);
        store.db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...Object.values(row));
      }
    });
  })();
}
