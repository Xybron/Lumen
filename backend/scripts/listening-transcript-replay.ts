// Offline, text-only regression replay. No microphone, network or station writes.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {TranscriptReplaySchema,loadReplayLibrary,repeatTranscriptReplay} from '../src/listening-transcript-replay.js';
import {ROOT} from '../src/paths.js';

const sources=['backend/src/listening-session.ts','backend/src/scripture-reference.ts','backend/src/scripture-quote-match.ts','backend/src/scripture-quote-evidence.ts','backend/src/scripture-cross-edition.ts','backend/src/scripture-clause-match.ts','backend/src/scripture-translation-evidence.ts','backend/src/scripture-event-evidence.ts','backend/src/scripture-event-retrieval.ts','backend/src/scripture-lexicon.ts','backend/src/scripture-passage-retrieval.ts','backend/src/scripture-passage-words.ts','backend/src/scripture-follow.ts','backend/src/streaming-scripture.ts','backend/src/streaming-quote-context.ts','backend/src/worship-library.ts','backend/src/assemblyai-bridge.ts','backend/src/listening-transcript-replay.ts','backend/scripts/listening-transcript-replay.ts'];
const sha=(text:string|Buffer)=>createHash('sha256').update(text).digest('hex');
const sourceHashes=async()=>Object.fromEntries(await Promise.all(sources.map(async file=>[file,sha(await fs.readFile(path.join(ROOT,file)))])));

export async function main(args=process.argv.slice(2)){
  if(args.includes('--help')){console.log('Usage: backend/node_modules/.bin/tsx backend/scripts/listening-transcript-replay.ts --input FIXTURE.json --database WORSHIP.db --out NEW-REPORT.json [--version KJV] [--mode automatic|assisted] [--follow-reading true|false] [--repeat 1..20]\nReads only canonical verses from the database into memory. Uses synthetic finalized transcript turns; no audio/provider/network/Program output is exercised. Provisional labels are reported as such. Timings are matching-only wall/CPU measurements, not audio-to-screen latency. --repeat 4 records the first replay and three warm replays separately. Output must not already exist.');return;}
  const options=new Map<string,string>();
  for(let i=0;i<args.length;i++){
    const match=/^--([a-z-]+)(?:=(.*))?$/.exec(args[i]);if(!match)throw new Error(`Unexpected argument ${args[i]}`);
    const key=match[1],value=match[2]??args[++i];if(!value||value.startsWith('--')||options.has(key))throw new Error(`Missing or repeated --${key}`);
    if(!['input','database','out','version','mode','follow-reading','repeat'].includes(key))throw new Error(`Unknown --${key}`);options.set(key,value);
  }
  const required=(key:string)=>{const value=options.get(key);if(!value)throw new Error(`--${key} is required`);return path.resolve(value);};
  const input=required('input'),database=required('database'),out=required('out');
  if([input,database].includes(out))throw new Error('--out must be a new report path.');
  await fs.access(out).then(()=>{throw new Error('Report exists; choose a new --out path to preserve earlier evidence.');},()=>{});
  const mode=options.get('mode')??'assisted',follow=options.get('follow-reading')??'true';
  if(mode!=='automatic'&&mode!=='assisted')throw new Error('--mode must be automatic or assisted');
  if(follow!=='true'&&follow!=='false')throw new Error('--follow-reading must be true or false');
  const repeats=Number(options.get('repeat')??1);
  if(!Number.isInteger(repeats)||repeats<1||repeats>20)throw new Error('--repeat must be a whole number from 1 to 20');
  const raw=await fs.readFile(input,'utf8'),fixture=TranscriptReplaySchema.parse(JSON.parse(raw));
  // Source text is private and optional. When present, check exact excerpts so
  // labels cannot quietly drift away from the transcript under investigation.
  if(fixture.source){
    const transcript=await fs.readFile(fixture.source.path,'utf8');if(sha(transcript)!==fixture.source.sha256)throw new Error('Source transcript hash differs from fixture.');
    const lines=transcript.split(/\r?\n/);
    for(const item of fixture.cases)for(const turn of item.turns)if(turn.source){
      const excerpt=lines.slice(turn.source.lineStart-1,turn.source.lineEnd).join('\n').trim();
      if(!excerpt.includes(turn.text))throw new Error(`Turn text is not an exact source excerpt: ${item.id}, line ${turn.source.lineStart}`);
    }
  }
  const before=await sourceHashes(),snapshot=loadReplayLibrary(database);
  try{
    const replay=repeatTranscriptReplay(snapshot.library,fixture,{version:(options.get('version')??'KJV').toUpperCase(),mode,followReading:follow==='true'},repeats);
    const after=await sourceHashes();
    const changed=sources.filter(file=>before[file]!==after[file]);
    const report={schemaVersion:1,createdAt:new Date().toISOString(),scope:'Text-only development replay. Canonical Bible rows copied from readonly database into memory. No station state, microphone, speech recognizer, cloud provider or Program renderer exercised. Cases reset independently; only turns inside a case share context. Not a service accuracy or real audio latency result.',fixture:{path:input,sha256:sha(raw),title:fixture.title,notes:fixture.notes,source:fixture.source},library:{database,contentSha256:snapshot.contentSha256,versions:snapshot.versions.map(({id,name,verses})=>({id,name,verses}))},provenance:{sources:before,changedDuringRun:changed,node:process.version,platform:process.platform,arch:process.arch},...replay};
    await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({report:out,labelStatus:fixture.labelStatus,sourceChangedDuringRun:changed,...replay.summary,...(replay.benchmark?{benchmark:{iterations:replay.benchmark.iterations,outcomesConsistent:replay.benchmark.outcomesConsistent,warmAggregate:replay.benchmark.warmAggregate}}:{})},null,2));
    if(changed.length)throw new Error('Pipeline sources changed during replay; report is retained but is not a stable comparison.');
  }finally{snapshot.library.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
