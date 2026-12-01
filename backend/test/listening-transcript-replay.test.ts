import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import Database from 'better-sqlite3';
import {WorshipLibrary} from '../src/worship-library.js';
import {TranscriptReplaySchema,loadReplayLibrary,replayTranscripts,repeatTranscriptReplay,matchesReplayReference,summarizeReplayTimings,type ReplayReference} from '../src/listening-transcript-replay.js';
import {main as replayCommand} from '../scripts/listening-transcript-replay.js';

const verse=(book:number,chapter:number,verse:number,extra:Partial<ReplayReference>={}):ReplayReference=>({book,chapter,verse,accept:'exact',...extra});
const verses=[{book:43,chapter:3,verse:16,text:'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.'},{book:43,chapter:3,verse:17,text:'For God sent not his Son into the world to condemn the world; but that the world through him might be saved.'}];
function bible(library:WorshipLibrary,id='KJV'){library.importBible({version:{id,name:id,attribution:'Test fixture'},verses});}
function fixture(cases:unknown[]){return TranscriptReplaySchema.parse({schemaVersion:1,title:'Synthetic regression cases',labelStatus:'provisional-text-only',notes:'No private source content.',timing:'synthetic-finalized-turns',cases});}
const options={version:'KJV',mode:'automatic' as const,followReading:true};

test('database loading copies only canonical text and leaves station data byte-for-byte untouched',t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'lumen-transcript-replay-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const filename=path.join(directory,'station.db'),station=new WorshipLibrary(filename);
  bible(station);bible(station,'OTHER');
  station.command('operator-channel',0,{type:'take',selection:{kind:'scripture',versionId:'KJV',book:43,chapter:3,verse:17}});
  station.db.exec('CREATE TABLE private_notes(text TEXT); INSERT INTO private_notes VALUES (\'operator private draft\')');station.close();
  const hash=()=>createHash('sha256').update(fs.readFileSync(filename)).digest('hex'),before=hash();
  const snapshot=loadReplayLibrary(filename);t.after(()=>snapshot.library.close());
  assert.equal(snapshot.versions.length,2);assert.equal(snapshot.versions[0].verses,2);
  assert.equal(snapshot.library.db.prepare('SELECT count(*) AS count FROM worship_workspaces').get()?.count,0);
  assert.equal(snapshot.library.db.prepare("SELECT 1 FROM sqlite_master WHERE name='private_notes'").get(),undefined);
  const result=replayTranscripts(snapshot.library,fixture([{id:'publish',category:'reference',expected:[verse(43,3,16)],automaticAllowed:true,turns:[{text:'John 3:16'}]}]),options);
  assert.equal(result.summary.automaticPublications,1);assert.equal(result.summary.falseAutomaticPublications,0);
  assert.equal(hash(),before);
  const read=new Database(filename,{readonly:true});assert.equal((read.prepare('SELECT text FROM private_notes').get() as {text:string}).text,'operator private draft');assert.equal(read.prepare('SELECT count(*) AS count FROM worship_workspaces').get()?.count,1);read.close();
});

test('replay refuses file-backed libraries even when a caller bypasses the snapshot loader',t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'lumen-transcript-replay-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const library=new WorshipLibrary(path.join(directory,'station.db'));t.after(()=>library.close());bible(library);
  assert.throws(()=>replayTranscripts(library,fixture([{id:'no-write',category:'reference',expected:[verse(43,3,16)],turns:[{text:'John 3:16'}]}]),options),/in-memory/);
  assert.equal(library.db.prepare('SELECT count(*) AS count FROM worship_workspaces').get()?.count,0);
});

