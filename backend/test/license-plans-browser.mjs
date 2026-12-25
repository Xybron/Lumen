import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root=path.resolve(import.meta.dirname,'../..'), directory=await testTempDir('lumen-update-browser-');
const artifacts=path.join(root,'work/licensing-verification');await fs.mkdir(artifacts,{recursive:true});
const base='http://127.0.0.1:3598', errors=[],checks=[];
const environment=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(LUMEN_|ASSEMBLYAI_|OPENAI_|SUPABASE_|VPS_|NODE_OPTIONS$)/i.test(key)));
let server,browser,page,context,logs='',sequence=0;
async function start(mode='none'){server=spawn(process.execPath,['backend/test/distribution-browser-fixture.mjs'],{cwd:root,env:{...environment,PORT:'3598',HOST:'127.0.0.1',LUMEN_DATA_DIR:directory,LUMEN_DISTRIBUTION:'1',LUMEN_TEST_RELEASE:mode,LUMEN_TEST_PLAN:'free',LUMEN_RENDERER_URL:base},stdio:['ignore','pipe','pipe','ipc']});server.stdout.on('data',d=>logs+=d);server.stderr.on('data',d=>logs+=d);await new Promise((resolve,reject)=>{server.on('message',m=>{if(m.ready)resolve()});server.once('exit',()=>reject(Error(logs)));setTimeout(()=>reject(Error('Fixture startup timeout')),30000).unref()});}
async function stop(){if(server&&server.exitCode===null){server.kill('SIGTERM');await once(server,'exit');}}
async function change(value){const id=++sequence;await new Promise(resolve=>{const listener=m=>{if(m.ack===id){server.off('message',listener);resolve()}};server.on('message',listener);server.send({...value,id})});}
async function post(route,body={},status=200){const res=await context.request.post(base+'/api/'+route,{data:body});assert.equal(res.status(),status,await res.text());return res.json();}
async function refresh(){await page.evaluate(async()=>{await document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('access').load()});}
async function navigate(target){await page.evaluate(async target=>{await document.querySelector('#app').__vue_app__.config.globalProperties.$router.push(target)},target);}
async function until(fn,label){for(let i=0;i<200;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error(label)}
try {
 await start();
 browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 context=await browser.newContext({viewport:{width:1440,height:960}});context.setDefaultTimeout(10000);
 page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await post('access/signin',{email:'fixture@example.invalid',password:'fixture-password'});await post('access/activate');await post('access/enter');
 const fixture={version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},channels:[{id:'notes',name:'Notes',kind:'notes',playlistId:'p_notes',defaultMode:'manual'}],playlists:[{id:'p_notes',name:'Notes',items:[{id:'note',type:'notes',title:'A message of hope',body:'Listen first. Help each other.',layout:'key-points'}]}]};
 const current=await (await context.request.get(base+'/api/content')).json();const notes=current.channels.find(c=>c.kind==='notes');current.playlists.find(p=>p.id===notes.playlistId).items=fixture.playlists[0].items;const seeded=await context.request.put(base+'/api/content',{data:current});assert.equal(seeded.status(),200,await seeded.text());
 await page.goto(base+'/studio');await page.locator('.studio-app').waitFor();
 assert.equal((await (await context.request.get(base+'/api/access/status')).json()).plan,'free');
 for(const route of ['worship/cleanup/','WORSHIP/CLEANUP','notes/channels/notes/items/note/recap/generate','NOTES/channels/notes/items/note/RECAP/GENERATE/','worship/channels/notes/listening'])await post(route,{},402);
 await post('remote-links',{name:'Sunday team',areas:'all',who:'link',people:[],ask:true,until:'today'},402);
 checks.push('Free backend denies paid work including route case/trailing-slash variants');
 await page.getByRole('button',{name:'More Program controls',exact:true}).click();await page.getByRole('button',{name:/^Share remote/}).locator('.lumen-pro-badge').waitFor();await page.getByRole('button',{name:/^Share remote/}).click();await page.getByRole('heading',{name:'Lead from where you are.'}).waitFor();await page.getByRole('button',{name:'Maybe later',exact:true}).click();
 await page.getByRole('navigation',{name:'Channel toolbar',exact:true}).getByRole('button',{name:/Notes/}).first().click();
 await page.getByRole('button',{name:/^Open workspace:/}).or(page.getByRole('textbox',{name:'Notes draft text',exact:true})).first().waitFor();if(await page.getByRole('button',{name:/^Open workspace:/}).count())await page.getByRole('button',{name:/^Open workspace:/}).first().click();await page.getByRole('textbox',{name:'Notes draft text',exact:true}).waitFor();
 const listen=page.getByRole('button',{name:'Open listening controls',exact:true}).first();await listen.locator('.lumen-pro-badge').waitFor();await listen.click();
 await page.getByRole('heading',{name:'Stay with the message.'}).waitFor();assert.match(await page.locator('.pro-upgrade-glass-icon').evaluate(el=>getComputedStyle(el).backgroundImage),/lumen-pro-glass/);assert.equal((await context.request.get(base+'/images/lumen-pro-glass.webp')).status(),200);
 await page.screenshot({path:path.join(artifacts,'free-listen.png')});
 await page.setViewportSize({width:390,height:844});await until(async()=>{const b=await page.locator('.pro-upgrade-dialog').boundingBox();return b.x>=0&&b.x+b.width<=391},'responsive dialog bounds');await page.getByRole('button',{name:'View plan in Settings',exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:path.join(artifacts,'pro-dialog-mobile.png')});await page.setViewportSize({width:1440,height:960});

 await page.getByRole('button',{name:'Maybe later',exact:true}).click();
 await page.getByRole('button',{name:/^Create & share/i}).first().click();await page.getByRole('heading',{name:'Let the message travel further.'}).waitFor();
 await page.getByRole('button',{name:'View plan in Settings',exact:true}).click();
 await page.getByRole('heading',{name:'Lumen Free',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Explore Pro',exact:true}).count(),0);
 await page.getByRole('link',{name:'Back to Studio',exact:true}).waitFor();assert.equal(await page.getByRole('link',{name:'Back to Studio',exact:true}).getAttribute('href'),'/studio');
 await page.getByRole('button',{name:'Upgrade to Pro',exact:true}).click();await page.getByRole('heading',{name:'Upgrade your workspace to Pro.'}).waitFor();
 await until(async()=>await page.getByRole('button',{name:'Confirm upgrade request',exact:true}).isEnabled(),'request status loaded');await page.screenshot({path:path.join(artifacts,'upgrade-confirmation.png')});
 await page.getByRole('button',{name:'Not now',exact:true}).click();assert.equal((await post('access/upgrade-status')).request,null);
 let failRequest=true;await page.route('**/api/access/upgrade-request',route=>{if(failRequest){failRequest=false;return route.fulfill({status:503,json:{error:'Your request could not be sent. Please try again.'}})}return route.continue()});
 await page.getByRole('button',{name:'Upgrade to Pro',exact:true}).click();await page.getByRole('button',{name:'Confirm upgrade request',exact:true}).click();await page.getByRole('alert').filter({hasText:'Your request could not be sent'}).waitFor();assert.equal((await post('access/upgrade-status')).request,null);
 await page.getByRole('button',{name:'Confirm upgrade request',exact:true}).click();await page.getByRole('heading',{name:'Request received.'}).waitFor();
 const submitted=await post('access/upgrade-status');assert.equal(submitted.request.status,'pending');assert.equal((await post('access/upgrade-request',{confirmed:true})).request.id,submitted.request.id);
 await page.screenshot({path:path.join(artifacts,'upgrade-received.png')});await page.getByRole('button',{name:'Done',exact:true}).click();await page.reload();await page.getByRole('button',{name:'View upgrade request',exact:true}).waitFor();
 assert.equal((await (await context.request.get(base+'/api/access/status')).json()).plan,'free');checks.push('Concierge request requires confirmation, survives reload, deduplicates retries and leaves plan Free');
 await page.screenshot({path:path.join(artifacts,'free-account-billing.png')});
 for(const [width,height] of [[1024,768],[390,844]]) {await page.setViewportSize({width,height});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);}
 await page.setViewportSize({width:1440,height:960});checks.push('Free shows violet feature badges, contextual upgrade prompts and responsive Account & billing');
 await change({plan:'pro'});await page.getByRole('button',{name:'Refresh license',exact:true}).click();await page.getByRole('heading',{name:'Lumen Pro',exact:true}).waitFor();
 await page.screenshot({path:path.join(artifacts,'pro-account-billing.png')});
 await navigate('/studio');await page.getByRole('button',{name:'More Program controls',exact:true}).click();await page.getByRole('button',{name:'Share remote',exact:true}).click();await page.getByRole('heading',{name:'Share remote',exact:true}).waitFor();await page.keyboard.press('Escape');checks.push('Remote Control prompts for Free and opens normally for Pro');
 await navigate('/studio');await page.locator('.studio-app').waitFor();await page.getByRole('navigation',{name:'Channel toolbar',exact:true}).getByRole('button',{name:/Notes/}).first().click();
 await page.getByRole('button',{name:/^Open workspace:/}).or(page.getByRole('textbox',{name:'Notes draft text',exact:true})).first().waitFor();if(await page.getByRole('button',{name:/^Open workspace:/}).count())await page.getByRole('button',{name:/^Open workspace:/}).first().click();await page.getByRole('textbox',{name:'Notes draft text',exact:true}).waitFor();assert.equal(await page.locator('.lumen-pro-badge').count(),0);
 await page.getByRole('button',{name:'Open listening controls',exact:true}).first().click();assert.equal(await page.getByRole('heading',{name:'Stay with the message.'}).count(),0);await page.keyboard.press('Escape');
 await navigate('/studio');await page.getByRole('button',{name:'Start engine',exact:true}).click();await until(async()=>(await (await context.request.get(base+'/api/studio/status')).json()).state==='running','engine starts');
 await change({proExpiresAt:Math.floor(Date.now()/1000)-10});await post('access/check');await refresh();assert.equal((await (await context.request.get(base+'/api/access/status')).json()).plan,'free');assert.equal((await (await context.request.get(base+'/api/studio/status')).json()).state,'running');
 await post('studio/engine/stop');await navigate('/settings?section=license');await page.getByRole('heading',{name:'Lumen Free',exact:true}).waitFor();checks.push('Refresh upgrades without restart; scheduled Pro expiry falls back to Free without stopping production');
 assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,checks,artifacts},null,2));
} catch(error) {if(page)await page.screenshot({path:path.join(artifacts,'failure.png')}).catch(()=>{});console.error(error);console.error({checks,artifacts,logs:logs.slice(-1600)});process.exitCode=1;}
finally {await browser?.close();await stop();await fs.rm(directory,{recursive:true,force:true});}
