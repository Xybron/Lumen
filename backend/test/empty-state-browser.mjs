// Primary empty workspaces have one local illustration; supporting panels stay
// quiet. Verify offline loading, cue state colours and reachable actions using a disposable station.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const directory=await fs.mkdtemp(path.join(os.tmpdir(),'lumen-empty-states-'));
const port=await new Promise((resolve,reject)=>{const probe=net.createServer();probe.on('error',reject);probe.listen(0,'127.0.0.1',()=>{const port=probe.address().port;probe.close(()=>resolve(port));});});
const base=`http://127.0.0.1:${port}`;
const environment=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(LUMEN_|VPS_|MEDIA_ENGINE_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server,browser,page,logs='';const errors=[],checks=[],sources=new Map();
async function until(fn,label){const end=Date.now()+20000;while(Date.now()<end){try{if(await fn())return;}catch{}await new Promise(r=>setTimeout(r,80));}throw Error(`Timed out: ${label}`);}
async function json(response){assert(response.ok(),await response.text());return response.json();}
async function artwork(scope,subject){
 const figure=scope.locator(`[data-empty-subject="${subject}"]:visible`).first();await figure.waitFor();
 await until(()=>figure.locator('img').evaluate(img=>img.complete&&img.naturalWidth===540),'local artwork decoded');
 assert.equal(await figure.getAttribute('aria-hidden'),'true');
 assert.equal(await figure.locator('a,button,input,[tabindex]').count(),0,'Decorations are outside the keyboard order');
 const bounds=await figure.evaluate(el=>{const r=el.getBoundingClientRect();return {width:r.width,left:r.left,right:r.right,viewport:innerWidth};});
 assert(bounds.width>60&&bounds.width<=184&&bounds.left>=-1&&bounds.right<=bounds.viewport+1,JSON.stringify(bounds));
 sources.set(subject,await figure.locator('img').getAttribute('src'));
 assert.equal(await page.locator('.lumen-empty-artwork:visible').count(),1,'Only the primary empty workspace is illustrated');return figure;
}
async function quiet(scope){assert.equal(await scope.locator('.lumen-empty-artwork').count(),0,'Supporting panels have no branded illustrations');}
async function reachable(locator){await locator.scrollIntoViewIfNeeded();await until(()=>locator.evaluate(el=>{const r=el.getBoundingClientRect();const x=r.left+r.width/2,y=r.top+r.height/2;return y>=0&&y<=innerHeight&&el.contains(document.elementFromPoint(x,y));}),'action reachable without dock overlap');}
async function shot(name){await page.screenshot({path:path.join(directory,name+'.png')});}
try{
 server=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...environment,PORT:String(port),HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});server.stdout.on('data',b=>logs+=b);server.stderr.on('data',b=>logs+=b);
 await until(async()=>{try{return(await fetch(base+'/api/studio')).ok;}catch{return false;}},'temporary station');
 browser=await chromium.launch({executablePath:process.env.LUMEN_CHROME_PATH??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const context=await browser.newContext({viewport:{width:1512,height:982},reducedMotion:'reduce'});context.setDefaultTimeout(12000);
 await context.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
 await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 const request=context.request;await json(await request.post(base+'/api/auth/login',{data:{username:'admin',password:'admin'}}));
 const fixture={version:2,updatedAt:new Date().toISOString(),settings:{},music:{mode:'off'},channels:[],playlists:[]};
 for(const kind of ['notes','presentation','scripture','lyrics','timer']){fixture.channels.push({id:kind,name:kind[0].toUpperCase()+kind.slice(1),kind,playlistId:'pl-'+kind,defaultMode:'manual'});fixture.playlists.push({id:'pl-'+kind,name:kind,items:[]});}
 await json(await request.put(base+'/api/content',{data:fixture}));
 const initialProgram=(await json(await request.get(base+'/api/studio'))).program;
 page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 const dock=()=>page.getByRole('navigation',{name:'Channel toolbar',exact:true});
 await page.goto(base+'/media');await artwork(page,'media');await reachable(page.locator('.media-empty').getByRole('button',{name:'Upload media',exact:true}));await shot('media-desktop');
 for(const [width,height] of [[980,560],[768,480],[720,480],[640,450],[390,844]]){
  await page.setViewportSize({width,height});await artwork(page,'media');await reachable(page.locator('.media-empty').getByRole('button',{name:'Upload media',exact:true}));
  const mediaScroll=await page.locator('.media-page-scroll').boundingBox(),dockBounds=await dock().boundingBox();
  assert(mediaScroll.y+mediaScroll.height<=dockBounds.y-8,'Media scroll viewport ends above the floating dock');
  const chooser=page.waitForEvent('filechooser');await page.locator('.media-empty').getByRole('button',{name:'Upload media',exact:true}).click();await chooser;
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await shot(`media-${width}`);
 }
 checks.push('Empty Media artwork and upload remain usable offline at desktop, short/zoom-equivalent and phone widths');
 await page.setViewportSize({width:1512,height:982});
 await page.locator('.media-search input').fill('nonexistent');await quiet(page);await page.locator('.media-empty .lumen-empty-icon').waitFor();await reachable(page.getByRole('button',{name:'Clear filters',exact:true}));await page.getByRole('button',{name:'Clear filters',exact:true}).click();
 await dock().getByRole('button',{name:'Open Notes',exact:true}).click();await artwork(page,'notes');await reachable(page.locator('.notes-library-empty').getByRole('button',{name:'Create your first note',exact:true}));await quiet(page.locator('.presentation-cues'));assert.equal(await page.locator('.cue-output-state.idle').count(),1);await shot('notes-empty');
 await page.locator('.notes-library-empty').getByRole('button',{name:'Create your first note',exact:true}).click();const note=page.getByRole('dialog',{name:'Notes workspace',exact:true});await note.waitFor();await artwork(note,'transcript');await quiet(note.locator('.notes-preview-pane'));await note.getByRole('textbox',{name:'Notes draft text',exact:true}).fill('');await shot('notes-editor');await note.getByRole('heading',{name:'Ready to capture the message',exact:true}).waitFor();await page.setViewportSize({width:980,height:560});await reachable(note.getByRole('button',{name:'Close',exact:true}));await shot('notes-transcript-short');await note.getByRole('button',{name:'Close',exact:true}).click();await page.setViewportSize({width:1512,height:982});
 await dock().getByRole('button',{name:'Open Presentation',exact:true}).click();await artwork(page,'presentation');await reachable(page.locator('.presentation-empty').getByRole('button',{name:'New slide',exact:true}));
 await dock().getByRole('button',{name:'Open Scripture',exact:true}).click();await artwork(page,'scripture');await reachable(page.getByRole('button',{name:'jn3 16',exact:true}));await quiet(page.locator('.w-cue-panel'));await quiet(page.locator('.w-sidebar'));assert.equal(await page.locator('.w-preview-dot.active').count(),0);assert.equal(await page.locator('.w-live-dot.idle').count(),1);assert.equal(await page.getByTestId('channel-send-live').isDisabled(),true);assert.equal(await page.getByTestId('channel-send-live').evaluate(el=>getComputedStyle(el).backgroundColor),await page.getByTestId('prepared-cue').evaluate(el=>getComputedStyle(el).backgroundColor));await shot('scripture-empty');
 await page.getByRole('button',{name:'jn3 16',exact:true}).click();const verse=page.locator('.w-verse-result').first();await verse.waitFor();await quiet(page);await verse.click();await page.locator('.w-preview-dot.active').waitFor();await until(()=>page.getByTestId('channel-send-live').isEnabled(),'prepared verse can be sent');await quiet(page.getByTestId('prepared-cue'));assert.equal(await page.locator('.w-live-dot.idle').count(),1);await shot('scripture-prepared');
 await page.getByTestId('channel-send-live').click();await page.getByTestId('live-cue').locator('.w-preview-empty').waitFor({state:'hidden'});await until(async()=>await page.locator('.w-live-dot.idle').count()===0,'live cue status');await quiet(page.locator('.w-cue-panel'));await shot('scripture-channel-live');checks.push('Artwork gives way to search results; cue colours activate only for actual prepared/live content');
 await dock().getByRole('button',{name:'Open Lyrics',exact:true}).click();await artwork(page,'lyrics');await quiet(page.locator('.w-cue-panel'));await quiet(page.locator('.w-sidebar'));await quiet(page.locator('.w-song-panel'));await shot('lyrics-empty');await page.locator('.w-sidebar-footer').getByRole('button',{name:'Add a song',exact:true}).click();const song=page.getByRole('dialog',{name:'Add a song',exact:true});await quiet(song);await page.setViewportSize({width:720,height:480});await reachable(song.getByRole('button',{name:'Add to library',exact:true}));await shot('song-editor-short');await song.getByRole('button',{name:'Close',exact:true}).click();await page.setViewportSize({width:1512,height:982});
 checks.push('Notes, presentation, Scripture and Lyrics retain reachable creation/search controls and decorative-only artwork');
 await page.goto(base+'/recordings');await artwork(page,'recordings');await shot('recordings-empty');
 await page.goto(base+'/studio');await page.getByRole('heading',{name:'Production Studio',exact:true}).waitFor();await quiet(page);await shot('studio-empty');
 await page.getByRole('button',{name:'Add production source',exact:true}).click();const source=page.getByRole('dialog',{name:'Add a source',exact:true});await source.waitFor();await source.getByRole('group',{name:'Source type',exact:true}).getByRole('button',{name:/^Image(?:$|\s)/}).click();await quiet(source);
 for(const [width,height] of [[980,560],[640,450],[390,844]]){await page.setViewportSize({width,height});await reachable(source.getByRole('button',{name:'Choose a file',exact:true}));await reachable(source.getByRole('button',{name:'Cancel',exact:true}));assert(await source.evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
 await source.getByRole('button',{name:'Cancel',exact:true}).click();
 checks.push('Recording library has primary artwork; Studio and source picker stay quiet with reachable actions on short viewports');
 await page.setViewportSize({width:980,height:560});await page.goto(base+'/settings?section=data');await page.getByRole('button',{name:'Manage devices',exact:true}).click();const agents=page.getByRole('dialog',{name:'Capture agents',exact:true});await quiet(agents);await reachable(agents.getByRole('button',{name:'Add agent',exact:true}));await shot('agents-short');await agents.getByRole('button',{name:'Close',exact:true}).click();
 await page.getByRole('button',{name:'Open data settings',exact:true}).click();const data=page.getByRole('dialog',{name:'Data settings',exact:true});await data.getByTestId('transfer-category-media').click();await quiet(data);await reachable(data.getByRole('button',{name:'Cancel',exact:true}));await shot('data-short');await data.getByRole('button',{name:'Cancel',exact:true}).click();
 checks.push('Capture agents and empty data categories keep dialog actions reachable on a short viewport');
 await page.route('**/images/empty-states/media.webp',route=>route.abort());await page.goto(base+'/media');await page.locator('.lumen-empty-fallback').waitFor();await reachable(page.locator('.media-empty').getByRole('button',{name:'Upload media',exact:true}));
 assert.equal(await page.locator('.lumen-empty-fallback .lumen-empty-icon').count(),1);checks.push('Missing artwork degrades to a simple local icon without blocking actions');assert.equal(new Set(sources.values()).size,sources.size,'Each primary workspace uses distinct artwork');
 assert.deepEqual((await json(await request.get(base+'/api/studio'))).program,initialProgram);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({ok:true,checks,artifacts:directory},null,2));
}catch(error){if(page)await page.screenshot({path:path.join(directory,'failure.png')}).catch(()=>{});console.error(error);console.error('Artifacts:',directory);process.exitCode=1;}
finally{await browser?.close().catch(()=>{});if(server&&!server.killed)server.kill('SIGTERM');await fs.writeFile(path.join(directory,'server.log'),logs);}
