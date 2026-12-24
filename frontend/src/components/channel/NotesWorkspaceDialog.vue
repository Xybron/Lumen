<script setup lang="ts">
import { keys as keyLabel } from '@/lib/platform-keys';
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import ProBadge from '@/components/licensing/ProBadge.vue';
import { useAccessStore } from '@/stores/access';
import EmptyStateArtwork from '@/components/empty-state/EmptyStateArtwork.vue';
import ListeningMethodPicker from './ListeningMethodPicker.vue';
import TextCleanupField from './TextCleanupField.vue';
import NotesRecapDialog from './NotesRecapDialog.vue';
import { ContextMenuRoot, ContextMenuTrigger, ContextMenuPortal, ContextMenuContent, ContextMenuItem } from 'reka-ui';
import { useOverlayLayer } from '@/composables/useOverlayLayer';
import BackgroundPresetPicker from '@/components/appearance/BackgroundPresetPicker.vue';
import { backgroundPresetName } from '@/lib/background-presets';
import SegmentedMeter from '@/components/audio/SegmentedMeter.vue';
import { computed,nextTick,onBeforeUnmount,ref,watch } from 'vue';
import { Images,ArrowLeft,Trash2,Copy,GripVertical,Mic,Square,Check,AudioLines,Link,Unlink,NotebookPen,Monitor,ChevronLeft,ChevronRight,ArrowDownToLine,AlignLeft,AlignCenter,AlignRight,Image,ArrowUpRight,ChevronDown,Quote,List,Type,Layers,LoaderCircle,Cloud,Cpu,X,Settings2,Share2,MoreHorizontal } from 'lucide-vue-next';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Popover,PopoverContent,PopoverTrigger } from '@/components/ui/popover';
import PreviewSurface from '@/components/dashboard/PreviewSurface.vue';
import MediaImagePicker from '@/components/media/MediaImagePicker.vue';
import { mediaAssetReference,type MediaLibraryAsset } from '@/lib/media-library';
import { useIdentityStore } from '@/stores/identity';
import { useEnginesStore } from '@/stores/engines';
import { usePresenceStore } from '@/stores/presence';
import ListeningInputSwitcher from './ListeningInputSwitcher.vue';
import { useSharedListeningStore } from '@/stores/shared-listening';
import { useListeningStatus } from '@/composables/useListeningStatus';
import { useNotesListeningStore } from '@/stores/notes-listening';
import { useTranscriptFollow } from '@/composables/useTranscriptFollow';
import { useWorkspaceNavigationGuard } from '@/composables/useWorkspaceDock';
import { useNotesWorkspaceResume, type NotesWorkspaceResume } from '@/composables/useNotesWorkspaceResume';
import { useChannelPresenter } from '@/composables/useChannelPresenter';
import { useConfirmation } from '@/composables/useConfirmation';
import { useListeningInput } from '@/composables/useListeningInput';
import { textareaDropPosition,textareaDropTarget } from '@/lib/textarea-drop';
import { shortId } from '@/lib/ids';
import type { Channel,Item } from '@/types';
import type { NotesDocument,NotesDraft,NotesSegment } from '../../../../shared/notes';
import { Notice } from '@/components/ui/notice';

const props=defineProps<{open:boolean;channel:Channel|null;item:Item|null;series:Item[];commit:(items:Item[])=>Promise<boolean>}>();
const {confirmAction}=useConfirmation();
const access=useAccessStore();
const presenter=useChannelPresenter(()=>props.channel?.id);
const {targets:presentTargets,targetId:presentTarget,canPresent:canPresentChannel}=presenter;
const presenting=ref(false),recapOpen=ref(false);
const recapCount=ref<number|null>(null);
const engines=useEnginesStore();
const outputEngine=computed(()=>props.channel?engines.engineFor(props.channel.id):null);
const presentedIndex=computed(()=>presenter.onProgram.value?props.series.findIndex(item=>item.id===outputEngine.value?.current.value?.id):-1);
function movePresentedSlide(direction:1|-1){
  if(!canPresentChannel.value||presentedIndex.value<0||updating.value)return;
  const target=props.series[presentedIndex.value+direction],engine=outputEngine.value;
  if(!target||!engine)return;
  const index=engine.items.value.findIndex(item=>item.id===target.id);
  if(index>=0){engine.setMode('manual');engine.jumpTo(index);}
}
async function refreshRecaps(){
  const sequence=generation,path=endpoint.value;
  try{const result=await request<{recaps:unknown[]}>(`${path}/recaps`);if(sequence===generation)recapCount.value=result.recaps.length;}catch{if(sequence===generation)recapCount.value=null;}
}
function closeRecap(open:boolean){recapOpen.value=open;if(!open)void refreshRecaps();}
function applyGeneratedNote(document:NotesDocument){
  if(!privateDocument.value||document.channelId!==props.channel?.id||document.itemId!==props.item?.id)return;
  clearTimeout(autosaveTimer);hydrating=true;
  privateDocument.value={...document,segments:privateDocument.value.segments};
  draft.value={...document.draft,grouping:document.draft.grouping??(props.series.length>1?'pointers':'single'),background:document.draft.background??props.item?.background,typography:document.draft.typography??props.item?.typography};
  savedDraft.value=JSON.stringify(draft.value);hydrating=false;
}
const recapSelection=ref<{ids:number[];text:string}|undefined>();
const phraseMenuOpen=ref(false),phraseMenuLayer=useOverlayLayer(()=>phraseMenuOpen.value);
async function openRecap(selection=false){
  if ((selection || !recapCount.value) && !access.requirePro('create-share')) return;
  const snapshot=selection?{ids:selectedPhrases.value.map(phrase=>phrase.id),text:selectedText.value}:undefined;
  if(selection&&!snapshot?.ids.length)return;
  if(await flushDraft()){recapSelection.value=snapshot;recapOpen.value=true;}
}
function selectContextPhrase(event:MouseEvent){
  const phrase=(event.target as HTMLElement).closest<HTMLElement>('[data-phrase-id]');
  if(!phrase){event.preventDefault();return;}
  const id=Number(phrase.dataset.phraseId);
  if(!selectedPhraseIds.value.has(id)){selectedPhraseIds.value=new Set([id]);phraseAnchorId=id;phraseRangeBase=null;}
}


