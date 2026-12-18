import test from 'node:test';
import assert from 'node:assert/strict';
import { NotesStore } from '../src/notes-store.js';
import { generateRecap, RecapSaveSchema } from '../src/notes-recap.js';
import { defaultRecapDesign, recapText, recapHTML } from '../../shared/recap.js';
import { recapZip } from '../src/recap-export.js';
import type { RecapContent } from '../../shared/recap.js';
import { LUMEN_MARK_PATH } from '../../shared/brand.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const content:RecapContent={title:'Courage for today',preacher:'',mainScripture:'Joshua 1',serviceDate:'',sections:[{kind:'summary',heading:'Summary',paragraphs:['Stand firm through uncertainty.'],points:[]},{kind:'lesson',heading:'1. Be courageous',paragraphs:[],points:['Courage is not the absence of fear.','Keep moving with faith.']}],reviewNotes:['Confirm the speaker’s name.']};
const source='Today we read from Joshua chapter one. Be courageous. Courage is not the absence of fear. Keep moving with faith.';
test('recap generation uses OpenAI with source-only instructions, strict JSON and no storage',async()=>{
  let body:any;
  const result=await generateRecap(source,{preacher:''},{key:async()=>'synthetic-key',fetch:async(url,init)=>{assert.equal(url,'https://api.openai.com/v1/chat/completions');assert.equal((init!.headers as any).authorization,'Bearer synthetic-key');body=JSON.parse(String(init!.body));return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]});}});
  assert.equal(body.store,false);assert.equal(body.response_format.json_schema.strict,true);assert.match(body.messages[0].content,/Do not invent/);assert.equal(JSON.parse(body.messages[1].content).transcript,source);assert.deepEqual(result.content,content);assert.equal(result.hash.length,64);
});
test('refused, incomplete, malformed, oversized and unavailable generation cannot produce a saved result',async()=>{
  for(const choice of [{finish_reason:'length',message:{content:JSON.stringify(content)}},{finish_reason:'stop',message:{refusal:'no'}},{finish_reason:'stop',message:{content:'{}'}}])await assert.rejects(generateRecap(source,{}, {key:async()=>'test',fetch:async()=>Response.json({choices:[choice]})}),/incomplete/);
  await assert.rejects(generateRecap(source,{}, {key:async()=>''}),/not configured/);
  await assert.rejects(generateRecap('short',{}),/longer transcript/);
  await assert.rejects(generateRecap('a'.repeat(160001),{}),/too long/);
  assert.equal(RecapSaveSchema.safeParse({revision:1,content:{...content,sections:[]},design:defaultRecapDesign}).success,false);
});
test('recap editing has its own revisions and never changes private drafts or raw phrases',()=>{
  const store=new NotesStore(':memory:');try{
    store.get('channel','note',{title:'Live note',body:'Live draft'});store.append('channel','note','session',0,source,false);const before=store.get('channel','note');
    assert.equal(store.getRecap('channel','note'),null);
    const first=store.saveRecap('channel','note',0,{content,design:defaultRecapDesign,source:{text:source,hash:'source-hash',phrases:1},model:'test',generatedAt:new Date().toISOString()});
    const second=store.saveRecap('channel','note',1,{content:{...content,title:'Edited recap'},design:{...defaultRecapDesign,theme:'ember'}});
    assert.equal(first.revision,1);assert.equal(second.revision,2);assert.equal(second.source.text,source);assert.throws(()=>store.saveRecap('channel','note',1,{content,design:defaultRecapDesign}),/another window/);
    assert.deepEqual(store.get('channel','note'),before);assert.equal(store.getRecap('another-channel','note'),null);
  }finally{store.close();}
});
test('a generated set adopts its title atomically while retaining the latest note body and transcript',()=>{
  const store=new NotesStore(':memory:');try{
    const original=store.get('channel','note',{title:'Untitled notes',body:'Original draft',reference:'Joshua 1'});
    store.appendSegment('channel','note','session',0,source,false);
    store.saveDraft('channel','note',original.revision,{...original.draft,body:'Edited while generating'});
    const before=store.get('channel','note');
    const change={content,design:defaultRecapDesign,source:{text:source,hash:'fixture',phrases:1},model:'test',generatedAt:new Date().toISOString()};
    const result=store.saveGeneratedRecap('channel','note',change);
    assert.deepEqual(result.document.draft,{...before.draft,title:content.title});
    assert.equal(result.document.revision,before.revision+1);
    assert.deepEqual(store.get('channel','note').segments,before.segments);
    assert.equal(store.library('channel')[0].title,content.title);
    assert.throws(()=>store.saveDraft('channel','note',before.revision,before.draft),/another window/,'A stale save cannot restore the old title');
    const saved=store.get('channel','note'),sets=store.listRecaps('channel','note');
    assert.throws(()=>store.saveGeneratedRecap('channel','note',{...change,content:{...content,title:'x'.repeat(501)}}));
    assert.deepEqual(store.get('channel','note'),saved);assert.deepEqual(store.listRecaps('channel','note'),sets,'Failed title updates roll back the new set');
  }finally{store.close();}
});
test('copy includes the whole recap and attribution, while HTML escapes source text and rejects external logos',()=>{
  const plain=recapText(content,{emojis:false}),whatsapp=recapText(content,{whatsapp:true});
  assert.match(plain,/Courage is not the absence of fear/);assert.match(plain,/Keep moving with faith/);assert(plain.endsWith('Created with Lumen'));assert.match(whatsapp,/\*Courage for today\*/);assert(!plain.includes('Confirm the speaker'));
  const html=recapHTML({...content,title:'</script><img onerror=alert(1)>'},defaultRecapDesign,{name:'<script>bad</script>',logo:'https://example.com/secret.png'});
  assert(!html.includes('<script>bad'));assert(!html.includes('<img onerror='));assert(!html.includes('https://example.com/secret.png'));assert(html.includes('Created with Lumen'));
});
test('image archive has valid ZIP records with ordered PNG names',()=>{
  const zip=recapZip([{name:'01-cover.png',data:Buffer.from('PNG1')},{name:'02-notes.png',data:Buffer.from('PNG2')}]);
  assert.equal(zip.readUInt32LE(0),0x04034b50);assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);assert.equal(zip.readUInt16LE(zip.length-12),2);assert(zip.includes(Buffer.from('01-cover.png')));
});
test('creative exports embed the official Lumen mark independently of optional church branding',()=>{
  for(const format of ['images','pdf'] as const)for(const logo of [true,false]){
    const html=recapHTML(content,{...defaultRecapDesign,logo},{name:'Grace Church',logo:'data:image/png;base64,iVBORw0KGgo='},format);
    assert(html.includes(`d="${LUMEN_MARK_PATH}"`));
    assert(html.includes('aria-label="Created with Lumen"'));
    assert(html.includes('class="credit-wordmark">lumen</span>'));
    assert.equal(html.includes('class="logo"'),logo);
  }
});

