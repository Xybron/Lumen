import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { defaultTimerConfig } from '../../shared/timers.js';
import { testTempDir } from '../../scripts/test-temp.mjs';
const directory=await testTempDir('lumen-timer-browser-'), artifacts=await testTempDir('lumen-timer-report-');
const port=await new Promise(resolve=>{const probe=net.createServer();probe.listen(0,'127.0.0.1',()=>{const p=probe.address().port;probe.close(()=>resolve(p));});});
const base=`http://127.0.0.1:${port}`, environment=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server,browser,page,logs='';const errors=[];
async function until(check,label,timeout=20000){const end=Date.now()+timeout;while(Date.now()<end){try{if(await check())return;}catch{}await new Promise(resolve=>setTimeout(resolve,70));}throw Error(`Timed out: ${label}\n${logs.slice(-2000)}`);}
try{
 server=spawn(process.execPath,['backend/dist/server.js'],{cwd:process.cwd(),env:{...environment,HOST:'127.0.0.1',PORT:String(port),LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});server.stdout.on('data',data=>logs+=data);server.stderr.on('data',data=>logs+=data);
 await until(async()=>(await fetch(base+'/api/timers')).ok,'fresh offline station');
 browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:900}});context.setDefaultTimeout(15000);
 await context.addInitScript(() => { Object.defineProperty(navigator, 'onLine', { get: () => false }); });
 await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 const request=context.request;assert.equal((await request.post(base+'/api/auth/login',{data:{username:'admin',password:'admin'}})).status(),200);
 let content=await (await request.get(base+'/api/content')).json();
 content.channels.push({id:'service_timer',name:'Service countdown',kind:'timer',playlistId:'timer_pl',defaultMode:'manual',timer:defaultTimerConfig()});content.playlists.push({id:'timer_pl',name:'Service countdown',items:[]});
 content.channels.push({id:'welcome',name:'Welcome presentation',kind:'presentation',playlistId:'welcome_pl',defaultMode:'manual'});content.playlists.push({id:'welcome_pl',name:'Welcome presentation',items:[{id:'welcome_slide',type:'text',title:'Welcome to the new year',body:'Welcome',durationMs:30000}]});
 assert.equal((await request.put(base+'/api/content',{data:content})).status(),200);
 page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(base);
 await page.getByRole('button',{name:'Open Timers',exact:true}).click();await page.locator('.timer-preview canvas').waitFor();
 await until(()=>page.locator('.timer-preview canvas').getAttribute('aria-label').then(value=>value==='10:00'),'timer ready');
 assert.equal(await page.evaluate(() => navigator.onLine),false);
 assert.equal(await page.locator('#timer-settings').count(),0);await page.screenshot({path:path.join(artifacts,'timer-default.png'),fullPage:true});
 await page.getByRole('button',{name:'Start timer',exact:true}).click();await page.waitForTimeout(1200);await page.getByRole('button',{name:'Pause',exact:true}).click();
 const paused=await page.locator('.timer-preview canvas').getAttribute('aria-label');assert.notEqual(paused,'10:00');
 await page.reload();await page.getByRole('button',{name:'Open Timers',exact:true}).click();await until(()=>page.locator('.timer-preview canvas').getAttribute('aria-label').then(value=>value===paused),'paused time survives reload');
 assert.equal(await page.getByRole('button',{name:'Edit timer',exact:true}).evaluate(el=>getComputedStyle(el).fontSize),'12px','controls use the platform type scale');
 const more=page.getByRole('button',{name:'More timer controls',exact:true});await more.focus();await page.keyboard.press('Enter');
 const menu=page.getByRole('menu',{name:'Timer controls'});await menu.waitFor();
 const menuLayout=await menu.evaluate(el=>({width:el.getBoundingClientRect().width,rows:[...el.querySelectorAll('[role="menuitem"]')].map(item=>({height:item.getBoundingClientRect().height,icon:item.querySelector('svg')?.getBoundingClientRect().x}))}));
 assert.ok(menuLayout.width>=230);assert.ok(menuLayout.rows.every(row=>row.height<=36&&row.icon===menuLayout.rows[0].icon),'menu actions fit on one line with aligned icons');
 const iconContrast=await menu.getByRole('menuitem').first().evaluate(el=>{
  const luminance=color=>{const rgb=color.match(/[\d.]+/g).slice(0,3).map(v=>{const n=Number(v)/255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;});return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
  const foreground=luminance(getComputedStyle(el.querySelector('svg path')).stroke),background=luminance(getComputedStyle(el).backgroundColor);return (Math.max(foreground,background)+.05)/(Math.min(foreground,background)+.05);
 });assert.ok(iconContrast>=3,`focused icon contrast ${iconContrast.toFixed(2)} meets 3:1`);
 await page.screenshot({path:path.join(artifacts,'timer-controls.png'),fullPage:true});await page.keyboard.press('Escape');await until(()=>more.evaluate(el=>el===document.activeElement),'menu restores trigger focus after closing');
 await page.getByRole('button',{name:'Edit timer',exact:true}).click();await page.keyboard.press('Escape');assert.equal(await page.locator('#timer-settings').count(),0);assert.equal(await page.getByRole('button',{name:'Edit timer',exact:true}).evaluate(el=>el===document.activeElement),true);await page.keyboard.press('Enter');
 const types=page.getByRole('group',{name:'Timer type',exact:true});assert.equal(await types.getByRole('radio').count(),4);assert.equal(await types.locator('svg.timer-type-art').count(),4);
 await types.getByRole('radio',{name:'Countdown',exact:true}).focus();
 for(const [mode,label] of [['date','Date & time'],['elapsed','Count up'],['clock','Clock']]){
  await page.keyboard.press('ArrowRight');assert.equal(await types.getByRole('radio',{name:label,exact:true}).isChecked(),true);
  await until(async()=>{const c=await(await request.get(base+'/api/content')).json();return c.channels.find(c=>c.id==='service_timer').timer.mode===mode;},`keyboard selects ${mode}`);
 }
 await types.getByRole('radio',{name:'Countdown',exact:true}).check();
 await until(async()=>{const c=await(await request.get(base+'/api/content')).json();return c.channels.find(c=>c.id==='service_timer').timer.mode==='countdown';},'restore countdown');
 await page.screenshot({path:path.join(artifacts,'timer-visual-types.png'),fullPage:true});
 await page.getByRole('tab',{name:'Appearance',exact:true}).click();await page.getByRole('button',{name:'Flip',exact:true}).click();
 await until(async()=>{const c=await(await request.get(base+'/api/content')).json();return c.channels.find(c=>c.id==='service_timer').timer.style==='flip';},'saved style');
 const animatedFrames=()=>page.locator('.timer-preview canvas').evaluate(async canvas=>{
  const sample=document.createElement('canvas');sample.width=160;sample.height=90;const ctx=sample.getContext('2d'),frames=new Set();
  for(let i=0;i<80;i++){ctx.clearRect(0,0,160,90);ctx.drawImage(canvas,0,0,160,90);frames.add(sample.toDataURL());await new Promise(resolve=>setTimeout(resolve,20));}return frames.size;
 });
 await page.getByRole('button',{name:'Start timer',exact:true}).click();assert.ok(await animatedFrames()>12,'Flip renders intermediate folding frames');
 await page.emulateMedia({reducedMotion:'reduce'});assert.ok(await animatedFrames()<=4,'reduced motion changes digits without folding');await page.emulateMedia({reducedMotion:'no-preference'});
 await page.getByRole('button',{name:'Pause',exact:true}).click();await until(()=>page.getByRole('button',{name:'Pause',exact:true}).count().then(count=>!count),'the station has paused it');await new Promise(resolve=>setTimeout(resolve,100));assert.equal(await animatedFrames(),1,'paused Flip stays still');
 await page.getByRole('button',{name:'Use in Studio',exact:true}).click();await page.getByRole('group',{name:'Timer source design'}).waitFor();assert.equal(await page.getByRole('button',{name:'Timer only',exact:true}).getAttribute('aria-pressed'),'true');
 await page.screenshot({path:path.join(artifacts,'studio-timer-only.png'),fullPage:true});
 await page.getByRole('button',{name:'Full design',exact:true}).click();await until(()=>page.locator('[data-timer-channel="service_timer"][data-timer-design="full"]').count().then(c=>c>0),'full design in Studio');
 await page.screenshot({path:path.join(artifacts,'studio-full-design.png'),fullPage:true});
 let production=await(await request.get(base+'/api/studio')).json();const timerScene=production.scenes.find(scene=>scene.layers.some(layer=>production.sources.some(source=>source.id===layer.sourceId&&source.channelId==='service_timer')));assert.ok(timerScene);
 // Take via the real backend without starting capture or broadcasting.
 assert.equal((await request.post(base+'/api/studio/command',{data:{revision:production.revision,command:{type:'take',sceneId:timerScene.id,transition:'cut'}}})).status(),200);
 await until(async()=>{const s=await(await request.get(base+'/api/timers')).json();return s.timers.find(t=>t.channelId==='service_timer').runtime.running;},'continue on scene entry');
 const live=await context.newPage();await live.goto(base+'/live/service_timer');await live.locator('[data-timer-channel="service_timer"]').waitFor();assert.notEqual(await live.locator('canvas').getAttribute('aria-label'),'10:00');
 const waiting=live.getByText('waiting for the operator');assert.equal(await waiting.count(),0,'nothing is written across the clock');await live.goto(base+'/live/not-a-channel');await waiting.waitFor();await live.close();
 await page.getByRole('button',{name:'Open Timers',exact:true}).click();
 await page.getByRole('button',{name:'Edit timer',exact:true}).click();await page.getByRole('tab',{name:'Timing',exact:true}).click();
 for(const viewport of [{width:1024,height:600},{width:640,height:450},{width:360,height:600}]){
  await page.setViewportSize(viewport);const overflow=await page.locator('.timer-workspace').evaluate(el=>el.scrollWidth>el.clientWidth+2);assert.equal(overflow,false,`workspace width ${viewport.width}`);
  await more.scrollIntoViewIfNeeded();await more.click();await menu.waitFor();
  const visible=await menu.evaluate(el=>{const r=el.getBoundingClientRect();const last=el.querySelector('[role="menuitem"]:last-child').getBoundingClientRect();const hit=document.elementFromPoint(last.x+last.width/2,last.y+last.height/2);return r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight&&el.contains(hit);});
  assert.ok(visible,`menu is reachable above the dock at ${viewport.width}px`);await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'After timer',exact:false}).scrollIntoViewIfNeeded();
 }
 await page.screenshot({path:path.join(artifacts,'timer-narrow.png'),fullPage:true});
 // A one-second timer cues a scene, waits, then shows the first saved presentation slide.
 content=await(await request.get(base+'/api/content')).json();const timerConfig=content.channels.find(c=>c.id==='service_timer').timer;Object.assign(timerConfig,{durationMs:1000,entry:'restart',actionsEnabled:true,actions:[{id:'scene',type:'scene',sceneId:production.scenes.find(s=>s.id!==timerScene.id).id},{id:'wait',type:'wait',seconds:1},{id:'presentation',type:'presentation',channelId:'welcome'}]});assert.equal((await request.put(base+'/api/content',{data:content})).status(),200);
 await request.post(base+'/api/timers/service_timer/command',{data:{type:'pause'}});await request.post(base+'/api/timers/service_timer/command',{data:{type:'restart'}});await request.post(base+'/api/timers/service_timer/command',{data:{type:'start'}});
 await until(async()=>{const s=await(await request.get(base+'/api/timers')).json();return s.timers.find(t=>t.channelId==='service_timer').runtime.actionStatus==='complete';},'after-timer sequence');
 production=await(await request.get(base+'/api/studio')).json();assert.ok(production.program.layers.some(layer=>production.sources.some(source=>source.id===layer.sourceId&&source.channelId==='welcome')));
 // Verify the actual compositor/WebRTC output, not just the editor poster.
 content=await(await request.get(base+'/api/content')).json();Object.assign(content.channels.find(c=>c.id==='service_timer').timer,{durationMs:60000,actionsEnabled:false,style:'minimal',background:'#123456',color:'#ffee00'});assert.equal((await request.put(base+'/api/content',{data:content})).status(),200);
 // Send to Program reuses the scene that already shows the timer, and links it.
 const reused=await request.post(base+'/api/timers/service_timer/present');assert.equal(reused.status(),200,await reused.text());assert.equal((await reused.json()).sceneId,timerScene.id);
 production=await(await request.get(base+'/api/studio')).json();assert.equal(production.channelScenes?.find(link=>link.channelId==='service_timer')?.sceneId,timerScene.id);
 // Once no scene shows the timer, Send to Program makes a linked full-screen timer scene.
 const timerSources=new Set(production.sources.filter(source=>source.channelId==='service_timer').map(source=>source.id));
 for(const scene of production.scenes)scene.layers=scene.layers.filter(layer=>!timerSources.has(layer.sourceId));
 assert.equal((await request.put(base+'/api/studio',{data:production})).status(),200);
 const presented=await request.post(base+'/api/timers/service_timer/present');assert.equal(presented.status(),200,await presented.text());const fullScene=(await presented.json()).sceneId;assert.notEqual(fullScene,timerScene.id);
 const started=await request.post(base+'/api/studio/engine/start',{timeout:60000});assert.equal(started.status(),200,await started.text());
 const output=await context.newPage();await output.goto(base+'/studio/output/program');const video=output.locator('video');
 const sample=()=>video.evaluate(v=>{const c=document.createElement('canvas');c.width=320;c.height=180;const x=c.getContext('2d');x.drawImage(v,0,0,320,180);const data=x.getImageData(0,0,320,180).data;let yellow=0,blue=0,green=0;for(let i=0;i<data.length;i+=4){if(data[i]>150&&data[i+1]>150&&data[i+2]<100)yellow++;if(data[i]<45&&data[i+1]>30&&data[i+1]<85&&data[i+2]>60&&data[i+2]<120)blue++;if(data[i]<45&&data[i+1]>65&&data[i+2]<80)green++;}return{yellow,blue,green};});
 await until(async()=>{const p=await sample();return p.yellow>200&&p.blue>30000;},'full timer compositor output',45000);await output.screenshot({path:path.join(artifacts,'program-full.png')});
 production=await(await request.get(base+'/api/studio')).json();const composed=production.scenes.find(s=>s.id===fullScene);composed.background='#136037';composed.layers[0].channelStyle='overlay';composed.layers[0].y=65;composed.layers[0].height=25;
 const saved=await request.put(base+'/api/studio',{data:production});assert.equal(saved.status(),200,await saved.text());production=await saved.json();assert.equal((await request.post(base+'/api/studio/command',{data:{revision:production.revision,command:{type:'take',sceneId:fullScene,transition:'cut'}}})).status(),200);
 await until(async()=>{const p=await sample();return p.yellow>100&&p.green>40000&&p.blue<100;},'transparent timer compositor output',15000);await output.screenshot({path:path.join(artifacts,'program-timer-only.png')});await output.close();await request.post(base+'/api/studio/engine/stop');
 assert.equal((await fetch(base+'/api/timers/service_timer/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'pause'})})).status,401);
 assert.deepEqual(errors,[]);console.log(JSON.stringify({artifacts,checks:['offline local start','play/pause/reload','visual type picker and arrow keys','menu alignment, contrast, focus and dock clearance','consistent control typography','animated Flip and reduced motion','Studio modes','scene entry','direct output','responsive','after-timer scene/wait/presentation','full and transparent compositor output','anonymous controls denied'],errors}));
}catch(error){if(page)await page.screenshot({path:path.join(artifacts,'failure.png'),fullPage:true}).catch(()=>{});console.error({artifacts,logs:logs.slice(-2500)});throw error;}
finally{await browser?.close();server?.kill('SIGTERM');await new Promise(resolve=>setTimeout(resolve,350));}
