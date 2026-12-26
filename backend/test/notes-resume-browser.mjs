// Workspace continuity uses only a disposable station and synthetic speech.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { seedStationContent } from './station-notes.mjs';
import { NotesStore } from '../dist/notes-store.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const directory=await testTempDir('lumen-notes-resume-data-');
const artifacts=await testTempDir('lumen-notes-resume-report-');
const port=Number(process.env.LUMEN_NOTES_RESUME_PORT||3518),base=`http://127.0.0.1:${port}`;
const environment=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server,browser,page,logs='';const errors=[],checks=[],outputActions=[];
async function until(fn,label,timeout=15000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await fn())return;}catch(error){last=error;}await new Promise(resolve=>setTimeout(resolve,70));}throw new Error(`Timed out: ${label} ${last?.message||''}`);}
function withNotes(fn){const notes=new NotesStore(path.join(directory,'notes.db'));try{return fn(notes);}finally{notes.close();}}
try{
  const fixture={version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},
    channels:[{id:'notes',name:'Notes',kind:'notes',playlistId:'notes-deck',defaultMode:'manual'},
      {id:'guest',name:'Guest notes',kind:'notes',playlistId:'guest-deck',defaultMode:'manual'},
      {id:'presentation',name:'Presentation',kind:'presentation',playlistId:'presentation-deck',defaultMode:'manual'},
      {id:'scripture',name:'Scripture',kind:'scripture',playlistId:'scripture-deck',defaultMode:'manual'},
      {id:'lyrics',name:'Lyrics',kind:'lyrics',playlistId:'lyrics-deck',defaultMode:'manual'}],
    playlists:[{id:'notes-deck',name:'Notes',items:[{id:'note',type:'notes',title:'Resume my note',body:'Published message stays unchanged.',layout:'key-points'}]},
      {id:'guest-deck',name:'Guest notes',items:[{id:'guest-note',type:'notes',title:'Guest message',body:'Separate public message.',layout:'statement'}]},
      {id:'presentation-deck',name:'Presentation',items:[{id:'slide',type:'text',title:'Welcome',body:'Published welcome.',durationMs:120000}]},
      {id:'scripture-deck',name:'Scripture',items:[]},{id:'lyrics-deck',name:'Lyrics',items:[]}],
    sources:[],destinations:[],routes:[],program:{programSourceId:null,previewSourceId:null}};
  await seedStationContent(directory,fixture);
  server=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...environment,PORT:String(port),HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',bytes=>logs+=bytes);server.stderr.on('data',bytes=>logs+=bytes);
  await until(async()=>(await fetch(`${base}/api/studio`)).ok,'isolated station');
  browser=await chromium.launch({executablePath:process.env.LUMEN_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  const context=await browser.newContext({viewport:{width:1512,height:982}});context.setDefaultTimeout(12000);
  const request=context.request;assert.equal((await request.post(`${base}/api/auth/login`,{data:{username:'admin',password:'admin'}})).status(),200);
  const content=async()=>(await request.get(`${base}/api/content`)).json(),initialContent=await content();
  const production=async()=>(await request.get(`${base}/api/studio`)).json(),initialProgram=(await production()).program;
  const message=Array.from({length:70},(_,index)=>`Private point ${String(index+1).padStart(2,'0')}: keep these words ready for the next part of the message.`).join('\n');
  const texts=Array.from({length:60},(_,index)=>`Phrase ${String(index+1).padStart(2,'0')}. These synthetic words belong to the private transcript and should remain selected in order.`);
  const ids=withNotes(notes=>{notes.get('notes','note',{title:'Resume my note',body:message,reference:'Private reference',layout:'key-points'});return texts.map((text,index)=>notes.appendSegment('notes','note','resume-fixture',index,text,false).id);});
  page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(request.method()==='POST'&&/\/(?:listening|engine\/start|recording\/start|command)$/.test(new URL(request.url()).pathname))outputActions.push(new URL(request.url()).pathname);});
  await page.goto(base);
  const dock=()=>page.getByRole('navigation',{name:'Channel toolbar',exact:true});
  const channel=async(name,kind=name.toLowerCase())=>{ if(kind==='scripture'||kind==='notes'){await dock().getByRole('button',{name:`Open ${name}`,exact:true}).click();return;} const label=kind[0].toUpperCase()+kind.slice(1); await dock().getByRole('button',{name:`Choose ${label} channel`,exact:true}).click(); await page.getByRole('menuitem',{name:`Switch to ${name}`,exact:true}).click(); };
  const dialog=()=>page.getByRole('dialog',{name:'Notes workspace',exact:true});
  const body=()=>dialog().getByLabel('Notes draft text',{exact:true});
  const transcript=()=>dialog().getByRole('group',{name:'Private transcript text',exact:true});
  const phrase=id=>transcript().locator(`[data-phrase-id="${id}"]`);
  const selected=()=>transcript().locator('[data-phrase-id][aria-pressed="true"]').evaluateAll(elements=>elements.map(el=>Number(el.dataset.phraseId)));
  const studio=async()=>{await dock().getByRole('button',{name:'Open Production Studio',exact:true}).click();await page.waitForURL(`${base}/studio`);await dialog().waitFor({state:'hidden'});};
  const returnNotes=async()=>{await channel('Notes');await dialog().locator('.notes-workspace:not(.is-restoring)').waitFor();await body().waitFor({state:'attached'});assert.equal(await body().inputValue(),message);};
  const close=async()=>{await dialog().getByRole('button',{name:'Close',exact:true}).click();await dialog().waitFor({state:'hidden'});};
  await channel('Notes');await page.getByRole('button',{name:/^Open workspace:/}).first().click();await body().waitFor();
  await dialog().getByRole('group',{name:'Private transcript text',exact:true}).waitFor();
  await phrase(ids[8]).click();await phrase(ids[11]).click({modifiers:['Shift']});
  assert.deepEqual(await selected(),ids.slice(8,12));
  await dialog().getByRole('button',{name:'Slide appearance',exact:true}).click();
  await body().evaluate(el=>{el.focus();el.setSelectionRange(620,646,'backward');el.dispatchEvent(new Event('select',{bubbles:true}));el.scrollTop=540;});
  await transcript().evaluate(el=>{el.scrollTop=620;el.dispatchEvent(new Event('scroll'));});
  await dialog().getByRole('button',{name:'Jump to latest',exact:true}).waitFor();
  const saved=await dialog().evaluate(el=>{const body=el.querySelector('textarea'),transcript=el.querySelector('.notes-transcript');return {bodyTop:body.scrollTop,selectionStart:body.selectionStart,selectionEnd:body.selectionEnd,selectionDirection:body.selectionDirection,transcriptTop:transcript.scrollTop};});
  assert(saved.bodyTop>100&&saved.transcriptTop>100,'Fixture scrolls both long note and transcript');
  await studio();
  withNotes(notes=>notes.append('notes','note','resume-fixture',60,'New speech arrived while the operator was in Studio.',false));
  await returnNotes();
  await dialog().getByRole('group',{name:'Private transcript text',exact:true}).waitFor();
  assert.deepEqual(await selected(),ids.slice(8,12),'Range remains selected after remounting Notes');
  assert.equal(await transcript().getByRole('button').count(),61,'Returning refreshes persisted speech without losing the review position');
  await until(()=>dialog().evaluate((el,saved)=>{const body=el.querySelector('textarea'),transcript=el.querySelector('.notes-transcript');return Math.abs(body.scrollTop-saved.bodyTop)<=2&&Math.abs(transcript.scrollTop-saved.transcriptTop)<=2;},saved),'both scroll positions restored');
  const restored=await body().evaluate(el=>({start:el.selectionStart,end:el.selectionEnd,direction:el.selectionDirection}));
  assert.deepEqual(restored,{start:saved.selectionStart,end:saved.selectionEnd,direction:saved.selectionDirection},'Text selection/caret is restored without editing the draft');
  assert.equal(await dialog().getByRole('button',{name:'Slide appearance',exact:true}).getAttribute('aria-expanded'),'false');
  await dialog().getByRole('button',{name:'Jump to latest',exact:true}).waitFor();
  await page.waitForTimeout(350);
  assert(Math.abs(await transcript().evaluate(el=>el.scrollTop)-saved.transcriptTop)<=2,'Review position does not drift to new speech after opening');
  await page.screenshot({path:path.join(artifacts,'resumed-notes.png')});
  checks.push('Studio return automatically reopens transcript, selected range, note caret, scroll positions and appearance state; new speech leaves review position stable');

  await phrase(ids[10]).click({modifiers:['Shift']});
  assert.deepEqual(await selected(),ids.slice(8,11),'Shift-click after returning uses the original range anchor');
  for(const name of ['Presentation','Scripture','Lyrics']){
    await channel(name);await dialog().waitFor({state:'hidden'});await returnNotes();
    assert.deepEqual(await selected(),ids.slice(8,11),`${name} round trip preserves selection`);
    await dialog().getByRole('group',{name:'Private transcript text',exact:true}).waitFor();
  }
  checks.push('Same-route Presentation, Scripture and Lyrics round trips automatically reopen the same Notes workspace and selection');

  // The library lists every Notes channel; the dock returns to the note that was open, wherever it is stored.
  await close();
  await page.getByRole('button',{name:/^Open workspace: Guest message/}).click();await body().waitFor();
  assert.equal(await body().inputValue(),'Separate public message.');
  assert.equal(await transcript().getByRole('button').count(),0,'Another note has its own empty transcript');
  await dialog().getByRole('heading',{name:'Ready to capture the message',exact:true}).waitFor();
  await studio();await channel('Notes');await body().waitFor();
  assert.equal(await body().inputValue(),'Separate public message.','Returning reopens the note that was open, even one stored in another Notes channel');
  await close();
  await page.getByRole('button',{name:/^Open workspace: Resume my note/}).click();
  await dialog().locator('.notes-workspace:not(.is-restoring)').waitFor();assert.equal(await body().inputValue(),message);
  assert.deepEqual(await selected(),ids.slice(8,11),'Each note keeps its own selection');
  checks.push('A note stored in another Notes channel reopens on return with its own transcript; each note keeps its own view');

  await studio();
  withNotes(notes=>notes.clearTranscript('notes','note',ids[9]));
  await returnNotes();assert.deepEqual(await selected(),[ids[10]],'Cleared phrase IDs are removed from restored selection');
  await phrase(ids[13]).click({modifiers:['Shift']});
  assert.deepEqual(await selected(),[ids[10],ids[13]],'A deleted range anchor cannot restore an old range');
  await dialog().getByRole('button',{name:'Clear phrase selection',exact:true}).click();
  await dialog().getByRole('button',{name:'Jump to latest',exact:true}).click();
  await until(()=>transcript().evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<3),'follow latest settles');
  await studio();withNotes(notes=>notes.append('notes','note','resume-fixture',61,'Another newly completed phrase while following latest.',false));
  await returnNotes();await until(()=>transcript().evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<3),'following latest resumes on latest speech');
  assert.equal(await dialog().getByRole('button',{name:'Jump to latest',exact:true}).count(),0);
  checks.push('Removed phrase IDs and anchors are pruned, while an active Follow latest preference resumes at new speech');

  await page.setViewportSize({width:375,height:844});
  await transcript().scrollIntoViewIfNeeded();
  await transcript().evaluate(el=>{el.scrollTop=310;el.dispatchEvent(new Event('scroll'));});
  const mobileTop=await transcript().evaluate(el=>el.scrollTop);
  await studio();await returnNotes();
  assert.equal(await transcript().isVisible(),true,'Transcript remains mounted in the stacked layout');
  await until(()=>transcript().evaluate((el,top)=>Math.abs(el.scrollTop-top)<=2,mobileTop),'mobile transcript review position restores');
  await page.screenshot({path:path.join(artifacts,'resumed-notes-mobile.png')});
  await page.setViewportSize({width:1512,height:982});
  checks.push('Mobile stacked transcript and review scroll restore on return');

  await close();await studio();await channel('Notes');
  await page.getByRole('button',{name:/^Open workspace:/}).first().waitFor();
  assert.equal(await dialog().count(),0,'A deliberately closed workspace stays closed when returning');
  await page.getByRole('button',{name:/^Open workspace:/}).first().click();await body().waitFor();
  assert.equal(await transcript().isVisible(),true,'Explicit reopen keeps Transcript available');
  assert.deepEqual(await selected(),[],'Close keeps the saved view: the selection cleared before closing stays clear');
  await page.keyboard.press('Escape');
  assert.equal(await dialog().isVisible(),true,'Empty Escape does not dismiss Notes or reset its saved view');
  await close();await studio();await channel('Notes');
  await page.getByRole('button',{name:/^Open workspace:/}).first().waitFor();assert.equal(await dialog().count(),0,'The explicit close button does not schedule an automatic reopen');
  checks.push('Escape leaves Notes open; explicit Close keeps it closed until requested again');

  await page.getByRole('button',{name:/^Open workspace: Resume my note/}).click();await body().waitFor();
  await dialog().getByRole('button',{name:'Back to visual library',exact:true}).click();await dialog().waitFor({state:'hidden'});
  await channel('Lyrics');await channel('Notes');
  await page.getByRole('button',{name:/^Open workspace:/}).first().waitFor();await page.waitForTimeout(300);
  assert.equal(await dialog().count(),0,'The back arrow also keeps the editor closed');
  checks.push('The back arrow keeps Notes closed on return');

  await page.getByRole('button',{name:/^Open workspace: Resume my note/}).click();await body().waitFor();
  await dialog().getByRole('button',{name:'Statement layout',exact:true}).click();
  await body().evaluate(el=>{el.focus();el.setSelectionRange(el.value.length,el.value.length);});
  await page.keyboard.type(' Typed just before leaving.');
  await channel('Scripture');await dialog().waitFor({state:'hidden'});
  const stored=await (await request.get(`${base}/api/notes/channels/notes/items/note`)).json();
  assert.equal(stored.draft.body,`${message} Typed just before leaving.`,'Leaving saves words typed moments before');
  assert.equal(stored.draft.layout,'statement','Leaving saves the chosen style tab');
  await channel('Notes');await dialog().locator('.notes-workspace:not(.is-restoring)').waitFor();
  assert.equal(await body().inputValue(),`${message} Typed just before leaving.`,'The reopened editor shows the latest draft');
  assert.equal(await dialog().getByRole('button',{name:'Statement layout',exact:true}).getAttribute('aria-pressed'),'true','The chosen style tab is selected again');
  await studio();await channel('Notes');await dialog().locator('.notes-workspace:not(.is-restoring)').waitFor();
  assert.equal(await dialog().locator('.notes-workspace').count(),1,'One editor after repeated returns');
  checks.push('Words typed just before leaving and the chosen style tab are saved and shown again on return');
  await close();

  // Notes chosen again from an open note leads to the library, and never shows that note a second time.
  const openNote=async()=>{await page.getByRole('button',{name:/^Open workspace: Resume my note/}).click();await dialog().locator('.notes-workspace:not(.is-restoring)').waitFor();};
  const library=async label=>{await page.getByRole('button',{name:/^Open workspace:/}).first().waitFor();await page.waitForTimeout(400);assert.equal(await dialog().count(),0,label);};
  await openNote();
  await page.evaluate(()=>{window.notesShown=0;new MutationObserver(changes=>{for(const change of changes)for(const node of change.addedNodes)if(node instanceof Element&&(node.matches('.notes-workspace')||node.querySelector('.notes-workspace')))window.notesShown++;}).observe(document.body,{childList:true,subtree:true});});
  await channel('Notes');await library('Choosing Notes again shows the library');
  assert.equal(await page.evaluate(()=>window.notesShown),0,'The note does not blink shut and open again');
  await studio();await channel('Notes');await library('A note left for the library stays closed on return');
  checks.push('Choosing Notes again goes from an open note to the library and stays there');

  await openNote();
  await page.route('**/api/content',route=>route.abort());
  await dock().getByRole('button',{name:'Open Scripture',exact:true}).click();
  await page.locator('[data-sonner-toast]').first().waitFor();await page.unroute('**/api/content');
  await dialog().locator('.notes-workspace:not(.is-restoring)').waitFor();
  assert.equal(await body().inputValue(),`${message} Typed just before leaving.`,'A switch that fails leaves the operator in the same note');
  checks.push('When another channel cannot be opened, the note comes back');

  const visit=target=>page.evaluate(target=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(target),target);
  const editSlide=()=>page.getByRole('dialog',{name:'Edit slide',exact:true});
  await dock().getByRole('link',{name:'Open Media library',exact:true}).click();await page.waitForURL(`${base}/media`);
  await visit('/?channel=notes&slide=note&from=media');await editSlide().waitFor();await page.waitForTimeout(400);
  assert.equal(await dialog().count(),0,'The note left open does not cover a slide opened from Media');
  await page.keyboard.press('Escape');await editSlide().waitFor({state:'hidden'});await library('Closing that slide shows the library');
  await studio();await channel('Notes');await dialog().locator('.notes-workspace:not(.is-restoring)').waitFor();
  checks.push('A slide opened from Media is shown alone; the note is still there on the next return');
  await close();

  assert.deepEqual((await content()).playlists,initialContent.playlists,'Resuming Notes never publishes or changes slide content');
  assert.deepEqual((await production()).program,initialProgram,'Resuming Notes never takes a scene');
  assert.deepEqual(outputActions,[],'Resuming starts no microphone, engine, recording or publish action');
  await page.getByRole('button',{name:/^Open workspace: Resume my note/}).click();await body().waitFor();await studio();
  const removed=await content();removed.playlists.find(playlist=>playlist.id==='notes-deck').items=[];
  assert.equal((await request.put(`${base}/api/content`,{data:removed})).status(),200);
  await channel('Notes');await page.getByRole('button',{name:'New creation',exact:true}).first().waitFor();
  assert.equal(await dialog().count(),0,'A note removed while away is not reopened from stale UI state');
  checks.push('Deleted Notes cannot reopen a stale workspace');
  assert.deepEqual(errors,[],'No browser runtime errors');
  await fs.writeFile(path.join(artifacts,'report.json'),JSON.stringify({passed:true,checks,errors},null,2));
  console.log(`PASS: ${checks.length} Notes resume checks. Artifacts: ${artifacts}`);
}catch(error){console.error(logs.slice(-3000));if(page){await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});await fs.writeFile(path.join(artifacts,'failure-dom.html'),await page.content()).catch(()=>{});}console.error(artifacts);throw error;}
finally{await browser?.close();if(server&&server.exitCode===null&&server.signalCode===null){const exited=new Promise(resolve=>server.once('exit',resolve));server.kill('SIGTERM');await exited;}await fs.rm(directory,{recursive:true,force:true});}
