import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { testTempDir } from '../../scripts/test-temp.mjs';
const directory=await testTempDir('lumen-delete-test-');process.env.LUMEN_DATA_DIR=directory;
const { ContentSchema } = await import('../src/schema.js');
const { trashNote, restoreNote, preserveNotesTrash } = await import('../src/notes-trash.js');
const { deleteNote, preserveNoteDeletions } = await import('../src/notes-deletion.js');
const { resolveMediaUsage } = await import('../src/media-usage.js');
import type { ProductionState } from '../../shared/production.js';
import type { LocalListener } from '../src/local-listener.js';
import type { RelayHandle } from '../src/ws.js';

const fixture=()=>ContentSchema.parse({version:2,updatedAt:'2026-12-03T12:00:00.000Z',settings:{},music:{},
  channels:[{id:'notes',name:'Notes',kind:'notes',playlistId:'deck'},{id:'legacy',name:'Legacy',kind:'notes',playlistId:'other'}],
  playlists:[{id:'deck',name:'Notes',groups:[{id:'group',name:'Sunday'}],items:[
    {id:'root',type:'notes',title:'Sunday',body:'Keep this',groupId:'group',background:{kind:'image',src:'media/backgrounds/keep.png'}},
    {id:'other',type:'notes',body:'Separate'}, {id:'child',type:'notes',notesSourceId:'root',body:'Point two',groupId:'group'}]},
    {id:'other',name:'Legacy',items:[{id:'root',type:'notes',body:'Unrelated with same ID'}]}]});

test('Trash moves a whole note atomically, retains media usage and restores exact slides without overwriting',()=>{
  const content=fixture(),before=structuredClone(content),time='2026-12-03T13:00:00.000Z';
  assert.throws(()=>trashNote(content,'notes','child',time),/all its slides/);
  trashNote(content,'notes','root',time);
  assert.deepEqual(content.playlists[0].items.map(item=>item.id),['other']);
  assert.deepEqual(content.playlists[1],before.playlists[1]);
  assert.equal(content.notesTrash?.[0].slides.length,2);
  const usage=resolveMediaUsage(content,{sources:[],scenes:[],outputs:[]} as unknown as ProductionState);
  assert.equal(usage.get('media/backgrounds/keep.png')?.[0].detail,'Saved in Notes Trash · restore to use');
  assert.match(preserveNotesTrash(content,structuredClone(before))!,/in Trash/);
  const unrelatedEdit=structuredClone(content);delete unrelatedEdit.notesTrash;
  assert.equal(preserveNotesTrash(content,unrelatedEdit),null);assert.deepEqual(unrelatedEdit.notesTrash,content.notesTrash);
  assert.throws(()=>restoreNote(content,'notes','root','wrong'),/Trash changed/);
  const collision=structuredClone(content);collision.playlists[0].items.push(before.playlists[0].items[0]);
  assert.throws(()=>restoreNote(collision,'notes','root',time),/Nothing was replaced/);
  assert.equal(collision.notesTrash?.length,1);
  restoreNote(content,'notes','root',time);assert.deepEqual(content.playlists,before.playlists);assert.deepEqual(content.notesTrash,[]);
});

