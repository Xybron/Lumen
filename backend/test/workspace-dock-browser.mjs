// Exercises real pointer/focus interaction with the operator dock over dialogs.
// All content and private Notes writes belong to a disposable station.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { skipNotesMigration } from './station-notes.mjs';
import { NotesStore } from '../dist/notes-store.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const directory=await testTempDir('lumen-dock-data-');
await skipNotesMigration(directory);
const artifacts=await testTempDir('lumen-dock-report-');
const port=Number(process.env.LUMEN_DOCK_TEST_PORT||3517),base=`http://127.0.0.1:${port}`;
const environment=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server,browser,page,logs='';const errors=[],checks=[],outputActions=[];
async function until(fn,label,timeout=15000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await fn())return;}catch(error){last=error;}await new Promise(resolve=>setTimeout(resolve,60));}throw new Error(`Timed out: ${label} ${last?.message||''}`);}
try{
  server=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...environment,PORT:String(port),HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',bytes=>logs+=bytes);server.stderr.on('data',bytes=>logs+=bytes);
  await until(async()=>(await fetch(`${base}/api/studio`)).ok,'isolated station');
  browser=await chromium.launch({executablePath:process.env.LUMEN_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  const context=await browser.newContext({viewport:{width:1512,height:982}});context.setDefaultTimeout(12000);
  const request=context.request;assert.equal((await request.post(`${base}/api/auth/login`,{data:{username:'admin',password:'admin'}})).status(),200);
  const fixture={version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},
    channels:[{id:'notes',name:'Notes',kind:'notes',playlistId:'notes-deck',defaultMode:'manual'},
      {id:'presentation',name:'Presentation',kind:'presentation',playlistId:'presentation-deck',defaultMode:'manual'},
      {id:'scripture',name:'Scripture',kind:'scripture',playlistId:'scripture-deck',defaultMode:'manual'},
      {id:'lyrics',name:'Lyrics',kind:'lyrics',playlistId:'lyrics-deck',defaultMode:'manual'}],
    playlists:[{id:'notes-deck',name:'Notes',items:[{id:'note',type:'notes',title:'Saved message',body:'Published note stays unchanged.',durationMs:120000,layout:'key-points'}]},
      {id:'presentation-deck',name:'Presentation',items:[{id:'slide',type:'text',title:'Opening welcome',body:'Published welcome stays unchanged.',durationMs:120000}]},
      {id:'scripture-deck',name:'Scripture',items:[]},{id:'lyrics-deck',name:'Lyrics',items:[]}],
    sources:[],destinations:[],routes:[],program:{programSourceId:null,previewSourceId:null}};
  const seeded=await request.put(`${base}/api/content`,{data:fixture});assert.equal(seeded.status(),200,await seeded.text());
  const content=async()=>(await request.get(`${base}/api/content`)).json(),initialContent=await content();
  const production=async()=>(await request.get(`${base}/api/studio`)).json();
  const sceneFixture=await production();
  sceneFixture.scenes=[{id:'service',name:'Service camera',background:'#182633',layers:[]},{id:'message',name:'Message screen',background:'#332038',layers:[]}];
  sceneFixture.previewSceneId='service';
  assert.equal((await request.put(`${base}/api/studio`,{data:sceneFixture})).status(),200);
  const initialProgram=(await production()).program;
  const endpoint=`${base}/api/notes/channels/notes/items/note`,note=async()=>(await request.get(endpoint)).json();
  const notesStore=new NotesStore(path.join(directory,'notes.db'));
  try{
    notesStore.get('notes','note',{title:'Saved message',body:'Published note stays unchanged.',layout:'key-points'});
    for(let index=0;index<20;index++)notesStore.appendSegment('notes','note','dock-fixture',index,`Private transcript phrase ${index+1}. Keep this selection ready.`,false);
  }finally{notesStore.close();}
  page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(request.method()==='POST'&&/\/(?:listening|engine\/start|recording\/start|command)$/.test(new URL(request.url()).pathname))outputActions.push(new URL(request.url()).pathname);});
  await page.goto(base);
  const dock=()=>page.getByRole('navigation',{name:'Channel toolbar',exact:true});
  const channel=async name=>{await dock().getByRole('button',{name:`Open ${name}`,exact:true}).click();};
  const dialog=()=>page.getByRole('dialog',{name:'Notes workspace',exact:true});
  const body=()=>dialog().getByLabel('Notes draft text',{exact:true});
  let openedNotes=false;
  const openNote=async()=>{
    await channel('Notes');
    if(!openedNotes)await page.getByRole('button',{name:/^Open workspace:/}).first().click();
    await body().waitFor();openedNotes=true;
  };
  const studio=async()=>{await dock().getByRole('button',{name:'Open Production Studio',exact:true}).click();await page.waitForURL(`${base}/studio`);await page.getByRole('button',{name:'Studio guide',exact:true}).waitFor();};
  const pointHits=async locator=>locator.evaluate(el=>{const r=el.getBoundingClientRect(),target=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return el===target||el.contains(target);});
  await openNote();
  assert.equal(await dock().count(),1,'Exactly one operator dock is mounted');
  assert.equal(await pointHits(dock().getByRole('button',{name:'Open Production Studio',exact:true})),true,'Dock receives pointer hits above the Notes workspace');
  await dock().getByRole('button',{name:'Open Production Studio',exact:true}).focus();
  assert.equal(await dock().getByRole('button',{name:'Open Production Studio',exact:true}).evaluate(el=>document.activeElement===el),true,'The modal focus scope allows dock controls');
  await dock().getByRole('button',{name:'Add channel',exact:true}).click();await page.getByRole('menuitem',{name:'Lyrics',exact:true}).waitFor();
  await page.keyboard.press('Escape');await page.getByRole('menuitem',{name:'Lyrics',exact:true}).waitFor({state:'hidden'});
  assert.equal(await dialog().isVisible(),true,'Closing a dock menu leaves the workspace open');
  await dock().getByRole('button',{name:'Collapse toolbar',exact:true}).click();
  await dock().getByRole('button',{name:'Expand toolbar',exact:true}).click();
  const grip=dock().getByRole('button',{name:'Move toolbar',exact:true}),before=await dock().boundingBox(),gripBox=await grip.boundingBox();
  await page.mouse.move(gripBox.x+gripBox.width/2,gripBox.y+gripBox.height/2);await page.mouse.down();await page.mouse.move(gripBox.x+gripBox.width/2+25,gripBox.y+gripBox.height/2-110,{steps:12});await page.mouse.up();
  const after=await dock().boundingBox();assert(after.y<before.y-70,'Dock drag works while Notes is open');
  await dock().getByRole('button',{name:'Reset toolbar position',exact:true}).click();
  assert.equal(await dialog().isVisible(),true,'Dock layout controls do not dismiss or save the workspace');
  const footerButton=()=>dialog().getByRole('button',{name:'Present now',exact:true});
  assert.equal(await pointHits(footerButton()),true,'Default dock position leaves Notes footer reachable');
  await page.screenshot({path:path.join(artifacts,'notes-dock.png')});
  checks.push('One accessible dock over Notes; real pointer, keyboard focus, menus, collapse, drag and reset');

  // A floating production utility shares the editor's focus scope without
  // becoming a workspace navigation or resetting any private editing state.
  const transcript=()=>dialog().getByRole('group',{name:'Private transcript text',exact:true});
  const phrases=()=>transcript().locator('[data-phrase-id]');
  const selected=()=>transcript().locator('[aria-pressed="true"]').evaluateAll(elements=>elements.map(el=>el.dataset.phraseId));
  const multiview=()=>page.getByRole('region',{name:'Floating Multiview',exact:true});
  const toggleMultiview=()=>dock().getByRole('button',{name:'Open Multiview',exact:true}).click();
  const longDraft=Array.from({length:45},(_,index)=>`Private point ${index+1}: retain the editor and its scroll position.`).join('\n');
  await body().fill(longDraft);await dialog().getByRole('group',{name:'Private transcript text',exact:true}).waitFor();
  await phrases().nth(1).click();await phrases().nth(3).click({modifiers:['Shift']});
  const selectedBefore=await selected();assert.equal(selectedBefore.length,3);
  await body().evaluate(el=>{el.focus();el.setSelectionRange(150,175,'backward');el.scrollTop=250;});
  const bodyBefore=await body().elementHandle(),scrollBefore=await body().evaluate(el=>el.scrollTop);
  await toggleMultiview();await multiview().waitFor();
  assert.equal(await dialog().isVisible(),true,'Opening Multiview does not close Notes');
  assert.equal(await bodyBefore.evaluate(el=>el.isConnected),true,'Opening Multiview keeps the same editor mounted');
  assert.deepEqual(await selected(),selectedBefore,'Opening Multiview preserves selected transcript phrases');
  assert.equal(await body().inputValue(),longDraft);
  assert.equal(await body().evaluate(el=>el.scrollTop),scrollBefore);
  assert.deepEqual(await body().evaluate(el=>[el.selectionStart,el.selectionEnd,el.selectionDirection]),[150,175,'backward']);
  const scene=id=>multiview().getByTestId(`multiview-scene-${id}`);
  assert.equal(await pointHits(scene('message')),true,'Multiview receives real pointer hits above Notes');
  await scene('message').click();await until(async()=>(await production()).previewSceneId==='message','Multiview scene selection updates Preview above Notes');
  const board=multiview().getByRole('region',{name:'Multiview scene switcher',exact:true});
  await board.focus();assert.equal(await board.evaluate(el=>document.activeElement===el),true,'Modal focus scope permits Multiview controls');
  await page.keyboard.press('Digit1');await until(async()=>(await production()).previewSceneId==='service','Focused Multiview keyboard selects Preview above Notes');
  await multiview().getByLabel('Multiview fade duration',{exact:true}).click();
  assert.equal(await multiview().getByLabel('Multiview fade duration',{exact:true}).evaluate(el=>document.activeElement===el),true,'A Multiview input remains focused alongside Notes');
  await body().focus();await page.keyboard.press('End');await page.keyboard.type(' 2 ');
  assert.equal((await production()).previewSceneId,'service','Typing in Notes cannot trigger Multiview scene shortcuts');
  const editedDraft=await body().inputValue();
  await board.focus();await page.keyboard.press('Escape');await multiview().waitFor({state:'hidden'});
  assert.equal(await dialog().isVisible(),true,'Escape in Multiview collapses only Multiview');
  assert.deepEqual(await selected(),selectedBefore,'Multiview Escape does not clear the Notes phrase selection');
  assert.equal(await body().inputValue(),editedDraft);
  await toggleMultiview();await multiview().waitFor();await toggleMultiview();await multiview().waitFor({state:'hidden'});
  assert.equal(await bodyBefore.evaluate(el=>el.isConnected),true,'Toggling Multiview from the dock never remounts Notes');
  await page.mouse.click(3,3);assert.equal(await dialog().isVisible(),true,'Clicking outside Notes does not dismiss it');
  await body().focus();await page.keyboard.press('Escape');assert.deepEqual(await selected(),[],'Escape in Notes still clears selected phrases');
  await page.keyboard.press('Escape');assert.equal(await dialog().isVisible(),true,'An empty Escape leaves Notes open');
  await toggleMultiview();await multiview().waitFor();
  await page.screenshot({path:path.join(artifacts,'notes-with-multiview.png')});
  await dialog().getByRole('button',{name:'Close',exact:true}).click();await dialog().waitFor({state:'hidden'});
  assert.equal(await multiview().isVisible(),true,'Explicitly closing Notes keeps the floating utility available');
  assert.equal((await note()).draft.body,editedDraft,'Explicit close flushes the private draft');
  // Move the floating window aside to uncover the underlying Notes edit
  // button, just as an operator would; never force a click through it.
  const multiviewGrip=await multiview().getByRole('button',{name:'Move Multiview',exact:true}).boundingBox();
  await page.mouse.move(multiviewGrip.x+multiviewGrip.width/2,multiviewGrip.y+multiviewGrip.height/2);await page.mouse.down();
  await page.mouse.move(multiviewGrip.x+multiviewGrip.width/2-750,multiviewGrip.y+multiviewGrip.height/2,{steps:12});await page.mouse.up();
  await page.getByRole('button',{name:/^Open workspace:/}).first().click();await body().waitFor();
  assert.equal(await body().inputValue(),editedDraft,'Reopening Notes restores the saved draft');
  assert.equal(await pointHits(scene('message')),true,'Already-open Multiview stays above reopened Notes');
  await scene('message').click();await until(async()=>(await production()).previewSceneId==='message','Rehosted Multiview controls remain interactive');
  await multiview().getByRole('button',{name:'Collapse Multiview',exact:true}).click();await multiview().waitFor({state:'hidden'});
  assert.equal(await dialog().isVisible(),true);
  assert.deepEqual((await production()).program,initialProgram,'Floating utility interaction never takes Program implicitly');
  checks.push('Multiview opens, focuses, selects scenes and collapses above mounted Notes without losing private text, selection, caret or scroll');
  checks.push('Outside clicks and Escape do not dismiss Notes; explicit Close saves privately and Multiview remains above Notes when reopened');

  // Move and resize the same floating window, then cross both route and modal
  // boundaries. Returning to Notes must resume the editor below that window.
  const navigationDraft='Keep this private note while Multiview follows the operator.';
  await body().fill(navigationDraft);
  await dialog().getByRole('group',{name:'Private transcript text',exact:true}).waitFor();
  await phrases().nth(1).click();await phrases().nth(3).click({modifiers:['Shift']});
  const navigationSelection=await selected();assert.equal(navigationSelection.length,3);
  await toggleMultiview();await multiview().waitFor();
  const dragControl=async(locator,dx,dy)=>{const rect=await locator.boundingBox(),x=rect.x+rect.width/2,y=rect.y+rect.height/2;await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:12});await page.mouse.up();};
  const originalBox=await multiview().boundingBox();
  await dragControl(multiview().getByRole('button',{name:'Resize Multiview',exact:true}),-160,-180);
  await dragControl(multiview().getByRole('button',{name:'Move Multiview',exact:true}),720,60);
  const preservedBox=await multiview().boundingBox(),persistentWindow=await multiview().elementHandle();
  assert(preservedBox.width<originalBox.width-100&&preservedBox.height<originalBox.height-100,'Real pointer resize changes the window dimensions');
  assert(preservedBox.x>originalBox.x+600&&preservedBox.y>originalBox.y+40,'Real pointer drag changes the window position');
  const assertWindow=async label=>{
    await multiview().waitFor();assert.equal(await multiview().count(),1,`${label}: exactly one Multiview is visible`);
    assert.equal(await persistentWindow.evaluate(el=>el.isConnected),true,`${label}: the same floating window remains mounted`);
    const current=await multiview().boundingBox();
    for(const dimension of ['x','y','width','height'])assert(Math.abs(current[dimension]-preservedBox[dimension])<=1,`${label}: ${dimension} stays ${preservedBox[dimension]}, got ${current[dimension]}`);
    assert.equal(await pointHits(multiview().getByRole('button',{name:'Move Multiview',exact:true})),true,`${label}: floating controls receive pointer hits`);
    await board.focus();assert.equal(await board.evaluate(el=>document.activeElement===el),true,`${label}: keyboard focus can enter Multiview`);
    if(await dock().count())assert.equal(await dock().getByRole('button',{name:'Open Multiview',exact:true}).getAttribute('aria-expanded'),'true');
  };
  const visitScripture=async()=>{await channel('Scripture');await page.getByRole('heading',{name:'Find a passage',exact:true}).waitFor();};
  const visitLyrics=async()=>{await channel('Lyrics');await page.getByRole('heading',{name:'Find a song',exact:true}).waitFor();};
  const visitMedia=async()=>{await dock().getByRole('link',{name:'Open Media library',exact:true}).click();await page.getByRole('heading',{name:'Media library',exact:true}).waitFor();};
  const navigate=target=>page.evaluate(target=>document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(target),target);
  const visitUtility=target=>async()=>{await navigate(target);await page.waitForURL(`${base}${target}`);};
  for(const [label,visit] of [['Scripture',visitScripture],['Lyrics',visitLyrics],['Studio',studio],['Notes',openNote],['Media from Notes',visitMedia],['Settings',visitUtility('/settings')],['Recordings',visitUtility('/recordings')],['Clip editor',visitUtility('/recordings/missing-fixture/editor')],['Switcher',visitUtility('/switch')],['Media again',visitUtility('/media')],['Studio again',studio],['Lyrics from Studio',visitLyrics],['Scripture again',visitScripture],['Notes again',openNote]]){
    await visit();await assertWindow(label);
    await scene('service').click();await until(async()=>(await production()).previewSceneId==='service',`${label}: scene pointer control works`);
    await board.focus();await page.keyboard.press('Digit2');await until(async()=>(await production()).previewSceneId==='message',`${label}: scene keyboard control works`);
  }
  assert.equal(await body().inputValue(),navigationDraft,'Private Notes draft survives while the floating window stays open');
  assert.deepEqual(await selected(),navigationSelection,'Notes transcript panel and phrase selection resume below Multiview');
  assert.equal((await note()).draft.body,navigationDraft,'Navigation saves the private draft');
  await page.screenshot({path:path.join(artifacts,'multiview-preserved-after-navigation.png')});
  checks.push('Dragged and resized Multiview stays mounted, visible, clickable and keyboard accessible across channels, Studio, Media, Settings, Recordings, Clip editor and Switcher; Notes resumes its draft and selection');

  await multiview().getByRole('button',{name:'Collapse Multiview',exact:true}).click();await multiview().waitFor({state:'hidden'});
  for(const visit of [visitScripture,visitLyrics,visitMedia,studio,openNote]){
    await visit();assert.equal(await multiview().count(),0,'Deliberately collapsed Multiview stays closed during navigation');
    assert.equal(await dock().getByRole('button',{name:'Open Multiview',exact:true}).getAttribute('aria-expanded'),'false');
  }
  await toggleMultiview();await multiview().waitFor();
  const reopenedBox=await multiview().boundingBox();
  for(const dimension of ['x','y','width','height'])assert(Math.abs(reopenedBox[dimension]-preservedBox[dimension])<=1,`Explicit reopening restores ${dimension}`);
  await multiview().getByRole('button',{name:'Collapse Multiview',exact:true}).click();await multiview().waitFor({state:'hidden'});
  checks.push('Manual collapse remains respected across channel and Studio switches; reopening restores the saved window position and size');

  // Hold the first private save so navigation must wait for it, then edit once
  // more to prove the guard drains the newest text before destroying the editor.
  let releaseSave,held=false;const gate=new Promise(resolve=>releaseSave=resolve);
  const draftRoute=`${endpoint}?transcript=omit`;
  await page.route(draftRoute,async route=>{if(route.request().method()==='PUT'&&!held){held=true;await gate;}await route.continue();});
  await body().fill('Private words just before switching.');
  await dock().getByRole('button',{name:'Open Production Studio',exact:true}).click();
  await until(()=>held,'navigation flushes private draft');
  assert.equal(new URL(page.url()).pathname,'/','Navigation waits for draft persistence');
  assert.equal(await dialog().isVisible(),true,'Editor remains available while its draft is saving');
  await body().fill('Private words including the newest edit.');
  await channel('Lyrics');
  assert.equal(await dialog().isVisible(),true,'A second dock action does not destroy Notes during its pending save');
  assert.equal(await dock().getByRole('button',{name:'Open Notes',exact:true}).getAttribute('aria-pressed'),'true','A second dock click cannot switch channels ahead of the first navigation');
  releaseSave();await page.waitForURL(`${base}/studio`);await page.unroute(draftRoute);
  assert.equal((await note()).draft.body,'Private words including the newest edit.','Switching preserves the newest pending edit');
  await openNote();assert.equal(await body().inputValue(),'Private words including the newest edit.');
  checks.push('Immediate Studio switch drains in-flight saves and newer private edits; repeated dock clicks cannot race it; reopening restores them');

  await page.route(draftRoute,route=>route.request().method()==='PUT'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fixture: private save unavailable'})}):route.continue());
  await body().fill('A draft that must survive a failed save.');await dock().getByRole('button',{name:'Open Production Studio',exact:true}).click();
  await dialog().getByRole('alert').getByText('Fixture: private save unavailable',{exact:false}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/');assert.equal(await body().inputValue(),'A draft that must survive a failed save.');
  await page.unroute(draftRoute);await studio();
  assert.equal((await note()).draft.body,'A draft that must survive a failed save.');
  checks.push('Failed private save blocks navigation and keeps the draft; retry succeeds');

  await openNote();await body().fill('Keep this while moving to Scripture.');await channel('Scripture');await dialog().waitFor({state:'hidden'});
  await page.getByRole('heading',{name:'Find a passage',exact:true}).waitFor();
  await openNote();assert.equal(await body().inputValue(),'Keep this while moving to Scripture.');
  await body().fill('Keep this while moving to Lyrics.');await channel('Lyrics');await dialog().waitFor({state:'hidden'});
  await page.getByRole('heading',{name:'Find a song',exact:true}).waitFor();
  await openNote();assert.equal(await body().inputValue(),'Keep this while moving to Lyrics.');
  checks.push('Same-route Scripture and Lyrics switches preserve private Notes and remove the old panel');

  await dialog().getByRole('button',{name:'Choose image',exact:true}).click();
  const picker=page.getByRole('dialog',{name:'Choose a slide background',exact:true});await picker.waitFor();
  assert.equal(await dock().count(),1,'Nested dialogs reuse the same dock');
  assert.equal(await pointHits(dock().getByRole('button',{name:'Open Production Studio',exact:true})),true,'Dock receives clicks above the nested picker');
  await studio();await picker.waitFor({state:'hidden'});await openNote();
  assert.equal(await body().inputValue(),'Keep this while moving to Lyrics.');
  checks.push('Dock remains reachable over nested image picker; navigation closes stacked panels safely');

  await page.setViewportSize({width:375,height:844});await dock().getByRole('button',{name:'Reset toolbar position',exact:true}).click();
  await until(()=>pointHits(footerButton()),'mobile footer clear of dock');
  const mobileDock=await dock().boundingBox();assert(mobileDock.x>=0&&mobileDock.x+mobileDock.width<=376&&mobileDock.y+mobileDock.height<=844,'Dock fits a narrow viewport');
  await page.screenshot({path:path.join(artifacts,'notes-dock-mobile.png')});
  await channel('Presentation');
  const mobileSlide=()=>page.getByRole('article',{name:/Slide \d+: Opening welcome/});
  await mobileSlide().getByTitle('More actions',{exact:true}).click();
  await page.locator('.operator-bottom-sheet').waitFor();
  await channel('Notes');await page.locator('.operator-bottom-sheet').waitFor({state:'hidden'});
  await dialog().waitFor();
  await channel('Presentation');await mobileSlide().getByTitle('More actions',{exact:true}).click();
  await page.locator('.operator-bottom-sheet').getByRole('button',{name:'Preview',exact:true}).click();
  await page.locator('.operator-bottom-sheet').waitFor({state:'hidden'});
  await page.getByTitle('Close preview',{exact:true}).waitFor();
  await until(()=>page.getByTitle('Close preview',{exact:true}).evaluate(el=>getComputedStyle(el.closest('[role="dialog"]')).opacity==='1'),'mobile preview animation settles');
  await page.screenshot({path:path.join(artifacts,'mobile-preview-dock.png')});
  await channel('Scripture');await page.getByTitle('Close preview',{exact:true}).waitFor({state:'hidden'});
  await page.getByRole('heading',{name:'Find a passage',exact:true}).waitFor();
  await page.setViewportSize({width:1512,height:982});await dock().getByRole('button',{name:'Reset toolbar position',exact:true}).click();
  checks.push('Default dock and workspace footer remain reachable at 375px');
  checks.push('Mobile slide action sheet and fullscreen preview retain real dock navigation and close on switching');

  await channel('Lyrics');await page.getByRole('button',{name:'New song',exact:true}).click();
  const song=()=>page.getByRole('dialog',{name:'Add a song',exact:true});await song().getByLabel('Song title',{exact:true}).fill('Private rehearsal song');
  await song().getByLabel('Lyrics',{exact:true}).fill('A private first line\n\nA private second line');
  await studio();await channel('Lyrics');await page.getByRole('button',{name:'New song',exact:true}).click();
  assert.equal(await song().getByLabel('Song title',{exact:true}).inputValue(),'Private rehearsal song');
  assert.equal(await song().getByLabel('Lyrics',{exact:true}).inputValue(),'A private first line\n\nA private second line');
  await song().getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('button',{name:'New song',exact:true}).click();
  assert.equal(await song().getByLabel('Song title',{exact:true}).inputValue(),'','Explicitly closing a new-song editor discards its suspended copy');
  await channel('Presentation');
  const openSlide=async()=>{const card=page.getByRole('article',{name:/Slide \d+: Opening welcome/});await card.hover();await card.getByRole('button',{name:'Edit',exact:true}).click();};
  await openSlide();const slide=()=>page.getByRole('dialog',{name:'Edit slide',exact:true});
  await slide().getByLabel('Title',{exact:true}).fill('Private welcome revision');
  await slide().getByLabel(/^Body/).fill('Private body not yet ready.');
  await studio();await channel('Presentation');await openSlide();
  assert.equal(await slide().getByLabel('Title',{exact:true}).inputValue(),'Private welcome revision');
  assert.equal(await slide().getByLabel(/^Body/).inputValue(),'Private body not yet ready.');
  checks.push('Song and Presentation editor drafts survive dock navigation without publishing; explicit close discards');

  const finalContent=await content();assert.deepEqual(finalContent.playlists,initialContent.playlists,'Dock navigation never publishes or alters audience slides');
  assert.deepEqual((await production()).program,initialProgram,'Dock navigation does not take a scene');
  assert.deepEqual(outputActions,[],'Workspace navigation starts no microphone, engine, recording or publish command');
  // A fresh utility-page entry must load scenes without first visiting Studio.
  const restored=await browser.newContext({storageState:await context.storageState(),viewport:{width:1512,height:982}});
  await restored.addInitScript(box=>localStorage.setItem('lumen.multiview.v1',JSON.stringify({open:true,box})),{x:preservedBox.x,y:preservedBox.y,width:preservedBox.width,height:preservedBox.height});
  const fresh=await restored.newPage();fresh.on('pageerror',error=>errors.push(error.message));
  for(const route of ['/media','/settings','/recordings']){
    await fresh.goto(`${base}${route}`);
    const floating=fresh.getByTestId('floating-multiview');await floating.waitFor();
    await floating.getByTestId('multiview-scene-service').waitFor();
    assert.equal(await floating.count(),1,`${route}: restored Multiview loads independently`);
    const box=await floating.boundingBox();for(const dimension of ['x','y','width','height'])assert(Math.abs(box[dimension]-preservedBox[dimension])<=1,`${route}: restored ${dimension}`);
  }
  await fresh.goto(`${base}/studio/multiview`);await fresh.getByTestId('studio-multiview').waitFor();
  assert.equal(await fresh.getByTestId('floating-multiview').count(),0,'Standalone Multiview is not duplicated');
  await fresh.goto(`${base}/live/presentation`);await fresh.waitForLoadState('networkidle');
  assert.equal(await fresh.getByTestId('floating-multiview').count(),0,'Audience outputs never show floating operator tools');
  assert.equal((await restored.request.post(`${base}/api/auth/logout`)).status(),200);
  await fresh.goto(`${base}/media`);await fresh.getByRole('button',{name:'Sign in',exact:true}).waitFor();
  assert.equal(await fresh.getByTestId('floating-multiview').count(),0,'Saved open preference never exposes Multiview while signed out');
  await restored.close();
  checks.push('Fresh Media, Settings and Recordings restore the window and load scenes; standalone, audience outputs and signed-out pages do not duplicate or expose it');
  assert.deepEqual(errors,[],'No browser runtime errors');
  await fs.writeFile(path.join(artifacts,'report.json'),JSON.stringify({passed:true,checks,errors},null,2));
  console.log(`PASS: ${checks.length} dock/workspace checks. Artifacts: ${artifacts}`);
}catch(error){console.error(logs.slice(-3000));if(page){await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});await fs.writeFile(path.join(artifacts,'failure-dom.html'),await page.content()).catch(()=>{});}console.error(artifacts);throw error;}
finally{await browser?.close();if(server&&server.exitCode===null&&server.signalCode===null){const exited=new Promise(resolve=>server.once('exit',resolve));server.kill('SIGTERM');await exited;}await fs.rm(directory,{recursive:true,force:true});}
