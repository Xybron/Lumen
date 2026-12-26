<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { MoreHorizontal, Plus, AudioLines, ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronDown, ChevronLeft, ChevronRight, Clipboard, Copy, Download, FileText, Images, LayoutTemplate, LoaderCircle, Megaphone, Palette, Pencil, Share2, Sparkles, X } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useWorkspaceNavigationGuard } from '@/composables/useWorkspaceDock';
import { recapText } from '../../../../shared/recap.js';
import { socialCaption, socialCards } from '../../../../shared/social.js';
import { scriptureLine } from '../../../../shared/social-text.js';
import type { NotesRecap, RecapSummary, RecapBrand, RecapContent, RecapDesign, SocialContent } from '../../../../shared/recap.js';
import type { NotesDocument } from '../../../../shared/notes';
import type { WorkspaceSettingsSnapshot } from '../../../../shared/workspace-settings';
import '@/styles/notes-recap.css';
import RecapDesignPreview from './RecapDesignPreview.vue';
import RecapStyleGrid from './RecapStyleGrid.vue';
import SocialCardFields from './SocialCardFields.vue';
import LumenCredit from '@/components/shell/LumenCredit.vue';
import ProBadge from '@/components/licensing/ProBadge.vue';
import ProTimeHint from '@/components/licensing/ProTimeHint.vue';
import { sampleStyle, type CreativeLook } from '@/lib/creative-sample';
import { useAccessStore } from '@/stores/access';
import { Notice } from '@/components/ui/notice';
import { toast } from 'vue-sonner';
const access=useAccessStore();

const props=defineProps<{open:boolean;endpoint:string;transcript:string;title:string;reference:string;canEdit:boolean;selection?:{ids:number[];text:string};initialTab?:'notes'|'design'|'share'}>();
const emit=defineEmits<{'update:open':[value:boolean];generated:[document:NotesDocument]}>();
const sets=ref<RecapSummary[]>([]);
const selectedSet=ref<string|undefined>();
const sourceTranscript=computed(()=>props.selection?.text??props.transcript);
function recapPath(action=''){return `${props.endpoint}/recap${action}${selectedSet.value?`?set=${encodeURIComponent(selectedSet.value)}`:''}`;}
async function refreshSets(){sets.value=(await request<{recaps:RecapSummary[]}>(`${props.endpoint}/recaps`)).recaps;}
async function switchSet(id:string){if(busy.value||!await save())return;selectedSet.value=id;await load(false);}