test('turns retain chapter context inside a case and reset all displayed and session state between cases',t=>{
  const library=new WorshipLibrary(':memory:');t.after(()=>library.close());bible(library);
  const result=replayTranscripts(library,fixture([
    {id:'continue',category:'continuation',expected:[verse(43,3,17)],automaticAllowed:true,turns:[{text:'John chapter three',score:false,expected:[],automaticAllowed:false},{text:'verse seventeen'}]},
    {id:'fresh',category:'negative',expected:[],turns:[{text:'verse seventeen'}]},
  ]),{...options,followReading:false});
  // The synthetic chapter has no verse one in this tiny library. With Follow
  // reading off it only supplies a recent book/chapter for the next citation.
  assert.equal(result.rows[0].correctSuggestion,true);assert.equal(result.rows[1].turns[0].candidate,null);
  assert.equal(result.summary.positiveRecall,1);assert.equal(result.summary.negativeFalsePositiveRate,0);
});

test('scoring distinguishes correct review-only labels, wrong verses, and negative false positives',t=>{
  const library=new WorshipLibrary(':memory:');t.after(()=>library.close());bible(library);
  const result=replayTranscripts(library,fixture([
    {id:'policy',category:'reference',expected:[verse(43,3,16)],automaticAllowed:false,turns:[{text:'John 3:16'}]},
    {id:'wrong',category:'reference',expected:[verse(43,3,17)],automaticAllowed:true,turns:[{text:'John 3:16'}]},
    {id:'negative',category:'negative',expected:[],automaticAllowed:false,turns:[{text:'John 3:16'}]},
  ]),options);
  assert.equal(result.summary.positiveRecall,.5);assert.equal(result.summary.negativeFalsePositiveRate,1);
  assert.equal(result.summary.candidatePrecision,1/3);assert.equal(result.summary.automaticPublications,3);
  assert.equal(result.summary.falseAutomaticPublications,3);assert.equal(result.summary.wrongPassagePublications,2);assert.equal(result.summary.policyDisallowedCorrectPublications,1);
  assert.ok(result.summary.matchingMs.p95!>=0);assert.ok(result.summary.matchingCpuMs.p50!>=0);
});

test('synthetic cloud confidence, provisional words, and duplicate finals retain publication gates',t=>{
  const library=new WorshipLibrary(':memory:');t.after(()=>library.close());bible(library);
  const result=replayTranscripts(library,fixture([
    {id:'uncertain',category:'reference',expected:[verse(43,3,16)],automaticAllowed:false,turns:[{text:'John 3:16',confidence:.69}]},
    {id:'turn-revision',category:'reference',expected:[verse(43,3,17)],automaticAllowed:true,turns:[
      {text:'John 3:16',final:false,turn:0,expected:[verse(43,3,16)]},
      {text:'John 3:17',final:true,turn:0},{text:'John 3:16',final:true,turn:0,expected:[verse(43,3,16)],automaticAllowed:false},
    ]},
  ]),options);
  assert.equal(result.rows[0].turns[0].automaticAction,null);
  assert.equal(result.rows[1].turns[0].automaticAction,null);assert.equal(result.rows[1].turns[1].automaticAction?.verse,17);assert.equal(result.rows[1].turns[2].automaticAction,null);
  assert.equal(result.summary.automaticPublications,1);assert.equal(result.summary.falseAutomaticPublications,0);
});

test('exact and passage-contained references do not hide incorrect ranges or chapter boundaries',()=>{
  const selection={kind:'scripture' as const,versionId:'KJV',book:43,chapter:3,verse:16,endVerse:17};
  assert.equal(matchesReplayReference(selection,[verse(43,3,16)]),false);
  assert.equal(matchesReplayReference(selection,[verse(43,3,16,{endVerse:17})]),true);
  assert.equal(matchesReplayReference(selection,[verse(43,3,15,{endVerse:18,accept:'within-passage'})]),true);
  assert.equal(matchesReplayReference(selection,[verse(43,3,16,{accept:'within-passage'})]),false);
  assert.equal(matchesReplayReference(selection,[verse(43,4,15,{endVerse:18,accept:'within-passage'})]),false);
});

