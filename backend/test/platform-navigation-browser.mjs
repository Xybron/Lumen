// Offline navigation and loading on a disposable station. No operator data,
// capture devices, listening, live output or recording is used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { skipNotesMigration } from './station-notes.mjs';
import sharp from 'sharp';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const directory=await testTempDir('lumen-platform-navigation-');
await skipNotesMigration(directory);
const artifacts=await testTempDir('lumen-platform-navigation-report-');
const base='http://127.0.0.1:3596';
const environment=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(LUMEN_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$)/i.test(key)));
let server,browser,page,logs='',failMedia=false,failClips=false,failTeam=false,conflictSave=false,saveConflicts=0,contentFixture=null;
const gates=new Map(),requests={},errors=[],external=[],outputActions=[],checks=[];
function hold(pathname){let release;const promise=new Promise(resolve=>release=resolve);gates.set(pathname,promise);return ()=>{gates.delete(pathname);release();};}
async function until(fn,label,timeout=15000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await fn())return;}catch(e){last=e;}await new Promise(r=>setTimeout(r,60));}throw Error(`Timed out: ${label}${last?` (${last.message})`:''}`);}
async function routeTo(target){await page.evaluate(async target=>{await document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(target);},target);}
async function header(target=page){await target.locator('.lumen-header').waitFor();assert.equal(await target.locator('.workspace-skeleton').count(),0,'Keep real workspace header visible');}
try{
 await new Promise((resolve,reject)=>{const probe=net.createServer();probe.once('error',reject);probe.listen(3596,'127.0.0.1',()=>probe.close(resolve));});
 server=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...environment,PORT:'3596',HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});
 server.stdout.on('data',x=>logs+=x);server.stderr.on('data',x=>logs+=x);
 await until(async()=>(await fetch(`${base}/api/workspace`)).ok,'station startup');
 browser=await chromium.launch({executablePath:process.env.LUMEN_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const context=await browser.newContext({viewport:{width:1512,height:982}});context.setDefaultTimeout(12000);
 const request=context.request;assert.equal((await request.post(`${base}/api/auth/login`,{data:{username:'admin',password:'admin'}})).status(),200);
 const fixture={version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},channels:[{id:'presentation',name:'Presentation',kind:'presentation',playlistId:'deck',defaultMode:'manual'},{id:'notes',name:'Notes',kind:'notes',playlistId:'notes_deck',defaultMode:'manual'}],playlists:[{id:'deck',name:'Presentation',items:[{id:'welcome',type:'text',title:'Offline welcome',body:'Saved on this station',durationMs:30000}]},{id:'notes_deck',name:'Notes',items:[{id:'note',type:'notes',title:'Offline notes',body:'Private work stays local',layout:'statement'}]}]};
 assert.equal((await request.put(`${base}/api/content`,{data:fixture})).status(),200);
 const picture=await sharp({create:{width:100,height:100,channels:4,background:'#ddfb73'}}).png().toBuffer();
 assert.equal((await request.post(`${base}/api/media/backgrounds`,{multipart:{file:{name:'Navigation artwork.png',mimeType:'image/png',buffer:picture}}})).status(),200);
 const studioBefore=await (await request.get(`${base}/api/studio`)).json();
 const contentBefore=await (await request.get(`${base}/api/content`)).json();
 await context.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!==base){external.push(url.origin);await route.abort();return;}
  if(url.pathname.startsWith('/api/connectivity')){await route.fulfill({json:{state:'offline',checkedAt:new Date().toISOString(),checking:false}});return;}
  if(url.pathname==='/api/content'&&route.request().method()==='PUT'&&conflictSave){saveConflicts++;await route.fulfill({status:409,json:{error:'Fixture content changed elsewhere.'}});return;}
  if(route.request().method()==='GET'){
   requests[url.pathname]=(requests[url.pathname]??0)+1;
   // Capture before the gate opens: an in-flight response can be older than a
   // notification or conflict that arrives while this request is pending.
   const snapshot=url.pathname==='/api/content'&&contentFixture?structuredClone(contentFixture):null;
   const gate=gates.get(url.pathname);if(gate)await gate;
   if(snapshot){await route.fulfill({json:snapshot});return;}
   if(url.pathname==='/api/team/config'&&failTeam){await route.fulfill({status:503,json:{error:'Fixture Team settings unavailable.'}});return;}
   if(url.pathname==='/api/media-library'&&failMedia){await route.fulfill({status:503,json:{error:'Fixture media refresh unavailable.'}});return;}
   if(url.pathname==='/api/clips'&&failClips){await route.fulfill({status:503,json:{error:'Fixture recordings refresh unavailable.'}});return;}
  }
  await route.continue();
 });
 page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 context.on('page',target=>target.on('pageerror',e=>errors.push(e.message)));
 context.on('request',req=>{if(req.method()==='POST'&&/\/(?:engine\/start|recording\/start|broadcast\/start|studio\/command|take|publish|listening)$/.test(new URL(req.url()).pathname))outputActions.push(new URL(req.url()).pathname);});
 const releaseContent=hold('/api/content');await page.goto(base);await header();
 await until(()=>requests['/api/content']>0,'cold content request');
 await page.screenshot({path:path.join(artifacts,'presentation-first-open.png')});releaseContent();
 await page.getByRole('navigation',{name:'Channel toolbar',exact:true}).waitFor();
 await page.getByText('Offline welcome',{exact:true}).first().waitFor();
 checks.push('Presentation keeps its real header while initial local content is pending');
 const releaseMedia=hold('/api/media-library');await routeTo('/media');await header();
 await page.getByRole('heading',{name:'Media library',exact:true}).waitFor();await page.getByRole('searchbox',{name:'Search media',exact:true}).waitFor();
 await until(()=>requests['/api/media-library']>0,'cold media read');releaseMedia();
 await page.locator('.media-asset-button').first().waitFor();
 await page.getByRole('searchbox',{name:'Search media',exact:true}).fill('Navigation');
 await page.getByTestId('media-filter-unused').click();await page.locator('.media-asset-button').first().click();
 await page.getByRole('button',{name:'Switch to list view',exact:true}).click();
 const selectedId=await page.locator('.media-asset-button[aria-pressed=true]').locator('..').getAttribute('data-asset-id');
 const releaseClips=hold('/api/clips');await routeTo('/recordings');await header();
 await page.getByRole('textbox',{name:'Search recordings',exact:true}).waitFor();
 await until(()=>requests['/api/clips']>0,'cold recordings read');releaseClips();
 await page.getByRole('button',{name:'Refresh recordings',exact:true}).waitFor();
 await until(async()=>!await page.getByRole('button',{name:'Refresh recordings',exact:true}).isDisabled(),'recordings loaded');
 await page.getByRole('textbox',{name:'Search recordings',exact:true}).fill('rehearsal');
 await page.getByRole('button',{name:'List view',exact:true}).click();await page.getByRole('combobox',{name:'Sort library',exact:true}).selectOption('name');
 checks.push('Media and Recordings expose navigation and filters while their local data loads');
 const releaseWarmMedia=hold('/api/media-library');await routeTo('/media');await header();
 assert.equal(await page.getByRole('searchbox',{name:'Search media',exact:true}).inputValue(),'Navigation');
 assert.equal(await page.getByTestId('media-filter-unused').getAttribute('aria-pressed'),'true');
 assert.equal(await page.getByRole('button',{name:'Switch to grid view',exact:true}).count(),1);
 await page.getByTestId('media-inspector').waitFor();
 assert.equal(await page.locator('.media-asset-button[aria-pressed=true]').locator('..').getAttribute('data-asset-id'),selectedId);
 await page.screenshot({path:path.join(artifacts,'media-warm-return.png')});releaseWarmMedia();
 await until(async()=>!await page.getByRole('button',{name:'Refresh media library',exact:true}).isDisabled(),'media quiet refresh');
 failMedia=true;await page.getByRole('button',{name:'Refresh media library',exact:true}).click();
 await page.getByText('Fixture media refresh unavailable.',{exact:false}).waitFor();
 assert.ok(await page.locator('.media-asset-button').count(),'Refresh failure retains cached media');
 assert.equal(await page.getByTestId('media-inspector').getByRole('button',{name:'Delete',exact:true}).isDisabled(),true,'Unverified cached usage cannot authorize deletion');
 failMedia=false;await page.getByRole('button',{name:'Refresh media library',exact:true}).click();
 await until(async()=>!await page.getByRole('button',{name:'Refresh media library',exact:true}).isDisabled(),'media retry');
 const releaseWarmClips=hold('/api/clips');await routeTo('/recordings');await header();
 assert.equal(await page.getByRole('textbox',{name:'Search recordings',exact:true}).inputValue(),'rehearsal');
 assert.equal(await page.getByRole('button',{name:'List view',exact:true}).getAttribute('aria-pressed'),'true');
 assert.equal(await page.getByRole('combobox',{name:'Sort library',exact:true}).inputValue(),'name');
 assert.equal(await page.locator('.library-skeleton').count(),0,'Warm recordings show known local data');releaseWarmClips();
 await until(async()=>!await page.getByRole('button',{name:'Refresh recordings',exact:true}).isDisabled(),'recordings refresh');
 failClips=true;await page.getByRole('button',{name:'Refresh recordings',exact:true}).click();await page.getByText('Fixture recordings refresh unavailable.',{exact:false}).waitFor();
 assert.equal(await page.getByRole('textbox',{name:'Search recordings',exact:true}).inputValue(),'rehearsal');
 failClips=false;await page.getByRole('button',{name:'Refresh recordings',exact:true}).click();await until(async()=>!await page.getByRole('button',{name:'Refresh recordings',exact:true}).isDisabled(),'recordings retry');
 checks.push('Warm Media/Recordings retain filters, layout and selected media through refresh errors and retry');
 const studioPage=await context.newPage();const studioReads=requests['/api/studio']??0;const releaseStudio=hold('/api/studio');const releaseStatus=hold('/api/studio/status');
 await studioPage.goto(`${base}/studio`);await header(studioPage);await until(()=>requests['/api/studio']>studioReads,'cold studio request');
 await studioPage.screenshot({path:path.join(artifacts,'studio-first-open.png')});
 const previewBounds=await studioPage.getByLabel('Studio Preview',{exact:true}).boundingBox(),programBounds=await studioPage.getByLabel('Studio Program',{exact:true}).boundingBox();
 assert.ok(previewBounds&&programBounds&&programBounds.width>250&&Math.abs(previewBounds.width-programBounds.width)<3,'Cold Studio reserves equal space for Preview and Program');releaseStudio();
 await studioPage.getByRole('heading',{name:'Production Studio',exact:true}).waitFor();await studioPage.getByRole('textbox',{name:'Find a scene',exact:true}).waitFor();releaseStatus();
 await studioPage.close();
 await routeTo('/studio');await header();await page.getByRole('heading',{name:'Production Studio',exact:true}).waitFor();
 await routeTo('/');await header();await page.getByText('Offline welcome',{exact:true}).first().waitFor();
 assert.equal(requests['/api/auth/me'],2,'One auth read per fresh window; route navigation reuses the session');
 // The header preloads Team settings, so exercise a failed bootstrap in a fresh
 // window instead of trying to invalidate an already initialized disabled team.
 failTeam=true;const teamPage=await context.newPage();await teamPage.goto(`${base}/team`);await header(teamPage);await teamPage.getByRole('button',{name:'Retry Team settings',exact:true}).waitFor();
 const teamReads=requests['/api/team/config'];
 failTeam=false;await teamPage.getByRole('button',{name:'Retry Team settings',exact:true}).click();await teamPage.getByRole('heading',{name:'Team workspace is not enabled',exact:true}).waitFor();
 assert.equal(requests['/api/team/config'],teamReads+1,'Failed Team bootstrap is retryable without reloading the app');await teamPage.close();
 checks.push('A failed local Team configuration keeps navigation available and retries within the page');
 await routeTo('/');await header();await page.getByText('Offline welcome',{exact:true}).first().waitFor();
 await page.evaluate(()=>{window.__contentStore=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('content');});
 contentFixture=structuredClone(contentBefore);
 const raceReads=requests['/api/content'];const releaseStale=hold('/api/content');
 await page.evaluate(()=>{void window.__contentStore.load();});await until(()=>requests['/api/content']>raceReads,'held content refresh');
 contentFixture.playlists.find(item=>item.id==='deck').items[0].title='Updated elsewhere';contentFixture.updatedAt='2030-01-01T00:00:00.000Z';
 // A second local operator socket produces the same authoritative invalidation
 // as a station-side change. Ping confirms the relay processed the frame.
 await page.evaluate(updatedAt=>new Promise((resolve,reject)=>{
  const ws=new WebSocket(`${location.protocol==='https:'?'wss:':'ws:'}//${location.host}/ws`);
  const timer=setTimeout(()=>{ws.close();reject(Error('Fixture relay timed out'));},3000);
  ws.onopen=()=>{ws.send(JSON.stringify({t:'content-updated',updatedAt}));ws.send(JSON.stringify({t:'ping',nonce:'navigation-content-race'}));};
  ws.onmessage=event=>{const value=JSON.parse(event.data);if(value.t==='pong'&&value.nonce==='navigation-content-race'){clearTimeout(timer);ws.close();resolve();}};
  ws.onerror=()=>{clearTimeout(timer);reject(Error('Fixture relay unavailable'));};
 }),contentFixture.updatedAt);
 releaseStale();await until(()=>requests['/api/content']>=raceReads+2,'follow-up content refresh after remote update');
 await page.getByText('Updated elsewhere',{exact:true}).first().waitFor();
 const conflictReads=requests['/api/content'];const releaseConflict=hold('/api/content');
 await page.evaluate(()=>{void window.__contentStore.load();});await until(()=>requests['/api/content']>conflictReads,'held read before save conflict');
 contentFixture.playlists.find(item=>item.id==='deck').items[0].title='Conflict recovered';contentFixture.updatedAt='2030-01-01T00:00:01.000Z';conflictSave=true;
 await page.evaluate(()=>{window.__conflictResult=null;void window.__contentStore.save(draft=>{draft.settings.globalFontScale=1.2;}).then(result=>window.__conflictResult=result);});
 await until(()=>saveConflicts===1,'save receives a conflict response');
 await until(async()=>await page.evaluate(()=>!window.__contentStore.content.settings.globalFontScale||window.__contentStore.content.settings.globalFontScale!==1.2),'conflicting edit rolled back');
 releaseConflict();await until(()=>requests['/api/content']>=conflictReads+2,'authoritative follow-up after save conflict');
 await until(async()=>await page.evaluate(()=>window.__conflictResult===false),'conflict save completes with a failed result');
 await page.getByText('Conflict recovered',{exact:true}).first().waitFor();
 conflictSave=false;contentFixture=null;await page.evaluate(()=>window.__contentStore.load({force:true}));await page.getByText('Offline welcome',{exact:true}).first().waitFor();
 checks.push('A remote content update and a 409 save conflict both supersede in-flight reads with authoritative local content');
 assert.deepEqual(await (await request.get(`${base}/api/content`)).json(),contentBefore,'Navigation does not change saved presentation content');
 assert.deepEqual(await (await request.get(`${base}/api/studio`)).json(),studioBefore,'Navigation does not change Program, Preview, source settings or outputs');
 assert.equal((await (await request.get(`${base}/api/studio/status`)).json()).state,'offline');
 assert.deepEqual(outputActions,[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 checks.push('Cold Studio header stays visible; offline page switching performs no publication, engine start or external request');
 console.log(JSON.stringify({checks,artifacts},null,2));
}catch(error){await page?.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});console.error(logs.slice(-2000));console.error(`Artifacts: ${artifacts}`);throw error;}
finally{await browser?.close();if(server?.exitCode===null){const exited=once(server,'exit');server.kill('SIGTERM');await exited;}await fs.rm(directory,{recursive:true,force:true,maxRetries:3});}
