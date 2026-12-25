import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import express from 'express';
import WebSocket from 'ws';
import type {AssemblyTurn} from '../src/assemblyai-stream.js';
import type {RelayHandle} from '../src/ws.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('explicit channel links gate matching, auto publish and source lifetime',async t=>{
 const directory=await testTempDir('lumen-listening-links-');process.env.LUMEN_DATA_DIR=directory;
 const {CONTENT_FILE}=await import('../src/paths.js');
 const {initDb}=await import('../src/db.js'),db=initDb();
 const {login}=await import('../src/auth.js');
 const headers={Cookie:`lumen_session=${login('admin','admin')!.sessionId}`,'Content-Type':'application/json'};
 await fs.writeFile(CONTENT_FILE,JSON.stringify({version:2,channels:[{id:'source',kind:'scripture'},{id:'target',kind:'scripture'},{id:'lyrics',kind:'lyrics'},{id:'notes',kind:'notes',playlistId:'notes'}],playlists:[{id:'notes',items:[{id:'note',type:'notes',title:'Note',body:'',layout:'statement'}]}]}));
 const {SharedListeningHub}=await import('../src/shared-listening.js'),shared=new SharedListeningHub();
 let turn!:(value:AssemblyTurn)=>void,finishes=0,closes=0;
 const {createWorship}=await import('../src/worship.js');
 const worship=await createWorship({setAuthoritativeChannel(){},injectRemote(){}} as unknown as RelayHandle,shared,{key:async()=> 'test',createStream:(_key,onTurn)=>{turn=onTurn;return {connected:Promise.resolve(),send(){},finish(){finishes++;},close(){closes++;}};}});
 const {createNotes}=await import('../src/notes.js');
 const notes=createNotes({shared,library:worship.library,listener:worship.listener,otherListeningActive:worship.hasActiveListening});
 const app=express();app.use(express.json());app.use('/api',shared.router,worship.router,notes.router);
 const server=http.createServer(app);server.on('upgrade',(req,socket,head)=>worship.cloudWss.handleUpgrade(req,socket,head,ws=>worship.cloudWss.emit('connection',ws,req)));
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
 let socket:WebSocket|undefined;
 t.after(async()=>{socket?.terminate();notes.close();shared.close();worship.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));db.close();await fs.rm(directory,{recursive:true,force:true});});
 const wait=async(check:()=>boolean)=>{for(let i=0;i<400;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');};
 const start=await fetch(`${base}/api/worship/channels/source/listening`,{method:'POST',headers:{...headers,Origin:base},body:JSON.stringify({provider:'assemblyai',mode:'automatic'})});assert.equal(start.status,200);const lease=await start.json();
 socket=new WebSocket(`${base.replace('http:','ws:')}/worship/listening/stream?channel=source&session=${lease.id}`,{headers:{...headers,Origin:base}});
 await wait(()=>shared.snapshot().session?.state==='listening');
 assert.deepEqual(shared.snapshot().session?.linkedChannels,[{channelId:'source',kind:'scripture',mode:'automatic'}]);
 const endpoint=(id:string)=>`${base}/api/worship/channels/${id}/listening`;
 const link=(id:string,mode='assisted',followReading=false)=>fetch(`${endpoint(id)}/link`,{method:'POST',headers,body:JSON.stringify({sessionId:lease.id,mode,followReading})});
 const unlink=(id:string)=>fetch(`${endpoint(id)}/link?session=${lease.id}`,{method:'DELETE',headers});
 const get=(id:string)=>fetch(`${endpoint(id)}/shared-result?session=${lease.id}`,{headers});
 const follow=(id:string,followReading:boolean)=>fetch(`${endpoint(id)}/link`,{method:'PATCH',headers,body:JSON.stringify({sessionId:lease.id,followReading})});
 for(const enabled of [true,false]){
  assert.equal((await follow('source',enabled)).status,200);
  assert.equal(!!shared.snapshot().session?.followReading,enabled);
  assert.equal(!!shared.snapshot().session?.linkedChannels.find(link=>link.channelId==='source')?.followReading,enabled);
  assert.equal(shared.snapshot().session?.mode,'automatic');assert.equal(shared.snapshot().session?.id,lease.id);
 }
 const emit=(order:number,verse:number,confidence=1)=>turn({type:'Turn',turn_order:order,end_of_turn:true,transcript:`John chapter three verse ${verse}`,words:[{text:'citation',start:0,end:100,confidence}]});
 assert.equal((await get('lyrics')).status,409);
 assert.equal((await link('lyrics')).status,200);emit(0,16);
 assert.equal((worship.library.workspace('source').live?.selection as any).verse,16);
 assert.equal(worship.library.workspace('target').live,null);
 // A tap that is refused (someone else changed the channel first) must change nothing, listening included.
 const late={type:'take' as const,selection:{kind:'scripture' as const,versionId:'KJV',book:43,chapter:3,verse:1}},automatic=()=>shared.snapshot().session?.linkedChannels.find(link=>link.channelId==='source')?.mode;
 const refused=await fetch(`${base}/api/worship/channels/source/command`,{method:'POST',headers,body:JSON.stringify({revision:0,command:late})});assert.equal(refused.status,409);
 assert.equal(automatic(),'automatic','A refused desktop command leaves listening on');
 assert.throws(()=>worship.mobile.command('source',0,late,()=>{}));
 assert.equal(automatic(),'automatic','A refused phone command leaves listening on');
 assert.equal((await unlink('source')).status,200);assert.equal(finishes,0);
 emit(1,17);assert.equal((worship.library.workspace('source').live?.selection as any).verse,16,'Unlinked source cannot publish');
 assert.equal((await get('source')).status,409);
 // Manual actions in the original source do not stop other channels' audio.
 const source=worship.library.workspace('source');
 const manual=await fetch(`${base}/api/worship/channels/source/command`,{method:'POST',headers,body:JSON.stringify({revision:source.revision,command:{type:'take',selection:{kind:'scripture',versionId:'KJV',book:43,chapter:3,verse:18}}})});assert.equal(manual.status,200);assert.equal(closes,0);assert(!shared.linked(lease.id,'source'));
 assert.equal((await link('target','automatic',true)).status,200);assert.equal((await(await get('target')).json()).result,null,'Link does not replay old speech');
 emit(2,17,.4);assert.equal(worship.library.workspace('target').live,null,'Linked target retains confidence safety');
 const interim={type:'Turn' as const,turn_order:3,end_of_turn:false,transcript:'John chapter three verse seventeen'};
 turn(interim);await new Promise(r=>setTimeout(r,320));turn(interim);
 assert.equal((await(await get('target')).json()).result.candidate?.reference,'John 3:17 · KJV','Linked Scripture preserves provisional settle behavior');
 assert.equal(worship.library.workspace('target').live,null);
 emit(3,17);assert.equal((worship.library.workspace('target').live?.selection as any).verse,17,'Linked Scripture consumes source words');
 const revision=worship.library.workspace('target').revision;
 for(let i=0;i<5;i++)assert.equal((await(await get('target')).json()).result.workspace.channelId,'target');
 assert.equal(worship.library.workspace('target').revision,revision,'Result GET is cached and cannot publish');
 for(const enabled of [false,true]){
  assert.equal((await follow('target',enabled)).status,200);
  assert.equal(!!shared.snapshot().session?.linkedChannels.find(link=>link.channelId==='target')?.followReading,enabled);
  assert.equal(shared.snapshot().session?.linkedChannels.find(link=>link.channelId==='target')?.mode,'automatic');
  assert.equal(worship.library.workspace('target').revision,revision,'Toggling does not replay cached speech');
 }
 assert.equal((await follow('source',true)).status,409,'Toggling cannot relink an unlinked source');
 assert.equal((await follow('lyrics',true)).status,422,'Follow reading is restricted to Scripture');
 for(const mode of ['assisted','automatic']){
  const changed=await fetch(`${endpoint('target')}/link`,{method:'PATCH',headers,body:JSON.stringify({sessionId:lease.id,mode})});assert.equal(changed.status,200);
  assert.equal(shared.snapshot().session?.linkedChannels.find(link=>link.channelId==='target')?.mode,mode);
  assert.equal(shared.snapshot().session?.linkedChannels.find(link=>link.channelId==='target')?.followReading,true);
  assert.equal(worship.library.workspace('target').revision,revision,'Mode change does not replay cached Cloud results');
 }
 assert.equal(finishes,0);assert.equal(closes,0);assert.equal(shared.snapshot().session?.id,lease.id);
 // Natural navigation is evaluated in the linked destination's own context,
 // even while the microphone's source channel is unlinked.
 const speak=(order:number,text:string)=>turn({type:'Turn',turn_order:order,end_of_turn:true,transcript:text,words:[{text,start:0,end:100,confidence:1}]});
 speak(4,"Let's move on to the next verse");assert.equal((worship.library.workspace('target').live?.selection as any).verse,18);
 speak(5,'go back');assert.equal((worship.library.workspace('target').live?.selection as any).verse,17);
 const target=worship.library.workspace('target');
 const takeover=await fetch(`${base}/api/worship/channels/target/command`,{method:'POST',headers,body:JSON.stringify({revision:target.revision,command:{type:'take',selection:target.live!.selection}})});assert.equal(takeover.status,200);
 assert.equal(shared.snapshot().session?.linkedChannels.find(link=>link.channelId==='target')?.mode,'assisted');
 speak(6,'next verse');assert.equal((worship.library.workspace('target').live?.selection as any).verse,17,'Manual takeover disarms linked follow reading');
 assert.equal((await link('target','automatic',true)).status,200);
 speak(7,worship.library.workspace('target').live!.text);assert.equal((worship.library.workspace('target').live?.selection as any).verse,18,'Linked follow reading advances the destination independently');
 const note=await fetch(`${base}/api/notes/channels/notes/items/note/listening/link`,{method:'POST',headers,body:JSON.stringify({sessionId:lease.id})});assert.equal(note.status,200);
 await unlink('lyrics');await unlink('target');assert.equal(finishes,0,'Notes alone keeps the one stream connected');
 emit(8,19);assert.equal((worship.library.workspace('target').live?.selection as any).verse,18,'Detached target stops matching');
 await fetch(`${base}/api/notes/channels/notes/items/note/listening/link`,{method:'DELETE',headers});
 assert.equal(finishes,1,'Last linked destination automatically stops listening');assert.equal(shared.snapshot().session?.state,'finishing');
 emit(9,16);await wait(()=>shared.snapshot().session===null);assert.equal(closes,1);
});
