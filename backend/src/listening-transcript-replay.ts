import Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {z} from 'zod';
import {WorshipLibrary} from './worship-library.js';
import {ListeningSessions} from './listening-session.js';
import {StreamingEvidenceGate,cloudRecognition} from './streaming-scripture.js';
import {StreamingQuoteContext} from './streaming-quote-context.js';
import type {ScriptureSelection} from '../../shared/worship.js';

const reference=z.object({book:z.number().int().min(1).max(66),chapter:z.number().int().positive(),verse:z.number().int().positive(),endVerse:z.number().int().positive().optional(),accept:z.enum(['exact','within-passage']).default('exact')}).superRefine((value,ctx)=>{
  if(value.endVerse!==undefined&&value.endVerse<value.verse)ctx.addIssue({code:'custom',message:'endVerse precedes verse'});
});
const origin=z.object({lineStart:z.number().int().positive(),lineEnd:z.number().int().positive()}).refine(value=>value.lineEnd>=value.lineStart,'Invalid source line range');
export const TranscriptReplaySchema=z.object({
  schemaVersion:z.literal(1),
  title:z.string().min(1),
  labelStatus:z.enum(['provisional-text-only','human-reviewed-text','human-reviewed-audio']),
  notes:z.string(),
  source:z.object({path:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).optional(),
  timing:z.literal('synthetic-finalized-turns'),
  cases:z.array(z.object({
    id:z.string().min(1),category:z.enum(['reference','quotation','paraphrase','narrative','continuation','negative','ambiguous']),
    notes:z.string().default(''),expected:z.array(reference),automaticAllowed:z.boolean().default(false),
    initialLive:reference.optional(),
    turns:z.array(z.object({
      text:z.string().max(20000),source:origin.optional(),atMs:z.number().nonnegative().optional(),
      expected:z.array(reference).optional(),automaticAllowed:z.boolean().optional(),score:z.boolean().default(true),
      final:z.boolean().default(true),confidence:z.number().min(0).max(1).default(.99),turn:z.number().int().nonnegative().optional(),
    })).min(1),
  })).min(1),
}).superRefine((fixture,ctx)=>{
  const ids=new Set<string>();
  fixture.cases.forEach((item,index)=>{
    if(ids.has(item.id))ctx.addIssue({code:'custom',path:['cases',index,'id'],message:'Duplicate case ID'});ids.add(item.id);
    let previous=-Infinity;
    item.turns.forEach((turn,turnIndex)=>{
      const at=turn.atMs??turnIndex*1000;
      if(at<previous)ctx.addIssue({code:'custom',path:['cases',index,'turns',turnIndex,'atMs'],message:'Synthetic clock must not go backwards within a case'});
      previous=at;
    });
    if(!item.turns.some(turn=>turn.score))ctx.addIssue({code:'custom',path:['cases',index,'turns'],message:'Each case requires at least one scored turn'});
  });
});
export type TranscriptReplayFixture=z.infer<typeof TranscriptReplaySchema>;
export type ReplayReference=z.infer<typeof reference>;
export interface ReplayOptions {version:string;mode:'assisted'|'automatic';followReading:boolean}

/** Copy only canonical Bible content under a readonly transaction. Never open a
 * station with WorshipLibrary: its constructor performs schema migrations. */
export function loadReplayLibrary(database:string){
  const source=new Database(database,{readonly:true,fileMustExist:true});
  const library=new WorshipLibrary(':memory:');
  try{
    source.pragma('query_only = ON');
    const hash=createHash('sha256');
    const versions:{id:string;name:string;language:string;attribution:string;verses:number}[]=[];
    source.transaction(()=>{
      const hasEndVerse=(source.pragma('table_info(verses)') as {name:string}[]).some(column=>column.name==='endVerse');
      const rows=source.prepare(`SELECT book,chapter,verse,${hasEndVerse?'endVerse':'NULL AS endVerse'},text FROM verses WHERE versionId=? ORDER BY book,chapter,verse`);
      for(const version of source.prepare('SELECT id,name,language,attribution FROM bible_versions ORDER BY id').all() as {id:string;name:string;language:string;attribution:string}[]){
        const verses=(rows.all(version.id) as {book:number;chapter:number;verse:number;endVerse:number|null;text:string}[]).map(({endVerse,...verse})=>({...verse,...(endVerse!==null?{endVerse}:{})}));
        if(!verses.length)continue;
        hash.update(JSON.stringify({version,verses}));
        library.importBible({version,verses});versions.push({...version,verses:verses.length});
      }
    })();
    return {library,contentSha256:hash.digest('hex'),versions};
  }catch(error){library.close();throw error;}finally{source.close();}
}

export function matchesReplayReference(selection:ScriptureSelection|null|undefined,expected:ReplayReference[]){
  return !!selection&&expected.some(ref=>selection.book===ref.book&&selection.chapter===ref.chapter&&(
    ref.accept==='within-passage'
      ?selection.verse>=ref.verse&&(selection.endVerse??selection.verse)<=(ref.endVerse??ref.verse)
      :selection.verse===ref.verse&&(selection.endVerse??selection.verse)===(ref.endVerse??ref.verse)
  ));
}
const ratio=(n:number,d:number)=>d?n/d:null;
const percentile=(values:number[],p:number)=>values.length?[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]:null;
export function summarizeReplayTimings(values:number[]){
  return {p50:percentile(values,.5),p95:percentile(values,.95),max:values.length?values.reduce((largest,value)=>Math.max(largest,value),-Infinity):null};
}

/** The supplied library must be in memory. Each case has a fresh session and
 * channel; adjacent turns within a case use the production continuation code.
 * Confidence and clock values are synthetic, not evidence from recorded audio. */
export function replayTranscripts(library:WorshipLibrary,fixture:TranscriptReplayFixture,options:ReplayOptions){
  if((library.db.pragma('database_list') as {name:string;file:string}[]).some(row=>row.name==='main'&&row.file))throw new Error('Transcript replay requires an in-memory library; real station channels must never be mutated.');
  if(!library.versions().some(version=>version.id===options.version&&version.installed))throw new Error(`Selected edition ${options.version} is not installed in the snapshot.`);
  const selection=(ref:ReplayReference):ScriptureSelection=>({kind:'scripture',versionId:options.version,book:ref.book,chapter:ref.chapter,verse:ref.verse,...(ref.endVerse?{endVerse:ref.endVerse}:{})});
  // Fail before replay if a label cannot be evaluated against the selected text.
  for(const item of fixture.cases)for(const ref of [...item.expected,...item.turns.flatMap(turn=>turn.expected??[]),...(item.initialLive?[item.initialLive]:[])]){
    for(let verse=ref.verse;verse<=(ref.endVerse??ref.verse);verse++)library.cue({...selection(ref),verse,endVerse:undefined});
  }
  const durations:number[]=[],cpuDurations:number[]=[];
  const rows=fixture.cases.map((item,index)=>{
    const channel=`transcript-replay-${index}`;
    // Even repeated invocations with the same memory library cannot reuse cues.
    library.db.prepare('DELETE FROM worship_workspaces WHERE channelId=?').run(channel);
    library.command(channel,0,{type:'version',versionId:options.version});
    if(item.initialLive)library.command(channel,library.workspace(channel).revision,{type:'take',selection:selection(item.initialLive)});
    let now=100000,finalizedTurn=-1,lastTurn=-1;
    const sessions=new ListeningSessions(library,()=>{},()=>now);
    const session=sessions.start(channel,'transcript-replay',{provider:'assemblyai',mode:options.mode,language:'en',commands:false,followReading:options.followReading});
    const gate=new StreamingEvidenceGate(),quotes=new StreamingQuoteContext(library);
    const turns=item.turns.map((turn,sequence)=>{
      const atMs=turn.atMs??sequence*1000;now=100000+atMs;
      const order=turn.turn??sequence;
      const expected=turn.expected??item.expected,automaticAllowed=turn.automaticAllowed??item.automaticAllowed;
      const started=performance.now(),cpuStarted=process.cpuUsage();
      const ignored=order<lastTurn||!turn.final&&order<=finalizedTurn;
      if(ignored)return {index:sequence,text:turn.text,source:turn.source,atMs,final:turn.final,confidence:turn.confidence,expected,automaticAllowed,scored:turn.score,ignored:true,candidate:null,automaticAction:null,correct:false,incorrectCandidate:false,falsePublication:false,reason:'Obsolete synthetic provider update ignored.',decision:'ignored',matchingMs:0,matchingCpuMs:0};
      lastTurn=order;
      const final=turn.final&&order>finalizedTurn;if(turn.final)finalizedTurn=Math.max(finalizedTurn,order);
      // Match the cloud bridge gates. All words in this synthetic turn share
      // the supplied confidence; no provider or speech recognizer is contacted.
      const trusted=final&&turn.confidence>=.7;
      const clear=(!turn.final||final)&&!!turn.text.trim()&&turn.confidence>=.85;
      const workspace=library.workspace(channel);
      const raw=sessions.accept(channel,session.id,'transcript-replay',sequence,'scripture',turn.text,0,workspace.revision,cloudRecognition,trusted,final,{turn:order,final,trusted,clear});
      const result=quotes.apply(gate.apply(raw,turn.final,order,atMs),final,atMs,workspace.versionId);
      const matchingMs=performance.now()-started,cpu=process.cpuUsage(cpuStarted),matchingCpuMs=(cpu.user+cpu.system)/1000;
      durations.push(matchingMs);cpuDurations.push(matchingCpuMs);
      const candidate=result.candidate?.selection.kind==='scripture'?result.candidate.selection:null;
      const automaticAction=result.switched&&result.workspace.live?.selection.kind==='scripture'?result.workspace.live.selection:null;
      const correct=matchesReplayReference(candidate,expected);
      return {index:sequence,text:turn.text,source:turn.source,atMs,final:turn.final,confidence:turn.confidence,expected,automaticAllowed,scored:turn.score,ignored:false,candidate,candidateReference:result.candidate?.reference??null,automaticAction,correct,incorrectCandidate:!!candidate&&!correct,falsePublication:!!automaticAction&&(!automaticAllowed||!matchesReplayReference(automaticAction,expected)),reason:result.reason,decision:result.decision,match:result.match,score:result.score,matchingMs,matchingCpuMs};
    });
    sessions.stop(channel);
    const scored=turns.filter(turn=>turn.scored),positive=scored.some(turn=>turn.expected.length>0);
    return {id:item.id,category:item.category,notes:item.notes,expected:item.expected,positive,correctSuggestion:scored.some(turn=>turn.correct),incorrectSuggestion:scored.some(turn=>turn.incorrectCandidate),falsePublication:turns.some(turn=>turn.falsePublication),turns};
  });
  const positive=rows.filter(row=>row.positive),negative=rows.filter(row=>!row.positive),scored=rows.flatMap(row=>row.turns.filter(turn=>turn.scored&&!turn.ignored)),publications=rows.flatMap(row=>row.turns).filter(turn=>turn.automaticAction);
  return {options,labelStatus:fixture.labelStatus,timing:fixture.timing,summary:{
    cases:rows.length,positiveCases:positive.length,negativeOrAmbiguousCases:negative.length,
    positiveCasesWithCorrectSuggestion:positive.filter(row=>row.correctSuggestion).length,
    positiveRecall:ratio(positive.filter(row=>row.correctSuggestion).length,positive.length),
    negativeCasesWithFalseSuggestion:negative.filter(row=>row.incorrectSuggestion).length,
    negativeFalsePositiveRate:ratio(negative.filter(row=>row.incorrectSuggestion).length,negative.length),
    incorrectCandidateEvents:scored.filter(turn=>turn.incorrectCandidate).length,
    candidatePrecision:ratio(scored.filter(turn=>turn.correct).length,scored.filter(turn=>turn.candidate).length),
    automaticPublications:publications.length,falseAutomaticPublications:publications.filter(turn=>turn.falsePublication).length,
    wrongPassagePublications:publications.filter(turn=>!matchesReplayReference(turn.automaticAction,turn.expected)).length,
    policyDisallowedCorrectPublications:publications.filter(turn=>!turn.automaticAllowed&&matchesReplayReference(turn.automaticAction,turn.expected)).length,
    matchingMs:{...summarizeReplayTimings(durations),firstTurn:durations[0]??null},matchingCpuMs:{...summarizeReplayTimings(cpuDurations),firstTurn:cpuDurations[0]??null},
  },rows};
}

/** Reuse one canonical snapshot, resetting channels/sessions on every pass.
 * The first pass is not an OS-cold measurement: import has already touched the
 * database. Keep it separate from warmed iterations instead of averaging away
 * startup costs or counting repeated accuracy observations as independent data. */
export function repeatTranscriptReplay(library:WorshipLibrary,fixture:TranscriptReplayFixture,options:ReplayOptions,count=1){
  if(!Number.isInteger(count)||count<1||count>20)throw new Error('Repeat count must be a whole number from 1 to 20.');
  const first=replayTranscripts(library,fixture,options);
  if(count===1)return {...first,benchmark:undefined};
  const signature=(result:ReturnType<typeof replayTranscripts>)=>JSON.stringify(result.rows.map(row=>({id:row.id,correctSuggestion:row.correctSuggestion,incorrectSuggestion:row.incorrectSuggestion,falsePublication:row.falsePublication,turns:row.turns.map(turn=>({candidate:turn.candidate,automaticAction:turn.automaticAction,decision:turn.decision,reason:turn.reason,correct:turn.correct,incorrectCandidate:turn.incorrectCandidate,falsePublication:turn.falsePublication}))})));
  const firstSignature=signature(first);
  const runs:(ReturnType<typeof replayTranscripts>&{index:number;phase:'first'|'warm'})[]=[{index:1,phase:'first',...first}];
  for(let index=2;index<=count;index++)runs.push({index,phase:'warm',...replayTranscripts(library,fixture,options)});
  const warmTurns=runs.slice(1).flatMap(run=>run.rows.flatMap(row=>row.turns.filter(turn=>!turn.ignored)));
  const wall=warmTurns.map(turn=>turn.matchingMs),cpu=warmTurns.map(turn=>turn.matchingCpuMs);
  return {...first,benchmark:{
    scope:'One imported in-memory library. First replay separate from subsequent warm replays; fixed case order, fresh sessions per case/run. Not cold OS caches, independent accuracy samples, live latency, or isolated host-load measurement.',
    iterations:count,warmIterations:count-1,outcomesConsistent:runs.every(run=>signature(run)===firstSignature),
    firstSummary:first.summary,
    warmAggregate:{measuredTurns:warmTurns.length,matchingMs:summarizeReplayTimings(wall),matchingCpuMs:summarizeReplayTimings(cpu)},
    runs,
  }};
}