const clearing=ref(false),clearedThrough=ref(0);
const emit=defineEmits<{'update:open':[value:boolean]}>();
const identity=useIdentityStore(),presence=usePresenceStore(),shared=useSharedListeningStore(),producer=useNotesListeningStore();
const workspaceResume=useNotesWorkspaceResume(),restoringView=ref(false);
const {devices,deviceId,processing,refreshDevices,missing,canUse,selectedLabel,syncCaptureInfo,error:inputError}=useListeningInput();
const privateDocument=ref<NotesDocument|null>(null),loading=ref(false),saving=ref(false),error=ref(''),notice=ref('');
const draft=ref<NotesDraft>({title:'',body:'',reference:'',layout:'key-points'}),savedDraft=ref('');
const source=ref<'microphone'|'program'>('microphone'),listenOpen=ref(false),listenMode=ref<'assisted'|'automatic'>('assisted');
const provider=ref<'local'|'assemblyai'>('assemblyai'),linkBusy=ref(false),linkSessionId=ref<string|null>(null),afterTurn=ref(-1);
const {status:model,available:modelReady,checking:checkingStatus,reason:listeningReason,refresh:refreshListeningStatus}=useListeningStatus(provider);
const selectedPhraseIds=ref(new Set<number>()),transcriptElement=ref<HTMLElement|null>(null);
let phraseAnchorId:number|null=null,phraseRangeBase:Set<number>|null=null;
const followTranscript=ref(true),pendingFinalWords=ref('');
const phraseDrag=ref<{token:string;generation:number;ids:number[];text:string}|null>(null),dropOver=ref(false);
const dropMarker=ref<ReturnType<typeof textareaDropTarget>>(null);
let dropPointer:{x:number;y:number}|null=null,dropFrame=0,dropTime=0,dropSpeed=0,dropRemainder=0,dropNeedsMeasure=false;
const PHRASE_MIME='application/x-lumen-notes-phrases';
const insertionUndo=ref<{before:string;after:string;cursor:number}|null>(null);
const previewIndex=ref(0),updating=ref(false),lastApplied=ref(''),audioSettings=ref(false),styleOpen=ref(true),imagePickerOpen=ref(false);
const bodyElement=ref<HTMLTextAreaElement|null>(null);
const workspaceElement=ref<HTMLElement|null>(null),writingElement=ref<HTMLElement|null>(null),previewPaneElement=ref<HTMLElement|null>(null);
const titleElement=ref<HTMLInputElement|null>(null),referenceElement=ref<HTMLInputElement|null>(null);
let lastFocus:NotesWorkspaceResume['focus']=null;
const allocatedIds:string[]=[];let bodyCursor:number|null=null,hydrating=false,autosaveTimer:ReturnType<typeof setTimeout>|undefined,saveTask:Promise<boolean>|undefined;
const layouts=[{value:'key-points',label:'Key points',icon:List},{value:'statement',label:'Statement',icon:Type},{value:'quote',label:'Quote',icon:Quote},{value:'general',label:'General',icon:Layers}] as const;
const grouping=computed({get:()=>draft.value.grouping??'single',set:(value:'single'|'pointers')=>{draft.value.grouping=value;}});
const lines=computed(()=>grouping.value==='pointers'?draft.value.body.split(/\r?\n/).map(line=>line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/,'').trim()).filter(Boolean):[draft.value.body.trim()]);
const previewItems=computed<Item[]>(()=>{
  if(!props.item)return [];
  return (lines.value.length?lines.value:['']).slice(0,100).map((body,index)=>({...props.item!,
    id:index===0?props.item!.id:props.series[index]?.id??(allocatedIds[index]??=shortId('item')),
    type:'notes',title:draft.value.title.trim(),body,reference:draft.value.reference.trim(),
    layout:grouping.value==='pointers'?'statement':draft.value.layout,
    background:draft.value.background,typography:draft.value.typography,
  }));
});
const previewItem=computed(()=>previewItems.value[previewIndex.value]??previewItems.value[0]);
const thumbnails=computed(()=>{const start=Math.max(0,Math.min(previewIndex.value-3,previewItems.value.length-7));return previewItems.value.slice(start,start+7).map((item,index)=>({item,index:start+index}));});
function publicationSignature(items:Item[]){return JSON.stringify(items.map(({id,title,body,reference,layout,background,typography})=>({id,title:title??'',body:body??'',reference:reference??'',layout,background,typography})));}
const changesToApply=computed(()=>publicationSignature(previewItems.value)!==lastApplied.value);
const canUpdate=computed(()=>canEdit.value&&!updating.value&&!!draft.value.body.trim()&&lines.value.length<=100&&changesToApply.value);
const canPresentNote=computed(()=>canEdit.value&&canPresentChannel.value&&!updating.value&&!!draft.value.body.trim()&&lines.value.length<=100&&!!presentTarget.value);
const textSize=computed({get:()=>draft.value.typography?.size??'lg',set:(size:NonNullable<Item['typography']>['size'])=>{draft.value.typography={...draft.value.typography,size};}});
const textAlign=computed(()=>draft.value.typography?.align??(previewItem.value?.layout==='key-points'?'left':'center'));
const backgroundName=computed(()=>backgroundPresetName(draft.value.background));
const endpoint=computed(()=>props.channel&&props.item?`/api/notes/channels/${encodeURIComponent(props.channel.id)}/items/${encodeURIComponent(props.item.id)}`:'');
const canEdit=computed(()=>!!props.channel&&identity.can(props.channel.id,'author')&&!presence.controlledByOther(props.channel.id));
const active=computed(()=>ownProducer.value&&producer.active&&!shared.session);
const linked=computed(()=>!!linkSessionId.value&&shared.session?.id===linkSessionId.value);
const transcriptFollow=useTranscriptFollow(transcriptElement,followTranscript,()=>props.open);
const transcript=computed(()=>privateDocument.value?.segments.map(segment=>segment.text).join('\n\n')??'');
const selectedPhrases=computed(()=>privateDocument.value?.segments.filter(segment=>selectedPhraseIds.value.has(segment.id))??[]);
const selectedText=computed(()=>selectedPhrases.value.map(segment=>segment.text).join('\n\n'));
const uncertain=computed(()=>privateDocument.value?.segments.filter(segment=>segment.uncertain).length??0);
const dirty=computed(()=>JSON.stringify(draft.value)!==savedDraft.value);
const liveResult=computed(()=>linked.value&&shared.snapshot.turn>afterTurn.value?shared.snapshot.result:null);
const interim=computed(()=>!linked.value?'':liveResult.value&&!shared.snapshot.final?liveResult.value.transcript:pendingFinalWords.value);
const hasTranscriptContent=computed(()=>!!privateDocument.value?.segments.length||!!interim.value.trim());
const scripture=computed(()=>liveResult.value?.candidate?.selection.kind==='scripture'?liveResult.value.candidate:null);
const ownProducer=computed(()=>producer.channelId===props.channel?.id);
const inputLevel=computed(()=>ownProducer.value?producer.level:0);
const method=computed(()=>shared.session?.provider??provider.value);
let generation=0,loadAbort:AbortController|undefined;
let linkRequest=0,refreshQueued=false,refreshingLink=false;
interface LinkState {mode?:'assisted'|'automatic';clearedThrough?:number;linked:boolean;sessionId:string|null;afterTurn?:number;segments:NotesSegment[]}
async function request<T>(url:string,options:RequestInit={}):Promise<T> {
  const response=await fetch(url,{...options,headers:{...(options.body instanceof Blob?{}:{'Content-Type':'application/json'}),...options.headers}});
  const value=await response.json();if(!response.ok)throw new Error(value.error||'The station could not save these notes.');return value;
}
function applyClear(through=0){
  clearedThrough.value=Math.max(clearedThrough.value,through);
  if(privateDocument.value)privateDocument.value.segments=privateDocument.value.segments.filter(segment=>segment.id>clearedThrough.value);
}
async function clearTranscript(){
  if(!canEdit.value||clearing.value||!privateDocument.value?.segments.length)return;
  const sequence=generation,path=endpoint.value,throughId=privateDocument.value.segments.at(-1)!.id;
  if(!await confirmAction({title:'Clear transcript?',description:'Remove the captured phrases from this note. Your written notes and slides stay unchanged. Linked listening will keep adding new speech.',confirmLabel:'Clear transcript',tone:'danger'}))return;
  if(sequence!==generation)return;
  clearing.value=true;++linkRequest;
  try{
    const result=await request<LinkState>(`${path}/transcript`,{method:'DELETE',body:JSON.stringify({throughId})});
    if(sequence!==generation)return;
    applyClear(result.clearedThrough);appendSegments(result.segments);clearPhraseSelection();notice.value='Transcript cleared';
  }catch(cause){if(sequence===generation)error.value=(cause as Error).message;}
  finally{if(sequence===generation){clearing.value=false;void refreshLink();}}
}
function appendSegments(segments:NotesSegment[]){
  if(!privateDocument.value||!segments.length)return;
  const byId=new Map(privateDocument.value.segments.map(segment=>[segment.id,segment]));for(const segment of segments.filter(segment=>segment.id>clearedThrough.value))byId.set(segment.id,segment);
  privateDocument.value={...privateDocument.value,segments:[...byId.values()].sort((a,b)=>a.id-b.id)};
}
async function refreshLink(){
  if(!props.open||!privateDocument.value||!canEdit.value)return;
  if(refreshingLink){refreshQueued=true;return;}
  const sequence=generation,path=endpoint.value,requestId=linkRequest,finalTurn=shared.snapshot.final?shared.snapshot.turn:null;refreshingLink=true;
  try{
    const last=privateDocument.value.segments.at(-1)?.id??0;
    const state=await request<LinkState>(`${path}/listening/link?after=${last}`);
    if(sequence!==generation||requestId!==linkRequest)return;
    linkSessionId.value=state.linked?state.sessionId:null;if(state.linked)listenMode.value=state.mode??'assisted';afterTurn.value=state.afterTurn??-1;

    applyClear(state.clearedThrough);appendSegments(state.segments);
    // Keep the live words in place until their persisted replacement is ready.
    if(finalTurn!==null&&shared.snapshot.final&&shared.snapshot.turn===finalTurn)pendingFinalWords.value='';
  }catch(cause){if(sequence===generation&&requestId===linkRequest)error.value=(cause as Error).message;}
  finally{refreshingLink=false;if(refreshQueued){refreshQueued=false;void refreshLink();}}
}
async function linkTranscript(){
  if (!access.requirePro('listen')) return;
  const current=shared.session;if(!current||!canEdit.value||linkBusy.value)return;
  const sequence=generation,path=endpoint.value;
  if(!await confirmPublish()||sequence!==generation||shared.session?.id!==current.id)return;
  linkBusy.value=true;error.value='';++linkRequest;
  try{
    await request(`${path}/listening/link`,{method:'POST',body:JSON.stringify({sessionId:current.id,mode:listenMode.value})});
    if(sequence!==generation)return;await refreshLink();notice.value='Linked to Lumen Listen';
  }catch(cause){if(sequence===generation)error.value=(cause as Error).message;}
  finally{if(sequence===generation)linkBusy.value=false;}
}
async function unlinkTranscript(){
  if(!canEdit.value||linkBusy.value)return;
  const sequence=generation,path=endpoint.value;linkBusy.value=true;error.value='';++linkRequest;
  try{
    await request(`${path}/listening/link`,{method:'DELETE'});
    if(sequence!==generation)return;linkSessionId.value=null;await refreshLink();await shared.refresh();notice.value=shared.session&&shared.session.state!=='finishing'?'This note is unlinked. Other linked channels keep listening. Saved passages remain here.':'This note is unlinked. Lumen Listen stops when the last channel disconnects. Saved passages remain here.';
  }catch(cause){if(sequence===generation)error.value=(cause as Error).message;}
  finally{if(sequence===generation)linkBusy.value=false;}
}
async function changeListenMode(event:Event){
  const select=event.target as HTMLSelectElement,next=select.value as 'assisted'|'automatic',previous=listenMode.value;
  select.value=previous;
  if(!linked.value){listenMode.value=next;return;}
  const sessionId=shared.session?.id,sequence=generation,path=endpoint.value;
  if(!sessionId||next===previous||linkBusy.value||!canEdit.value)return;
  linkBusy.value=true;error.value='';
  try{
    if(!await confirmPublish(next)||sequence!==generation||!props.open||!canEdit.value||!linked.value||shared.session?.id!==sessionId||shared.session.state==='finishing'||listenMode.value!==previous)return;
    ++linkRequest;
    await request(`${path}/listening/link`,{method:'PATCH',body:JSON.stringify({sessionId,mode:next})});
    if(sequence!==generation)return;
    await shared.refresh();await refreshLink();
  }catch(cause){if(sequence===generation){error.value=(cause as Error).message;void refreshLink();}}
  finally{if(sequence===generation)linkBusy.value=false;}
}
async function load(){
  const savedView=props.open&&props.channel?workspaceResume.peek(props.channel.id,props.item?.id):undefined;
  const resume=savedView?.itemId===props.item?.id&&savedView?.playlistId===props.channel?.playlistId?savedView:undefined;
  restoringView.value=!!resume;lastFocus=null;
  clearTimeout(autosaveTimer);hydrating=true;saving.value=false;updating.value=false;presenting.value=false;saveTask=undefined;insertionUndo.value=null;endPhraseDrag();bodyCursor=null;allocatedIds.length=0;previewIndex.value=0;audioSettings.value=false;listenOpen.value=false;imagePickerOpen.value=false;styleOpen.value=true;transcriptFollow.reset();pendingFinalWords.value='';
  const sequence=++generation;++linkRequest;loadAbort?.abort();loadAbort=new AbortController();
  privateDocument.value=null;recapCount.value=null;clearing.value=false;clearedThrough.value=0;clearPhraseSelection();error.value='';notice.value='';linkSessionId.value=null;linkBusy.value=false;
  if(resume)transcriptFollow.pause();
  if(!props.open||!endpoint.value||!canEdit.value){hydrating=false;restoringView.value=false;return;}
  loading.value=true;const path=endpoint.value;
  try{
    const [document]=await Promise.all([request<NotesDocument>(path,{signal:loadAbort.signal}),refreshListeningStatus(),shared.refresh()]);
    if(sequence!==generation)return;
    void refreshRecaps();privateDocument.value=document;applyClear(document.clearedThrough);
    draft.value=JSON.parse(JSON.stringify({...document.draft,grouping:document.draft.grouping??(props.series.length>1?'pointers':'single'),background:document.draft.background??props.item?.background,typography:document.draft.typography??props.item?.typography}));
    savedDraft.value=JSON.stringify(draft.value);
    // The editor accepts typing from here on, so what is typed during the requests below must be saved too.
    hydrating=false;
    lastApplied.value=publicationSignature(props.series.length?props.series:props.item?[props.item]:[]);if(!model.value?.assemblyai?.available&&!shared.session)provider.value='local';await refreshLink();
    if(sequence!==generation||!props.open)return;
    if(resume)await restoreWorkspace(resume,sequence);
  }catch(cause){if(sequence===generation&&!loadAbort.signal.aborted)error.value=(cause as Error).message;}
  finally{if(sequence===generation){loading.value=false;hydrating=false;restoringView.value=false;}}
}

