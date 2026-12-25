import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import express from 'express';
import type {RelayHandle} from '../src/ws.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('Local shares recognition across channels; Notes publishing is opt-in and disarms on manual control',async t=>{
 const dir=await testTempDir('lumen-unified-listen-');process.env.LUMEN_DATA_DIR=dir;
 const {CONTENT_FILE}=await import('../src/paths.js');const {initDb}=await import('../src/db.js');const db=initDb();
 const {login}=await import('../src/auth.js');const headers={'Content-Type':'application/json',Cookie:`lumen_session=${login('admin','admin')!.sessionId}`};
 await fs.writeFile(CONTENT_FILE,JSON.stringify({version:2,channels:[{id:'scripture',kind:'scripture'},{id:'lyrics',kind:'lyrics'},{id:'notes',kind:'notes',playlistId:'notes-deck'}],playlists:[{id:'notes-deck',items:[{id:'note',type:'notes',title:'Sunday',body:'Operator draft',layout:'statement'}]}]}));
 const {SharedListeningHub}=await import('../src/shared-listening.js');const shared=new SharedListeningHub();let manual:(channel:string,payload:Record<string,unknown>)=>void=()=>{};const published:any[]=[];
 const relay={setAuthoritativeChannel(){},injectRemote(){},publishListeningChannel(channel:string,payload:unknown){published.push({channel,payload});},onChannelState(cb:typeof manual){manual=cb;return()=>{};}} as unknown as RelayHandle;
 const {createWorship}=await import('../src/worship.js');const worship=await createWorship(relay,shared);let recognitions=0,words='John chapter three verse sixteen';
 worship.listener.start=async()=>{};
 worship.listener.transcribe=async()=>{recognitions++;return {text:words,elapsedMs:1,recognition:{status:'clear',reason:'Fixture',avgLogprob:0,noSpeechProbability:0,rejectedSegments:0,totalSegments:1}};};
 const {createNotes}=await import('../src/notes.js');const notes=createNotes({relay,shared,library:worship.library,listener:worship.listener,otherListeningActive:worship.hasActiveListening});worship.setExternalListeningGuard(notes.hasActive);
 const app=express();app.use(express.json());app.use('/api',shared.router,worship.router,notes.router);const server=http.createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${(server.address() as any).port}/api`;
 t.after(async()=>{notes.close();shared.close();worship.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));db.close();await fs.rm(dir,{recursive:true,force:true});});
 const post=async(url:string,data:unknown)=>{const r=await fetch(base+url,{method:'POST',headers,body:JSON.stringify(data)});assert.equal(r.status,200,await r.clone().text());return r.json();};
 const audio=async(url:string)=>{const r=await fetch(base+url,{method:'POST',headers:{...headers,'Content-Type':'audio/wav'},body:Buffer.from('fixture')});assert.equal(r.status,200,await r.clone().text());return r.json();};
 const lease=await post('/worship/channels/scripture/listening',{provider:'local',mode:'assisted',inputLabel:'Desk'});
 assert.equal(shared.snapshot().session?.provider,'local');assert.equal(shared.snapshot().session?.inputLabel,'Desk');
 await post('/worship/channels/lyrics/listening/link',{sessionId:lease.id,mode:'assisted'});
 await post('/notes/channels/notes/items/note/listening/link',{sessionId:lease.id,mode:'automatic'});
 await audio(`/worship/channels/scripture/listening/audio?session=${lease.id}&sequence=0`);
 assert.equal(recognitions,1);assert.equal(published.length,1);assert.equal(published[0].payload.cue.body,words);
 assert.equal((await(await fetch(base+'/notes/channels/notes/items/note',{headers})).json()).draft.body,'Operator draft');
 const patchMode=async(url:string,mode:string)=>{const r=await fetch(base+url,{method:'PATCH',headers,body:JSON.stringify({sessionId:lease.id,mode})});assert.equal(r.status,200,await r.clone().text());};
 for(const channel of ['scripture','lyrics']){
  await patchMode(`/worship/channels/${channel}/listening/link`,'automatic');
  assert.equal(shared.snapshot().session?.id,lease.id);assert.equal(shared.snapshot().session?.linkedChannels.length,3);
  assert.equal(shared.snapshot().session?.linkedChannels.find(c=>c.channelId===channel)?.mode,'automatic');
  await patchMode(`/worship/channels/${channel}/listening/link`,'assisted');
 }
 await patchMode('/notes/channels/notes/items/note/listening/link','assisted');
 await patchMode('/notes/channels/notes/items/note/listening/link','automatic');
 assert.equal(published.length,1,'Mode switches never publish cached speech');assert.equal(recognitions,1,'Mode switches never restart recognition');
 assert.equal(worship.library.workspace('scripture').live,null);
 manual('notes',{index:0});
 assert.equal(shared.snapshot().session?.linkedChannels.find(c=>c.channelId==='notes')?.mode,'automatic','Routine viewer synchronization never disarms Auto publish');
 manual('notes',{index:0,listeningManual:true});words='A second clear phrase about gratitude';
 await audio(`/worship/channels/scripture/listening/audio?session=${lease.id}&sequence=1`);assert.equal(published.length,1);
 assert.equal(shared.snapshot().session?.linkedChannels.find(c=>c.channelId==='notes')?.mode,'assisted');
 await patchMode('/notes/channels/notes/items/note/listening/link','automatic');
 manual('notes',{...published[0].payload,blanked:true,listeningManual:true});
 assert.equal(shared.snapshot().session?.linkedChannels.find(c=>c.channelId==='notes')?.mode,'assisted','Words someone hid stay hidden while people go on speaking');
 await fetch(base+`/worship/channels/scripture/listening/link?session=${lease.id}`,{method:'DELETE',headers});assert(shared.snapshot().session);
 assert.equal((await fetch(base+'/worship/channels/scripture/listening/link',{method:'PATCH',headers,body:JSON.stringify({sessionId:lease.id,mode:'automatic'})})).status,409,'A stale mode request cannot relink a channel');
 words='John chapter three verse seventeen';await audio(`/worship/channels/scripture/listening/audio?session=${lease.id}&sequence=2`);assert.equal(worship.library.workspace('scripture').live,null);
 await fetch(base+`/listening/shared?session=${lease.id}`,{method:'DELETE',headers});assert.equal(shared.snapshot().session,null);
 const noteLease=await post('/notes/channels/notes/items/note/listening',{provider:'local',mode:'assisted',inputLabel:'Desk'});
 await post('/worship/channels/scripture/listening/link',{sessionId:noteLease.id,mode:'automatic'});
 words='John chapter three verse eighteen';await audio(`/notes/channels/notes/items/note/listening/audio?session=${noteLease.id}&sequence=0`);
 assert.equal((worship.library.workspace('scripture').live?.selection as any).verse,18);
 await fetch(base+'/notes/channels/notes/items/note/listening/link',{method:'DELETE',headers});assert(shared.snapshot().session);
 await fetch(base+`/worship/channels/scripture/listening/link?session=${noteLease.id}`,{method:'DELETE',headers});assert.equal(shared.snapshot().session,null);
});

test('Cloud Lyrics Auto publish needs two finalized matching turns',async()=>{
 const {WorshipLibrary}=await import('../src/worship-library.js');const {ListeningSessions}=await import('../src/listening-session.js');const library=new WorshipLibrary(':memory:');let published=0,now=10000;const sessions=new ListeningSessions(library,()=>published++,()=>now);
 try{const song=library.saveSong({title:'Grace',sections:[{id:'chorus',label:'Chorus',text:'Your grace surrounds us in the morning light and carries us home'}]});const lease=sessions.start('lyrics','user',{provider:'assemblyai',mode:'automatic',commands:false,language:'en'});
 const accept=(seq:number,final:boolean)=>sessions.accept('lyrics',lease.id,'user',seq,'lyrics',song.sections[0].text,0,library.workspace('lyrics').revision,undefined,final,final);
 accept(0,true);assert.equal(published,0);accept(1,false);assert.equal(published,0);now+=4000;accept(2,true);assert.equal(published,1);
 }finally{library.close();}
});

test('Mode changes preserve the lease and options but require fresh song confirmation',async()=>{
 const {WorshipLibrary}=await import('../src/worship-library.js');const {ListeningSessions}=await import('../src/listening-session.js');
 const library=new WorshipLibrary(':memory:');let published=0,now=10000;const sessions=new ListeningSessions(library,()=>published++,()=>now);
 try{
  const song=library.saveSong({title:'Grace',sections:[{id:'chorus',label:'Chorus',text:'Your grace surrounds us in the morning light and carries us home'}]});
  const lease=sessions.start('lyrics','user',{provider:'assemblyai',mode:'automatic',commands:true,followReading:true,language:'en'});
  const accept=(seq:number)=>sessions.accept('lyrics',lease.id,'user',seq,'lyrics',song.sections[0].text,0,library.workspace('lyrics').revision,undefined,true,true);
  accept(0);assert.equal(published,0);
  sessions.setMode('lyrics',lease.id,'user','assisted');const armed=sessions.setMode('lyrics',lease.id,'user','automatic');
  assert.equal(armed.id,lease.id);assert.equal(armed.commands,true);assert.equal(armed.followReading,true);
  accept(1);assert.equal(published,0,'Evidence collected before switching is not reused to arm publication');
  now+=4000;accept(2);assert.equal(published,1);
 }finally{library.close();}
});
