import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ProductionError } from './production-store.js';
import { BackgroundSchema, TypographySchema } from './schema.js';
import { completeSocial } from './notes-social.js';
import type { NotesRecap, RecapContent, RecapDesign, RecapSummary, NotesLibraryEntry, SocialContent } from '../../shared/recap.js';
import type { NotesDocument, NotesDraft, NotesSegment } from '../../shared/notes.js';

export const NotesDraftSchema = z.object({ title:z.string().max(500), body:z.string().max(20000), reference:z.string().max(500), layout:z.enum(['general','statement','quote','key-points']),
  grouping:z.enum(['single','pointers']).optional(), background:BackgroundSchema.strict().optional(), typography:TypographySchema.strict().optional(),
}).strict();

/** A draft as every Lumen can save it again, and the full text settings beside it. One before the font
 * library knows three of them, and refuses a draft that has more. */
export function draftColumns(value:NotesDraft):[draft:string,look:string|null] {
  const {typography,...draft}=NotesDraftSchema.parse(value);
  if(!typography)return [JSON.stringify(draft),null];
  const plain=plainLook(typography),all=JSON.stringify(typography);
  return [JSON.stringify({...draft,typography:plain}),all===JSON.stringify(plain)?null:all];
}
const plainLook=({size,align,weight}:NonNullable<NotesDraft['typography']>)=>({...(size&&{size}),...(align&&{align}),...(weight&&{weight})});
/** The full settings, unless an older Lumen has changed the ones it knows. */
export function readDraft(row:{draft:string;look?:string|null}):NotesDraft {
  const draft=JSON.parse(row.draft) as NotesDraft;
  if(!row.look)return draft;
  const look=JSON.parse(row.look) as NonNullable<NotesDraft['typography']>;
  return JSON.stringify(plainLook(look))===JSON.stringify(plainLook(draft.typography??{}))?{...draft,typography:look}:draft;
}

// Rolling recognition windows overlap. Only remove a matching boundary, never
// an earlier occurrence elsewhere in the document or a single repeated word.
export function novelNotesText(previous:string, current:string):string {
  const words=current.trim().split(/\s+/).filter(Boolean), before=previous.trim().split(/\s+/).filter(Boolean);
  const normalized=(word:string)=>word.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const a=before.map(normalized),b=words.map(normalized);
  if(a.length&&a.join(' ')===b.join(' '))return '';
  for(let count=Math.min(a.length,b.length);count>=2;count--)
    if(a.slice(-count).every((word,index)=>word===b[index]))return words.slice(count).join(' ');
  return words.join(' ');
}

