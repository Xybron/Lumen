// Exercises compact editor forms on disposable station data. No physical input
// devices, output windows, listening sessions, or production engine are opened.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root=process.cwd(),data=await testTempDir('lumen-short-dialog-data-'),artifacts=await testTempDir('lumen-short-dialog-report-');
const port=Number(process.env.LUMEN_EDITOR_RESPONSIVE_TEST_PORT || 3579),base=`http://127.0.0.1:${port}`,env=Object.fromEntries(Object.entries(process.env).filter(([n])=>!/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(n)));
let server,browser,page,logs='';const results=[],errors=[],liveActions=[];let rendererScripts=[];
const until=async(fn)=>{let end=Date.now()+20000;while(Date.now()<end){try{if(await fn())return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Timeout');};
try{
server=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...env,PORT:String(port),HOST:'127.0.0.1',LUMEN_DATA_DIR:data,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});server.stdout.on('data',b=>logs+=b);server.stderr.on('data',b=>logs+=b);await until(async()=>(await fetch(`${base}/api/studio`)).ok);
browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});const context=await browser.newContext({viewport:{width:1280,height:800}});context.setDefaultTimeout(10000);const request=context.request;
await request.post(`${base}/api/auth/login`,{data:{username:'admin',password:'admin'}});
await request.put(`${base}/api/content`,{data:await withStationNotes(request,base,{version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},channels:[{id:'presentation',name:'Presentation',kind:'presentation',playlistId:'deck',defaultMode:'manual'},{id:'lyrics',name:'Lyrics',kind:'lyrics',playlistId:'songs',defaultMode:'manual'},{id:'scripture',name:'Scripture',kind:'scripture',playlistId:'bible',defaultMode:'manual'}],playlists:[{id:'deck',name:'Presentation',items:[{id:'slide',type:'text',title:'Audit slide',body:'Locally saved content.',durationMs:120000}]},{id:'songs',name:'Lyrics',items:[]},{id:'bible',name:'Scripture',items:[]}],sources:[],destinations:[],routes:[],program:{programSourceId:null,previewSourceId:null}})});
await context.addInitScript(() => {
  const unavailable = async () => { throw new DOMException('Capture is disabled in this layout fixture.', 'NotAllowedError'); };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: Object.assign(new EventTarget(), {
    enumerateDevices: async () => [], getUserMedia: unavailable, getDisplayMedia: unavailable,
  }) });
});
const initialContent=await (await request.get(`${base}/api/content`)).json();
const initialStudio=await (await request.get(`${base}/api/studio`)).json();
page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
page.on('request',r=>{if(r.method()==='POST'&&/\/(?:listening|engine\/start|recording\/start|command)$/.test(new URL(r.url()).pathname))liveActions.push(new URL(r.url()).pathname);});
await page.goto(base);
rendererScripts=await page.locator('script[src]').evaluateAll(elements=>elements.map(el=>new URL(el.src).pathname));
console.log(`Renderer: ${rendererScripts.join(', ')}`);
const dock=()=>page.getByRole('navigation',{name:'Channel toolbar',exact:true});
const channel=async(name)=>{await dock().getByRole('button',{name:`${name} — ${name.toLowerCase()}`,exact:true}).click();};
const inspect=async(name,selector,{close=true,verify=async()=>{}}={})=>{
 const dialog=page.getByRole('dialog',{name,exact:true});await dialog.waitFor();
 for(const size of [{width:1280,height:600},{width:900,height:400},{width:640,height:360},{width:390,height:300}]){
  await page.setViewportSize(size);await page.waitForTimeout(200);await verify();const panel=dialog.locator('[data-slot="dialog-content"]');
  await panel.evaluate(el=>el.scrollTop=0);
  const metric=await panel.evaluate(el=>{const r=el.getBoundingClientRect();return {box:{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom},client:el.clientHeight,scroll:el.scrollHeight,overflow:getComputedStyle(el).overflowY,children:[...el.children].filter(e=>!e.matches('[data-slot="dialog-close"]')).map(e=>({class:e.className,height:e.getBoundingClientRect().height,client:e.clientHeight,scroll:e.scrollHeight,overflow:getComputedStyle(e).overflowY}))};});
  const bad=[];const controls=dialog.locator('input:not([type=hidden]):not([type=file]),textarea,select,button,summary');
  for(let i=0;i<await controls.count();i++){
   const control=controls.nth(i);if(!(await control.isVisible())||!(await control.isEnabled()))continue;
   await control.evaluate(el=>el.scrollIntoView({block:'nearest',inline:'nearest'}));
   const hit=await control.evaluate(el=>{const r=el.getBoundingClientRect(),p=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {label:el.getAttribute('aria-label')||el.textContent.trim().slice(0,45)||el.getAttribute('placeholder')||el.tagName,hit:el===p||el.contains(p),rect:{x:r.x,y:r.y,width:r.width,height:r.height},cover:p?.className};});
   if(!hit.hit)bad.push(hit);
  }
  const record={name,variant:selector,size,metric,bad};results.push(record);
  await fs.writeFile(path.join(artifacts,'report.json'),JSON.stringify({results,errors,liveActions},null,2));
  if(size.width===640||size.width===390||bad.length){
    await page.screenshot({path:path.join(artifacts,`${selector}-${size.width}x${size.height}.png`)});
    await panel.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await page.screenshot({path:path.join(artifacts,`${selector}-actions-${size.width}x${size.height}.png`)});
  }
  assert.deepEqual(bad,[],`${name} ${selector} at${size.width}×${size.height}: enabled controls must scroll to a pointer-accessible position`);
  assert(metric.box.x >= 7 && metric.box.x + metric.box.width <= size.width - 7,`${name}: maintain horizontal viewport gutters`);
  assert(metric.box.y >= 0 && metric.box.bottom <= size.height,`${name}: panel stays inside viewport`);
  console.log(`PASS ${selector} ${size.width}×${size.height}`);
 }
 await page.setViewportSize({width:1280,height:800});if(close){await dialog.getByRole('button',{name:'Close',exact:true}).click();await dialog.waitFor({state:'hidden'});}
};
await channel('Presentation');const card=page.getByRole('article',{name:/Slide \d+: Audit slide/});await card.hover();await card.getByRole('button',{name:'Edit',exact:true}).click();const slide=page.getByRole('dialog',{name:'Edit slide',exact:true});
await slide.getByLabel('Title',{exact:true}).fill('Unsaved audit slide');
await slide.getByLabel(/^Body/).fill('An unsaved message remains in this form through every resize.');
await inspect('Edit slide','slide',{verify:async()=>{assert.equal(await slide.getByLabel('Title',{exact:true}).inputValue(),'Unsaved audit slide');assert.equal(await slide.getByLabel(/^Body/).inputValue(),'An unsaved message remains in this form through every resize.');}});
await channel('Lyrics');await page.getByRole('button',{name:'New song',exact:true}).click();await page.getByRole('dialog',{name:'Add a song',exact:true}).getByLabel('Song title',{exact:true}).fill('Audit song');await page.getByRole('dialog',{name:'Add a song',exact:true}).getByLabel('Lyrics',{exact:true}).fill('First verse\n\nSecond verse');await inspect('Add a song','song',{verify:async()=>{const song=page.getByRole('dialog',{name:'Add a song',exact:true});assert.equal(await song.getByLabel('Song title',{exact:true}).inputValue(),'Audit song');assert.equal(await song.getByLabel('Lyrics',{exact:true}).inputValue(),'First verse\n\nSecond verse');}});
await channel('Scripture');await page.locator('.w-listening-trigger').click();await page.getByRole('button',{name:'Listening settings',exact:true}).click();await inspect('Listening settings','listening');
await dock().getByRole('button',{name:'Open Production Studio',exact:true}).click();await page.waitForURL(`${base}/studio`);await page.getByRole('button',{name:'Add source',exact:true}).first().click();const source=page.getByRole('dialog',{name:'Add a source',exact:true});
await source.getByPlaceholder('e.g. Main camera',{exact:true}).fill('Unsaved audit camera');
await inspect('Add a source','source-camera',{close:false,verify:async()=>assert.equal(await source.getByPlaceholder('e.g. Main camera',{exact:true}).inputValue(),'Unsaved audit camera')});
await source.getByRole('button',{name:'Image',exact:true}).click();await inspect('Add a source','source-image');
await page.getByRole('button',{name:'Open Outputs',exact:true}).click();await inspect('Outputs','outputs');
const finalContent=await (await request.get(`${base}/api/content`)).json();
assert.deepEqual(finalContent.playlists,initialContent.playlists,'Unsaved slide/song edits never publish');
assert.deepEqual(finalContent.program,initialContent.program,'Presentation routing stays unchanged');
assert.deepEqual(await (await request.get(`${base}/api/studio`)).json(),initialStudio,'Source, scene, output and Program state stay unchanged');
assert.deepEqual(errors,[],'No browser runtime errors');assert.deepEqual(liveActions,[],'No capture, engine, recording or production commands start');
await fs.writeFile(path.join(artifacts,'report.json'),JSON.stringify({passed:true,rendererScripts,results,errors,liveActions},null,2));
console.log(`PASS ${results.length} compact dialog checks. Artifacts: ${artifacts}`);
}catch(e){console.log(logs.slice(-1500));console.log('ARTIFACTS '+artifacts);if(page){await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});await fs.writeFile(path.join(artifacts,'failure.html'),await page.content()).catch(()=>{});}throw e;}
finally{await browser?.close();if(server&&server.exitCode===null){const done=new Promise(r=>server.once('exit',r));server.kill('SIGTERM');await done;}await fs.rm(data,{recursive:true,force:true});}
