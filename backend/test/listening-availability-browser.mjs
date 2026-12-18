// Availability/recovery uses the real UI with a simulated station status.
// Optional cloud smoke uses only a supplied synthetic voice file, never a mic.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {skipNotesMigration} from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const directory=await testTempDir('lumen-listen-data-');
await skipNotesMigration(directory);
const report=await testTempDir('lumen-listen-report-');
const port=Number(process.env.LUMEN_LISTEN_TEST_PORT||3531),base=`http://127.0.0.1:${port}`;
const live=process.env.LUMEN_RUN_ASSEMBLYAI_SMOKE==='1';
const until=async(fn,label,ms=15000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,80));}throw Error(`Timed out: ${label}`);};
let server,browser,page,logs='';const errors=[],checks=[];
try{
  server=spawn(process.execPath,[process.env.LUMEN_TEST_BACKEND||'backend/dist/server.js'],{cwd:root,env:{...process.env,PORT:String(port),HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',b=>logs+=b);server.stderr.on('data',b=>logs+=b);
  await until(async()=>{try{return(await fetch(`${base}/api/workspace`)).ok;}catch{return false;}},'station startup');
  browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
  const context=await browser.newContext({viewport:{width:1512,height:982}});context.setDefaultTimeout(10000);
  const audio=live?(await fs.readFile(process.env.LUMEN_SYNTHETIC_SPEECH)).toString('base64'):'';
  await context.addInitScript(({audio})=>{
    window.__captures=[];
    Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[{deviceId:'fixture',kind:'audioinput',groupId:'fixture',label:'Synthetic test input'}]});
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
      const ac=new AudioContext(),destination=ac.createMediaStreamDestination(),track=destination.stream.getAudioTracks()[0],stop=track.stop.bind(track);
      track.stop=()=>{stop();void ac.close();};track.getSettings=()=>({deviceId:'fixture',sampleRate:ac.sampleRate});window.__captures.push(track);await ac.resume();
      window.__play=async()=>{const source=ac.createBufferSource();source.buffer=await ac.decodeAudioData(Uint8Array.from(atob(audio),c=>c.charCodeAt(0)).buffer);source.connect(destination);source.start();};
      return destination.stream;
    }});
  },{audio});
  const request=context.request;assert.equal((await request.post(`${base}/api/auth/login`,{data:{username:'admin',password:'admin'}})).status(),200);
  const channels=[{id:'scripture',name:'Scripture',kind:'scripture'},{id:'lyrics',name:'Lyrics',kind:'lyrics'},{id:'notes',name:'Notes test',kind:'notes'}];
  assert.equal((await request.put(`${base}/api/content`,{data:{version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},channels:channels.map(c=>({...c,playlistId:c.id+'-deck',defaultMode:'manual'})),playlists:channels.map(c=>({id:c.id+'-deck',name:c.name,items:c.kind==='notes'?[{id:'note',type:'notes',title:'Test note',body:'Keep this draft',layout:'key-points'}]:[]}))}})).status(),200);
  const before=await(await request.get(`${base}/api/content`)).json(),program=(await(await request.get(`${base}/api/studio`)).json()).program;
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  let configured=false,failed=false,requests=0;const starts=[];
  const statusRoute=async route=>{requests++;await new Promise(r=>setTimeout(r,180));await route.fulfill(failed?{status:503,json:{error:'Unavailable'}}:{json:{state:'ready',local:true,profiles:[],assemblyai:{available:configured}}});};
  await page.route('**/api/worship/listening/status',statusRoute);
  const startRoute=async route=>{if(route.request().method()!=='POST')return route.continue();starts.push(route.request().postDataJSON());await route.fulfill({status:503,json:{error:'Test listening connection unavailable. Try again.'}});};
  await page.route(/\/api\/(?:worship\/channels\/[^/]+|notes\/channels\/[^/]+\/items\/[^/]+)\/listening$/,startRoute);
  await page.goto(base);
  for(const kind of ['scripture','lyrics','notes']){
    if(kind!=='scripture')await page.getByRole('button',{name:kind==='lyrics'?'Open Lyrics':'Open Notes',exact:true}).click();
    if(kind==='notes'){
      const card=page.getByRole('article',{name:/Slide \d+: Test note/});await card.hover();await card.getByRole('button',{name:'Edit',exact:true}).click();
      await page.getByRole('dialog',{name:'Notes workspace',exact:true}).waitFor();
    }
    configured=false;failed=false;const startsBefore=starts.length,capturesBefore=await page.evaluate(()=>window.__captures.length);
    await page.getByRole('button',{name:'Open listening controls',exact:true}).click();
    const panel=kind==='notes'?page.locator('.notes-listen-popover'):page.locator('.w-listener-popover');
    await panel.getByRole('button',{name:'Cloud',exact:true}).click();
    const start=panel.getByRole('button',{name:'Start listening',exact:true});await start.waitFor();
    assert(await start.isDisabled(),`${kind}: missing cloud setup disables Start`);
    assert.match(await panel.innerText(),/Cloud listening is not configured/);
    assert(Number(await start.evaluate(el=>getComputedStyle(el).opacity))<1,`${kind}: disabled Start looks disabled`);
    assert.equal(await page.evaluate(()=>window.__captures.length),capturesBefore,'opening or changing method does not capture audio');
    configured=true;const count=requests;
    await panel.getByRole('button',{name:'Check again',exact:true}).click();
    await until(async()=>await start.count()&&!await start.isDisabled(),'enabled after configuration');
    assert(requests>count,'retry bypasses status cache immediately');
    await start.click();await until(()=>starts.length===startsBefore+1,'start request');
    assert.equal(starts.at(-1).provider,'assemblyai');
    await until(()=>page.evaluate(()=>window.__captures.every(t=>t.readyState==='ended')),'failed start releases input');
    assert.match(await page.locator('body').innerText(),/Test listening connection unavailable/);
    await panel.getByRole('button',{name:'Close listening controls',exact:true}).click();
    failed=true;await page.getByRole('button',{name:'Open listening controls',exact:true}).click();
    await until(async()=>/Could not check listening/.test(await panel.innerText()),'status failure feedback');
    assert(await start.isDisabled(),'stale ready state cannot enable Start after status failure');
    failed=false;await panel.getByRole('button',{name:'Check again',exact:true}).click();
    await until(async()=>await start.count()&&!await start.isDisabled(),'recovered from status failure');
    if(kind==='scripture'){
      await panel.getByLabel('Listening mode',{exact:true}).selectOption('automatic');
      await start.click();const confirm=page.getByRole('dialog',{name:'Enable Auto publish?',exact:true});await confirm.getByRole('button',{name:'Enable Auto publish',exact:true}).click();
      await until(()=>starts.length===startsBefore+2,'Auto publish start after confirmation');assert.equal(starts.at(-1).mode,'automatic');
      await until(()=>page.evaluate(()=>window.__captures.every(t=>t.readyState==='ended')),'Auto publish failed start releases input');
      await panel.getByLabel('Listening mode',{exact:true}).selectOption('assisted');
      checks.push('Scripture: Auto publish starts after explicit confirmation');
    }
    await page.screenshot({path:path.join(report,`${kind}-ready.png`)});
    await panel.getByRole('button',{name:'Close listening controls',exact:true}).click();
    if(kind==='notes')await page.getByRole('dialog',{name:'Notes workspace',exact:true}).getByRole('button',{name:'Close',exact:true}).click();
    checks.push(`${kind}: missing setup, clear disabled state, immediate retry, start dispatch, failed start cleanup, status recovery`);
  }
  if(live){
    await page.unroute('**/api/worship/listening/status',statusRoute);await page.unroute(/\/api\/(?:worship\/channels\/[^/]+|notes\/channels\/[^/]+\/items\/[^/]+)\/listening$/,startRoute);
    const events=[];page.on('websocket',ws=>{if(/\/(notes|worship)\/listening\/stream/.test(ws.url()))ws.on('framereceived',({payload})=>{try{events.push(JSON.parse(String(payload)));}catch{}});});
    for(const kind of ['scripture','notes']){
      await page.getByRole('button',{name:kind==='scripture'?'Open Scripture':'Open Notes',exact:true}).click();
      if(kind==='notes'){
        const card=page.getByRole('article',{name:/Slide \d+: Test note/});await card.hover();await card.getByRole('button',{name:'Edit',exact:true}).click();
      }
      await page.getByRole('button',{name:'Open listening controls',exact:true}).click();
      const panel=kind==='notes'?page.locator('.notes-listen-popover'):page.locator('.w-listener-popover');
      await panel.getByRole('button',{name:'Cloud',exact:true}).click();
      const start=panel.getByRole('button',{name:'Start listening',exact:true});await until(async()=>await start.count()&&!await start.isDisabled(),'real cloud ready');
      events.length=0;await start.click();await until(()=>events.some(e=>e.type==='ready'),'real cloud connection',25000);
      await page.evaluate(()=>window.__play());
      await until(()=>events.some(e=>e.type==='result'&&/John|chapter|sixteen/i.test(e.result?.transcript||'')),'synthetic speech transcribed',30000);
      await page.screenshot({path:path.join(report,`${kind}-cloud-transcript.png`)});
      await panel.getByRole('button',{name:kind==='notes'?'Unlink this note':'Unlink channel',exact:true}).click();
      await until(async()=>!(await(await request.get(`${base}/api/listening/shared`)).json()).session,'cloud session stopped');
      await until(()=>page.evaluate(()=>window.__captures.every(t=>t.readyState==='ended')),'cloud input released');
      await panel.getByRole('button',{name:'Close listening controls',exact:true}).click();
      if(kind==='notes')await page.getByRole('dialog',{name:'Notes workspace',exact:true}).getByRole('button',{name:'Close',exact:true}).click();
      checks.push(`${kind}: real cloud connection and synthetic speech transcription, clean stop`);
    }
  }
  assert.deepEqual(await(await request.get(`${base}/api/content`)).json(),before,'public content unchanged');
  assert.deepEqual((await(await request.get(`${base}/api/studio`)).json()).program,program,'Program unchanged');
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,checks,report,physicalMicrophoneUsed:false}));
}catch(e){await fs.writeFile(path.join(report,'failure.log'),String(e)+'\n'+logs);await page?.screenshot({path:path.join(report,'failure.png')}).catch(()=>{});console.error('Report:',report);throw e;}
finally{await browser?.close();if(server&&server.exitCode===null){const done=new Promise(r=>server.once('exit',r));server.kill('SIGTERM');await done;}await fs.rm(directory,{recursive:true,force:true});}
