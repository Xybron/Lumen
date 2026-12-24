// Real managed-cloud acceptance check using the installed Mac application.
// Requires an approved, unused diagnostic account and a synthetic speech WAV.
// Uses a disposable Electron profile, never the operator station or microphone.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {inspectableApp} from './inspectable-app.mjs';

const app=path.resolve(process.env.LUMEN_CLOUD_TEST_APP||'/Applications/Lumen.app');
const executable=await inspectableApp(path.join(app,'Contents/MacOS/Lumen'));
const resources=path.join(app,'Contents/Resources');
const require=createRequire(path.join(resources,'lumen/backend/package.json'));
const {_electron}=require('playwright-core');
const accountsFile=process.env.LUMEN_SMOKE_ACCOUNTS_FILE;
const audioFile=process.env.LUMEN_SYNTHETIC_SPEECH;
assert(accountsFile&&audioFile,'Supply diagnostic credentials and a synthetic WAV; never a real sermon recording.');
assert.equal((await fs.stat(accountsFile)).mode&0o077,0,'Diagnostic credentials must be owner-only.');
const account=JSON.parse(await fs.readFile(accountsFile,'utf8'))[Number(process.env.LUMEN_CLOUD_TEST_ACCOUNT||0)];
assert(account?.email&&account?.password,'Diagnostic account required.');
const audio=(await fs.readFile(audioFile)).toString('base64');
await assert.rejects(fs.stat(path.join(resources,'lumen/.env')),/ENOENT/);
const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'lumen-desktop-smoke-cloud-')));
const report=await fs.mkdtemp(path.join(os.tmpdir(),'lumen-cloud-acceptance-'));
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(LUMEN_|ASSEMBLYAI_|OPENAI_|SUPABASE_|VPS_|MEDIA_ENGINE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(key)));
for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key];
env.PATH='/usr/bin:/bin:/usr/sbin:/sbin';
let application,page,activated=false,released=false,logs='';const errors=[],checks=[];
const events=[];
const until=async(fn,label,timeout=30000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error('Timed out: '+label);};
async function api(endpoint,data,method=data===undefined?'GET':'POST'){
  const response=await page.evaluate(async({endpoint,data,method})=>{
    const res=await fetch('/api/'+endpoint,{method,...(data===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});
    return {status:res.status,body:await res.json()};
  },{endpoint,data,method});
  assert.equal(response.status,200,`${method} ${endpoint}: ${response.body.error||response.status}`);return response.body;
}
async function launch(){
  application=await _electron.launch({executablePath:executable,env:{...env,LUMEN_DESKTOP_SMOKE_DIR:directory},timeout:90000});
  application.process().stdout?.on('data',d=>logs+=d);application.process().stderr?.on('data',d=>logs+=d);
  assert.equal(await application.evaluate(({app})=>app.isPackaged),true);
  assert((await application.evaluate(({app})=>app.getPath('userData'))).startsWith(directory+path.sep));
  page=await application.firstWindow({timeout:90000});page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
  await until(async()=>page.url().startsWith('http://127.0.0.1:'),'local operator window');
  await until(async()=>!(await api('access/status')).checking,'activation check');
}
async function stopListening(){
  const state=await api('listening/shared');
  if(state.session)await api('listening/shared?session='+encodeURIComponent(state.session.id),undefined,'DELETE');
  await until(async()=>!(await api('listening/shared')).session,'listener stopped',10000);
}
try{
  await launch();
  let access=await api('access/status');assert.equal(access.managed,true);assert.equal(access.complete,false);
  await api('access/signin',account);access=await api('access/status');
  assert.match(access.workspace?.name||'',/diagnostic/i,'Use a dedicated diagnostic workspace only.');
  assert(!access.otherComputer,'Diagnostic workspace must have no active computer.');
  await api('access/activate',{});activated=true;await api('access/enter',{});
  await assert.rejects(fs.stat(path.join(directory,'station/.env')),/ENOENT/);
  assert.equal((await api('worship/listening/status')).assemblyai.available,true,'Real managed service is ready without local credentials.');
  assert.deepEqual(await api('worship/songs'),[]);assert.deepEqual((await api('studio')).sources,[]);
  const channels=[{id:'scripture',name:'Scripture',kind:'scripture'},{id:'notes',name:'Notes test',kind:'notes'}];
  await api('content',{version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},channels:channels.map(c=>({...c,playlistId:c.id+'-deck',defaultMode:'manual'})),playlists:channels.map(c=>({id:c.id+'-deck',name:c.name,items:c.kind==='notes'?[{id:'note',type:'notes',title:'Test note',body:'Keep this draft',layout:'key-points'}]:[]}))},'PUT');
  const content=await api('content'),program=(await api('studio')).program;
  await page.addInitScript(({audio})=>{
    window.__captures=[];
    Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[{deviceId:'synthetic',kind:'audioinput',groupId:'synthetic',label:'Synthetic acceptance input'}]});
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
      const ac=new AudioContext(),destination=ac.createMediaStreamDestination(),track=destination.stream.getAudioTracks()[0],stop=track.stop.bind(track);
      track.stop=()=>{stop();void ac.close();};track.getSettings=()=>({deviceId:'synthetic',sampleRate:ac.sampleRate});window.__captures.push(track);await ac.resume();
      window.__play=async()=>{const source=ac.createBufferSource();source.buffer=await ac.decodeAudioData(Uint8Array.from(atob(audio),c=>c.charCodeAt(0)).buffer);source.connect(destination);source.start();};return destination.stream;
    }});
  },{audio});
  page.on('websocket',ws=>{if(/\/(notes|worship)\/listening\/stream/.test(ws.url()))ws.on('framereceived',({payload})=>{try{events.push(JSON.parse(String(payload)));}catch{}});});
  await page.reload();await page.getByRole('heading',{name:'Production Studio',exact:true}).waitFor();
  checks.push('Fresh packaged Mac profile activated against real LAB; no provider environment or station configuration');
  for(const kind of ['scripture','notes']){
    await page.getByRole('button',{name:kind==='scripture'?'Open Scripture':'Open Notes',exact:true}).click();
    if(kind==='notes'){const card=page.getByRole('article',{name:/Slide \d+: Test note/});await card.hover();await card.getByRole('button',{name:'Edit',exact:true}).click();await page.getByRole('dialog',{name:'Notes workspace',exact:true}).waitFor();}
    await page.getByRole('button',{name:'Open listening controls',exact:true}).click();
    const panel=kind==='notes'?page.locator('.notes-listen-popover'):page.locator('.w-listener-popover');
    await panel.getByRole('button',{name:'Cloud',exact:true}).click();
    const start=panel.getByRole('button',{name:'Start listening',exact:true});await until(async()=>await start.count()&&!await start.isDisabled(),kind+' Cloud enabled');
    events.length=0;await start.click();
    await until(()=>{const failure=events.find(e=>e.type==='error');if(failure)throw Error(failure.message);return events.some(e=>e.type==='ready');},kind+' live cloud connection');
    await page.evaluate(()=>window.__play());
    await until(()=>{const failure=events.find(e=>e.type==='error');if(failure)throw Error(failure.message);return events.some(e=>e.type==='result'&&e.final&&/John|chapter|sixteen/i.test(e.result?.transcript||''));},kind+' synthetic speech final transcript',40000);
    assert(!events.some(e=>'token' in e||'secret' in e),'No provider credential reaches the renderer.');
    await page.screenshot({path:path.join(report,kind+'-cloud-transcript.png')});
    await panel.getByRole('button',{name:kind==='notes'?'Unlink this note':'Unlink channel',exact:true}).click();
    await until(async()=>!(await api('listening/shared')).session,kind+' clean stop');
    await until(()=>page.evaluate(()=>window.__captures.every(t=>t.readyState==='ended')),'synthetic input released');
    await panel.getByRole('button',{name:'Close listening controls',exact:true}).click();
    if(kind==='notes')await page.getByRole('dialog',{name:'Notes workspace',exact:true}).getByRole('button',{name:'Close',exact:true}).click();
    checks.push(kind+': real hosted authorization, live cloud connection, final synthetic transcript and clean stop');
  }
  assert.deepEqual(await api('content'),content);assert.deepEqual((await api('studio')).program,program);
  const saved=JSON.parse(await fs.readFile(path.join(directory,'station/activation.json'),'utf8'));
  assert(!Object.keys(saved).some(k=>/token|api.?key/i.test(k)),'Provider credentials are not saved in activation.');
  await application.close();application=undefined;await launch();
  assert.equal((await api('worship/listening/status')).assemblyai.available,true,'Reopening still needs no provider setup.');
  await assert.rejects(fs.stat(path.join(directory,'station/.env')),/ENOENT/);
  checks.push('Restart preserves activation and cloud readiness without a local key');
  await api('access/release',{});released=true;assert.equal((await api('access/status')).released,true);
  assert.deepEqual(errors,[]);
  const result={passed:true,app,freshMacProfile:true,realCloudService:true,providerKeyInApp:false,physicalMicrophoneUsed:false,checks,report};
  await fs.writeFile(path.join(report,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(error){
  await page?.screenshot({path:path.join(report,'failure.png')}).catch(()=>{});
  await fs.writeFile(path.join(report,'failure.log'),String(error)+'\n'+logs.replaceAll(account.email,'[diagnostic account]').replaceAll(account.password,'[redacted]'),{mode:0o600});
  console.error('Acceptance report:',report);throw error;
}finally{
  if(activated&&!released&&page){try{await stopListening();await api('access/release',{});released=true;}catch{console.error('Diagnostic activation retained for cleanup in:',directory);}}
  if(application)await application.close().catch(()=>application.process().kill());
  if(!activated||released)await fs.rm(directory,{recursive:true,force:true});
}
