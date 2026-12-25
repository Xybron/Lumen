import type {IncomingMessage} from 'node:http';
import {ASSEMBLYAI_MODEL} from './assemblyai-stream.js';
import {createAssemblyBridge,cloudAvailability,type AssemblyBridgeOptions} from './assemblyai-bridge.js';
import {ListeningExamples,ExampleReviewSchema} from './listening-examples.js';
import {analyzeSpokenReferences} from './scripture-reference.js';
import { Router, raw, json, type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs/promises';
import {readFileSync,statSync} from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { DATA_DIR, ROOT, CONTENT_FILE } from './paths.js';
import { requireSession, readSession, userCan, grantsFor, userFromCookieHeader } from './auth.js';
import { loadOwners } from './presence.js';
import type { RelayHandle } from './ws.js';
import { WorshipLibrary, SelectionSchema, WorshipCommandSchema } from './worship-library.js';
import { ProductionError } from './production-store.js';
import { LocalListener } from './local-listener.js';
import { StreamingEvidenceGate, cloudRecognition } from './streaming-scripture.js';
import { StreamingQuoteContext } from './streaming-quote-context.js';
import { ListeningSessions } from './listening-session.js';
import type { SharedListeningHub } from './shared-listening.js';
import type { WorshipCommand, WorshipWorkspace, ListeningSession, ListeningResult } from '../../shared/worship.js';

const route=(fn:(req:Request,res:Response)=>Promise<unknown>|unknown)=>(req:Request,res:Response,next:NextFunction)=>{Promise.resolve().then(()=>fn(req,res)).catch(next);};
export async function createWorship(relay:RelayHandle,shared?:SharedListeningHub,cloudOptions:Pick<AssemblyBridgeOptions,'key'|'createStream'|'availability'|'streamOpened'>={}) {
  const library=new WorshipLibrary(path.join(DATA_DIR,'worship.db'));
  if (!library.versions().find(v=>v.id==='KJV')?.installed && !library.db.prepare("SELECT 1 FROM worship_preferences WHERE key='suppress_default_kjv' AND value='1'").get()) {
    try {
      const books=JSON.parse((await fs.readFile(path.join(ROOT,'backend/assets/kjv.source.json'),'utf8')).replace(/^\uFEFF/,'')) as {chapters:string[][]}[];
      if (books.length!==66) throw new Error('KJV dataset must contain 66 books.');
      const verses=books.flatMap((book,b)=>book.chapters.flatMap((chapter,c)=>chapter.map((text,v)=>({book:b+1,chapter:c+1,verse:v+1,text}))));
      if (verses.length!==31102) throw new Error('KJV dataset verse count is invalid.');
      library.importBible({version:{id:'KJV',name:'King James Version',language:'en',attribution:'King James Version (KJV)'},verses});
    } catch(error) {console.warn('[worship] KJV library not installed:',(error as Error).message);}
  }
  const listener=new LocalListener();
  function publish(state:WorshipWorkspace) {
    const live=state.live;
    const cue=live?{id:`cue_${state.channelId}_${state.revision}`,type:live.selection.kind,title:live.title,body:live.text,reference:live.reference,subtitle:live.attribution,durationMs:0,
      ...(live.selection.kind==='lyrics'?{stanzas:[{id:live.selection.sectionId,lines:live.text}]}:{}),}:null;
    relay.setAuthoritativeChannel(state.channelId,{channelId:state.channelId,channelRevision:state.revision,playlistId:null,index:0,mode:'manual',playing:false,blanked:state.blanked,startedAt:null,durationMs:0,cue});
    relay.injectRemote({t:'worship-state',channel:state.channelId,workspace:state});
  }
  const sessions=new ListeningSessions(library,publish);
  const examples=new ListeningExamples(path.join(DATA_DIR,'ai/live-evaluation'));
  const cloudOrigins=new Map<string,string>();
  const cloudLeases=new Map<string,string>();
  let cloudChannels:{stamp:string;kinds:Map<string,'scripture'|'lyrics'>}|undefined;
  function cloudChannelExists(id:string){
    const stat=statSync(CONTENT_FILE,{bigint:true}),stamp=`${stat.dev}:${stat.ino}:${stat.mtimeNs}:${stat.size}`;
    if(cloudChannels?.stamp!==stamp){
      const content=JSON.parse(readFileSync(CONTENT_FILE,'utf8')) as {channels?:{id:string;kind:string}[]};
      cloudChannels={stamp,kinds:new Map((content.channels??[]).filter(channel=>['scripture','lyrics'].includes(channel.kind)).map(channel=>[channel.id,channel.kind as 'scripture'|'lyrics']))};
    }
    return cloudChannels.kinds.get(id);
  }
  interface LinkedTarget {sessionId:string;leaseId:string;userId:string;cookie:string|undefined;kind:'scripture'|'lyrics';sequence:number;frame:string;frameAt:number;lastFinal:number;result:ListeningResult|null;gate:StreamingEvidenceGate;context:StreamingQuoteContext}
  const linkedTargets=new Map<string,LinkedTarget>();
  function checkTarget(channelId:string,target:LinkedTarget){
    const snapshot=shared?.snapshot(),user=userFromCookieHeader(target.cookie);
    if(!snapshot?.session||snapshot.session.id!==target.sessionId||!shared?.linked(target.sessionId,channelId))throw new Error('Link ended.');
    if(!user||user.id!==target.userId||!userCan(user,channelId,'author')||!userCan(user,snapshot.session.channelId,'author'))throw new Error('Access changed.');
    if(cloudChannelExists(channelId)!==target.kind)throw new Error('Channel changed.');
    const owner=loadOwners()[channelId];if(owner&&owner!==user.id)throw new Error('Control changed.');
    return snapshot;
  }
  function removeTarget(channelId:string,target:LinkedTarget){linkedTargets.delete(channelId);sessions.stop(channelId);shared?.unlink(target.sessionId,channelId);}
  const unsubscribeShared=shared?.subscribe(snapshot=>{
    for(const [channelId,target] of linkedTargets){
      try{
        checkTarget(channelId,target);
        if(!snapshot.session||!snapshot.result)continue;
        const frame=JSON.stringify([snapshot.turn,snapshot.final,snapshot.result.transcript]);
        const receivedAt=performance.now();
        if(frame===target.frame&&(snapshot.final||receivedAt-target.frameAt<300))continue;target.frame=frame;target.frameAt=receivedAt;
        const final=snapshot.final&&snapshot.turn>target.lastFinal;
        if(snapshot.final)target.lastFinal=Math.max(snapshot.turn,target.lastFinal);
        const workspace=library.workspace(channelId),started=performance.now(),at=Date.now()-snapshot.session.startedAt;
        const raw=sessions.accept(channelId,target.leaseId,target.userId,target.sequence++,target.kind,snapshot.result.transcript,0,workspace.revision,snapshot.session.provider==='local'?snapshot.result.recognition:cloudRecognition,final&&snapshot.trustedFinal===true&&snapshot.session.state!=='finishing',final,{turn:snapshot.turn,final,trusted:final&&snapshot.trustedFinal===true&&snapshot.session.state!=='finishing',clear:snapshot.clearWords===true&&snapshot.session.state!=='finishing'});
        target.result=target.kind==='lyrics'||snapshot.session.provider==='local'?raw:target.context.apply(target.gate.apply(raw,snapshot.final,snapshot.turn,at),final,at,workspace.versionId);
        target.result.elapsedMs=Math.round(performance.now()-started);
      }catch{removeTarget(channelId,target);}
    }
  });
  const linkedTimer=setInterval(()=>{
    const source=shared?.snapshot().session;
    if(source?.provider==='local'&&source.source!=='notes'){
      try{sessions.check(source.channelId,source.id,source.ownerId);}catch{invalidateListening(source.channelId);}
    }
    for(const [channelId,target] of linkedTargets){try{checkTarget(channelId,target);sessions.renew(channelId,target.leaseId,target.userId);}catch{removeTarget(channelId,target);}}
  },2000);linkedTimer.unref();
  const cloud=createAssemblyBridge({...cloudOptions,sessions,library,examples,drainOnStop:true,matchEnabled:(channel,session)=>!shared||!!shared.linked(session,channel),kind:id=>cloudChannelExists(id)??'scripture',
    onReady:(_channel,session)=>shared?.ready(session),
    onResult:({session,result,turn,trustedFinal,clearWords})=>{shared?.publish(session,result,!!turn.end_of_turn,turn.turn_order,trustedFinal,clearWords);},
    onClose:(channel,session)=>{cloudOrigins.delete(session);if(cloudLeases.get(channel)===session)cloudLeases.delete(channel);shared?.end(session);},
    authorize:(request:IncomingMessage,id:string,session:string)=>{
    const user=readSession(request as Request);
    if(!user||!userCan(user,id,'author'))throw new ProductionError(403,'Sign in with permission to control this channel.');
    if(!cloudChannelExists(id))throw new ProductionError(404,'The source listening channel no longer exists.');
    const lease=sessions.check(id,session,user.id),owner=loadOwners()[id];
    if(lease.provider!=='assemblyai'||lease.commands)throw new ProductionError(403,'This session does not use Lumen Listen.');
    if(owner&&owner!==user.id)throw new ProductionError(409,'Another operator controls this channel.');
    if(!request.headers.origin||request.headers.origin!==cloudOrigins.get(session))throw new ProductionError(403,'Streaming origin does not match the listening session.');
    return user.id;
  }});
  let modelChanging=false,modelGeneration=0;
  let externalListeningActive=()=>false,listeningStarts=0;
  const listeningGeneration=new Map<string,number>();
  function invalidateListening(id:string){const session=cloudLeases.get(id);cloud.stop(id);listeningGeneration.set(id,(listeningGeneration.get(id)??0)+1);sessions.stop(id);if(session){cloudLeases.delete(id);cloudOrigins.delete(session);shared?.end(session);}}
  function keepSharedListening(id:string){
    const session=shared?.snapshot().session;if(!session)return false;
    if(!shared?.linked(session.id,id)){if(session.channelId===id){sessions.disarm(id);return true;}return false;}
    sessions.disarm(id);shared.link(session.id,id,cloudChannelExists(id)??'scripture','assisted',session.linkedChannels.find(link=>link.channelId===id)?.followReading);
    if(session.channelId===id)shared.setMode(session.id,'assisted');
    return true;
  }
  // Manual publication disarms this channel's matcher without ending shared
  // audio needed by the other destinations, for either recognition method.
  // A refused command changes nothing, so listening goes on. One that went
  // through is on the screens first: listening can be ending right now, and
  // then it can't be kept.
  function takeOver(id:string,revision:number,command:WorshipCommand,phone=false){
    const state=library.command(id,revision,command,phone);publish(state);
    try{if(!keepSharedListening(id))invalidateListening(id);}
    catch(error){sessions.disarm(id);console.warn('[worship] Listening is ending or its channel can’t be read:',(error as Error).message);}
    return state;
  }
  try {const content=JSON.parse(await fs.readFile(CONTENT_FILE,'utf8'));for (const ch of content.channels??[]) if (['scripture','lyrics'].includes(ch.kind)) publish(library.workspace(ch.id));} catch { /* new station */ }
  async function channel(req:Request,write=false) {
    const id=String(req.params.channelId);
    let channels:{id:string;kind:string}[]=[];
    try {channels=JSON.parse(await fs.readFile(CONTENT_FILE,'utf8')).channels??[];} catch { /* missing manifest */ }
    const ch=channels.find(c=>c.id===id && ['scripture','lyrics'].includes(c.kind));
    if (!ch) throw new ProductionError(404,'Scripture or Lyrics channel not found.');
    if (write) {
      const user=readSession(req);
      if (!user) throw new ProductionError(401,'Sign in to control this channel.');
      if (!userCan(user,id,'author')) throw new ProductionError(403,'You do not have permission to control this channel.');
      const owner=loadOwners()[id];
      if (owner && owner!==user.id) throw new ProductionError(409,'Another team member controls this channel. Take control before changing it.');
    }
    return ch as {id:string;kind:'scripture'|'lyrics'};
  }
  function libraryWriter(req:Request,res:Response,next:NextFunction) {
    const user=readSession(req);
    if (!user) return res.status(401).json({error:'Sign in to manage the library.'});
    if (!user.isAdmin && !grantsFor(user).some(g=>['author','owner'].includes(g.role))) return res.status(403).json({error:'An author role is required to manage the library.'});
    next();
  }
  const router=Router();
  router.get('/worship/scripture-pins',requireSession,route((_req,res)=>res.json(library.scripturePins())));
  router.post('/worship/scripture-pins',libraryWriter,route((req,res)=>res.json(library.pinScripture(req.body))));
  router.delete('/worship/scripture-pins/:id',libraryWriter,route((req,res)=>res.json(library.unpinScripture(z.string().uuid().parse(req.params.id)))));
  router.get('/worship/versions',requireSession,(_req,res)=>res.json(library.versions()));
  router.post('/worship/versions/import',libraryWriter,json({limit:'20mb'}),route((req,res)=>res.json(library.importBible(req.body))));
  router.get('/worship/scripture',requireSession,route((req,res)=>res.json(library.searchScripture(z.string().max(80).parse(req.query.version??'KJV'),z.string().max(500).parse(req.query.q??'')))));
  router.get('/worship/books',requireSession,route((req,res)=>res.json(library.books(z.string().max(80).parse(req.query.version??'KJV')))));
  router.post('/worship/preview',requireSession,route((req,res)=>res.json(library.cue(SelectionSchema.parse(req.body)))));
  router.get('/worship/songs',requireSession,route((req,res)=>res.json(library.songs(z.string().max(500).parse(req.query.q??'')))));
  router.get('/worship/song-search',requireSession,route((req,res)=>res.json(library.searchSongs(z.string().max(500).parse(req.query.q??'')))));
  router.post('/worship/songs',libraryWriter,route((req,res)=>res.status(201).json(library.saveSong(req.body))));
  router.get('/worship/songs/:id',requireSession,route((req,res)=>res.json(library.song(String(req.params.id)))));
  router.get('/worship/channels/:channelId',route(async(req,res)=>{await channel(req);const state=library.workspace(String(req.params.channelId));publish(state);res.json(state);}));
  router.post('/worship/channels/:channelId/command',requireSession,route(async(req,res)=>{
    const ch=await channel(req,true),input=z.object({revision:z.number().int().nonnegative(),command:WorshipCommandSchema}).parse(req.body);
    if (input.command.type==='take' && input.command.selection.kind!==ch.kind) throw new ProductionError(422,'The content does not match this channel type.');
    res.json(takeOver(ch.id,input.revision,input.command));
  }));
  router.get('/worship/listening/status',requireSession,route(async(_req,res)=>res.json({...await listener.status(),assemblyai:{...await cloudAvailability(cloudOptions),model:ASSEMBLYAI_MODEL}})));
  router.post('/worship/listening/model',requireSession,route(async(req,res)=>{
    const user=readSession(req)!;
    if(!userCan(user,'*','author'))throw new ProductionError(403,'A station-wide author role is required to change the shared speech model.');
    const {modelId}=z.object({modelId:z.string().min(1).max(80)}).strict().parse(req.body);
    if(modelChanging||listeningStarts||sessions.hasActive()||externalListeningActive())throw new ProductionError(409,'Stop listening on every channel before changing the station speech model.');
    modelChanging=true;
    try{const status=await listener.selectModel(modelId);modelGeneration++;res.json(status);}finally{modelChanging=false;}
  }));
  router.post('/worship/channels/:channelId/listening/link',requireSession,route(async(req,res)=>{
    const ch=await channel(req,true),user=readSession(req)!;
    const input=z.object({sessionId:z.string().uuid(),mode:z.enum(['assisted','automatic']).default('assisted'),followReading:z.boolean().default(false)}).strict().parse(req.body);
    const snapshot=shared?.snapshot();
    if(!snapshot?.session||snapshot.session.id!==input.sessionId||snapshot.session.state==='finishing')throw new ProductionError(409,'Lumen Listen has ended or is stopping.');
    if(!userCan(user,snapshot.session.channelId,'author'))throw new ProductionError(403,'You do not have access to the shared audio source.');
    if(ch.kind==='scripture'&&!library.versions().some(version=>version.id===library.workspace(ch.id).versionId&&version.installed))throw new ProductionError(409,'Install and select a Bible version before linking Scripture.');
    const source=snapshot.session.channelId===ch.id&&snapshot.session.source===ch.kind;
    if(source){
      if(snapshot.session.ownerId!==user.id)throw new ProductionError(403,'Only the listening operator can change this source link.');
      const lease=sessions.check(ch.id,snapshot.session.id,user.id);lease.mode=input.mode;lease.commands=false;lease.followReading=ch.kind==='scripture'&&input.followReading;lease.follower.reset();
      shared!.link(input.sessionId,ch.id,ch.kind,input.mode,ch.kind==='scripture'&&input.followReading);shared!.setMode(input.sessionId,input.mode);
    }else{
      const previous=linkedTargets.get(ch.id);
      if(previous&&previous.userId!==user.id)throw new ProductionError(409,'Another operator linked this channel.');
      if(previous){sessions.stop(ch.id);linkedTargets.delete(ch.id);}
      const lease=sessions.start(ch.id,user.id,{provider:snapshot.session.provider,mode:input.mode,language:'en',commands:false,followReading:ch.kind==='scripture'&&input.followReading});
      linkedTargets.set(ch.id,{sessionId:input.sessionId,leaseId:lease.id,userId:user.id,cookie:req.headers.cookie,kind:ch.kind,sequence:0,frame:JSON.stringify([snapshot.turn,snapshot.final,snapshot.result?.transcript]),frameAt:performance.now(),lastFinal:snapshot.turn,result:null,gate:new StreamingEvidenceGate(),context:new StreamingQuoteContext(library)});
      shared!.link(input.sessionId,ch.id,ch.kind,input.mode,ch.kind==='scripture'&&input.followReading);
    }
    res.json(shared!.snapshot());
  }));
  router.patch('/worship/channels/:channelId/listening/link',requireSession,route(async(req,res)=>{
    const ch=await channel(req,true),user=readSession(req)!;
    const input=z.object({sessionId:z.string().uuid(),mode:z.enum(['assisted','automatic']).optional(),followReading:z.boolean().optional()}).strict().refine(value=>value.mode!==undefined||value.followReading!==undefined,'Choose a listening setting to update.').parse(req.body);
    const snapshot=shared?.snapshot(),link=snapshot?.session?.linkedChannels.find(link=>link.channelId===ch.id);
    if(!snapshot?.session||snapshot.session.id!==input.sessionId||snapshot.session.state==='finishing'||!link)throw new ProductionError(409,'This channel is no longer linked to that listening session.');
    if(!userCan(user,snapshot.session.channelId,'author'))throw new ProductionError(403,'You do not have access to the shared audio source.');
    if(input.followReading!==undefined&&(ch.kind!=='scripture'||snapshot.session.provider!=='assemblyai'))throw new ProductionError(422,'Follow reading is available for Scripture with Cloud listening.');
    const mode=input.mode??link.mode,followReading=input.followReading??link.followReading??false;
    const target=linkedTargets.get(ch.id);
    if(target){
      if(target.userId!==user.id)throw new ProductionError(403,'Only the operator who linked this channel can change its mode.');
      checkTarget(ch.id,target);
      // Updating metadata must not replay the currently cached transcript.
      target.frame=JSON.stringify([snapshot.turn,snapshot.final,snapshot.result?.transcript]);target.frameAt=performance.now();
    }else{
      if(snapshot.session.channelId!==ch.id||snapshot.session.ownerId!==user.id)throw new ProductionError(403,'Only the listening operator can change this source mode.');
    }
    const leaseId=target?.leaseId??input.sessionId;
    if(input.mode!==undefined)sessions.setMode(ch.id,leaseId,user.id,input.mode);
    if(input.followReading!==undefined)sessions.setFollowReading(ch.id,leaseId,user.id,input.followReading);
    shared!.link(input.sessionId,ch.id,ch.kind,mode,followReading);
    if(!target&&input.mode!==undefined)shared!.setMode(input.sessionId,input.mode);
    res.json(shared!.snapshot());
  }));
  router.delete('/worship/channels/:channelId/listening/link',requireSession,route(async(req,res)=>{
    const ch=await channel(req,true),user=readSession(req)!,id=z.string().uuid().parse(req.query.session),snapshot=shared?.snapshot();
    if(snapshot?.session?.id===id){
      const target=linkedTargets.get(ch.id);
      if(target&&target.userId!==user.id||snapshot.session.channelId===ch.id&&snapshot.session.ownerId!==user.id)throw new ProductionError(403,'Only the operator who linked this channel can disconnect it.');
      if(target){linkedTargets.delete(ch.id);sessions.stop(ch.id);}else sessions.disarm(ch.id);
      shared!.unlink(id,ch.id);
    }
    res.json(shared?.snapshot()??{session:null,result:null,final:false,turn:-1});
  }));
  router.get('/worship/channels/:channelId/listening/shared-result',requireSession,route(async(req,res)=>{
    const ch=await channel(req,true),user=readSession(req)!,snapshot=shared?.snapshot();
    if(!snapshot?.session||snapshot.session.id!==req.query.session)throw new ProductionError(409,'Lumen Listen has ended or changed.');
    if(!userCan(user,snapshot.session.channelId,'author'))throw new ProductionError(403,'You do not have access to the shared audio source.');
    if(!shared!.linked(snapshot.session.id,ch.id))throw new ProductionError(409,'Link this channel to Lumen Listen first.');
    const target=linkedTargets.get(ch.id);if(target)checkTarget(ch.id,target);
    res.set('Cache-Control','private, no-store').json({sessionId:snapshot.session.id,turn:snapshot.turn,result:target?.result??(snapshot.session.channelId===ch.id?snapshot.result:null)});
  }));
  router.post('/worship/channels/:channelId/listening',requireSession,route(async(req,res)=>{
    const ch=await channel(req,true),options=z.object({provider:z.enum(['local','assemblyai']).default('local'),mode:z.enum(['assisted','automatic']),language:z.string().regex(/^[a-z]{2}$/).default('en'),commands:z.boolean().default(false),followReading:z.boolean().default(false),inputLabel:z.string().max(200).optional()}).parse(req.body);
    options.followReading=ch.kind==='scripture'&&options.provider==='assemblyai'&&options.followReading;
    if(modelChanging)throw new ProductionError(409,'The station speech model is changing. Try Listen again when it finishes.');
    if(shared?.snapshot().session)throw new ProductionError(409,'Shared listening is already active. Link to that transcript instead of starting another microphone.');
    if(externalListeningActive())throw new ProductionError(409,'Stop the active listener before starting another microphone.');
    if(listeningStarts>0||sessions.hasActive())throw new ProductionError(409,'Stop the active local listener before starting shared listening.');
    if (ch.kind==='scripture' && !library.versions().find(v=>v.id===library.workspace(ch.id).versionId)?.installed) throw new ProductionError(409,'Install and select a Bible version before listening.');
    if (ch.kind==='lyrics' && options.provider==='local' && !library.workspace(ch.id).setlist.length) throw new ProductionError(409,'Add songs to the setlist before listening.');
    const generation=(listeningGeneration.get(ch.id)??0)+1,selectedModelGeneration=modelGeneration;
    listeningGeneration.set(ch.id,generation);
    listeningStarts++;let lease:ListeningSession|undefined;
    try {
      if(options.provider==='assemblyai'){
        if(options.commands)throw new ProductionError(422,'Voice commands are not available with shared listening.');
        lease=sessions.start(ch.id,readSession(req)!.id,options);cloudLeases.set(ch.id,lease.id);
        shared?.reserve({id:lease.id,channelId:ch.id,source:ch.kind,ownerId:readSession(req)!.id,provider:'assemblyai',mode:options.mode,followReading:options.followReading,inputLabel:options.inputLabel,startedAt:Date.now()},()=>{if(!cloud.finish(ch.id))invalidateListening(ch.id);});
        const readiness=await cloudAvailability(cloudOptions);if(!readiness.available)throw new ProductionError(409,readiness.reason||'Lumen Listen is not configured. Contact your station administrator.');
      }else await listener.start(); if(res.destroyed)throw new ProductionError(409,'Listening start was cancelled.');
      await channel(req,true); if(res.destroyed)throw new ProductionError(409,'Listening start was cancelled.');
      if(modelChanging||selectedModelGeneration!==modelGeneration)throw new ProductionError(409,'The station speech model changed. Try Listen again.');
      if(listeningGeneration.get(ch.id)!==generation)throw new ProductionError(409,'This listening start was cancelled. Click Listen to start again.');
      lease??=sessions.start(ch.id,readSession(req)!.id,options);
      if(options.provider==='local'){cloudLeases.set(ch.id,lease.id);shared?.reserve({id:lease.id,channelId:ch.id,source:ch.kind,ownerId:readSession(req)!.id,provider:'local',mode:options.mode,inputLabel:options.inputLabel,startedAt:Date.now()},()=>invalidateListening(ch.id));shared?.ready(lease.id);}
      if(options.provider==='assemblyai'){const sessionId=lease.id;cloudOrigins.set(sessionId,req.get('origin')??`${req.protocol}://${req.get('host')}`);setTimeout(()=>cloudOrigins.delete(sessionId),4*60*60*1000).unref();}
      res.json(lease);
    } catch(error){if(lease&&cloudLeases.get(ch.id)===lease.id)invalidateListening(ch.id);throw error;}
    finally { listeningStarts--; }
  }));
  router.delete('/worship/channels/:channelId/listening',requireSession,route(async(req,res)=>{
    const ch=await channel(req),user=readSession(req)!;
    if(!sessions.stopOwned(ch.id,user.id))await channel(req,true);
    invalidateListening(ch.id);
    res.json({ok:true});
  }));
  router.post('/worship/channels/:channelId/listening/heartbeat',requireSession,route(async(req,res)=>{const ch=await channel(req,true);res.json(sessions.renew(ch.id,z.string().uuid().parse(req.body.sessionId),readSession(req)!.id));}));
  router.post('/worship/channels/:channelId/listening/audio',requireSession,raw({type:'audio/wav',limit:'400kb'}),route(async(req,res)=>{
    const ch=await channel(req,true),user=readSession(req)!;
    const id=z.string().uuid().parse(req.query.session),sequence=z.coerce.number().int().nonnegative().parse(req.query.sequence);
    const lease=sessions.check(ch.id,id,user.id),revision=library.workspace(ch.id).revision;
    if(lease.provider==='assemblyai')throw new ProductionError(422,'Use the Lumen Listen audio connection.');
    if (!Buffer.isBuffer(req.body)) throw new ProductionError(422,'An audio/wav body is required.');
    const transcript=await listener.transcribe(req.body,lease.language,ch.kind);
    await channel(req,true);
    const result=shared&&!shared.linked(id,ch.id)?{transcript:transcript.text,elapsedMs:transcript.elapsedMs,recognition:transcript.recognition,candidate:null,match:'none' as const,score:0,switched:false,decision:'listening' as const,reason:'Shared audio',workspace:library.workspace(ch.id)}:sessions.accept(ch.id,id,user.id,sequence,ch.kind,transcript.text,transcript.elapsedMs,revision,transcript.recognition);
    shared?.publish(id,result,true,sequence,transcript.recognition?.status==='clear');
    res.json(result);
  }));
  router.get('/worship/listening/examples',requireSession,route(async(req,res)=>res.json(await examples.list(readSession(req)!.id,z.string().max(100).parse(req.query.channel)))));
  router.get('/worship/listening/examples/:id/audio',requireSession,route(async(req,res)=>{res.type('audio/wav').send(await examples.audio(String(req.params.id),readSession(req)!.id));}));
  router.get('/worship/listening/examples/:id',requireSession,route(async(req,res)=>res.json(await examples.read(String(req.params.id),readSession(req)!.id))));
  router.patch('/worship/listening/examples/:id',requireSession,route(async(req,res)=>{
    const review=ExampleReviewSchema.parse(req.body),evidence=analyzeSpokenReferences(review.reference),references=evidence.references;
    if(review.reference.trim()&&(evidence.invalid||evidence.negated||!references.length||references.some(r=>!r.complete)))throw new ProductionError(422,'Enter complete references, for example John 3:16, or leave blank for no scripture.');
    const record=await examples.read(String(req.params.id),readSession(req)!.id);
    const versionId=library.workspace(record.channelId).versionId;
    const expected=references.map(r=>({book:r.book,chapter:r.chapter!,verse:r.verse!,...(r.endVerse?{endVerse:r.endVerse}:{})}));
    for(const reference of expected)library.cue({kind:'scripture',versionId,...reference});
    res.json(await examples.review(record.id,readSession(req)!.id,review,expected));
  }));
  router.delete('/worship/listening/examples/:id',requireSession,route(async(req,res)=>{await examples.remove(String(req.params.id),readSession(req)!.id);res.json({ok:true});}));
  router.use((error:Error,_req:Request,res:Response,_next:NextFunction)=>{const status=error instanceof ProductionError?error.status:error instanceof z.ZodError?422:500;res.status(status).json({error:error instanceof z.ZodError?error.issues[0].message:error.message});});
  // Snapshot only already-published content; never consume a prepared cue.
  // Replaying the authoritative snapshot also initializes channels created
  // since startup before the renderer subscribes to a newly added source.
  async function sceneCueGates(channelIds:string[]) {
    if (!channelIds.length) return [];
    const content=JSON.parse(await fs.readFile(CONTENT_FILE,'utf8'));
    return [...new Set(channelIds)].filter(id=>content.channels?.some((ch:{id:string;kind?:string})=>ch.id===id&&['scripture','lyrics'].includes(ch.kind??''))).map(channelId=>{
      const state=library.workspace(channelId);publish(state);
      return {channelId,revision:state.revision};
    });
  }
  return {router,library,sceneCueGates,listener,cloudWss:cloud.wss,
    hasActiveListening:()=>modelChanging||listeningStarts>0||sessions.hasActive()||!!shared?.snapshot().session,
    setExternalListeningGuard(guard:()=>boolean){externalListeningActive=guard;},
    dataCleared(channelIds: string[]) { for (const id of channelIds) { invalidateListening(id); publish(library.workspace(id)); } },
    mobile: {
      workspace: (channelId:string) => library.workspace(channelId),
      versions: () => library.versions(),
      search: (channelId:string, query:string, versionId?:string) => {
        const workspace = library.workspace(channelId);
        return { scripture: () => library.searchScripture(versionId ?? workspace.versionId,query), lyrics: () => library.searchSongs(query) };
      },
      command: (channelId:string, revision:number, command:WorshipCommand, authorize:()=>void) => {
        authorize(); return takeOver(channelId,revision,command,true);
      },
    },close(){clearInterval(linkedTimer);unsubscribeShared?.();linkedTargets.clear();cloud.close();listener.close();library.close();}};
}
