// Disposable station: shared background authoring, persistence and scene previews.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { defaultTimerConfig } from '../../shared/timers.js';
import { testTempDir } from '../../scripts/test-temp.mjs';
const directory=await testTempDir('lumen-background-data-');
const artifacts=await testTempDir('lumen-background-report-');
const port=await new Promise(resolve=>{const p=net.createServer();p.listen(0,'127.0.0.1',()=>{const n=p.address().port;p.close(()=>resolve(n));});});
const base=`http://127.0.0.1:${port}`, env=Object.fromEntries(Object.entries(process.env).filter(([n])=>!/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(n)));
let server,browser,page,logs='';const errors=[];
async function until(check,label){const end=Date.now()+20000;while(Date.now()<end){try{if(await check())return;}catch{}await new Promise(r=>setTimeout(r,80));}throw Error(`Timed out: ${label}`);}
try {
  const fixture={version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},channels:[
    {id:'presentation',name:'Presentation',kind:'presentation',playlistId:'deck',defaultMode:'manual'},
    {id:'notes',name:'Notes',kind:'notes',playlistId:'notes-deck',defaultMode:'manual'},
    {id:'timer',name:'Service timer',kind:'timer',playlistId:'timer-deck',defaultMode:'manual',timer:defaultTimerConfig()},
  ],playlists:[{id:'deck',name:'Presentation',items:[{id:'slide',type:'text',title:'Welcome',body:'Your saved message',durationMs:30000,background:{kind:'color',color:'#831843',overlayOpacity:0}}]},
    {id:'notes-deck',name:'Notes',items:[{id:'note',type:'notes',title:'Notes',body:'Keep these words',durationMs:30000}]},
    {id:'timer-deck',name:'Service timer',items:[]}],sources:[],destinations:[],routes:[],program:{programSourceId:null,previewSourceId:null}};
  // Seed this disposable station before launch so permanent Notes identities are preserved.
  await fs.writeFile(path.join(directory,'content.json'),JSON.stringify(fixture));
  server=spawn(process.execPath,['backend/dist/server.js'],{cwd:process.cwd(),env:{...env,HOST:'127.0.0.1',PORT:String(port),LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',b=>logs+=b);server.stderr.on('data',b=>logs+=b);
  await until(async()=>(await fetch(base+'/api/studio')).ok,'temporary station');
  browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:900}});context.setDefaultTimeout(15000);
  await context.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
  await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const request=context.request;assert.equal((await request.post(base+'/api/auth/login',{data:{username:'admin',password:'admin'}})).status(),200);
  const content=async()=>(await request.get(base+'/api/content')).json();
  const savedSlide=async()=>(await content()).playlists.find(p=>p.id==='deck').items[0];
  const timerConfig=async()=>(await content()).channels.find(c=>c.id==='timer').timer;
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(base);
  const dock=page.getByRole('navigation',{name:'Channel toolbar',exact:true});
  const openSlide=async()=>{const card=page.getByRole('article',{name:/Slide \d+: Welcome/});await card.hover();await card.getByRole('button',{name:'Edit',exact:true}).click();};
  const slide=page.getByRole('dialog',{name:'Edit slide',exact:true});
  const gallery=label=>page.getByRole('dialog',{name:label,exact:true});
  const options=async label=>gallery(label).getByRole('button',{name:/^Apply .* background$/}).evaluateAll(els=>els.map(el=>({name:el.getAttribute('aria-label'),background:el.querySelector('.background-preset-sample>span').style.background})));
  const checkFit=async(label,width,height)=>{
    await page.setViewportSize({width,height});
    await page.getByRole('button',{name:label,exact:true}).click();
    const last=gallery(label).getByRole('button',{name:'Apply Black background',exact:true});await last.scrollIntoViewIfNeeded();
    await until(()=>last.evaluate(el=>{const b=el.getBoundingClientRect(),hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return b.top>=0&&b.bottom<=innerHeight&&b.right<=innerWidth&&(hit===el||el.contains(hit));}),`${label} reachable at ${width}×${height}`);
    await page.screenshot({path:path.join(artifacts,`${label.replaceAll(' ','-')}-${width}.png`)});
    await page.keyboard.press('Escape');await gallery(label).waitFor({state:'hidden'});
    assert(await page.getByRole('button',{name:label,exact:true}).evaluate(el=>el===document.activeElement));
  };
  // Lumen opens in Studio.
  await dock.getByRole('button',{name:'Open Presentation',exact:true}).click();
  await openSlide();await slide.getByRole('button',{name:'Slide backgrounds',exact:true}).click();
  await gallery('Slide backgrounds').getByRole('button',{name:'Apply Aurora background',exact:true}).waitFor();
  const sharedOptions=await options('Slide backgrounds');assert.equal(sharedOptions.length,30);
  assert.equal(sharedOptions.filter(option=>option.background.includes('/backgrounds/small/')).length,29,'every background but Black shows its picture');
  await until(()=>page.evaluate(async urls=>(await Promise.all(urls.map(url=>new Promise(done=>{const image=new Image();image.onload=()=>done(image.naturalWidth===480);image.onerror=()=>done(false);image.src=url;})))).every(Boolean),sharedOptions.flatMap(option=>option.background.match(/\/backgrounds\/small\/[\w-]+\.jpg/)??[])),'every thumbnail loads offline');
  await gallery('Slide backgrounds').getByRole('button',{name:'Apply Aurora background',exact:true}).click();
  assert.equal((await savedSlide()).background.color,'#831843','Choosing a presentation background stays private until Save');
  await page.keyboard.press('Escape');await slide.getByRole('button',{name:'Cancel',exact:true}).click();
  await openSlide();assert.equal((await savedSlide()).background.color,'#831843','Cancel preserves the original solid background');
  await slide.getByRole('button',{name:'Slide backgrounds',exact:true}).click();await gallery('Slide backgrounds').getByRole('button',{name:'Apply Aurora background',exact:true}).click();await page.keyboard.press('Escape');
  await page.screenshot({path:path.join(artifacts,'presentation-background.png')});
  await checkFit('Slide backgrounds',1024,600);await checkFit('Slide backgrounds',640,560);await page.setViewportSize({width:1440,height:900});
  await slide.getByRole('button',{name:'Save',exact:true}).click();await until(async()=>(await savedSlide()).background.kind==='gradient','presentation gradient saved');
  const aurora=(await savedSlide()).background.gradient;assert(aurora.startsWith('linear-gradient('));assert.equal((await savedSlide()).body,'Your saved message');
  await openSlide();assert.match(await slide.getByRole('button',{name:'Slide backgrounds',exact:true}).innerText(),/Aurora/);await slide.getByRole('button',{name:'Cancel',exact:true}).click();
  await dock.getByRole('button',{name:'Open Notes',exact:true}).click();await page.getByRole('button',{name:/^Open workspace:/}).first().click();
  const notes=page.getByRole('dialog',{name:'Notes workspace',exact:true});await notes.getByRole('button',{name:'Slide backgrounds',exact:true}).click();await gallery('Slide backgrounds').getByRole('button',{name:'Apply Aurora background',exact:true}).waitFor();
  assert.deepEqual(await options('Slide backgrounds'),sharedOptions,'Notes exposes the same backgrounds and thumbnails');
  await page.keyboard.press('Escape');await notes.getByRole('button',{name:'Close',exact:true}).click();
  await dock.getByRole('button',{name:'Open Timers',exact:true}).click();await page.getByRole('button',{name:'Edit timer',exact:true}).click();await page.getByRole('tab',{name:'Appearance',exact:true}).click();
  await page.getByRole('button',{name:'Timer backgrounds',exact:true}).click();await gallery('Timer backgrounds').getByRole('button',{name:'Apply Aurora background',exact:true}).waitFor();
  assert.deepEqual(await options('Timer backgrounds'),sharedOptions,'Timer exposes the same backgrounds and thumbnails');
  await gallery('Timer backgrounds').getByRole('button',{name:'Apply Aurora background',exact:true}).click();await until(async()=>(await timerConfig()).backgroundGradient===aurora,'timer gradient saved');await page.keyboard.press('Escape');
  const corners=canvas=>canvas.evaluate(el=>{const c=el.getContext('2d');return [Array.from(c.getImageData(4,4,1,1).data),Array.from(c.getImageData(el.width-5,el.height-5,1,1).data)];});
  const checkGradient=async(canvas,label)=>{await until(async()=>{const [a,b]=await corners(canvas);return a[3]===255&&b[3]===255&&a.slice(0,3).some((n,i)=>Math.abs(n-b[i])>3);},label);};
  await checkGradient(page.locator('.timer-preview canvas'),'timer preview paints the gradient');
  await page.screenshot({path:path.join(artifacts,'timer-background.png')});
  await checkFit('Timer backgrounds',1024,600);await checkFit('Timer backgrounds',640,560);await page.setViewportSize({width:1440,height:900});
  assert(await page.getByRole('tab',{name:'Appearance',exact:true}).isVisible(),'Escape closes only the gallery, keeping the Timer inspector open');
  await page.getByLabel('Channel background',{exact:true}).fill('#445566');await page.getByLabel('Channel background',{exact:true}).dispatchEvent('change');
  await until(async()=>{const c=await timerConfig();return c.background==='#445566'&&c.backgroundGradient===undefined;},'custom solid colour clears the gradient');
  await page.getByRole('button',{name:'Timer backgrounds',exact:true}).click();await gallery('Timer backgrounds').getByRole('button',{name:'Apply Prism background',exact:true}).click();await page.keyboard.press('Escape');
  await until(async()=>(await timerConfig()).backgroundGradient?.includes('#5d5a65'),'restore creative timer background');
  await page.reload();await dock.getByRole('button',{name:'Open Timers',exact:true}).click();await checkGradient(page.locator('.timer-preview canvas'),'timer gradient survives reload');
  const output=await context.newPage();await output.goto(base+'/live/timer');await output.locator('canvas[data-timer-channel="timer"]').waitFor();await checkGradient(output.locator('canvas[data-timer-channel="timer"]'),'direct timer output paints the gradient');await output.close();
  await page.getByRole('button',{name:'Use in Studio',exact:true}).click();const design=page.getByRole('group',{name:'Timer source design',exact:true});await design.waitFor();
  const only=page.locator('canvas[data-timer-channel="timer"][data-timer-design="timer"]').first();await only.waitFor();assert.equal((await corners(only))[0][3],0,'Timer only keeps the scene background visible');
  await design.getByRole('button',{name:'Full design',exact:true}).click();const full=page.locator('canvas[data-timer-channel="timer"][data-timer-design="full"]').first();await full.waitFor();await checkGradient(full,'Studio full design retains the chosen background');
  await page.screenshot({path:path.join(artifacts,'studio-full-design.png')});
  const studioState=async()=>(await request.get(base+'/api/studio')).json();
  const beforeScene=await studioState(), sceneId=beforeScene.previewSceneId;
  const savedScene=async()=>(await studioState()).scenes.find(scene=>scene.id===sceneId);
  await page.getByRole('button',{name:'Edit scene settings',exact:true}).click();
  await page.getByRole('button',{name:'Scene backgrounds',exact:true}).click();
  await gallery('Scene backgrounds').getByRole('button',{name:'Apply Aurora background',exact:true}).waitFor();
  assert.deepEqual(await options('Scene backgrounds'),sharedOptions,'Studio exposes the same collection and thumbnails');
  await gallery('Scene backgrounds').getByRole('button',{name:'Apply Aurora background',exact:true}).click();
  await until(async()=>(await savedScene()).backgroundGradient===aurora,'scene background saves');await page.keyboard.press('Escape');
  const afterScene=await studioState();
  assert.deepEqual(afterScene.program,beforeScene.program,'Background edits never publish to Program');
  assert.deepEqual(afterScene.outputs,beforeScene.outputs,'Background edits never change pinned output designs');
  const poster=page.locator('.preview-panel .scene-poster').first();
  await until(()=>poster.evaluate(el=>/^url\("\/backgrounds\/(small\/)?aurora\.jpg"\), linear-gradient\(/.test(el.style.backgroundImage)),'Studio Preview shows the scene picture, with its gradient behind it');
  await page.screenshot({path:path.join(artifacts,'studio-scene-background.png')});
  await checkFit('Scene backgrounds',1024,600);await page.setViewportSize({width:1440,height:900});
  await page.getByLabel('Scene background colour',{exact:true}).fill('#334455');
  await until(async()=>{const scene=await savedScene();return scene.background==='#334455'&&!scene.backgroundGradient;},'scene custom colour clears the gradient');
  await page.getByRole('button',{name:'Scene backgrounds',exact:true}).click();await gallery('Scene backgrounds').getByRole('button',{name:'Apply Prism background',exact:true}).click();await page.keyboard.press('Escape');
  await until(async()=>(await savedScene()).backgroundGradient?.includes('#5d5a65'),'Prism scene background saves');
  await page.reload();await page.getByRole('button',{name:'Edit scene settings',exact:true}).click();
  await until(async()=>/Prism/.test(await page.getByRole('button',{name:'Scene backgrounds',exact:true}).innerText()),'scene background survives reload');
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,artifacts,checks:['same 30 options in all four workspaces','offline browsing and saved designs','presentation draft/cancel/save','short and narrow picker reachability and focus','custom solid colour after gradient','timer persistence, direct output and both Studio modes','scene persistence, custom colour and Preview-only changes'],errors}));
} catch(error) {if(page)await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});console.error({artifacts,logs:logs.slice(-1500)});throw error;}
finally {await browser?.close();server?.kill('SIGTERM');}
