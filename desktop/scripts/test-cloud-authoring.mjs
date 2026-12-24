// Real authoring acceptance test against the installed app and hosted service.
// Only synthetic text and an approved, unused diagnostic workspace are used.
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
assert(accountsFile,'Supply an approved diagnostic account file.');
assert.equal((await fs.stat(accountsFile)).mode&0o077,0,'Diagnostic credentials must be owner-only.');
const account=JSON.parse(await fs.readFile(accountsFile,'utf8'))[Number(process.env.LUMEN_CLOUD_TEST_ACCOUNT||0)];
assert(account?.email&&account?.password,'Diagnostic account required.');
await assert.rejects(fs.stat(path.join(resources,'lumen/.env')),/ENOENT/);
const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'lumen-desktop-smoke-authoring-')));
const report=await fs.mkdtemp(path.join(os.tmpdir(),'lumen-authoring-acceptance-'));
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(LUMEN_|ASSEMBLYAI_|OPENAI_|SUPABASE_|VPS_|MEDIA_ENGINE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(key)));
for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key];
env.PATH='/usr/bin:/bin:/usr/sbin:/sbin';
let application,page,activated=false,released=false,logs='';const errors=[],checks=[];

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
const rough='um courage is not the absence of fear. courage is not the absence of fear. today we read Joshua 1. we should listen carefully and help our neighbours.';
const lyrics='[Verse 1]\nMorning light is on the road\nWe are here together\nMorning light is on the road\n\n[Verse 2]\nI will stand\nI will not stand alone\nƐyɛ ɔdɔ\nƐyɛ ɔdɔ';
const transcript='Today our subject is courage. We read Joshua chapter one, verses one through nine. Courage is not the absence of fear. It means doing what is right even when you feel afraid. Joshua had a difficult task after Moses died. He was told to be strong and courageous. Our first lesson is to listen carefully before acting. Our second lesson is to support our neighbours. This week, visit someone who needs encouragement. We must not promise that courage removes every difficulty. Instead, remain faithful and take the next good step. Let us remember to listen, help and persevere.';
const endpoint='notes/channels/notes/items/note';
async function cleanupUI(scope){
 const reply=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/worship/cleanup'&&r.request().method()==='POST',{timeout:130000});
 await scope.getByRole('button',{name:'Clean up',exact:true}).click();const res=await reply;const body=await res.json();assert.equal(res.status(),200,body.error||'cleanup failed');return body;
}
try{
 await launch();let access=await api('access/status');assert.equal(access.managed,true);assert.equal(access.complete,false);
 await api('access/signin',account);access=await api('access/status');assert.match(access.workspace?.name||'',/diagnostic/i);assert(!access.otherComputer,'Diagnostic workspace must be unused.');
 await api('access/activate',{});activated=true;await api('access/enter',{});
 await assert.rejects(fs.stat(path.join(directory,'station/.env')),/ENOENT/);
 assert.deepEqual((await api('studio')).sources,[]);
 const channels=['notes','lyrics'].map(kind=>({id:kind,name:kind==='notes'?'Notes':'Lyrics',kind,playlistId:kind+'-deck',defaultMode:'manual'}));
 await api('content',{version:2,updatedAt:new Date().toISOString(),settings:{transitionMs:0},music:{mode:'off'},channels,playlists:channels.map(c=>({id:c.playlistId,name:c.name,items:c.kind==='notes'?[{id:'note',type:'notes',title:'Courage',body:'Private draft',layout:'key-points'}]:[]}))},'PUT');
 const program=(await api('studio')).program;
 await page.reload();await page.getByRole('heading',{name:'Production Studio',exact:true}).waitFor();
 await page.getByRole('button',{name:'Open Notes',exact:true}).click();
 await page.getByRole('button',{name:'Open Notes workspace',exact:true}).click();
 const notes=page.locator('.notes-workspace-dialog'),draft=page.getByRole('textbox',{name:'Notes draft text',exact:true});
 await draft.fill(rough);const cleaned=await cleanupUI(notes);assert.match(cleaned.text,/courage/i);assert.match(cleaned.text,/not the absence of fear/i);assert.match(cleaned.text,/Joshua/);
 await until(async()=>await draft.inputValue()===cleaned.text,'Notes cleanup visible');
 checks.push('Notes cleanup: real hosted generation without a station API key');await page.screenshot({path:path.join(report,'notes-cleanup.png')});
 await page.getByRole('button',{name:'Create & share',exact:true}).click();const recap=page.locator('.recap-studio');
 await recap.getByRole('button',{name:'Paste transcript',exact:true}).click();await recap.getByRole('textbox',{name:'Raw service transcript',exact:true}).fill(transcript);
 const generation=page.waitForResponse(r=>r.url().endsWith('/recap/generate'),{timeout:130000});await recap.getByRole('button',{name:'Create recap',exact:true}).click();
 const generated=await generation,body=await generated.json();assert.equal(generated.status(),200,body.error||'recap failed');const saved=body.recap;
 assert.equal(saved.source.text,transcript);assert.equal(saved.model,'gpt-4.1-mini');assert(saved.content.sections.length>0);assert.match(JSON.stringify(saved.content),/courage/i);
 await recap.getByRole('button',{name:'Share',exact:true}).last().click();await recap.getByRole('button',{name:'Copy text',exact:true}).click();const copied=await application.evaluate(({clipboard})=>clipboard.readText());assert.match(copied,/courage/i);assert(copied.endsWith('Created with Lumen'));
 for(const [name,file,signature] of [['Download PDF','study.pdf','%PDF'],['Download images','carousel.zip','PK']]){
  const reply=page.waitForResponse(r=>r.url().endsWith('/recap/export'),{timeout:95000});await recap.getByRole('button',{name,exact:true}).click();const response=await reply;assert.equal(response.status(),200,'Export endpoint succeeds');
  let downloaded;
  await until(async()=>{const files=await fs.readdir(path.join(directory,'downloads')).catch(()=>[]);const candidate=files.find(name=>name.endsWith(path.extname(file)));if(!candidate)return false;const full=path.join(directory,'downloads',candidate),bytes=await fs.readFile(full);const complete=file.endsWith('.pdf')?bytes.subarray(-40).includes(Buffer.from('%%EOF')):bytes.length>=22&&bytes.readUInt32LE(bytes.length-22)===0x06054b50;if(complete)downloaded=full;return complete;},name+' complete native file',95000);
  await fs.copyFile(downloaded,path.join(report,file));assert((await fs.readFile(path.join(report,file))).subarray(0,signature.length).equals(Buffer.from(signature)));
 }
 await page.screenshot({path:path.join(report,'recap-share.png')});checks.push('Create & share: real recap, complete copy text, PDF and image carousel downloads');
 await recap.getByRole('button',{name:'Close recap',exact:true}).click();assert.equal(await draft.inputValue(),cleaned.text);
 await notes.getByRole('button',{name:'Close',exact:true}).click();
 await page.getByRole('button',{name:'Open Lyrics',exact:true}).click();await page.getByRole('button',{name:'New song',exact:true}).click();const song=page.locator('.song-dialog'),songText=song.getByRole('textbox',{name:'Lyrics',exact:true});
 await songText.fill(lyrics);const result=await cleanupUI(song);assert.equal(result.removed,2);assert.equal(result.text.match(/Morning light is on the road/g)?.length,1);assert.equal(result.text.match(/Ɛyɛ ɔdɔ/g)?.length,1);assert.match(result.text,/I will not stand alone/);assert.match(result.text,/I will stand/);
 await until(async()=>await songText.inputValue()===result.text,'cleaned lyrics visible');await page.screenshot({path:path.join(report,'lyrics-cleanup.png')});checks.push('Lyrics: real cleanup, Unicode preserved, repeated lines removed, distinct lines retained');
 await song.getByRole('button',{name:'Close',exact:true}).click();assert.deepEqual((await api('studio')).program,program);
 await application.close();application=undefined;await launch();
 assert.equal((await api(endpoint+'/recap')).recap.revision,saved.revision);assert.equal((await api('worship/cleanup',{kind:'notes',text:'we help each other. we help each other.',action:'clean',channelId:'notes'})).removed,0);
 await assert.rejects(fs.stat(path.join(directory,'station/.env')),/ENOENT/);checks.push('Restart: saved recap retained and cleanup still works with no local API key');
 await api('access/release',{});released=true;assert.equal((await api('access/status')).released,true);assert.deepEqual(errors,[]);
 const resultReport={passed:true,app,freshMacProfile:true,realCloudService:true,localApiKey:false,checks,report};await fs.writeFile(path.join(report,'result.json'),JSON.stringify(resultReport,null,2));console.log(JSON.stringify(resultReport));
}catch(error){
 await page?.screenshot({path:path.join(report,'failure.png')}).catch(()=>{});await fs.writeFile(path.join(report,'failure.log'),String(error)+'\n'+logs.replaceAll(account.email,'[diagnostic account]').replaceAll(account.password,'[redacted]'),{mode:0o600});console.error('Acceptance report:',report);throw error;
}finally{
 if(activated&&!released&&page){try{await api('access/release',{});released=true;}catch{console.error('Diagnostic activation retained for cleanup:',directory);}}
 if(application)await application.close().catch(()=>application.process().kill());if(!activated||released)await fs.rm(directory,{recursive:true,force:true});
}