test('existing recaps migrate additively and every creative set survives reopening',async()=>{
  const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
  const directory=await testTempDir('lumen-creative-migration-'),file=path.join(directory,'notes.db');
  let store=new NotesStore(file);
  try{
    store.get('channel','note',{title:'Original draft',body:'Keep this draft'});
    const legacy={revision:3,content,design:defaultRecapDesign,source:{text:source,hash:'old-hash',phrases:1},model:'old',generatedAt:'2026-12-01T00:00:00.000Z',updatedAt:'2026-12-01T00:00:00.000Z'};
    store.db.prepare('INSERT INTO notes_recaps VALUES(?,?,?,?)').run('channel','note',3,JSON.stringify(legacy));store.close();store=new NotesStore(file);
    assert.deepEqual(store.getRecap('channel','note'),{...legacy,id:'original'});
    const fresh=store.saveRecap('channel','note',0,{...legacy,content:{...content,title:'Next Sunday'}},undefined,true);
    store.saveRecap('channel','note',3,{content:{...content,title:'Old set edited'},design:defaultRecapDesign},'original');
    store.close();store=new NotesStore(file);
    assert.equal(store.listRecaps('channel','note').length,2);assert.equal(store.getRecap('channel','note')?.id,fresh.id);
    assert.equal(store.getRecap('channel','note','original')?.content.title,'Old set edited');
    assert.equal(store.get('channel','note').draft.body,'Keep this draft');
    assert.equal((store.db.prepare('SELECT payload FROM notes_recaps').get() as {payload:string}).payload,JSON.stringify(legacy));
  }finally{store.close();await fs.rm(directory,{recursive:true,force:true});}
});
