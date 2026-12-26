// Real authoring UI + private Notes DB. Speech segments are seeded test data;
// local recognizer accuracy is covered separately, not claimed by this test.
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
const directory=await testTempDir('lumen-notes-ui-data-');
await skipNotesMigration(directory);
const artifacts=await testTempDir('lumen-notes-ui-report-');
const port=Number(process.env.LUMEN_NOTES_TEST_PORT||3506),base=`http://127.0.0.1:${port}`;
const environment=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server,browser,page,logs='';const errors=[],listeningStarts=[];
async function until(fn,label,timeout=20000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{if(await fn())return;}catch(error){last=error;}await new Promise(resolve=>setTimeout(resolve,100));}throw new Error(`Timed out: ${label} ${last?.message||''}`);}
try {
  server=spawn(process.execPath,['backend/dist/server.js'],{cwd:root,env:{...environment,PORT:String(port),HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',bytes=>logs+=bytes);server.stderr.on('data',bytes=>logs+=bytes);
  await until(async()=>(await fetch(`${base}/api/studio`)).ok,'isolated station');
  browser=await chromium.launch({executablePath:process.env.LUMEN_CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  const context=await browser.newContext({viewport:{width:1512,height:982},permissions:['clipboard-read','clipboard-write']});context.setDefaultTimeout(12000);
  const request=context.request;assert.equal((await request.post(`${base}/api/auth/login`,{data:{username:'admin',password:'admin'}})).status(),200);
  const fixture={version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},
    channels:[{id:'prayer',name:'Notes rehearsal',kind:'notes',playlistId:'deck',defaultMode:'manual'}],
    playlists:[{id:'deck',name:'Notes rehearsal',groups:[{id:'message',name:'Message notes'}],items:[{id:'live-cue',type:'text',title:'Current audience cue',body:'Stay on this live cue',durationMs:120000},{id:'separate-note',type:'notes',title:'Separate note',body:'Keep this unrelated note',layout:'quote',groupId:'message'}]}],
    sources:[{id:'prayer-source',kind:'channel',ref:'prayer'}],destinations:[],routes:[],program:{programSourceId:'prayer-source',previewSourceId:null}};
  const seeded=await request.put(`${base}/api/content`,{data:fixture});assert.equal(seeded.status(),200,await seeded.text());
  const content=async()=>(await request.get(`${base}/api/content`)).json(),studioBefore=await(await request.get(`${base}/api/studio`)).json();
  page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(request.method()==='POST'&&/\/listening$/.test(new URL(request.url()).pathname))listeningStarts.push(request.url());});await page.goto(base);
  // A fresh launch opens Studio; the Notes library is reached from the dock.
  await page.getByRole('navigation',{name:'Channel toolbar',exact:true}).getByRole('button',{name:'Open Notes',exact:true}).click();
  await page.getByRole('heading',{name:'Notes',exact:true}).waitFor();
  const output=await context.newPage();await output.goto(`${base}/live/prayer`);await output.getByText('Stay on this live cue',{exact:true}).waitFor();
  // The Notes library creates each note at the top of the Notes channel; it has no destination group choice.
  await page.bringToFront();await page.getByRole('button',{name:'New creation',exact:true}).click();
  const dialog=()=>page.getByRole('dialog',{name:'Notes workspace',exact:true});
  const body=()=>dialog().getByLabel('Notes draft text',{exact:true});
  const preview=()=>dialog().getByLabel('Slide preview',{exact:true});
  const update=()=>dialog().getByRole('button',{name:/^Update slides?$/});
  const closeNote=async()=>{await dialog().getByRole('button',{name:'Close',exact:true}).click();await dialog().waitFor({state:'hidden'});};
  // Library cards show each note's private draft title and open its whole series.
  const openNote=async title=>{await page.getByRole('button',{name:`Open workspace: ${title}`,exact:true}).click();await body().waitFor();};
  const checkFooter=async label=>{
    const bounds=await dialog().evaluate(element=>{const r=element.getBoundingClientRect(),footer=element.querySelector('.notes-footer').getBoundingClientRect();return {dialog:{top:r.top,bottom:r.bottom},footer:{top:footer.top,bottom:footer.bottom},height:innerHeight};});
    const button=await update().boundingBox();
    assert(button&&bounds.footer.top>=bounds.dialog.top&&bounds.footer.bottom<=bounds.dialog.bottom+1&&button.y+button.height<=bounds.height&&button.y>=0,`${label}: Update remains visible without scrolling ${JSON.stringify({bounds,button})}`);
  };
  await body().waitFor();
  const headerControls = await dialog().evaluate(el => [...el.querySelectorAll('.notes-header-button')].map(button => {
    const s = getComputedStyle(button), r = button.getBoundingClientRect();
    return {height:r.height, color:s.color, radius:s.borderRadius, font:s.fontSize, active:button.classList.contains('is-listening')};
  }));
  // The header has Create & share; Listen sits in the transcript heading. Both use the header button style.
  assert.equal(headerControls.length,2);
  assert.equal(headerControls[0].height,32);
  assert.deepEqual(headerControls[0],headerControls[1],'Inactive Listen and Create & share use consistent neutral styling');
  await dialog().getByRole('button',{name:'Open listening controls',exact:true}).click();
  assert.equal(await page.locator('.notes-listen-trigger.is-listening').count(),0,'Opening controls does not mark listening active');
  const neutral = await page.locator('.notes-listen-trigger').evaluate(el=>getComputedStyle(el).color);
  assert.notEqual(neutral,'rgb(221, 251, 115)','Idle popover trigger is neutral even while open');
  await page.getByRole('button',{name:'Close listening controls',exact:true}).click();
  const selects = await dialog().locator('select').evaluateAll(elements=>elements.map(el=>{
    const s=getComputedStyle(el);return {appearance:s.appearance,padding:s.paddingInlineEnd,image:s.backgroundImage,position:s.backgroundPosition};
  }));
  assert(selects.length>0);
  for(const s of selects){assert.equal(s.appearance,'none');assert.equal(s.padding,'36px');assert(s.image.includes('svg')&&s.position.includes('12px'));}
  await page.screenshot({path:path.join(artifacts,'notes-neutral-controls.png')});
  assert.equal(await dialog().getByLabel('Private transcript text',{exact:true}).count(),1,'New Notes always shows the transcript pane without starting audio');
  assert.equal(await dialog().getByRole('button',{name:/^(Show|Hide) transcript$/}).count(),0);
  await dialog().getByRole('heading',{name:'Ready to capture the message',exact:true}).waitFor();
  assert.equal(await dialog().locator('.notes-header-actions .notes-listen-trigger').count(),0);
  assert.equal(await dialog().locator('.notes-transcript-heading .notes-listen-trigger').count(),1);
  await until(()=>dialog().locator('[data-empty-subject=transcript] img').evaluate(img=>img.complete&&img.naturalWidth===540),'bundled hybrid artwork loads');
  assert.equal(await dialog().getByRole('button',{name:'Insert into notes',exact:true}).count(),0,'Empty transcript has no inactive insertion controls');
  assert.equal(await dialog().getByLabel('Notes recognition provider',{exact:true}).count(),0,'Manual Notes does not ask for audio configuration');
  assert((await dialog().boundingBox()).width>=900,'Desktop editor has room for writing and its live preview');
  const created=(await content()).playlists[0].items.find(item=>item.type==='notes'&&item.title==='Untitled notes');assert(created);assert.equal(created.groupId,undefined,'The library creates a top-level note');assert.equal(created.body,'');
  const endpoint=`${base}/api/notes/channels/prayer/items/${created.id}`;
  // Exercise waiting/live/idle rendering with a synthetic shared session only.
  // No microphone or recognition service is started.
  const waitingRoute=url=>url.origin+url.pathname===`${endpoint}/listening/link`;
  await page.route(waitingRoute,async route=>{
    const response=await route.fetch(),state=await response.json();
    await route.fulfill({response,json:{...state,linked:true,sessionId:'fixture-empty-state',afterTurn:-1}});
  });
  try{
    await page.evaluate(()=>{
      const shared=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shared-listening');
      shared.disconnect();
      shared.snapshot={session:{id:'fixture-empty-state',channelId:'prayer',source:'notes',ownerId:'fixture',provider:'assemblyai',mode:'assisted',startedAt:Date.now(),state:'listening',linkedNotes:1,linkedChannels:[{channelId:'prayer',kind:'notes',mode:'assisted'}]},result:null,final:false,turn:0};
    });
    await dialog().getByRole('heading',{name:'Listening for the first phrase',exact:true}).waitFor();
    assert.equal(await dialog().locator('[data-empty-subject=transcript]').count(),1);
    assert.equal(await dialog().getByLabel('Notes live transcript',{exact:true}).count(),0,'Waiting state has no duplicate live placeholder');
    await page.evaluate(()=>{
      const shared=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shared-listening');
      shared.snapshot={...shared.snapshot,result:{transcript:'A first thought is arriving.',candidate:null},final:false,turn:1};
    });
    await dialog().getByLabel('Notes live transcript',{exact:true}).getByText('A first thought is arriving.',{exact:true}).waitFor();
    assert.equal(await dialog().locator('[data-empty-subject=transcript]').count(),0,'Live words replace artwork immediately');
    assert.equal(await body().inputValue(),'','Speech does not insert itself into the draft');
  }finally{
    await page.unroute(waitingRoute);
    await page.evaluate(async()=>{const shared=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shared-listening');shared.disconnect();await shared.refresh();});
  }
  await dialog().getByRole('heading',{name:'Ready to capture the message',exact:true}).waitFor();
  const note=async()=>(await request.get(endpoint)).json();
  const series=async()=>(await content()).playlists[0].items.filter(item=>item.id===created.id||item.notesSourceId===created.id);
  assert.equal(await update().isDisabled(),true);
  assert.equal(await dialog().getByRole('button',{name:'Review slide',exact:true}).count(),0,'Live preview removes the separate review step');
  const appearance=()=>dialog().getByRole('button',{name:'Slide appearance',exact:true});
  assert.equal(await appearance().getAttribute('aria-expanded'),'true','Appearance is available immediately when Notes opens');
  assert.equal(await dialog().getByRole('button',{name:'Use Emerald theme',exact:true}).isVisible(),true);
  await dialog().getByLabel('Notes slide title',{exact:true}).fill('A message of hope');
  await body().fill('PRIVATE rough thought that must not go live.');
  await preview().getByRole('img',{name:/PRIVATE rough thought/}).waitFor();
  await until(async()=>(await note()).draft.body==='PRIVATE rough thought that must not go live.','draft automatically persisted');
  assert.equal((await series())[0].body,'','Live preview and automatic draft save do not publish the text');
  await dialog().getByRole('button',{name:'Use Emerald theme',exact:true}).click();
  await until(async()=>(await note()).draft.background?.color==='#073426','inline appearance autosaved privately');
  assert.notEqual((await series())[0].background?.color,'#073426');
  await dialog().getByRole('button',{name:'Slide backgrounds',exact:true}).click();
  const backgrounds=page.getByRole('dialog',{name:'Slide backgrounds',exact:true});
  await backgrounds.getByRole('button',{name:'Apply Verde background',exact:true}).waitFor();
  assert.equal(await backgrounds.getByRole('button',{name:/^Apply .* background$/}).count(),30,'five groups of six backgrounds');
  for(const name of ['Verde','Aurora','Candlelight','Prism','Slate']) {
    await backgrounds.getByRole('button',{name:`Apply ${name} background`,exact:true}).click();
    await until(()=>backgrounds.getByRole('button',{name:`Apply ${name} background`,exact:true}).getAttribute('aria-pressed').then(value=>value==='true'),'background selection updates');
    const chosen=await backgrounds.getByRole('button',{name:`Apply ${name} background`,exact:true}).locator('.background-preset-sample>span').evaluate(el=>el.style.background);
    assert.notEqual(chosen,'');
    await until(async()=>{const saved=(await note()).draft.background?.gradient;return !!saved&&await page.evaluate(({saved,chosen})=>{const sample=document.createElement('div');sample.style.background=saved;return chosen.startsWith('url(')&&chosen.endsWith(sample.style.background);},{saved,chosen});},`${name} background saves privately`);
    assert.equal((await series())[0].body,'','Browsing backgrounds never publishes the draft');
  }
  await backgrounds.getByRole('button',{name:'Apply Aurora background',exact:true}).click();
  await page.screenshot({path:path.join(artifacts,'notes-background-gallery.png')});
  await page.keyboard.press('Escape');
  await backgrounds.waitFor({state:'hidden'});
  assert.equal(await dialog().getByRole('button',{name:'Slide backgrounds',exact:true}).evaluate(el=>el===document.activeElement),true,'Closing backgrounds restores focus without closing Notes');
  for(const [width,height] of [[1024,600],[640,560]]) {
    await page.setViewportSize({width,height});
    await dialog().getByRole('button',{name:'Slide backgrounds',exact:true}).click();
    const lastBackground=backgrounds.getByRole('button',{name:'Apply Black background',exact:true});
    await lastBackground.scrollIntoViewIfNeeded();
    assert(await lastBackground.evaluate(el=>{const b=el.getBoundingClientRect(),hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return b.top>=0&&b.bottom<=innerHeight&&b.right<=innerWidth&&(hit===el||el.contains(hit));}),`Last background reachable at ${width}×${height}`);
    await page.screenshot({path:path.join(artifacts,`notes-backgrounds-${width}.png`)});
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({width:1512,height:982});
  await closeNote();
  await openNote('A message of hope');
  assert.match(await dialog().getByRole('button',{name:'Slide backgrounds',exact:true}).innerText(),/Aurora/,'A creative background survives reopening');
  await dialog().getByRole('button',{name:'Use Emerald theme',exact:true}).click();
  await until(async()=>(await note()).draft.background?.color==='#073426','classic background still works after browsing');
  await page.screenshot({path:path.join(artifacts,'notes-appearance-inspector.png')});
  await closeNote();
  // Seed private speech through its durable store. These phrases are fixtures,
  // not a claim about recognition accuracy.
  const notes=new NotesStore(path.join(directory,'notes.db'));
  notes.append('prayer',created.id,'fixture-speech',0,'PRIVATE transcript preamble. Hope grows when we act together.',false);
  notes.append('prayer',created.id,'fixture-speech',1,'Care for the people around you. Uncertain private trailing words.',true);notes.close();
  await openNote('A message of hope');
  assert.equal(await body().inputValue(),'PRIVATE rough thought that must not go live.','Draft survives closing and reopening');
  assert.equal(await appearance().getAttribute('aria-expanded'),'true','Appearance expands again when reopening Notes');
  assert.equal(await dialog().getByRole('button',{name:'Use Emerald theme',exact:true}).getAttribute('aria-pressed'),'true','Private styling survives reopening');
  await appearance().click();
  assert.equal(await dialog().getByLabel('Private transcript text',{exact:true}).count(),1,'Saved speech is available immediately');
  assert.equal(await dialog().locator('[data-empty-subject=transcript]').count(),0,'Artwork disappears when speech exists');
  await dialog().getByRole('group',{name:'Private transcript text',exact:true}).waitFor();
  const transcript=dialog().getByLabel('Private transcript text',{exact:true});assert.match((await transcript.getByRole('button').allTextContents()).join('\n\n'),/PRIVATE transcript preamble/);
  await dialog().getByRole('button',{name:'Transcript options',exact:true}).click();await page.getByRole('menuitem',{name:'Copy transcript',exact:true}).click();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),(await transcript.getByRole('button').allTextContents()).join('\n\n'));
  await body().fill('Before. After.');
  await body().evaluate(element=>{element.focus();element.setSelectionRange(8,8);element.dispatchEvent(new Event('select',{bubbles:true}));element.dispatchEvent(new Event('keyup',{bubbles:true}));});
  const selected='Hope grows when we act together.';
  const phrases=transcript.getByRole('button'),insert=dialog().getByRole('button',{name:'Insert into notes',exact:true});
  assert.equal(await insert.isDisabled(),true);
  await phrases.nth(1).click();await phrases.nth(0).focus();await page.keyboard.press('Space');
  assert.equal(await phrases.nth(0).getAttribute('aria-pressed'),'true','Keyboard selects the whole phrase');
  await dialog().getByRole('button',{name:'Clear phrase selection',exact:true}).click();
  assert.equal(await insert.isDisabled(),true);
  await phrases.nth(1).click();await phrases.nth(0).click({modifiers:['Shift']});
  await dialog().getByText('2 phrases selected',{exact:true}).waitFor();
  await until(()=>phrases.nth(0).evaluate(el=>getComputedStyle(el).color==='rgb(221, 251, 115)'),'selection colour settles');
  const selectedStyle=await phrases.nth(0).evaluate(el=>{const s=getComputedStyle(el);return {color:s.color,fill:s.backgroundColor};});
  assert.equal(selectedStyle.color,'rgb(221, 251, 115)');
  // New finalized speech is fetched without changing the operator's selection.
  const liveNotes=new NotesStore(path.join(directory,'notes.db'));liveNotes.append('prayer',created.id,'fixture-speech',2,'A new phrase arrives while selecting.',false);liveNotes.close();
  await page.evaluate(()=>{const store=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shared-listening');store.snapshot={...store.snapshot,final:true,turn:store.snapshot.turn+1};});
  await phrases.nth(2).waitFor();
  assert.equal(await phrases.nth(2).getAttribute('aria-pressed'),'false','New speech does not automatically extend a Shift-selected range');
  await dialog().getByText('2 phrases selected',{exact:true}).waitFor();
  await page.screenshot({path:path.join(artifacts,'notes-selected-phrases.png')});
  await insert.click();
  const inserted=await body().inputValue();assert(inserted.startsWith('Before. '));assert(inserted.endsWith('After.'));
  assert(inserted.indexOf('PRIVATE transcript preamble')<inserted.indexOf('Care for the people'),'Multiple phrases insert in transcript order, not click order');
  assert(!inserted.includes('A new phrase arrives'),'Unselected new speech is not inserted');
  assert.equal((await series())[0].body,'','Insertion stays private');
  await dialog().getByRole('button',{name:'Undo transcript insertion',exact:true}).click();
  assert.equal(await body().inputValue(),'Before. After.','Undo restores the exact draft');
  assert.equal(await insert.isDisabled(),true,'Successful insertion clears selection');
  const selectedPhrases=()=>phrases.evaluateAll(elements=>elements.flatMap((el,index)=>el.getAttribute('aria-pressed')==='true'?[index]:[]));
  const clearPhraseSelection=async()=>{
    const clear=dialog().getByRole('button',{name:'Clear phrase selection',exact:true});
    if(await clear.isVisible())await clear.click();
  };
  await phrases.nth(2).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[2],'Shift-click after insertion has no stale anchor and selects only that phrase');
  await phrases.nth(2).click();
  assert.deepEqual(await selectedPhrases(),[],'Ordinary click still toggles a selected phrase off');
  await phrases.nth(0).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0],'Shift-click after deselecting the anchor does not revive the removed phrase');
  await phrases.nth(2).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0,1,2],'Forward Shift-click selects both endpoints and every phrase between');
  await phrases.nth(1).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0,1],'Repeated Shift-click shrinks the range from its original anchor');
  await phrases.nth(2).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0,1,2],'Repeated Shift-click can extend the same range again');
  await phrases.nth(0).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0],'Shift-clicking the anchor reduces the range to one phrase');
  await clearPhraseSelection();
  await phrases.nth(2).click();await phrases.nth(0).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0,1,2],'Backward Shift-click includes the whole range');
  await phrases.nth(1).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[1,2],'A backward range can shrink without leaving its old endpoint selected');
  await clearPhraseSelection();
  await phrases.nth(0).click();await phrases.nth(2).click();await phrases.nth(1).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0,1,2],'A range preserves a separately selected phrase outside the range');
  await phrases.nth(2).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0,2],'Shrinking a range retains the original separate selection');
  await phrases.nth(0).click();
  assert.deepEqual(await selectedPhrases(),[2],'Ordinary clicks toggle individual phrases after range selection');
  await phrases.nth(1).click();
  await clearPhraseSelection();
  await phrases.nth(0).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0],'Clear removes the previous range anchor');
  await clearPhraseSelection();await phrases.nth(2).click();
  await closeNote();await openNote('A message of hope');
  await dialog().getByRole('group',{name:'Private transcript text',exact:true}).waitFor();
  // Close keeps the Notes view: reopening restores the selected phrase and its range anchor.
  assert.deepEqual(await selectedPhrases(),[2],'Reopening Notes keeps phrase selection');
  await phrases.nth(0).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0,1,2],'Reopening Notes keeps the range anchor');
  await clearPhraseSelection();
  assert.equal(await body().inputValue(),'Before. After.','Range selection never changes the private draft');
  assert.equal((await series())[0].body,'','Range selection cannot publish a slide');
  await phrases.nth(0).click();await phrases.nth(2).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0,1,2]);
  await page.keyboard.down('Escape');
  await until(async()=>await dialog().isVisible()&&(await selectedPhrases()).length===0,'Escape clears a transcript range while keeping Notes open');
  await page.keyboard.down('Escape');await page.keyboard.up('Escape');
  assert.equal(await dialog().isVisible(),true,'A held Escape key does not clear selection and then close Notes through key repeat');
  assert.equal(await body().inputValue(),'Before. After.','Clearing a range with Escape leaves note text unchanged');
  await phrases.nth(2).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[2],'Escape clears the range anchor as well as selected phrases');
  await clearPhraseSelection();
  await phrases.nth(0).click();await phrases.nth(2).click({modifiers:['Shift']});
  await body().focus();await page.keyboard.press('Escape');
  await until(async()=>await dialog().isVisible()&&(await selectedPhrases()).length===0,'Escape from the message field also clears selected phrases');
  assert.equal(await body().inputValue(),'Before. After.','Escape in the message field does not edit its text');
  await page.keyboard.press('Escape');
  assert.equal(await dialog().isVisible(),true,'Escape with no phrase selection keeps the Notes workspace open');
  await closeNote();
  await openNote('A message of hope');
  assert.equal(await body().inputValue(),'Before. After.','The explicit close button preserves the saved private draft');
  await dialog().getByRole('group',{name:'Private transcript text',exact:true}).waitFor();
  await phrases.nth(0).click();await phrases.nth(2).click({modifiers:['Shift']});
  await dialog().getByRole('button',{name:'Open listening controls',exact:true}).click();
  const closeListening=page.getByRole('button',{name:'Close listening controls',exact:true});
  await closeListening.waitFor({state:'visible'});
  await page.keyboard.press('Escape');await closeListening.waitFor({state:'hidden'});
  assert.equal(await dialog().isVisible(),true,'Escape dismisses the nested Listen popover without closing Notes');
  assert.deepEqual(await selectedPhrases(),[0,1,2],'The first Escape belongs to the nested popover and preserves phrase selection');
  await page.keyboard.press('Escape');
  await until(async()=>await dialog().isVisible()&&(await selectedPhrases()).length===0,'The next Escape clears phrases after the popover is closed');
  assert.equal(await body().inputValue(),'Before. After.','Nested Escape handling preserves the note draft');
  assert.equal((await series())[0].body,'','Escape selection and explicit close never publish note text');
  await appearance().click();
  // Dragging a phrase inserts a copy at the drop position; clicking still
  // selects, and a selected group travels together in transcript order.
  const original='Before. After.';
  const marker=()=>dialog().locator('.notes-drop-caret');
  const markerPoint=async(line=0)=>body().evaluate((el,line)=>{
    const r=el.getBoundingClientRect(),s=getComputedStyle(el);
    return {clientX:r.left+parseFloat(s.borderLeftWidth)+parseFloat(s.paddingLeft)+0.5,
      clientY:r.top+parseFloat(s.borderTopWidth)+parseFloat(s.paddingTop)+parseFloat(s.lineHeight)*(line+0.5)};
  },line);
  const fieldPoint=async edge=>body().evaluate((el,edge)=>{
    const r=el.getBoundingClientRect(),s=getComputedStyle(el);
    return {clientX:r.left+parseFloat(s.borderLeftWidth)+parseFloat(s.paddingLeft)+8,
      clientY:edge==='top'?r.top+8:edge==='bottom'?r.bottom-8:r.top+r.height/2};
  },edge);
  const beginMarkerDrag=async()=>{
    const transfer=await page.evaluateHandle(()=>new DataTransfer());
    await phrases.first().dispatchEvent('dragstart',{dataTransfer:transfer});
    return transfer;
  };
  const hoverMarker=async(transfer,point)=>{
    await body().dispatchEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer,...point});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await marker().waitFor({state:'visible'});
    return Number(await marker().getAttribute('data-insertion-index'));
  };
  const cancelMarkerDrag=async transfer=>{
    await phrases.first().dispatchEvent('dragend',{dataTransfer:transfer});
    await marker().waitFor({state:'hidden'});await transfer.dispose();
  };
  const markerDraft='First point.\nSecond point.\nFinal point.';
  await body().fill(markerDraft);
  const markerDrag=await beginMarkerDrag(),firstPoint=await markerPoint(),secondPoint=await markerPoint(1);
  assert.equal(await hoverMarker(markerDrag,firstPoint),0,'Insertion marker identifies the beginning of the first line');
  const firstMarkerBounds=await marker().boundingBox();
  assert.equal(await hoverMarker(markerDrag,secondPoint),'First point.\n'.length,'Insertion marker follows the second line');
  await until(async()=>{const bounds=await marker().boundingBox();return bounds&&bounds.y>firstMarkerBounds.y+8;},'marker moves down to the next text line');
  assert.equal(await body().inputValue(),markerDraft,'Moving an insertion marker never changes draft text');
  await body().dispatchEvent('dragleave',{bubbles:true,cancelable:true,dataTransfer:markerDrag});
  await marker().waitFor({state:'hidden'});
  await hoverMarker(markerDrag,secondPoint);
  await cancelMarkerDrag(markerDrag);
  assert.equal(await body().inputValue(),markerDraft,'Cancelling a marked drag leaves the draft untouched');
  const markedDrop=await beginMarkerDrag();
  const markedIndex=await hoverMarker(markedDrop,secondPoint),dragText=(await phrases.first().textContent()).trim();
  await page.screenshot({path:path.join(artifacts,'notes-transcript-insertion-marker.png')});
  await body().dispatchEvent('drop',{bubbles:true,cancelable:true,dataTransfer:markedDrop,...secondPoint});
  await marker().waitFor({state:'hidden'});
  assert.equal(await body().inputValue(),markerDraft.slice(0,markedIndex)+dragText+'\n'+markerDraft.slice(markedIndex),'Drop inserts at exactly the displayed marker');
  await cancelMarkerDrag(markedDrop);
  await dialog().getByRole('button',{name:'Undo transcript insertion',exact:true}).click();
  assert.equal(await body().inputValue(),markerDraft);
  await body().fill('');
  const emptyDrag=await beginMarkerDrag();
  assert.equal(await hoverMarker(emptyDrag,await markerPoint()),0,'Empty notes show a marker at the first insertion position');
  assert.equal(await body().inputValue(),'','Empty-note hover does not insert placeholder text');
  await cancelMarkerDrag(emptyDrag);
  const wrappedDraft=Array.from({length:14},(_,i)=>`Long point ${i}. ${'Wrapped words remain in place. '.repeat(12)}`).join('\n');
  await body().fill(wrappedDraft);
  await body().evaluate(el=>{el.scrollTop=el.scrollHeight/2;});
  const wrappedDrag=await beginMarkerDrag(),wrappedPoint=await fieldPoint('center');
  const wrappedIndex=await hoverMarker(wrappedDrag,wrappedPoint),wrappedBounds=await marker().boundingBox(),textBounds=await body().boundingBox();
  assert(wrappedIndex>0&&wrappedIndex<wrappedDraft.length,'Wrapped, scrolled notes resolve a position within the visible text');
  assert(wrappedBounds.x>=textBounds.x&&wrappedBounds.x<=textBounds.x+textBounds.width&&wrappedBounds.y>=textBounds.y&&wrappedBounds.y+wrappedBounds.height<=textBounds.y+textBounds.height,'Scrolled insertion marker stays inside the message field');
  assert.equal(await body().inputValue(),wrappedDraft,'Scrolled marker hover preserves all text');
  await cancelMarkerDrag(wrappedDrag);
  // One stationary edge hover must keep moving the message field smoothly;
  // no repeated dragover events are supplied during these frame samples.
  const sampleNoteScroll=duration=>body().evaluate((el,duration)=>new Promise(resolve=>{
    const samples=[],start=performance.now();
    const frame=now=>{
      const caret=document.querySelector('.notes-drop-caret'),fieldBounds=el.getBoundingClientRect(),caretBounds=caret?.getBoundingClientRect();
      samples.push({at:now-start,top:el.scrollTop,index:Number(caret?.getAttribute('data-insertion-index')??-1),visible:!!caretBounds&&caretBounds.height>0&&caretBounds.top>=fieldBounds.top&&caretBounds.bottom<=fieldBounds.bottom});
      if(now-start<duration)requestAnimationFrame(frame);else resolve(samples);
    };
    requestAnimationFrame(frame);
  }),duration);
  const assertStopped=(samples,label)=>assert(Math.max(...samples.map(sample=>sample.top))-Math.min(...samples.map(sample=>sample.top))<2,label);
  await body().evaluate(el=>{el.scrollTop=(el.scrollHeight-el.clientHeight)/2;});
  const edgeDrag=await beginMarkerDrag(),bottomPoint=await fieldPoint('bottom'),topPoint=await fieldPoint('top'),centerPoint=await fieldPoint('center');
  await hoverMarker(edgeDrag,bottomPoint);
  const downward=await sampleNoteScroll(450);
  assert(new Set(downward.map(sample=>Math.round(sample.top))).size>4,'Holding the bottom edge moves through intermediate scroll positions');
  assert(downward.every((sample,index)=>index===0||sample.top>=downward[index-1].top-1),'Bottom-edge scrolling stays smooth and monotonic');
  assert(downward.at(-1).top>downward[0].top+20,'Bottom-edge scrolling continues without more pointer events');
  assert(downward.at(-1).index>downward[0].index,'Insertion marker tracks the text passing beneath a stationary pointer');
  assert(downward.every(sample=>sample.visible&&sample.index>=0),'Marker remains visible at the bottom edge throughout scrolling');
  assert.equal(await body().inputValue(),wrappedDraft,'Auto-scrolling never edits the draft');
  await hoverMarker(edgeDrag,centerPoint);
  assertStopped(await sampleNoteScroll(220),'Moving away from an edge immediately stops auto-scrolling');
  await hoverMarker(edgeDrag,topPoint);
  const upward=await sampleNoteScroll(450);
  assert(new Set(upward.map(sample=>Math.round(sample.top))).size>4,'Holding the top edge scrolls smoothly without repeated dragover');
  assert(upward.every((sample,index)=>index===0||sample.top<=upward[index-1].top+1),'Top-edge scrolling does not bounce downwards');
  assert(upward.at(-1).top<upward[0].top-20,'Top-edge scrolling moves towards earlier text');
  assert(upward.at(-1).index<upward[0].index,'Insertion marker follows earlier text while scrolling upwards');
  assert(upward.every(sample=>sample.visible&&sample.index>=0),'Marker remains visible at the top edge throughout scrolling');
  await body().dispatchEvent('dragleave',{bubbles:true,cancelable:true,dataTransfer:edgeDrag});
  await marker().waitFor({state:'hidden'});
  assertStopped(await sampleNoteScroll(220),'Leaving the message field stops auto-scrolling immediately');
  await hoverMarker(edgeDrag,bottomPoint);
  await sampleNoteScroll(150);
  await cancelMarkerDrag(edgeDrag);
  assertStopped(await sampleNoteScroll(220),'Cancelling a phrase drag stops auto-scrolling');
  const scrollDrop=await beginMarkerDrag();
  await hoverMarker(scrollDrop,bottomPoint);
  await sampleNoteScroll(350);
  await page.screenshot({path:path.join(artifacts,'notes-transcript-edge-scroll.png')});
  const scrollDropState=await body().evaluate((el,{transfer,point})=>{
    const index=Number(document.querySelector('.notes-drop-caret').getAttribute('data-insertion-index')),before=el.value;
    el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer,...point}));
    return {index,before};
  },{transfer:scrollDrop,point:bottomPoint});
  await marker().waitFor({state:'hidden'});
  const beforeScrollDrop=scrollDropState.before.slice(0,scrollDropState.index),afterScrollDrop=scrollDropState.before.slice(scrollDropState.index);
  const expectedScrollDrop=beforeScrollDrop+(beforeScrollDrop&&!beforeScrollDrop.endsWith('\n')?'\n':'')+dragText+(afterScrollDrop&&!afterScrollDrop.startsWith('\n')?'\n':'')+afterScrollDrop;
  assert.equal(await body().inputValue(),expectedScrollDrop,'Dropping after stationary edge-scroll lands at the displayed insertion marker');
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assertStopped(await sampleNoteScroll(220),'Dropping a phrase stops auto-scrolling after the caret settles');
  await cancelMarkerDrag(scrollDrop);
  await dialog().getByRole('button',{name:'Undo transcript insertion',exact:true}).click();
  assert.equal(await body().inputValue(),wrappedDraft,'Undo preserves the entire message after an auto-scrolled drop');
  const boundsDrag=await beginMarkerDrag();
  await body().evaluate(el=>{el.scrollTop=el.scrollHeight-el.clientHeight-4;});
  await hoverMarker(boundsDrag,bottomPoint);
  await until(()=>body().evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<1),'Bottom-edge scrolling stops at the end of the message');
  assertStopped(await sampleNoteScroll(180),'Holding the bottom boundary cannot overscroll');
  await body().evaluate(el=>{el.scrollTop=4;});
  await hoverMarker(boundsDrag,topPoint);
  await until(()=>body().evaluate(el=>el.scrollTop<1),'Top-edge scrolling stops at the beginning of the message');
  assertStopped(await sampleNoteScroll(180),'Holding the top boundary cannot overscroll');
  await cancelMarkerDrag(boundsDrag);
  assert.equal(await body().inputValue(),wrappedDraft,'All boundary scrolling leaves message text unchanged');
  // Exercise Chromium's real drag lifecycle too: a native drag must not add a
  // competing browser autoscroll on top of the custom animation loop.
  await body().evaluate(el=>{el.scrollTop=(el.scrollHeight-el.clientHeight)/2;});
  const nativeSource=await phrases.first().boundingBox();
  await page.mouse.move(nativeSource.x+30,nativeSource.y+18);await page.mouse.down();
  await page.mouse.move(nativeSource.x+40,nativeSource.y+18,{steps:2});
  await page.mouse.move(bottomPoint.clientX,bottomPoint.clientY,{steps:16});
  await page.mouse.move(bottomPoint.clientX+1,bottomPoint.clientY);
  await marker().waitFor({state:'visible'});
  const nativeDownward=await sampleNoteScroll(450);
  assert(new Set(nativeDownward.map(sample=>Math.round(sample.top))).size>4,'A real held mouse drag keeps scrolling at the lower edge');
  assert(nativeDownward.every((sample,index)=>index===0||(sample.top>=nativeDownward[index-1].top-1&&sample.top-nativeDownward[index-1].top<=16)),'Native dragging has one smooth scroll loop without large competing jumps');
  assert(nativeDownward.at(-1).top-nativeDownward[0].top<=(nativeDownward.at(-1).at-nativeDownward[0].at)*0.44+4,'Native scrolling does not exceed the custom maximum speed');
  assert(nativeDownward.at(-1).index>nativeDownward[0].index,'The marker remains accurate during native edge scrolling');
  assert(nativeDownward.every(sample=>sample.visible&&sample.index>=0),'The marker stays visible during a held native drag at the bottom edge');
  await page.mouse.move(centerPoint.clientX,centerPoint.clientY,{steps:3});
  await page.mouse.move(centerPoint.clientX+1,centerPoint.clientY);
  assertStopped(await sampleNoteScroll(220),'Moving a native drag to the centre immediately stops scrolling');
  await page.mouse.move(topPoint.clientX,topPoint.clientY,{steps:3});
  await page.mouse.move(topPoint.clientX+1,topPoint.clientY);
  const nativeUpward=await sampleNoteScroll(450);
  await fs.writeFile(path.join(artifacts,'notes-edge-scroll-samples.json'),JSON.stringify({downward,upward,nativeDownward,nativeUpward},null,2));
  assert(new Set(nativeUpward.map(sample=>Math.round(sample.top))).size>4,'A real held native drag scrolls at the upper edge too');
  assert(nativeUpward.every((sample,index)=>index===0||(sample.top<=nativeUpward[index-1].top+1&&nativeUpward[index-1].top-sample.top<=16)),'Native reverse scrolling stays smooth without competing jumps');
  assert(nativeUpward[0].top-nativeUpward.at(-1).top<=(nativeUpward.at(-1).at-nativeUpward[0].at)*0.44+4,'Native reverse scrolling has no additional browser auto-scroll');
  assert(nativeUpward.at(-1).index<nativeUpward[0].index,'The native upper-edge marker follows earlier text');
  assert(nativeUpward.every(sample=>sample.visible&&sample.index>=0),'The marker stays visible during a held native drag at the top edge');
  await page.keyboard.press('Escape');await page.mouse.up();
  await marker().waitFor({state:'hidden'});
  const cancelledNative=await sampleNoteScroll(180);
  await fs.writeFile(path.join(artifacts,'notes-edge-scroll-cancel.json'),JSON.stringify(cancelledNative,null,2));
  assertStopped(cancelledNative,'Escape cancels the real drag and its auto-scroll');
  assert.equal(await body().inputValue(),wrappedDraft,'Cancelling a native held drag leaves notes unchanged');
  await body().fill(original);
  const dragPhrase=async index=>{
    await phrases.nth(index).dragTo(dialog().locator('.notes-body-editor'),{sourcePosition:{x:30,y:18},targetPosition:{x:110,y:38}});
  };
  await phrases.nth(2).click();await phrases.nth(0).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[0,1,2]);
  await page.screenshot({path:path.join(artifacts,'notes-shift-range-selection.png')});
  await dragPhrase(1);
  const rangeDrop=await body().inputValue();
  assert(rangeDrop.includes('Before.')&&rangeDrop.includes('After.'),'Range dragging preserves existing note text');
  assert(rangeDrop.indexOf('PRIVATE transcript preamble')<rangeDrop.indexOf('Care for the people')&&rangeDrop.indexOf('Care for the people')<rangeDrop.indexOf('A new phrase arrives'),'Dragging a backward-selected range inserts every phrase in transcript order');
  assert(rangeDrop.includes('PRIVATE transcript preamble')&&rangeDrop.includes('A new phrase arrives'),'A native range drag includes both endpoints');
  assert.equal((await series())[0].body,'','Dragging a selected range remains private');
  assert.deepEqual(await selectedPhrases(),[],'Successful range drop clears phrase selection');
  await dialog().getByRole('button',{name:'Undo transcript insertion',exact:true}).click();
  assert.equal(await body().inputValue(),original,'Undo restores the exact draft after a range drag');
  await phrases.nth(2).click({modifiers:['Shift']});
  assert.deepEqual(await selectedPhrases(),[2],'Successful range drop resets the range anchor');
  await clearPhraseSelection();
  await dragPhrase(0);
  await until(()=>body().inputValue().then(text=>text.includes('PRIVATE transcript preamble.')),'single transcript drag inserts text');
  assert((await body().inputValue()).includes('Before.')&&(await body().inputValue()).includes('After.'),'Drop preserves existing message text');
  assert.equal((await series())[0].body,'','Dragging cannot publish a slide');
  await dialog().getByRole('button',{name:'Undo transcript insertion',exact:true}).click();
  assert.equal(await body().inputValue(),original,'Undo reverses the complete drop');
  await phrases.nth(1).click();await phrases.nth(0).click();
  await dragPhrase(1);
  await until(()=>body().inputValue().then(text=>text.includes('Care for the people')),'selected group drops into notes');
  const groupedDrop=await body().inputValue();
  assert(groupedDrop.indexOf('PRIVATE transcript preamble')<groupedDrop.indexOf('Care for the people'),'Dragging uses transcript order, not click order');
  assert(!groupedDrop.includes('A new phrase arrives'),'Drop includes only selected phrases');
  await page.screenshot({path:path.join(artifacts,'notes-transcript-group-drop.png')});
  await dialog().getByRole('button',{name:'Undo transcript insertion',exact:true}).click();
  assert.equal(await body().inputValue(),original);
  await phrases.nth(0).click();await phrases.nth(1).click();
  await dragPhrase(2);
  await until(()=>body().inputValue().then(text=>text.includes('A new phrase arrives')),'unselected phrase can be dragged independently');
  assert(!/PRIVATE transcript preamble|Care for the people/.test(await body().inputValue()),'Dragging an unselected phrase does not pull in an unrelated selection');
  await dialog().getByRole('button',{name:'Undo transcript insertion',exact:true}).click();
  assert.equal(await body().inputValue(),original);
  await body().evaluate(el=>{
    const dataTransfer=new DataTransfer();dataTransfer.setData('application/x-lumen-notes-phrases',JSON.stringify({text:'FORGED transcript'}));
    el.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer}));
    el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
  });
  assert.equal(await marker().count(),0,'Untrusted external drags do not show an internal transcript marker');
  assert.equal(await body().inputValue(),original,'A forged external transcript drop cannot insert text');
  const cancelState=await phrases.evaluateAll(elements=>elements.map(el=>el.getAttribute('aria-pressed')));
  await phrases.first().evaluate(el=>{
    const dataTransfer=new DataTransfer();
    el.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer}));
    el.dispatchEvent(new DragEvent('dragend',{bubbles:true,cancelable:true,dataTransfer}));
  });
  assert.equal(await body().inputValue(),original,'Cancelled drag does not change the draft');
  assert.deepEqual(await phrases.evaluateAll(elements=>elements.map(el=>el.getAttribute('aria-pressed'))),cancelState,'Cancelled drag preserves selection');
  await phrases.nth(0).click();await insert.click();
  await body().fill((await body().inputValue())+' Keep my later edit.');
  assert.equal(await dialog().getByRole('button',{name:'Undo transcript insertion',exact:true}).count(),0,'Stale Undo cannot overwrite later typing');
  await body().fill('x'.repeat(20000));
  await dragPhrase(0);
  await dialog().getByRole('alert').getByText(/This note is full/).waitFor();
  assert.equal(await body().inputValue(),'x'.repeat(20000),'A drop into a full note cannot truncate existing text');
  await phrases.nth(0).click();await insert.click();
  await dialog().getByRole('alert').getByText(/This note is full/).waitFor();
  assert.equal((await body().inputValue()).length,20000,'Full notes do not lose text');
  await dialog().getByRole('button',{name:'Clear phrase selection',exact:true}).click();
  await body().fill('Hope grows when we act together.\nCare for the people around you.');
  // Follow incoming completed speech, but do not yank the viewport while
  // an operator reads older phrases or selects text for insertion.
  const appendSpeech=async(turn,text)=>{
    const store=new NotesStore(path.join(directory,'notes.db'));
    store.append('prayer',created.id,'fixture-speech',turn,text,false);store.close();
    await page.evaluate(()=>{const shared=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shared-listening');shared.snapshot={...shared.snapshot,final:true,turn:shared.snapshot.turn+1};});
    await until(()=>phrases.count().then(count=>count===turn+1),'new completed transcript phrase fetched');
  };
  for(let i=3;i<24;i++)await appendSpeech(i,`Rehearsal phrase ${i}. This is a longer spoken point to fill the transcript and exercise scrolling while the operator reviews earlier teaching.`);
  const latest=()=>dialog().getByRole('button',{name:'Jump to latest',exact:true});
  if(await latest().isVisible())await latest().click();
  const atBottom=()=>transcript.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<3);
  await until(atBottom,'Jump to latest reaches the newest phrase');
  const sampleScroll=duration=>transcript.evaluate((el,duration)=>new Promise(resolve=>{
    const samples=[],start=performance.now();
    const frame=now=>{samples.push(el.scrollTop);if(now-start<duration)requestAnimationFrame(frame);else resolve(samples);};
    requestAnimationFrame(frame);
  }),duration);
  const motionSample=sampleScroll(1000);
  await appendSpeech(24,'Fresh speech should remain visible without scrolling manually.');
  await until(atBottom,'new finalized speech is followed automatically');
  const moving=await motionSample;
  assert(new Set(moving.map(Math.round)).size>3,'Following moves through intermediate positions instead of jumping to the latest phrase');
  assert(moving.every((value,index)=>index===0||value>=moving[index-1]-1),'Following new speech does not bounce backwards');
  await transcript.dispatchEvent('wheel',{deltaY:-800,bubbles:true,cancelable:true});
  await transcript.evaluate(el=>{el.scrollTop=0;el.dispatchEvent(new Event('scroll'));});
  await latest().waitFor();
  await phrases.first().click();
  const heldScroll=await transcript.evaluate(el=>el.scrollTop);
  await appendSpeech(25,'Another phrase arrives while an earlier phrase is being reviewed.');
  assert(Math.abs(await transcript.evaluate(el=>el.scrollTop)-heldScroll)<2,'Reading position stays fixed while reviewing older speech');
  assert.equal(await phrases.first().getAttribute('aria-pressed'),'true','New speech preserves phrase selection');
  await dialog().getByRole('button',{name:'Clear phrase selection',exact:true}).click();
  await latest().click();await until(atBottom,'operator can resume following speech');
  await transcript.dispatchEvent('wheel',{deltaY:-800,bubbles:true,cancelable:true});
  await transcript.evaluate(el=>{el.scrollTop=0;el.dispatchEvent(new Event('scroll'));});
  await latest().waitFor();
  await latest().click();
  await transcript.dispatchEvent('wheel',{deltaY:-180,bubbles:true,cancelable:true});
  await latest().waitFor();
  const interrupted=await sampleScroll(350);
  assert(Math.max(...interrupted)-Math.min(...interrupted)<2,'User wheel input cancels the in-progress follow animation');
  await page.emulateMedia({reducedMotion:'reduce'});
  await latest().click();await until(atBottom,'reduced-motion Jump to latest reaches newest phrase');
  const reducedSample=sampleScroll(500);
  await appendSpeech(26,'Reduced-motion users see the newest phrase without an animated scroll.');
  await until(atBottom,'reduced-motion following stays current');
  const still=await reducedSample;
  assert(new Set(still.map(Math.round)).size<=2,'Reduced-motion preference disables scroll interpolation');
  await page.emulateMedia({reducedMotion:'no-preference'});
  // Final speech stays in its live slot while the persisted phrase is in flight.
  // Clearing it early would collapse the scroll height and visibly jump backwards.
  const linkedRoute=url=>url.origin+url.pathname===`${endpoint}/listening/link`;
  let holdFinal=false,finalHeld=false,releaseFinal;
  const finalGate=new Promise(resolve=>{releaseFinal=resolve;});
  await page.route(linkedRoute,async route=>{
    if(holdFinal){finalHeld=true;await finalGate;}
    const response=await route.fetch(),state=await response.json();
    await route.fulfill({response,json:{...state,linked:true,sessionId:'fixture-live-words',afterTurn:-1}});
  });
  try{
    await page.evaluate(()=>{
      const shared=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shared-listening');
      shared.disconnect();
      shared.snapshot={session:{id:'fixture-live-words',channelId:'prayer',source:'notes',ownerId:'fixture',provider:'assemblyai',mode:'assisted',startedAt:Date.now(),state:'listening',linkedNotes:1,linkedChannels:[{channelId:'prayer',kind:'notes',mode:'assisted'}]},result:null,final:false,turn:1000};
    });
    const liveWords=dialog().getByLabel('Notes live transcript',{exact:true});
    await liveWords.waitFor();
    const finalWords='The completed thought must stay visible while it is saved. '+Array.from({length:16},(_,index)=>`Live thought ${index+1} continues while the preacher explains this point.`).join(' ');
    await page.evaluate(text=>{
      const shared=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shared-listening');
      shared.snapshot={...shared.snapshot,result:{transcript:text,candidate:null},final:false,turn:1001};
    },finalWords);
    await liveWords.getByText(finalWords,{exact:true}).waitFor();
    await until(atBottom,'long interim speech is followed');
    const interimHeight=await transcript.evaluate(el=>el.scrollHeight);
    const bodyBeforeFinal=await body().inputValue();
    holdFinal=true;
    await page.evaluate(()=>{
      const shared=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shared-listening');
      shared.snapshot={...shared.snapshot,final:true};
    });
    await until(()=>finalHeld,'completed phrase request is held');
    await sampleScroll(250);
    assert.equal(await liveWords.locator('p').innerText(),finalWords,'Final words remain until their persisted replacement is ready');
    assert.equal(await transcript.evaluate(el=>el.scrollHeight),interimHeight,'Finalization does not temporarily collapse transcript height');
    const finalStore=new NotesStore(path.join(directory,'notes.db'));
    finalStore.append('prayer',created.id,'fixture-speech',27,finalWords,false);finalStore.close();
    releaseFinal();
    await until(()=>phrases.count().then(count=>count===28),'final phrase persisted into transcript');
    assert.equal(await phrases.last().innerText(),finalWords);
    await liveWords.getByText('Waiting for the next phrase…',{exact:true}).waitFor();
    assert.equal(await transcript.getByText(finalWords,{exact:true}).count(),1,'Persisted final phrase replaces live text without duplication');
    assert.equal(await body().inputValue(),bodyBeforeFinal,'Speech finalization does not insert itself into the draft');
    assert.equal((await series())[0].body,'','Speech finalization never publishes draft text');
    await until(atBottom,'following remains current after final handoff');
  }finally{
    releaseFinal();
    await page.unroute(linkedRoute);
    await page.evaluate(async()=>{
      const shared=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('shared-listening');
      shared.disconnect();await shared.refresh();
    });
  }
  await page.screenshot({path:path.join(artifacts,'notes-transcript-following.png')});
  await dialog().getByLabel('Notes slide grouping',{exact:true}).selectOption('pointers');
  assert.equal(await dialog().getByRole('button',{name:/^Preview slide \d+$/}).count(),2);
  await dialog().getByRole('button',{name:'Preview slide 2',exact:true}).click();
  await preview().getByRole('img',{name:/Care for the people around you/}).waitFor();
  assert.equal((await series())[0].body,'','Every generated preview remains private until Update');
  await checkFooter('Desktop live preview');
  await page.screenshot({path:path.join(artifacts,'notes-preview-desktop.png')});
  // A failed public update must retain the editable draft and offer a retry.
  let rejectUpdate=true;
  await page.route(`${base}/api/content`,async route=>{if(route.request().method()==='PUT'&&rejectUpdate){rejectUpdate=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fixture: update temporarily unavailable'})});}else await route.continue();});
  await update().click();await until(()=>dialog().getByRole('alert').innerText().then(text=>/could not be updated/.test(text)),'failed update reported');
  assert.equal(await dialog().isVisible(),true);assert.equal((await series())[0].body,'');assert.equal(await update().isEnabled(),true);
  await page.unroute(`${base}/api/content`);
  await update().click();await until(async()=>(await series()).length===2&&(await series())[0].body===selected,'one-step split update');
  assert.equal(await dialog().isVisible(),true,'Update keeps the editor open for the next point');
  const published=await series(),firstIds=published.map(item=>item.id);
  assert.equal(firstIds[0],created.id);assert.notEqual(firstIds[1],created.id);
  assert.deepEqual(published.map(item=>item.body),[selected,'Care for the people around you.']);
  assert(published.every(item=>item.groupId===created.groupId&&item.layout==='statement'&&item.background.color==='#073426'),'Generated slides stay in their note’s group with its applied design');
  assert.doesNotMatch(JSON.stringify(await content()),/PRIVATE|Uncertain private/,'Only explicitly applied text enters presentation content');
  assert.equal(await update().isDisabled(),true,'An acknowledged unchanged draft does not keep offering another update');
  // Hold a draft write while the operator presses Update, then continues typing.
  // The click applies its snapshot; later keystrokes remain a private next edit.
  let releaseDraft;const draftGate=new Promise(resolve=>{releaseDraft=resolve;});let held=false;
  const privateDraftRoute=url=>`${url.origin}${url.pathname}`===endpoint;
  await page.route(privateDraftRoute,async route=>{if(route.request().method()==='PUT'&&!held){held=true;await draftGate;}await route.continue();});
  const clickedText='Hope grows through action.\nCare for the people around you.';
  await body().fill(clickedText);await update().click();await until(()=>held,'private draft write held while updating');
  const laterText=clickedText+'\nA new thought after the update click.';
  await body().fill(laterText);releaseDraft();
  await until(async()=>(await series())[0].body==='Hope grows through action.','clicked snapshot applied');
  await page.unroute(privateDraftRoute);
  assert.deepEqual((await series()).map(item=>item.id),firstIds,'Repeated updates reuse existing generated slide IDs');
  assert.deepEqual((await series()).map(item=>item.body),clickedText.split('\n'),'Typing after Update is not accidentally included in that publication');
  assert.equal(await body().inputValue(),laterText,'In-flight commits never reset newer editor text');
  await until(()=>update().isEnabled(),'next private edit remains ready to apply');
  await until(async()=>(await note()).draft.body===laterText,'later typing autosaved privately');
  await body().press(process.platform==='darwin'?'Meta+Enter':'Control+Enter');
  await until(async()=>(await series()).length===3,'keyboard shortcut applies next edit');
  const expanded=await series();assert.deepEqual(expanded.slice(0,2).map(item=>item.id),firstIds);
  await closeNote();
  // The library lists one card per Note series, so generated slides are reopened through it.
  assert.equal(await page.getByRole('button',{name:'Open workspace: A message of hope',exact:true}).count(),1,'Generated slides share their Note’s single library card');
  await openNote('A message of hope');
  assert.equal(await body().inputValue(),laterText,'Reopening the Note edits its entire original series');
  assert.equal(await dialog().getByLabel('Notes slide grouping',{exact:true}).inputValue(),'pointers');
  await body().fill('One clear takeaway.');await update().click();
  await until(async()=>(await series()).length===1&&(await series())[0].body==='One clear takeaway.','removed pointer lines retire only their generated slides');
  const reduced=(await content()).playlists[0].items;
  assert.equal(reduced.find(item=>item.id==='separate-note')?.body,'Keep this unrelated note','Series updates preserve unrelated Notes in the same group');
  assert.equal(reduced.find(item=>item.id==='live-cue')?.body,'Stay on this live cue');
  await output.getByText('Stay on this live cue',{exact:true}).waitFor();
  const studioAfter=await(await request.get(`${base}/api/studio`)).json();assert.deepEqual(studioAfter.program,studioBefore.program,'Notes Update does not Take Program');
  // Closing during an in-flight autosave drains the newest private edits too.
  let releaseCloseDraft,closeHeld=false;const closeGate=new Promise(resolve=>{releaseCloseDraft=resolve;});
  await page.route(privateDraftRoute,async route=>{if(route.request().method()==='PUT'&&!closeHeld){closeHeld=true;await closeGate;}await route.continue();});
  await body().fill('Private wording before close.');
  await until(()=>closeHeld,'autosave is in flight before close');
  await body().fill('Private wording with the newest closing edit.');
  await dialog().getByRole('button',{name:'Close',exact:true}).click();
  assert.equal(await dialog().isVisible(),true,'Closing waits for pending private writes');
  releaseCloseDraft();await dialog().waitFor({state:'hidden'});await page.unroute(privateDraftRoute);
  assert.equal((await note()).draft.body,'Private wording with the newest closing edit.');
  assert.equal((await series())[0].body,'One clear takeaway.','Closing does not apply newer draft words to the audience slide');
  await openNote('A message of hope');
  assert.equal(await body().inputValue(),'Private wording with the newest closing edit.');
  await page.setViewportSize({width:375,height:844});
  await until(()=>dialog().evaluate(element=>{const r=element.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1&&! (element.scrollWidth>element.clientWidth+1); }),'Notes fits the mobile viewport',3000);
  await checkFooter('Mobile writing');
  await preview().scrollIntoViewIfNeeded();await preview().waitFor({state:'visible'});
  await checkFooter('Mobile preview');
  await page.screenshot({path:path.join(artifacts,'notes-mobile-preview.png')});
  await transcript.scrollIntoViewIfNeeded();await dialog().getByLabel('Private transcript text',{exact:true}).waitFor({state:'visible'});
  await checkFooter('Mobile transcript');
  const mobilePhrases=dialog().getByLabel('Private transcript text',{exact:true}).getByRole('button');
  await mobilePhrases.first().click();
  const mobileInsert=dialog().getByRole('button',{name:'Insert into notes',exact:true});
  await mobileInsert.scrollIntoViewIfNeeded();const bounds=await mobileInsert.boundingBox();assert(bounds.y>=0&&bounds.y+bounds.height<=844,'Mobile insertion action stays visible');
  await mobileInsert.click();await body().waitFor({state:'visible'});
  await dialog().getByRole('button',{name:'Undo transcript insertion',exact:true}).click();
  assert.equal(await body().inputValue(),'Private wording with the newest closing edit.');
  await body().scrollIntoViewIfNeeded();await body().waitFor({state:'visible'});
  assert.deepEqual(listeningStarts,[],'Manual editing, transcript review and preview never start a microphone');
  // Explicit presentation should prepare and take the selected point without
  // making the operator close Notes or visit Studio. Close keeps the Notes view,
  // so Present in still says Full screen, its default when this note first
  // opened with no Studio scene showing Notes. Full screen reuses the scene
  // that now shows Notes across the canvas. The renderer start is stubbed;
  // installed-app smoke covers the real engine.
  await page.setViewportSize({width:1512,height:982});
  const production=async()=>(await request.get(`${base}/api/studio`)).json();
  const studio=await production();
  studio.sources.push({id:'quick_notes_source',name:'Notes',kind:'channel',channelId:'prayer',loop:false,audio:{volume:1,muted:true,mode:'follow',delayMs:0}});
  studio.scenes.push({id:'quick_notes_scene',name:'Message Notes',background:'#111214',layers:[{id:'quick_notes_layer',name:'Notes',kind:'source',sourceId:'quick_notes_source',visible:true,locked:false,x:0,y:0,width:100,height:100,opacity:1,fit:'contain',text:'',color:'#ffffff',background:'#00000000',fontSize:72,fontWeight:500,align:'center',radius:0}]});
  const fixtureSave=await request.put(`${base}/api/studio`,{data:studio});assert.equal(fixtureSave.status(),200,await fixtureSave.text());
  let rendererStarts=0;const taken=[],channelTakes=[],channelProgram=`${base}/api/studio/channels/prayer/program`;
  await page.route(`${base}/api/studio/engine/start`,route=>{rendererStarts++;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({state:'running',fps:30,levels:{},sources:{},sourceErrors:{},recording:null})});});
  page.on('request',req=>{
    if(req.method()!=='POST')return;
    if(req.url()===`${base}/api/studio/command`)taken.push(req.postDataJSON().command);
    if(req.url()===channelProgram)channelTakes.push(req.postDataJSON());
  });
  const presentIn=dialog().getByLabel('Notes presentation scene',{exact:true});
  await presentIn.getByRole('option',{name:'Message Notes',exact:true}).waitFor({state:'attached'});
  assert.equal(await presentIn.evaluate(select=>select.selectedOptions[0]?.label),'Full screen','Reopening Notes keeps its Present in choice after a Notes scene appears');
  await body().fill('Ready for the congregation.\nThe next clear point.');
  await dialog().getByRole('button',{name:'Preview slide 2',exact:true}).click();
  const present=()=>dialog().getByRole('button',{name:'Present now',exact:true});
  await until(()=>present().isEnabled(),'present action ready for the kept Full screen choice');
  const heldProgram=(await production()).program;
  await page.route(`${base}/api/content`,route=>route.request().method()==='PUT'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fixture: cannot prepare this point'})}):route.continue());
  await present().click();
  await until(()=>dialog().getByRole('alert').innerText().then(text=>/could not be updated/.test(text)),'Present reports failed preparation');
  assert.deepEqual((await production()).program,heldProgram,'Failed save never takes Program');
  assert.equal(rendererStarts,0);assert.equal(taken.length,0);assert.equal(channelTakes.length,0);
  assert.equal(await dialog().isVisible(),true,'Failed Present keeps the draft open');
  await page.unroute(`${base}/api/content`);
  const beforePresent=await production();
  await present().click();
  await until(async()=>(await production()).program?.id==='quick_notes_scene','Full screen presents the existing Notes scene');
  await output.getByRole('img',{name:/The next clear point/}).waitFor();
  assert.equal(await dialog().isVisible(),true,'Present keeps Notes open for the next point');
  assert.deepEqual((await series()).map(item=>item.body),['Ready for the congregation.','The next clear point.']);
  assert.equal(rendererStarts,1,'Explicit Present starts the stopped renderer once');
  assert.deepEqual(channelTakes.map(take=>take.fullScreen),[true],'Present sends Notes to Program full screen once');
  assert.equal(taken.filter(command=>command.type==='take').length,0,'Full screen needs no Studio scene command');
  const presented=await production();
  assert.equal(presented.scenes.length,beforePresent.scenes.length,'Full screen reuses the Notes scene instead of adding one');
  assert.equal(presented.previewSceneId,beforePresent.previewSceneId,'Present leaves Studio Preview selection alone');
  await page.screenshot({path:path.join(artifacts,'notes-present-without-leaving.png')});
  await body().fill('A fresh point while Notes is on screen.\nThe next clear point.');
  await dialog().getByRole('button',{name:'Preview slide 1',exact:true}).click();
  // Present again sends Full screen again; the scene is already on Program, so Studio keeps its take.
  const nextTake=page.waitForResponse(response=>response.url()===channelProgram&&response.request().method()==='POST');
  await body().press(process.platform==='darwin'?'Meta+Shift+Enter':'Control+Shift+Enter');
  await output.getByRole('img',{name:/A fresh point while Notes is on screen/}).waitFor();
  assert.equal((await nextTake).status(),200);
  const next=await production();
  assert.deepEqual(next.program,presented.program,'Presenting the next point retains the existing Program composition');
  assert.deepEqual(next.programTransition,presented.programTransition,'An already-visible Notes channel does not trigger another scene transition');
  assert.equal(await dialog().isVisible(),true);
  assert.deepEqual(errors,[]);

  await fs.writeFile(path.join(artifacts,'report.json'),JSON.stringify({passed:true,scope:'Browser authoring with seeded transcript fixtures; no ASR accuracy claim.',checks:['Manual creation from the Notes library','Live WYSIWYG preview and automatic private draft saving','Inline appearance persists privately then applies explicitly','28 built-in backgrounds preview and save privately, survive reopening, restore keyboard focus and remain reachable in short and narrow viewports','Transcript insertion at cursor preserves existing notes','Failed Update retains draft and retries','One-step split update stays open','Stable IDs through repeated saves and child reopening','Later typing stays private during an in-flight update','Keyboard update shortcut','Closing drains in-flight autosave and newest edits','Removed pointers preserve unrelated slides','Shared audience cue and Studio Program unchanged','375px stacked Transcript, Write and Preview with visible Update footer','Appearance expanded by default','Single and selected-group transcript drag with undo and cancel','Shift-click inclusive ranges, endpoint adjustment, reset behavior, and ordered native group drag','Escape clears phrase selection and anchor without dismissing Notes, with nested popover precedence','Precise live insertion marker with line movement, empty/scrolled fields, and cancellation cleanup','Smooth stationary edge auto-scroll with accurate insertion and immediate stop/boundary handling','Smooth transcript follow and reduced-motion preference','Final live words remain until persisted phrase arrives without height collapse or duplicate','Transcript follows new speech, pauses during review, and resumes on request','Explicit Present prepares selected point and takes Notes scene without closing','Failed preparation cannot take Program'],errors},null,2));
  console.log(`PASS: Notes live preview, autosave, transcript insertion, stable repeated updates, private/public boundaries, inline appearance and mobile panes. Speech is a fixture. Artifacts: ${artifacts}`);
}catch(error){console.error(logs.slice(-3000));if(page)await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});console.error(artifacts);throw error;}
finally{await browser?.close();if(server&&server.exitCode===null&&server.signalCode===null){const exited=new Promise(resolve=>server.once('exit',resolve));server.kill('SIGTERM');await exited;}await fs.rm(directory,{recursive:true,force:true});}
