// Visual acceptance uses an isolated station and simulated access responses.
// No account is created, licensed or changed by these presentation checks.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import { testTempDir } from '../../scripts/test-temp.mjs';
const directory=await testTempDir('lumen-onboarding-brand-');
const probe=net.createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));
const base=`http://127.0.0.1:${port}`;
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(LUMEN_|VPS_|ASSEMBLYAI_|OPENAI_|SUPABASE_|NODE_OPTIONS)/i.test(k)));
const server=spawn(process.execPath,['backend/dist/server.js'],{env:{...env,PORT:String(port),HOST:'127.0.0.1',LUMEN_DATA_DIR:path.join(directory,'station')},stdio:['ignore','pipe','pipe']});
let logs='',browser;for(const p of [server.stdout,server.stderr])p.on('data',d=>logs+=d);
const initial={managed:true,checking:false,admitted:false,ready:false,complete:false,account:null,workspace:null,offlineUntil:null,issue:null,cloudSession:false,version:'1.1.4',update:null,updateError:null};
const scenarios=[
 ['signin',initial],
 ['signup',initial],
 ['recovery',initial],
 ['reset',initial],
 ['loading',{...initial,checking:true}],
 ['released',{...initial,released:true,account:{email:'operator@example.invalid',signedIn:false}}],
 ['workspace',{...initial,account:{email:'operator@example.invalid',signedIn:true},cloudSession:true}],
 ['approval',{...initial,account:{email:'operator@example.invalid',signedIn:true},cloudSession:true,workspace:{id:'example',name:'Grace Community Church',location:'Accra',license_status:'pending'}}],
 ['ready',{...initial,account:{email:'operator@example.invalid',signedIn:true},cloudSession:true,ready:true,offlineUntil:'2026-12-31T12:00:00Z',workspace:{id:'example',name:'Grace Community Church',location:'Accra',license_status:'approved'}}],
 ['update',{...initial,update:{required:true,release:{version:'1.2.0',notes:'Improved projection reliability and remote controls.',download_url:'https://example.invalid/lumen'}}}],
];
const sizes=[{width:1440,height:960},{width:1024,height:768},{width:844,height:390},{width:390,height:844},{width:320,height:568}];
try {
 for(let i=0;i<200;i++){try{if((await fetch(base+'/api/access/status')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const context=await browser.newContext({reducedMotion:'reduce'}),page=await context.newPage();page.setDefaultTimeout(10000);let response=initial;const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/api/access/status',route=>route.fulfill({json:response}));
 await context.route('**/api/access/recover',route=>route.fulfill({json:{ok:true}}));
 for(const size of sizes){await page.setViewportSize(size);for(const [name,state] of scenarios){
  response=state;await page.goto(base+'/studio');await page.locator('.welcome-card :is(h1,h2)').waitFor();
  if(name==='signup'){await page.getByRole('button',{name:'Create account',exact:true}).click();await page.getByLabel('Email address',{exact:true}).waitFor();}
  if(name==='recovery'||name==='reset'){await page.getByRole('button',{name:'Forgot password?',exact:true}).click();if(name==='reset'){await page.getByLabel('Email address',{exact:true}).fill('operator@example.invalid');await page.getByRole('button',{name:'Send recovery code',exact:true}).click();await page.getByLabel('Recovery code',{exact:true}).waitFor();}}
  if(name==='signin'||name==='released')assert.equal(await page.getByRole('button',{name:'Sign in',exact:true}).getAttribute('aria-pressed'),'true','Sign in is the default for fresh and remembered stations');
  if(name==='loading'){const [ring,mark]=await Promise.all([page.locator('.welcome-loading-ring').boundingBox(),page.locator('.welcome-loading-symbol .facet-mark').boundingBox()]);assert(Math.abs(ring.x+ring.width/2-mark.x-mark.width/2)<1&&Math.abs(ring.y+ring.height/2-mark.y-mark.height/2)<1,'Spinner is centered around the brand mark');}
  await page.locator('.welcome-art img').evaluate(img=>img.decode());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${name} ${size.width}: document fits`);
  assert.equal(await page.locator('.welcome-shell').evaluate(el=>el.scrollWidth>el.clientWidth+1),false,`${name} ${size.width}: shell fits`);
  const controls=page.locator('.welcome-card input, .welcome-card button, .welcome-card a');
  for(const control of await controls.all()) {
   if(!await control.isVisible())continue;
   await control.scrollIntoViewIfNeeded();const b=await control.boundingBox();assert(b.x>=-1&&b.x+b.width<=size.width+1&&b.y>=-1&&b.y+b.height<=size.height+1,`${name} ${size.width}: control reachable ${JSON.stringify(b)} ${await control.evaluate(el=>el.outerHTML)}`);
  }
  const overlap=await page.locator('.welcome-card').evaluate(el=>{
   const nodes=[...el.querySelectorAll('input,button:not(.welcome-password-toggle),a')].filter(n=>n.getClientRects().length).map(n=>n.getBoundingClientRect());
   return nodes.some((a,i)=>nodes.slice(i+1).some(b=>Math.min(a.right,b.right)>Math.max(a.left,b.left)+1&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1));
  });assert.equal(overlap,false,`${name} ${size.width}: controls do not overlap`);
  await page.locator('.welcome-shell').evaluate(el=>el.scrollTop=0);
  if(size.width===1440||size.width===390)await page.screenshot({path:path.join(directory,`${name}-${size.width}.png`)});
 }}
 response=initial;await page.setViewportSize({width:1440,height:960});await page.goto(base+'/studio');await page.getByRole('button',{name:'Create account',exact:true}).click();
 await page.getByLabel('Email address',{exact:true}).fill('operator@example.invalid');await page.getByLabel('Password',{exact:true}).fill('not-a-real-password');
 await context.route('**/api/access/signup',route=>route.fulfill({status:503,json:{error:'Could not connect. Check your internet connection and try again.'}}));
 await page.getByRole('button',{name:'Create free account',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(await page.getByLabel('Email address',{exact:true}).inputValue(),'operator@example.invalid');
 await page.getByRole('button',{name:'Show password',exact:true}).click();assert.equal(await page.getByLabel('Password',{exact:true}).getAttribute('type'),'text');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();assert.equal(await page.getByLabel('Password',{exact:true}).inputValue(),'','Mode switching clears the password');
 await page.getByRole('button',{name:'Create account',exact:true}).click();await page.getByLabel('Password',{exact:true}).fill('not-a-real-password');
 await context.unroute('**/api/access/signup');await context.route('**/api/access/signup',route=>route.fulfill({json:{verifyEmail:true}}));
 await page.getByRole('button',{name:'Create free account',exact:true}).click();await page.getByRole('heading',{name:'Check your inbox.',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:/Resend email in/}).isDisabled(),true,'Resend has a cooldown');
 await context.route('**/api/access/confirm-signup',route=>route.fulfill({json:{ok:true}}));await page.getByLabel('Verification code',{exact:true}).fill('12345678');await page.getByRole('button',{name:'Confirm email',exact:true}).click();await page.getByRole('heading',{name:'Welcome back.',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Sign in',exact:true}).getAttribute('aria-pressed'),'true');
 await page.getByRole('button',{name:'Forgot password?',exact:true}).click();
 await context.route('**/api/access/recover',route=>route.fulfill({json:{ok:true}}));
 await page.getByRole('button',{name:'Send recovery code',exact:true}).click();await page.getByRole('heading',{name:'A fresh start.',exact:true}).waitFor();
 assert(await page.getByRole('button',{name:/Resend code in/}).isDisabled());
 await page.getByLabel('Recovery code',{exact:true}).fill('12345678');await page.getByLabel('New password',{exact:true}).fill('new-test-password');
 await context.route('**/api/access/reset-password',route=>route.fulfill({status:403,json:{error:'Token has expired or is invalid'}}));
 await page.getByRole('button',{name:'Reset password',exact:true}).click();await page.getByRole('alert').waitFor();
 assert.equal(await page.getByLabel('New password',{exact:true}).inputValue(),'new-test-password');
 await context.unroute('**/api/access/reset-password');await context.route('**/api/access/reset-password',route=>route.fulfill({status:422,json:{error:'Choose a different password from the one you currently use. Your code is verified; you can try again here.',recoveryVerified:true}}));
 await page.getByRole('button',{name:'Reset password',exact:true}).click();await page.getByText('Code verified. Choose your new password.',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Recovery code',{exact:true}).getAttribute('readonly'),'');
 assert.equal(await page.getByLabel('Recovery code',{exact:true}).inputValue(),'12345678');
 await page.getByLabel('New password',{exact:true}).fill('different-test-password');
 await context.unroute('**/api/access/reset-password');await context.route('**/api/access/reset-password',route=>route.fulfill({json:{ok:true}}));
 await page.getByRole('button',{name:'Reset password',exact:true}).click();await page.getByRole('heading',{name:'Password updated.',exact:true}).waitFor();
 await page.getByRole('button',{name:'Back to sign in',exact:true}).click();assert.equal(await page.getByLabel('Password',{exact:true}).inputValue(),'');
 const motion=await browser.newContext({reducedMotion:'no-preference',viewport:{width:1440,height:960}});
 await motion.addInitScript(()=>{
  window.__welcomeSignals=[];
  const add=EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener=function(type,listener,options){
   if(this instanceof HTMLElement&&this.classList.contains('welcome-shell')&&options?.signal)window.__welcomeSignals.push(options.signal);
   return add.call(this,type,listener,options);
  };
 });
 let motionState=scenarios.find(([name])=>name==='ready')[1];
 await motion.route('**/api/access/status',route=>route.fulfill({json:motionState}));
 await motion.route('**/api/access/enter',route=>{motionState={...motionState,admitted:true,complete:true};return route.fulfill({json:{ok:true}});});
 const animated=await motion.newPage();animated.on('pageerror',e=>errors.push(e.message));await animated.goto(base+'/studio');
 const art=animated.locator('.welcome-art');await art.waitFor();await animated.waitForTimeout(2600);
 await animated.setViewportSize({width:1024,height:390});
 // Let the scroll engine's debounced ResizeObserver measure the new window.
 await animated.waitForTimeout(400);await animated.mouse.move(500,210);await animated.mouse.wheel(0,300);
 await animated.waitForFunction(()=>document.querySelector('.welcome-shell').scrollTop>50);
 await animated.waitForTimeout(1200);const settled=await animated.locator('.welcome-shell').evaluate(el=>el.scrollTop);await animated.waitForTimeout(250);
 assert(Math.abs(await animated.locator('.welcome-shell').evaluate(el=>el.scrollTop)-settled)<1,'wheel scrolling settles in short windows');
 await animated.setViewportSize({width:1440,height:960});
 await animated.mouse.move(30,30);await animated.waitForTimeout(1300);const left=await art.evaluate(el=>getComputedStyle(el).transform);
 await animated.mouse.move(1410,930);await animated.waitForTimeout(1300);assert.notEqual(await art.evaluate(el=>getComputedStyle(el).transform),left,'pointer movement gives the crystal subtle depth');
 await animated.emulateMedia({reducedMotion:'reduce'});
 await animated.waitForFunction(()=>getComputedStyle(document.querySelector('.welcome-art')).transform==='none');
 assert(await animated.evaluate(()=>window.__welcomeSignals.length>0&&window.__welcomeSignals.every(signal=>signal.aborted)),'reduced motion releases pointer and wheel listeners');
 assert.equal(await animated.locator('.welcome-shell').evaluate(el=>el.classList.contains('lenis')),false,'reduced motion uses native scrolling');
 await animated.emulateMedia({reducedMotion:'no-preference'});await animated.waitForFunction(()=>window.__welcomeSignals.some(signal=>!signal.aborted));
 await animated.getByRole('button',{name:'Open Studio',exact:true}).click();await animated.locator('.welcome-shell').waitFor({state:'detached'});
 assert(await animated.evaluate(()=>window.__welcomeSignals.every(signal=>signal.aborted)),'entering Studio releases welcome motion listeners');
 await motion.close();
 const output=await browser.newContext(),outputPage=await output.newPage(),requests=[];outputPage.on('request',r=>requests.push(r.url()));await outputPage.goto(base+'/live');await outputPage.waitForTimeout(600);
 assert.equal(requests.some(url=>url.includes('lumen-refract-onboarding')||url.includes('WelcomeFlow-')),false,'audience output does not load onboarding art or module');
 assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,directory,layouts:scenarios.length*sizes.length,checks:['sign-in default','sign-up and confirmation','recovery errors and success','centered loading indicator','password visibility and clearing','responsive steps','reachable controls','no overlapping fields','locally loaded image','error preserves form','pointer depth','reduced motion','motion cleanup on entry','no onboarding assets in audience output']}));
}finally{await browser?.close();server.kill('SIGTERM');await once(server,'exit');await fs.writeFile(path.join(directory,'server.log'),logs);}
