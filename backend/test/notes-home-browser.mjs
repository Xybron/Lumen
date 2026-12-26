// All data, generations and presentation actions use an isolated test station.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { NotesStore } from '../dist/notes-store.js';
import { defaultRecapDesign } from '../../shared/recap.js';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root=path.resolve(import.meta.dirname,'../..'),directory=await testTempDir('lumen-notes-home-data-'),artifacts=await testTempDir('lumen-notes-home-report-');
const port=Number(process.env.LUMEN_TEST_PORT||3538),base=`http://127.0.0.1:${port}`;
const environment=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(LUMEN_|OPENAI_|ASSEMBLYAI_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
const fixture={version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},channels:[
 {id:'notes',name:'Old Notes channel',kind:'notes',playlistId:'deck',defaultMode:'manual'},
 {id:'legacy',name:'Second old channel',kind:'notes',playlistId:'legacy-deck',defaultMode:'manual'}],playlists:[
 {id:'deck',name:'Notes',items:[{id:'note',type:'notes',title:'Sunday',body:'First public point.',durationMs:30000},{id:'child',type:'notes',notesSourceId:'note',title:'Sunday',body:'Second public point.',durationMs:30000},{id:'another',type:'notes',title:'Next week',body:'Never cross into this workspace.',durationMs:30000}]},
 {id:'legacy-deck',name:'Legacy notes',items:[{id:'note',type:'notes',title:'Guest message',body:'Separate public content.',durationMs:30000}]}],sources:[],destinations:[],routes:[],program:{programSourceId:null,previewSourceId:null}};
