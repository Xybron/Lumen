// Run against the exact packaged backend, not the developer checkout with .env.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const root=path.resolve(import.meta.dirname,'../..');
const backend=path.resolve(process.env.LUMEN_TEST_BACKEND||path.join(root,'desktop/dist/mac-arm64/Lumen.app/Contents/Resources/lumen/backend/dist/server.js'));
const appRoot=path.resolve(path.dirname(backend),'../..');
await assert.rejects(fs.stat(path.join(appRoot,'.env')),/ENOENT/);
const directory=await fs.mkdtemp(path.join(os.tmpdir(),'lumen-update-browser-listening-'));
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(LUMEN_|ASSEMBLYAI_|OPENAI_|SUPABASE_|VPS_|NODE_OPTIONS$)/i.test(key)));
const base='http://127.0.0.1:3537';let logs='',cookie='',sequence=0;
const server=spawn(process.execPath,['backend/test/distribution-browser-fixture.mjs'],{cwd:root,env:{...env,LUMEN_TEST_BACKEND:backend,LUMEN_DISTRIBUTION:'1',LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base,HOST:'127.0.0.1',PORT:'3537'},stdio:['ignore','pipe','pipe','ipc']});
server.stdout.on('data',d=>logs+=d);server.stderr.on('data',d=>logs+=d);
const change=async value=>{const id=++sequence;return new Promise(resolve=>{const onMessage=m=>{if(m.ack===id){server.off('message',onMessage);resolve(m);}};server.on('message',onMessage);server.send({...value,id});});};
const request=async(route,body,method=body===undefined?'GET':'POST')=>{const response=await fetch(base+'/api/'+route,{method,headers:{'Content-Type':'application/json',Cookie:cookie},body:body===undefined?undefined:JSON.stringify(body)});if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;};
try{
 await new Promise((resolve,reject)=>{server.on('message',m=>{if(m.ready)resolve();});server.once('exit',()=>reject(Error('Fixture failed: '+logs)));setTimeout(()=>reject(Error('Fixture startup timed out')),25000).unref();});
 await request('access/signin',{email:'fixture@example.invalid',password:'fixture-password'});await request('access/activate',{});await request('access/enter',{});
 await assert.rejects(fs.stat(path.join(directory,'.env')),/ENOENT/);
 assert.equal((await request('worship/listening/status')).assemblyai.available,true);
 assert.equal((await change({})).cloudTokens,0,'readiness never requests a provider credential');
 const channels=[{id:'scripture',kind:'scripture'},{id:'notes',kind:'notes'}];
 await request('content',{version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},channels:channels.map(c=>({...c,name:c.id,playlistId:c.id+'-deck',defaultMode:'manual'})),playlists:channels.map(c=>({id:c.id+'-deck',name:c.id,items:c.kind==='notes'?[{id:'note',type:'notes',title:'Test note',body:'Keep this draft',layout:'key-points'}]:[]}))},'PUT');
 for(const route of ['worship/channels/scripture/listening','notes/channels/notes/items/note/listening']){
  const lease=await request(route,{provider:'assemblyai',mode:'assisted'});
  assert.equal(lease.provider,'assemblyai');
  assert.equal((await change({})).cloudTokens,0,'HTTP preflight waits for an authenticated audio connection before minting');
  await request(route+(route.startsWith('notes')?'?session='+lease.id:''),undefined,'DELETE');
 }
 await change({online:false});const offline=await request('worship/listening/status');assert.equal(offline.assemblyai.available,false);assert.match(offline.assemblyai.reason,/internet/);
 await change({online:true,cloudDenied:true});const denied=await request('worship/listening/status');assert.equal(denied.assemblyai.available,false);assert.match(denied.assemblyai.reason,/active workspace/);
 const stats=await change({cloudDenied:false});assert(stats.cloudChecks>=3);
 assert.equal((await request('worship/listening/status')).assemblyai.available,true);
 console.log(JSON.stringify({passed:true,packagedBackend:true,freshStation:true,providerConfiguration:false,cloudChecks:stats.cloudChecks,providerTokens:stats.cloudTokens,checked:['activation','Notes start','Scripture start','offline','revocation','recovery']}));
}finally{if(server.exitCode===null){server.kill('SIGTERM');await once(server,'exit');}await fs.rm(directory,{recursive:true,force:true});}
