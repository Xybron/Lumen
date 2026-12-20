import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium, _electron } from 'playwright-core';
import { NotesStore } from '../dist/notes-store.js';
import { defaultRecapDesign,recapHTML } from '../../shared/recap.js';
import { LUMEN_MARK_PATH } from '../../shared/brand.js';
import sharp from 'sharp';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root=path.resolve(import.meta.dirname,'../..'),directory=await testTempDir('lumen-recap-station-'),artifacts=await testTempDir('lumen-recap-report-');
const port=Number(process.env.LUMEN_TEST_PORT||3529),base=`http://127.0.0.1:${port}`,chrome=process.env.LUMEN_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const environment=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(LUMEN_|OPENAI_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server,browser,application,page,logs='';const errors=[];
const transcript='Today we reflect on courage. Courage is not the absence of fear. Stand firm and keep moving with faith. Read Joshua chapter one. Speak with care and listen before you act.';
const recapContent={title:'Courage for the week ahead',preacher:'Guest speaker',mainScripture:'Joshua 1',serviceDate:'2026-11-29',sections:[
 {kind:'summary',heading:'A steady heart',paragraphs:['Courage is the decision to stay faithful through uncertainty. The message invites us to act with care, hold on to hope and keep moving even when the next step feels difficult.','The teaching comes back to a simple practice: listen before acting, choose words thoughtfully and make room for a courageous response.'],points:[]},
 {kind:'teachings',heading:'Key teachings',paragraphs:[],points:['Courage is not the absence of fear.','Words shape the way we respond to difficult situations.','Listening makes room for wiser action.']},
 {kind:'lesson',heading:'1. Keep moving with faith',paragraphs:[],points:['Stand firm when the path is uncertain.','Take a practical step with care and conviction.']},
 {kind:'application',heading:'Put it into practice',paragraphs:[],points:Array.from({length:14},(_,i)=>`Practice ${i+1}: Pause, listen and respond with courage. Choose one small step that helps you move forward while caring for the people around you.`)},
 {kind:'closing',heading:'Carry this with you',paragraphs:['Take the next step with a steady heart.'],points:[]}
],reviewNotes:['Confirm the speaker’s name before sharing.']};
const withNotes=fn=>{const store=new NotesStore(path.join(directory,'notes.db'));try{return fn(store);}finally{store.close();}};
async function until(fn,label,timeout=20000){const end=Date.now()+timeout;while(Date.now()<end){try{if(await fn())return;}catch{}await new Promise(resolve=>setTimeout(resolve,80));}throw Error(`Timed out: ${label}`);}
async function dockOverlaysWithoutResizing(panel,label){
 const dock=page.getByRole('navigation',{name:'Channel toolbar',exact:true});
 const before=await panel.boundingBox();
 assert.equal(Math.round(before.y),16,`${label}: small top inset`);
 assert.equal(Math.round(before.height),950,`${label}: full available height`);
 assert.equal(Math.round(before.width),1460,`${label}: generous width`);
 const grip=await dock.getByRole('button',{name:'Move toolbar',exact:true}).boundingBox();
 await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);await page.mouse.down();await page.mouse.move(grip.x+grip.width/2,400,{steps:16});await page.mouse.up();await page.waitForTimeout(200);
 assert((await dock.boundingBox()).y<500,`${label}: dock moved`);
 assert.deepEqual(await panel.boundingBox(),before,`${label}: dragging dock does not resize or shift workspace`);
 await dock.getByRole('button',{name:'Collapse toolbar',exact:true}).click();await page.waitForTimeout(180);
 assert.deepEqual(await panel.boundingBox(),before,`${label}: collapsing dock does not resize workspace`);
 await dock.getByRole('button',{name:'Expand toolbar',exact:true}).click();await page.waitForTimeout(180);
 assert.deepEqual(await panel.boundingBox(),before,`${label}: expanding dock does not resize workspace`);
 await dock.getByRole('button',{name:'Reset toolbar position',exact:true}).click();await page.waitForTimeout(180);
 assert.deepEqual(await panel.boundingBox(),before,`${label}: resetting dock does not resize workspace`);
}
async function parkDock(){
 const dock=page.getByRole('navigation',{name:'Channel toolbar',exact:true});
 const collapse=dock.getByRole('button',{name:'Collapse toolbar',exact:true});if(await collapse.count())await collapse.click();
 const grip=await dock.getByRole('button',{name:'Move toolbar',exact:true}).boundingBox();
 await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);await page.mouse.down();await page.mouse.move(28,125,{steps:12});await page.mouse.up();await page.waitForTimeout(150);
}
try{
 const fixture={version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},channels:[{id:'notes',name:'Notes',kind:'notes',playlistId:'deck',defaultMode:'manual'}],playlists:[{id:'deck',name:'Notes',items:[{id:'note',type:'notes',title:'Courage',body:'Published draft stays unchanged.',layout:'key-points'}]}],schedules:[]};
 await fs.writeFile(path.join(directory,'content.json'),JSON.stringify(fixture));
 server=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...environment,PORT:String(port),HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base,LUMEN_CHROME_PATH:chrome},stdio:['ignore','pipe','pipe']});server.stdout.on('data',b=>logs+=b);server.stderr.on('data',b=>logs+=b);
 await until(async()=>(await fetch(`${base}/api/studio`)).ok,'isolated station');
 let context;
 if(process.env.LUMEN_TEST_ELECTRON==='1'){
   const main=path.join(directory,'preview-test.cjs');
   await fs.writeFile(main,`const {app,BrowserWindow}=require('electron');app.setPath('userData',${JSON.stringify(path.join(directory,'electron-profile'))});app.whenReady().then(()=>{const win=new BrowserWindow({width:1512,height:982,useContentSize:true,show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});win.loadURL('about:blank');});`);
   application=await _electron.launch({executablePath:path.join(root,'desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),args:[main],env:environment});
   context=application.context();await context.grantPermissions(['clipboard-read','clipboard-write']);
 }else{
   browser=await chromium.launch({executablePath:chrome,headless:true});context=await browser.newContext({viewport:{width:1512,height:982},permissions:['clipboard-read','clipboard-write'],acceptDownloads:true});
 }
 context.setDefaultTimeout(15000);const api=context.request;
 assert.equal((await api.post(`${base}/api/auth/login`,{data:{username:'admin',password:'admin'}})).status(),200);

 withNotes(store=>{store.get('notes','note',{title:'Courage',body:'Private draft stays unchanged.',reference:'Joshua 1',layout:'key-points'});store.appendSegment('notes','note','fixture',0,transcript,false);});
 const beforeContent=await(await api.get(`${base}/api/content`)).json();const endpoint=`${base}/api/notes/channels/notes/items/note`,beforeNotes=await(await api.get(endpoint)).json();
 const logo=await sharp({create:{width:160,height:80,channels:4,background:'#c4dba4'}}).composite([{input:Buffer.from('<svg width="160" height="80"><text x="18" y="48" font-size="22">CHURCH</text></svg>')}]).png().toBuffer();
 const branding=await api.patch(`${base}/api/settings/workspace`,{data:{revision:0,name:'Grace Church',location:'Accra',logo:`data:image/png;base64,${logo.toString('base64')}`}});assert.equal(branding.status(),200,await branding.text());
 page=application?await application.firstWindow():await context.newPage();page.on('pageerror',e=>errors.push(e.message));let generations=0;
 await page.addInitScript(()=>window.addEventListener('message',event=>{
   if(!window.delayRecapReadiness||event.data?.type!=='recap-ready'||event.data.testDelayed)return;
   event.stopImmediatePropagation();
   const {data,source,origin}=event;
   setTimeout(()=>window.dispatchEvent(new MessageEvent('message',{data:{...data,testDelayed:true},source,origin})),400);
 },true));
 await page.route('**/recap/generate',async route=>{generations++;const input=route.request().postDataJSON();assert.equal(input.source,'transcript');assert.equal(input.preacher,'Guest speaker');const result=withNotes(store=>store.saveGeneratedRecap('notes','note',{content:recapContent,design:{...defaultRecapDesign,shape:'landscape',logo:false},source:{text:transcript,hash:'fixture',phrases:1},model:'test-fixture',generatedAt:new Date().toISOString()}));await route.fulfill({json:result});});
 await page.goto(base);await page.getByRole('button',{name:'Open Notes',exact:true}).click();await page.getByRole('button',{name:/^Open workspace:/}).first().click();await page.waitForTimeout(200);await dockOverlaysWithoutResizing(page.locator('.notes-workspace-dialog'),'Notes');await page.locator('.notes-header-actions').getByRole('button',{name:'Create & share',exact:true}).click();const recap=page.locator('.recap-studio');await page.waitForTimeout(200);await dockOverlaysWithoutResizing(page.locator('.recap-dialog'),'Create & share');await parkDock();
 // Entry stays focused on the transcript. Optional fields are keyboard-accessible,
 // and switching source/viewport never discards entered text or starts generation.
 await recap.getByRole('heading',{name:'Create & share',exact:true,level:3}).waitFor();
 assert.equal(await recap.locator('.recap-editorial-art').count(),1,'Original artwork accompanies the focused form');
 assert(await recap.locator('.recap-editorial').evaluate(el=>el.getBoundingClientRect().width<=1001),'Entry stays bounded on wide screens');
 assert.equal(await recap.locator('.recap-heading').count(),0,'No repeated introduction above the entry');
 const entryPalette=await recap.locator('.recap-sources button[aria-pressed=true]').evaluate(el=>({fill:getComputedStyle(el).backgroundColor,ink:getComputedStyle(el).color}));assert.deepEqual(entryPalette,{fill:'rgb(36, 38, 42)',ink:'rgb(244, 244, 245)'},'Source switch uses neutral platform colors');
 const details=recap.locator('.recap-service-details'),summary=details.locator('summary');
 assert.equal(await details.getAttribute('open'),null,'Optional service details start collapsed');
 assert(await recap.getByText('All captured phrases from this note are ready.',{exact:true}).isVisible());
 await recap.getByRole('button',{name:'Paste transcript',exact:true}).click();
 const raw=recap.getByRole('textbox',{name:'Raw service transcript',exact:true}),create=recap.getByRole('button',{name:'Create recap',exact:true});
 assert(await create.isDisabled(),'Empty pasted transcript cannot generate');
 await raw.fill(transcript);assert(await create.isEnabled());
 const palette=await recap.evaluate(el=>{const css=getComputedStyle(el),field=getComputedStyle(el.querySelector('textarea'));return {surface:css.backgroundColor,ink:css.color,field:field.backgroundColor};});
 assert.deepEqual(palette,{surface:'rgb(23, 24, 27)',ink:'rgb(244, 244, 245)',field:'rgb(28, 30, 33)'},'Recap UI matches Lumen charcoal surfaces and neutral text');
 assert(await recap.getByText(`${transcript.split(/\s+/).length} words`,{exact:true}).isVisible());
 await summary.focus();await summary.press('Enter');await recap.getByLabel('Preacher',{exact:true}).fill('Guest speaker');
 await summary.press('Enter');assert.equal(await details.getAttribute('open'),null);
 await recap.getByRole('button',{name:'Captured',exact:true}).click();await recap.getByRole('button',{name:'Paste transcript',exact:true}).click();
 assert.equal(await raw.inputValue(),transcript);
 for(const [width,height] of [[1512,982],[980,560],[720,480],[390,844]]){
   await page.setViewportSize({width,height});await page.waitForTimeout(150);await parkDock();
   assert(await recap.evaluate(el=>el.scrollWidth<=el.clientWidth+1),`Entry has no horizontal overflow at ${width}`);
   assert(await raw.isVisible(),`Transcript remains visible at ${width}`);
   await create.scrollIntoViewIfNeeded();
   assert(await create.evaluate(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}),`Create action is reachable after moving the floating dock at ${width}`);
   await summary.click();await recap.getByLabel('Service date',{exact:true}).scrollIntoViewIfNeeded();
   assert(await recap.evaluate(el=>el.scrollWidth<=el.clientWidth+1),`Expanded details fit at ${width}`);
   await summary.click();await recap.evaluate(el=>el.scrollTop=0);
   await page.screenshot({path:path.join(artifacts,`recap-entry-${width}.png`)});
 }
 assert.equal(generations,0,'Entry controls never generate automatically');
 await page.setViewportSize({width:1512,height:982});
 await recap.getByRole('button',{name:'Captured',exact:true}).click();
 await summary.click();assert.equal(await recap.getByLabel('Preacher',{exact:true}).inputValue(),'Guest speaker');await summary.click();
 await create.click();await recap.getByRole('heading',{name:'Courage for the week ahead',exact:true}).waitFor();assert.equal(generations,1);await page.screenshot({path:path.join(artifacts,'recap-review.png')});
 await recap.getByRole('button',{name:'Edit section',exact:true}).click();const paragraphEditor=recap.getByLabel('Paragraphs',{exact:false});await paragraphEditor.fill('An edited');await paragraphEditor.pressSequentially(' summary that keeps every important idea.');assert.equal(await paragraphEditor.inputValue(),'An edited summary that keeps every important idea.');await paragraphEditor.press('Enter');await paragraphEditor.press('Enter');await paragraphEditor.pressSequentially('A second paragraph for study.');assert((await paragraphEditor.inputValue()).includes('idea.\n\nA second'));await recap.getByRole('button',{name:'Done editing',exact:true}).click();await until(async()=>((await(await api.get(`${endpoint}/recap`)).json()).recap.content.sections[0].paragraphs[0]).startsWith('An edited'),'autosave');
 // Source, generation and previews are exclusive destinations, never stacked forms.
 const workspace=recap.getByRole('navigation',{name:'Recap workspace',exact:true});
 await recap.getByRole('button',{name:'Creative options',exact:true}).click();await page.getByRole('menuitem',{name:'Transcript source',exact:true}).click();
 assert.equal(await recap.getByLabel('Original transcript',{exact:true}).textContent(),transcript);
 assert.equal(await recap.locator('.recap-source,.recap-review,.recap-design,.recap-share').count(),0,'Source contains no generation form or recap workspace');
 await until(()=>recap.getByRole('heading',{name:'Transcript source',exact:true}).evaluate(el=>document.activeElement===el),'Source heading receives focus after the options menu closes');
 await page.screenshot({path:path.join(artifacts,'recap-source.png')});
 await recap.getByRole('button',{name:'Create a new recap',exact:true}).click();
 assert.equal(await recap.locator('.recap-review,.recap-source-reader').count(),0);
 await recap.getByRole('button',{name:'Paste transcript',exact:true}).click();
 await recap.getByLabel('Raw service transcript',{exact:true}).fill(`${transcript} A new draft.`);
 await workspace.getByRole('button',{name:'Design',exact:true}).click();
 assert.equal(await recap.locator('.recap-source,.recap-source-reader').count(),0,'Design removes source form');
 await recap.getByRole('button',{name:'Creative options',exact:true}).click();await page.getByRole('menuitem',{name:'Transcript source',exact:true}).click();
 await recap.getByRole('button',{name:'Create a new recap',exact:true}).click();
 assert((await recap.getByLabel('Raw service transcript',{exact:true}).inputValue()).endsWith('A new draft.'),'Navigation preserves unsubmitted transcript');
 await recap.getByRole('button',{name:'Back to recap',exact:true}).click();
 assert(await recap.getByRole('region',{name:'Recap design',exact:true}).isVisible());
 assert.equal(generations,1,'Source navigation never generates');
 await workspace.getByRole('button',{name:'Share',exact:true}).click();await recap.getByRole('button',{name:'Copy text',exact:true}).click();const copied=await page.evaluate(()=>navigator.clipboard.readText());assert(copied.includes('Practice 14'));assert(copied.endsWith('Created with Lumen'));assert(copied.includes('An edited summary'));
 await page.screenshot({path:path.join(artifacts,'recap-share.png')});
 await recap.getByRole('button',{name:'Preview & formatting',exact:true}).click();
 assert.equal(await recap.locator('.recap-share,.recap-source').count(),0,'Text formatting is a direct destination');
 assert((await recap.getByLabel('Full recap to copy',{exact:true}).inputValue()).includes('Practice 14'));
 assert(await recap.getByRole('heading',{name:'Text recap',exact:true}).evaluate(el=>document.activeElement===el));
 await recap.getByRole('button',{name:'Plain text',exact:true}).click();
 await recap.getByRole('checkbox',{name:'Include emojis',exact:true}).uncheck();
 assert(!(await recap.getByLabel('Full recap to copy',{exact:true}).inputValue()).includes('📅'));
 await page.screenshot({path:path.join(artifacts,'recap-text.png')});
 await recap.getByRole('button',{name:'All share options',exact:true}).click();
 await recap.locator('.recap-delivery').filter({hasText:'Image carousel'}).getByRole('button',{name:'Preview & design',exact:true}).click();const preview=page.frameLocator('iframe[title="Designed recap preview"]');await preview.locator('.sheet').first().waitFor();await until(()=>recap.locator('.recap-film button').count().then(n=>n>2),'preview pages');await page.screenshot({path:path.join(artifacts,'recap-design.png')});
 // Hold readiness briefly to exercise a slow replacement without changing the
 // renderer. Replayed messages retain their actual frame source, including
 // messages from superseded frames that the preview must ignore.
 await page.evaluate(()=>window.delayRecapReadiness=true);
 const stage=recap.locator('.recap-stage');
 const settled=()=>until(async()=>await stage.getAttribute('data-preview-state')==='ready','preview settled');
 await settled();
 const painted=await sharp(await stage.locator('.recap-preview-active').screenshot()).stats();
 assert(painted.channels.slice(0,3).some(channel=>channel.stdev>8),'Preview paints actual artwork, not an empty frame');
 assert.equal(await recap.getByText('The full recap flows across pages. No tiny text or clipped teaching.',{exact:true}).count(),0);
 await recap.getByRole('button',{name:'Page 3',exact:true}).click();
 await until(()=>preview.locator('.sheet').nth(2).isVisible(),'third page selected');
 const beforeScroll=await recap.evaluate(el=>el.scrollTop),beforeStage=await stage.boundingBox();
 await page.evaluate(()=>{window.motionSamples=[];window.sampleMotion=true;const sample=()=>{if(!window.sampleMotion)return;const stage=document.querySelector('.recap-stage'),frames=[...stage.querySelectorAll('iframe')],active=stage.querySelector('.recap-preview-active');window.motionSamples.push({state:stage.dataset.previewState,frames:frames.length,opaque:frames.some(el=>{const css=getComputedStyle(el);return css.visibility==='visible'&&Number(css.opacity)>.99;}),blend:active?Number(getComputedStyle(active).opacity):null,count:document.querySelectorAll('.recap-film button').length,scroll:document.querySelector('.recap-studio').scrollTop});requestAnimationFrame(sample);};requestAnimationFrame(sample);});
 await recap.getByRole('button',{name:'Ember',exact:true}).click();
 await stage.locator('.recap-preview-pending').waitFor({state:'attached'});
 assert.equal(await recap.getByRole('button',{name:'Page 3',exact:true}).getAttribute('aria-pressed'),'true','Selection stays on the current teaching while preparing');
 assert.equal(await stage.locator('.recap-preview-active').count(),1,'Previous preview stays mounted while loading');
 await settled();
 const samples=await page.evaluate(()=>{window.sampleMotion=false;return window.motionSamples;});
 assert(samples.some(s=>s.state==='updating'&&s.frames===2),'Old and preparing previews overlap');
 assert(samples.some(s=>s.state==='transitioning'&&s.blend>0&&s.blend<1),'New style crossfades instead of cutting');
 assert(samples.every(s=>s.opaque&&s.count>0),'Preview and filmstrip never blank during a style change');
 assert(samples.every(s=>Math.abs(s.scroll-beforeScroll)<2),'Style selection never scrolls the workspace');
 assert.deepEqual(await stage.boundingBox(),beforeStage,'Canvas layout stays fixed during style changes');
 assert.equal(await recap.getByRole('button',{name:'Page 3',exact:true}).getAttribute('aria-pressed'),'true');
 assert(await preview.locator('.sheet').nth(2).isVisible(),'New style opens on the same page, not the cover');
 await fs.writeFile(path.join(artifacts,'style-motion-samples.json'),JSON.stringify(samples,null,2));
 // A newer choice must win even if an earlier hidden document is still loading.
 await recap.getByRole('button',{name:'Aurora',exact:true}).click();await stage.locator('.recap-preview-pending').waitFor({state:'attached'});
 await recap.getByRole('button',{name:'Verdant',exact:true}).click();await stage.locator('.recap-preview-pending').waitFor({state:'attached'});
 await recap.getByRole('button',{name:'Editorial',exact:true}).click();await settled();await page.waitForTimeout(350);
 assert.equal(await preview.locator('.sheet').nth(2).evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(243, 238, 226)','Latest style wins');
 assert.equal(await stage.locator('iframe').count(),1,'Old and cancelled preview frames are released');
 await page.emulateMedia({reducedMotion:'reduce'});await recap.getByRole('button',{name:'Aurora',exact:true}).click();await settled();
 assert.equal(await stage.locator('.recap-preview-active').evaluate(el=>getComputedStyle(el).animationName),'none','Reduced motion skips the blend');
 assert.equal(await recap.getByRole('button',{name:'Page 3',exact:true}).getAttribute('aria-pressed'),'true');
 await page.emulateMedia({reducedMotion:'no-preference'});
 // Leaving during preparation cancels its work and reopening stays on this page.
 await recap.getByRole('button',{name:'Verdant',exact:true}).click();await stage.locator('.recap-preview-pending').waitFor({state:'attached'});
 await workspace.getByRole('button',{name:'Share',exact:true}).click();await recap.locator('.recap-delivery').filter({hasText:'Image carousel'}).getByRole('button',{name:'Preview & design',exact:true}).click();await settled();
 assert(await preview.locator('.sheet').nth(2).isVisible(),'Returning to Design keeps the selected page');
 await recap.getByRole('button',{name:'Ember',exact:true}).click();await recap.getByRole('group',{name:'Image format',exact:true}).getByRole('button',{name:'Square 1:1',exact:true}).click();await until(async()=>((await(await api.get(`${endpoint}/recap`)).json()).recap.design.shape)==='square','design saved');
 // Visual format choices retain independent image and PDF settings.
 const imageFormats=recap.getByRole('group',{name:'Image format',exact:true});
 const pictorialRatios=await imageFormats.locator('.recap-format-sheet').evaluateAll(els=>els.map(el=>{const r=el.getBoundingClientRect();return r.width/r.height;}));
 for(const [index,ratio] of [4/5,1,9/16,16/9].entries())assert(Math.abs(pictorialRatios[index]-ratio)<.03,'Format illustration matches its actual proportions');
 for(const label of ['Portrait 4:5','Square 1:1','Story 9:16','Landscape 16:9']){
   const choice=imageFormats.getByRole('button',{name:label,exact:true});await choice.focus();await choice.press('Space');
   assert.equal(await choice.getAttribute('aria-pressed'),'true');
   await settled();assert(await recap.locator('.recap-film button').count()>2,`Pages for ${label}`);
   const pixels=await sharp(await stage.locator('.recap-preview-active').screenshot()).stats();
   assert(pixels.channels.slice(0,3).some(channel=>channel.stdev>8),`${label} paints its artwork`);
 }
 await imageFormats.getByRole('button',{name:'Square 1:1',exact:true}).click();
 await recap.getByRole('checkbox',{name:'Show church logo',exact:true}).check();await settled();
 assert(await preview.locator('.sheet').nth(2).locator('.logo').isVisible(),'Workspace logo renders on the selected page when enabled');
 for(const [width,height] of [[1512,982],[980,560],[720,480],[390,844]]){
   await page.setViewportSize({width,height});await page.waitForTimeout(120);
   assert(await recap.evaluate(el=>el.scrollWidth<=el.clientWidth+1),`Design fits ${width}`);
   const footer=recap.getByRole('textbox',{name:'Footer Optional',exact:true});await footer.scrollIntoViewIfNeeded();
   const spacing=await footer.evaluate(el=>{const label=el.parentElement.querySelector('.recap-field-label').getBoundingClientRect();return el.getBoundingClientRect().top-label.bottom;});
   assert(spacing>=9,`Footer label has breathing room at ${width}: ${spacing}`);
   await workspace.getByRole('button',{name:'Share',exact:true}).click();
   await recap.locator('.recap-delivery').filter({hasText:'Image carousel'}).getByRole('button',{name:'Preview & design',exact:true}).click();
   assert.equal(await recap.locator('.recap-source,.recap-source-reader,.recap-share').count(),0);
   assert(await recap.evaluate(el=>el.scrollTop<2),`Preview starts at the destination at ${width}`);
   await settled();const frameBox=await recap.locator('iframe[title="Designed recap preview"]').boundingBox(),studioBox=await recap.boundingBox();
   assert(frameBox.y<studioBox.y+studioBox.height,`Preview visible without scrolling at ${width}`);
   await until(()=>recap.locator('.recap-film button').count().then(n=>n>2),`Preview ready at ${width}`);
   await page.screenshot({path:path.join(artifacts,`recap-design-${width}.png`)});
   if(width===1512){await recap.locator('.recap-formats').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'recap-design-controls.png')});}
 }
 await page.setViewportSize({width:1512,height:982});
 await recap.getByRole('button',{name:'Ready to share',exact:true}).click();
 await recap.getByRole('button',{name:'Preview & layout',exact:true}).click();
 const pdfFormats=recap.getByRole('group',{name:'PDF orientation',exact:true});
 await pdfFormats.getByRole('button',{name:'Landscape pages',exact:true}).click();
 assert.equal(await pdfFormats.getByRole('button',{name:'Landscape pages',exact:true}).getAttribute('aria-pressed'),'true');
 await until(async()=>((await(await api.get(`${endpoint}/recap`)).json()).recap.design.pdfOrientation)==='landscape','PDF orientation saved');
 await recap.getByRole('group',{name:'Design output',exact:true}).getByRole('button',{name:'Images',exact:true}).click();
 assert.equal(await imageFormats.getByRole('button',{name:'Square 1:1',exact:true}).getAttribute('aria-pressed'),'true','Image format preserved');
 await recap.getByRole('button',{name:'Ready to share',exact:true}).click();
 assert.equal(generations,1,'Preview and design never regenerate');
 async function download(label,name){
   const target=path.join(artifacts,name);
   if(application){
     await application.evaluate(({session},target)=>{globalThis.recapDownload='pending';session.defaultSession.once('will-download',(_event,item)=>{item.setSavePath(target);item.once('done',(_event,state)=>globalThis.recapDownload=state);});},target);
     await recap.getByRole('button',{name:label,exact:true}).click();
     await until(()=>application.evaluate(()=>globalThis.recapDownload==='completed'),label,60000);
   }else{
     const complete=page.waitForEvent('download',{timeout:60000});await recap.getByRole('button',{name:label,exact:true}).click();await(await complete).saveAs(target);
   }
   return fs.readFile(target);
 }
 assert((await download('Download PDF','study.pdf')).subarray(0,4).toString()==='%PDF');
 assert((await download('Download images','carousel.zip')).readUInt32LE(0)===0x04034b50);
 await recap.getByRole('button',{name:'Close recap',exact:true}).click();await page.locator('.notes-header-actions').getByRole('button',{name:'View creatives',exact:true}).click();await recap.getByRole('button',{name:'Creative options',exact:true}).waitFor();await recap.getByRole('navigation',{name:'Recap workspace',exact:true}).getByRole('button',{name:'Notes',exact:true}).click();assert.equal(generations,1,'Opening an existing recap does not regenerate');assert(await recap.getByText('An edited summary that keeps every important idea.',{exact:true}).isVisible());
 await recap.getByRole('button',{name:'Share',exact:true}).last().click();await page.setViewportSize({width:390,height:844});await page.waitForTimeout(700);console.log('Mobile layout',await recap.evaluate(el=>({rect:el.getBoundingClientRect().toJSON(),panel:el.parentElement.getBoundingClientRect().toJSON(),hidden:el.closest('[aria-hidden=true]')?.className,opacity:getComputedStyle(el).opacity})));await page.screenshot({path:path.join(artifacts,'recap-mobile.png')});assert(await recap.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'No narrow-screen horizontal overflow');
 assert.deepEqual((await(await api.get(endpoint)).json()).draft,{...beforeNotes.draft,title:recapContent.title});assert.deepEqual((await(await api.get(endpoint)).json()).segments,beforeNotes.segments);assert.deepEqual(await(await api.get(`${base}/api/content`)).json(),beforeContent);
 // Every format uses the same renderer. Assert all text survives pagination and
 // every page stays inside its content area, even with long sections.
 let render;
 if(application){const opened=application.waitForEvent('window');await application.evaluate(({BrowserWindow})=>{const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});win.loadURL('about:blank');});render=await opened;}else render=await context.newPage();
 const saved=(await(await api.get(`${endpoint}/recap`)).json()).recap;
 async function verifyBranding(){
   const result=await render.evaluate(expected=>[...document.querySelectorAll('.sheet')].every(sheet=>{
     const credit=sheet.querySelector('.credit'),mark=credit?.querySelector('.credit-mark'),path=mark?.querySelector('path');
     if(path?.getAttribute('d')!==expected||credit.getAttribute('aria-label')!=='Created with Lumen')return false;
     const a=sheet.getBoundingClientRect(),b=credit.getBoundingClientRect(),m=mark.getBoundingClientRect();
     return m.width>0&&m.height>0&&b.left>=a.left&&b.right<=a.right&&b.bottom<=a.bottom;
   }),LUMEN_MARK_PATH);
   assert(result,'Official Lumen mark and credit fit on every exported page');
 }
 for(const theme of ['verdant','aurora','ember','editorial'])for(const shape of ['portrait','square','story','landscape']){
   await render.setContent(recapHTML(saved.content,{...saved.design,theme,shape},{name:'Grace Church',logo:`data:image/png;base64,${logo.toString('base64')}`},'images'));
   await render.waitForFunction(()=>window.recapReady||window.recapError);const state=await render.evaluate(()=>({error:window.recapError,count:window.recapReady?.count,overflow:[...document.querySelectorAll('.copy')].some(el=>el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1),text:[...document.querySelectorAll('.copy')].map(el=>el.innerText).join('\n')}));assert(!state.error,`${theme}/${shape}: ${state.error}`);assert(!state.overflow,`${theme}/${shape} fits`);assert(state.text.includes('Practice 14'));assert(state.count>5);
   await verifyBranding();
   if(shape==='portrait'&&['verdant','editorial'].includes(theme))await render.locator('.sheet').first().screenshot({path:path.join(artifacts,`branded-${theme}.png`)});
 }
 const expected=saved.content.sections.flatMap(section=>[...section.paragraphs,...section.points]).join(' ').replace(/\s+/g,' ').trim();
 for(const orientation of ['portrait','landscape']){
   await render.setContent(recapHTML(saved.content,{...saved.design,pdfOrientation:orientation,logo:false,pageNumbers:false},{name:'Grace Church',logo:`data:image/png;base64,${logo.toString('base64')}`},'pdf'));
   await render.waitForFunction(()=>window.recapReady||window.recapError);
   const actual=await render.evaluate(()=>({error:window.recapError,logos:document.querySelectorAll('img').length,text:[...document.querySelectorAll('.sheet:not(.cover) .copy p,.sheet:not(.cover) .copy .point')].map(el=>el.textContent).join(' ').replace(/\s+/g,' ').trim(),overflow:[...document.querySelectorAll('.copy')].some(el=>el.scrollHeight>el.clientHeight+1)}));
   assert(!actual.error,actual.error);assert(!actual.overflow);assert.equal(actual.logos,0);assert.equal(actual.text,expected,'PDF contains every word in order');
   await verifyBranding();
 }
 assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,artifacts,checks:'continuous style crossfade, preserved page and scroll, rapid latest-choice wins, reduced motion, cancel on navigation, full-height Notes and wider recap, stable geometry during dock drag/collapse/reset, neutral platform palette, compact transcript entry, exclusive source/generation/text views, direct preview navigation, preserved source draft, keyboard visual formats, label spacing, short/narrow viewports, generate, review, edit, copy, actual PDF and ZIP, saved independent formats, reopen without AI, unchanged transcript/draft/program, all 16 theme/shape layouts'},null,2));
}catch(error){await page?.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});if(page)await fs.writeFile(path.join(artifacts,'motion-failure.json'),JSON.stringify(await page.evaluate(()=>({samples:window.motionSamples,stage:document.querySelector('.recap-stage')?.outerHTML.slice(0,1800)})).catch(()=>({})),null,2));console.error(error);console.error(logs.slice(-2000));console.error({artifacts});process.exitCode=1;}
finally{await application?.close();await browser?.close();server?.kill('SIGTERM');await fs.writeFile(path.join(artifacts,'server.log'),logs);if(server)await new Promise(resolve=>{server.once('exit',resolve);setTimeout(resolve,3000);});await fs.rm(directory,{recursive:true,force:true});}