test('Permanent deletion enforces access and active-output guards, removes private data and remains deleted after restart',async t=>{
  const {initDb}=await import('../src/db.js'),identity=initDb();const {login,createUser,setGrant}=await import('../src/auth.js');
  const admin={Cookie:`lumen_session=${login('admin','admin')!.sessionId}`},viewer=createUser('viewer','Viewer','test-password')!;setGrant(viewer.id,'notes','viewer');
  const viewHeaders={Cookie:`lumen_session=${login('viewer','test-password')!.sessionId}`};
  const {CONTENT_FILE}=await import('../src/paths.js');await fs.writeFile(CONTENT_FILE,JSON.stringify(fixture()));
  await fs.mkdir(path.join(directory,'media/backgrounds'),{recursive:true});const media=path.join(directory,'media/backgrounds/keep.png');await fs.writeFile(media,'synthetic media');
  const {createNotes}=await import('../src/notes.js');let outputs=true;const snapshot={itemId:'root',blanked:false,playing:false};
  const options={listener:{} as LocalListener,otherListeningActive:()=>false,relay:{getChannelSnapshot:()=>snapshot,hasOutputs:()=>outputs,injectRemote:()=>{},onLocalMessage:()=>()=>{}} as unknown as RelayHandle};
  let notes=createNotes(options);const app=express();app.use(express.json());app.use('/api',(req,res,next)=>notes.router(req,res,next));
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));notes.close();identity.close();await fs.rm(directory,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/notes/channels/notes`,url=`${base}/items/root`;
  notes.store.get('notes','root',{title:'Sunday',body:'Private words',reference:'',layout:'key-points'});
  notes.store.get('notes','child',{body:'Generated private slide'});
  notes.store.appendSegment('notes','root','session',1,'Captured words',false);
  const payload=JSON.stringify({content:{title:'Saved creative',sections:[]},design:{},source:{text:'Captured words'}});
  notes.store.db.prepare('INSERT INTO notes_recaps(channelId,itemId,revision,payload) VALUES(?,?,?,?)').run('notes','root',1,payload);
  notes.store.db.prepare('INSERT INTO notes_creative_sets(channelId,itemId,id,revision,payload) VALUES(?,?,?,?,?)').run('notes','root','original',1,payload);
  const before=notes.store.get('notes','root');
  const read=async()=>JSON.parse(await fs.readFile(CONTENT_FILE,'utf8'));
  const remove=(headers=admin,version=fixture().updatedAt)=>fetch(url,{method:'DELETE',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({contentVersion:version})});
  assert.equal((await remove({} as typeof admin)).status,401);assert.equal((await remove(viewHeaders)).status,403);
  assert.equal((await remove()).status,409,'A note shown on an output is protected');assert.deepEqual(await read(),fixture());
  outputs=false;assert.equal((await remove(admin,'old-version')).status,409);
  const deleted=await remove();assert.equal(deleted.status,200);assert.deepEqual(await deleted.json(),{deleted:true});
  assert.equal((await fetch(url,{headers:admin})).status,404);
  assert.equal((await fetch(url,{method:'PUT',headers:{...admin,'content-type':'application/json'},body:JSON.stringify({revision:before.revision,draft:before.draft})})).status,404,'Stale workspace cannot save');
  const tables=['notes_documents','notes_segments','notes_recaps','notes_creative_sets'];
  for(const table of tables)assert.equal((notes.store.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE channelId=? AND itemId IN (?,?)`).get('notes','root','child') as {n:number}).n,0,table);
  assert.throws(()=>notes.store.saveDraft('notes','root',0,before.draft),/deleted/,'An in-flight stale request cannot recreate the private draft');
  assert.equal(await fs.readFile(media,'utf8'),'synthetic media');
  assert.deepEqual((await read()).playlists[1],fixture().playlists[1]);
  assert.equal((await read()).notesTrash,undefined,'Permanent deletion creates no Trash archive');
  assert.match(preserveNoteDeletions(await read(),fixture())!,/deleted/);
  notes.close();notes=createNotes(options);
  const library=await(await fetch(`${base}/library`,{headers:admin})).json();
  assert.equal(library.trash,undefined);assert(!library.entries.some((entry:{itemId:string})=>entry.itemId==='root'));
  assert.equal((await remove(admin,(await read()).updatedAt)).status,404,'Repeated deletion cannot affect other notes');
  assert.equal((await fetch(`${url}/trash`,{method:'DELETE',headers:{...admin,'content-type':'application/json'},body:JSON.stringify({deletedAt:(await read()).updatedAt})})).status,404,'No Undo endpoint remains');
  // Simulate a crash after the atomic content commit but before SQLite cleanup.
  notes.store.get('notes','other',{body:'Private pending cleanup'});notes.close();
  const committed=await read();deleteNote(committed,'notes','other',new Date().toISOString());await fs.writeFile(CONTENT_FILE,JSON.stringify(committed));
  notes=createNotes(options);
  assert.equal((notes.store.db.prepare('SELECT COUNT(*) AS n FROM notes_documents WHERE channelId=?').get('notes') as {n:number}).n,0);
  assert.throws(()=>notes.store.get('notes','other'),/deleted/,'Restart finishes an interrupted deletion');
});

test('Permanent deletion removes only its note series and carries no recoverable content',()=>{
 const current=fixture(),before=structuredClone(current);
 assert.throws(()=>deleteNote(current,'notes','child','2026-12-03T15:00:00.000Z'),/all its slides/);
 const deleted=deleteNote(current,'notes','root','2026-12-03T15:00:00.000Z');
 assert.deepEqual(deleted.itemIds,['root','child']);assert(!JSON.stringify(deleted).includes('Keep this'));
 assert.deepEqual(current.playlists[0].items.map(item=>item.id),['other']);assert.deepEqual(current.playlists[1],before.playlists[1]);
 const fresh=structuredClone(current);delete fresh.deletedNotes;assert.equal(preserveNoteDeletions(current,fresh),null);assert.deepEqual(fresh.deletedNotes,current.deletedNotes);
 const resurrected=structuredClone(before);resurrected.updatedAt=current.updatedAt;assert.match(preserveNoteDeletions(current,resurrected)!,/deleted/);
});