function rememberFocus(event:FocusEvent){
  const target=event.target;
  if(target===bodyElement.value)lastFocus='body';
  else if(target===titleElement.value)lastFocus='title';
  else if(target===referenceElement.value)lastFocus='reference';
  else if(target instanceof HTMLElement&&target.dataset.phraseId)lastFocus=Number(target.dataset.phraseId);
}
function transcriptAnchor(){
  const node=transcriptElement.value;
  if(!node||!node.clientHeight)return null;
  const bounds=node.getBoundingClientRect(),scale=bounds.height/node.offsetHeight||1;
  const phrase=[...node.querySelectorAll<HTMLElement>('[data-phrase-id]')].find(element=>element.getBoundingClientRect().bottom>bounds.top+node.clientTop*scale);
  return phrase?{id:Number(phrase.dataset.phraseId),offset:(phrase.getBoundingClientRect().top-bounds.top)/scale-node.clientTop}:null;
}
function saveWorkspace(){
  if(!props.channel||!props.item||!privateDocument.value||restoringView.value)return;
  const body=bodyElement.value;
  workspaceResume.save(props.channel.id,{
    itemId:props.item.id,playlistId:props.channel.playlistId,followTranscript:followTranscript.value,
    selectedPhraseIds:[...selectedPhraseIds.value],phraseAnchorId,phraseRangeBase:phraseRangeBase?[...phraseRangeBase]:null,transcriptAnchor:transcriptAnchor(),
    styleOpen:styleOpen.value,previewIndex:previewIndex.value,presentTarget:presentTarget.value,bodyCursor,
    bodySelection:body?{start:body.selectionStart,end:body.selectionEnd,direction:body.selectionDirection}:null,focus:lastFocus,
    scroll:{workspace:workspaceElement.value?.scrollTop??0,writing:writingElement.value?.scrollTop??0,preview:previewPaneElement.value?.scrollTop??0,
      transcript:transcriptElement.value?.scrollTop??0,body:body?.scrollTop??0,bodyLeft:body?.scrollLeft??0},
  });
}
async function restoreWorkspace(state:NotesWorkspaceResume,sequence:number){
  const current=()=>sequence===generation&&props.open&&canEdit.value;
  if(!current())return;
  transcriptFollow.pause();
  styleOpen.value=state.styleOpen;
  previewIndex.value=Math.max(0,Math.min(state.previewIndex,previewItems.value.length-1));presentTarget.value=state.presentTarget;
  const available=new Set(privateDocument.value?.segments.map(segment=>segment.id)??[]);
  selectedPhraseIds.value=new Set(state.selectedPhraseIds.filter(id=>available.has(id)));
  phraseAnchorId=state.phraseAnchorId!==null&&available.has(state.phraseAnchorId)?state.phraseAnchorId:null;
  phraseRangeBase=phraseAnchorId!==null&&state.phraseRangeBase?new Set(state.phraseRangeBase.filter(id=>available.has(id))):null;
  bodyCursor=state.bodyCursor===null?null:Math.min(state.bodyCursor,draft.value.body.length);lastFocus=state.focus;
  // Mount the saved panels with following paused. Reka focus and the initial
  // ResizeObserver run before restoring offsets, so the view never jumps past it.
  loading.value=false;
  await nextTick();await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
  if(!current())return;
  const body=bodyElement.value;
  if(body&&state.bodySelection)body.setSelectionRange(Math.min(state.bodySelection.start,body.value.length),Math.min(state.bodySelection.end,body.value.length),state.bodySelection.direction);
  restoringView.value=false;
  await nextTick();
  if(!current())return;
  const focus=state.focus==='body'?body:state.focus==='title'?titleElement.value:state.focus==='reference'?referenceElement.value
    :typeof state.focus==='number'?transcriptElement.value?.querySelector<HTMLElement>(`[data-phrase-id="${state.focus}"]`):null;
  focus?.focus({preventScroll:true});
  if(workspaceElement.value)workspaceElement.value.scrollTop=state.scroll.workspace;
  if(writingElement.value)writingElement.value.scrollTop=state.scroll.writing;
  if(previewPaneElement.value)previewPaneElement.value.scrollTop=state.scroll.preview;
  if(body){body.scrollTop=state.scroll.body;body.scrollLeft=state.scroll.bodyLeft;}
  const transcript=transcriptElement.value,anchor=state.transcriptAnchor;
  const phrase=anchor?transcript?.querySelector<HTMLElement>(`[data-phrase-id="${anchor.id}"]`):null;
  let top=state.scroll.transcript;
  if(transcript&&transcript.clientHeight&&phrase&&anchor){
    const bounds=transcript.getBoundingClientRect(),scale=bounds.height/transcript.offsetHeight||1;
    top=transcript.scrollTop+(phrase.getBoundingClientRect().top-bounds.top)/scale-transcript.clientTop-anchor.offset;
  }
  transcriptFollow.restore(top,state.followTranscript);
}
async function saveDraft(){
  clearTimeout(autosaveTimer);
  if(saveTask){if(!await saveTask)return false;return saveDraft();}
  if(!privateDocument.value||!canEdit.value)return false;
  if(!dirty.value)return true;
  const sequence=generation,path=endpoint.value,snapshot=JSON.parse(JSON.stringify(draft.value)) as NotesDraft,revision=privateDocument.value.revision;saving.value=true;error.value='';
  const task=(async()=>{
    try{
      const document=await request<NotesDocument>(`${path}?transcript=omit`,{method:'PUT',body:JSON.stringify({revision,draft:snapshot})});
      if(sequence!==generation)return false;
      privateDocument.value={...document,segments:(privateDocument.value?.segments.length??0)>document.segments.length?privateDocument.value!.segments:document.segments};
      applyClear(document.clearedThrough);savedDraft.value=JSON.stringify(snapshot);return true;
    }catch(cause){if(sequence===generation)error.value=(cause as Error).message;return false;}
    finally{if(sequence===generation)saving.value=false;}
  })();
  saveTask=task;const result=await task;if(saveTask===task)saveTask=undefined;return result;
}
async function flushDraft(){while(dirty.value||saveTask){if(!await saveDraft())return false;}return true;}
useWorkspaceNavigationGuard(async()=>{
  if(!props.open)return true;
  if(updating.value||clearing.value||linkBusy.value||restoringView.value)return false;
  if(privateDocument.value&&canEdit.value&&!await flushDraft())return false;
  endPhraseDrag();
  return true;
});
async function setOpen(value:boolean){
  if(value){emit('update:open',true);return;}
  if(updating.value)return;
  if(privateDocument.value&&canEdit.value&&(dirty.value||saveTask)&&!await flushDraft())return;
  saveWorkspace();
  emit('update:open',false);
}
async function confirmPublish(mode=listenMode.value){
  return mode!=='automatic'||await confirmAction({title:'Enable Auto publish for Notes?',description:'Completed, clear phrases will appear live on this Notes channel. Your written draft stays unchanged.',details:['This affects every output using this channel.','Manual slide controls turn off Auto publish.'],confirmLabel:'Enable Auto publish',tone:'live'});
}
async function startListening(){
  if (!access.requirePro('listen')) return;
  if(shared.session||producer.active||!canEdit.value||!modelReady.value||source.value==='microphone'&&(!canUse.value||missing.value))return;
  const sequence=generation;
  if(!await confirmPublish()||sequence!==generation||shared.session)return;
  error.value='';notice.value='';
  await producer.start({channelId:props.channel!.id,itemId:props.item!.id,provider:provider.value,mode:listenMode.value,inputLabel:source.value==='program'?'Program · Main mix':selectedLabel.value,deviceId:deviceId.value,processing:processing.value,source:source.value});
  if(sequence!==generation)return;
  if(producer.error)error.value=producer.error;await shared.refresh();await refreshLink();
}
function useReference(){if(!scripture.value||!canEdit.value)return;draft.value.reference=scripture.value.reference;notice.value='Reference added to your draft.';}
function clearPhraseSelection(){selectedPhraseIds.value=new Set();phraseAnchorId=null;phraseRangeBase=null;}
function togglePhrase(id:number,event:MouseEvent){
  if(!canEdit.value)return;
  const phrases=privateDocument.value?.segments??[],index=phrases.findIndex(segment=>segment.id===id);
  if(index<0)return;
  transcriptFollow.pause();
  const anchor=phraseAnchorId===null?-1:phrases.findIndex(segment=>segment.id===phraseAnchorId);
  if(event.shiftKey&&anchor>=0){
    // Keep the original selection outside this range. Repeated Shift-clicks
    // adjust its endpoint without accumulating every previously covered phrase.
    phraseRangeBase??=new Set(selectedPhraseIds.value);
    const next=new Set(phraseRangeBase);
    for(const segment of phrases.slice(Math.min(anchor,index),Math.max(anchor,index)+1))next.add(segment.id);
    selectedPhraseIds.value=next;
  }else{
    const next=new Set(selectedPhraseIds.value);if(!event.shiftKey&&next.has(id))next.delete(id);else next.add(id);
    selectedPhraseIds.value=next;phraseAnchorId=next.has(id)?id:null;phraseRangeBase=null;
  }
}
function rememberCursor(){bodyCursor=bodyElement.value?.selectionEnd??null;}
async function insertTranscriptText(text:string,position:number){
  if(!text||!canEdit.value)return;
  const body=draft.value.body,index=Math.max(0,Math.min(position,body.length)),before=body.slice(0,index),after=body.slice(index);
  const inserted=(before&&!/\n$/.test(before)?'\n':'')+text+(after&&!/^\n/.test(after)?'\n':'');
  if(body.length+inserted.length>20000){error.value='This note is full. Select a shorter passage or start another note.';return;}
  const sequence=generation;
  draft.value.body=before+inserted+after;insertionUndo.value={before:body,after:draft.value.body,cursor:index};bodyCursor=index+inserted.length;clearPhraseSelection();notice.value='Added to notes.';
  await nextTick();if(sequence!==generation||!props.open)return;
  bodyElement.value?.focus();bodyElement.value?.setSelectionRange(bodyCursor,bodyCursor);
}
function useSelection(){return insertTranscriptText(selectedText.value,bodyCursor??draft.value.body.length);}
function startPhraseDrag(event:DragEvent,id:number){
  if(!event.dataTransfer||!canEdit.value){event.preventDefault();return;}
  const phrases=privateDocument.value?.segments.filter(segment=>selectedPhraseIds.value.has(id)?selectedPhraseIds.value.has(segment.id):segment.id===id)??[];
  if(!phrases.length){event.preventDefault();return;}
  endPhraseDrag();
  transcriptFollow.pause();
  const text=phrases.map(phrase=>phrase.text).join('\n\n');
  phraseDrag.value={token:shortId('phrase-drag'),generation,ids:phrases.map(phrase=>phrase.id),text};
  event.dataTransfer.effectAllowed='copy';
  event.dataTransfer.setData(PHRASE_MIME,phraseDrag.value.token);
  event.dataTransfer.setData('text/plain',text);
  window.addEventListener('blur',endPhraseDrag);
  document.addEventListener('visibilitychange',onDragVisibilityChange);
}
function leaveNotes(){
  if(dropFrame)cancelAnimationFrame(dropFrame);
  dropFrame=0;dropTime=0;dropSpeed=0;dropRemainder=0;dropNeedsMeasure=false;dropPointer=null;dropMarker.value=null;dropOver.value=false;
}
function endPhraseDrag(){
  phraseDrag.value=null;leaveNotes();
  window.removeEventListener('blur',endPhraseDrag);
  document.removeEventListener('visibilitychange',onDragVisibilityChange);
}
function onDragVisibilityChange(){if(document.hidden)endPhraseDrag();}
function validPhraseDrag(){
  const drag=phraseDrag.value;
  return !!drag&&drag.generation===generation&&canEdit.value&&props.open
    &&drag.ids.every(id=>privateDocument.value?.segments.some(segment=>segment.id===id));
}
function updateDropFrame(time:number){
  dropFrame=0;
  const node=bodyElement.value,pointer=dropPointer;
  if(!node||!pointer||!dropOver.value||!validPhraseDrag()||document.hidden){leaveNotes();return;}
  const bounds=node.getBoundingClientRect();
  if(!node.clientHeight||pointer.x<bounds.left||pointer.x>bounds.right||pointer.y<bounds.top||pointer.y>bounds.bottom){leaveNotes();return;}
  const scaleY=bounds.height/node.offsetHeight,localY=(pointer.y-bounds.top)/scaleY-node.clientTop;
  const zone=Math.min(48,node.clientHeight/4),maximum=node.scrollHeight-node.clientHeight;
  // Speed rises gently as the pointer approaches an edge. The center is a
  // stationary drop zone; there is no momentum once the operator leaves an edge.
  const edge=localY<zone?-Math.min(1,(zone-localY)/zone):localY>node.clientHeight-zone?Math.min(1,(localY-node.clientHeight+zone)/zone):0;
  const target=maximum>0?Math.sign(edge)*440*Math.pow(Math.abs(edge),1.5):0;
  const elapsed=dropTime?Math.min(32,Math.max(0,time-dropTime)):16;
  dropTime=time;
  if(!target||Math.sign(target)!==Math.sign(dropSpeed)){dropSpeed=0;dropRemainder=0;}
  if(target)dropSpeed+=(target-dropSpeed)*(1-Math.exp(-elapsed/80));
  const before=node.scrollTop;
  if(target){
    const delta=dropSpeed*elapsed/1000+dropRemainder;
    node.scrollTop=Math.max(0,Math.min(maximum,before+delta));
    dropRemainder=delta-(node.scrollTop-before);
  }
  // Measure after scrolling so the visible marker and the eventual drop use
  // the same text coordinates, even while the pointer remains stationary.
  if(dropNeedsMeasure||node.scrollTop!==before||!dropMarker.value){
    dropNeedsMeasure=false;dropMarker.value=textareaDropTarget(node,pointer.x,pointer.y);
  }
  if(target&&(target<0?node.scrollTop>0:node.scrollTop<maximum))dropFrame=requestAnimationFrame(updateDropFrame);
  else{dropTime=0;dropSpeed=0;dropRemainder=0;}
}
function refreshDropMarker(){
  if(!dropPointer||!dropOver.value)return;
  dropNeedsMeasure=true;
  if(!dropFrame)dropFrame=requestAnimationFrame(updateDropFrame);
}
function canDropPhrase(event:DragEvent){
  return validPhraseDrag()&&!!event.dataTransfer?.types.includes(PHRASE_MIME);
}
function overNotes(event:DragEvent){
  if(!canDropPhrase(event)){leaveNotes();return;}
  event.preventDefault();event.dataTransfer!.dropEffect='copy';dropOver.value=true;
  dropPointer={x:event.clientX,y:event.clientY};refreshDropMarker();
}
function dropPhrase(event:DragEvent){
  leaveNotes();
  // Internal phrase drags are handled once; other text keeps native editing behaviour.
  if(!event.dataTransfer?.types.includes(PHRASE_MIME))return;
  event.preventDefault();
  if(!canDropPhrase(event)||event.dataTransfer.getData(PHRASE_MIME)!==phraseDrag.value?.token||!bodyElement.value){endPhraseDrag();return;}
  const text=phraseDrag.value.text,position=textareaDropPosition(bodyElement.value,event.clientX,event.clientY);
  endPhraseDrag();void insertTranscriptText(text,position);
}
async function undoInsertion(){
  const undo=insertionUndo.value;if(!undo||!canEdit.value||draft.value.body!==undo.after)return;
  insertionUndo.value=null;draft.value.body=undo.before;bodyCursor=undo.cursor;notice.value='Insertion undone.';
  await nextTick();bodyElement.value?.focus();bodyElement.value?.setSelectionRange(bodyCursor,bodyCursor);
}
// Never let Undo overwrite text the operator has edited since insertion.
watch(()=>draft.value.body,body=>{if(insertionUndo.value&&body!==insertionUndo.value.after)insertionUndo.value=null;},{flush:'sync'});
watch(()=>privateDocument.value?.segments.map(segment=>segment.id),ids=>{
  const available=new Set(ids??[]);selectedPhraseIds.value=new Set([...selectedPhraseIds.value].filter(id=>available.has(id)));
  if(phraseAnchorId!==null&&!available.has(phraseAnchorId)){phraseAnchorId=null;phraseRangeBase=null;}
  else if(phraseRangeBase)phraseRangeBase=new Set([...phraseRangeBase].filter(id=>available.has(id)));
});
function jumpToLatest(){return transcriptFollow.resume();}
watch([()=>transcript.value,()=>interim.value],()=>void transcriptFollow.contentChanged(),{flush:'post'});
async function copyTranscript(){try{await navigator.clipboard.writeText(transcript.value);notice.value='Transcript copied';}catch{
  const element=transcriptElement.value;if(element){const range=document.createRange();range.selectNodeContents(element);const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);}
  notice.value='Select and copy the transcript with your keyboard.';
}}
async function applySlides(present:boolean){
  if(present?!canPresentNote.value:!canUpdate.value)return;
  const sequence=generation,items=JSON.parse(JSON.stringify(previewItems.value)) as Item[],signature=publicationSignature(items),itemId=previewItem.value?.id;
  updating.value=true;presenting.value=present;error.value='';notice.value='';
  try{
    const target=present?await presenter.prepare():undefined;
    if(!await flushDraft()||sequence!==generation||!canEdit.value)return;
    if(signature!==lastApplied.value){
      if(!await props.commit(items)){if(sequence===generation)error.value='Slides could not be updated. Your draft is saved; try again.';return;}
      if(sequence!==generation)return;
      lastApplied.value=signature;
    }
    if(target&&itemId){await presenter.present(itemId,target,()=>sequence===generation&&props.open);if(sequence===generation)notice.value='On screen · keep writing your next point';}
    else notice.value=items.length>1?`${items.length} slides updated`:'Slide updated';
  }catch(cause){if(sequence===generation)error.value=(cause as Error).message;}
  finally{if(sequence===generation){updating.value=false;presenting.value=false;}}
}
function updateSlides(){return applySlides(false);}
function presentNow(){return applySlides(true);}
function onEscapeKeyDown(event:KeyboardEvent){
  if(event.defaultPrevented)return;
  // Notes is a persistent workspace. Escape cancels selection; only the close
  // button (or deliberate workspace navigation) leaves the editor.
  event.preventDefault();
  if(event.repeat||event.isComposing)return;
  if(selectedPhraseIds.value.size||phraseDrag.value){
    endPhraseDrag();clearPhraseSelection();
  }
}
function onKeydown(event:KeyboardEvent){
  // Let the dialog layer route Escape so nested pop-ups get first refusal.
  if(event.key==='Escape')return;
  event.stopPropagation();
  if((event.metaKey||event.ctrlKey)&&event.key==='Enter'){event.preventDefault();void(event.shiftKey?presentNow():updateSlides());}
}
function setAlignment(align:'left'|'center'|'right'){draft.value.typography={...draft.value.typography,align};}
function chooseImage(asset:MediaLibraryAsset){if(asset.kind!=='image'||asset.origin!=='library'||!canEdit.value)return;draft.value.background={kind:'image',src:mediaAssetReference(asset,true),fit:'cover',overlayOpacity:.35};}
watch(()=>[shared.session?.id,JSON.stringify(shared.session?.linkedChannels)],()=>{if(props.open&&privateDocument.value)void refreshLink();});
// Interim words already arrive on the shared event stream. Fetch persisted
// passages after a completed phrase, including an open transcript being reviewed.
watch(()=>[shared.snapshot.final,shared.snapshot.turn],()=>{
  if(!props.open||!privateDocument.value||!shared.snapshot.final)return;
  if(linked.value)pendingFinalWords.value=shared.snapshot.result?.transcript??pendingFinalWords.value;
  void refreshLink();
},{flush:'sync'});
watch(listenOpen,open=>{if(open){audioSettings.value=false;void refreshListeningStatus();if(!shared.session)void refreshDevices();}});
watch(()=>producer.inputInfo,info=>{if(info&&ownProducer.value)syncCaptureInfo(info);});
watch(()=>producer.error,message=>{if(message&&props.open&&ownProducer.value)error.value=message;});
watch(draft,()=>{if(hydrating||!privateDocument.value||!canEdit.value)return;notice.value='';clearTimeout(autosaveTimer);autosaveTimer=setTimeout(()=>void saveDraft(),650);},{deep:true,flush:'sync'});
watch(()=>previewItems.value.length,length=>{previewIndex.value=Math.max(0,Math.min(previewIndex.value,length-1));});
watch([()=>props.open,()=>props.channel?.id,()=>props.item?.id],()=>void load(),{immediate:true});
watch(()=>[identity.me?.id,canEdit.value] as const,([userId,allowed],[previousUser])=>{if(props.open&&(!allowed||userId!==previousUser)){++generation;++linkRequest;loadAbort?.abort();privateDocument.value=null;draft.value={title:'',body:'',reference:'',layout:'key-points'};savedDraft.value=JSON.stringify(draft.value);emit('update:open',false);}});
onBeforeUnmount(()=>{endPhraseDrag();clearTimeout(autosaveTimer);++generation;++linkRequest;loadAbort?.abort();});
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogContent class="notes-workspace-dialog" :avoid-dock="false" @focusin="rememberFocus" @keydown="onKeydown" @escape-key-down="onEscapeKeyDown" @interact-outside.prevent>
      <DialogHeader class="notes-header">
        <button class="notes-heading-icon" aria-label="Back to visual library" @click="setOpen(false)"><ArrowLeft :size="20" /></button>
        <div class="notes-heading-copy"><DialogTitle class="sr-only">Notes workspace</DialogTitle><h2 class="notes-workspace-title">{{draft.title||'Untitled notes'}}</h2><DialogDescription class="sr-only">Your private transcript, notes and slide preview.</DialogDescription></div>
        <div class="notes-header-actions">
          <span class="notes-save-state" role="status"><LoaderCircle v-if="saving" :size="12" class="notes-spin" /><Check v-else-if="!dirty" :size="12" />{{saving?'Saving draft…':dirty?'Unsaved draft':'Draft saved'}}</span>

          <Button variant="outline" class="notes-header-button" :disabled="loading || !privateDocument" @click="openRecap(false)"><Images v-if="recapCount" :size="15"/><Share2 v-else :size="15" /><span>{{recapCount===null?'Creatives':recapCount?'View creatives':'Create & share'}}</span><ProBadge feature="create-share"/></Button>
        </div>
      </DialogHeader>
      <div v-if="loading" class="notes-loading" role="status"><LoaderCircle :size="22" class="notes-spin" />Opening your notes…</div>
      <Notice v-if="error" class="notes-error-banner" :message="error"><template #actions><button v-if="dirty&&!saving" type="button" @click="saveDraft">Retry draft save</button></template></Notice>

      <div v-if="privateDocument" ref="workspaceElement" class="notes-workspace" :inert="restoringView" :class="{'is-restoring':restoringView}" @scroll.capture="refreshDropMarker">
        <aside class="notes-transcript-pane" aria-label="Private transcript">
          <header class="notes-pane-heading notes-transcript-heading"><h3>Transcript</h3>
          <Popover :open="listenOpen" @update:open="(!$event || linked || access.requirePro('listen')) && (listenOpen=$event)">
            <PopoverTrigger as-child><Button variant="outline" class="notes-header-button notes-listen-trigger" :class="{'is-listening':linked}" aria-label="Open listening controls" :aria-expanded="listenOpen"><AudioLines :size="15" /><span>{{linked?'Listening':shared.session?'Link listening':'Lumen Listen'}}</span><ProBadge feature="listen"/></Button></PopoverTrigger>
            <PopoverContent align="end" :side-offset="8" :collision-padding="12" class="notes-listen-popover" aria-label="Lumen Listen">
              <header class="nl-heading"><span class="nl-brand"><AudioLines :size="19" /></span><h3>Lumen Listen</h3><button class="nl-icon" aria-label="Close listening controls" @click="listenOpen=false"><X :size="16" /></button></header>
              <template v-if="!audioSettings">
                <template v-if="!shared.session&&!producer.active">
                  <div class="nl-field"><span>Listening method</span><ListeningMethodPicker v-model="provider" label="Notes recognition provider" /></div>
                  <label class="nl-field"><span>Audio input</span><select v-model="deviceId" v-if="source==='microphone'" aria-label="Notes microphone"><option value="">System default microphone</option><option v-for="(device,index) in devices" :key="device.deviceId||index" :value="device.deviceId">{{device.label||`Audio input ${index+1}`}}</option></select><span v-else>Program · Main mix</span></label>
                </template>
                <div v-if="shared.session" class="nl-summary"><Link :size="16" /><div><span>{{linked?'Linked to shared audio':'Listening is ready'}}</span><small>{{method==='assemblyai'?'Cloud':'Local'}} · {{shared.session.inputLabel||'Shared audio input'}}</small></div><button v-if="shared.canChangeInput" class="nl-quiet" aria-label="Change audio input" @click="audioSettings=true">Change</button></div>
                <label v-if="linked||!active" class="nl-field"><span>For Notes</span><select :value="listenMode" @change="changeListenMode" :disabled="linkBusy||!canEdit||shared.session?.state==='finishing'" aria-label="Notes listening mode"><option value="assisted">Prepare only</option><option value="automatic">Auto publish</option></select></label>
                <template v-if="linked">
                  <div class="nl-status"><i class="notes-live-dot" /><span>Listening</span><SegmentedMeter v-if="ownProducer" label="Notes input level" :percent="Math.min(100,inputLevel*400)" /></div>
                  <div class="nl-transcript"><small>Live transcript</small><p>{{liveResult?.transcript||'Waiting for speech…'}}</p></div>
                  <p v-if="listenMode==='automatic'" class="nl-hint">Completed phrases go live. Manual controls turn off Auto publish.</p>
                  <button :disabled="linkBusy||!canEdit" @click="unlinkTranscript"><Unlink :size="14" />Unlink this note</button>
                </template>
                <button v-else-if="shared.session" class="nl-primary" :disabled="linkBusy||!canEdit||shared.session.state==='finishing'" @click="linkTranscript"><Link :size="14" />{{linkBusy?'Linking…':'Link this note'}}</button>
                <button v-else-if="producer.active" :disabled="producer.finishing" @click="producer.stop(false)"><Square :size="12" />Cancel start</button>
                <button v-else class="nl-primary" :disabled="!canEdit||!modelReady||source==='microphone'&&(!canUse||missing)" @click="startListening"><Mic :size="14" />{{checkingStatus?'Checking…':'Start listening'}}</button>
                <p v-if="shared.session&&linked&&shared.session.linkedChannels.length===1" class="nl-hint">Last linked channel · unlinking stops listening.</p>
              </template>
              <template v-else>
                <ListeningInputSwitcher v-if="shared.session" />
                <template v-else>
                  <label class="nl-field">Listen to<select v-model="source" aria-label="Notes audio source"><option value="microphone">Microphone or audio interface</option><option value="program">Program · Main mix</option></select></label>
                  <button class="nl-quiet" @click="refreshDevices(true)">Allow access / refresh inputs</button>
                  <label class="nl-field">Input processing<select v-model="processing" aria-label="Notes input processing"><option value="speech">Microphone · speech cleanup</option><option value="mixer">Mixer / line input · clean feed</option></select></label>
                </template>
                <button class="nl-quiet" @click="audioSettings=false"><ChevronLeft :size="14" />Back</button>
              </template>
              <Notice v-if="producer.error||inputError" class="notes-inline-error" :message="producer.error||inputError" />
              <div v-if="!shared.session&&!producer.active&&!modelReady" class="nl-availability"><p class="nl-hint" role="status">{{listeningReason}}</p><button class="nl-quiet" :disabled="checkingStatus" @click="refreshListeningStatus">Check again</button></div>
              <footer v-if="!audioSettings" class="nl-footer"><button class="nl-quiet" aria-label="Listening settings" @click="audioSettings=true"><Settings2 :size="14" />Settings</button><span><Cloud v-if="method==='assemblyai'" :size="14" /><Cpu v-else :size="14" />{{method==='assemblyai'?'Cloud':'Local'}}</span></footer>
            </PopoverContent>
          </Popover>
          </header>

          <section v-if="linked&&scripture" class="notes-scripture" aria-label="Detected scripture"><div><strong>{{scripture.reference}}</strong><button class="notes-text-button" :disabled="!canEdit" @click="useReference">Use reference</button></div><p>{{scripture.text}}</p></section>
          <div v-if="privateDocument.segments.length" class="notes-transcript-copy"><span>Completed phrases</span><div class="notes-transcript-actions"><span>{{privateDocument.segments.length}}</span>
            <DropdownMenu><DropdownMenuTrigger as-child><button class="notes-icon-button" aria-label="Transcript options" title="Transcript options"><MoreHorizontal :size="16" /></button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" :side-offset="6" class="w-48">
                <DropdownMenuItem @select="copyTranscript"><Copy :size="14" />Copy transcript</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" :disabled="!canEdit||clearing" @select="clearTranscript"><Trash2 :size="14" />Clear transcript</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div></div>
          <ContextMenuRoot v-model:open="phraseMenuOpen"><ContextMenuTrigger as-child>
          <div ref="transcriptElement" @contextmenu="selectContextPhrase" class="notes-transcript" :class="{'is-empty':!hasTranscriptContent}" role="group" aria-label="Private transcript text">
            <button v-for="segment in privateDocument.segments" :key="segment.id" type="button" class="notes-phrase" :data-phrase-id="segment.id" :draggable="canEdit" @dragstart="startPhraseDrag($event,segment.id)" @dragend="endPhraseDrag" title="Click to select · Shift-click for a range · Drag to notes" :aria-pressed="selectedPhraseIds.has(segment.id)" :disabled="!canEdit" @click="togglePhrase(segment.id,$event)"><GripVertical :size="14" class="notes-phrase-grip" aria-hidden="true" /><span>{{segment.text}}</span><Check :size="14" class="notes-phrase-check" aria-hidden="true" /></button>
            <div v-if="linked&&hasTranscriptContent" class="notes-live-words" aria-label="Notes live transcript"><span><i class="notes-live-dot" />Live words</span><p>{{interim||'Waiting for the next phrase…'}}</p></div>
            <div v-if="!hasTranscriptContent" class="notes-transcript-empty" role="status">
              <EmptyStateArtwork subject="transcript" />
              <h4>{{linked?'Listening for the first phrase':'Ready to capture the message'}}</h4>
              <p>{{linked?'Speak naturally. Completed phrases will appear here, ready for your notes.':shared.session?'Link this note using Lumen Listen above. New phrases will appear here as the speaker talks.':'Start Lumen Listen above. Your transcript will appear here as the speaker talks.'}}</p>
            </div>
          </div>
          </ContextMenuTrigger><ContextMenuPortal><ContextMenuContent class="notes-phrase-menu" :style="{zIndex:phraseMenuLayer.zIndex.value}" :collision-padding="12">
            <ContextMenuItem :disabled="!selectedPhrases.length||!canEdit" @select="useSelection"><ArrowDownToLine :size="14"/>Insert into notes</ContextMenuItem>
            <ContextMenuItem :disabled="!selectedPhrases.length||!canEdit" @select="openRecap(true)"><Share2 :size="14"/>Create &amp; share selection<ProBadge feature="create-share"/></ContextMenuItem>
          </ContextMenuContent></ContextMenuPortal></ContextMenuRoot>
          <div v-if="hasTranscriptContent" class="notes-transcript-follow"><span v-if="followTranscript">Following latest</span><button v-else class="notes-latest" @click="jumpToLatest"><ArrowDownToLine :size="13" />Jump to latest</button></div>
          <footer v-if="privateDocument.segments.length" class="notes-insert-footer"><span role="status">{{selectedPhrases.length?`${selectedPhrases.length} ${selectedPhrases.length===1?'phrase':'phrases'} selected`:'Shift-click for a range · Drag into notes'}}</span><div class="notes-insert-actions"><button v-if="selectedPhrases.length" class="notes-clear-selection" aria-label="Clear phrase selection" aria-keyshortcuts="Escape" title="Clear selection (Esc)" @click="clearPhraseSelection">Clear</button><button class="notes-insert-button" :disabled="!selectedPhrases.length||!canEdit" @click="useSelection"><ArrowDownToLine :size="13" />Insert into notes</button><button class="notes-create-selection" :disabled="!selectedPhrases.length||!canEdit" @click="openRecap(true)"><Share2 :size="13"/>Create &amp; share<ProBadge feature="create-share"/></button></div><small v-if="uncertain" class="notes-transcript-review">{{uncertain}} {{uncertain===1?'passage needs':'passages need'}} checking</small></footer>
        </aside>
        <section ref="writingElement" class="notes-writing-pane" aria-label="Notes editor">
          <div class="notes-pane-heading"><div><NotebookPen :size="15" /><h3>Your notes</h3></div><span class="notes-small-label">PRIVATE DRAFT</span></div>
          <label class="notes-title-label"><span>Title</span><input ref="titleElement" v-model="draft.title" maxlength="500" aria-label="Notes slide title" placeholder="Give this thought a title" /></label>
          <div class="notes-layout-switch" role="group" aria-label="Notes slide layout"><button v-for="layout in layouts" :key="layout.value" :aria-label="`${layout.label} layout`" :aria-pressed="draft.layout===layout.value" :disabled="grouping==='pointers'" @click="draft.layout=layout.value"><component :is="layout.icon" :size="13" /><span>{{layout.label}}</span></button></div>
          <TextCleanupField v-model="draft.body" kind="notes" :label="dropOver?'Drop phrases here':grouping==='pointers'?'One thought per line':'Write your message'" :target="bodyElement" :active="open" :scope-key="`${channel?.id}:${item?.id}`" :channel-id="channel?.id" class="notes-body-label" :class="{'is-drop-target':dropOver}"><span class="notes-body-editor"><textarea ref="bodyElement" v-model="draft.body" @dragover="overNotes" @dragleave="leaveNotes" @drop="dropPhrase" @scroll="refreshDropMarker" maxlength="20000" aria-label="Notes draft text" :placeholder="grouping==='pointers'?'Write one point on each line. Each becomes its own slide.':'Type as the speaker talks, or drag a phrase from the transcript…'" @select="rememberCursor" @keyup="rememberCursor" @click="rememberCursor" @blur="rememberCursor" /><span v-if="phraseDrag" class="notes-drop-surface" aria-hidden="true" @dragover="overNotes" @dragleave="leaveNotes" @drop="dropPhrase" /><span v-if="dropOver&&dropMarker" class="notes-drop-caret" aria-hidden="true" :data-insertion-index="dropMarker.index" :style="{transform:`translate3d(${dropMarker.left}px,${dropMarker.top}px,0)`,height:`${dropMarker.height}px`}" /></span></TextCleanupField>
          <div class="notes-writing-meta"><span>{{draft.body.trim()?draft.body.trim().split(/\s+/).length:0}} words</span><span v-if="grouping==='pointers'">{{lines.length}} {{lines.length===1?'point':'points'}}</span><span v-else>Preview updates as you type</span></div>
          <label class="notes-reference-label"><span>Reference or speaker <small>optional</small></span><input ref="referenceElement" v-model="draft.reference" maxlength="500" aria-label="Notes slide reference" placeholder="Scripture reference or attribution" /></label>
        </section>
        <aside ref="previewPaneElement" class="notes-preview-pane" aria-label="Notes slide design">
          <header class="notes-pane-heading"><div><Monitor :size="15" /><h3>Slide preview</h3></div><span class="notes-preview-live">Private preview</span></header>
          <div class="notes-build-row"><label><Layers :size="13" /><select v-model="grouping" aria-label="Notes slide grouping"><option value="single">One slide</option><option value="pointers">One slide per line</option></select></label><span>{{previewIndex+1}} / {{previewItems.length}}</span></div>
          <div class="notes-preview-stage" aria-label="Slide preview"><PreviewSurface v-if="previewItem" :item="previewItem" :expandable="true" /><div v-if="!draft.body.trim()" class="notes-empty-preview"><EmptyStateIcon subject="output" /><span>Your words take shape here</span></div></div>
          <p v-if="lines.length>100" class="notes-inline-error">Use up to 100 points. The first 100 are previewed.</p>
          <div v-if="previewItems.length>1" class="notes-filmstrip" aria-label="Slide previews">
            <button class="notes-filmstrip-arrow" :disabled="previewIndex===0" aria-label="Previous preview slide" @click="previewIndex--"><ChevronLeft :size="15" /></button>
            <div class="notes-thumbnails"><button v-for="entry in thumbnails" :key="entry.item.id" :aria-label="`Preview slide ${entry.index+1}`" :aria-pressed="previewIndex===entry.index" @click="previewIndex=entry.index"><PreviewSurface :item="entry.item" :design-width="1920" thumbnail /><span>{{entry.index+1}}</span></button></div>
            <button class="notes-filmstrip-arrow" :disabled="previewIndex===previewItems.length-1" aria-label="Next preview slide" @click="previewIndex++"><ChevronRight :size="15" /></button>
          </div>
          <div class="notes-preview-caption"><span>{{grouping==='pointers'?'Each non-empty line becomes a slide.':'Exactly how your slide will appear.'}}</span><span v-if="changesToApply" class="notes-unapplied">Draft changes</span><span v-else><Check :size="11" />Up to date</span></div>
          <div v-if="presentedIndex>=0 && series.length>1" class="notes-output-navigation" role="group" aria-label="Presented workspace slides">
            <span>On screen {{presentedIndex+1}} / {{series.length}}</span><div><button aria-label="Previous presented slide" :disabled="!canPresentChannel||updating||presentedIndex===0" @click="movePresentedSlide(-1)"><ChevronLeft :size="15"/></button><button aria-label="Next presented slide" :disabled="!canPresentChannel||updating||presentedIndex===series.length-1" @click="movePresentedSlide(1)"><ChevronRight :size="15"/></button></div>
          </div>
          <section class="notes-appearance" aria-label="Slide appearance settings">
            <button class="notes-appearance-heading" aria-label="Slide appearance" :aria-expanded="styleOpen" @click="styleOpen=!styleOpen"><span><Settings2 :size="14" />Slide appearance</span><span>{{backgroundName}}<ChevronDown :size="14" :class="{'is-expanded':styleOpen}" /></span></button>
            <Transition name="notes-appearance-reveal"><div v-if="styleOpen" class="notes-properties-collapse"><div class="notes-properties-clip"><div class="notes-properties">
              <div class="notes-property-row"><span>Background</span><BackgroundPresetPicker v-model="draft.background" :disabled="!canEdit" /></div>
              <div class="notes-property-row"><label for="notes-type-size">Text size</label><select id="notes-type-size" v-model="textSize" aria-label="Notes text size"><option value="sm">Small</option><option value="md">Medium</option><option value="lg">Large</option><option value="xl">Extra large</option><option value="2xl">Display</option></select></div>
              <div class="notes-property-row"><span>Alignment</span><div class="notes-property-align" role="group" aria-label="Text alignment"><button :aria-pressed="textAlign==='left'" aria-label="Align left" @click="setAlignment('left')"><AlignLeft :size="15" /></button><button :aria-pressed="textAlign==='center'" aria-label="Align center" @click="setAlignment('center')"><AlignCenter :size="15" /></button><button :aria-pressed="textAlign==='right'" aria-label="Align right" @click="setAlignment('right')"><AlignRight :size="15" /></button></div></div>
              <div class="notes-property-row"><span>Image</span><button class="notes-property-image" @click="imagePickerOpen=true"><Image :size="14" />{{draft.background?.kind==='image'?'Change image':'Choose image'}}</button></div>
              <label v-if="draft.background?.kind==='image'||draft.background?.kind==='video'" class="notes-property-row"><span>Dimming</span><input v-model.number="draft.background.overlayOpacity" type="range" min="0" max="0.9" step="0.05" aria-label="Notes background dimming" /></label>
            </div></div></div></Transition>
          </section>
        </aside>
      </div>
      <footer class="notes-footer">
        <div class="notes-footer-status" role="status"><Check v-if="notice" :size="13" /><span>{{notice||'Draft saved privately. Present when ready.'}}</span><button v-if="insertionUndo" class="notes-undo-insertion" :disabled="!canEdit" aria-label="Undo transcript insertion" @click="undoInsertion">Undo</button></div>
        <div class="notes-footer-actions">
          <label v-if="canPresentChannel" class="notes-present-target"><span>Present in</span><select v-model="presentTarget" aria-label="Notes presentation scene" :disabled="updating"><option v-if="!presentTarget" value="" disabled>Choose a scene</option><option v-for="target in presentTargets" :key="target.id" :value="target.id">{{target.label}}</option></select></label>
          <button class="notes-update-button" :disabled="!canUpdate" :title="'Update slides · ' + keyLabel('mod+enter')" @click="updateSlides"><LoaderCircle v-if="updating&&!presenting" :size="15" class="notes-spin" /><Check v-else :size="15" />{{updating&&!presenting?'Updating…':previewItems.length>1?'Update slides':'Update slide'}}</button>
          <button v-if="canPresentChannel" class="notes-present-button" :disabled="!canPresentNote" :title="'Present now · ' + keyLabel('mod+shift+enter')" @click="presentNow"><LoaderCircle v-if="presenting" :size="15" class="notes-spin" /><ArrowUpRight v-else :size="15" />{{presenting?'Presenting…':'Present now'}}</button>
        </div>
      </footer>
    </DialogContent>
  </Dialog>
  <MediaImagePicker v-model:open="imagePickerOpen" :selected-path="draft.background?.src" :accepted-kinds="['image']" title="Choose a slide background" @select="chooseImage" />
  <NotesRecapDialog v-if="recapOpen && open" :open="recapOpen" :endpoint="endpoint" :transcript="transcript" :selection="recapSelection" :title="draft.title" :reference="draft.reference" :can-edit="canEdit" :initial-tab="recapSelection?'notes':'share'" @update:open="closeRecap" @generated="applyGeneratedNote" />
