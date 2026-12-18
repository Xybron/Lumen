// Disposable station, simulated engine and recorder. Never captures real media.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root=path.resolve(import.meta.dirname,'../..'),directory=await testTempDir('lumen-record-confirm-data-'),artifacts=await testTempDir('lumen-record-confirm-report-');
const port=await new Promise(resolve=>{const probe=net.createServer();probe.listen(0,'127.0.0.1',()=>{const port=probe.address().port;probe.close(()=>resolve(port));});}),base=`http://127.0.0.1:${port}`;
const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(LUMEN_|OPENAI_|ASSEMBLYAI_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server,browser,page,logs='',engineStarts=0,starts=0,stops=0,failStart=false;
const errors=[],status={state:'offline',fps:0,levels:{},sources:{},sourceErrors:{},recording:null},sockets=[];
const publish=()=>sockets.forEach(socket=>socket.send(JSON.stringify({t:'status',status})));
async function until(fn,label){const end=Date.now()+15000;while(Date.now()<end){try{if(await fn())return;}catch{}await new Promise(r=>setTimeout(r,80));}throw Error(`Timed out: ${label}`);}
try{
 server=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...env,PORT:String(port),HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});for(const stream of [server.stdout,server.stderr])stream.on('data',b=>logs+=b);
 await until(async()=>(await fetch(`${base}/api/studio`)).ok,'station');
 browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const context=await browser.newContext({viewport:{width:1512,height:982}});context.setDefaultTimeout(10000);
 assert.equal((await context.request.post(`${base}/api/auth/login`,{data:{username:'admin',password:'admin'}})).status(),200);
 const production=await(await context.request.get(`${base}/api/studio`)).json();production.program={id:'review',name:'Sunday service',background:'#17181b',layers:[]};production.revision+=100;
 await context.routeWebSocket('**/studio/ws',socket=>{sockets.push(socket);socket.send(JSON.stringify({t:'connected',state:production,status}));socket.onClose(()=>{const index=sockets.indexOf(socket);if(index>=0)sockets.splice(index,1);socket.close();});});
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());if(url.origin!==base)return route.abort();const endpoint=url.pathname;
  if(endpoint==='/api/studio')return route.fulfill({json:production});
  if(endpoint==='/api/studio/status')return route.fulfill({json:status});
  if(endpoint==='/api/studio/engine/start'){engineStarts++;status.state='running';return route.fulfill({json:status});}
  if(endpoint==='/api/studio/recordings'){
   if(req.method()==='POST'){starts++;if(failStart)return route.fulfill({status:500,json:{error:'Test recorder unavailable. Try again.'}});status.recording={id:`record-${starts}`,name:'Sunday service',status:'recording',createdAt:new Date().toISOString(),durationMs:0,bytes:0};}
   return route.fulfill({json:req.method()==='POST'?status.recording:status.recording?[status.recording]:[]});
  }
  if(/\/recordings\/[^/]+\/stop$/.test(endpoint)){stops++;status.recording=null;return route.fulfill({json:{ok:true}});}
  return route.continue();
 });
 page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(`${base}/studio`);
 const opener=page.getByRole('button',{name:'Record Program',exact:true}),dialog=page.getByRole('dialog',{name:'Start recording?',exact:true});
 await opener.waitFor();await until(()=>opener.isEnabled(),'record ready');await opener.click();await dialog.waitFor();
 assert.equal(engineStarts,0);assert.equal(starts,0);assert.equal(await dialog.getByRole('button',{name:'Cancel',exact:true}).evaluate(el=>el===document.activeElement),true);
 await page.keyboard.press('Enter');await dialog.waitFor({state:'hidden'});assert.equal(starts,0);assert.equal(engineStarts,0);
 await opener.click();await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});await until(()=>opener.evaluate(el=>el===document.activeElement),'return focus');
 await opener.click();await dialog.getByRole('button',{name:'Cancel recording',exact:true}).click();await dialog.waitFor({state:'hidden'});assert.equal(starts,0);
 for(const [width,height] of [[1512,982],[1024,768],[640,450],[390,844],[320,568]]){
  await page.setViewportSize({width,height});await opener.click();await dialog.waitFor();await page.waitForTimeout(160);
  const panel=dialog.locator('.record-confirm');assert(await panel.locator('img').evaluate(el=>el.complete&&el.naturalWidth>0));
  assert(await panel.evaluate(el=>{const r=el.getBoundingClientRect();return r.x>=0&&r.y>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1;}),'dialog fits viewport');
  const confirm=dialog.getByRole('button',{name:'Start recording',exact:true});await confirm.scrollIntoViewIfNeeded();assert(await confirm.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return el===hit||el.contains(hit);}),'confirmation action reachable');
  await page.screenshot({path:path.join(artifacts,`record-confirm-${width}.png`)});await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
 }
 assert.equal(starts,0);assert.equal(engineStarts,0,'Review and Cancel never start the engine');
 await page.setViewportSize({width:1512,height:982});await opener.click();failStart=true;await dialog.getByRole('button',{name:'Start recording',exact:true}).click();await until(()=>starts===1,'failure response');await until(()=>dialog.getByRole('button',{name:'Start recording',exact:true}).isEnabled(),'retry available');assert(await dialog.isVisible());assert.equal(stops,0);
 failStart=false;await dialog.getByRole('button',{name:'Start recording',exact:true}).dblclick();await dialog.waitFor({state:'hidden'});assert.equal(starts,2,'One request for a double click');assert.equal(engineStarts,1);assert.equal(stops,0);
 await page.getByRole('button',{name:'Stop recording Program',exact:true}).click();await until(()=>stops===1,'explicit stop');assert.equal(await dialog.count(),0,'Stopping does not ask to start again');
 await opener.click();status.recording={id:'other-operator',name:'Other recording',status:'recording',createdAt:new Date().toISOString(),durationMs:0,bytes:0};publish();await dialog.waitFor({state:'hidden'});assert.equal(starts,2);assert.equal(stops,1,'Recording begun elsewhere never gets toggled off');
 assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,artifacts,checks:['no recording or engine before confirmation','Cancel, Escape and close','safe initial focus and return focus','original artwork loaded','responsive sizes','failure retry','double-click guard','explicit stop','another operator starts recording']},null,2));
}catch(error){await page?.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});console.error(artifacts);console.error(logs.slice(-900));throw error;}
finally{await browser?.close();if(server){server.kill('SIGTERM');await new Promise(resolve=>server.once('exit',resolve));}await fs.rm(directory,{recursive:true,force:true});}
