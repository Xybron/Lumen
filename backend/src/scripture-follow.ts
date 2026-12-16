import { normalizeReference, analyzeSpokenReferences } from './scripture-reference.js';
import type { WorshipLibrary } from './worship-library.js';
import type { ScriptureSelection, WorshipWorkspace } from '../../shared/worship.js';

export interface FollowEvidence { turn:number; final:boolean; trusted:boolean; clear:boolean }
interface FollowAction { kind:'command'|'reading'; selection?:ScriptureSelection; reason:string; unavailable?:boolean; direction?:1|-1 }
const words=(text:string)=>text.toLowerCase().replace(/[’']/g,'').match(/[\p{L}\p{N}]+/gu)??[];
const key=(selection:ScriptureSelection)=>JSON.stringify([selection.versionId,selection.book,selection.chapter,selection.verse,selection.endVerse??selection.verse]);
const clean=(text:string)=>normalizeReference(text).replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim();

// Strip only conversational wrappers around a complete instruction. Keeping
// the grammar anchored excludes quoted, conditional and explanatory mentions.
function instruction(text:string) {
  return clean(text).replace(/\b(verse|chapter) number /g,'$1 ')
    .replace(/^(?:now|okay|ok|alright|well) /,'')
    .replace(/^(?:(?:can|could|would) (?:you|we) (?:please )?|please )/,'')
    .replace(/^(?:let s|let us|lets) (?:please )?/,'')
    .replace(/(?: (?:please|now|you know|go ahead|continue reading|read on)){1,2}$/,'');
}
const movement='(?:(?:go|move|turn|jump) (?:(?:back|over|on) )?to |take (?:us|me) to |look at )';
const relativeChapterDirection=new RegExp(`^(?:${movement})?(?:the )?(next|previous) chapter$`);
const numberedDirection=new RegExp(`^(?:${movement}|give me |put up |no |sorry |rather |actually |i mean |make that )?(verse|chapter) (\\d+)(?: verse (\\d+))?$`);
function passageDirection(value:string,base:ScriptureSelection):ScriptureSelection|null {
  const normalized=instruction(value),relative=relativeChapterDirection.exec(normalized);
  // Chapter directions stay in this book and edition, even at book boundaries.
  // The normal cue validation rejects unavailable chapters without skipping ahead.
  if(relative)return {kind:'scripture',versionId:base.versionId,book:base.book,chapter:base.chapter+(relative[1]==='next'?1:-1),verse:1};
  const match=numberedDirection.exec(normalized);
  if(!match||match[1]==='verse'&&match[3])return null;
  return {kind:'scripture',versionId:base.versionId,book:base.book,chapter:match[1]==='chapter'?Number(match[2]):base.chapter,verse:match[1]==='verse'?Number(match[2]):Number(match[3]??1)};
}
const nextDirection=/^(?:(?:go|move|turn|jump) (?:(?:over|on) )?to |take (?:us|me) to )?(?:the )?next(?: verse)?$/;
const passagePronoun='(?:this|that|it)(?: verse| passage)?';
const versionDirection=new RegExp(`^(?:(?:give|show) (?:me|us)(?: ${passagePronoun} in)?|(?:read|have)(?: ${passagePronoun})? in|(?:switch|change)(?: ${passagePronoun})? to|put ${passagePronoun} in) (?:the )?(.+?)(?: (?:version|translation))?$`);
const versionAlias=(text:string)=>clean(text).replace(/^the /,'');

// Punctuation alone does not make quoted/reported instructions executable.
// Apply this only when extracting a separate command from surrounding prose;
// ordinary negative wording in the verse ("shall not be afraid") is harmless.
function contextualDirection(clauses:string[],index:number) {
  if(/^["'“‘]|["'”’]$/.test(clauses[index]))return false;
  const surrounding=clauses.filter((_,i)=>i!==index);
  if(surrounding.some(clause=>/^(?:no|not now|not yet|do not|don t|dont|wait|stop)$/.test(clean(clause))))return false;
  const context=clean(surrounding.join(' '));
  return !/\b(?:if|unless|suppose|imagine|example|hypothetical|later|tomorrow|afterwards)\b|\b(?:i|you|he|she|we|they|someone|the speaker|the preacher) (?:said|says|say|asked|asks|told|tells|will say|will ask)\b|\b(?:do not|don t|dont|must not|should not|never) (?:follow|say|read|go|move|turn|show|display|advance)\b|\bafter (?:the|our) (?:prayer|service|reading|sermon)\b/.test(context);
}

/** Bounded, channel-local reading state. No extra model request or audio stream. */
export class ScriptureFollow {
  private revision=-1;
  private expected:string[]=[];
  private progress=0;
  private matched=0;
  private turn=-1;
  private consumed=0;
  private completedFinal=-1;
  private lastReadingAt=0;
  private completion='';
  private completionAt=0;
  private lastAdvanceAt=-Infinity;
  private advancedTo='';
  private versionAliases:Map<string,string>|undefined;
  constructor(private library:WorshipLibrary) {}
  reset(){this.revision=-1;this.progress=0;this.matched=0;this.expected=[];this.completion='';}
  private next(selection:ScriptureSelection,direction:1|-1):ScriptureSelection|undefined {
    const operator=direction===1?'>':'<',order=direction===1?'ASC':'DESC';
    const row=this.library.db.prepare(`SELECT book,chapter,verse,endVerse FROM verses WHERE versionId=? AND (book,chapter,verse) ${operator} (?,?,?) ORDER BY book ${order},chapter ${order},verse ${order} LIMIT 1`).get(selection.versionId,selection.book,selection.chapter,direction===1?selection.endVerse??selection.verse:selection.verse) as {book:number;chapter:number;verse:number;endVerse:number|null}|undefined;
    if(!row)return;
    return {kind:'scripture',versionId:selection.versionId,book:row.book,chapter:row.chapter,verse:row.verse,...(row.endVerse?{endVerse:row.endVerse}:{})};
  }
  private versions(){
    if(!this.versionAliases){
      this.versionAliases=new Map();
      for(const version of this.library.versions().filter(v=>v.installed)){
        for(const alias of [version.id,version.name,version.name.replace(/\s+(version|translation)$/i,''),version.id.split('').join(' ')])this.versionAliases.set(versionAlias(alias),version.id);
      }
    }
    return this.versionAliases;
  }
  private direction(text:string,current:ScriptureSelection):FollowAction|null {
    // Only a self-contained direction, or a trailing explicit correction. Do
    // not turn mentions such as “next Sunday” or “verse seven teaches us” into
    // controls. Full book references remain the existing matcher's job.
    let value=instruction(text),base=current;
    const correction=/\b(?:no|sorry|rather|actually|i mean|make that)\s+(?:verse|chapter)\s+\d+(?:\s+(?:verse)\s+\d+)?(?:\s+please)?$/.exec(value);
    if(correction){
      const preceding=value.slice(0,correction.index).trim();
      if(preceding){
        const evidence=analyzeSpokenReferences(preceding);
        const ref=evidence.references.at(-1);
        if(ref?.chapter&&!evidence.invalid&&!evidence.negated)base={...current,book:ref.book,chapter:ref.chapter,verse:ref.verse??1,endVerse:undefined};
        else {
          const precedingDirection=passageDirection(preceding,current);
          if(!precedingDirection)return null;
          base=precedingDirection;
        }
      }
      value=correction[0];
    }else{
      // A direction may follow a completed sentence of reading.
      // Speech providers can punctuate acronyms as N.I.V. or N. I. V.; those
      // periods are part of a version name, not separate spoken sentences.
      const clauses=text.replace(/\b(?:[a-z]\.\s*){2,}/gi,acronym=>acronym.replace(/\./g,' ')).split(/[.!?;]+/).map(s=>s.trim()).filter(Boolean);
      if(clauses.length>1){
        const references=analyzeSpokenReferences(text);
        // Named references keep the established reference/conflict parser in
        // charge; a relative direction cannot steal their book or chapter.
        if(!references.references.length&&!references.invalid&&!references.negated){
          if(contextualDirection(clauses,clauses.length-1))value=instruction(clauses.at(-1)!);
          // A provider can finalize the preceding reading, a complete numbered
          // direction, and the next reading in one turn. Extract only anchored
          // sentence-level directions, never a "verse six teaches us" mention.
          if(clauses.length<=16&&words(text).length<=96){
            const directions=clauses.flatMap((clause,index)=>{
              const normalized=instruction(clause);
              if(!contextualDirection(clauses,index)||/^(?:no|sorry|rather|actually|i mean|make that)\b/.test(normalized))return [];
              const target=passageDirection(normalized,base);
              return target?[target]:[];
            });
            const distinct=new Map(directions.map(target=>[key(target),target]));
            if(distinct.size>1)return {kind:'command',reason:'Different passage directions were heard. Waiting for one clear instruction.'};
            if(distinct.size===1)return {kind:'command',selection:[...distinct.values()][0],reason:'Spoken passage direction.'};
          }
        }
      }
    }
    if(nextDirection.test(value)||/^(?:(?:go|move|turn) back(?: one verse)?|previous verse|back one verse)$/.test(value)){
      const next=this.next(base,value.includes('back')||value.includes('previous')?-1:1);
      return {kind:'command',selection:next,direction:value.includes('back')||value.includes('previous')?-1:1,unavailable:!next,reason:next?'Spoken verse direction.':'You have reached the end of the installed text.'};
    }
    const numbered=passageDirection(value,base);
    if(numbered)return {kind:'command',selection:numbered,reason:'Spoken passage direction.'};
    const version=versionDirection.exec(value);
    if(version){
      const versionId=this.versions().get(versionAlias(version[1]));
      return {kind:'command',...(versionId?{selection:{...base,versionId}}:{}),unavailable:!versionId,reason:versionId?'Spoken translation change.':'That translation is not installed or its name was not recognised.'};
    }
    return null;
  }
  evaluate(text:string,workspace:WorshipWorkspace,evidence:FollowEvidence,now:number):FollowAction|null {
    const selection=workspace.live?.selection;
    if(selection?.kind!=='scripture'||workspace.blanked){this.reset();return null;}
    if(evidence.turn<this.turn||evidence.turn<=this.completedFinal)return {kind:'reading',reason:'Repeated speech update ignored.'};
    if(evidence.turn!==this.turn){this.turn=evidence.turn;this.consumed=0;this.completion='';}
    if(workspace.revision!==this.revision){
      this.reset();this.revision=workspace.revision;
      this.expected=words(this.library.passage(selection).map(v=>v.text).join(' '));
    }
    const tokens=words(text),fresh=tokens.slice(this.consumed);
    if(evidence.final)this.completedFinal=evidence.turn;
    if(!fresh.length&&this.consumed)return {kind:'reading',reason:'Following the next verse.'};
    const command=this.direction(this.consumed?fresh.join(' '):text,selection);
    if(command){
      this.completion='';
      if(!evidence.final||!evidence.trusted)return {kind:'command',reason:'Confirming the spoken direction.'};
      this.consumed=tokens.length;this.progress=0;this.matched=0;
      if(command.direction===1&&this.advancedTo===key(selection)&&now-this.lastAdvanceAt<1500)return {kind:'reading',reason:'Already followed to this verse.'};
      this.lastAdvanceAt=-Infinity;
      if(command.selection){try{command.selection=this.library.cue(command.selection).selection as ScriptureSelection;}catch{return {kind:'command',unavailable:true,reason:'That passage is unavailable in this translation.'};}}
      return command;
    }
    if(!evidence.clear&&!evidence.trusted){this.completion='';return null;}
    if(now-this.lastReadingAt>20000){this.progress=0;this.matched=0;}
    const expected=this.expected,n=expected.length;
    let at=this.progress,hits=0,first=-1,lastSpeech=-1,tail=0;
    // Match in order, allowing at most two omitted/misheard words at a time.
    // Coverage is counted across finalized turns, never across revisions of
    // the same interim transcript.
    for(let i=0;i<fresh.length;i++){
      let found=-1;
      for(let j=at;j<Math.min(n,at+3);j++)if(expected[j]===fresh[i]){found=j;break;}
      if(found<0){tail=0;continue;}
      if(first<0)first=found;
      tail=found===at&&i===lastSpeech+1?tail+1:1;
      at=found+1;lastSpeech=i;hits++;
      if(at===n)break;
    }
    const follows=hits>=Math.min(3,n)&&hits/Math.max(1,lastSpeech+1)>=.65&&(this.progress>0||first<=2);
    if(!follows){this.completion='';return null;}
    const complete=at===n&&this.matched+hits>=Math.ceil(n*.85)&&tail>=Math.min(4,n)&&(n>=8||evidence.final&&this.matched+hits===n);
    if(complete){
      const completion=key(selection)+':'+evidence.turn;
      if(completion!==this.completion){this.completion=completion;this.completionAt=now;}
      // Stable live words can finish a long verse without waiting for the
      // preacher to pause. Short verses and directions require final speech.
      if(evidence.trusted||n>=8&&evidence.clear&&now-this.completionAt>=200){
        this.consumed+=lastSpeech+1;this.progress=0;this.matched=0;this.completion='';this.lastReadingAt=now;
        const next=this.next(selection,1);
        if(next){this.lastAdvanceAt=now;this.advancedTo=key(next);}
        return {kind:'reading',selection:next,unavailable:!next,reason:next?'Verse finished. Following the next verse.':'Reading complete. End of the installed text.'};
      }
    }else this.completion='';
    if(evidence.final&&evidence.trusted){this.progress=at;this.matched+=hits;this.lastReadingAt=now;}
    return {kind:'reading',reason:'Following the displayed passage.'};
  }
}