test('invalid corpus IDs, empty scoring, and backwards clocks cannot produce misleading reports',()=>{
  const item={id:'same',category:'negative',expected:[],turns:[{text:'Ordinary prose'}]};
  assert.throws(()=>fixture([item,item]),/Duplicate case ID/);
  assert.throws(()=>fixture([{...item,turns:[{text:'setup only',score:false}]}]),/scored turn/);
  assert.throws(()=>fixture([{...item,turns:[{text:'first',atMs:2000},{text:'next',atMs:1000}]}]),/backwards/);
});

test('CLI preserves existing reports and rejects altered source excerpts before opening a database',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'lumen-transcript-replay-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const input=path.join(directory,'cases.json'),database=path.join(directory,'missing-database.db'),out=path.join(directory,'report.json'),source=path.join(directory,'source.txt');
  fs.writeFileSync(out,'frozen earlier evidence');
  await assert.rejects(replayCommand(['--input',input,'--database',database,'--out',out]),/Report exists/);
  assert.equal(fs.readFileSync(out,'utf8'),'frozen earlier evidence');
  fs.writeFileSync(source,'Original words\n');
  const body={...fixture([{id:'source',category:'negative',expected:[],turns:[{text:'Altered words',source:{lineStart:1,lineEnd:1}}]}]),source:{path:source,sha256:createHash('sha256').update(fs.readFileSync(source)).digest('hex')}};
  fs.writeFileSync(input,JSON.stringify(body));
  await assert.rejects(replayCommand(['--input',input,'--database',database,'--out',path.join(directory,'new-report.json')]),/not an exact source excerpt/);
  assert.equal(fs.existsSync(database),false);assert.equal(fs.existsSync(path.join(directory,'new-report.json')),false);
});

test('repeated measurement separates first/warm runs and resets publication state without inflating accuracy counts',t=>{
  const library=new WorshipLibrary(':memory:');t.after(()=>library.close());bible(library);
  const input=fixture([
    {id:'reference',category:'reference',expected:[verse(43,3,16)],automaticAllowed:true,turns:[{text:'John 3:16'}]},
    {id:'fresh-case',category:'negative',expected:[],turns:[{text:'verse seventeen'}]},
  ]);
  const result=repeatTranscriptReplay(library,input,options,4);
  assert.equal(result.summary.cases,2,'Top-level quality metrics still describe the distinct fixture cases, not eight repeated cases.');
  assert.equal(result.summary.automaticPublications,1);assert.equal(result.benchmark?.outcomesConsistent,true);
  assert.equal(result.benchmark?.warmIterations,3);assert.equal(result.benchmark?.warmAggregate.measuredTurns,6);
  assert.deepEqual(result.benchmark?.runs.map(run=>run.phase),['first','warm','warm','warm']);
  for(const run of result.benchmark!.runs){
    assert.equal(run.summary.automaticPublications,1);assert.equal(run.rows[0].turns[0].decision,'sent-live');
    assert.equal(run.rows[1].turns[0].candidate,null);
    assert.equal(run.summary.matchingMs.firstTurn,run.rows[0].turns[0].matchingMs);
    assert.equal(run.summary.matchingCpuMs.firstTurn,run.rows[0].turns[0].matchingCpuMs);
  }
  assert.equal(repeatTranscriptReplay(library,input,options).benchmark,undefined,'Default one-run report stays compatible.');
  for(const count of [0,1.5,21,NaN])assert.throws(()=>repeatTranscriptReplay(library,input,options,count),/whole number/);
});

test('maximum timing exposes a startup outlier that p95 alone hides, without changing observation order',()=>{
  const timings=[4000,...Array.from({length:99},()=>10)],before=[...timings];
  assert.deepEqual(summarizeReplayTimings(timings),{p50:10,p95:10,max:4000});
  assert.deepEqual(timings,before,'Summarizing must not move the first observed turn.');
  assert.deepEqual(summarizeReplayTimings([]),{p50:null,p95:null,max:null});
});