export class NotesStore {
  readonly db:Database.Database;
  constructor(filename:string) {
    this.db=new Database(filename);this.db.pragma('journal_mode = WAL');this.db.pragma('foreign_keys = ON');
    this.db.exec(`CREATE TABLE IF NOT EXISTS notes_documents (
      channelId TEXT NOT NULL,itemId TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0,updatedAt TEXT NOT NULL,draft TEXT NOT NULL,
      PRIMARY KEY(channelId,itemId));
      CREATE TABLE IF NOT EXISTS notes_segments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,channelId TEXT NOT NULL,itemId TEXT NOT NULL,sessionId TEXT NOT NULL,sequence INTEGER NOT NULL,text TEXT NOT NULL,receivedAt TEXT NOT NULL,uncertain INTEGER NOT NULL,
      UNIQUE(channelId,itemId,sessionId,sequence),FOREIGN KEY(channelId,itemId) REFERENCES notes_documents(channelId,itemId) ON DELETE CASCADE);`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS notes_recaps (channelId TEXT NOT NULL,itemId TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(channelId,itemId),FOREIGN KEY(channelId,itemId) REFERENCES notes_documents(channelId,itemId) ON DELETE CASCADE)`);
    // Additive migration: retain the original table and copy each existing recap once.
    this.db.exec(`CREATE TABLE IF NOT EXISTS notes_creative_sets (
      channelId TEXT NOT NULL,itemId TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,
      PRIMARY KEY(channelId,itemId,id),FOREIGN KEY(channelId,itemId) REFERENCES notes_documents(channelId,itemId) ON DELETE CASCADE);
      INSERT OR IGNORE INTO notes_creative_sets(channelId,itemId,id,revision,payload)
      SELECT channelId,itemId,'original',revision,payload FROM notes_recaps;`);
    if(!(this.db.pragma('table_info(notes_documents)') as Array<{name:string}>).some(column=>column.name==='clearedThrough'))this.db.exec('ALTER TABLE notes_documents ADD COLUMN clearedThrough INTEGER NOT NULL DEFAULT 0');
    if(!(this.db.pragma('table_info(notes_documents)') as Array<{name:string}>).some(column=>column.name==='look'))this.db.exec('ALTER TABLE notes_documents ADD COLUMN look TEXT');
    this.db.exec('CREATE TABLE IF NOT EXISTS notes_deletions (channelId TEXT NOT NULL,itemId TEXT NOT NULL,deletedAt TEXT NOT NULL,PRIMARY KEY(channelId,itemId))');
  }
  deleteNotes(channelId:string,itemIds:string[],deletedAt:string) {
    this.db.transaction(()=>{
      const mark=this.db.prepare('INSERT OR IGNORE INTO notes_deletions(channelId,itemId,deletedAt) VALUES(?,?,?)');
      const remove=this.db.prepare('DELETE FROM notes_documents WHERE channelId=? AND itemId=?');
      for(const itemId of itemIds){mark.run(channelId,itemId,deletedAt);remove.run(channelId,itemId);}
    })();
  }
  clearedThrough(channelId:string,itemId:string):number {
    return (this.db.prepare('SELECT clearedThrough FROM notes_documents WHERE channelId=? AND itemId=?').get(channelId,itemId) as {clearedThrough:number}|undefined)?.clearedThrough??0;
  }
  clearTranscript(channelId:string,itemId:string,throughId:number) {
    this.ensure(channelId,itemId);
    this.db.transaction(()=>{
      this.db.prepare("UPDATE notes_segments SET text='' WHERE channelId=? AND itemId=? AND id<=?").run(channelId,itemId,throughId);
      this.db.prepare('UPDATE notes_documents SET clearedThrough=MAX(clearedThrough,?) WHERE channelId=? AND itemId=?').run(throughId,channelId,itemId);
    })();
    return {clearedThrough:this.clearedThrough(channelId,itemId),segments:this.segmentsSince(channelId,itemId)};
  }
  private ensure(channelId:string,itemId:string,initial:Partial<NotesDraft>={}) {
    if(this.db.prepare('SELECT 1 FROM notes_deletions WHERE channelId=? AND itemId=?').get(channelId,itemId))throw new ProductionError(410,'This note was deleted. Refresh Notes.');
    this.db.prepare('INSERT OR IGNORE INTO notes_documents(channelId,itemId,updatedAt,draft,look) VALUES(?,?,?,?,?)').run(channelId,itemId,new Date().toISOString(),...draftColumns({title:'',body:'',reference:'',layout:'key-points',...initial}));
  }
  segmentsSince(channelId:string,itemId:string,after=0):NotesSegment[] {
    const segments=this.db.prepare('SELECT id,sessionId,sequence,text,receivedAt,uncertain FROM notes_segments WHERE channelId=? AND itemId=? AND id>? ORDER BY id').all(channelId,itemId,Math.max(after,this.clearedThrough(channelId,itemId))) as Array<Omit<NotesSegment,'uncertain'>&{uncertain:number}>;
    return segments.map(segment=>({...segment,uncertain:!!segment.uncertain}));
  }
  get(channelId:string,itemId:string,initial:Partial<NotesDraft>={}):NotesDocument {
    this.ensure(channelId,itemId,initial);
    return this.document(channelId,itemId,true);
  }
  private document(channelId:string,itemId:string,includeTranscript:boolean):NotesDocument {
    const row=this.db.prepare('SELECT * FROM notes_documents WHERE channelId=? AND itemId=?').get(channelId,itemId) as {revision:number;updatedAt:string;draft:string;look:string|null};
    return {channelId,itemId,clearedThrough:this.clearedThrough(channelId,itemId),revision:row.revision,updatedAt:row.updatedAt,draft:readDraft(row),segments:includeTranscript?this.segmentsSince(channelId,itemId):[]};
  }
  saveDraft(channelId:string,itemId:string,revision:number,draft:NotesDraft,includeTranscript=true) {
    const columns=draftColumns(draft);this.ensure(channelId,itemId);
    const result=this.db.prepare('UPDATE notes_documents SET draft=?,look=?,revision=revision+1,updatedAt=? WHERE channelId=? AND itemId=? AND revision=?').run(...columns,new Date().toISOString(),channelId,itemId,revision);
    if(!result.changes)throw new ProductionError(409,'These private notes changed in another window. Reload them before saving.');
    // Autosave reads only the document row. Long sermon transcripts are fetched
    // independently by the incremental link endpoint, not on every keystroke.
    return this.document(channelId,itemId,includeTranscript);
  }
  append(channelId:string,itemId:string,sessionId:string,sequence:number,text:string,uncertain:boolean) {
    this.appendSegment(channelId,itemId,sessionId,sequence,text,uncertain);
    return this.get(channelId,itemId);
  }
  appendSegment(channelId:string,itemId:string,sessionId:string,sequence:number,text:string,uncertain:boolean):NotesSegment|undefined {
    this.ensure(channelId,itemId);
    if(text.trim()) {
      const prior=this.db.prepare('SELECT id,sessionId,sequence,text,receivedAt,uncertain FROM notes_segments WHERE channelId=? AND itemId=? AND sessionId=? AND sequence=?').get(channelId,itemId,sessionId,sequence) as (Omit<NotesSegment,'uncertain'>&{uncertain:number})|undefined;
      if(prior)return prior.id<=this.clearedThrough(channelId,itemId)?undefined:{...prior,uncertain:!!prior.uncertain};
      const count=(this.db.prepare('SELECT COUNT(*) AS count FROM notes_segments WHERE channelId=? AND itemId=? AND id>?').get(channelId,itemId,this.clearedThrough(channelId,itemId)) as {count:number}).count;
      if(count>=10000)throw new ProductionError(409,'This transcript is full. Create a new Notes slide to continue.');
      // Transcript appends do not conflict with an operator editing the draft.
      const receivedAt=new Date().toISOString();
      const inserted=this.db.prepare('INSERT OR IGNORE INTO notes_segments(channelId,itemId,sessionId,sequence,text,receivedAt,uncertain) VALUES(?,?,?,?,?,?,?)').run(channelId,itemId,sessionId,sequence,text.trim().slice(0,12000),receivedAt,uncertain?1:0);
      if(inserted.changes)this.db.prepare('UPDATE notes_documents SET updatedAt=? WHERE channelId=? AND itemId=?').run(receivedAt,channelId,itemId);
      if(inserted.changes)return {id:Number(inserted.lastInsertRowid),sessionId,sequence,text:text.trim().slice(0,12000),receivedAt,uncertain};
    }
  }
  listRecaps(channelId:string,itemId:string):RecapSummary[] {
    const rows=this.db.prepare('SELECT id,payload FROM notes_creative_sets WHERE channelId=? AND itemId=? ORDER BY rowid DESC').all(channelId,itemId) as Array<{id:string;payload:string}>;
    return rows.map(row=>{const recap=JSON.parse(row.payload) as NotesRecap;return {id:row.id,title:recap.content.title,updatedAt:recap.updatedAt,generatedAt:recap.generatedAt,design:recap.design,headings:recap.content.sections.slice(0,2).map(section=>section.heading),excerpt:(recap.content.sections[0]?.paragraphs[0]??recap.content.sections[0]?.points[0]??'').slice(0,220)};});
  }
  library(channelId:string):NotesLibraryEntry[] {
    const rows=this.db.prepare('SELECT itemId,draft,updatedAt,(SELECT COUNT(*) FROM notes_segments s WHERE s.channelId=d.channelId AND s.itemId=d.itemId AND s.id>d.clearedThrough) AS phrases FROM notes_documents d WHERE channelId=?').all(channelId) as Array<{itemId:string;draft:string;updatedAt:string;phrases:number}>;
    return rows.map(row=>{const draft=JSON.parse(row.draft) as NotesDraft;return {itemId:row.itemId,title:draft.title,excerpt:draft.body.slice(0,220),updatedAt:row.updatedAt,phrases:row.phrases,recaps:this.listRecaps(channelId,row.itemId)};});
  }
  getRecap(channelId:string,itemId:string,id?:string):NotesRecap|null {
    const row=(id?this.db.prepare('SELECT id,payload FROM notes_creative_sets WHERE channelId=? AND itemId=? AND id=?').get(channelId,itemId,id):this.db.prepare('SELECT id,payload FROM notes_creative_sets WHERE channelId=? AND itemId=? ORDER BY rowid DESC LIMIT 1').get(channelId,itemId)) as {id:string;payload:string}|undefined;
    return row?completeSocial({...JSON.parse(row.payload),id:row.id}):null;
  }
  saveRecap(channelId:string,itemId:string,revision:number,change:{content:RecapContent;design:RecapDesign}&Partial<Pick<NotesRecap,'source'|'model'|'generatedAt'|'social'>>,id?:string,newSet=false):NotesRecap {
    this.ensure(channelId,itemId);
    return this.db.transaction(()=>{
      const previous=newSet?null:this.getRecap(channelId,itemId,id);
      if(id&&!previous&&!newSet)throw new ProductionError(404,'This creative set could not be found.');
      if((previous?.revision??0)!==revision)throw new ProductionError(409,'This recap changed in another window. Reload it before saving.');
      if(!previous&&(!change.source||!change.model||!change.generatedAt))throw new ProductionError(409,'Generate a recap first.');
      const next={...previous,...change,id:previous?.id??randomUUID(),revision:revision+1,updatedAt:new Date().toISOString()} as NotesRecap;
      this.db.prepare('INSERT INTO notes_creative_sets(channelId,itemId,id,revision,payload) VALUES(?,?,?,?,?) ON CONFLICT(channelId,itemId,id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload').run(channelId,itemId,next.id!,next.revision,JSON.stringify(next));
      return next;
    })();
  }
  /** Puts a newly written Social set on the latest revision, keeping edits saved meanwhile. */
  saveSocial(channelId:string,itemId:string,id:string,social:SocialContent):NotesRecap {
    return this.db.transaction(()=>{
      const previous=this.getRecap(channelId,itemId,id);
      if(!previous)throw new ProductionError(404,'This creative set could not be found.');
      const next={...previous,social,revision:previous.revision+1,updatedAt:new Date().toISOString()} as NotesRecap;
      this.db.prepare('UPDATE notes_creative_sets SET revision=?,payload=? WHERE channelId=? AND itemId=? AND id=?').run(next.revision,JSON.stringify(next),channelId,itemId,id);
      return next;
    })();
  }
  /** The call to action this channel used last, so a new Social set starts with it. */
  lastSocialCta(channelId:string):SocialContent['cta']|null {
    const rows=this.db.prepare('SELECT payload FROM notes_creative_sets WHERE channelId=? ORDER BY rowid DESC LIMIT 50').all(channelId) as Array<{payload:string}>;
    for(const row of rows){const cta=(JSON.parse(row.payload) as NotesRecap).social?.cta;if(cta?.title)return cta;}
    return null;
  }
  saveGeneratedRecap(channelId:string,itemId:string,change:Parameters<NotesStore['saveRecap']>[3]) {
    return this.db.transaction(()=>{
      const recap=this.saveRecap(channelId,itemId,0,change,undefined,true);
      const current=this.document(channelId,itemId,false);
      // Read the latest draft after generation so concurrent edits are preserved.
      // Keep the title and creative set in one transaction; never publish here.
      const document=current.draft.title===recap.content.title?current:this.saveDraft(channelId,itemId,current.revision,{...current.draft,title:recap.content.title},false);
      return {recap,document};
    })();
  }
  close(){this.db.close();}
}
