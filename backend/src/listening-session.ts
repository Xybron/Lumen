import { ScriptureFollow, type FollowEvidence } from './scripture-follow.js';
import { randomUUID } from 'node:crypto';
import { ProductionError } from './production-store.js';
import { suggestSharedLyrics } from './shared-lyrics.js';
import { BOOK_NAMES,analyzeSpokenReferences,continueSpokenReference,isSpokenChapterRequest,type ParsedReference } from './scripture-reference.js';
import type { WorshipLibrary } from './worship-library.js';
import type { CueSelection, ListeningSession, ListeningResult, ListeningRecognition, WorshipWorkspace } from '../../shared/worship.js';

interface PendingReference { reference:ParsedReference; at:number; sequence:number; revision:number; versionId:string }
interface RecentChapter { book:number; chapter:number; at:number; versionId:string }
interface Lease extends ListeningSession { follower:ScriptureFollow; userId:string; lastSequence:number; candidateKey:string; hits:number; lastTakeAt:number; lastVoiceAt:number; pendingReference?:PendingReference; recentChapter?:RecentChapter }
function selectionKey(selection:CueSelection){
  return selection.kind==='scripture'?JSON.stringify([selection.kind,selection.versionId,selection.book,selection.chapter,selection.verse,selection.endVerse??selection.verse]):JSON.stringify([selection.kind,selection.songId,selection.sectionId]);
}
export class ListeningSessions {
  private leases=new Map<string,Lease>();
  constructor(private library:WorshipLibrary, private changed:(state:WorshipWorkspace)=>void, private now:()=>number=()=>Date.now()) {}
  start(channelId:string,userId:string,options:{mode:'assisted'|'automatic';language:string;commands:boolean;provider?:'local'|'assemblyai';followReading?:boolean}) {
    const existing=this.leases.get(channelId);
    if (existing && existing.expiresAt>this.now()) throw new ProductionError(409,'This channel already has an active listener. Stop it before starting another.');
    const lease:Lease={...options,follower:new ScriptureFollow(this.library),id:randomUUID(),channelId,userId,expiresAt:this.now()+45000,lastSequence:-1,candidateKey:'',hits:0,lastTakeAt:-Infinity,lastVoiceAt:-Infinity};
    this.leases.set(channelId,lease); return this.public(lease);
  }
  private public(lease:Lease):ListeningSession { const {id,channelId,mode,language,commands,expiresAt,followReading}=lease;return {id,channelId,mode,language,commands,expiresAt,...(followReading?{followReading:true}:{}),...(lease.provider?{provider:lease.provider}:{})}; }
  check(channelId:string,id:string,userId:string) {
    const lease=this.leases.get(channelId);
    if (!lease || lease.id!==id || lease.userId!==userId || lease.expiresAt<=this.now()) throw new ProductionError(409,'Listening stopped or expired. Start listening again when ready.');
    return lease;
  }
  renew(channelId:string,id:string,userId:string) {const lease=this.check(channelId,id,userId);lease.expiresAt=this.now()+45000;return this.public(lease);}
  setMode(channelId:string,id:string,userId:string,mode:'assisted'|'automatic') {
    const lease=this.check(channelId,id,userId);
    if(lease.mode!==mode){lease.mode=mode;lease.hits=0;lease.candidateKey='';}
    return this.public(lease);
  }
  setFollowReading(channelId:string,id:string,userId:string,enabled:boolean) {
    const lease=this.check(channelId,id,userId);
    if(!!lease.followReading!==enabled){
      lease.followReading=enabled;
      // Resume from new speech, never from reading progress accumulated before
      // the operator turned following off. Keep the lease and publication mode.
      lease.follower=new ScriptureFollow(this.library);
      lease.pendingReference=undefined;
      lease.recentChapter=undefined;
    }
    return this.public(lease);
  }
  disarm(channelId:string){const lease=this.leases.get(channelId);if(lease){lease.mode='assisted';lease.commands=false;lease.follower.reset();lease.pendingReference=undefined;}}
  stop(channelId:string) {this.leases.delete(channelId);}
  stopOwned(channelId:string,userId:string) {
    if(this.leases.get(channelId)?.userId!==userId)return false;
    this.leases.delete(channelId);return true;
  }
  hasActive() {
    const now=this.now();
    for(const [id,lease] of this.leases)if(lease.expiresAt<=now)this.leases.delete(id);
    return this.leases.size>0;
  }
  private attachScriptureSuggestions(lease:Lease,workspace:WorshipWorkspace,text:string,result:ListeningResult,preserveContext:boolean):ListeningResult {
    const trimmed=text.trim();
    if(!trimmed||result.decision==='stale'||result.recognition?.status==='no-speech')return result;
    const now=this.now();
    const activeRecent=lease.recentChapter&&lease.recentChapter.versionId===workspace.versionId&&now-lease.recentChapter.at<=90000
      ? {book:lease.recentChapter.book,chapter:lease.recentChapter.chapter}
      : null;
    const liveSel=workspace.live?.selection.kind==='scripture'&&workspace.live.selection.versionId===workspace.versionId
      ? workspace.live.selection
      : null;
    const primarySel=result.candidate?.selection.kind==='scripture'&&result.candidate.selection.versionId===workspace.versionId
      ? result.candidate.selection
      : null;
    try {
      const suggestions=this.library.suggestScriptures(workspace.versionId,trimmed,{
        primary:primarySel,
        primaryKind:result.match==='reference'?'reference':'quote',
        primaryScore:result.score,
        live:liveSel,
        recentChapter:activeRecent,
        limit:3,
      });
      if(suggestions.length)result.suggestions=suggestions;
      if(!preserveContext){
        const anchor=primarySel
          ??(suggestions[0]&&suggestions[0].score>=0.85&&suggestions[0].cue.selection.kind==='scripture'?suggestions[0].cue.selection:null);
        if(anchor){
          lease.recentChapter={book:anchor.book,chapter:anchor.chapter,at:now,versionId:workspace.versionId};
        }else{
          const refs=analyzeSpokenReferences(trimmed);
          const lastCh=!refs.negated?refs.references.filter(r=>r.chapter!==undefined).at(-1):undefined;
          if(lastCh?.chapter!==undefined){
            lease.recentChapter={book:lastCh.book,chapter:lastCh.chapter,at:now,versionId:workspace.versionId};
          }
        }
      }
    } catch { /* Review-only suggestions must never interrupt core listening. */ }
    return result;
  }
  accept(channelId:string,id:string,userId:string,sequence:number,kind:'scripture'|'lyrics',text:string,elapsedMs:number,baseRevision:number,recognition?:ListeningRecognition,streamFinal=false,streamBoundary=streamFinal,streamEvidence?:FollowEvidence):ListeningResult {
    const lease=this.check(channelId,id,userId), workspace=this.library.workspace(channelId);
    if (sequence<=lease.lastSequence) throw new ProductionError(409,'Old listening window ignored.');
    lease.lastSequence=sequence;lease.expiresAt=this.now()+45000;
    // A cloud interim revises the next turn; it must not consume the preceding
    // finalized chapter. Every new final consumes it, including rejected speech.
    const preserveContext=lease.provider==='assemblyai'&&!streamBoundary&&!streamFinal;
    const finish=(res:ListeningResult)=>kind==='scripture'?this.attachScriptureSuggestions(lease,res.workspace,text,res,preserveContext):res;
    const previous=lease.pendingReference;if(!preserveContext)lease.pendingReference=undefined;
    // Final provider text can authorize matching without claiming calibrated ASR confidence.
    const speechClear=lease.provider==='assemblyai'?streamFinal:!recognition||recognition.status==='clear';
    let result:ListeningResult={transcript:text,elapsedMs,...(recognition?{recognition}:{}),candidate:null,match:'none',score:0,switched:false,decision:'listening',reason:kind==='scripture'?'Listening for a complete reference or a distinctive quotation.':'No reliable setlist match. Listening for more lyrics.',workspace};
    if (workspace.revision!==baseRevision) {lease.candidateKey='';lease.hits=0;result.decision='stale';result.reason='Channel changed while listening; stale result ignored.';return result;}
    if(recognition?.status==='no-speech'){lease.candidateKey='';lease.hits=0;result.reason=recognition.reason;return result;}
    if(kind==='scripture'&&lease.provider==='assemblyai'&&lease.followReading&&streamEvidence){
      const follow=lease.follower.evaluate(text,workspace,streamEvidence,this.now());
      if(follow){
        result.followAction=follow.kind;result.reason=follow.reason;result.match=follow.kind==='command'?'command':'phrase';
        if(follow.unavailable){result.decision='unavailable';return result;}
        if(!follow.selection)return finish(result);
        result.candidate=this.library.cue(follow.selection);result.score=1;
        if(lease.mode==='assisted'){result.decision='prepared';return finish(result);}
        if(workspace.live&&selectionKey(workspace.live.selection)===selectionKey(follow.selection)){result.decision='already-live';return finish(result);}
        result.workspace=this.library.command(channelId,workspace.revision,{type:'take',selection:follow.selection});
        result.switched=true;result.decision='sent-live';lease.lastTakeAt=this.now();lease.pendingReference=undefined;
        this.changed(result.workspace);return finish(result);
      }
    }
    const voice=/\blumen[ ,]+(next|previous|back)(?:\s+(?:verse|section|slide))?\b/i.exec(text);
    if (voice && speechClear && lease.commands && lease.mode==='automatic' && workspace.live) {
      if (this.now()-lease.lastVoiceAt<6000) {lease.candidateKey='';lease.hits=0;result.decision='cooldown';result.reason='Repeated voice command ignored while its audio window passes.';return result;}
      result.workspace=this.library.command(channelId,workspace.revision,{type:'step',direction:voice[1].toLowerCase()==='next'?1:-1});
      result.match='command';result.switched=true;result.decision='sent-live';result.reason='Armed voice command applied.';lease.lastVoiceAt=this.now();lease.candidateKey='';lease.hits=0;this.changed(result.workspace);return result;
    }
    let eligible=false;
    if (kind==='scripture') {
      // Repeating the same citation is corroboration, not a conflict. A partial
      // lead-in is superseded only by a complete citation in that same chapter.
      let evidence=analyzeSpokenReferences(text);
      const adjacent=previous&&(lease.provider==='assemblyai'?previous.sequence<sequence:previous.sequence===sequence-1);
      const contextReference=speechClear&&previous&&adjacent&&this.now()-previous.at<=12000&&previous.revision===baseRevision&&previous.versionId===workspace.versionId?previous.reference:undefined;
      // Keep only an adjacent, recent, unchanged chapter lead-in. Silence,
      // unrelated speech, skipped windows and uncertain ASR all break context.
      if(!evidence.references.length&&!evidence.invalid&&!evidence.negated&&contextReference){
        evidence=continueSpokenReference(contextReference,text)??evidence;
      }
      if(evidence.invalid||evidence.negated){lease.candidateKey='';lease.hits=0;result.decision='review';result.reason=evidence.negated?'A negated or corrected citation was heard. Waiting for a clear reference; nothing changed live.':'The citation is incomplete or invalid. Waiting for clarification; nothing changed live.';return finish(result);}
      const references=[...new Map(evidence.references.map(reference=>[JSON.stringify([reference.book,reference.chapter,reference.verse,reference.endVerse??reference.verse,reference.complete]),reference])).values()];
      const complete=references.filter(reference=>reference.complete),partials=references.filter(reference=>!reference.complete);
      const reference=complete[0]??partials[0];
      const conflicting=complete.length>1||complete.length===1&&partials.some(partial=>partial.verse!==undefined||partial.book!==reference.book||partial.chapter!==undefined&&partial.chapter!==reference.chapter)||complete.length===0&&partials.length>1;
      if(conflicting){lease.candidateKey='';lease.hits=0;result.decision='conflict';result.reason='Different references heard. Listening for a clear citation; nothing changed live.';return finish(result);}
      if (reference?.complete) {
        try {
          result.candidate=this.library.cue({kind:'scripture',versionId:workspace.versionId,book:reference.book,chapter:reference.chapter!,verse:reference.verse!,...(reference.endVerse?{endVerse:reference.endVerse}:{})});
          result.match='reference';result.score=1;eligible=true;
        } catch {result.decision='unavailable';result.reason='Reference heard, but that passage is unavailable in the selected version.';}
      } else if(reference) {
        if(speechClear&&reference.verse===undefined)lease.pendingReference={reference,at:this.now(),sequence,revision:baseRevision,versionId:workspace.versionId};
        result.suggestedQuery=`${BOOK_NAMES[reference.book-1]}${reference.chapter?' '+reference.chapter:''}`;
        result.decision='partial';
        result.reason=reference.verse!==undefined?'Reference is incomplete. Waiting for the rest of the citation or verse range.':'Partial reference heard. Chapter results are ready; waiting for a verse.';
        // Follow reading starts a clearly requested book/chapter at verse one,
        // including the first utterance of a new session with an old live cue.
        if(lease.provider==='assemblyai'&&lease.followReading&&isSpokenChapterRequest(text,reference)){
          try{
            result.candidate=this.library.cue({kind:'scripture',versionId:workspace.versionId,book:reference.book,chapter:reference.chapter!,verse:1});
            result.match='reference';result.score=1;eligible=true;
          }catch{result.decision='unavailable';result.reason='The requested chapter is unavailable in the selected version.';}
        // A chapter lead-in can be corroborated by a strong quotation in that
        // chapter, but weak incidental words cannot contradict a named passage.
        }else if(reference.verse===undefined){
          try{
            const quote=this.library.matchScriptureQuote(workspace.versionId,text);result.quoteAmbiguous=!!quote.ambiguous;
            const agrees=quote.selection?.book===reference.book&&(reference.chapter===undefined||quote.selection.chapter===reference.chapter);
            if(quote.selection&&(agrees||quote.eligible&&!quote.ambiguous)){
              result.candidate=this.library.cue(quote.selection);result.match='phrase';result.score=quote.score;
              if(agrees){eligible=quote.eligible;result.reason=quote.reason;}
              else {result.decision='conflict';result.reason='The spoken reference and quoted words point to different passages. Prepared for review; nothing changed live.';}
            }
          }catch{result.decision='unavailable';result.reason='The selected Bible version is unavailable for quotation matching.';}
        }
      } else if (text.trim()) {
        try {
          const quote=this.library.matchScriptureQuote(workspace.versionId,text);result.quoteAmbiguous=!!quote.ambiguous;
          result.reason=quote.reason;
          if(quote.selection){
            result.candidate=this.library.cue(quote.selection);result.match='phrase';result.score=quote.score;eligible=quote.eligible;result.decision='review';
            if(contextReference&&(quote.selection.book!==contextReference.book||contextReference.chapter!==undefined&&quote.selection.chapter!==contextReference.chapter)){
              eligible=false;result.decision='conflict';result.reason='The preceding chapter reference and quoted words point to different passages. Prepared for review; nothing changed live.';
            }
          }
        } catch {result.decision='unavailable';result.reason='The selected Bible version is unavailable for quotation matching.';}
      }
    } else {
      if(lease.provider==='assemblyai'){
        result={...suggestSharedLyrics(this.library,channelId,text,streamFinal),elapsedMs,...(recognition?{recognition}:{})};
        eligible=result.decision==='prepared';
      }else{
      const matches=this.library.matchLyrics(text,workspace.setlist), best=matches[0];
      if (best && best.score>=.6) {result.candidate=this.library.cue(best.selection);result.match='lyrics';result.score=best.score;eligible=best.score>=.9 && (!matches[1] || best.score-matches[1].score>=.15);}
      if (!workspace.setlist.length) result.reason='Add songs to this channel’s setlist to enable listening matches.';
      }
    }
    if (!result.candidate) {lease.candidateKey='';lease.hits=0;if(!speechClear){result.decision='review';result.reason=`${(recognition?.reason??'Waiting for finalized speech.')} ${result.reason}`;}return finish(result);}
    if(!preserveContext)lease.pendingReference=undefined;
    if(!speechClear){if(!preserveContext){lease.candidateKey='';lease.hits=0;}result.decision='review';result.reason=`${(recognition?.reason??'Waiting for finalized speech.')} Match prepared for review; nothing changed live.`;return finish(result);}
    const key=selectionKey(result.candidate.selection);
    if(lease.mode==='assisted'){result.decision='prepared';result.reason='Prepared for your review. Nothing changed on the public output.';return finish(result);}
    if(result.quoteAmbiguous)eligible=false;
    if(!eligible){lease.candidateKey='';lease.hits=0;if(result.decision!=='conflict')result.decision='review';if(kind==='lyrics')result.reason='Lyrics match is not distinct enough. Prepared for operator review.';return finish(result);}
    if(workspace.live&&!workspace.blanked&&selectionKey(workspace.live.selection)===key){lease.candidateKey='';lease.hits=0;result.decision='already-live';result.reason='This content is already live. Repeated audio will not publish it again.';return finish(result);}
    // Lyrics retain their two-window confirmation. Scripture references and
    // strong exact quotations are complete evidence in one window: requiring
    // a second full copy loses citations spoken once across rolling boundaries.
    lease.hits=key===lease.candidateKey?lease.hits+1:1;lease.candidateKey=key;
    if(kind==='lyrics'){
      if(lease.hits<2){result.decision='prepared';result.reason='Waiting for the same distinct lyric match in two consecutive audio windows.';return result;}
      if(this.now()-lease.lastTakeAt<=3000){result.decision='cooldown';result.reason='Lyrics confirmed; briefly holding to avoid rapid switching.';return result;}
    }
    result.workspace=this.library.command(channelId,workspace.revision,{type:'take',selection:result.candidate.selection});
    result.switched=true;result.decision='sent-live';result.reason=kind==='lyrics'?'Confirmed lyrics sent live.':result.match==='reference'?'Clear, valid reference sent live.':'Distinctive exact quotation matched and sent live.';lease.lastTakeAt=this.now();this.changed(result.workspace);
    return finish(result);
  }
}
