import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createListeningHandler,tokenPolicy} from '../../supabase/functions/lumen-listening/handler.ts';
import {cloudAvailability} from '../src/assemblyai-bridge.js';
import {cloudListeningOptions,createStreamCounter} from '../src/cloud-listening.js';

const proof={deviceId:randomUUID(),secret:'a'.repeat(64)};
const request=(action='status',body:unknown=proof)=>new Request(`https://service.example/lumen-listening/${action}`,{method:'POST',body:JSON.stringify(body)});
test('fresh activated installation checks access without minting; only start obtains a restricted token',async()=>{
  let minted=0;const checks:boolean[]=[];
  const handler=createListeningHandler({key:()=> 'server-only-key',authorize:async(device,hash,mint)=>{
    assert.equal(device,proof.deviceId);assert.equal(hash,createHash('sha256').update(proof.secret).digest('hex'));checks.push(mint);return {available:true};
  },fetch:async(url,init)=>{
    minted++;assert.equal(url,'https://token.assemblyai.com/v1/token');assert.equal((init?.headers as any).Authorization,'server-only-key');
    const body=JSON.parse(String(init?.body));assert.deepEqual(body,tokenPolicy);
    assert.equal(body.expires_in_seconds,15);assert.equal(body.max_session_duration_seconds,10800);
    for(const product of ['tts','sync','dictation','speech_to_speech','llm_gateway'])assert.equal(body.access[product].enabled,false);
    return Response.json({token:'short-lived-stream-token',extra:'do not expose'});
  }});
  const status=await handler(request());assert.equal(status.headers.get('cache-control'),'no-store');assert.deepEqual(await status.json(),{available:true});assert.equal(minted,0);
  const start=await handler(request('token'));assert.deepEqual(await start.json(),{token:'short-lived-stream-token',expiresInSeconds:15,maxSessionSeconds:10800});assert.equal(minted,1);assert.deepEqual(checks,[false,false,true]);
});
test('invalid, revoked, expired, suspended and rate-limited installations cannot obtain provider credentials',async()=>{
  let lookups=0,fetches=0;let denial={status:403,error:'Activation is not active.'};
  const handler=createListeningHandler({key:()=> 'secret',authorize:async()=>{lookups++;return denial;},fetch:async()=>{fetches++;throw Error('must not run');}});
  for(const body of [null,{}, {...proof,secret:'wrong'}, {...proof,deviceId:'wrong'}])assert.equal((await handler(request('token',body))).status,401);
  assert.equal(lookups,0);
  for(const status of [403,429]){denial={status,error:'Not available.'};assert.equal((await handler(request('token'))).status,status);}
  assert.equal(fetches,0);
  assert.equal((await handler(new Request('https://service.example/status'))).status,405);
  assert.equal((await handler(request('other'))).status,404);
  assert.equal((await handler(request('token',{...proof,extra:'x'.repeat(2000)}))).status,413);
});
test('missing server configuration and upstream failures fail closed without leaking secrets',async()=>{
  const empty=createListeningHandler({key:()=>undefined,authorize:async(_id,_hash,mint)=>{assert.equal(mint,false);return {available:true};}});
  assert.equal((await empty(request('token'))).status,503);
  for(const provider of [async()=>Response.json({error:'private-provider-detail',key:'private-key'},{status:401}),async()=>{throw Error('private-key');},async()=>Response.json({unexpected:'private-key'})]){
    const handler=createListeningHandler({key:()=> 'private-key',authorize:async()=>({available:true}),fetch:provider});
    const response=await handler(request('token'));assert.equal(response.status,503);assert(!/private/.test(await response.text()));
  }
});
test('managed readiness uses entitlement and never calls the token issuer',async()=>{
  let issued=0;const options={key:async()=>{issued++;return 'token';},availability:async()=>({available:true})};
  assert.deepEqual(await cloudAvailability(options),{available:true});assert.equal(issued,0);
  assert.deepEqual(await cloudAvailability({key:async()=>''}),{available:false});
});
test('fresh Macs use workspace access; existing explicit credentials and development installs remain compatible',async()=>{
  let checks=0,tokens=0;
  const access={managed:true,listeningStatus:async()=>{checks++;return {available:true};},listeningToken:async()=>{tokens++;return 'temporary';}};
  const fresh=cloudListeningOptions(access,async()=> '');
  assert.deepEqual(await cloudAvailability(fresh),{available:true});assert.equal(checks,1);assert.equal(tokens,0);
  assert.equal(await fresh.key!(),'temporary');assert.equal(tokens,1);
  const existing=cloudListeningOptions(access,async()=> 'existing-station-key');
  assert.deepEqual(await cloudAvailability(existing),{available:true});assert.equal(await existing.key!(),'existing-station-key');
  assert.equal(checks,1);assert.equal(tokens,1);
  assert.deepEqual(cloudListeningOptions({...access,managed:false}),{});
});
test('a reconnect of a running session is marked as continuing, and open Cloud streams are counted',async()=>{
  const continued:boolean[]=[],streams=createStreamCounter();
  const options=cloudListeningOptions({managed:true,listeningStatus:async()=>({available:true}),listeningToken:async(continuing=false)=>{continued.push(continuing);return 'temporary';}},async()=>'',streams);
  await options.key!('session-a');await options.key!('session-a');await options.key!('session-b');await options.key!();
  assert.deepEqual(continued,[false,true,false,false],'only a second token for the same session continues it');
  const first=options.streamOpened!(),second=options.streamOpened!();
  assert.equal(streams.count(),2);first();first();assert.equal(streams.count(),1,'closing twice counts once');second();assert.equal(streams.count(),0);
});
test('the server is told when a token continues a running session',async()=>{
  const seen:[boolean,boolean][]=[];
  const handler=createListeningHandler({key:()=> 'k',authorize:async(_d,_h,mint,continuing)=>{seen.push([mint,continuing]);return {available:true};},fetch:async()=>Response.json({token:'t'})});
  const post=(body:unknown)=>handler(new Request('https://example.test/lumen-listening/token',{method:'POST',body:JSON.stringify(body)}));
  assert.equal((await post({...proof,continue:true})).status,200);
  assert.deepEqual(seen,[[false,true],[true,true]]);
  assert.equal((await post({...proof,continue:'yes'})).status,400,'only a true/false flag is accepted');
  seen.length=0;assert.equal((await post(proof)).status,200);assert.deepEqual(seen,[[false,false],[true,false]]);
});
test('the database sets the plan\'s provider key and shortens a session in its grace period',async()=>{
  const start=async(reservation:object)=>{
    const keys:unknown[]=[];let sent=0;
    const handler=createListeningHandler({key:plan=>{keys.push(plan);return 'k';},authorize:async()=>({available:true,...reservation}),fetch:async(_url,init)=>{sent=JSON.parse(String(init?.body)).max_session_duration_seconds;return Response.json({token:'t'});}});
    const body=await(await handler(request('token'))).json();assert.equal(body.maxSessionSeconds,sent);return [keys[0],sent];
  };
  assert.deepEqual(await start({plan:'free',maxSessionSeconds:1200}),['free',1200]);
  assert.deepEqual(await start({}),[undefined,10800],'a database without the limits migration');
  for(const maxSessionSeconds of [0,59,99999,1.5,null])assert.equal((await start({maxSessionSeconds}))[1],10800);
});
