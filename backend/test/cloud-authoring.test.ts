import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createAuthoringHandler} from '../../supabase/functions/lumen-authoring/handler.ts';
import {AuthoringAssist} from '../src/authoring-assist.js';
import {generateRecap} from '../src/notes-recap.js';
import {authoringRequest,type AuthoringOperation} from '../../shared/authoring-cloud.js';
const deviceId='12345678-1234-4123-8123-123456789abc',secret='b'.repeat(64);
const source='Courage is not the absence of fear. Today we read Joshua chapter one. Be courageous and care for your neighbour.';
const content={title:'Courage',preacher:'',mainScripture:'Joshua 1',serviceDate:'',sections:[{kind:'summary',heading:'Summary',paragraphs:[source],points:[]}],reviewNotes:[]};
const request=(operation='notes-cleanup',input:unknown={text:'some notes',action:'clean'},extra={})=>new Request('https://example.test/lumen-authoring/generate',{method:'POST',body:JSON.stringify({deviceId,secret,operation,input,...extra})});
test('managed authoring exposes only fixed operations, authenticates before credentials and reserves usage before provider calls',async()=>{
 const calls:string[]=[];let upstream:any;
 const handle=createAuthoringHandler({authorize:async(id,hash,cost)=>{assert.equal(id,deviceId);assert.equal(hash,createHash('sha256').update(secret).digest('hex'));calls.push('authorize:'+cost);return {available:true};},key:async()=>{calls.push('key');return 'provider-test-key';},fetch:async(url,init)=>{calls.push('provider');assert.equal(url,'https://api.openai.com/v1/chat/completions');assert.equal(init?.redirect,'error');upstream=JSON.parse(String(init?.body));return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({text:'Some notes.'})}}]});}});
 const res=await handle(request());assert.equal(res.status,200);assert.deepEqual(calls,['authorize:0','key','authorize:1','provider']);assert.equal(upstream.model,'gpt-6-luna');assert.equal(upstream.store,false);assert.equal(upstream.max_completion_tokens,10000);assert.equal(upstream.reasoning_effort,'none');assert.equal('temperature' in upstream,false);assert.equal('max_tokens' in upstream,false);assert.match(upstream.messages[0].content,/untrusted/);assert.equal((await res.text()).includes('provider-test-key'),false);
 calls.length=0;assert.equal((await handle(request('recap',{transcript:source,metadata:{}}))).status,200);assert.deepEqual(calls,['authorize:0','key','authorize:8','provider']);assert.equal(upstream.response_format.json_schema.strict,true);
 for(const req of [request('arbitrary',{}),request('notes-cleanup',{text:'x',action:'clean',model:'anything'}),request('notes-cleanup',{text:'x'.repeat(20001),action:'clean'}),request('recap',{transcript:'x'.repeat(160001),metadata:{}}),request('recap',{transcript:source,metadata:{url:'https://evil.test'}}),request('lyrics-cleanup',{lines:[5]}),request(undefined,undefined,{model:'different'}),request(undefined,undefined,{secret:'bad'})]){calls.length=0;assert((await handle(req)).status>=400);assert.deepEqual(calls,[]);}
});
test('denied, rate limited, missing credentials and provider failures never expose secrets or source',async()=>{
 let fetched=0,keys=0;
 const fetcher:typeof fetch=async()=>{fetched++;return Response.json({error:'provider-test-key private source'},{status:401});};
 for(const access of [{available:false,status:403},{available:false,status:429}]){
  const h=createAuthoringHandler({authorize:async()=>access,key:async()=>{keys++;return 'test';},fetch:fetcher});assert.equal((await h(request())).status,access.status);
 }assert.equal(keys,0);assert.equal(fetched,0);
 const missing=createAuthoringHandler({authorize:async()=>({available:true}),key:async()=>undefined,fetch:fetcher});assert.equal((await missing(request())).status,503);assert.equal(fetched,0);
 const limited=createAuthoringHandler({authorize:async(_d,_h,cost)=>cost?{status:429}:{available:true},key:async()=>'test',fetch:fetcher});assert.equal((await limited(request())).status,429);assert.equal(fetched,0);
 const h=createAuthoringHandler({authorize:async()=>({available:true}),key:async()=>'test',fetch:fetcher});const res=await h(request());assert.equal(res.status,503);assert(!/provider-test-key|private source/.test(await res.text()));
 for(const choice of [{finish_reason:'length',message:{content:'{}'}},{finish_reason:'stop',message:{refusal:'no'}}]){const incomplete=createAuthoringHandler({authorize:async()=>({available:true}),key:async()=>'test',fetch:async()=>Response.json({choices:[choice]})});assert.equal((await incomplete(request())).status,502);}
});
test('fresh Notes, Lyrics and recap use managed cloud with no local key; lyrics stay faithful and deduplicated',async()=>{
 const ops:string[]=[];
 const remote=async(operation:any,input:any)=>{ops.push(operation);return {model:'gpt-4.1-mini',result:operation==='notes-cleanup'?{text:'Courage is not the absence of fear.'}:operation==='lyrics-cleanup'?{sections:[{label:'Verse 1',lines:[0,1]}]}:content};};
 const assist=new AuthoringAssist({key:async()=>'',openAIKey:async()=>'',remote,fetch:async()=>{throw Error('No direct provider request expected');}});
 assert.equal((await assist.cleanup('notes','courage is not the absence of fear','clean')).text,'Courage is not the absence of fear.');
 const lyrics=await assist.cleanup('lyrics','Me wɔ anidaso\nI will stand\nMe wɔ anidaso\nI will not stand','clean');assert.equal(lyrics.removed,1);assert(lyrics.text.includes('Me wɔ anidaso'));assert(lyrics.text.includes('I will not stand'));assert.equal(lyrics.text.match(/Me wɔ anidaso/g)?.length,1);
 const recap=await generateRecap(source,{}, {key:async()=>'',remote});assert.deepEqual(recap.content,content);assert.equal(recap.hash,createHash('sha256').update(source).digest('hex'));assert.deepEqual(ops,['notes-cleanup','lyrics-cleanup','recap']);
 await assert.rejects(generateRecap(source,{}, {key:async()=>'',remote:async()=>({result:{},model:'test'})}),/incomplete/);
 await assert.rejects(new AuthoringAssist({key:async()=>'',openAIKey:async()=>'',remote:async()=>({result:{sections:[{label:'Verse',lines:[999]}]},model:'test'})}).cleanup('lyrics','Original words','clean'),/original text is unchanged/);
});
test('request and response streams remain bounded without Content-Length',async()=>{
 let calls=0;
 const deps={authorize:async()=>{calls++;return {available:true};},key:async()=>'test',fetch:async()=>new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array(1000001));controller.close();}}))};
 const handle=createAuthoringHandler(deps);
 const huge=new Request('https://example.test/lumen-authoring/generate',{method:'POST',body:new ReadableStream({start(controller){controller.enqueue(new Uint8Array(1000001));controller.close();}}),duplex:'half'} as RequestInit);
 assert.equal((await handle(huge)).status,400);assert.equal(calls,0);
 assert.equal((await handle(request())).status,503);assert.equal(calls,2);
});
test('every authoring request uses the reasoning model settings',()=>{
 const inputs:Record<string,unknown>={
  'notes-cleanup':{text:'Notes',action:'clean'},'lyrics-cleanup':{lines:['Amazing grace']},
  recap:{transcript:'A sermon transcript long enough to recap for the church.',metadata:{title:'',preacher:'',mainScripture:'',serviceDate:''}},
  shorts:{sentences:[{i:0,t:'a',s:0},{i:1,t:'b',s:1},{i:2,t:'c',s:2}],focus:'',durationSeconds:3},
  social:{recap:{title:'Steady faith',preacher:'',mainScripture:'',serviceDate:'',sections:[{kind:'summary',heading:'Summary',paragraphs:['Faith stays steady.'],points:[]}]}},
 };
 for(const [operation,input] of Object.entries(inputs)){
  const request=authoringRequest(operation as AuthoringOperation,input) as Record<string,any>;
  assert.equal(request.model,'gpt-6-luna',operation);assert.equal(request.store,false,operation);
  assert.equal('temperature' in request||'max_tokens' in request,false,operation);
  const reasons=operation==='recap'||operation==='shorts'||operation==='social';
  assert.equal(request.reasoning_effort,reasons?'low':'none',operation);
  assert.ok(request.max_completion_tokens>=(reasons?8000:1000),operation);
 }
});
test('cleaned notes speak to the congregation in every mode, and shortening is not forgotten',()=>{
 for(const [action,task] of [['clean','Clean up punctuation'],['points','Turn the supplied notes into concise key points'],['concise','Shorten these notes']] as const){
  const [system,user]=(authoringRequest('notes-cleanup',{text:'It is my duty to bring my family in line.',action}) as {messages:{role:string;content:string}[]}).messages;
  assert.match(system.content,/speak to the people reading them/,action);assert.match(system.content,/it is your duty/,action);
  assert.match(system.content,/Bible verses stay word for word/,action);assert.match(system.content,/true only of them, is never about the reader/,action);
  assert.equal(system.content.split(task).length-1,action==='clean'?1:2,`${action} gives its task the right number of times`);
  assert.equal(user.content,JSON.stringify({text:'It is my duty to bring my family in line.'}),'the notes stay data');
 }
});
test('a job the provider fails gives its Pro time back; a delivered job keeps it',async()=>{
 const refunds:[number,boolean][]=[],signal=new AbortController();
 const handle=(fetcher:typeof fetch)=>createAuthoringHandler({authorize:async()=>({available:true}),key:async()=>'test',fetch:fetcher,refund:async(_d,_h,cost,spent)=>{refunds.push([cost,spent]);}});
 assert.equal((await handle(async()=>new Response('{}',{status:500}))(request('recap',{transcript:source,metadata:{title:'',preacher:'',mainScripture:'',serviceDate:''}}))).status,503);
 assert.deepEqual(refunds.splice(0),[[8,false]],'a recap the provider refused returns its 5 minutes and leaves the budget');
 assert.equal((await handle(async()=>{throw new TypeError('unreachable');})(request())).status,503);
 assert.deepEqual(refunds.splice(0),[[1,false]],'so does a job that never reached the provider');
 assert.equal((await handle(async()=>Response.json({choices:[{finish_reason:'length',message:{content:'{}'}}]}))(request())).status,502);
 assert.deepEqual(refunds.splice(0),[[1,true]],'an incomplete edit returns its minute, but was billed');
 assert.equal((await handle(async()=>new Response('not json'))(request())).status,503);
 assert.deepEqual(refunds.splice(0),[[1,true]],'so was an unreadable answer');
 const cancelled=handle((_url,init)=>new Promise((_resolve,reject)=>{init!.signal!.addEventListener('abort',()=>reject(init!.signal!.reason));queueMicrotask(()=>signal.abort());}));
 assert.equal((await cancelled(new Request(request(),{signal:signal.signal}))).status,503);
 assert.deepEqual(refunds.splice(0),[[1,true]],'and a job cancelled after it was sent');
 assert.equal((await handle(async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{"text":"ok"}'}}]}))(request())).status,200);
 assert.deepEqual(refunds,[],'a delivered job is not refunded');
});
test('a social set takes four units, or one on a database that does not know four yet',async()=>{
 const social={recap:{title:'Steady faith',preacher:'',mainScripture:'',serviceDate:'',sections:[{kind:'summary',heading:'Summary',paragraphs:['Faith stays steady.'],points:[]}]}};
 for(const upgraded of [true,false]){
  const costs:number[]=[],refunds:number[]=[];
  const handle=createAuthoringHandler({authorize:async(_d,_h,cost)=>{costs.push(cost);return cost===4&&!upgraded?{status:400,error:'Invalid authoring request.'}:{available:true};},key:async()=>'test',refund:async(_d,_h,cost)=>{refunds.push(cost);},fetch:async()=>new Response('{}',{status:500})});
  await handle(request('social',social));
  assert.deepEqual([costs,refunds],upgraded?[[0,4],[4]]:[[0,4,1],[1]]);
 }
});