const passages=['Courage grows when we trust God. Stand firm and keep moving with faith.','These words belong to another part of the sermon and must not be included in this selection.'];
const creative={title:'Courage for the week ahead',preacher:'Guest speaker',mainScripture:'Joshua 1',serviceDate:'2026-11-29',sections:[{kind:'summary',heading:'A steady heart',paragraphs:['Keep moving forward with courage.'],points:[]}],reviewNotes:[]};
function withNotes(fn){const store=new NotesStore(path.join(directory,'notes.db'));try{return fn(store);}finally{store.close();}}
async function until(fn,label,timeout=15000){const end=Date.now()+timeout;while(Date.now()<end){try{if(await fn())return;}catch{}await new Promise(r=>setTimeout(r,70));}throw Error(`Timed out: ${label}`);}
let server,browser,page,logs='';const errors=[],actions=[];
async function checkMenu(name){
 const menu=page.getByRole('menu');
 for(const item of await menu.getByRole('menuitem').all())assert(await item.evaluate(el=>el.getBoundingClientRect().height<=38&&el.scrollWidth<=el.clientWidth),'Menu labels fit one row');
 await page.screenshot({path:path.join(artifacts,`${name}.png`)});
}
try{
 // Seed a legacy multi-channel installation before launch, never via a bypass in production code.
 await fs.writeFile(path.join(directory,'content.json'),JSON.stringify(fixture));
 const original=withNotes(store=>{
  store.get('notes','note',{title:'Sunday',body:'Private first point.\nPrivate second point.',reference:'Joshua 1',layout:'key-points',grouping:'pointers'});
  store.get('legacy','note',{title:'Guest message',body:'Independent legacy draft.',reference:'',layout:'statement'});
  passages.forEach((text,index)=>store.appendSegment('notes','note','fixture',index,text,false));
  return store.saveRecap('notes','note',0,{content:creative,design:{...defaultRecapDesign,theme:'editorial'},source:{text:passages.join('\n\n'),hash:'fixture',phrases:2},model:'test',generatedAt:new Date().toISOString()});
 });
 const before=withNotes(store=>({note:store.get('notes','note'),legacy:store.get('legacy','note')}));
 server=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...environment,PORT:String(port),HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});server.stdout.on('data',b=>logs+=b);server.stderr.on('data',b=>logs+=b);
 await until(async()=>(await fetch(`${base}/api/studio`)).ok,'test station');
 browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const context=await browser.newContext({viewport:{width:1512,height:982}});context.setDefaultTimeout(12000);const api=context.request;
 assert.equal((await api.post(`${base}/api/auth/login`,{data:{username:'admin',password:'admin'}})).status(),200);
 const getContent=async()=>(await(await api.get(`${base}/api/content`)).json()),savedContent=await getContent();
 const duplicate={...savedContent,channels:[...savedContent.channels,{...savedContent.channels[0],id:'copy'}]};
 assert.equal((await api.put(`${base}/api/content`,{data:duplicate})).status(),409,'API blocks additional Notes instances');
 assert.equal((await api.put(`${base}/api/content`,{data:{...savedContent,channels:savedContent.channels.slice(0,1)}})).status(),409,'API retains legacy Notes identities');
 assert.deepEqual(await getContent(),savedContent);
 page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.on('request',req=>{if(req.method()==='POST'&&/\/studio\/(command|engine\/start)$/.test(new URL(req.url()).pathname))actions.push(req.url());});
 let generated=[];
 await page.route('**/recap/generate**',async route=>{
  const input=route.request().postDataJSON();generated.push(input);assert.equal(input.newSet,true);
  const result=withNotes(store=>{const selected=store.get('notes','note').segments.filter(segment=>input.segmentIds.includes(segment.id));return store.saveGeneratedRecap('notes','note',{content:{...creative,title:'Selected teaching'},design:defaultRecapDesign,source:{text:selected.map(s=>s.text).join('\n\n'),hash:'selected',phrases:selected.length},model:'test',generatedAt:new Date().toISOString()});});await route.fulfill({json:result});
 });
 await page.goto(base);const dock=page.getByRole('navigation',{name:'Channel toolbar',exact:true});await dock.getByRole('button',{name:'Open Notes',exact:true}).click();
 const library=page.getByRole('region',{name:'Notes visual library',exact:true}),workspace=page.locator('.notes-workspace-dialog'),recap=page.locator('.recap-studio');
 await library.getByRole('button',{name:'Open workspace: Sunday',exact:true}).waitFor();await until(()=>library.locator('.notes-deck-cover').count().then(n=>n===1),'private metadata');
 assert.equal(await library.locator('.notes-creation-card').count(),3,'all legacy workspaces and root groups appear once');
 assert.equal(await page.getByRole('button',{name:'Choose Notes channel',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'New Notes channel',exact:true}).count(),0);
 assert.equal(await page.locator('.presentation-transport,.playlist-rail,.upnext-rail').count(),0);
 assert.equal(await library.locator('.notes-creation-excerpt,.notes-art-badge,footer,iframe').count(),0);
 assert(await library.locator('.notes-creation-art').first().evaluate(el=>el.getBoundingClientRect().height<=151));
 const palette=await library.evaluate(el=>({bg:getComputedStyle(el).backgroundColor,card:getComputedStyle(el.querySelector('.notes-creation-card')).backgroundColor}));assert.deepEqual(palette,{bg:'rgb(23, 24, 27)',card:'rgb(23, 24, 27)'});
 await page.screenshot({path:path.join(artifacts,'notes-home.png')});
 await library.getByRole('button',{name:'Open workspace: Sunday',exact:true}).click();await workspace.getByRole('button',{name:'View creatives',exact:true}).waitFor();
 assert.equal(await workspace.getByRole('button',{name:'New creation',exact:true}).count(),0);assert.equal(await workspace.locator('.notes-transcript-pane,.notes-writing-pane,.notes-preview-pane').count(),3);
 await workspace.getByRole('button',{name:'Transcript options',exact:true}).click();
 await checkMenu('transcript-menu');await page.keyboard.press('Escape');
 await workspace.getByRole('button',{name:'View creatives',exact:true}).click();await recap.getByRole('region',{name:'Share recap',exact:true}).waitFor();
 assert.equal(await recap.locator('.recap-delivery').count(),4);assert.equal(await recap.locator('.recap-mini-card strong').last().textContent(),creative.title);assert.equal(await recap.locator('.recap-mini-document strong').textContent(),creative.title);assert.equal(await recap.locator('.recap-share-heading,.recap-heading .recap-eyebrow,.recap-collection').count(),0);assert.equal(await recap.getByRole('combobox',{name:'Saved creative set',exact:true}).count(),0,'one set needs no selector');
 await page.waitForTimeout(800);await page.screenshot({path:path.join(artifacts,'compact-sharing.png')});
 await recap.getByRole('button',{name:'Creative options',exact:true}).click();await checkMenu('creative-menu');await page.getByRole('menuitem',{name:'Transcript source',exact:true}).click();assert.equal(await recap.getByLabel('Original transcript',{exact:true}).textContent(),passages.join('\n\n'));
 await recap.getByRole('button',{name:'Close recap',exact:true}).click();
 await workspace.locator('.notes-phrase').first().click({button:'right'});await page.getByRole('menuitem',{name:'Create & share selection',exact:true}).click();await recap.getByRole('heading',{name:'Create from selection',exact:true}).waitFor();assert.equal(await recap.locator('.recap-selection-text').textContent(),passages[0]);
 await recap.getByRole('button',{name:'Create new set',exact:true}).click();await until(()=>recap.getByRole('combobox',{name:'Saved creative set',exact:true}).count().then(n=>n===1),'multiple saved sets');
 const sets=withNotes(store=>store.listRecaps('notes','note'));assert.equal(sets.length,2);assert.deepEqual(withNotes(store=>store.getRecap('notes','note',original.id)),original);assert.equal(withNotes(store=>store.getRecap('notes','note')).source.text,passages[0]);
 await recap.getByRole('combobox',{name:'Saved creative set',exact:true}).selectOption(original.id);await until(()=>recap.getByRole('combobox',{name:'Saved creative set',exact:true}).inputValue().then(v=>v===original.id),'switch older set');await recap.getByRole('button',{name:'Close recap',exact:true}).click();
 assert.equal(await workspace.getByLabel('Notes slide title',{exact:true}).inputValue(),'Selected teaching');
 assert.equal(await workspace.locator('.notes-workspace-title').textContent(),'Selected teaching');
 const renamedNote=withNotes(store=>store.get('notes','note'));assert.deepEqual(renamedNote.draft,{...before.note.draft,title:'Selected teaching'});assert.deepEqual(renamedNote.segments,before.note.segments);assert.equal(renamedNote.revision,before.note.revision+1);
 // The dock returns to the note that was open; the back arrow leads home, and each card keeps its own view.
 await dock.getByRole('button',{name:'Open Production Studio',exact:true}).click();await page.waitForURL(`${base}/studio`);await dock.getByRole('button',{name:'Open Notes',exact:true}).click();await until(()=>workspace.getByLabel('Notes slide title',{exact:true}).inputValue().then(title=>title==='Selected teaching'),'the open note is back');
 await workspace.getByRole('button',{name:'Back to visual library',exact:true}).click();await library.waitFor();await until(()=>workspace.count().then(count=>count===0),'the library is home');
 await library.getByRole('button',{name:'Open workspace: Guest message',exact:true}).click();await workspace.getByRole('button',{name:'Create & share',exact:true}).waitFor();assert.equal(await workspace.getByLabel('Notes draft text',{exact:true}).inputValue(),'Independent legacy draft.');await workspace.getByRole('button',{name:'Back to visual library',exact:true}).click();
 await library.getByRole('button',{name:'Open workspace: Selected teaching',exact:true}).click();await until(()=>workspace.locator('.notes-phrase[aria-pressed=true]').count().then(n=>n===1),'selection restored per workspace');await workspace.getByRole('button',{name:'Back to visual library',exact:true}).click();
 assert.deepEqual(actions,[],'opening, switching and creating creatives never changes Program');
 assert.deepEqual(withNotes(store=>store.get('notes','note')),renamedNote);assert.deepEqual(withNotes(store=>store.get('legacy','note')),before.legacy);assert.deepEqual(await getContent(),savedContent);
 await library.getByRole('button',{name:'New creation',exact:true}).click();await workspace.waitFor();await until(()=>workspace.getByLabel('Notes draft text',{exact:true}).inputValue().then(text=>text===''),'blank note');await workspace.getByLabel('Notes slide title',{exact:true}).fill('Next Sunday');await workspace.getByRole('button',{name:'Back to visual library',exact:true}).click();await library.getByRole('button',{name:'Open workspace: Next Sunday',exact:true}).waitFor();
 assert.equal((await getContent()).channels.length,2,'new workspaces do not create channels');assert.deepEqual(withNotes(store=>store.get('notes','note')),renamedNote);assert.deepEqual(withNotes(store=>store.get('legacy','note')),before.legacy);
 await library.getByRole('searchbox',{name:'Find a creation',exact:true}).fill('Guest');assert.equal(await library.locator('.notes-creation-card').count(),1);await library.getByRole('searchbox',{name:'Find a creation',exact:true}).fill('');
 for(const [width,height] of [[1512,982],[1024,768],[720,560],[390,844]]){await page.setViewportSize({width,height});await page.waitForTimeout(120);assert(await library.evaluate(el=>el.scrollWidth<=el.clientWidth+1),`home fits ${width}`);await page.screenshot({path:path.join(artifacts,`home-${width}.png`)});}
 await page.setViewportSize({width:1512,height:982});
 // The actual engine, not just disabled UI, refuses to step into another note.
 const indices=await page.evaluate(()=>{const engine=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('engines').engineFor('notes');engine.jumpTo(0);engine.goNext();const middle=engine.index.value;engine.goNext();const end=engine.index.value;engine.goPrev();engine.goPrev();return {middle,end,start:engine.index.value};});assert.deepEqual(indices,{middle:1,end:1,start:0});
 await library.getByRole('button',{name:'Open workspace: Selected teaching',exact:true}).click();
 let rendererStarts=0;await page.route(`${base}/api/studio/engine/start`,route=>{rendererStarts++;return route.fulfill({json:{state:'running',fps:30,levels:{},sources:{},sourceErrors:{},recording:null}});});
 await workspace.getByRole('button',{name:'Present now',exact:true}).click();await workspace.getByRole('group',{name:'Presented workspace slides',exact:true}).waitFor();
 await workspace.getByRole('button',{name:'Next presented slide',exact:true}).click();assert(await workspace.getByRole('button',{name:'Next presented slide',exact:true}).isDisabled());assert(await workspace.getByRole('button',{name:'Previous presented slide',exact:true}).isEnabled());assert.equal(rendererStarts,1);
 await page.screenshot({path:path.join(artifacts,'workspace-presentation.png')});
 await workspace.getByRole('button',{name:'Back to visual library',exact:true}).click();await page.reload();await page.getByRole('button',{name:'Open Notes',exact:true}).click();await library.waitFor();assert.equal(await workspace.count(),0);assert.equal(await library.locator('.notes-creation-card').count(),4);
 // Permanent deletion uses a disposable station, never the operator's Notes.
 const beforeDelete=await getContent();
 await library.getByRole('button',{name:'Options for Selected teaching',exact:true}).click();
 const deleteItem=page.getByRole('menuitem',{name:'Delete note…',exact:true});
 const menuLayout=await deleteItem.evaluate(el=>{
  const menu=el.closest('[role="menu"]'),label=el.querySelector('span'),icon=el.querySelector('svg'),bounds=el.getBoundingClientRect();
  return {width:menu.getBoundingClientRect().width,height:bounds.height,labelHeight:label.getBoundingClientRect().height,lineHeight:parseFloat(getComputedStyle(label).lineHeight),iconWidth:icon.getBoundingClientRect().width,color:getComputedStyle(el).color,destructive:getComputedStyle(el).getPropertyValue('--status-live').trim(),variant:el.dataset.variant,overflow:el.scrollWidth>el.clientWidth};
 });
 assert(menuLayout.width>=160&&menuLayout.width<=200,'Note actions use a compact menu width independent of the icon trigger');
 assert(menuLayout.height<=38&&menuLayout.labelHeight<=menuLayout.lineHeight+1,'Delete stays on one compact row');
 assert(menuLayout.iconWidth<=16&&!menuLayout.overflow);assert.equal(menuLayout.variant,'destructive');
 await page.screenshot({path:path.join(artifacts,'notes-delete-menu.png')});
 await page.keyboard.press('Escape');await until(()=>library.getByRole('button',{name:'Options for Selected teaching',exact:true}).evaluate(el=>el===document.activeElement),'menu restores trigger focus');
 await page.keyboard.press('Enter');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
 await page.getByRole('button',{name:'Keep note',exact:true}).click();assert.equal(await library.locator('.notes-creation-card').count(),4,'Cancel keeps the card');
 await library.getByRole('button',{name:'Options for Selected teaching',exact:true}).click();await page.getByRole('menuitem',{name:'Delete note…',exact:true}).click();
 await page.getByRole('button',{name:'Delete note',exact:true}).click();await until(()=>library.locator('.notes-creation-card').count().then(n=>n===3),'deleted card disappears');
 assert.deepEqual((await getContent()).playlists.find(p=>p.id==='deck').items.map(i=>i.id),beforeDelete.playlists.find(p=>p.id==='deck').items.filter(i=>!['note','child'].includes(i.id)).map(i=>i.id));
 assert.equal((await api.get(`${base}/api/notes/channels/notes/items/note`)).status(),404,'deleted workspace cannot be reopened or edited');
 assert.equal(await library.getByRole('button',{name:'Trash',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'Undo',exact:true}).count(),0);
 assert.equal(withNotes(store=>store.db.prepare('SELECT COUNT(*) AS n FROM notes_documents WHERE channelId=? AND itemId IN (?,?)').get('notes','note','child').n),0);
 assert.equal(withNotes(store=>store.listRecaps('notes','note').length),0);
 assert.deepEqual(withNotes(store=>store.get('legacy','note')),before.legacy,'Same ID in another channel is untouched');
 await page.reload();await page.getByRole('button',{name:'Open Notes',exact:true}).click();await library.waitFor();assert.equal(await library.locator('.notes-creation-card').count(),3);
 assert.equal(await library.getByRole('button',{name:'Open workspace: Selected teaching',exact:true}).count(),0,'Deleted note stays deleted after reload');
 assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,artifacts,checks:['single Notes entry','legacy workspaces preserved','compact neutral cards','default library','per-workspace resume','context and selected transcript generation','saved creative sets','generated title updates workspace and library','illustrated share previews','new blank creation','private navigation','scoped engine and presentation controls','responsive layouts','cancel deletion','delete grouped note','permanent deletion','no Trash or Undo','unrelated private data preserved']},null,2));
}catch(error){if(page)await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});console.error(logs.slice(-1600));console.error(artifacts);throw error;}
finally{await browser?.close();if(server){server.kill('SIGTERM');await new Promise(resolve=>server.once('exit',resolve));}await fs.rm(directory,{recursive:true,force:true});}