const recap=ref<NotesRecap|null>(null),brand=ref<RecapBrand>({name:''}),loading=ref(false),saving=ref(false),busy=ref(false),exporting=ref<Output|null>(null),error=ref(''),warning=ref('');
const studioElement=ref<HTMLElement|null>(null);
type RecapTab='notes'|'design'|'share';
type Output='social'|'images'|'pdf';
type RecapView='recap'|'source'|'new'|'text';
const tab=ref<RecapTab>('notes'),view=ref<RecapView>('recap'),editing=ref(false),sectionIndex=ref(0),whatsapp=ref(true),emojis=ref(true);
const source=ref<'transcript'|'pasted'>('transcript'),pasted=ref(''),metadata=ref({title:'',preacher:'',mainScripture:'',serviceDate:''});
const serviceDetailsOpen=ref(false);
const format=ref<Output>('images'),pageIndex=ref(0),pageCount=ref(0),previewError=ref(''),overfull=ref<number[]>([]),writingSocial=ref(false);
const saved=ref(''),generation=ref(0);
let saveTimer:ReturnType<typeof setTimeout>|undefined,saveTask:Promise<boolean>|undefined,operation:AbortController|undefined,disposed=false;
const shapes=[{id:'portrait',label:'Portrait',ratio:'4:5'},{id:'square',label:'Square',ratio:'1:1'},{id:'story',label:'Story',ratio:'9:16'},{id:'landscape',label:'Landscape',ratio:'16:9'}] as const;
const socialShapes=shapes.slice(0,3),shapeKey=computed<'socialShape'|'shape'>(()=>format.value==='social'?'socialShape':'shape');
const signature=computed(()=>recap.value?JSON.stringify({content:recap.value.content,design:recap.value.design,social:recap.value.social}):'');
const cards=computed(()=>socialCards(recap.value?.social)),cardLabels=computed(()=>cards.value.map(card=>card.label));
// The film shows what each card is: Aa, 01 to 03, a tick for This week and the first scripture's verse.
const firstVerse=computed(()=>/\d+(?::\d+)?/.exec(scriptureLine(recap.value?.social?.scriptures?.refs[0]??'').place)?.[0]??'“”');
const filmGlyphs=computed(()=>cards.value.map(card=>({cover:'Aa',key:String(card.key+1).padStart(2,'0'),week:'✓',scriptures:firstVerse.value})[card.kind]));
// Keep the current page in sight when a long set scrolls.
const filmElement=ref<HTMLElement|null>(null);
watch([pageIndex,pageCount],()=>void nextTick(()=>{
  const film=filmElement.value,page=film?.children[pageIndex.value];if(!film||!page)return;
  const view=film.getBoundingClientRect(),item=page.getBoundingClientRect(),past=(start:number,end:number,from:number,to:number)=>start<from?start-from-8:end>to?end-to+8:0;
  film.scrollBy({left:past(item.left,item.right,view.left,view.right),top:past(item.top,item.bottom,view.top,view.bottom)});
}));
// Sets saved before the Social set existed have no card shape yet.
function normalized(value:NotesRecap|null){if(value&&!value.design.socialShape)value.design.socialShape='portrait';return value;}
const dirty=computed(()=>signature.value!==saved.value),section=computed(()=>recap.value?.content.sections[sectionIndex.value]);
const fullText=computed(()=>recap.value?recapText(recap.value.content,{whatsapp:whatsapp.value,emojis:emojis.value}):'');
const transcriptCount=computed(()=>(source.value==='transcript'?sourceTranscript.value:pasted.value).trim().split(/\s+/).filter(Boolean).length);
const sourceWordCount=computed(()=>recap.value?.source.text.trim().split(/\s+/).filter(Boolean).length??0);
const canGenerate=computed(()=>props.canEdit&&!busy.value&&!loading.value&&(source.value==='transcript'?sourceTranscript.value:pasted.value).trim().length>=40);
const paragraphText=ref(''),pointText=ref('');
function toggleEditing(){
  if(editing.value){editing.value=false;return;}
  paragraphText.value=section.value?.paragraphs.join('\n\n')??'';
  pointText.value=section.value?.points.join('\n')??'';
  editing.value=true;
}
watch([paragraphText,pointText],()=>{
  if(!editing.value||!section.value)return;
  section.value.paragraphs=paragraphText.value.split(/\n\s*\n/).map(s=>s.trim()).filter(Boolean);
  section.value.points=pointText.value.split('\n').map(s=>s.replace(/^\s*[-•]\s*/,'').trim()).filter(Boolean);
},{flush:'sync'});
async function request<T>(path:string,init:RequestInit={}):Promise<T>{
  const response=await fetch(path,{credentials:'include',cache:'no-store',...init,headers:{'content-type':'application/json',...init.headers}}),result=await response.json().catch(()=>null);
  if(!response.ok)throw new Error(result?.error||'The station could not complete this request.');return result as T;
}
async function load(reset=true){
  if(reset)selectedSet.value=undefined;
  operation?.abort();const controller=new AbortController();operation=controller;const token=++generation.value;
  clearTimeout(saveTimer);saved.value='';recap.value=null;loading.value=true;error.value='';warning.value='';view.value='recap';source.value='transcript';pasted.value='';
  metadata.value={title:/^untitled notes?$/i.test(props.title.trim())?'':props.title.slice(0,180),preacher:'',mainScripture:props.reference.slice(0,180),serviceDate:''};serviceDetailsOpen.value=false;sectionIndex.value=0;editing.value=false;tab.value=props.initialTab??'notes';pageIndex.value=0;pageCount.value=0;previewError.value='';overfull.value=[];writingSocial.value=false;
  const results=await Promise.allSettled([request<{recap:NotesRecap|null}>(recapPath(),{signal:controller.signal}),request<WorkspaceSettingsSnapshot>('/api/settings/workspace',{signal:controller.signal}),request<{recaps:RecapSummary[]}>(`${props.endpoint}/recaps`,{signal:controller.signal})]);
  if(disposed||token!==generation.value)return;
  if(results[0].status==='fulfilled'){recap.value=normalized(results[0].value.recap);saved.value=signature.value;if(recap.value){metadata.value={title:recap.value.content.title,preacher:recap.value.content.preacher,mainScripture:recap.value.content.mainScripture,serviceDate:recap.value.content.serviceDate};}}
  else error.value=(results[0].reason as Error).message;
  if(results[1].status==='fulfilled'){const profile=results[1].value.workspace;brand.value={name:profile.name==='Church workspace'?'':profile.name,logo:profile.logo};}else{brand.value={name:''};warning.value='Workspace branding could not be loaded. Reopen this recap before exporting with a church logo.';}
  if(results[2].status==='fulfilled')sets.value=results[2].value.recaps;
  selectedSet.value=recap.value?.id;
  if(reset&&props.selection)view.value='new';
  loading.value=false;
}
async function save():Promise<boolean>{
  clearTimeout(saveTimer);if(saveTask){await saveTask;if(dirty.value)return save();return !error.value;}
  if(!recap.value||!dirty.value)return true;if(!props.canEdit)return false;
  const token=generation.value,url=recapPath(),body=JSON.stringify({revision:recap.value.revision,content:recap.value.content,design:recap.value.design,...(recap.value.social!==undefined?{social:recap.value.social}:{})}),snapshot=signature.value;
  saving.value=true;
  saveTask=(async()=>{try{const result=await request<{recap:NotesRecap}>(url,{method:'PUT',body,signal:AbortSignal.timeout(15000)});if(token!==generation.value||disposed)return false;recap.value!.revision=result.recap.revision;recap.value!.updatedAt=result.recap.updatedAt;saved.value=snapshot;error.value='';return true;}catch(cause){if(token===generation.value)error.value=(cause as Error).message;return false;}finally{if(token===generation.value)saving.value=false;saveTask=undefined;}})();
  return saveTask;
}
async function close(){if(!await save())return;operation?.abort();busy.value=false;exporting.value=null;emit('update:open',false);}
useWorkspaceNavigationGuard(async()=>{if(!props.open)return true;if(!await save())return false;operation?.abort();return true;});
async function generate(){
  if (!access.requirePro('create-share')) return;
  if(!canGenerate.value)return;
  if(!await save())return;
  const token=generation.value,url=recapPath('/generate'),controller=new AbortController();operation=controller;busy.value=true;error.value='';
  try{const result=await request<{recap:NotesRecap;document:NotesDocument}>(url,{method:'POST',signal:controller.signal,body:JSON.stringify({revision:0,newSet:true,source:source.value,...(source.value==='transcript'&&props.selection?{segmentIds:props.selection.ids}:{}),...(source.value==='pasted'?{text:pasted.value}:{}),...metadata.value})});
    if(token!==generation.value||disposed||controller.signal.aborted)return;
    emit('generated',result.document);
    recap.value=normalized(result.recap);selectedSet.value=result.recap.id;void refreshSets().catch(()=>{});saved.value=signature.value;sectionIndex.value=0;editing.value=false;navigate('notes');toast.success('Your recap is ready',{description:'Review the teaching, names and references before sharing.'});
  }catch(cause){if(token===generation.value&&!controller.signal.aborted)error.value=(cause as Error).message;}
  finally{if(token===generation.value&&operation===controller)busy.value=false;}
}
// Writes the Social set with AI, or drafts it from the recap when AI is unavailable.
async function writeSocial(mode:'ai'|'draft'='ai'){
  if(!recap.value||busy.value||!props.canEdit||!access.requirePro('create-share')||!await save())return;
  const token=generation.value,controller=new AbortController();operation=controller;busy.value=true;writingSocial.value=true;error.value='';
  try{const result=await request<{recap:NotesRecap;notice?:string}>(recapPath('/social'),{method:'POST',signal:controller.signal,body:JSON.stringify({revision:recap.value.revision,mode})});
    if(token!==generation.value||disposed||controller.signal.aborted||!recap.value)return;
    // Take the new revision and Social set; keep any edit made while it was writing.
    const base=JSON.parse(saved.value||'{}');recap.value.revision=result.recap.revision;recap.value.updatedAt=result.recap.updatedAt;recap.value.social=result.recap.social;saved.value=JSON.stringify({...base,social:result.recap.social});pageIndex.value=0;
    // The station explains a draft made because AI writing was unavailable.
    if(result.notice)toast.info(result.notice);else toast.success('Your Social set is ready',{description:'Check the wording and references before posting.'});
  }catch(cause){if(token===generation.value&&!controller.signal.aborted)error.value=(cause as Error).message;}
  finally{if(token===generation.value&&operation===controller){busy.value=false;writingSocial.value=false;}}
}
function updateSocial(social:SocialContent){if(recap.value&&props.canEdit)recap.value.social=social;}
function cancel(){operation?.abort();busy.value=false;writingSocial.value=false;exporting.value=null;toast('Cancelled',{description:'Your saved recap is unchanged.'});}
function turn(index:number){pageIndex.value=Math.max(0,Math.min(pageCount.value-1,index));}
function showView(destination:RecapView){
  view.value=destination;
  void nextTick(()=>{
    // A destination replaces the previous view. Never scroll through the source form
    // to reach the recap, and do not animate past unrelated content.
    studioElement.value?.scrollTo({top:0,behavior:'instant'});
    studioElement.value?.querySelector<HTMLElement>('[data-recap-focus]')?.focus({preventScroll:true});
  });
}
let optionsDestination:RecapView|null=null;
function selectCreativeOption(destination:RecapView){optionsDestination=destination;showView(destination);}
function closeCreativeOptions(event:Event){if(!optionsDestination)return;event.preventDefault();showView(optionsDestination);optionsDestination=null;}
function navigate(destination:RecapTab){tab.value=destination;showView('recap');}
function chooseFormat(output:Output){if(format.value!==output){format.value=output;pageIndex.value=0;overfull.value=[];}if(output==='social'&&recap.value&&!recap.value.social&&props.canEdit&&!busy.value)void writeSocial();}
function design(output:Output){navigate('design');chooseFormat(output);}
function previewText(){tab.value='share';showView('text');}
async function copy(){if(!await save())return;try{await navigator.clipboard.writeText(fullText.value);toast.success('Full recap copied',{description:'Paste it into WhatsApp or your social platform.'});}catch{error.value='Clipboard access is unavailable. Select and copy the text below.';previewText();}}
async function copyCaption(){if(!recap.value?.social||!await save())return;try{await navigator.clipboard.writeText(socialCaption(recap.value.social));toast.success('Caption copied',{description:'Post it with your Social cards.'});}catch{error.value='Clipboard access is unavailable. Copy the caption from its field in Design.';design('social');}}
async function download(output:Output){
  if(exporting.value||!recap.value||!await save())return;
  const token=generation.value,controller=new AbortController();operation=controller;exporting.value=output;error.value='';
  try{const response=await fetch(recapPath('/export'),{method:'POST',signal:controller.signal,headers:{'content-type':'application/json'},body:JSON.stringify({revision:recap.value.revision,format:output})});if(!response.ok){const value=await response.json().catch(()=>null);throw new Error(value?.error||'Export failed. Please try again.');}
    const blob=await response.blob();if(token!==generation.value||controller.signal.aborted||disposed)return;
    const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=`${recap.value.content.title.replace(/[/\\:*?"<>|]/g,'').slice(0,70)||'Service recap'}${output==='pdf'?'.pdf':output==='social'?'-social.zip':'-images.zip'}`;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
    if(output==='pdf')toast.success('Study notes PDF downloaded');else toast.success(output==='social'?'Social cards downloaded':'Carousel downloaded',{description:output==='social'?'A ZIP of the cards, with the post caption.':'A ZIP of numbered PNG images.'});
  }catch(cause){if(token===generation.value&&!controller.signal.aborted)error.value=(cause as Error).message;}
  finally{if(token===generation.value&&operation===controller)exporting.value=null;}
}
function chooseLook(look:CreativeLook){if(recap.value&&props.canEdit)Object.assign(recap.value.design,look);}
function updateDesign(key:keyof RecapDesign,value:RecapDesign[keyof RecapDesign]){if(recap.value&&props.canEdit)(recap.value.design as any)[key]=value;}
function updateMetadata(key:'title'|'preacher'|'mainScripture'|'serviceDate',event:Event){if(recap.value)recap.value.content[key]=(event.target as HTMLInputElement).value;}
function mutateContent(callback:(content:RecapContent)=>void){if(recap.value&&props.canEdit)callback(recap.value.content);}
watch(()=>[props.open,props.endpoint] as const,([open])=>{if(open)void load();else{operation?.abort();generation.value++;}},{immediate:true});
watch(signature,()=>{if(loading.value||!recap.value)return;clearTimeout(saveTimer);if(dirty.value)saveTimer=setTimeout(()=>void save(),800);});
onBeforeUnmount(()=>{disposed=true;generation.value++;operation?.abort();clearTimeout(saveTimer);});
</script>

