// Real LAB API transfer between two disposable stations. Credentials are supplied
// in an owner-only file and are never printed or included in the report.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { distribution } from '../../shared/distribution.js';
const file=process.env.LUMEN_SMOKE_ACCOUNTS_FILE;if(!file)throw Error('Diagnostic accounts file required');
const account=JSON.parse(await fs.readFile(file,'utf8'))[2];if(!account?.email.startsWith('lumen-diagnostic-'))throw Error('Diagnostic account required');
const root=path.resolve(import.meta.dirname,'../..'),parent=await fs.mkdtemp(path.join(os.tmpdir(),'lumen-transfer-check-')),stations=[];
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(LUMEN_|ASSEMBLYAI_|OPENAI_|SUPABASE_|VPS_|NODE_OPTIONS$)/i.test(key)));
async function station(index){const directory=path.join(parent,String(index));await fs.mkdir(directory);const base=`http://127.0.0.1:${3600+index}`,child=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...env,PORT:String(3600+index),HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_DISTRIBUTION:'1',LUMEN_RENDERER_URL:base},stdio:['ignore','ignore','ignore']});const result={base,child,directory,cookie:''};stations.push(result);for(let i=0;i<200;i++){try{const s=await request(result,'access/status');if(s.status===200&&!s.body.checking)return result;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Startup timeout');}
async function request(s,route,body){const response=await fetch(s.base+'/api/'+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Cookie:s.cookie},body:body===undefined?undefined:JSON.stringify(body)});if(response.headers.get('set-cookie'))s.cookie=response.headers.get('set-cookie').split(';')[0];return{status:response.status,body:await response.json()};}
async function act(s,route,body={},expected=200){const r=await request(s,'access/'+route,body);assert.equal(r.status,expected,r.body.error);return r.body;}
try{
 const a=await station(1),b=await station(2);await act(a,'signin',account);await act(a,'activate');await act(a,'enter');await fs.writeFile(path.join(a.directory,'preserved-media.txt'),'Retained');const old=JSON.parse(await fs.readFile(path.join(a.directory,'activation.json'),'utf8'));
 await act(b,'signin',account);assert.ok((await request(b,'access/status')).body.otherComputer);await act(b,'activate',{},409);
 await act(a,'release');assert.equal((await request(a,'access/status')).body.account.signedIn,false);assert.equal((await request(a,'studio')).status,402);assert.equal(await fs.readFile(path.join(a.directory,'preserved-media.txt'),'utf8'),'Retained');
 await act(b,'activate');await act(b,'enter');assert.equal((await request(b,'studio')).status,200);
 const edge=async(action,body)=>fetch(`${distribution.url}/functions/v1/lumen-distribution/${action}`,{method:'POST',headers:{apikey:distribution.publishableKey,'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await edge('renew',{deviceId:old.deviceId,secret:old.secret,appVersion:distribution.version,platform:process.platform,arch:process.arch})).status,403,'old installation cannot renew');
 assert.equal((await edge('release',{deviceId:old.deviceId,secret:'0'.repeat(64)})).status,403,'wrong secret cannot release');
 assert.equal((await edge('release',{deviceId:old.deviceId,secret:old.secret})).status,200,'release retry is idempotent');
 assert.equal((await request(b,'access/check',{})).body.ready,true,'old release retry cannot revoke new machine');
 await act(a,'signin',account);await act(a,'activate',{},409);await act(b,'release');
 console.log(JSON.stringify({ok:true,checks:['Second computer identifies active station and refuses activation','Release signs out and retains local files','Second computer activates after release','Old installation cannot renew','Wrong secret rejected; repeat release does not affect new installation','First computer cannot reactivate while second holds license']},null,2));
}finally{for(const s of stations){if(s.child.exitCode===null){s.child.kill('SIGTERM');await once(s.child,'exit')}}await fs.rm(parent,{recursive:true,force:true});}
