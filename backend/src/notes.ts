import { deleteNote } from './notes-deletion.js';
import { withContentLock } from './content-writer.js';
import { atomicWriteJson, backupContent } from './atomic.js';
import type { Content } from './schema.js';
import { RecapSaveSchema, RecapGenerateSchema, generateRecap } from './notes-recap.js';
import { exportRecap } from './recap-export.js';
import { DEFAULT_SOCIAL_CTA, draftSocial, finishSocial, generateSocial } from './notes-social.js';
import { defaultRecapDesign } from '../../shared/recap.js';
import { WorkspaceSettingsStore } from './workspace-settings.js';
import type { StationWorkspace } from '../../shared/workspace.js';
import { Router, raw, type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs/promises';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { RelayHandle } from './ws.js';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CONTENT_FILE, DATA_DIR } from './paths.js';
import { requireSession, readSession, userCan, userFromCookieHeader, type SessionUser } from './auth.js';
import { loadOwners } from './presence.js';
import { ProductionError } from './production-store.js';
import { NotesStore, NotesDraftSchema, novelNotesText } from './notes-store.js';
import type { LocalListener } from './local-listener.js';
import type { NotesDraft, NotesListeningSession, NotesSegment } from '../../shared/notes.js';
import type { SharedListeningSession, SharedListeningSnapshot } from '../../shared/listening.js';
import type { WorshipLibrary } from './worship-library.js';
import { ListeningSessions } from './listening-session.js';
import { createAssemblyBridge,cloudAvailability, type AssemblyBridgeOptions } from './assemblyai-bridge.js';
import { SharedListeningHub } from './shared-listening.js';

const route=(fn:(req:Request,res:Response)=>Promise<unknown>|unknown)=>(req:Request,res:Response,next:NextFunction)=>{Promise.resolve().then(()=>fn(req,res)).catch(next);};
interface Lease extends NotesListeningSession { provider:'local'|'assemblyai';userId:string;lastSequence:number;previousText:string;busy:boolean;origin:string;starting:boolean }
interface TranscriptLink { mode:'assisted'|'automatic';channelId:string;itemId:string;sessionId:string;userId:string;cookie:string|undefined;afterTurn:number;lastFinalTurn:number;previousText?:string;lastSegment?:NotesSegment }
export function createNotes(options:{recapOptions?:Parameters<typeof generateRecap>[2];workspace?:StationWorkspace;relay?:RelayHandle;listener:LocalListener;otherListeningActive:()=>boolean;library?:WorshipLibrary;shared?:SharedListeningHub;cloudOptions?:Pick<AssemblyBridgeOptions,'key'|'createStream'|'availability'|'streamOpened'>}) {
  const store=new NotesStore(path.join(DATA_DIR,'notes.db')),router=Router();
  // A content tombstone is the durable commit point; finish any interrupted
  // private-data cleanup before accepting requests. Never purge legacy Trash.
  if(existsSync(CONTENT_FILE))for(const note of (JSON.parse(readFileSync(CONTENT_FILE,'utf8')) as Content).deletedNotes??[])store.deleteNotes(note.channelId,note.itemIds,note.deletedAt);
  const shared=options.shared??new SharedListeningHub(),links=new Map<string,TranscriptLink>();
  const linkKey=(channelId:string,itemId:string)=>JSON.stringify([channelId,itemId]);
  let lease:Lease|null=null;
  // Notes uses the same matcher in assisted mode, with no public-state callback.
  const matching=options.library?new ListeningSessions(options.library,()=>{}):undefined;
  let cachedContent:{stamp:string;value:any}|undefined;
  function streamingContent(){
    const stat=statSync(CONTENT_FILE,{bigint:true}),stamp=`${stat.dev}:${stat.ino}:${stat.mtimeNs}:${stat.size}`;
    if(cachedContent?.stamp!==stamp)cachedContent={stamp,value:JSON.parse(readFileSync(CONTENT_FILE,'utf8'))};
    return cachedContent.value;
  }
  function notesItem(content:any,channelId:string,itemId:string){
    const channel=content.channels?.find((value:{id:string})=>value.id===channelId);
    const item=content.playlists?.find((value:{id:string})=>value.id===channel?.playlistId)?.items?.find((value:{id:string;type:string})=>value.id===itemId&&value.type==='notes');
    if(!channel||!item)throw new ProductionError(404,'This Notes slide no longer exists.');
    return item;
  }
  function sourceAccess(user:SessionUser|null,session:SharedListeningSession){
    if(!user||!userCan(user,session.channelId,'author'))throw new ProductionError(403,'An author role on the listening source is required to link its transcript.');
    const content=streamingContent();
    if(!content.channels?.some((channel:{id:string})=>channel.id===session.channelId))throw new ProductionError(404,'The listening source channel no longer exists.');
    const sourceOwner=loadOwners()[session.channelId];
    if(sourceOwner&&sourceOwner!==session.ownerId)throw new ProductionError(409,'Control of the listening source changed.');
  }
  function checkLink(link:TranscriptLink,session:SharedListeningSession){
    const user=userFromCookieHeader(link.cookie);
    if(!user||user.id!==link.userId||!userCan(user,link.channelId,'author'))throw new ProductionError(403,'Notes author access changed.');
    sourceAccess(user,session);
    notesItem(streamingContent(),link.channelId,link.itemId);
    const owner=loadOwners()[link.channelId];if(owner&&owner!==user.id)throw new ProductionError(409,'Control of these Notes changed.');
  }
  function updateLinkedCount(){
    const session=shared.snapshot().session;if(!session)return;
    const current=[...links.values()].filter(link=>link.sessionId===session.id),modes:Record<string,'assisted'|'automatic'>={};
    for(const link of current)if(modes[link.channelId]!=='automatic')modes[link.channelId]=link.mode;
    shared.setNoteLinks(session.id,current.map(link=>link.channelId),current.length,modes);
  }
  function pruneLinks(snapshot=shared.snapshot()){
    let changed=false;
    for(const [key,link] of links){
      try{if(!snapshot.session||snapshot.session.id!==link.sessionId)throw new Error('Listening ended.');checkLink(link,snapshot.session);}
      catch{links.delete(key);changed=true;}
    }
    if(changed)updateLinkedCount();
  }
  function consume(snapshot:SharedListeningSnapshot){
    pruneLinks(snapshot);
    if(!snapshot.session||!snapshot.final||!snapshot.result)return;
    for(const [key,link] of links){
      if(link.sessionId!==snapshot.session.id||snapshot.turn<=link.lastFinalTurn)continue;
      // Snapshot metadata updates and duplicate final events must not append twice.
      link.lastFinalTurn=snapshot.turn;
      try{
        checkLink(link,snapshot.session);
        const text=snapshot.session.provider==='local'?novelNotesText(link.previousText??'',snapshot.result.transcript):snapshot.result.transcript;
        link.previousText=snapshot.result.transcript;
        link.lastSegment=store.appendSegment(link.channelId,link.itemId,link.sessionId,snapshot.turn,text,snapshot.session.provider==='assemblyai'||snapshot.trustedFinal!==true);
        if(link.mode==='automatic'&&snapshot.trustedFinal&&snapshot.session.state!=='finishing'&&text.trim()){
          const item=notesItem(streamingContent(),link.channelId,link.itemId);
          options.relay?.publishListeningChannel?.(link.channelId,{channelId:link.channelId,playlistId:null,index:0,mode:'manual',playing:false,blanked:false,startedAt:null,durationMs:0,cue:{...item,id:`listen_${link.sessionId}_${snapshot.turn}`,type:'notes',body:text.slice(0,2000),durationMs:0}});
        }
      }
      catch{links.delete(key);}
    }
    updateLinkedCount();
  }
  const unsubscribe=shared.subscribe(consume);
  // A slide someone chose, or words someone hid, at the desk or on a phone, must not be replaced by the next spoken sentence.
  const unsubscribeManual=options.relay?.onChannelState?.((channel,payload)=>{
    if(payload.listeningManual!==true)return;
    let changed=false;for(const link of links.values())if(link.channelId===channel&&link.mode==='automatic'){link.mode='assisted';changed=true;}
    if(changed)updateLinkedCount();
  });
  const linkTimer=setInterval(()=>{hasActive();pruneLinks();},2000);linkTimer.unref();
  function addLink(channelId:string,itemId:string,cookie:string|undefined,userId:string,sessionId:string,mode:'assisted'|'automatic'='assisted'){
    pruneLinks();
    const snapshot=shared.snapshot();
    if(!snapshot.session||snapshot.session.id!==sessionId)throw new ProductionError(409,'That listening session has ended. Start listening before linking Notes.');
    const key=linkKey(channelId,itemId),previous=links.get(key);
    if(mode==='automatic'&&!options.relay?.publishListeningChannel)throw new ProductionError(409,'Notes Auto publish is not available on this station.');
    if(mode==='automatic'&&[...links.values()].some(link=>link.channelId===channelId&&link.itemId!==itemId&&link.mode==='automatic'))throw new ProductionError(409,'Only one note per channel can Auto publish.');
    if(previous?.sessionId===sessionId){checkLink(previous,snapshot.session);previous.mode=mode;previous.lastFinalTurn=snapshot.turn;updateLinkedCount();return;}
    const link:TranscriptLink={mode,channelId,itemId,cookie,userId,sessionId,afterTurn:snapshot.turn,lastFinalTurn:snapshot.turn};
    checkLink(link,snapshot.session);links.set(key,link);updateLinkedCount();
  }
  function stopLease(current=lease){
    if(!current||lease!==current)return;
    lease=null;
    if(current.provider==='assemblyai'){cloud?.stop(current.channelId);matching?.stop(current.channelId);}shared.end(current.id);
  }
  const hasActive=()=>{
    if(lease?.provider==='assemblyai'&&!lease.starting&&matching){
      try{lease.expiresAt=matching.check(lease.channelId,lease.id,lease.userId).expiresAt;}catch{stopLease();}
    }
    if(lease&&lease.expiresAt<=Date.now())stopLease();
    return !!lease;
  };
  const publicLease=(value:Lease):NotesListeningSession=>({id:value.id,channelId:value.channelId,itemId:value.itemId,expiresAt:value.expiresAt,provider:value.provider});
  function authorizeCloud(request:IncomingMessage,channelId:string,sessionId:string){
    const user=readSession(request as Request),itemId=new URL(request.url!,'http://localhost').searchParams.get('item');
    if(!user||!userCan(user,channelId,'author'))throw new ProductionError(403,'Sign in with permission to open these private notes.');
    if(!hasActive()||!lease||lease.starting||lease.id!==sessionId||lease.channelId!==channelId||lease.itemId!==itemId||lease.userId!==user.id||lease.provider!=='assemblyai')throw new ProductionError(409,'Notes listening stopped or expired. Start again when ready.');
    if(!request.headers.origin||request.headers.origin!==lease.origin)throw new ProductionError(403,'Streaming origin does not match the Notes session.');
    const owner=loadOwners()[channelId];if(owner&&owner!==user.id)throw new ProductionError(409,'Another team member controls this channel.');
    // The preacher stream belongs to the source channel, not the optional Note
    // that launched it. Unlinking/deleting that Note must not interrupt Scripture.
    if(!streamingContent().channels?.some((channel:{id:string})=>channel.id===channelId))throw new ProductionError(404,'The listening source channel no longer exists.');
    const current=matching!.check(channelId,sessionId,user.id);
    if(current.mode!=='assisted'||current.commands)throw new ProductionError(403,'Notes scripture suggestions require review.');
    return user.id;
  }
  const cloud=options.library&&matching?createAssemblyBridge({
    ...options.cloudOptions,sessions:matching,library:options.library,authorize:authorizeCloud,drainOnStop:true,matchEnabled:(channel,session)=>!!shared.linked(session,channel),
    onReady(_channel,session){shared.ready(session);},
    onClose(channelId,sessionId){if(lease?.channelId===channelId&&lease.id===sessionId)lease=null;shared.end(sessionId);},
    onResult({channel,session,turn,result,trustedFinal}){
      const current=lease;
      if(!current||current.id!==session)return;
      shared.publish(session,result,!!turn.end_of_turn,turn.turn_order,trustedFinal);
      const segment=links.get(linkKey(channel,current.itemId))?.lastSegment;
      if(segment?.sessionId!==session||segment.sequence!==turn.turn_order||!turn.end_of_turn)return;
      return segment?{segment}:undefined;
    },
  }):undefined;
  async function authorize(req:Request,write=false) {
    const channelId=z.string().min(1).max(160).parse(req.params.channelId),itemId=z.string().min(1).max(160).parse(req.params.itemId),user=readSession(req);
    if(!user)throw new ProductionError(401,'Sign in to open private notes.');
    if(!userCan(user,channelId,'author'))throw new ProductionError(403,'An author role is required to open private notes.');
    const content=JSON.parse(await fs.readFile(CONTENT_FILE,'utf8'));
    const item=notesItem(content,channelId,itemId);
    if(write){const owner=loadOwners()[channelId];if(owner&&owner!==user.id)throw new ProductionError(409,'Another team member controls this channel.');}
    resNoStore(req);
    const channel=content.channels.find((value:{id:string})=>value.id===channelId);
    const items=content.playlists.find((value:{id:string})=>value.id===channel.playlistId).items;
    return {channelId,itemId,user,item,items,content:content as Content};
  }
  function initialDraft(a:Awaited<ReturnType<typeof authorize>>):NotesDraft {
    const children=a.items.filter((item:{id:string;type:string;notesSourceId?:string})=>item.id!==a.itemId&&item.type==='notes'&&item.notesSourceId===a.itemId);
    return {title:a.item.title??'',body:children.length?[a.item,...children].map(item=>item.body??'').join('\n'):a.item.body??'',reference:a.item.reference??'',layout:a.item.layout??'key-points',
      grouping:children.length?'pointers':'single',...(a.item.background?{background:a.item.background}:{}),...(a.item.typography?{typography:a.item.typography}:{})};
  }
  function resNoStore(req:Request){req.res?.set('Cache-Control','private, no-store');}
  function check(req:Request,sessionId:string) {
    if(!hasActive()||!lease||lease.id!==sessionId||lease.userId!==readSession(req)?.id||lease.channelId!==req.params.channelId||lease.itemId!==req.params.itemId)throw new ProductionError(409,'Notes listening stopped or expired. Start again when ready.');
    return lease;
  }
  function authorizeProducerRequest(req:Request){
    const user=readSession(req),channelId=String(req.params.channelId);
    if(!user||!userCan(user,channelId,'author'))throw new ProductionError(403,'An author role is required to control listening.');
    if(!streamingContent().channels?.some((channel:{id:string})=>channel.id===channelId))throw new ProductionError(404,'The listening source channel no longer exists.');
    const owner=loadOwners()[channelId];if(owner&&owner!==user.id)throw new ProductionError(409,'Another team member controls the listening source.');
    resNoStore(req);return user;
  }
  function linkResponse(channelId:string,itemId:string,after:number){
    pruneLinks();const link=links.get(linkKey(channelId,itemId));
    return {clearedThrough:store.clearedThrough(channelId,itemId),sessionId:link?.sessionId??null,linked:!!link,mode:link?.mode??'assisted',afterTurn:link?.afterTurn??-1,segments:store.segmentsSince(channelId,itemId,after)};
  }
  const prefix='/notes/channels/:channelId/items/:itemId';
  router.get('/notes/channels/:channelId/library',requireSession,route(async(req,res)=>{
    const channelId=z.string().min(1).max(160).parse(req.params.channelId),user=readSession(req);
    if(!user||!userCan(user,channelId,'author'))throw new ProductionError(403,'An author role is required to open private notes.');
    const content=JSON.parse(await fs.readFile(CONTENT_FILE,'utf8')),channel=content.channels?.find((value:{id:string})=>value.id===channelId);
    if(!channel)throw new ProductionError(404,'This channel no longer exists.');
    const ids=new Set(content.playlists?.find((value:{id:string})=>value.id===channel.playlistId)?.items?.filter((item:{type:string})=>item.type==='notes').map((item:{id:string})=>item.id));
    const entries=store.library(channelId);
    resNoStore(req);res.json({entries:entries.filter(entry=>ids.has(entry.itemId))});
  }));
  router.delete(`${prefix}`,requireSession,route(async(req,res)=>{
    const input=z.object({contentVersion:z.string()}).strict().parse(req.body);
    await withContentLock(async()=>{
      const a=await authorize(req,true);
      if(a.content.updatedAt!==input.contentVersion)throw new ProductionError(409,'Notes changed in another window. Refresh before deleting.');
      const owned=new Set([a.itemId,...a.items.filter((item:{type:string;notesSourceId?:string})=>item.type==='notes'&&item.notesSourceId===a.itemId).map((item:{id:string})=>item.id)]);
      pruneLinks();
      if(hasActive()&&lease?.channelId===a.channelId&&owned.has(lease.itemId)||[...links.values()].some(link=>link.channelId===a.channelId&&owned.has(link.itemId)))throw new ProductionError(409,'Stop or unlink listening for this note before deleting it.');
      if([...owned].some(id=>recapJobs.has(linkKey(a.channelId,id))))throw new ProductionError(409,'Wait for this note’s creative set to finish before deleting it.');
      const state=options.relay?.getChannelSnapshot?.(a.channelId);
      const selected=state?.itemId??a.items[Number(state?.index??-1)]?.id;
      if(state&&!state.blanked&&owned.has(String(selected))&&(state.playing||options.relay?.hasOutputs?.()))throw new ProductionError(409,'This note is being shown. Blank Notes or present another note before deleting it.');
      const version=new Date(Math.max(Date.now(),Date.parse(a.content.updatedAt)+1)).toISOString();
      const deleted=deleteNote(a.content,a.channelId,a.itemId,version);
      a.content.updatedAt=version;await backupContent();await atomicWriteJson(CONTENT_FILE,a.content);
      store.deleteNotes(a.channelId,deleted.itemIds,version);
      options.relay?.injectRemote({t:'content-updated',updatedAt:a.content.updatedAt});
    });
    resNoStore(req);res.json({deleted:true});
  }));
  const recapId=(req:Request)=>z.string().min(1).max(160).optional().parse(req.query.set);
  router.get(`${prefix}/recaps`,requireSession,route(async(req,res)=>{const a=await authorize(req);res.json({recaps:store.listRecaps(a.channelId,a.itemId)});}));

  router.delete(`${prefix}/transcript`,requireSession,route(async(req,res)=>{
    const a=await authorize(req,true),input=z.object({throughId:z.number().int().nonnegative().safe()}).strict().parse(req.body);
    const last=store.get(a.channelId,a.itemId).segments.at(-1)?.id??store.clearedThrough(a.channelId,a.itemId);
    if(input.throughId>last)throw new ProductionError(409,'Refresh the transcript before clearing it.');
    res.json(store.clearTranscript(a.channelId,a.itemId,input.throughId));
  }));
  router.get(`${prefix}`,requireSession,route(async(req,res)=>{const a=await authorize(req);res.json(store.get(a.channelId,a.itemId,initialDraft(a)));}));
  router.put(`${prefix}`,requireSession,route(async(req,res)=>{const a=await authorize(req,true),input=z.object({revision:z.number().int().nonnegative(),draft:NotesDraftSchema}).strict().parse(req.body),transcript=z.enum(['include','omit']).default('include').parse(req.query.transcript);res.json(store.saveDraft(a.channelId,a.itemId,input.revision,input.draft,transcript!=='omit'));}));
  const recapControllers=new Set<AbortController>(),recapJobs=new Set<string>(),recapUsage=new Map<string,number[]>();
  const brandStore=options.workspace?new WorkspaceSettingsStore(DATA_DIR,options.workspace):null;
  router.get(`${prefix}/recap`,requireSession,route(async(req,res)=>{const a=await authorize(req);res.json({recap:store.getRecap(a.channelId,a.itemId,recapId(req))});}));
  router.put(`${prefix}/recap`,requireSession,route(async(req,res)=>{
    const a=await authorize(req,true),input=RecapSaveSchema.parse(req.body);
    res.json({recap:store.saveRecap(a.channelId,a.itemId,input.revision,{content:input.content,design:input.design,...(input.social!==undefined?{social:input.social}:{})},recapId(req))});
  }));
  router.post(`${prefix}/recap/generate`,requireSession,route(async(req,res)=>{
    const a=await authorize(req,true),input=RecapGenerateSchema.parse(req.body),key=JSON.stringify([a.channelId,a.itemId]);
    if(recapJobs.has(key))throw new ProductionError(409,'A recap is already being generated for this note.');
    const previous=input.newSet?null:store.getRecap(a.channelId,a.itemId,recapId(req));
    if((previous?.revision??0)!==input.revision)throw new ProductionError(409,'This recap changed. Reload it before generating again.');
    const document=store.get(a.channelId,a.itemId,initialDraft(a));
    if(input.segmentIds&&input.source!=='transcript')throw new ProductionError(400,'Choose captured phrases for a transcript selection.');
    const selected=input.segmentIds?new Set(input.segmentIds):null;
    const segments=selected?document.segments.filter(segment=>selected.has(segment.id)):document.segments;
    if(selected&&segments.length!==selected.size)throw new ProductionError(409,'Some selected phrases are no longer available. Select them again.');
    const source=input.source==='transcript'?segments.map(segment=>segment.text).join('\n\n'):(input.text??'').trim();
    const now=Date.now();for(const [id,times] of recapUsage)if(!times.some(time=>now-time<3600000))recapUsage.delete(id);
    const usage=(recapUsage.get(a.user.id)??[]).filter(time=>now-time<3600000);
    if(usage.length>=20)throw new ProductionError(429,'This operator has generated 20 recaps this hour. Please try again later.');
    const abort=new AbortController(),cancel=()=>{if(!res.writableEnded)abort.abort();};res.on('close',cancel);recapControllers.add(abort);recapJobs.add(key);recapUsage.set(a.user.id,[...usage,now]);
    try{
      const result=await generateRecap(source,{title:input.title,preacher:input.preacher,mainScripture:input.mainScripture,serviceDate:input.serviceDate},{...options.recapOptions,signal:abort.signal});
      await authorize(req,true);if(abort.signal.aborted)return;
      res.json(store.saveGeneratedRecap(a.channelId,a.itemId,{content:result.content,design:previous?.design??{...defaultRecapDesign},generatedAt:new Date().toISOString(),model:result.model,source:{text:source,hash:result.hash,phrases:input.source==='transcript'?segments.length:0}}));
    }finally{recapControllers.delete(abort);recapJobs.delete(key);res.removeListener('close',cancel);}
  }));
  // The Social set: AI writes it when it can; otherwise it is drafted from the
  // recap, so the operator always gets cards to edit.
  const socialJobs=new Set<string>(),socialUsage=new Map<string,number[]>();
  router.post(`${prefix}/recap/social`,requireSession,route(async(req,res)=>{
    const a=await authorize(req,true),input=z.object({revision:z.number().int().positive().safe(),mode:z.enum(['ai','draft']).default('ai')}).strict().parse(req.body);
    const recap=store.getRecap(a.channelId,a.itemId,recapId(req));
    if(!recap||recap.revision!==input.revision)throw new ProductionError(409,'This creative set changed. Reload it before writing the Social set.');
    const key=JSON.stringify([a.channelId,a.itemId,recap.id]);
    if(socialJobs.has(key))throw new ProductionError(409,'This Social set is already being written.');
    const cta=recap.social?.cta??store.lastSocialCta(a.channelId)??DEFAULT_SOCIAL_CTA;
    // AI does not write the Scriptures page, so a page someone edited stays as it is.
    const save=(social:ReturnType<typeof draftSocial>)=>store.saveSocial(a.channelId,a.itemId,recap.id!,recap.social?.scriptures?{...social,scriptures:recap.social.scriptures}:social);
    if(input.mode==='draft'){res.json({recap:save(draftSocial(recap.content,cta,new Date(),recap.source.text))});return;}
    const now=Date.now();for(const [id,times] of socialUsage)if(!times.some(time=>now-time<3600000))socialUsage.delete(id);
    const usage=(socialUsage.get(a.user.id)??[]).filter(time=>now-time<3600000);
    if(usage.length>=30)throw new ProductionError(429,'This operator has written 30 Social sets this hour. Please try again later.');
    const abort=new AbortController(),cancel=()=>{if(!res.writableEnded)abort.abort();};res.on('close',cancel);recapControllers.add(abort);socialJobs.add(key);socialUsage.set(a.user.id,[...usage,now]);
    try{
      let social:ReturnType<typeof draftSocial>,notice:string|undefined;
      try{const result=await generateSocial(recap.content,{...options.recapOptions,signal:abort.signal});social=finishSocial(result.draft,recap.content,cta,new Date(),recap.source.text);}
      catch(error){
        if(abort.signal.aborted)return;
        if(error instanceof ProductionError&&error.status===403)throw error;
        social=draftSocial(recap.content,cta,new Date(),recap.source.text);notice='AI writing was not available, so this Social set was drafted from your recap. Edit any card, or try AI again later.';
      }
      await authorize(req,true);if(abort.signal.aborted)return;
      res.json({recap:save(social),...(notice?{notice}:{})});
    }finally{recapControllers.delete(abort);socialJobs.delete(key);res.removeListener('close',cancel);}
  }));
  router.post(`${prefix}/recap/export`,requireSession,route(async(req,res)=>{
    const a=await authorize(req),input=z.object({revision:z.number().int().positive(),format:z.enum(['images','pdf','social'])}).strict().parse(req.body),recap=store.getRecap(a.channelId,a.itemId,recapId(req));
    if(!recap||recap.revision!==input.revision)throw new ProductionError(409,'Save or reload the latest recap before exporting.');
    const branding=brandStore?(await brandStore.read()).workspace:null;
    const abort=new AbortController(),cancel=()=>{if(!res.writableEnded)abort.abort();};res.on('close',cancel);recapControllers.add(abort);
    try{const file=await exportRecap(recap,{name:branding?.name==='Church workspace'?'':branding?.name??'',logo:branding?.logo},input.format,abort.signal);if(!abort.signal.aborted)res.set('Content-Type',file.type).set('Content-Disposition',`attachment; filename="recap.${input.format==='pdf'?'pdf':'zip'}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`).send(file.data);}
    finally{recapControllers.delete(abort);res.removeListener('close',cancel);}
  }));
  router.get(`${prefix}/listening/link`,requireSession,route(async(req,res)=>{const a=await authorize(req),after=z.coerce.number().int().nonnegative().parse(req.query.after??0);res.json(linkResponse(a.channelId,a.itemId,after));}));
  router.post(`${prefix}/listening/link`,requireSession,route(async(req,res)=>{
    const a=await authorize(req,true),input=z.object({sessionId:z.string().uuid(),mode:z.enum(['assisted','automatic']).default('assisted')}).strict().parse(req.body);
    const snapshot=shared.snapshot();if(snapshot.session?.state==='finishing')throw new ProductionError(409,'Listening is finishing. Start a new session before linking Notes.');
    store.get(a.channelId,a.itemId,initialDraft(a));
    addLink(a.channelId,a.itemId,req.headers.cookie,a.user.id,input.sessionId,input.mode);res.json(linkResponse(a.channelId,a.itemId,0));
  }));
  router.patch(`${prefix}/listening/link`,requireSession,route(async(req,res)=>{
    const a=await authorize(req,true),input=z.object({sessionId:z.string().uuid(),mode:z.enum(['assisted','automatic'])}).strict().parse(req.body);
    pruneLinks();const link=links.get(linkKey(a.channelId,a.itemId)),snapshot=shared.snapshot();
    if(!link||link.sessionId!==input.sessionId||snapshot.session?.id!==input.sessionId||snapshot.session.state==='finishing')throw new ProductionError(409,'This note is no longer linked to that listening session.');
    if(link.userId!==a.user.id)throw new ProductionError(403,'Only the operator who linked this note can change its mode.');
    addLink(a.channelId,a.itemId,req.headers.cookie,a.user.id,input.sessionId,input.mode);res.json(linkResponse(a.channelId,a.itemId,0));
  }));
  router.delete(`${prefix}/listening/link`,requireSession,route(async(req,res)=>{
    const a=await authorize(req,true);links.delete(linkKey(a.channelId,a.itemId));updateLinkedCount();res.json({sessionId:null,linked:false,afterTurn:-1,segments:[]});
  }));
  router.post(`${prefix}/listening`,requireSession,route(async(req,res)=>{
    const a=await authorize(req,true),input=z.object({provider:z.enum(['local','assemblyai']).default('local'),mode:z.enum(['assisted','automatic']).default('assisted'),inputLabel:z.string().max(200).optional()}).strict().parse(req.body??{});
    if(hasActive()||options.otherListeningActive()||shared.snapshot().session)throw new ProductionError(409,'A listener is already active. Link to its transcript or stop it before starting another.');
    const current:Lease={id:randomUUID(),channelId:a.channelId,itemId:a.itemId,userId:a.user.id,provider:input.provider,expiresAt:Date.now()+120000,lastSequence:-1,previousText:'',busy:false,origin:req.get('origin')??`${req.protocol}://${req.get('host')}`,starting:true};lease=current;
    try {
      if(input.provider==='assemblyai'){
        if(!cloud||!matching||!options.library)throw new ProductionError(409,'Lumen Listen is not available in Notes on this station.');
        const readiness=await cloudAvailability(options.cloudOptions);if(!readiness.available)throw new ProductionError(409,readiness.reason||'Lumen Listen is not configured. Contact your station administrator.');
        if(!options.library.versions().some(version=>version.id===options.library!.workspace(a.channelId).versionId&&version.installed))throw new ProductionError(409,'Install a Bible version before listening for scripture in Notes.');
      }else await options.listener.start();
      await authorize(req,true);if(lease!==current||res.destroyed)throw new ProductionError(409,'Notes listening start was cancelled.');
      if(input.provider==='assemblyai'){
        const matchLease=matching!.start(a.channelId,a.user.id,{provider:'assemblyai',mode:'assisted',commands:false,language:'en'});
        current.id=matchLease.id;
      }
      shared.reserve({id:current.id,channelId:a.channelId,source:'notes',ownerId:a.user.id,provider:input.provider,inputLabel:input.inputLabel,startedAt:Date.now()},()=>{if(input.provider==='local'||!cloud!.finish(current.channelId))stopLease(current);});
      store.get(a.channelId,a.itemId,initialDraft(a));
      addLink(a.channelId,a.itemId,req.headers.cookie,a.user.id,current.id,input.mode);
      if(input.provider==='local')shared.ready(current.id);
      current.starting=false;current.expiresAt=Date.now()+45000;res.json(publicLease(current));
    }catch(error){stopLease(current);throw error;}
  }));
  router.delete(`${prefix}/listening`,requireSession,route(async(req,res)=>{
    const id=z.string().uuid().parse(req.query.session);
    if(lease?.id===id){authorizeProducerRequest(req);check(req,id);stopLease();}
    else{const a=await authorize(req);if(lease?.id===id&&lease.userId===a.user.id&&lease.channelId===a.channelId&&lease.itemId===a.itemId)stopLease();}
    res.json({ok:true});
  }));
  router.post(`${prefix}/listening/heartbeat`,requireSession,route(async(req,res)=>{const id=z.string().uuid().parse(req.body.sessionId);if(lease?.id===id)authorizeProducerRequest(req);else await authorize(req,true);const current=check(req,id);if(current.provider==='assemblyai')matching!.renew(current.channelId,current.id,current.userId);current.expiresAt=Date.now()+45000;res.json(publicLease(current));}));
  router.post(`${prefix}/listening/audio`,requireSession,raw({type:'audio/wav',limit:'400kb'}),route(async(req,res)=>{
    authorizeProducerRequest(req);const current=check(req,z.string().uuid().parse(req.query.session)),sequence=z.coerce.number().int().nonnegative().parse(req.query.sequence);
    if(current.provider==='assemblyai')throw new ProductionError(409,'Lumen Listen uses the realtime audio connection.');
    if(sequence<=current.lastSequence)return res.json(store.get(current.channelId,current.itemId));
    if(sequence!==current.lastSequence+1)throw new ProductionError(409,'An audio window is missing. Restart Notes listening.');
    if(current.busy)throw new ProductionError(409,'The previous Notes audio window is still being processed.');
    if(!Buffer.isBuffer(req.body))throw new ProductionError(422,'An audio/wav body is required.');
    current.busy=true;
    try {
      const result=await options.listener.transcribe(req.body,'en');
      authorizeProducerRequest(req);check(req,current.id);
      current.lastSequence=sequence;current.previousText=result.text;current.expiresAt=Date.now()+45000;
      shared.publish(current.id,{transcript:result.recognition?.status==='no-speech'?'':result.text,elapsedMs:result.elapsedMs,recognition:result.recognition,candidate:null,match:'none',score:0,switched:false,decision:'listening',reason:'Shared transcript',workspace:options.library?.workspace(current.channelId)??{channelId:current.channelId,revision:0,versionId:'KJV',setlist:[],recent:[],live:null,blanked:false,theme:{background:'#111',color:'#fff',size:'lg',align:'center'}}},true,sequence,result.recognition?.status==='clear');
      res.json(store.get(current.channelId,current.itemId));
    } finally {current.busy=false;}
  }));
  router.use((error:Error,_req:Request,res:Response,_next:NextFunction)=>{res.status(error instanceof ProductionError?error.status:error instanceof z.ZodError?422:500).json({error:error instanceof z.ZodError?error.issues[0].message:error.message});});
  return {router,store,hasActive,cloudWss:cloud?.wss,close(){for(const controller of recapControllers)controller.abort();clearInterval(linkTimer);unsubscribe();unsubscribeManual?.();links.clear();stopLease();cloud?.close();if(!options.shared)shared.close();store.close();}};
}