</template>

<style scoped>
.notes-workspace-title{font-size:17px;letter-spacing:-.25px;font-weight:500;overflow-wrap:anywhere}

.notes-output-navigation{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;font-size:11px;color:var(--text-muted);padding:10px 0;border-top:1px solid var(--border-hair)}.notes-output-navigation>div{display:flex;gap:6px}
.notes-footer{flex-wrap:wrap}

.notes-method-field { display: grid; gap: 8px; grid-column: 1 / -1; }
.notes-method-field > span { font-size: 12px; color: var(--text-muted); }
:global(.notes-workspace-dialog) { width:min(1460px, var(--workspace-dialog-available-width, calc(100vw - 32px)));max-width:var(--workspace-dialog-available-width, calc(100vw - 32px));height:calc(100dvh - 32px);max-height:calc(100dvh - 32px);padding:0!important;gap:0;overflow:hidden;border-radius:var(--radius-dialog);background:var(--surface-1);box-shadow:var(--shadow-dialog);transition-property:opacity,transform;container-type:inline-size;container-name:notes-dialog; }
.notes-header { display:flex;flex-direction:row;align-items:center;gap:13px;padding:20px 54px 19px 26px;flex:0 0 auto;border-bottom:1px solid #ffffff0d; }
.notes-heading-icon { display:grid;place-items:center;width:40px;height:40px;flex-shrink:0;border:1px solid var(--selection-border);border-radius:11px;background:linear-gradient(145deg,var(--selection-fill),var(--selection-fill));color:var(--accent); }
.notes-heading-copy { min-width:0; }.notes-heading-copy :deep([data-slot="dialog-title"]) { font-size:17px;letter-spacing:-.25px;font-weight:500; }.notes-heading-copy :deep([data-slot="dialog-description"]) { color:#9299a6;font-size:11px;margin-top:5px; }
.notes-header-actions { display:flex;align-items:center;gap:8px;margin-left:auto; }.notes-save-state { display:flex;align-items:center;gap:6px;color:#8d99a6;font-size:10px;white-space:nowrap;margin-right:8px; }
button:where(:not(.notes-header-button)) { display:inline-flex;align-items:center;justify-content:center;gap:var(--control-gap);padding:var(--control-padding);min-height:var(--control-height);border:1px solid var(--border-hair);border-radius:var(--radius-control);font-size:var(--control-font-size);line-height:var(--control-line-height);color:var(--text-primary);background:var(--surface-2);cursor:pointer;transition:background .15s,border-color .15s,color .15s; }button:where(:not(.notes-header-button)):disabled { opacity:.38;cursor:not-allowed; }button:where(:not(.notes-header-button):not(:disabled):hover) { background:var(--surface-3);border-color:var(--border-glow);color:var(--text-primary); }button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible { outline:2px solid var(--accent);outline-offset:2px; }
.notes-live-dot { display:inline-block;width:5px;height:5px;flex-shrink:0;border-radius:50%;background:#8ec9a6;box-shadow:0 0 0 3px #8ec9a610; }
.notes-workspace.is-restoring { visibility:hidden; }
.notes-workspace { display:grid;grid-template-columns:minmax(240px,.72fr) minmax(300px,.96fr) minmax(360px,1.05fr);flex:1;min-height:0;overflow:hidden; }
.notes-create-selection{font-size:10px;padding:8px;white-space:nowrap}.notes-insert-actions{flex-wrap:wrap}.notes-phrase-menu{width:224px;max-width:calc(100vw - 24px);padding:6px;border:1px solid var(--border-glow);border-radius:var(--radius-menu);background:var(--overlay-surface);color:var(--text-primary);box-shadow:var(--shadow-menu)}.notes-phrase-menu [role=menuitem]{display:flex;align-items:center;gap:10px;min-height:36px;padding:8px 10px;border-radius:var(--radius-control);font-size:12px;line-height:18px;cursor:default;outline:none}.notes-phrase-menu [data-highlighted]{background:var(--surface-3)}.notes-phrase-menu svg{flex-shrink:0;width:16px;height:16px}.notes-phrase-menu [data-disabled]{opacity:.4}
.notes-writing-pane,.notes-preview-pane,.notes-transcript-pane { display:flex;flex-direction:column;min-width:0;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin; }.notes-writing-pane { padding:22px 26px 24px;gap:20px; }.notes-preview-pane { padding:22px 25px 24px;border-left:1px solid #ffffff0b;background:#121418;gap:16px; }.notes-transcript-pane { border-right:1px solid #ffffff0b;padding:22px 18px 0;background:#15171a;gap:14px; }
.notes-pane-heading { display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:22px;flex-shrink:0; }.notes-pane-heading>div { display:flex;align-items:center;gap:8px;color:#aab4c2; }.notes-pane-heading h3 { font-size:12px;font-weight:600;color:#e0e5ec; }.notes-small-label { font-size:8px;font-weight:600;letter-spacing:1.15px;color:#687482; }.notes-connected { display:flex;align-items:center;gap:5px;font-size:9px;color:#9fd3b5;margin-left:3px; }.notes-icon-button { width:32px;height:32px;padding:0;flex-shrink:0; }.notes-preview-live { display:flex;align-items:center;gap:5px;font-size:9px;color:#8d9e97;white-space:nowrap; }.notes-preview-live i { width:5px;height:5px;background:#85aa96;border-radius:50%; }
label { display:flex;flex-direction:column;gap:7px;min-width:0;color:#a6adb9;font-size:10px; }select { cursor:pointer; }
.notes-title-label>span,.notes-body-label>span,.notes-reference-label>span { font-weight:500; }
.notes-layout-switch { display:flex;align-items:center;gap:3px;padding:3px;border:1px solid #ffffff0c;background:#111316;border-radius:8px;flex-shrink:0; }.notes-layout-switch button { padding:7px 4px;flex:1;border:1px solid transparent;background:none;font-size:10px;white-space:nowrap; }.notes-layout-switch button[aria-pressed="true"] { background:var(--selection-fill);border-color:var(--selection-border);color:var(--accent); }.notes-layout-switch button:disabled { opacity:.45; }
.notes-body-label { flex:1;min-height:160px;gap:9px; }.notes-body-label textarea { resize:none;min-height:155px;flex:1; }.notes-body-label textarea::placeholder { color:#66717e; }.notes-writing-meta { display:flex;justify-content:space-between;gap:8px;font-size:9px;color:#77818e;margin-top:-10px;flex-shrink:0; }.notes-reference-label { flex-shrink:0; }.notes-reference-label>span { display:flex;gap:6px;align-items:baseline; }.notes-reference-label small { font-size:9px;color:#626d7c;font-weight:400; }
.notes-body-editor{position:relative;display:flex;flex:1;min-height:155px;min-width:0}.notes-body-editor textarea{width:100%;min-width:0}
/* A drag-only surface keeps Chromium from also auto-scrolling the native
   textarea. Regular typing and external text drops keep their native behavior. */
.notes-drop-surface{position:absolute;inset:0;z-index:1;border-radius:inherit}
.notes-drop-caret{position:absolute;top:0;left:-1px;width:2px;border-radius:1px;background:var(--accent);box-shadow:0 0 6px color-mix(in srgb,var(--accent) 24%,transparent);pointer-events:none;z-index:2;animation:notes-drop-appear 100ms ease-out}
.notes-drop-caret::before,.notes-drop-caret::after{content:'';position:absolute;left:-2px;width:6px;height:2px;border-radius:1px;background:inherit}.notes-drop-caret::before{top:0}.notes-drop-caret::after{bottom:0}
@keyframes notes-drop-appear{from{opacity:0}to{opacity:1}}
.notes-build-row { display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:10px;color:#7f8a99;flex-shrink:0; }.notes-build-row label { display:flex;flex-direction:row;align-items:center;gap:7px; }.notes-build-row select { width:auto; }.notes-build-row>span { font-variant-numeric:tabular-nums; }
.notes-preview-stage { position:relative;padding:5px;background:#1d2026;border:1px solid #ffffff13;border-radius:11px;box-shadow:0 16px 35px #0004;flex-shrink:0; }.notes-preview-stage :deep(.aspect-video) { border-radius:6px;border-color:#ffffff0a; }.notes-empty-preview { pointer-events:none;position:absolute;inset:5px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;color:#d2dde8b3;font-size:12px;border-radius:6px;background:#080c1490;backdrop-filter:blur(3px); }
.notes-preview-caption { display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:9px;color:#727e8d;margin-top:-4px;flex-shrink:0; }.notes-preview-caption>span:last-child { display:flex;align-items:center;gap:4px;white-space:nowrap;color:#8ea69a; }.notes-preview-caption .notes-unapplied { color:#c7b78b!important; }
.notes-filmstrip { display:flex;gap:7px;align-items:center;flex-shrink:0; }.notes-filmstrip-arrow { width:23px;height:40px;padding:0;border:0;background:transparent;flex-shrink:0; }.notes-thumbnails { display:flex;gap:7px;flex:1;min-width:0; }.notes-thumbnails>button { position:relative;display:block;min-width:0;flex:1;padding:2px;border-radius:5px;border-color:#ffffff14;overflow:hidden; }.notes-thumbnails>button[aria-pressed="true"] { border-color:var(--selection-border);box-shadow:0 0 0 1px var(--selection-border); }.notes-thumbnails>button>span { position:absolute;bottom:4px;left:5px;font-size:8px;color:#eef5fb;background:#0009;border-radius:2px;padding:0 3px;line-height:13px; }.notes-thumbnails :deep(.aspect-video) { border:0;border-radius:2px;pointer-events:none; }


.notes-transcript-controls { display:flex;flex-direction:column;gap:7px;flex-shrink:0; }.notes-start-row { display:flex;gap:7px;align-items:center; }.notes-listen-button { flex:1;background:#233c3540;border-color:#7cba992e;color:#add3bd; }.notes-input-summary { font-size:9px;color:#7c8796;white-space:nowrap;overflow:hidden;text-overflow:ellipsis; }.notes-audio-settings { display:flex;flex-direction:column;gap:11px;padding:12px;margin-top:3px;background:#101215;border:1px solid #ffffff0d;border-radius:8px; }.notes-hint { color:#6f7c8e;font-size:9px;line-height:1.6; }.notes-text-button { align-self:flex-start;padding:0;border:0;background:transparent!important;color:var(--accent);font-size:10px; }.notes-quiet-button { font-size:9px;padding:5px 7px;border-color:#ffffff0e;background:transparent; }.notes-connection-summary { display:flex;align-items:center;gap:7px;color:#c1cdc8;font-size:10px; }.notes-connection-actions { display:flex;gap:6px;flex-wrap:wrap; }.notes-meter { width:100%;height:3px;background:#ffffff0b;border-radius:5px;overflow:hidden; }.notes-meter i { display:block;height:100%;background:#86c6ad;transition:width .12s; }
.notes-live-words { padding:0;flex-shrink:0; }.notes-live-words>span { display:flex;align-items:center;gap:6px;font-size:8px;text-transform:uppercase;letter-spacing:.7px;color:var(--accent); }.notes-live-words p { font-size:11px;line-height:1.65;color:#c8d5df;margin-top:7px;min-height:34px;max-height:100px;overflow:auto; }.notes-scripture { padding:10px 11px;border:1px solid #82bca12b;background:#82bca106;border-radius:7px;flex-shrink:0; }.notes-scripture>div { display:flex;justify-content:space-between;align-items:center;gap:5px; }.notes-scripture strong { font-size:12px;color:#b4d7c4; }.notes-scripture>p { font-size:10px;line-height:1.6;color:#9caaa7;margin-top:7px;max-height:70px;overflow:auto; }
.notes-transcript-copy { display:flex;align-items:center;justify-content:space-between;font-size:9px;color:#778292;flex-shrink:0;padding-top:3px; }.notes-transcript { flex:1;min-height:140px;overflow-y:auto;scrollbar-width:thin;display:flex;flex-direction:column;gap:6px;padding:2px; }
.notes-transcript-pane { overflow:hidden; }
.notes-transcript-heading { flex-wrap:wrap;gap:8px; }
.notes-transcript-heading .notes-listen-trigger { padding:0 10px; }
.notes-transcript-actions { display:flex;align-items:center;gap:10px; }
.notes-transcript-actions .notes-icon-button { padding:0;border:0;background:transparent; }
.notes-phrase { display:flex;align-items:flex-start;gap:10px;width:100%;flex-shrink:0;padding:10px 11px;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--text-primary);font-size:12px;line-height:1.8; }
.notes-phrase>span { flex:1;min-width:0; }
.notes-phrase:hover:not(:disabled) { background:var(--bg-hover); }
.notes-phrase-check { margin-top:4px;flex-shrink:0;visibility:hidden; }
.notes-phrase[aria-pressed="true"] .notes-phrase-check { visibility:visible; }
.notes-transcript-empty { display:flex;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;color:var(--text-muted);font-size:12px;line-height:1.7;padding:24px 10px; }.notes-transcript-empty h4 { max-width:220px;margin:0;color:var(--text-primary);font-size:15px;line-height:1.4;font-weight:600;letter-spacing:-.2px; }.notes-transcript-empty p { max-width:235px;margin:0; }.notes-transcript.is-empty { margin-bottom:18px; }
.notes-insert-actions { display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-left:auto; }
.notes-insert-actions>button { font-size:var(--control-font-size);padding:var(--control-padding); }
.notes-insert-button:not(:disabled) { color:var(--accent);background:var(--selection-fill);border-color:var(--selection-border); }
.notes-insert-button:hover:not(:disabled) { background:color-mix(in srgb,var(--accent) 16%,transparent); }
.notes-clear-selection { border-color:transparent;background:transparent;color:var(--text-muted); }
.notes-transcript-review { flex-basis:100%;color:var(--text-subtle);font-size:9px; }
.notes-footer-status .notes-undo-insertion { color:var(--accent);background:var(--selection-fill);border-color:var(--selection-border);padding:4px 8px;font-size:10px; }
.notes-insert-footer { display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;padding:12px 0 16px;border-top:1px solid #ffffff0b; }.notes-insert-footer>span { color:var(--text-muted);font-size:9px; }.notes-insert-footer>button { margin-left:auto;font-size:10px;padding:7px 9px; }
.notes-footer { display:flex;align-items:center;justify-content:space-between;gap:16px;padding:15px 26px;border-top:1px solid #ffffff0d;background:#1b1d22;flex:0 0 auto; }.notes-footer-status { display:flex;align-items:center;gap:7px;color:#8593a4;font-size:10px;min-width:0; }.notes-footer-status svg { color:#9ec8ae;flex-shrink:0; }.notes-footer-actions { display:flex;align-items:center;gap:14px;flex-shrink:0; }.notes-shortcut { color:var(--text-muted);font-size:10px;white-space:nowrap; }.notes-update-button { min-width:123px;background:#ddfb73!important;color:#182013!important;border-color:#ddfb73;box-shadow:inset 0 1px #ffffff50;font-size:12px;font-weight:600;padding:10px 14px; }.notes-update-button:not(:disabled):hover { background:#e7ffa1!important; }.notes-update-button:disabled { opacity:.4; }
.notes-error-banner { display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 26px;background:#b84e4e12;border-bottom:1px solid #b84e4e25;color:#f4aaaa;font-size:11px;flex-shrink:0; }.notes-inline-error { color:#efaaa9;font-size:10px;line-height:1.5; }.notes-loading { display:flex;flex:1;align-items:center;justify-content:center;gap:12px;color:#8493a5;font-size:12px; }.notes-spin { animation:notes-spin 1s linear infinite; }@keyframes notes-spin { to { transform:rotate(360deg); } }
@media(min-width:761px) and (max-width:1220px) { .notes-workspace { grid-template-columns:minmax(210px,.7fr) minmax(260px,.95fr) minmax(300px,1.05fr); }.notes-writing-pane { padding:20px 17px; }.notes-preview-pane { padding:20px 17px; }.notes-transcript-pane { padding:20px 14px 0; }.notes-layout-switch button { font-size:10px;gap:4px;flex-direction:column; }.notes-save-state { display:none; } }
@media(max-width:960px) and (min-width:761px) { :global(.notes-workspace-dialog) { max-width:calc(100vw - 24px); }.notes-workspace { grid-template-columns:220px minmax(250px,1fr); }.notes-preview-pane { grid-column:2;border-top:1px solid #ffffff0b;overflow:visible; }.notes-transcript-pane { grid-row:1/3; }.notes-workspace { overflow-y:auto; }.notes-writing-pane { min-height:410px;overflow:visible; }.notes-preview-stage { max-width:410px;width:100%;align-self:center; }.notes-header { padding:18px 48px 17px 20px; }.notes-save-state { display:none; } }
@media(max-width:760px) { :global(.notes-workspace-dialog) { width:100%;max-width:calc(100vw - 16px);height:calc(100dvh - 24px);max-height:calc(100dvh - 24px);border-radius:var(--radius-dialog); }.notes-header { padding:15px 44px 13px 16px;gap:10px; }.notes-heading-icon { width:33px;height:33px;border-radius:8px; }.notes-heading-copy :deep([data-slot="dialog-title"]) { font-size:14px; }.notes-heading-copy :deep([data-slot="dialog-description"]) { font-size:9px;line-height:1.4;max-width:210px;margin-top:3px; }.notes-header-actions { display:flex; }.notes-save-state { display:none; }.notes-workspace { display:flex;flex-direction:column;overflow-y:auto; }.notes-writing-pane,.notes-preview-pane,.notes-transcript-pane { display:flex;flex-shrink:0;height:auto;overflow:visible;border:0;border-bottom:1px solid var(--border-hair);padding:18px; }.notes-writing-pane { min-height:520px; }.notes-transcript { flex:none;height:280px; }.notes-writing-pane { gap:17px; }.notes-body-label { min-height:160px; }.notes-body-label textarea { resize:none;min-height:155px;flex:1; }.notes-preview-pane { gap:15px; }.notes-transcript-pane { gap:12px; }.notes-insert-footer { padding-bottom:0; }.notes-layout-switch button { font-size:10px; }.notes-footer { gap:10px;padding:12px 15px; }.notes-footer-status { font-size:9px;line-height:1.5; }.notes-shortcut { display:none; }.notes-footer-actions { gap:0; }.notes-update-button { min-width:112px;padding:9px 10px;font-size:11px; }.notes-error-banner { padding:9px 16px;font-size:10px; }.notes-empty-preview { font-size:11px; } }
@media(prefers-reduced-motion:reduce) { *,*::before,*::after { animation:none!important;transition:none!important; } }
@container notes-dialog (max-width: 1180px) {
  .notes-workspace { grid-template-columns:minmax(200px,.7fr) minmax(240px,.95fr) minmax(270px,1.02fr); }
  .notes-writing-pane, .notes-preview-pane { padding:18px 16px; }
  .notes-transcript-pane { padding:18px 14px 0; }
  .notes-layout-switch button { font-size:10px;gap:4px;flex-direction:column; }
  .notes-save-state { display:none; }
}
@container notes-dialog (max-width: 900px) {
  .notes-workspace { grid-template-columns:216px minmax(240px,1fr);overflow-y:auto; }
  .notes-preview-pane { grid-column:2;border-left:0;border-top:1px solid #ffffff0b;overflow:visible; }
  .notes-transcript-pane { grid-row:1/3; }
  .notes-writing-pane { min-height:380px;overflow:visible; }
  .notes-preview-stage { max-width:390px;width:100%;align-self:center; }
  .notes-header { padding:16px 48px 15px 18px; }
}






.notes-start-row > button { flex:1; }


.notes-layout-switch button[aria-pressed="true"] { box-shadow:none; }


.notes-listen-button { background:var(--surface-3); color:var(--text-primary); border-color:var(--border-hair); }


.notes-heading-icon { background:var(--surface-3); border-color:var(--border-hair); color:var(--text-primary); }

.notes-thumbnails>button[aria-pressed="true"] { border-color:var(--accent); box-shadow:none; }
.notes-text-button { color:var(--accent); }


button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible { outline-color:var(--accent); }

:global(.notes-listen-popover.panel) { width:344px; max-width:calc(100vw - 24px); max-height:var(--reka-popover-content-available-height,calc(100dvh - 24px)); overflow-y:auto; display:grid; gap:16px; padding:18px; border:1px solid var(--border-glow); border-radius:var(--radius-menu); background:var(--overlay-surface); color:var(--text-primary); box-shadow:var(--shadow-menu); }
.notes-header-button { height:var(--control-height); padding:0 12px; gap:var(--control-gap); font-size:var(--control-font-size); line-height:var(--control-line-height); border-radius:var(--radius-control); }
.notes-listen-trigger.is-listening { color:#82d6af; border-color:#82d6af40; background:#82d6af0c; }
.nl-heading { display:flex; align-items:center; gap:10px; }
.nl-heading h3 { font-size:14px; font-weight:600; }
.nl-brand { display:grid; place-items:center; width:34px; height:34px; border-radius:11px; color:var(--accent); background:var(--selection-fill); }
.nl-heading .nl-icon { margin-left:auto; border:0; background:transparent; padding:6px; }
.nl-mode { font-size:9px; color:var(--text-muted); }
.nl-field { display:grid; gap:8px; font-size:11px; color:var(--text-muted); }

.nl-summary { display:flex; align-items:center; gap:10px; padding:12px; border-radius:12px; background:var(--surface-2); }
.nl-summary > div { display:grid; gap:4px; min-width:0; }
.nl-summary span { font-size:12px; }
.nl-summary small { font-size:10px; color:var(--text-muted); overflow-wrap:anywhere; }
.nl-primary { background:var(--accent); color:var(--accent-foreground); border-color:transparent; min-height:36px; border-radius:var(--radius-control); }
.nl-primary:not(:disabled):hover { background:var(--accent); color:#222912; filter:brightness(1.04); }
.nl-transcript { padding:13px; background:#0002; border-radius:12px; max-height:150px; overflow:auto; }
.nl-transcript small,.nl-hint { font-size:10px; color:var(--text-muted); line-height:1.5; }
.nl-transcript p { font-size:13px; line-height:1.65; margin-top:7px; }
.nl-status,.nl-footer,.nl-footer>span { display:flex; align-items:center; gap:8px; font-size:11px; color:var(--text-muted); }
.nl-status>.segmented-meter { max-width:90px; margin-left:auto; }
.nl-footer { padding-top:12px; border-top:1px solid var(--border-hair); justify-content:space-between; }
.nl-availability { display:grid; gap:8px; }
button.nl-quiet { border:0; background:transparent; color:var(--text-muted); padding:0; justify-content:flex-start; }
@media(max-width:760px) { .notes-header { flex-wrap:wrap; }.notes-header-actions { display:flex; flex-basis:100%; justify-content:space-between; }.notes-header-actions .notes-save-state { display:none; } }

/* Compact property inspector: labels stay aligned and options remain close. */
.notes-appearance{border:1px solid var(--border-hair);border-radius:10px;background:var(--surface-1);flex-shrink:0;overflow:hidden}
button.notes-appearance-heading{width:100%;display:flex;justify-content:space-between;gap:12px;padding:12px;border:0;border-radius:0;background:transparent;color:var(--text-primary)}
.notes-appearance-heading>span{display:flex;align-items:center;gap:8px}.notes-appearance-heading>span:last-child{color:var(--text-muted);font-size:11px}.notes-appearance-heading .is-expanded{transform:rotate(180deg)}
.notes-properties{display:grid;gap:12px;padding:14px 12px;border-top:1px solid var(--border-hair)}
.notes-property-row{display:grid;grid-template-columns:90px minmax(0,1fr);gap:12px;align-items:center;font-size:11px;color:var(--text-muted)}
.notes-property-row>label{font:inherit;color:inherit}.notes-property-row>input[type=range]{width:100%;accent-color:var(--accent)}
.notes-property-align{display:flex;gap:3px;padding:3px;width:max-content;border:1px solid var(--border-hair);border-radius:8px;background:var(--surface-2)}.notes-property-align button{width:32px;height:28px;padding:0;border:0;background:transparent}.notes-property-image{justify-content:flex-start}
.notes-transcript-follow{display:flex;justify-content:center;min-height:28px;flex-shrink:0;color:var(--text-subtle);font-size:10px;align-items:center}.notes-latest{color:var(--accent);border-radius:20px;padding:5px 12px}
.notes-transcript .notes-live-words{padding:12px 10px;border-top:1px solid var(--border-hair)}.notes-transcript .notes-live-words p{max-height:none;overflow:visible}

.notes-footer-actions{gap:8px;min-width:0}.notes-present-target{display:flex;flex-direction:row;align-items:center;gap:8px;color:var(--text-muted);font-size:11px}.notes-present-target select{width:155px}
.notes-footer .notes-update-button,.notes-footer .notes-present-button{height:36px;min-width:0;padding:0 12px;white-space:nowrap;font-size:12px;box-shadow:none}
.notes-footer .notes-update-button{background:var(--surface-2)!important;color:var(--text-primary)!important;border-color:var(--border-glow)}.notes-footer .notes-update-button:not(:disabled):hover{background:var(--surface-3)!important}
.notes-footer .notes-present-button{background:var(--accent);color:#182013;border-color:transparent;font-weight:600}.notes-footer .notes-present-button:not(:disabled):hover{background:var(--accent-hover);color:#182013}
@media(max-width:1000px){.notes-footer{flex-wrap:wrap}.notes-footer-status{flex:1 1 100%}.notes-footer-actions{width:100%;justify-content:flex-end}.notes-present-target{margin-right:auto}}
@media(max-width:760px){.notes-footer-actions{flex-wrap:wrap}.notes-present-target{flex:1 1 100%}.notes-present-target select{flex:1;width:auto}.notes-footer-actions>button{flex:1}.notes-property-row{grid-template-columns:76px minmax(0,1fr)}}

.notes-phrase[draggable=true]{cursor:grab;user-select:none}.notes-phrase[draggable=true]:active{cursor:grabbing}
.notes-phrase-grip{flex-shrink:0;margin-top:4px;opacity:.35;transition:opacity 160ms}.notes-phrase:hover .notes-phrase-grip,.notes-phrase:focus-visible .notes-phrase-grip,.notes-phrase[aria-pressed=true] .notes-phrase-grip{opacity:1}
.notes-body-label.is-drop-target textarea{border-color:var(--accent);box-shadow:0 0 0 3px var(--selection-fill);background:color-mix(in srgb,var(--accent) 4%,var(--surface-2));scroll-behavior:auto;overscroll-behavior:contain}.notes-body-label.is-drop-target>span{color:var(--accent)}
.notes-transcript{overflow-anchor:none;scroll-behavior:auto}
.notes-properties-collapse{display:grid;grid-template-rows:1fr;opacity:1;transition:grid-template-rows 200ms cubic-bezier(.2,.8,.2,1),opacity 160ms ease}
.notes-properties-clip{min-height:0;overflow:hidden}.notes-appearance-reveal-enter-from,.notes-appearance-reveal-leave-to{grid-template-rows:0fr;opacity:0}
@media(pointer:coarse){.notes-header{padding-right:60px}}
/* A short window must scroll the workspace, not compress its editor between
   the header and publishing controls until there is no writing area left. */
:global(.notes-workspace-dialog.workspace-dialog-short) { display:block; overflow-y:auto; }
:global(.notes-workspace-dialog.workspace-dialog-short .notes-workspace) { min-height:420px; overflow:visible; }
:global(.notes-workspace-dialog.workspace-dialog-short .notes-writing-pane),
:global(.notes-workspace-dialog.workspace-dialog-short .notes-preview-pane),
:global(.notes-workspace-dialog.workspace-dialog-short .notes-transcript-pane) { height:auto; overflow:visible; }
:global(.notes-workspace-dialog.workspace-dialog-short .notes-transcript) { flex:none; height:clamp(140px,40dvh,260px); overflow-y:auto; }
</style>

<style scoped>
@media(pointer:coarse){.notes-workspace button:not(.notes-phrase),.notes-listen-popover button{min-height:44px}.notes-icon-button{min-width:44px}}
</style>
