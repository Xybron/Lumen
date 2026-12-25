import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { distribution } from '../../shared/distribution.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('managed onboarding, approval, offline restart, update gate and production continuity', async t => {
  const directory=await testTempDir('lumen-access-test-');
  process.env.LUMEN_DATA_DIR=directory; process.env.LUMEN_DISTRIBUTION='1';
  const {initDb,getDb}=await import('../src/db.js'); const {DistributionAccess}=await import('../src/distribution-access.js');
  const {identityRouter}=await import('../src/identity-routes.js');
  initDb();
  assert.equal((getDb().prepare('SELECT COUNT(*) n FROM users').get() as any).n,0,'managed installs never seed admin/admin');
  const keys=generateKeyPairSync('ed25519'), originalKey=distribution.publicKey; distribution.publicKey=keys.publicKey.export({type:'spki',format:'pem'}) as string;
  const owner=randomUUID(), workspace={id:randomUUID(),name:'Test Church',location:'Accra',owner_id:owner,license_status:'pending'};
  const signed=(data:unknown)=>{const payload=Buffer.from(JSON.stringify(data)).toString('base64url');return {payload,signature:sign(null,Buffer.from(payload),keys.privateKey).toString('base64url')}};
  let plan: 'free'|'pro' = 'pro', proExpiresAt: number|null = null, upgradeCalls=0, proTime: any = undefined, lastRenew: any = null, lastListening: any = null;
  let dropReleaseReply=false, releaseStarted: (()=>void)|undefined, releaseReplyGate: Promise<void>|undefined;
  const nativeFetch=globalThis.fetch; let cloudStarts=0, online=true, revoked=false, releaseCalls=0, releasedId='', activeId='', cloudWorkspace:any=null, currentRelease:any=null, cookie='';
  globalThis.fetch=async (input,init) => {
    const url=String(input); if(!url.startsWith(distribution.url)) return nativeFetch(input,init);
    if(!online) throw new Error('offline');
    const body=init?.body?JSON.parse(String(init.body)):{};
    const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
    if(url.includes('/lumen-authoring/')) {
      assert.equal(body.deviceId,activeId);assert.match(body.secret,/^[a-f0-9]{64}$/);assert.equal(body.operation,'notes-cleanup');
      if(revoked)return json({error:'Authoring requires an active workspace.'},403);
      return json({result:{text:'A clean note.'},model:'gpt-4.1-mini'});
    }
    if(url.includes('/lumen-remote/')) {
      assert.equal(body.deviceId,activeId);assert.match(body.secret,/^[a-f0-9]{64}$/);assert.equal(body.route,'the-route');
      return revoked?json({error:'Activate this computer again.'},403):json({pass:'for this route'});
    }
    if(url.includes('/lumen-listening/')) {
      assert.equal(body.deviceId,activeId);assert.match(body.secret,/^[a-f0-9]{64}$/);lastListening=body;
      if(revoked)return json({error:'Cloud listening requires an active workspace.'},403);
      if(url.endsWith('/token')){cloudStarts++;return json({token:'ephemeral-listening-token'});}
      return json({available:true});
    }
    if(url.includes('/releases?')) return json(signed({kind:'release',issuer:distribution.issuer,platform:process.platform,arch:process.arch,channel:'stable',checkedAt:Math.floor(Date.now()/1000),release:currentRelease}));
    if(url.includes('/token?')) return json({access_token:'test-only',user:{id:owner,email_confirmed_at:new Date().toISOString()}});
    if(url.endsWith('/upgrade-status')||url.endsWith('/upgrade-request')) {
      assert.equal(body.deviceId,activeId);assert.match(body.secret,/^[a-f0-9]{64}$/);
      if(url.endsWith('/upgrade-request'))upgradeCalls++;
      return json({request:upgradeCalls?{id:'request',status:'pending',requestedAt:new Date().toISOString(),reviewedAt:null}:null,alreadyPro:plan==='pro'});
    }
    if(url.endsWith('/workspace')) {if(body.name) cloudWorkspace={...workspace,name:body.name};return json({workspace:cloudWorkspace});}
    if(url.endsWith('/release')) { releaseCalls++; releasedId=body.deviceId; if(activeId===body.deviceId)activeId='';releaseStarted?.();await releaseReplyGate;if(dropReleaseReply)throw Error('Response lost after server commit');return json({released:true}); }
    if(url.endsWith('/activate')||url.endsWith('/renew')) {
      if(body.deviceId===releasedId)return json({error:'Released'},403);
      if(activeId && activeId!==body.deviceId)return json({error:'Release the previous computer first'},409);
      activeId=body.deviceId;if(url.endsWith('/renew'))lastRenew=body;
      if(revoked) return json({error:'Activation revoked'},403);
      if(cloudWorkspace?.license_status!=='approved') return json({error:'Pending approval'},409);
      return json({lease:signed({kind:'license',issuer:distribution.issuer,version:1,plan,proExpiresAt,...(proTime!==undefined?{proTime}:{}),workspaceId:workspace.id,ownerId:owner,deviceId:body.deviceId,name:workspace.name,location:workspace.location,issuedAt:Math.floor(Date.now()/1000),expiresAt:Math.floor(Date.now()/1000)+30*86400})});
    }
    return json({verifyEmail:true});
  };
  const station={id:randomUUID(),createdAt:new Date().toISOString(),mode:'local' as const};
  let access=new DistributionAccess(directory,station as any);await access.init();
  const app=express();app.use(express.json());app.use('/api',(req,res,next)=>access.router(req,res,next));app.use('/api',identityRouter);app.use('/api',(req,res,next)=>access.middleware(req,res,next));app.get('/api/library',(_req,res)=>res.json({ok:true}));app.get('/api/production',(_req,res)=>{try{access.assertProduction();res.json({ok:true});}catch{res.status(402).json({error:'production blocked'});}});app.post('/api/studio/engine/start',(_req,res)=>res.json({ok:true}));
  for (const route of ['/worship/cleanup','/notes/channels/test/items/test/recap/generate','/notes/channels/test/items/test/recap/social','/notes/channels/test/items/test/listening','/worship/channels/test/listening','/worship/channels/test/listening/link','/notes/channels/test/items/test/recap/export','/notes/channels/test/items/test/listening/heartbeat']) app.post('/api'+route,(_req,res)=>res.json({ok:true}));
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async()=>{access.close();globalThis.fetch=nativeFetch;distribution.publicKey=originalKey;await new Promise<void>(r=>server.close(()=>r()));getDb().close();delete process.env.LUMEN_DISTRIBUTION;await fs.rm(directory,{recursive:true,force:true});});
  const request=async(route:string,body?:unknown)=>{const res=await nativeFetch(base+'/api/'+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:body===undefined?undefined:JSON.stringify(body)});const sessionCookie=res.headers.getSetCookie().find(value=>value.startsWith('lumen_session='));if(sessionCookie)cookie=sessionCookie.split(';')[0];return {status:res.status,body:await res.json()};};
  const settled=async()=>{for(let i=0;i<100;i++){const s=await request('access/status');if(!s.body.checking)return s.body;await new Promise(r=>setTimeout(r,10));}throw new Error('check timeout')};
  await settled();assert.equal((await request('production')).status,402);
  const remotePass=()=>access.remoteRequest('pass',{route:'the-route'},AbortSignal.timeout(5000)) as Promise<any>;
  await assert.rejects(remotePass(),{status:403});assert.deepEqual([access.remoteReady().ok,access.remoteReady().reason],[false,'closed']);
  assert.equal((await access.listeningStatus()).available,false);
  await assert.rejects(access.listeningToken(),/Activate this computer/);
  await assert.rejects(access.authoring('notes-cleanup',{text:'note',action:'clean'}),/Activate this computer/);
  assert.equal((await request('access/enter',{})).status,401);
  assert.equal((await request('access/signin',{email:'church@example.com',password:'test-password'})).status,200);
  assert.equal((await request('access/workspace',{name:'Test Church',location:'Accra'})).status,200);
  assert.equal((await request('access/activate',{})).status,409);
  assert.equal((await request('production')).status,402);
  cloudWorkspace.license_status='approved';
  assert.equal((await request('access/activate',{})).status,200);
  assert.equal((await request('access/enter',{})).status,200);
  assert.equal((await request('production')).status,200);
  assert.equal((await request('users',{username:'extra',password:'pass'})).status,403);
  await assert.rejects(fs.stat(path.join(directory,'.env')),/ENOENT/);
  assert.deepEqual(await access.listeningStatus(),{available:true});assert.equal(cloudStarts,0);
  assert.equal(await access.listeningToken(),'ephemeral-listening-token');assert.equal(cloudStarts,1);
  assert(!(await fs.readFile(path.join(directory,'activation.json'),'utf8')).includes('ephemeral'));
  assert.deepEqual(await access.authoring('notes-cleanup',{text:'note',action:'clean'}),{result:{text:'A clean note.'},model:'gpt-4.1-mini'});
  plan='free'; await request('access/check',{});
  assert.equal((await request('access/status')).body.plan,'free');
  assert.equal((await request('production')).status,200,'Free keeps production available');
  assert.equal(access.hasFeature('remote'),false);
  assert.equal((await remotePass()).pass,'for this route','a phone needs the relay to hear that the remote is paused');
  assert.equal(access.remoteReady().reason,'plan');assert.throws(access.assertRemote,/Lumen Pro/);
  assert.equal((await nativeFetch(base+'/api/access/upgrade-request',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed:true})})).status,401);
  assert.equal((await request('access/upgrade-status',{})).body.request,null);
  assert.equal((await request('access/upgrade-request',{})).status,400);
  assert.equal(upgradeCalls,0,'opening status or missing confirmation cannot submit');
  assert.equal((await request('access/upgrade-request',{confirmed:true})).body.request.status,'pending');
  assert.equal(upgradeCalls,1);assert.equal(access.hasFeature('remote'),false,'request is not a Pro entitlement');

  for(const route of ['worship/cleanup','notes/channels/test/items/test/recap/generate','notes/channels/test/items/test/recap/social','notes/channels/test/items/test/listening','worship/channels/test/listening','worship/channels/test/listening/link']) assert.equal((await request(route,{})).status,402,route);
  assert.equal((await request('notes/channels/test/items/test/recap/export',{})).status,200,'saved creations remain exportable');
  assert.equal((await request('notes/channels/test/items/test/listening/heartbeat',{})).status,200,'an admitted listener can finish');
  await assert.rejects(access.listeningToken(),/Lumen Pro/);
  await assert.rejects(access.authoring('notes-cleanup',{text:'note',action:'clean'}),/Lumen Pro/);
  // Free with Pro time: Pro works while time is left and locks at zero.
  const now=Math.floor(Date.now()/1000);
  proTime={allowanceSeconds:86400,usedSeconds:3600,graceSeconds:10800,graceUntil:null,aiQuickSeconds:60,aiLongSeconds:300,cloudPaused:false,resetsAt:now+86400};
  await request('access/check',{});
  assert.deepEqual(lastRenew.usage,{proSeconds:0,cloudListenSeconds:0},'renewal reports the Pro time counters');
  let status=(await request('access/status')).body;
  assert.equal(status.plan,'free');assert.equal(status.proTime.remainingSeconds,82800);assert.equal(status.proTime.aiLongMinutes,5);assert.equal(status.fairUse,null);
  assert.equal(access.hasFeature('remote'),true,'Pro time unlocks Pro on Free');
  assert.notEqual((await request('worship/channels/test/listening',{})).status,402,'Listen starts with Pro time');
  assert.equal(await access.listeningToken(),'ephemeral-listening-token');assert.equal(lastListening.continue,undefined);
  await access.listeningToken(true);assert.equal(lastListening.continue,true,'a reconnect says so, so limits never cut it off');
  proTime={...proTime,usedSeconds:86400};await request('access/check',{});
  status=(await request('access/status')).body;
  assert.equal(status.proTime.remainingSeconds,0);assert.equal(access.hasFeature('listen'),false,'nothing running: no grace');
  const locked=await request('worship/channels/test/listening',{});
  assert.equal(locked.status,402);assert.match(locked.body.error,/free Pro time has been used/);
  access.setProTimeProbes({listening:()=>true,cloudStreams:()=>0});
  assert.equal(access.hasFeature('listen'),true,'a session running when time ran out may finish');
  assert.ok((await request('access/status')).body.proTime.graceEndsAt,'grace end is shown');
  access.setProTimeProbes({listening:()=>false,cloudStreams:()=>0});
  proTime={...proTime,usedSeconds:0,cloudPaused:true};await request('access/check',{});
  assert.equal((await request('access/status')).body.proTime.cloudPaused,true,'the budget pause is shown');
  proTime=undefined;
  plan='pro';proExpiresAt=Math.floor(Date.now()/1000)-1;await request('access/check',{});
  assert.equal((await request('access/status')).body.plan,'free','expired Pro falls back to Free');
  assert.equal((await request('production')).status,200);
  proExpiresAt=null;await request('access/check',{});
  assert.equal(access.hasFeature('remote'),true,'refresh applies an upgrade without restarting');
  assert.deepEqual(access.remoteReady(),{ok:true});access.assertRemote();
  revoked=true;await assert.rejects(remotePass(),{status:403,message:'Activate this computer again.'});await assert.rejects(access.authoring('notes-cleanup',{text:'note',action:'clean'}),/active workspace/);assert.equal((await access.listeningStatus()).available,false);await assert.rejects(access.listeningToken(),/active workspace/);revoked=false;
  online=false; access.close();access=new DistributionAccess(directory,station as any);await access.init();
  assert.equal(access.remoteReady().reason,'closed','nobody has opened Lumen since it started');
  await assert.rejects(remotePass(),(error:any)=>error.status===undefined,'no internet is not a refusal');
  online=true;assert.equal((await remotePass()).pass,'for this route','so that phones can be told to open Lumen');online=false;
  assert.equal((await settled()).admitted,true,'cached license and local session permit offline restart');
  await assert.rejects(access.authoring('notes-cleanup',{text:'note',action:'clean'}),/internet/);
  assert.match((await access.listeningStatus()).reason!,/internet/);await assert.rejects(access.listeningToken(),/internet/);
  assert.equal((await request('production')).status,200);
  online=true;currentRelease={platform:process.platform,arch:process.arch,channel:'stable',version:'2.0.0',minimum_version:'2.0.0',download_url:'https://example.com/lumen.dmg',sha256:'a'.repeat(64),notes:'Required',published_at:new Date().toISOString()};
  await request('access/check',{});assert.equal((await request('production')).status,200,'required update cannot stop an admitted session');
  access.close();access=new DistributionAccess(directory,station as any);await access.init();
  assert.equal((await settled()).update.required,true);
  assert.equal(access.remoteReady().reason,'update');
  assert.equal((await request('access/enter',{})).status,402,'next session is gated');
  assert.equal((await request('production')).status,402);
  assert.equal((await request('library')).status,200,'required startup update leaves library accessible');
  assert.equal((await request('studio/engine/start',{})).status,426,'required startup update blocks engine');
  currentRelease=null;await request('access/check',{});await request('access/enter',{});
  revoked=true;await request('access/check',{});assert.equal((await request('production')).status,200,'revocation cannot stop active production');
  access.close();access=new DistributionAccess(directory,station as any);await access.init();await settled();assert.equal((await request('production')).status,402,'revocation survives restart');
  const raw=JSON.parse(await fs.readFile(path.join(directory,'activation.json'),'utf8'));assert.equal(raw.lease,undefined);assert.equal(JSON.stringify(raw).includes('test-password'),false);assert.equal(JSON.stringify(raw).includes('test-only'),false);
  revoked=false; await request('access/signin',{email:'church@example.com',password:'test-password'});
  await request('access/activate',{}); await request('access/enter',{});
  await fs.writeFile(path.join(directory,'operator-notes.txt'),'Preserve this note');
  let busy='Stop the Studio engine.', disconnected=0; const why:string[]=[];
  access.setStationGuards(()=>busy,()=>{disconnected++;});
  assert.equal((await request('access/release',{})).status,409,'active production refuses release');
  assert.equal(releaseCalls,0);assert.equal(access.productionAllowed,true);
  busy='';online=false;
  assert.equal((await request('access/release',{})).status,503,'offline release cannot claim success');
  assert.equal((await request('access/status')).body.releasePending,true);
  assert.equal((await access.listeningStatus()).available,false);await assert.rejects(remotePass(),{status:403});
  assert.equal((await request('studio/engine/start',{})).status,409,'release excludes concurrent start');
  const pendingState=JSON.parse(await fs.readFile(path.join(directory,'activation.json'),'utf8'));
  const expired=JSON.parse(Buffer.from(pendingState.lease.payload,'base64url').toString());expired.issuedAt-=31*86400;expired.expiresAt-=31*86400;pendingState.lease=signed(expired);
  await fs.writeFile(path.join(directory,'activation.json'),JSON.stringify(pendingState));
  access.close();access=new DistributionAccess(directory,station as any);await access.init();await settled();
  assert.equal(access.productionAllowed,false,'pending release survives restart and lease expiry');
  assert.equal((await request('library')).status,200,'pending release preserves access to content');
  access.setStationGuards(()=>null,reason=>{disconnected++;why.push(reason);throw Error('What was shared could not be ended');});online=true;
  assert.equal((await request('access/release',{})).status,200);
  assert.deepEqual([disconnected,why],[1,['release']],'released, even when something in it failed');assert.equal((await request('production')).status,402);
  assert.equal((getDb().prepare('SELECT COUNT(*) n FROM sessions').get() as any).n,0,'release revokes all local sessions');
  const released=JSON.parse(await fs.readFile(path.join(directory,'activation.json'),'utf8'));
  assert.equal(released.lease,undefined);assert.equal(released.complete,false);assert.equal(released.released,true);assert.notEqual(released.deviceId,releasedId,'reactivation gets a new installation identity');
  assert.equal(await fs.readFile(path.join(directory,'operator-notes.txt'),'utf8'),'Preserve this note');
  await request('access/signin',{email:'church@example.com',password:'test-password'});
  assert.equal((await request('access/activate',{})).status,200,'released station can reactivate when license is free');
  assert.equal((await request('access/enter',{})).status,200);

  let entered!:()=>void, resume!:()=>void;
  const serverCommitted=new Promise<void>(resolve=>{entered=resolve});
  releaseStarted=entered;releaseReplyGate=new Promise<void>(resolve=>{resume=resolve});dropReleaseReply=true;
  const inFlight=request('access/release',{});await serverCommitted;
  assert.equal((await request('studio/engine/start',{})).status,409,'a start racing the release network request is rejected');
  resume();assert.equal((await inFlight).status,503,'a lost reply must not claim successful sign out');
  assert.equal((await request('access/status')).body.releasePending,true);
  access.close();access=new DistributionAccess(directory,station as any);await access.init();await settled();
  assert.equal(access.productionAllowed,false,'restart cannot reuse a remotely revoked lease after a lost reply');
  dropReleaseReply=false;assert.equal((await request('access/release',{})).status,200,'idempotent retry confirms the committed release');

});