<template>
  <Dialog :open="open" @update:open="value=>{if(!value)void close()}">
    <DialogContent class="recap-dialog" :avoid-dock="false" :show-close-button="false" @interact-outside.prevent @escape-key-down.prevent>
      <div ref="studioElement" class="recap-studio" :class="{ 'recap-entry': !recap }">
        <header class="recap-top"><div class="recap-breadcrumb"><button class="recap-icon" aria-label="Back to Notes" @click="close"><ArrowLeft :size="18" /></button><span>{{title||'Notes'}}</span><ChevronRight :size="13" /><strong>{{recap?'Creatives':'Create & share'}}</strong></div><div class="recap-top-status"><span v-if="recap" role="status"><LoaderCircle v-if="saving" :size="13" class="recap-spin" /><Check v-else-if="!dirty" :size="13" />{{saving?'Saving…':dirty?'Unsaved changes':'Saved privately'}}</span><button class="recap-icon" aria-label="Close recap" @click="close"><X :size="18" /></button></div></header>
        <template v-if="!recap"><DialogTitle class="sr-only">Create &amp; share</DialogTitle><DialogDescription class="sr-only">Create a recap from your service transcript, ready to review and share as text, images or a PDF.</DialogDescription></template>
        <div v-if="loading" class="recap-loading" role="status"><LoaderCircle :size="24" class="recap-spin" />Opening your recap…</div>
        <template v-else>
          <header v-if="recap" class="recap-heading">
            <div class="recap-heading-title"><DialogTitle :class="{'sr-only':sets.length>1}">{{recap.content.title}}</DialogTitle>
              <select v-if="sets.length>1" class="recap-set-picker" aria-label="Saved creative set" :value="selectedSet" :disabled="busy||saving" @change="switchSet(($event.target as HTMLSelectElement).value)"><option v-for="set in sets" :key="set.id" :value="set.id">{{set.title}} · {{new Date(set.generatedAt).toLocaleDateString()}}</option></select>
              <DialogDescription :class="{'sr-only':!recap.content.preacher&&!recap.content.mainScripture}">{{[recap.content.preacher,recap.content.mainScripture].filter(Boolean).join(' · ') || 'Saved creative set'}}</DialogDescription>
            </div>
            <DropdownMenu><DropdownMenuTrigger as-child><button class="recap-icon" aria-label="Creative options" :disabled="busy"><MoreHorizontal :size="19"/></button></DropdownMenuTrigger><DropdownMenuContent align="end" class="w-48" @close-auto-focus="closeCreativeOptions"><DropdownMenuItem v-if="canEdit" @select="selectCreativeOption('new')"><Plus :size="15"/>New creative set<ProBadge feature="create-share"/></DropdownMenuItem><DropdownMenuItem @select="selectCreativeOption('source')"><AudioLines :size="15"/>Transcript source</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
          </header>
          <Notice v-if="error" class="recap-alert" :message="error"><template #actions><button v-if="dirty&&!saving" type="button" @click="save">Retry save</button><button v-if="!dirty&&!busy" type="button" @click="load(false)">Reload</button></template></Notice>
          <Notice v-if="warning" class="recap-alert" tone="warning" :message="warning" />
          <div v-if="recap" class="recap-toolbar">
            <nav class="recap-segment" aria-label="Recap workspace">
              <button :aria-pressed="view==='recap'&&tab==='notes'" :disabled="busy" @click="navigate('notes')"><FileText :size="15" />Notes</button>
              <button :aria-pressed="view==='recap'&&tab==='design'" :disabled="busy" @click="navigate('design')"><LayoutTemplate :size="15" />Design</button>
              <button :aria-pressed="(view==='recap'||view==='text')&&tab==='share'" :disabled="busy" @click="navigate('share')"><Share2 :size="15" />Share</button>
            </nav>
            <button v-if="view==='source'||view==='new'" class="recap-quiet" :disabled="busy" @click="navigate(tab)"><ArrowLeft :size="15" />Back to recap</button>
          </div>
          <section v-if="recap&&view==='source'" class="recap-source-reader">
            <div class="recap-view-heading"><div><h2 tabindex="-1" data-recap-focus>Transcript source</h2><p>The original words used to create this recap.</p></div><button v-if="canEdit" @click="showView('new')"><Sparkles :size="16" />Create a new recap</button></div>
            <div class="recap-source-caption"><span><AudioLines :size="16" />{{sourceWordCount.toLocaleString()}} words · {{recap.source.phrases?`${recap.source.phrases} captured ${recap.source.phrases===1?'phrase':'phrases'}`:'Pasted transcript'}}</span><span>Created {{new Date(recap.generatedAt).toLocaleDateString()}}</span></div>
            <pre aria-label="Original transcript">{{recap.source.text}}</pre>
          </section>
          <section v-if="!recap||view==='new'" class="recap-source recap-editorial">
            <aside class="recap-editorial-intro">
              <img src="/images/lumen-recap-prism.webp" alt="" class="recap-editorial-art"/>
              <div class="recap-editorial-copy"><h2>The words behind<br/>the recap.</h2><p>Your message, ready to revisit <br/>and share.</p></div>
              <div class="recap-editorial-outputs" aria-label="Available creative formats"><span><Copy :size="13"/>Text</span><span><Images :size="13"/>Images</span><span><FileText :size="13"/>Study notes</span></div>
            </aside>
            <div class="recap-source-form">
              <div><h3 tabindex="-1" data-recap-focus>{{selection?'Create from selection':recap?'New creative set':'Create & share'}}</h3><p class="recap-entry-subtitle">{{selection?'Turn the selected words into something to share.':'Start with your service transcript.'}}</p><div class="recap-segment recap-sources" role="group" aria-label="Transcript source"><button :aria-pressed="source==='transcript'" :disabled="busy" @click="source='transcript'"><AudioLines :size="16" />{{selection?'Selected phrases':'Captured'}}</button><button :aria-pressed="source==='pasted'" :disabled="busy" @click="source='pasted'"><Clipboard :size="16" />Paste transcript</button></div></div>
              <div v-if="source==='pasted'" class="recap-paste"><textarea v-model="pasted" aria-label="Raw service transcript" maxlength="160000" :disabled="busy" placeholder="Paste the service transcript here…" /><p class="recap-paste-meta"><span>{{transcriptCount.toLocaleString()}} words</span><span>Full transcript</span></p></div>
              <div v-else class="recap-captured"><AudioLines :size="25" /><strong>{{transcriptCount?`${transcriptCount.toLocaleString()} words captured`:'No transcript yet'}}</strong><p>{{selection?`Only the ${selection.ids.length} selected ${selection.ids.length===1?'phrase':'phrases'} will be used.`:transcriptCount?'All captured phrases from this note are ready.':'Start Lumen Listen in Notes, or paste a transcript.'}}</p><pre v-if="selection" class="recap-selection-text">{{selection.text}}</pre><button v-if="!transcriptCount" class="recap-quiet" :disabled="busy" @click="close"><ArrowLeft :size="15" />Return to Notes</button></div>
              <details class="recap-service-details" :open="serviceDetailsOpen" @toggle="serviceDetailsOpen=($event.target as HTMLDetailsElement).open">
                <summary>Service details<span>Optional</span><ChevronDown :size="15" /></summary>
                <div class="recap-meta-fields"><label>Sermon title<input v-model="metadata.title" maxlength="180" :disabled="busy" placeholder="Let the transcript guide the title" /></label><label>Preacher<input v-model="metadata.preacher" maxlength="180" :disabled="busy" placeholder="Name of the speaker" /></label><label>Main Scripture<input v-model="metadata.mainScripture" maxlength="180" :disabled="busy" placeholder="e.g. Joshua 1" /></label><label>Service date<input v-model="metadata.serviceDate" type="date" :disabled="busy" /></label></div>
              </details>
              <div class="recap-create recap-entry-footer"><div><p class="recap-help">Your transcript is processed <br/>when you create.</p><ProTimeHint uses="long"/></div><div class="recap-generate-row"><button class="recap-primary" :disabled="!canGenerate" @click="generate"><LoaderCircle v-if="busy" class="recap-spin" :size="17" /><Sparkles v-else :size="17" />{{busy?'Preparing your recap…':recap?'Create new set':'Create recap'}}<ProBadge feature="create-share"/><ArrowRight v-if="!busy" :size="17" /></button><button v-if="busy" @click="cancel">Cancel</button></div></div>
            </div>
          </section>
          <template v-if="recap&&view==='recap'">

            <section v-if="tab==='notes'" class="recap-review" tabindex="-1" data-recap-focus aria-label="Recap notes">
              <nav class="recap-outline" aria-label="Recap sections"><p class="recap-eyebrow">IN THIS RECAP</p><button v-for="(item,index) in recap.content.sections" :key="index" :aria-current="sectionIndex===index?'true':undefined" @click="sectionIndex=index;editing=false"><span>{{String(index+1).padStart(2,'0')}}</span>{{item.heading}}</button><div class="recap-outline-end"><Check :size="16" /><span>Generated from your transcript<small>Ready for your review</small></span></div></nav>
              <div class="recap-reading"><div v-if="recap.content.reviewNotes.length" class="recap-review-check"><strong>A quick check before sharing</strong><ul><li v-for="item in recap.content.reviewNotes" :key="item">{{item}}</li></ul><button v-if="canEdit" @click="mutateContent(c=>c.reviewNotes=[])"><Check :size="14" />I've reviewed these</button></div><div v-if="section" class="recap-section-head"><span class="recap-eyebrow">{{String(sectionIndex+1).padStart(2,'0')}} / {{String(recap.content.sections.length).padStart(2,'0')}}</span><button v-if="canEdit" :aria-pressed="editing" @click="toggleEditing"><Check v-if="editing" :size="15" /><Pencil v-else :size="15" />{{editing?'Done editing':'Edit section'}}</button></div><template v-if="section"><template v-if="editing"><label class="recap-field">Section title<input v-model="section.heading" maxlength="140" /></label><label class="recap-field">Paragraphs <span>Separate with a blank line</span><textarea v-model="paragraphText" rows="9" /></label><label class="recap-field">Key points <span>One per line</span><textarea v-model="pointText" rows="8" /></label></template><template v-else><h2>{{section.heading}}</h2><p v-for="(paragraph,index) in section.paragraphs" :key="`p${index}`">{{paragraph}}</p><ul v-if="section.points.length"><li v-for="(point,index) in section.points" :key="index">{{point}}</li></ul></template></template><div class="recap-reading-nav"><button :disabled="sectionIndex===0" @click="sectionIndex--;editing=false"><ChevronLeft :size="15" />Previous</button><button v-if="sectionIndex<recap.content.sections.length-1" @click="sectionIndex++;editing=false">Next section<ChevronRight :size="15" /></button><button v-else class="recap-primary" @click="design('images')">Make it yours<ArrowUpRight :size="16" /></button></div></div>
            </section>
            <section v-else-if="tab==='design'" class="recap-design" tabindex="-1" data-recap-focus aria-label="Recap design">
              <div class="recap-canvas"><div class="recap-canvas-top"><span>{{({social:'YOUR SOCIAL SET',images:'YOUR IMAGE CAROUSEL',pdf:'YOUR STUDY NOTES'})[format]}}</span><span>{{({social:'PNG · Short set',images:'PNG · Full recap',pdf:'PDF · Full recap'})[format]}}</span></div><RecapDesignPreview v-if="format!=='social'||recap.social" v-model:page-index="pageIndex" :content="recap.content" :design="recap.design" :social="recap.social" :brand="brand" :format="format" @ready="pageCount=$event;previewError=''" @error="previewError=$event" @overfull="overfull=$event" /><div v-else class="recap-stage recap-social-empty" role="status"><template v-if="writingSocial"><LoaderCircle :size="22" class="recap-spin" /><strong>Writing your Social set…</strong><span>A cover, three key points, This week and the scriptures.</span></template><template v-else><Megaphone :size="22" /><strong>A short set for socials</strong><span>A cover, three key points, This week and the scriptures, with a call to watch.</span><button v-if="canEdit" class="recap-primary" :disabled="busy" @click="writeSocial()"><Sparkles :size="16" />Write Social set<ProBadge feature="create-share"/></button></template></div><div class="recap-canvas-notes"><Notice v-if="previewError" class="recap-alert" :message="previewError" /><Notice v-if="format==='social'&&recap.social&&overfull.length" class="recap-alert" tone="warning" :message="`${overfull.map(index=>cardLabels[index]).join(', ')} ${overfull.length===1?'has':'have'} more text than fits comfortably. Shorten it so it reads at a glance.`" /></div><template v-if="format!=='social'||recap.social"><div class="recap-pages"><button class="recap-icon" aria-label="Previous page" :disabled="pageIndex===0" @click="turn(pageIndex-1)"><ChevronLeft :size="17" /></button><span>{{format==='social'?cardLabels[pageIndex]:pageIndex===0?'Cover':'Teaching'}} · {{pageCount?pageIndex+1:0}} of {{pageCount}}</span><button class="recap-icon" aria-label="Next page" :disabled="pageIndex>=pageCount-1" @click="turn(pageIndex+1)"><ChevronRight :size="17" /></button></div><nav ref="filmElement" class="recap-film" :style="format==='social'?{'--pages':pageCount}:undefined" aria-label="Recap pages"><button v-for="index in pageCount" :key="index" data-selection-swatch :style="sampleStyle(recap.design)" :aria-label="format==='social'?cardLabels[index-1]:`Page ${index}`" :aria-pressed="pageIndex===index-1" @click="turn(index-1)"><span :class="{'is-long':format==='social'&&(filmGlyphs[index-1]?.length??0)>4}">{{format==='social'?filmGlyphs[index-1]:index===1?'Aa':String(index).padStart(2,'0')}}</span><small>{{format==='social'?cardLabels[index-1]:index===1?'Cover':`Page ${index}`}}</small></button></nav></template></div>
              <aside class="recap-inspector">
                <div class="recap-inspector-heading"><Palette :size="18" /><h3>Make it yours</h3></div>
                <div class="recap-segment" role="group" aria-label="Design output"><button :aria-pressed="format==='social'" @click="chooseFormat('social')"><Megaphone :size="16" />Social</button><button :aria-pressed="format==='images'" @click="chooseFormat('images')"><Images :size="16" />Images</button><button :aria-pressed="format==='pdf'" @click="chooseFormat('pdf')"><FileText :size="16" />PDF</button></div>
                <fieldset class="recap-design-controls" :disabled="!canEdit||!!exporting">
                  <RecapStyleGrid :design="recap.design" @choose="chooseLook" />
                  <fieldset class="recap-control-group"><legend>{{format==='pdf'?'Page orientation':format==='social'?'Card shape':'Image format'}}</legend>
                    <div v-if="format!=='pdf'" class="recap-formats" :class="{'recap-formats-social':format==='social'}" role="group" :aria-label="format==='social'?'Card shape':'Image format'">
                      <button v-for="shape in (format==='social'?socialShapes:shapes)" :key="shape.id" :aria-label="`${shape.label} ${shape.ratio}`" :aria-pressed="recap.design[shapeKey]===shape.id" @click="updateDesign(shapeKey,shape.id)">
                        <span class="recap-format-art" aria-hidden="true"><span class="recap-format-sheet" :style="{aspectRatio:shape.ratio.replace(':',' / '),width:({portrait:32,square:36,story:23,landscape:44}[shape.id])+'px'}"><i></i><i></i><i></i></span></span><strong>{{shape.label}}</strong><small>{{shape.ratio}}</small><Check v-if="recap.design[shapeKey]===shape.id" :size="12" class="recap-format-check" aria-hidden="true" />
                      </button>
                    </div>
                    <div v-else class="recap-formats recap-formats-pdf" role="group" aria-label="PDF orientation">
                      <button v-for="orientation in (['portrait','landscape'] as const)" :key="orientation" :aria-label="orientation==='portrait'?'Portrait pages':'Landscape pages'" :aria-pressed="recap.design.pdfOrientation===orientation" @click="updateDesign('pdfOrientation',orientation)">
                        <span class="recap-format-art" aria-hidden="true"><span class="recap-format-sheet" :style="{aspectRatio:orientation==='portrait'?'210 / 297':'297 / 210',width:orientation==='portrait'?'28px':'42px'}"><i></i><i></i><i></i></span></span><strong>{{orientation==='portrait'?'Portrait':'Landscape'}}</strong><small>A4</small><Check v-if="recap.design.pdfOrientation===orientation" :size="12" class="recap-format-check" aria-hidden="true" />
                      </button>
                    </div>
                  </fieldset>
                  <SocialCardFields v-if="format==='social'&&recap.social" :social="recap.social" :card="pageIndex" :scripture="recap.content.mainScripture" :disabled="!canEdit||busy" :writing="writingSocial" @update:social="updateSocial" @update:card="pageIndex=$event" @rewrite="writeSocial()" />
                  <fieldset class="recap-control-group recap-brand-option"><legend>Branding</legend>
                    <label class="recap-check"><input v-model="recap.design.logo" type="checkbox" :disabled="!brand.logo" /><span>Show church logo</span></label>
                    <div v-if="brand.logo" class="recap-logo-summary"><img :src="brand.logo" alt="Workspace church logo" /><span>{{brand.name||'Workspace logo'}}</span></div><p v-else class="recap-help">Upload your church logo in Settings → Overview → Church branding.</p>
                    <template v-if="format!=='social'"><label class="recap-field"><span class="recap-field-label">Footer <small>Optional</small></span><input v-model="recap.design.footer" maxlength="160" placeholder="Church name or series" /></label>
                    <label class="recap-check"><input v-model="recap.design.pageNumbers" type="checkbox" />Page numbers</label></template>
                    <div class="recap-brand-credit"><LumenCredit /><span>{{format==='social'?'On the last card':'On every page'}}</span></div>
                  </fieldset>
                  <details class="recap-details"><summary>Title &amp; service details<ChevronDown :size="15" /></summary><label v-for="(label,key) in {title:'Sermon title',preacher:'Preacher',mainScripture:'Main Scripture',serviceDate:'Service date'}" :key="key" class="recap-field">{{label}}<input :value="recap.content[key]" :maxlength="key==='serviceDate'?80:180" @input="updateMetadata(key,$event)" /></label></details>
                </fieldset>
                <button class="recap-primary recap-wide" @click="navigate('share')">Ready to share<ArrowUpRight :size="16" /></button>
              </aside>
            </section>
            <section v-else class="recap-share" tabindex="-1" data-recap-focus aria-label="Share recap"><div class="recap-deliveries">
              <article class="recap-delivery"><div class="recap-delivery-title"><Megaphone :size="18" /><h3>Social set</h3><span>{{recap.social?`${cards.length} cards`:'Short set'}}</span></div><div class="recap-art recap-image-art"><div class="recap-mini-back" :style="sampleStyle(recap.design)"></div><div class="recap-mini-card" :style="sampleStyle(recap.design,recap.social?.title.replace(/\*/g,'')||recap.content.title,106,23)"><small>SUNDAY MESSAGE</small><strong>{{recap.social?.title.replace(/\*/g,'')||recap.content.title}}</strong><em>{{recap.social?.cta.title||'Watch the full message'}}</em><LumenCredit /></div></div><button class="recap-primary" :disabled="!!exporting||busy" @click="recap.social?download('social'):design('social')"><LoaderCircle v-if="exporting==='social'" :size="16" class="recap-spin" /><Download v-else-if="recap.social" :size="16" /><Sparkles v-else :size="16" />{{exporting==='social'?'Preparing cards…':recap.social?'Download cards':'Write Social set'}}</button><button v-if="recap.social" class="recap-quiet" @click="copyCaption"><Copy :size="16" />Copy caption</button><button class="recap-quiet" @click="design('social')">Preview &amp; design</button></article>
              <article class="recap-delivery"><div class="recap-delivery-title"><Copy :size="18" /><h3>Text recap</h3><span>Full recap</span></div><div class="recap-art recap-text-art"><div><small>📅 Sunday Service Recap</small><strong>{{recap.content.title}}</strong><p>{{recap.content.sections[0]?.paragraphs[0]||recap.content.sections[0]?.points[0]}}</p><span>Created with Lumen</span></div></div><button class="recap-primary" :disabled="!!exporting" @click="copy"><Copy :size="16" />Copy text</button><button class="recap-quiet" @click="previewText">Preview &amp; formatting</button></article>
              <article class="recap-delivery"><div class="recap-delivery-title"><Images :size="18" /><h3>Image carousel</h3><span>PNG · ZIP</span></div><div class="recap-art recap-image-art"><div class="recap-mini-back" :style="sampleStyle(recap.design)"></div><div class="recap-mini-card" :style="sampleStyle(recap.design,recap.content.title,106,23)"><img v-if="brand.logo&&recap.design.logo" :src="brand.logo" alt="Church logo" /><small v-else>SERMON NOTES</small><strong>{{recap.content.title}}</strong><em>{{recap.content.mainScripture}}</em><LumenCredit /></div></div><button class="recap-primary" :disabled="!!exporting" @click="download('images')"><LoaderCircle v-if="exporting==='images'" :size="16" class="recap-spin" /><Download v-else :size="16" />{{exporting==='images'?'Preparing images…':'Download images'}}</button><button class="recap-quiet" @click="design('images')">Preview &amp; design</button></article>
              <article class="recap-delivery"><div class="recap-delivery-title"><FileText :size="18" /><h3>Study notes</h3><span>PDF</span></div><div class="recap-art"><div class="recap-mini-document" :style="sampleStyle(recap.design,recap.content.title,112,19)"><img v-if="brand.logo&&recap.design.logo" :src="brand.logo" alt="Church logo" /><small v-else>STUDY NOTES</small><strong>{{recap.content.title}}</strong><p>{{recap.content.sections[0]?.heading}}</p><i></i><p>{{recap.content.sections[1]?.heading}}</p><i></i><LumenCredit /></div></div><button class="recap-primary" :disabled="!!exporting" @click="download('pdf')"><LoaderCircle v-if="exporting==='pdf'" :size="16" class="recap-spin" /><Download v-else :size="16" />{{exporting==='pdf'?'Preparing PDF…':'Download PDF'}}</button><button class="recap-quiet" @click="design('pdf')">Preview &amp; layout</button></article>
            </div><div class="recap-share-brand"><img v-if="brand.logo&&recap.design.logo" :src="brand.logo" alt="Workspace church logo" /><span>{{brand.logo&&recap.design.logo?'Your church logo is included':'Your message, thoughtfully presented'}}<LumenCredit /></span><button class="recap-quiet" @click="design('images')"><Palette :size="15" />Branding</button><button v-if="exporting" @click="cancel">Cancel export</button></div></section>
          </template>
          <section v-if="recap&&view==='text'" class="recap-copy-preview">
            <div class="recap-view-heading"><div><button class="recap-quiet recap-text-back" @click="navigate('share')"><ArrowLeft :size="15" />All share options</button><h2 tabindex="-1" data-recap-focus>Text recap</h2><p>Choose your formatting, then copy the full recap.</p></div><button class="recap-primary" @click="copy"><Copy :size="16" />Copy text</button></div>
            <div class="recap-copy-options"><div class="recap-segment" role="group" aria-label="Text formatting"><button :aria-pressed="whatsapp" @click="whatsapp=true">WhatsApp</button><button :aria-pressed="!whatsapp" @click="whatsapp=false">Plain text</button></div><label class="recap-check"><input v-model="emojis" type="checkbox" />Include emojis</label></div>
            <textarea aria-label="Full recap to copy" :value="fullText" readonly rows="15" />
          </section>
        </template>
      </div>
    </DialogContent>
  </Dialog>
</template>
