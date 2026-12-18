// Isolated UI/store regression: generated audio and simulated recognition transport.
// Real station routes provide identity/content; no provider call or physical mic.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {skipNotesMigration} from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const dir=await testTempDir('lumen-listening-links-');
await skipNotesMigration(dir);
const port=await new Promise(resolve=>{const probe=net.createServer();probe.listen(0,'127.0.0.1',()=>{const port=probe.address().port;probe.close(()=>resolve(port));});});
const base=`http://127.0.0.1:${port}`;
const environment=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(key)));
let logs='',server,browser,page,stream;
const errors=[],checks=[],writes=[],lookups=[];
let starts=0,sockets=0,noteLinked=false,ended=false,lookupsInFlight=0,maxLookupsInFlight=0,rejectFollow=false,rejectInput=false,packets=0;
const empty=()=>({session:null,result:null,final:false,turn:-1});
let snapshot=empty();
const sessionId='bfe50db5-fc77-4d95-8948-957ec80a50c8';
async function until(fn,label,timeout=15000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await fn())return;}catch(error){last=error;}await new Promise(resolve=>setTimeout(resolve,60));}throw Error(`Timed out: ${label} ${last?.message??''}`);}
async function json(response){assert.ok(response.ok(),await response.text());return response.json();}
async function emit(){if(page)await page.evaluate(value=>window.__emitShared(value),snapshot);}
async function endSession(){
  if(!snapshot.session||ended)return;ended=true;
  snapshot={...snapshot,session:{...snapshot.session,state:'finishing'}};await emit();
  if(stream){stream.send(JSON.stringify({type:'finishing'}));await stream.close();stream=undefined;}
  snapshot=empty();await emit();
}
try{
  server=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...environment,HOST:'127.0.0.1',PORT:String(port),LUMEN_DATA_DIR:dir,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});
  for(const pipe of [server.stdout,server.stderr])pipe.on('data',data=>{logs=(logs+data).slice(-12000);});
  await until(async()=>(await fetch(base+'/api/workspace')).ok,'temporary station',30000);
  browser=await chromium.launch({executablePath:process.env.LUMEN_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),request=context.request;context.setDefaultTimeout(10000);
  await json(await request.post(base+'/api/auth/login',{data:{username:'admin',password:'admin'}}));
  const identity=await json(await request.get(base+'/api/auth/me'));
  await json(await request.put(base+'/api/content',{data:{version:2,updatedAt:new Date().toISOString(),settings:{},music:{mode:'off'},
    channels:['scripture','lyrics','notes'].map(kind=>({id:kind,name:kind[0].toUpperCase()+kind.slice(1),kind,playlistId:'p_'+kind,defaultMode:'manual'})),
    playlists:['scripture','lyrics','notes'].map(kind=>({id:'p_'+kind,name:kind,items:[]}))}}));
  const song=await json(await request.post(base+'/api/worship/songs',{data:{title:'Morning Light',sections:[{id:'chorus',label:'Chorus',text:'Morning light surrounds us with a joyful song of hope'}]}}));
  const scriptureWorkspace=await json(await request.get(base+'/api/worship/channels/scripture'));
  const lyricsWorkspace=await json(await request.get(base+'/api/worship/channels/lyrics'));
  const candidate=await json(await request.post(base+'/api/worship/preview',{data:{kind:'lyrics',songId:song.id,sectionId:'chorus'}}));
  const scriptureResult={transcript:song.sections[0].text,candidate:null,workspace:scriptureWorkspace,elapsedMs:1,match:'none',score:0,switched:false,decision:'listening',reason:'Waiting for a complete reference.'};
  const lyricsResult={...scriptureResult,candidate,workspace:lyricsWorkspace,match:'lyrics',score:1,decision:'prepared',reason:'Possible song. Prepare it to review.'};
  await context.addInitScript(()=>{
    window.__captures=[];window.__sharedEvents=[];window.__sharedSnapshot={session:null,result:null,final:false,turn:-1};
    Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>['fixture','usb'].map(deviceId=>({deviceId,kind:'audioinput',groupId:'fixture',label:deviceId==='usb'?'USB mixer':'Generated test input'}))});
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async constraints=>{
      const deviceId=constraints?.audio?.deviceId?.exact||'fixture';
      const audio=new AudioContext(),destination=audio.createMediaStreamDestination(),oscillator=audio.createOscillator(),gain=audio.createGain();gain.gain.value=.03;oscillator.connect(gain).connect(destination);oscillator.start();await audio.resume();
      const track=destination.stream.getAudioTracks()[0],stop=track.stop.bind(track);track.stop=()=>{stop();void audio.close();};Object.defineProperty(track,'label',{value:deviceId==='usb'?'USB mixer':'Generated test input'});track.getSettings=()=>({deviceId,sampleRate:audio.sampleRate});window.__captures.push(track);return destination.stream;
    }});
    const Native=window.EventSource;
    window.EventSource=class extends EventTarget{
      constructor(url,options){super();if(!String(url).endsWith('/api/listening/shared/events'))return new Native(url,options);window.__sharedEvents.push(this);setTimeout(()=>{if(!this.closed){this.onopen?.(new Event('open'));this.onmessage?.(new MessageEvent('message',{data:JSON.stringify(window.__sharedSnapshot)}));}},10);}
      close(){this.closed=true;}
    };
    window.__emitShared=value=>{window.__sharedSnapshot=value;window.__sharedEvents.filter(e=>!e.closed).forEach(e=>e.onmessage?.(new MessageEvent('message',{data:JSON.stringify(value)})));};
  });
  // The shared cloud provider is mocked; no live internet dependency.
  await context.route('**/api/connectivity**',route=>route.fulfill({json:{state:'online',checkedAt:new Date().toISOString(),checking:false}}));
  await context.route('**/api/worship/listening/status',route=>route.fulfill({json:{state:'unavailable',local:true,model:'fixture',modelId:'fixture',profiles:[],decoding:'beam-search',assemblyai:{available:true,model:'assemblyai-test'}}}));
  await context.route('**/api/listening/shared*',async route=>{
    if(route.request().method()==='DELETE')await endSession();
    await route.fulfill({json:snapshot});
  });
  await context.route('**/api/listening/shared/input',async route=>{
    if(rejectInput){rejectInput=false;await route.fulfill({status:409,json:{error:'Fixture input change rejected'}});return;}
    const input=route.request().postDataJSON();assert.equal(input.sessionId,snapshot.session.id);
    snapshot.session.inputLabel=input.inputLabel;await emit();await route.fulfill({json:{ok:true}});
  });
  await context.route('**/api/worship/channels/*/listening',async route=>{
    assert.equal(route.request().method(),'POST');starts++;
    assert.equal(route.request().postDataJSON().provider,'assemblyai');
    assert.equal(route.request().postDataJSON().followReading,true,'Scripture opts into Follow reading');
    snapshot={session:{id:sessionId,channelId:'scripture',source:'scripture',ownerId:identity.user.id,provider:'assemblyai',mode:'assisted',startedAt:Date.now(),state:'starting',linkedNotes:0,linkedChannels:[{channelId:'scripture',kind:'scripture',mode:'assisted',followReading:true}]},result:null,final:false,turn:-1};
    await route.fulfill({json:{id:sessionId,channelId:'scripture',provider:'assemblyai',mode:'assisted',language:'en',commands:false,expiresAt:Date.now()+60000}});await emit();
  });
  await context.route('**/api/worship/channels/*/listening/link*',async route=>{
    const url=new URL(route.request().url()),id=url.pathname.split('/')[4],method=route.request().method();writes.push({id,method});
    assert.ok(snapshot.session);
    if(method==='PATCH'){
      if(rejectFollow){rejectFollow=false;await route.fulfill({status:409,json:{error:'Fixture: setting update rejected'}});return;}
      const input=route.request().postDataJSON();assert.equal(input.sessionId,sessionId);
      const link=snapshot.session.linkedChannels.find(link=>link.channelId===id);assert.ok(link);
      if(input.followReading!==undefined)link.followReading=input.followReading;
      if(input.mode!==undefined)link.mode=input.mode;
    }else if(method==='POST'){
      assert.equal(route.request().postDataJSON().sessionId,sessionId);
      snapshot.session.linkedChannels=[...snapshot.session.linkedChannels.filter(link=>link.channelId!==id),{channelId:id,kind:id,mode:'assisted'}];
    }else{assert.equal(method,'DELETE');assert.equal(url.searchParams.get('session'),sessionId);snapshot.session.linkedChannels=snapshot.session.linkedChannels.filter(link=>link.channelId!==id);}
    if(!snapshot.session.linkedChannels.length)await endSession();else await emit();
    await route.fulfill({json:snapshot});
  });
  await context.route('**/api/worship/channels/*/listening/shared-result?*',async route=>{
    const id=new URL(route.request().url()).pathname.split('/')[4];lookups.push(id);
    if(!snapshot.session?.linkedChannels.some(link=>link.channelId===id)){await route.fulfill({status:409,json:{error:'Link this channel before receiving results.'}});return;}
    const turn=snapshot.turn,transcript=snapshot.result.transcript;
    lookupsInFlight++;maxLookupsInFlight=Math.max(maxLookupsInFlight,lookupsInFlight);
    await new Promise(resolve=>setTimeout(resolve,35));
    try{await route.fulfill({json:{sessionId,turn,result:{...(id==='lyrics'?lyricsResult:scriptureResult),transcript}}});}finally{lookupsInFlight--;}
  });
  await context.route('**/api/notes/channels/notes/items/*/listening/link*',async route=>{
    const method=route.request().method();
    if(method==='POST'){noteLinked=true;writes.push({id:'notes',method});snapshot.session.linkedNotes=1;snapshot.session.linkedChannels.push({channelId:'notes',kind:'notes'});await emit();}
    if(method==='DELETE'){noteLinked=false;writes.push({id:'notes',method});snapshot.session.linkedNotes=0;snapshot.session.linkedChannels=snapshot.session.linkedChannels.filter(link=>link.channelId!=='notes');if(!snapshot.session.linkedChannels.length)await endSession();else await emit();}
    await route.fulfill({json:{linked:noteLinked,sessionId:noteLinked?sessionId:null,afterTurn:noteLinked?snapshot.turn:-1,segments:[]}});
  });
  await context.routeWebSocket('**/worship/listening/stream?*',async ws=>{
    sockets++;stream=ws;ws.onMessage(async message=>{if(typeof message==='string'&&JSON.parse(message).type==='stop')await endSession();else if(typeof message!=='string')packets++;});
    snapshot={...snapshot,session:{...snapshot.session,state:'listening'},result:scriptureResult,final:true,turn:1};await emit();ws.send(JSON.stringify({type:'ready'}));
  });
  page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base);await page.getByRole('heading',{name:'Find a passage',exact:true}).waitFor();
  await page.getByRole('button',{name:'Open listening controls',exact:true}).click();
  await page.getByRole('group',{name:'Listening connection',exact:true}).getByRole('button',{name:'Cloud',exact:true}).click();
  assert.doesNotMatch(await page.locator('body').innerText(),/Assembly\s?AI/i);
  assert.equal(await page.getByRole('checkbox',{name:/Follow reading/}).isChecked(),true);
  await page.screenshot({path:path.join(dir,'follow-reading-controls.png'),fullPage:true});
  await page.setViewportSize({width:320,height:844});
  await until(()=>page.locator('.listen-panel').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&el.scrollWidth<=el.clientWidth;}),'listener fits narrow screens');
  await page.screenshot({path:path.join(dir,'listener-narrow.png'),fullPage:true});
  await page.setViewportSize({width:1440,height:1000});
  await page.getByRole('button',{name:'Listening settings',exact:true}).click();
  const settings=page.getByRole('dialog',{name:'Listening settings',exact:true});await settings.waitFor();
  assert.doesNotMatch(await settings.innerText(),/Assembly\s?AI/i,'Online listening settings use product language, not provider branding');
  await settings.getByRole('button',{name:'Done',exact:true}).click();
  await page.getByRole('button',{name:'Start listening',exact:true}).click();
  await page.getByRole('button',{name:'Unlink channel',exact:true}).first().waitFor();
  await page.screenshot({path:path.join(dir,'listener-active.png'),fullPage:true});
  assert.equal(starts,1);assert.equal(sockets,1);assert.equal(await page.evaluate(()=>window.__captures.length),1);
  assert.deepEqual(snapshot.session.linkedChannels.map(link=>link.channelId),['scripture']);
  const follow=page.getByRole('checkbox',{name:'Follow reading',exact:true});
  for(const enabled of [false,true]){
    await follow.click();
    await until(async()=>!!snapshot.session.linkedChannels[0].followReading===enabled&&(await follow.isChecked())===enabled,'Follow reading updates while linked');
    assert.equal(snapshot.session.id,sessionId);assert.equal(snapshot.session.linkedChannels[0].mode,'assisted');
    assert.equal(starts,1);assert.equal(sockets,1);assert.equal(await page.evaluate(()=>window.__captures.length),1);
  }
  rejectFollow=true;await follow.click();
  await page.getByRole('alert').filter({hasText:'Fixture: setting update rejected'}).waitFor();
  assert.equal(await follow.isChecked(),true,'Rejected settings keep the authoritative switch value');
  assert.equal(snapshot.session.linkedChannels[0].followReading,true);
  await follow.click();await until(async()=>!(await follow.isChecked())&&!snapshot.session.linkedChannels[0].followReading,'retry succeeds');
  await follow.click();await until(async()=>await follow.isChecked()&&snapshot.session.linkedChannels[0].followReading,'following restored');
  checks.push('Follow reading switches on and off without replacing the session or microphone; rejected updates keep the previous setting');
  assert.equal(await page.getByTestId('listening-decision').count(),0,'Empty cloud Scripture results remain quiet');
  const reviewCue=await json(await request.post(base+'/api/worship/preview',{data:{kind:'scripture',versionId:'KJV',book:21,chapter:3,verse:1}}));
  const reviewReason='Possible passage from remembered wording. Review it before sending live.';
  const beforeReviewWorkspace=await json(await request.get(base+'/api/worship/channels/scripture'));
  snapshot={...snapshot,session:{...snapshot.session,mode:'automatic',linkedChannels:snapshot.session.linkedChannels.map(link=>({...link,mode:'automatic'}))},turn:2,result:{...scriptureResult,candidate:reviewCue,match:'phrase',decision:'review',reason:reviewReason}};
  await emit();
  const review=page.getByTestId('listening-decision');
  await review.getByText('Needs review',{exact:true}).waitFor();
  await review.getByText(reviewCue.reference,{exact:true}).waitFor();
  await review.getByText(reviewReason,{exact:true}).waitFor();
  assert.equal(await review.getByText(reviewCue.text,{exact:true}).count(),0,'Passage text remains in the existing Prepared preview instead of a duplicate card');
  await until(async()=>(await page.getByTestId('prepared-cue').innerText()).includes(reviewCue.reference),'review candidate in existing Prepared preview');
  const reviewSession=structuredClone(snapshot.session),beforePrepareWrites=writes.length,reviewMutations=[];
  const recordReviewMutation=req=>{if(['POST','PATCH','PUT','DELETE'].includes(req.method()))reviewMutations.push({method:req.method(),path:new URL(req.url()).pathname});};
  page.on('request',recordReviewMutation);
  const preparePassage=review.getByRole('button',{name:'Prepare passage',exact:true});
  const previewed=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/worship/preview'&&response.request().method()==='POST');
  await preparePassage.click();assert.equal((await previewed).status(),200);
  await until(()=>preparePassage.isEnabled(),'review preparation completed');
  await preparePassage.focus();await page.keyboard.press('Control+Enter');
  await page.screenshot({path:path.join(dir,'scripture-review-suggestion.png'),fullPage:true});
  page.off('request',recordReviewMutation);
  assert.deepEqual(await json(await request.get(base+'/api/worship/channels/scripture')),beforeReviewWorkspace,'Preparing a review candidate never changes public Scripture or workspace revision');
  assert.deepEqual(snapshot.session,reviewSession,'Preparing and its keyboard activation neither rearm nor change the listening session');
  assert.equal(writes.length,beforePrepareWrites,'Preparing does not write listening mode or links');
  assert.ok(reviewMutations.length>=1&&reviewMutations.every(write=>write.method==='POST'&&write.path==='/api/worship/preview'),'Review action only requests private previews, never a Send live command');
  snapshot={...snapshot,session:{...snapshot.session,mode:'assisted',linkedChannels:snapshot.session.linkedChannels.map(link=>({...link,mode:'assisted'}))},turn:3,result:{...scriptureResult,transcript:'Let us consider how this applies to our lives.'}};
  await emit();await until(async()=>(await page.locator('.w-transcript p').innerText())===snapshot.result.transcript,'ordinary speech updates transcript');
  assert.match(await page.getByTestId('prepared-cue').innerText(),/Ecclesiastes 3:1/,'Ordinary speech retains the Scripture preview');
  await review.getByText(reviewReason,{exact:true}).waitFor();
  await review.getByRole('button',{name:'Dismiss suggestion',exact:true}).click();
  assert.equal(await review.count(),0,'Dismissed review action disappears');
  // Duplicate delivery of the dismissed turn must not restore it.
  snapshot={...snapshot,result:{...scriptureResult,candidate:reviewCue,decision:'review'}};await emit();
  await page.waitForTimeout(100);assert.equal(await review.count(),0);
  assert.match(await page.getByTestId('prepared-cue').innerText(),/Ecclesiastes 3:1/,'Dismiss does not remove an explicitly prepared cue');
  assert.deepEqual(await json(await request.get(base+'/api/worship/channels/scripture')),beforeReviewWorkspace,'Retaining and dismissing never publishes');
  checks.push('Scripture survives ordinary speech while the transcript advances; dismissal survives duplicate events and preserves manual preparation without publishing');
  await page.screenshot({path:path.join(dir,'follow-reading-linked.png'),fullPage:true});
  await page.getByRole('button',{name:'Close listening controls',exact:true}).click();

  await page.getByRole('button',{name:'Lyrics — lyrics',exact:true}).click();await page.getByRole('heading',{name:'Find a song',exact:true}).waitFor();
  await page.getByRole('button',{name:'Open listening controls',exact:true}).click();
  await page.getByRole('button',{name:'Link channel',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Prepare song',exact:true}).count(),0);
  assert.equal(lookups.filter(id=>id==='lyrics').length,0,'Opening Lyrics does not consume shared recognition');
  assert.deepEqual(snapshot.session.linkedChannels.map(link=>link.channelId),['scripture']);
  assert.doesNotMatch(await page.locator('body').innerText(),/Assembly\s?AI/i);
  await page.screenshot({path:path.join(dir,'lyrics-unlinked.png'),fullPage:true});
  checks.push('Starting Scripture links only Scripture; merely opening Lyrics does not activate it or request results');
  assert.equal(await page.getByLabel('Listening mode',{exact:true}).inputValue(),'assisted');
  assert.equal(await page.getByLabel('Listening mode',{exact:true}).locator('option[value="automatic"]').count(),1);
  await page.getByRole('button',{name:'Link channel',exact:true}).click();
  await page.getByRole('button',{name:'Prepare song',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Listening mode',{exact:true}).inputValue(),'assisted');
  assert.equal(await page.getByTestId('channel-send-live').isEnabled(),false,'Song suggestions still require manual preparation');
  assert.equal(await page.evaluate(()=>window.__captures.length),1);
  // Accelerated long-session event burst: in-flight requests remain bounded,
  // ongoing interims must not keep postponing every result until speech stops.
  const beforeBurst=lookups.length;snapshot.session.startedAt=Date.now()-3*60*60*1000;
  for(let turn=2;turn<=41;turn++){
    snapshot={...snapshot,turn,result:{...scriptureResult,transcript:`Fixture turn ${turn}`},final:turn===41};
    await emit();await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert(lookups.length-beforeBurst>2,'Continuous updates keep producing results instead of starving on debounce');
  await until(async()=>await page.locator('.w-transcript p').innerText()==='Fixture turn 41','latest turn after burst');
  assert.equal(maxLookupsInFlight,1,'At most one result request is in flight per linked destination');
  checks.push('Accelerated event burst keeps requests bounded and delivers the latest turn without debounce starvation');
  await page.screenshot({path:path.join(dir,'lyrics-linked.png'),fullPage:true});
  const sessionControls=()=>page.getByRole('button',{name:'Lumen Listen · 2 linked — session controls',exact:true});
  await sessionControls().click();
  assert.match(await page.getByLabel('Linked listening channels',{exact:true}).innerText(),/Scripture[\s\S]*Lyrics/);
  assert.doesNotMatch(await page.locator('.listening-session-popover').innerText(),/Assembly\s?AI/i);
  await page.screenshot({path:path.join(dir,'session-controls-desktop.png'),fullPage:true});
  await page.keyboard.press('Escape');await page.setViewportSize({width:390,height:844});await sessionControls().click();
  await page.getByRole('button',{name:'Stop shared listening',exact:true}).waitFor();
  const bounds=await page.locator('.listening-session-popover').boundingBox();assert(bounds.x>=0&&bounds.x+bounds.width<=391,'Session controls fit phone viewport');
  await page.screenshot({path:path.join(dir,'session-controls-mobile.png'),fullPage:true});
  await page.keyboard.press('Escape');await page.setViewportSize({width:1440,height:1000});
  await sessionControls().click();
  await page.getByRole('button',{name:'Open Scripture channel',exact:true}).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading',{name:'Find a passage',exact:true}).waitFor();
  assert.equal(await page.locator('.listening-session-popover').count(),0,'Opening a channel closes session controls');
  assert.deepEqual(snapshot.session.linkedChannels.map(link=>link.channelId),['scripture','lyrics']);
  assert.equal(await page.evaluate(()=>window.__captures.length),1,'Navigating from session controls preserves the shared microphone');
  checks.push('Global session controls fit desktop and phone; keyboard channel navigation preserves listening');

  const chapterCue=await json(await request.post(base+'/api/worship/preview',{data:{kind:'scripture',versionId:'KJV',book:21,chapter:3,verse:1}}));
  const chapterResult={...scriptureResult,transcript:'If you go to the book of Ecclesiastes 3,',suggestedQuery:'Ecclesiastes 3',candidate:chapterCue,match:'reference',score:1,switched:true,decision:'sent-live',workspace:{...scriptureWorkspace,revision:scriptureWorkspace.revision+1,live:chapterCue,blanked:false}};
  snapshot={...snapshot,turn:42,final:true,result:chapterResult};await emit();
  await until(async()=>(await page.getByTestId('prepared-cue').innerText()).includes('Ecclesiastes 3:1'),'shared chapter preview');
  // Socket and SSE deserialize distinct objects for the same result. A later
  // next turn preserves it; a revision of the matching turn can withdraw it.
  stream.send(JSON.stringify({type:'result',result:chapterResult,final:true,turn:42}));
  await until(async()=>(await page.getByLabel('Search scripture',{exact:true}).inputValue())==='Ecclesiastes 3','source chapter search');
  await until(async()=>(await page.getByTestId('live-cue').innerText()).includes('Ecclesiastes 3:1'),'chapter live cue');
  await page.getByRole('button',{name:'Open listening controls',exact:true}).click();
  stream.send(JSON.stringify({type:'result',result:{...chapterResult,transcript:'And this is why we gather together.',candidate:null,switched:false,decision:'listening'},final:false,turn:43}));
  await until(async()=>(await page.locator('.w-transcript p').innerText())==='And this is why we gather together.','socket ordinary speech');
  assert.match(await page.getByTestId('prepared-cue').innerText(),/Ecclesiastes 3:1/,'A new utterance does not clear Prepared');
  const nextCue=await json(await request.post(base+'/api/worship/preview',{data:{kind:'scripture',versionId:'KJV',book:21,chapter:3,verse:2}}));
  const nextResult={...chapterResult,candidate:nextCue,switched:false,decision:'review'};
  stream.send(JSON.stringify({type:'result',result:nextResult,final:false,turn:44}));
  await until(async()=>(await page.getByTestId('prepared-cue').innerText()).includes('Ecclesiastes 3:2'),'new Scripture replaces the held passage');
  stream.send(JSON.stringify({type:'result',result:{...chapterResult,candidate:null,switched:false,decision:'conflict'},final:true,turn:44}));
  await until(async()=>(await page.getByTestId('prepared-cue').innerText()).includes('Choose a verse to prepare'),'same-turn correction clears its preview');
  assert.match(await page.getByTestId('live-cue').innerText(),/Ecclesiastes 3:1/,'Correcting a suggestion does not clear live content');
  stream.send(JSON.stringify({type:'result',result:chapterResult,final:true,turn:43}));
  await page.waitForTimeout(100);assert.match(await page.getByTestId('prepared-cue').innerText(),/Choose a verse to prepare/,'Older transport results cannot restore a corrected preview');
  stream.send(JSON.stringify({type:'result',result:chapterResult,final:true,turn:45}));
  await until(async()=>(await page.getByTestId('prepared-cue').innerText()).includes('Ecclesiastes 3:1'),'later valid Scripture returns to Prepared');
  await page.getByRole('button',{name:'Dismiss suggestion',exact:true}).click();
  await until(async()=>(await page.getByTestId('prepared-cue').innerText()).includes('Choose a verse to prepare'),'dismiss clears a listening-owned preview');
  checks.push('Both transports retain Scripture through ordinary speech, replace on a new match, retract same-turn corrections, reject old turns and support dismissal without changing Live');
  await page.screenshot({path:path.join(dir,'chapter-cues-aligned.png'),fullPage:true});


  await page.getByRole('button',{name:'Notes — notes',exact:true}).click();await page.getByLabel('New creation',{exact:true}).click();
  const notes=page.getByRole('dialog',{name:'Notes workspace',exact:true});await notes.getByLabel('Notes draft text',{exact:true}).waitFor();
  assert.equal(noteLinked,false);assert.equal(writes.filter(write=>write.id==='notes').length,0,'Opening a note never links it');
  await notes.getByRole('button',{name:'Open listening controls',exact:true}).click();
  assert.equal(await page.getByLabel('Notes microphone',{exact:true}).count(),0,'Joining Notes does not repeat input setup');
  await page.getByRole('button',{name:'Link this note',exact:true}).waitFor();
  assert.doesNotMatch(await notes.innerText(),/Assembly\s?AI/i);
  await page.screenshot({path:path.join(dir,'notes-unlinked.png'),fullPage:true});
  await page.getByRole('button',{name:'Link this note',exact:true}).click();
  await page.getByRole('button',{name:'Unlink this note',exact:true}).waitFor();
  assert.equal(snapshot.session.linkedNotes,1);assert.equal(await page.evaluate(()=>window.__captures.length),1);
  const beforeInput=structuredClone(snapshot.session);
  await page.getByRole('button',{name:'Change audio input',exact:true}).click();
  await page.getByLabel('Shared audio input',{exact:true}).selectOption('usb');
  await until(()=>snapshot.session.inputLabel==='USB mixer','Cloud input metadata');
  await until(()=>page.evaluate(()=>window.__captures.length===2&&window.__captures[0].readyState==='ended'),'old input released');
  assert.deepEqual(snapshot.session.linkedChannels,beforeInput.linkedChannels);assert.equal(snapshot.session.id,beforeInput.id);
  assert.equal(starts,1);assert.equal(sockets,1);
  const priorPackets=packets;await until(()=>packets>priorPackets+2,'same socket receives replacement audio');
  rejectInput=true;await page.getByLabel('Shared audio input',{exact:true}).selectOption('fixture');
  await page.getByRole('alert').filter({hasText:'Fixture input change rejected'}).waitFor();
  assert.equal(snapshot.session.inputLabel,'USB mixer');assert.equal(await page.getByLabel('Shared audio input',{exact:true}).inputValue(),'usb');
  assert.equal(await page.evaluate(()=>window.__captures.filter(t=>t.readyState==='live').length),1);
  const afterFailurePackets=packets;await until(()=>packets>afterFailurePackets+2,'old input continues after rejected change');
  await page.screenshot({path:path.join(dir,'cloud-input-switch.png'),fullPage:true});
  await page.getByRole('button',{name:'Back',exact:true}).click();
  checks.push('Cloud input switches from linked Notes without replacing the socket, session, channel modes or Follow reading; failure retains current input');
  await page.getByRole('button',{name:'Unlink this note',exact:true}).click();await page.getByRole('button',{name:'Link this note',exact:true}).waitFor();
  await page.getByRole('button',{name:'Close listening controls',exact:true}).click();
  await notes.getByRole('button',{name:'Close',exact:true}).click();
  assert.ok(snapshot.session);assert.equal(await page.evaluate(()=>window.__captures.find(t=>t.readyState==='live')?.readyState),'live');
  checks.push('Notes remains manual until explicitly linked; unlinking Notes retains the single shared microphone');

  await page.getByRole('button',{name:'Scripture — scripture',exact:true}).click();await page.getByRole('heading',{name:'Find a passage',exact:true}).waitFor();
  await page.getByRole('button',{name:'Open listening controls',exact:true}).click();
  await page.getByRole('button',{name:'Unlink channel',exact:true}).first().click();
  await page.getByRole('button',{name:'Link channel',exact:true}).waitFor();
  assert.deepEqual(snapshot.session.linkedChannels.map(link=>link.channelId),['lyrics']);
  assert.equal(await page.evaluate(()=>window.__captures.find(t=>t.readyState==='live')?.readyState),'live','Unlinking capture origin preserves audio for remaining consumers');
  await page.getByRole('button',{name:'Close listening controls',exact:true}).click();
  await page.getByRole('button',{name:'Lyrics — lyrics',exact:true}).click();
  await page.getByRole('button',{name:'Unlink channel',exact:true}).first().click();
  await until(()=>!snapshot.session,'last unlink ends session');
  await until(()=>page.evaluate(()=>window.__captures.every(track=>track.readyState==='ended')),'last unlink releases capture');
  assert.equal(starts,1);assert.equal(sockets,1);
  assert.deepEqual(errors,[]);
  checks.push('Navigation retains one microphone; origin can unlink while Lyrics stays linked; removing final link ends the shared capture');
  await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({passed:true,checks,errors,writes,lookups,recognitionStarts:starts,sockets,maxLookupsInFlight,limitation:'Simulated recognition transport; not an accuracy or full-service performance benchmark.'},null,2));
  console.log(JSON.stringify({passed:true,checks,artifacts:dir},null,2));
}catch(error){await page?.screenshot({path:path.join(dir,'failure.png'),fullPage:true}).catch(()=>{});await fs.writeFile(path.join(dir,'failure.txt'),String(error)+'\n'+logs);console.error('Artifacts: '+dir);throw error;}
finally{await browser?.close();if(server&&server.exitCode===null&&server.signalCode===null){const exited=new Promise(resolve=>server.once('exit',resolve));server.kill('SIGTERM');await exited;}}
