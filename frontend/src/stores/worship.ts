import { ref, reactive, watch } from 'vue';
import { defineStore } from 'pinia';
import { toast } from 'vue-sonner';
import { subscribeTopics, subscribeWs, useConnection } from '@/lib/ws';
import { worshipRequest } from '@/lib/worship/api';
import { STREAMING_BACKLOG_LIMIT_BYTES,captureListening,captureStreaming,listeningInputError,type ListeningInputInfo,type SwitchListeningInput,type ListeningProcessing } from '@/lib/worship/audio';
import { useConnectivityStore } from './connectivity';
import { useIdentityStore } from './identity';
import { usePresenceStore } from './presence';
import { useSharedListeningStore } from './shared-listening';
import type { BibleVersion, WorshipWorkspace, WorshipCommand, CueSelection, LiveCue, ListeningStatus, ListeningSession, ListeningResult, ListeningSuggestion, ScripturePin, ScriptureSelection } from '../../../shared/worship';

interface ListeningView { session:ListeningSession|null; starting:boolean; busy:boolean; level:number; peak:number; clipping:boolean; inputInfo:ListeningInputInfo|null; result:ListeningResult|null; error:string }
interface ListeningControls { provider:'local'|'assemblyai'; providerSelected?:boolean; mode:'assisted'|'automatic'; commands:boolean; followReading:boolean }
export const useWorshipStore=defineStore('worship',()=>{
  const connectivity=useConnectivityStore();
  const scripturePins=ref<ScripturePin[]>([]),pinsBusy=ref(false);
  let pinsRequest=0;
  async function refreshPins(){if(pinsBusy.value)return;const request=++pinsRequest;const pins=await worshipRequest<ScripturePin[]>('/scripture-pins');if(request===pinsRequest)scripturePins.value=pins;}
  async function savePin(selection:ScriptureSelection,id?:string){
    if(pinsBusy.value)return;
    pinsBusy.value=true;const request=++pinsRequest;
    try{const pins=await worshipRequest<ScripturePin[]>(id?`/scripture-pins/${id}`:'/scripture-pins',{method:id?'DELETE':'POST',...(id?{}:{body:JSON.stringify(selection)})});if(request===pinsRequest)scripturePins.value=pins;}
    finally{pinsBusy.value=false;}
  }
  const workspaces=reactive<Record<string,WorshipWorkspace>>({}),drafts=reactive<Record<string,LiveCue|null>>({});
  const versions=ref<BibleVersion[]>([]),aiStatus=ref<ListeningStatus|null>(null),saving=reactive<Record<string,boolean>>({}),preparing=reactive<Record<string,boolean>>({});
  const listening=reactive<Record<string,ListeningView>>({});
  // Channel panels unmount when entering Studio. Keep their controls beside
  // the capture/session, in memory only: a reload must not restore auto mode.
  const listeningControls=reactive<Record<string,ListeningControls>>({});
  function listeningControlsFor(id:string){
    if(!listeningControls[id])listeningControls[id]={provider:'local',mode:'assisted',commands:false,followReading:true};
    return listeningControls[id];
  }
  const cloudSockets=new Map<string,WebSocket>();
  const cloudDraining=new Set<string>(),producerReleases=new Map<string,()=>void>();
  const shared=useSharedListeningStore(),sharedFrames=new Map<string,string>();
  const sharedResults=reactive<Record<string,ListeningResult|null>>({}),sharedErrors=reactive<Record<string,string>>({});
  // Retain the last Scripture independently of the live transcript. Turn IDs
  // distinguish a correction of that utterance from subsequent ordinary speech.
  const scriptureSuggestions=reactive<Record<string,ListeningResult|null>>({});
  const scriptureTopMatches=reactive<Record<string,{turn:number;transcript:string;items:ListeningSuggestion[];receivedAt:number}|null>>({});
  const suggestionTurns=new Map<string,number>(),latestTurns=new Map<string,number>(),dismissedTurns=new Map<string,number>(),dismissedTopTurns=new Map<string,number>();
  // The Prepared passage an operator found by typing, per channel. A newly heard
  // passage is offered beside it, and never takes its place just before Send live.
  const heldDrafts=reactive(new Map<string,string>());
  const holdsPrepared=(id:string)=>heldDrafts.has(id);
  function releasePrepared(id:string){heldDrafts.delete(id);}
  function clearSuggestion(id:string){
    if(scriptureSuggestions[id]?.candidate===drafts[id])drafts[id]=null;
    scriptureSuggestions[id]=null;suggestionTurns.delete(id);
  }
  function clearTopMatches(id:string){scriptureTopMatches[id]=null;}
  function dismissSuggestion(id:string){
    sharedDraftRevisions.set(id,(sharedDraftRevisions.get(id)??0)+1);
    dismissedTurns.set(id,latestTurns.get(id)??-1);clearSuggestion(id);
  }
  function dismissTopMatches(id:string){
    dismissedTopTurns.set(id,latestTurns.get(id)??scriptureTopMatches[id]?.turn??-1);
    clearTopMatches(id);
  }
  function recordTopMatches(id:string,result:ListeningResult|null,turn?:number){
    if(!result||['stale','unavailable'].includes(result.decision)||result.recognition?.status==='no-speech')return;
    const versionId=workspaces[id]?.versionId;
    const valid=(result.suggestions??[]).filter(item=>item.cue.selection.kind==='scripture'&&(!versionId||item.cue.selection.versionId===versionId)).slice(0,3);
    if(valid.length){
      if(turn!==undefined&&turn<=(dismissedTopTurns.get(id)??-1))return;
      scriptureTopMatches[id]={turn:turn??-1,transcript:result.transcript,items:valid,receivedAt:Date.now()};
    }else if(turn!==undefined&&scriptureTopMatches[id]?.turn===turn){
      // Same utterance revised in streaming without a scripture match: retract cleanly.
      clearTopMatches(id);
    }
  }
  // One request per target at a time. A new turn replaces pending work instead
  // of accumulating requests during a long service or starving on a debounce.
  const sharedDraftRevisions=new Map<string,number>();
  const sharedRequests=new Map<string,AbortController>(),sharedPending=new Map<string,{sessionId:string;frame:string;draftRevision:number}>();
  function followShared(_id:string,_kind:'scripture'|'lyrics'='scripture'){shared.connect();applyShared();}
  function acceptSharedResult(id:string,result:ListeningResult|null,updateDraft=true,turn?:number){
    if(turn!==undefined&&turn<(latestTurns.get(id)??-1))return;
    if(turn!==undefined)latestTurns.set(id,turn);
    sharedResults[id]=result;sharedErrors[id]='';
    if(result?.workspace&&result.workspace.revision>=(workspaces[id]?.revision??-1))workspaces[id]=result.workspace;
    recordTopMatches(id,result,turn);
    const candidate=result?.candidate;
    const eligible=candidate?.selection.kind==='scripture'
      &&candidate.selection.versionId===workspaces[id]?.versionId
      &&!['stale','conflict','unavailable'].includes(result!.decision);
    if(updateDraft&&!preparing[id]&&(turn===undefined||turn>(dismissedTurns.get(id)??-1))){
      if(eligible){
        scriptureSuggestions[id]=result;if(!drafts[id]||!heldDrafts.has(id))drafts[id]=candidate!;
        if(turn!==undefined)suggestionTurns.set(id,turn);
      }else if(turn!==undefined&&turn===suggestionTurns.get(id)){
        // A revised match in the same utterance may retract its own preview.
        clearSuggestion(id);
      }
    }
  }
  async function requestSharedResult(id:string){
    if(sharedRequests.has(id))return;
    const pending=sharedPending.get(id);if(!pending)return;
    sharedPending.delete(id);
    const abort=new AbortController();sharedRequests.set(id,abort);
    try{
      const value=await worshipRequest<{sessionId:string;turn:number;result:ListeningResult|null}>(`/channels/${id}/listening/shared-result?session=${encodeURIComponent(pending.sessionId)}`,{signal:abort.signal});
      if(!abort.signal.aborted&&shared.session?.id===pending.sessionId&&shared.isLinked(id)&&sharedRequests.get(id)===abort)acceptSharedResult(id,value.result,(sharedDraftRevisions.get(id)??0)===pending.draftRevision,value.turn);
    }catch(cause){if(!abort.signal.aborted&&shared.session?.id===pending.sessionId&&shared.isLinked(id))sharedErrors[id]=(cause as Error).message;}
    finally{if(sharedRequests.get(id)===abort){sharedRequests.delete(id);void requestSharedResult(id);}}
  }
  let appliedSharedSession:string|undefined;
  function applyShared(){
    const snapshot=shared.snapshot;
    if(appliedSharedSession!==snapshot.session?.id){
      for(const request of sharedRequests.values())request.abort();
      sharedRequests.clear();sharedPending.clear();sharedFrames.clear();
      for(const id of Object.keys(sharedResults)){clearSuggestion(id);clearTopMatches(id);sharedResults[id]=null;sharedErrors[id]='';}
      latestTurns.clear();dismissedTurns.clear();dismissedTopTurns.clear();
      appliedSharedSession=snapshot.session?.id;
    }
    const targets=new Map((snapshot.session?.linkedChannels??[]).filter(link=>link.kind!=='notes').map(link=>[link.channelId,link]));
    for(const id of new Set([...sharedFrames.keys(),...Object.keys(sharedResults),...Object.keys(scriptureTopMatches)])){
      if(targets.has(id)||listening[id]?.session)continue;
      sharedRequests.get(id)?.abort();sharedRequests.delete(id);sharedPending.delete(id);sharedFrames.delete(id);
      // Keep a manually prepared cue; remove only the previous listening cue.
      clearSuggestion(id);clearTopMatches(id);latestTurns.delete(id);dismissedTurns.delete(id);dismissedTopTurns.delete(id);
      sharedResults[id]=null;sharedErrors[id]='';
    }
    if(snapshot.session?.mode){const session=listening[snapshot.session.channelId]?.session;if(session?.id===snapshot.session.id)session.mode=snapshot.session.mode;}
    if(!snapshot.session||!snapshot.result)return;
    const frame=JSON.stringify([snapshot.session.id,snapshot.turn,snapshot.final,snapshot.result.transcript,snapshot.result.candidate?.selection??null,snapshot.result.suggestions?.map(s=>[s.cue.selection,s.label,s.score])??null,snapshot.result.decision,snapshot.result.reason]);
    for(const [id] of targets){
      if(!identity.can(id,'author')||sharedFrames.get(id)===frame)continue;
      sharedFrames.set(id,frame);
      // The producer's result arrives directly; linked destinations have their
      // own edition, matching context and publication mode on the station.
      if(id===snapshot.session.channelId)acceptSharedResult(id,snapshot.result,true,snapshot.turn);
      else{sharedPending.set(id,{sessionId:snapshot.session.id,frame,draftRevision:sharedDraftRevisions.get(id)??0});void requestSharedResult(id);}
    }
  }
  const examples=reactive<Record<string,any[]>>({});
  const exampleBusy=reactive<Record<string,boolean>>({});
  const captures=new Map<string,{stop:()=>void;heartbeat:number;abort:AbortController}>();
  const stopping=new Map<string,Promise<void>>();
  const prepareVersion=new Map<string,number>();
  const identity=useIdentityStore(),presence=usePresenceStore();
  watch(()=>shared.snapshot,applyShared,{deep:false});
  watch(()=>shared.session?.state,state=>{if(state==='finishing')for(const [id] of captures)if(listening[id]?.session?.id===shared.session?.id)void stopListening(id);});
  watch(()=>shared.session?.id,(id,previous)=>{if(previous&&id!==previous)for(const [channel] of captures)if(listening[channel]?.session?.id===previous)void stopListening(channel,false);});
  watch(()=>[identity.isAuthenticated,presence.owners] as const,()=>{
    for(const id of captures.keys())if(!identity.isAuthenticated||presence.controlledByOther(id))void stopListening(id);
  },{deep:true});
  subscribeWs(message=>{if(message.t==='worship-state'){const old=workspaces[message.channel];if(!old||message.workspace.revision>=old.revision)workspaces[message.channel]=message.workspace;}});
  subscribeWs(message=>{if(message.t==='library-updated')window.dispatchEvent(new Event('lumen:library-imported'));});
  subscribeWs(message=>{if(message.t==='data-cleared')window.dispatchEvent(new Event('lumen:data-cleared'));});
  watch(()=>Object.entries(workspaces).map(([id,state])=>[id,state.versionId] as const),versions=>{
    for(const [id,version] of versions){
      const selection=scriptureSuggestions[id]?.candidate?.selection;
      if(selection?.kind==='scripture'&&selection.versionId!==version)dismissSuggestion(id);
      const top=scriptureTopMatches[id]?.items[0]?.cue.selection;
      if(top?.kind==='scripture'&&top.versionId!==version)clearTopMatches(id);
    }
  });
  window.addEventListener('lumen:data-cleared',()=>{
    for(const id of Object.keys(scriptureSuggestions))dismissSuggestion(id);
    for(const id of Object.keys(scriptureTopMatches))clearTopMatches(id);
    for(const id of new Set([...Object.keys(drafts),...prepareVersion.keys()])) { prepareVersion.set(id,(prepareVersion.get(id)??0)+1); drafts[id]=null; preparing[id]=false; }
    for(const id of captures.keys())void stopListening(id,false);
    void refreshVersions().catch(()=>{});
  });
  // Warm local reads are shared by channel opening and background prefetch. No
  // cloud service or optional library request gates the channel's saved state.
  const connection=useConnection();
  let readEpoch=0,libraryEpoch=0,versionsAt=0,aiAt=0;
  const channelReads=new Map<string,Promise<void>>(),channelReadAt=new Map<string,number>();
  type BibleBook={book:number;name:string;chapters:number};
  const bookCache=new Map<string,{at:number;value:BibleBook[]}>(),bookReads=new Map<string,Promise<BibleBook[]>>();
  let versionsRead:Promise<void>|undefined,aiRead:Promise<void>|undefined;
  function invalidateLibrary(){libraryEpoch++;versionsAt=0;versionsRead=undefined;bookReads.clear();bookCache.clear();}
  function resetReads(){readEpoch++;channelReads.clear();channelReadAt.clear();bookReads.clear();versionsRead=undefined;aiRead=undefined;aiAt=0;invalidateLibrary();}
  watch(connection,()=>channelReadAt.clear());
  window.addEventListener('lumen:library-imported',invalidateLibrary);
  window.addEventListener('lumen:data-cleared',()=>{resetReads();void refreshVersions().catch(()=>{});});
  watch(()=>identity.me?.id,(id,previous)=>{
    if(id===previous)return;
    resetReads();versions.value=[];aiStatus.value=null;scripturePins.value=[];pinsRequest++;
    for(const key of prepareVersion.keys()){prepareVersion.set(key,(prepareVersion.get(key)??0)+1);preparing[key]=false;}
    for(const key of Object.keys(workspaces))delete workspaces[key];
    for(const key of Object.keys(drafts))delete drafts[key];
    window.dispatchEvent(new Event('lumen:worship-session-reset'));
  });
  function load(id:string,options:{force?:boolean}={}):Promise<void>{
    subscribeTopics([id]);
    const pending=channelReads.get(id);if(pending)return options.force?pending.catch(()=>{}).then(()=>load(id,{force:true})):pending;
    if(!options.force&&connection.value==='online'&&workspaces[id]&&Date.now()-(channelReadAt.get(id)??0)<30000)return Promise.resolve();
    const epoch=readEpoch;
    const request=worshipRequest<WorshipWorkspace>(`/channels/${encodeURIComponent(id)}`,{signal:AbortSignal.timeout(8000)}).then(state=>{
      if(epoch!==readEpoch)return;
      if(!workspaces[id]||state.revision>=workspaces[id].revision)workspaces[id]=state;
      channelReadAt.set(id,Date.now());
    }).finally(()=>{if(channelReads.get(id)===request)channelReads.delete(id);});
    channelReads.set(id,request);return request;
  }
  function refreshVersions():Promise<void>{
    if(versionsRead)return versionsRead;
    const epoch=libraryEpoch;
    const request=worshipRequest<BibleVersion[]>('/versions',{signal:AbortSignal.timeout(8000)}).then(value=>{if(epoch===libraryEpoch){versions.value=value;versionsAt=Date.now();}}).finally(()=>{if(versionsRead===request)versionsRead=undefined;});
    versionsRead=request;return request;
  }
  function ensureVersions(){return versionsAt&&Date.now()-versionsAt<60000?Promise.resolve():refreshVersions();}
  function refreshBooks(version:string,force=false):Promise<BibleBook[]>{
    const pending=bookReads.get(version);if(pending)return pending;
    const cached=bookCache.get(version);if(!force&&cached&&Date.now()-cached.at<60000)return Promise.resolve(cached.value);
    const epoch=libraryEpoch;
    const request=worshipRequest<BibleBook[]>(`/books?version=${encodeURIComponent(version)}`,{signal:AbortSignal.timeout(8000)}).then(value=>{if(epoch===libraryEpoch)bookCache.set(version,{at:Date.now(),value});return value;}).finally(()=>{if(bookReads.get(version)===request)bookReads.delete(version);});
    bookReads.set(version,request);return request;
  }
  function refreshAi(force=false):Promise<void>{
    if(aiRead)return aiRead;
    if(!force&&aiStatus.value&&Date.now()-aiAt<30000)return Promise.resolve();
    const epoch=readEpoch;
    const request=worshipRequest<ListeningStatus>('/listening/status',{signal:AbortSignal.timeout(8000)}).then(value=>{if(epoch===readEpoch){aiStatus.value=value;aiAt=Date.now();}}).finally(()=>{if(aiRead===request)aiRead=undefined;});
    aiRead=request;return request;
  }
  async function selectListeningModel(modelId:string){aiStatus.value=await worshipRequest<ListeningStatus>('/listening/model',{method:'POST',body:JSON.stringify({modelId})});}
  async function prepare(id:string,selection:CueSelection,hold=false){
    if(hold)heldDrafts.set(id,JSON.stringify(selection));else heldDrafts.delete(id);
    if(JSON.stringify(selection)!==JSON.stringify(scriptureSuggestions[id]?.candidate?.selection))dismissSuggestion(id);
    sharedDraftRevisions.set(id,(sharedDraftRevisions.get(id)??0)+1);
    const version=(prepareVersion.get(id)??0)+1;prepareVersion.set(id,version);preparing[id]=true;
    try{
      const cue=await worshipRequest<LiveCue>('/preview',{method:'POST',body:JSON.stringify(selection)});
      if(prepareVersion.get(id)===version)drafts[id]=cue;
    }catch(error){
      // A failed current selection must never leave an older cue sendable.
      // Superseded failures/responses do not affect the newest preparation.
      if(prepareVersion.get(id)===version){drafts[id]=null;throw error;}
    }finally{if(prepareVersion.get(id)===version)preparing[id]=false;}
  }
  async function stopListening(id:string,notifyServer=true){
    const capture=captures.get(id),socket=cloudSockets.get(id),session=listening[id]?.session;
    capture?.stop();clearInterval(capture?.heartbeat);
    if(stopping.has(id)){if(!notifyServer){capture?.abort.abort();socket?.close();}await stopping.get(id);return;}
    const finish=notifyServer&&socket?.readyState===WebSocket.OPEN&&!!session;
    const request=(async()=>{
      if(finish){
        cloudDraining.add(id);let timeout:number|undefined;
        const closed=new Promise<void>(resolve=>socket.addEventListener('close',()=>resolve(),{once:true}));
        try{
          if(shared.session?.id===session.id)await fetch(`/api/listening/shared?session=${encodeURIComponent(session.id)}`,{method:'DELETE'});
          else socket.send(JSON.stringify({type:'stop'}));
          await Promise.race([closed,new Promise<void>(resolve=>{timeout=window.setTimeout(resolve,4000);})]);
        }catch{/* Closing below releases the source on connection failure. */}finally{clearTimeout(timeout);}
      }
      capture?.abort.abort();socket?.close();cloudSockets.delete(id);cloudDraining.delete(id);exampleBusy[id]=false;captures.delete(id);
      producerReleases.get(id)?.();producerReleases.delete(id);
      if(listening[id]){if(session?.provider==='assemblyai')listening[id].result=null;listening[id].session=null;listening[id].starting=false;listening[id].busy=false;listening[id].level=0;listening[id].peak=0;listening[id].clipping=false;}
      if(!shared.isLinked(id))clearTopMatches(id);
      // Cancelled CONNECTING sockets may never reach the bridge. End their
      // captured lease by ID without touching a replacement session.
      if(notifyServer&&session?.provider==='assemblyai')await fetch(`/api/listening/shared?session=${encodeURIComponent(session.id)}`,{method:'DELETE'}).catch(()=>{});
      else if(notifyServer&&!socket)await worshipRequest(`/channels/${id}/listening`,{method:'DELETE'}).catch(()=>{});
    })();
    stopping.set(id,request);try{await request;}finally{if(stopping.get(id)===request)stopping.delete(id);}
  }
  async function command(id:string,command:WorshipCommand){
    if(saving[id])return;
    if(command.type==='version'){dismissSuggestion(id);clearTopMatches(id);}
    saving[id]=true;sharedDraftRevisions.set(id,(sharedDraftRevisions.get(id)??0)+1);
    // Stepping live lyrics also moves the operator's prepared section. Supersede
    // an older preview request, but preserve a new selection made while waiting.
    const followLyrics=command.type==='step'&&workspaces[id]?.live?.selection.kind==='lyrics';
    const stepVersion=followLyrics?(prepareVersion.get(id)??0)+1:undefined;
    if(stepVersion!==undefined){prepareVersion.set(id,stepVersion);preparing[id]=false;}
    try{
      const producingSharedAudio=!!shared.session&&shared.session.id===listening[id]?.session?.id;
      if(!shared.isLinked(id)&&!producingSharedAudio)await stopListening(id,false);
      const state=workspaces[id];
      const result=await worshipRequest<WorshipWorkspace>(`/channels/${id}/command`,{method:'POST',body:JSON.stringify({revision:state.revision,command})});
      if(command.type==='take'&&[heldDrafts.get(id),JSON.stringify(drafts[id]?.selection)].includes(JSON.stringify(command.selection)))heldDrafts.delete(id);
      if(result.revision>=(workspaces[id]?.revision??-1)){
        workspaces[id]=result;
        if(stepVersion!==undefined&&prepareVersion.get(id)===stepVersion&&result.live?.selection.kind==='lyrics')drafts[id]=result.live;
      }
    }
    // One message per channel: a key pressed again at the end of a song never stacks them.
    catch(error){toast.error((error as Error).message,{id:`worship-command-${id}`});await load(id,{force:true}).catch(()=>{});throw error;}
    finally{saving[id]=false;}
  }
  async function take(id:string){if(preparing[id])return;const draft=drafts[id];if(draft)await command(id,{type:'take',selection:{...draft.selection}});}
  async function startListening(id:string,deviceId:string,mode:'assisted'|'automatic',commands:boolean,processing:ListeningProcessing='speech',followReading=false){
    if(listeningControlsFor(id).provider==='assemblyai')return startCloudListening(id,deviceId,processing,mode,followReading);
    await stopping.get(id);
    if(captures.has(id))return;
    Object.assign(listeningControlsFor(id),{mode,commands});
    const view=reactive<ListeningView>({session:null,starting:true,busy:false,level:0,peak:0,clipping:false,inputInfo:null,result:null,error:''});listening[id]=view;
    let stopCapture:(()=>void)|undefined,changeInput:SwitchListeningInput|undefined;
    const abort=new AbortController();let sequence=0;
    const capture={stop:()=>{stopCapture?.();},heartbeat:0,abort};captures.set(id,capture);
    try{
      // Capture permission is requested by the user's explicit Listen click.
      // No audio is sent until the authenticated station session is ready.
      // Startup windows are intentionally consumed during model warmup: the
      // listening session starts with current speech, not a stale startup queue.
      stopCapture=await captureListening(deviceId,(audio,level)=>{
        const current=listening[id];if(abort.signal.aborted||captures.get(id)!==capture||!current?.session)return;
        if(current.busy)return false;
        // Silence breaks partial reference context even though no WAV is sent.
        if(level<.003){sequence++;return;}
        current.busy=true;
        const session=current.session;
        return worshipRequest<ListeningResult>(`/channels/${id}/listening/audio?session=${session.id}&sequence=${sequence++}`,{method:'POST',headers:{'Content-Type':'audio/wav'},body:audio,signal:abort.signal}).then(result=>{
          if(listening[id]?.session?.id!==session.id)return;
          current.result=result;current.error='';
          if(!workspaces[id]||result.workspace.revision>=workspaces[id].revision)workspaces[id]=result.workspace;
          if(shared.isLinked(id))acceptSharedResult(id,result);
          else recordTopMatches(id,result);
        }).catch(error=>{
          if(abort.signal.aborted)return;
          // Continuing after a failed window silently loses speech and can
          // stitch a later verse number onto unrelated reference context.
          current.error=`Listening stopped because this audio could not be processed. ${error.message}`;
          void stopListening(id);toast.error('Listening stopped. Manual controls remain available.');
        }).finally(()=>{current.busy=false;});
      },()=>{
        if(captures.get(id)!==capture)return;
        view.error='The listening input disconnected. Reconnect it or choose another device, then start listening again.';
        void stopListening(id);
      },{
        signal:abort.signal,processing,onInputControl:change=>{changeInput=change;},
        onInfo:info=>{if(captures.get(id)===capture)view.inputInfo=info;},
        onLevels:levels=>{if(captures.get(id)!==capture)return;view.level=levels.rms;view.peak=levels.peak;view.clipping=levels.clipping;},
        onOverflow:()=>{
          if(captures.get(id)!==capture)return;
          view.error='Recognition could not keep up with the speaker. Listening stopped because audio arrived faster than it could be processed. Choose a faster model or reduce other work on this station, then start again.';
          void stopListening(id);
        },
      });
      if(abort.signal.aborted){stopCapture();return;}
      const session=await worshipRequest<ListeningSession>(`/channels/${id}/listening`,{method:'POST',body:JSON.stringify({mode,commands,language:'en',inputLabel:view.inputInfo?.label}),signal:abort.signal});
      if(abort.signal.aborted){stopCapture();void fetch(`/api/listening/shared?session=${encodeURIComponent(session.id)}`,{method:'DELETE'}).catch(()=>{});return;}
      listening[id].session=session;listening[id].starting=false;
      producerReleases.set(id,shared.registerProducer(session.id,()=>stopListening(id),changeInput,view.inputInfo));shared.connect();void shared.refresh().catch(()=>{});
      const heartbeat=window.setInterval(()=>{void worshipRequest(`/channels/${id}/listening/heartbeat`,{method:'POST',body:JSON.stringify({sessionId:session.id}),signal:abort.signal}).catch(error=>{if(abort.signal.aborted||captures.get(id)!==capture)return;view.error=error.message;void stopListening(id,false);});},10000);
      capture.heartbeat=heartbeat;void refreshAi().catch(()=>{});
    }catch(error){stopCapture?.();if(captures.get(id)===capture)captures.delete(id);if(abort.signal.aborted)return;view.starting=false;view.error=listeningInputError(error);toast.error(view.error);}
  }
  watch(()=>connectivity.internetUnavailable,offline=>{
    if(!offline)return;
    for(const [id,view] of Object.entries(listening)){
      if(!(view.starting||view.session)||listeningControlsFor(id).provider!=='assemblyai')continue;
      view.error='Cloud listening stopped while offline. Completed passages are saved. Choose Local or reconnect and start again.';
      shared.reportError(view.error);void stopListening(id);
    }
  });
  async function startCloudListening(id:string,deviceId:string,processing:ListeningProcessing,mode:'assisted'|'automatic',followReading:boolean){
    await stopping.get(id);if(captures.has(id))return;
    if(connectivity.internetUnavailable)throw new Error('Cloud listening requires internet. Choose Local to use an installed speech model.');
    Object.assign(listeningControlsFor(id),{provider:'assemblyai',mode,commands:false});
    const view=reactive<ListeningView>({session:null,starting:true,busy:false,level:0,peak:0,clipping:false,inputInfo:null,result:null,error:''});listening[id]=view;
    const abort=new AbortController();let stopInput:(()=>void)|undefined,changeInput:SwitchListeningInput|undefined,ready=false;
    const capture={stop:()=>stopInput?.(),heartbeat:0,abort};captures.set(id,capture);
    const fail=(message:string)=>{if(abort.signal.aborted)return;view.error=message;shared.reportError(message);void stopListening(id);};
    try {
      stopInput=await captureStreaming(deviceId,pcm=>{
        const socket=cloudSockets.get(id);if(!ready||abort.signal.aborted||!socket)return;
        // A closing socket is reported by onclose; only a sustained backlog stops here.
        if(socket.readyState!==WebSocket.OPEN)return;
        if(socket.bufferedAmount>STREAMING_BACKLOG_LIMIT_BYTES){fail('Microphone audio fell more than 10 seconds behind on its way to the station. Listening stopped. This computer may be overloaded; close other heavy apps, then start listening again.');return;}
        socket.send(pcm);
      },()=>fail('The microphone disconnected. Reconnect it and start listening again.'),{
        processing,signal:abort.signal,onInputControl:change=>{changeInput=change;},onInfo:info=>view.inputInfo=info,onLevels:levels=>{view.level=levels.rms;view.peak=levels.peak;view.clipping=levels.clipping;},
      });
      if(abort.signal.aborted){stopInput();return;}
      const session=await worshipRequest<ListeningSession>(`/channels/${id}/listening`,{method:'POST',body:JSON.stringify({provider:'assemblyai',mode,commands:false,language:'en',followReading,inputLabel:view.inputInfo?.label}),signal:abort.signal});
      if(abort.signal.aborted){stopInput();void fetch(`/api/listening/shared?session=${encodeURIComponent(session.id)}`,{method:'DELETE'}).catch(()=>{});return;}view.session=session;
      producerReleases.set(id,shared.registerProducer(session.id,()=>stopListening(id),changeInput,view.inputInfo));shared.connect();void shared.refresh().catch(()=>{});
      const url=new URL('/worship/listening/stream',location.href);url.protocol=location.protocol==='https:'?'wss:':'ws:';url.searchParams.set('channel',id);url.searchParams.set('session',session.id);
      const socket=new WebSocket(url);cloudSockets.set(id,socket);
      const deadline=window.setTimeout(()=>fail('Streaming did not start. Check your internet connection and try again.'),20000);
      socket.onmessage=event=>{
        if(abort.signal.aborted||captures.get(id)!==capture)return;
        let message:any;try{message=JSON.parse(event.data);}catch{fail('The station returned an invalid streaming response.');return;}
        if(message.type==='ready'){clearTimeout(deadline);ready=true;view.starting=false;}
        else if(message.type==='finishing'){capture.stop();void stopListening(id);}
        else if(message.type==='result'){
          view.result=message.result;view.error='';
          // Use the same draft ownership for socket and shared-event copies.
          // Turn identity distinguishes corrections from subsequent speech.
          if(shared.isLinked(id))acceptSharedResult(id,message.result,true,message.turn);
          else{
            if(message.result.workspace.revision>=(workspaces[id]?.revision??-1))workspaces[id]=message.result.workspace;
            recordTopMatches(id,message.result,message.turn);
          }
        }else if(message.type==='error')fail(message.message);
        else if(message.type==='example'){exampleBusy[id]=false;(examples[id]??=[]).unshift(message.example);examples[id]=examples[id].slice(0,20);}
        else if(message.type==='save-error'){exampleBusy[id]=false;toast.error(message.message);}
      };
      socket.onerror=()=>fail('The streaming connection failed. Check your connection and restart listening.');
      socket.onclose=()=>{clearTimeout(deadline);if(!abort.signal.aborted&&!cloudDraining.has(id))fail('Streaming disconnected. Listening stopped.');};
      abort.signal.addEventListener('abort',()=>{clearTimeout(deadline);socket.close();},{once:true});
    }catch(error){if(!abort.signal.aborted)fail(listeningInputError(error));else stopInput?.();}
  }
  async function refreshListeningExamples(id:string){examples[id]=await worshipRequest<any[]>(`/listening/examples?channel=${encodeURIComponent(id)}`);}
  function saveListeningExample(id:string){
    const socket=cloudSockets.get(id);if(socket?.readyState!==WebSocket.OPEN||exampleBusy[id])return;
    exampleBusy[id]=true;socket.send(JSON.stringify({type:'save-example'}));
  }
  async function reviewListeningExample(id:string,exampleId:string,review:unknown){
    const saved=await worshipRequest<any>(`/listening/examples/${exampleId}`,{method:'PATCH',body:JSON.stringify(review)});
    const index=examples[id]?.findIndex(e=>e.id===exampleId)??-1;if(index>=0)examples[id][index]=saved;return saved;
  }
  async function deleteListeningExample(id:string,exampleId:string){await worshipRequest(`/listening/examples/${exampleId}`,{method:'DELETE'});examples[id]=(examples[id]??[]).filter(e=>e.id!==exampleId);}
  window.addEventListener('beforeunload',()=>{for(const capture of captures.values())capture.stop();});
  return{holdsPrepared,releasePrepared,scriptureSuggestions,scriptureTopMatches,dismissSuggestion,dismissTopMatches,followShared,sharedResults,sharedErrors,examples,exampleBusy,refreshListeningExamples,saveListeningExample,reviewListeningExample,deleteListeningExample,scripturePins,pinsBusy,refreshPins,savePin,workspaces,drafts,versions,aiStatus,saving,preparing,listening,listeningControlsFor,load,ensureVersions,refreshBooks,refreshVersions,refreshAi,selectListeningModel,prepare,command,take,startListening,stopListening};
});
