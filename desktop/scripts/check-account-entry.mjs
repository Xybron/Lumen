// Focused installed-app acceptance check. Only an isolated temporary station and
// an explicitly supplied diagnostic account are used; operator data is untouched.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { inspectableApp } from './inspectable-app.mjs';
const appPath=process.argv[2];
if(!appPath?.endsWith('.app')||!process.env.LUMEN_SMOKE_ACCOUNTS_FILE)throw Error('Supply an installed .app and LUMEN_SMOKE_ACCOUNTS_FILE.');
const accounts=JSON.parse(await fs.readFile(process.env.LUMEN_SMOKE_ACCOUNTS_FILE,'utf8'));
const account=accounts[0];assert(account?.email&&account?.password,'A diagnostic account is required');
const require=createRequire(path.join(path.resolve(appPath),'Contents/Resources/lumen/backend/package.json'));
const {_electron}=require('playwright-core');
const directory=await fs.realpath(await testTempDir('lumen-desktop-smoke-'));
const environment=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(LUMEN_|NODE_OPTIONS$|ELECTRON_RUN_AS_NODE$|VPS_|SUPABASE_|OPENAI_|ASSEMBLYAI_)/.test(key)));
let app,page,base,activated=false,channelOnline=false;const errors=[];
try{
 app=await _electron.launch({executablePath:await inspectableApp(path.join(appPath,'Contents/MacOS/Lumen')),env:{...environment,LUMEN_DESKTOP_SMOKE_DIR:directory},timeout:90000});
 assert.equal(await app.evaluate(({app})=>app.isPackaged),true);
 page=await app.firstWindow({timeout:90000});page.setDefaultTimeout(30000);page.on('websocket',ws=>{if(new URL(ws.url()).pathname==='/ws'){ws.on('framereceived',()=>{channelOnline=true;});ws.on('framesent',()=>{channelOnline=true;});ws.on('close',()=>{channelOnline=false;});}});page.on('pageerror',error=>errors.push(error.message));page.on('response',async response=>{if(response.url().includes('/api/access/')&&!response.ok()){const value=await response.json().catch(()=>({}));console.error('Account action failed:',new URL(response.url()).pathname,response.status(),value.error||'Unknown error');}});
 await page.getByRole('heading',{name:'Welcome back.',exact:true}).waitFor();base=new URL(page.url()).origin;
 assert.equal(await page.getByRole('button',{name:'Sign in',exact:true}).getAttribute('aria-pressed'),'true');
 await page.screenshot({path:path.join(directory,'sign-in.png')});
 await page.getByRole('button',{name:'Forgot password?',exact:true}).click();await page.getByRole('heading',{name:'Let’s get you back in.',exact:true}).waitFor();
 await page.getByRole('button',{name:'Back to sign in',exact:true}).click();
 await page.getByLabel('Email address',{exact:true}).fill(account.email);await page.getByLabel('Password',{exact:true}).fill(account.password);
 await page.getByRole('button',{name:'Sign in to Lumen',exact:true}).click();
 await page.getByRole('button',{name:'Activate this computer',exact:true}).click();
 await page.getByRole('button',{name:'Open Studio',exact:true}).waitFor();activated=true;
 await page.getByRole('button',{name:'Open Studio',exact:true}).click();await page.getByRole('heading',{name:'Production Studio',exact:true}).waitFor();
 await page.screenshot({path:path.join(directory,'studio.png')});
 await page.getByRole('button',{name:'Open Notes',exact:true}).click();await page.getByRole('button',{name:'New creation',exact:true}).click();
 const notes=page.getByRole('dialog',{name:'Notes workspace',exact:true});await notes.getByLabel('Notes draft text',{exact:true}).fill('Account entry verification note');
 await notes.getByLabel('Slide preview',{exact:true}).getByRole('img',{name:/Account entry verification note/}).waitFor();
 await notes.getByRole('button',{name:'Update slide',exact:true}).click();
 for(let i=0;i<200&&!channelOnline;i++)await new Promise(resolve=>setTimeout(resolve,100));
 assert(channelOnline,'The authenticated channel connection is ready');
 await notes.getByRole('button',{name:'Present now',exact:true}).click();
 await notes.getByText('On screen · keep writing your next point',{exact:true}).waitFor();
 await page.screenshot({path:path.join(directory,'notes.png')});
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({ok:true,app:appPath,directory,checks:['default sign in','recovery entry','real cloud sign in and activation','Studio','Notes editing, preview and presentation','no unhandled page errors']}));
}catch(error){
 console.error(error.message);
 if(page){await page.screenshot({path:path.join(directory,'failure.png')}).catch(()=>{});console.error('Account check artifacts:',directory);console.error(await page.locator('.welcome-error').allTextContents().catch(()=>[]));}
 throw error;
}finally{
 try {if(activated&&page&&base){const release=await page.evaluate(async()=>{for(let i=0;i<150;i++){const state=await(await fetch('/api/studio/status')).json();if(state.state!=='starting')break;await new Promise(resolve=>setTimeout(resolve,200));}const stopped=await fetch('/api/studio/engine/stop',{method:'POST'});if(!stopped.ok)return {ok:false,status:stopped.status,body:{error:'Could not stop the diagnostic engine'}};const r=await fetch('/api/access/release',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});return {ok:r.ok,status:r.status,body:await r.json()};});assert(release.ok,`Release diagnostic activation: ${release.status} ${release.body.error||''}`);console.log('Diagnostic activation released.');}}
 finally {await app?.close();}
}
