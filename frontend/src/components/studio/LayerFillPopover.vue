<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Skeleton, LoadingSkeleton } from '@/components/ui/skeleton';
import { Image as ImageIcon, Film, Layers, ChevronDown, X, Upload, FolderOpen, Trash2, VolumeX, Play, Pause } from 'lucide-vue-next';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { api, type MediaLibraryFile } from '@/lib/api';
import { mediaAccept, mediaAssetUrl, mediaDisplayName, mediaFileLabel, mediaExtensions, mediaFilesForKind, MAX_MEDIA_BYTES } from '@/lib/studio/media-library';
import { ensureScenePosterMedia, scenePosterMedia } from '@/lib/studio/scene-poster-media';
import { LOOP_HINT } from '@/lib/studio/program-videos';
import { useStudioStore } from '@/stores/studio';
import StudioColorPicker from './StudioColorPicker.vue';
import StudioPropertyInput from './StudioPropertyInput.vue';
import MediaImagePicker from '@/components/media/MediaImagePicker.vue';
import { mediaAssetReference } from '@/lib/media-library';
import type { MediaLibraryAsset } from '../../../../shared/media-library';
import type { SceneLayer } from '../../../../shared/production';
import { Notice } from '@/components/ui/notice';

const props=withDefaults(defineProps<{layer:SceneLayer;sceneId:string;label?:string}>(),{label:'Layer'});
const imagePickerOpen=ref(false),imagePickerTarget=ref('');
const studio=useStudioStore(),open=ref(false),choosing=ref(false),files=ref<MediaLibraryFile[]>([]),loading=ref(false),busy=ref(false),progress=ref(0),error=ref(''),phase=ref('');
type Kind='none'|'color'|'gradient'|'image'|'video';
const savedKind=()=>props.layer.mediaBackground?.kind??(props.layer.backgroundGradient?'gradient':null)??(props.layer.background.length===9&&props.layer.background.endsWith('00')?'none':'color');
const previewing=ref(false);
const fillSummary=computed(()=>({none:'None',color:'Solid',gradient:'Gradient',image:'Image',video:'Video'} as const)[savedKind()]);
const kind=ref<Kind>(savedKind()),fileInput=ref<HTMLInputElement>();
const media=computed(()=>props.layer.mediaBackground),locked=computed(()=>props.layer.locked);
const runtimeError=computed(()=>studio.status.state==='running'&&media.value?studio.status.backgroundErrors?.[media.value.url]??'':'');
const mediaKind=computed(()=>kind.value==='video'?'video':'image');
const available=computed(()=>mediaFilesForKind(files.value,mediaKind.value));
const selected=computed(()=>files.value.find(file=>file.path.replace(/^\//,'')===media.value?.url.replace(/^\//,'')));
const filename=computed(()=>media.value?(selected.value?mediaFileLabel(selected.value):mediaDisplayName(media.value.url.split('/').pop()??'Background')):savedKind()==='none'?'Transparent':savedKind()==='gradient'?'Linear gradient':'Solid color');
const poster=computed(()=>media.value?(selected.value?.thumbnail?mediaAssetUrl(selected.value.thumbnail):scenePosterMedia(media.value.url,media.value.kind)):undefined);
const hasMedia=computed(()=>!!media.value&&media.value.kind===kind.value);
const identity=computed(()=>`${props.sceneId}:${props.layer.id}`);
let epoch=0,controller:AbortController|undefined,listController:AbortController|undefined;
watch(()=>media.value?.url,url=>{if(url)ensureScenePosterMedia([url]);},{immediate:true});
function cancel(){previewing.value=false;epoch++;controller?.abort();controller=undefined;busy.value=false;phase.value='';}
function invalidate(){cancel();listController?.abort();listController=undefined;loading.value=false;}
watch([()=>props.sceneId,()=>props.layer.id,()=>props.layer.locked],()=>{open.value=false;imagePickerOpen.value=false;invalidate();kind.value=savedKind();});
watch(open,value=>{if(value){kind.value=savedKind();error.value='';choosing.value=false;void loadFiles();}else invalidate();});
onBeforeUnmount(invalidate);
async function loadFiles(){listController?.abort();const request=new AbortController();listController=request;loading.value=true;try{const result=await api.listMedia('backgrounds',request.signal);if(!request.signal.aborted)files.value=result;}catch{if(!request.signal.aborted)error.value='Could not load backgrounds. Try opening this panel again.';}finally{if(listController===request)loading.value=false;}}
async function patch(value:Partial<SceneLayer>,target=identity.value){if(locked.value||target!==identity.value)return;try{await studio.updateLayer(props.layer.id,value,props.sceneId);}catch{error.value='Could not save this background. Please try again.';}}
// A solid colour keeps a deliberate partial alpha (Notes layers, the default
// nameplate and many templates use one) but never leaves a transparent fill invisible.
function solid(color:string,previous:string){return color.slice(0,7)+(previous.length===9&&!previous.endsWith('00')?previous.slice(7):'');}
// Fill changes read the queued draft, so a pending None or Solid change is respected.
// A key merges a burst from one control into the in-flight and latest saves.
function editFill(change:(layer:SceneLayer)=>void,key?:string,target=identity.value){
  if(target!==identity.value||locked.value)return;
  const sceneId=props.sceneId,layerId=props.layer.id;
  void studio.edit(draft=>{
    const layer=draft.scenes.find(scene=>scene.id===sceneId)?.layers.find(item=>item.id===layerId);
    if(layer&&!layer.locked)change(layer);
  },key?`layer:${sceneId}:${layerId}:${key}`:undefined).catch(()=>{error.value='Could not save this background. Please try again.';});
}
function changeType(next:Kind){
  cancel();kind.value=next;error.value='';choosing.value=next==='image'||next==='video';
  if(next==='none'||next==='color'||next==='gradient'){
    choosing.value=false;
    editFill(layer=>{
      layer.mediaBackground=null;layer.background=next==='none'?'#00000000':solid(layer.background,layer.background);
      layer.backgroundGradient=next==='gradient'?(layer.backgroundGradient??'linear-gradient(110deg, #171a24 0%, #48325f 100%)'):null;
    });
  }
}
function changeColor(value:string,target=identity.value){
  editFill(layer=>{layer.background=solid(value,layer.background);layer.mediaBackground=null;layer.backgroundGradient=null;},'fill-color',target);
}
const gradient = computed(()=>readGradient(props.layer.backgroundGradient));
function readGradient(value?:string|null){const colors=value?.match(/#[a-f0-9]{6}/gi);return {start:colors?.[0]??'#171a24',end:colors?.at(-1)??'#48325f',angle:Number(value?.match(/(-?[\d.]+)deg/)?.[1]??110)};}
const gradientStop=ref<'start'|'end'>('start');
function changeGradient(key:'start'|'end'|'angle',value:string|number,target=identity.value){
  if(target!==identity.value||locked.value)return;
  const sceneId=props.sceneId,layerId=props.layer.id;
  void studio.edit(draft=>{
    const layer=draft.scenes.find(scene=>scene.id===sceneId)?.layers.find(item=>item.id===layerId);
    if(!layer||layer.locked)return;
    const next={...readGradient(layer.backgroundGradient),[key]:value};
    layer.backgroundGradient=`linear-gradient(${next.angle}deg, ${next.start} 0%, ${next.end} 100%)`;
  },`layer:${sceneId}:${layerId}:gradient:${key}`).catch(()=>{error.value='Could not save this gradient.';});
}
const mediaStyle=computed(()=>({objectFit:media.value?.fit??'contain',objectPosition:`${(media.value?.position?.x??.5)*100}% ${(media.value?.position?.y??.5)*100}%`,filter:`brightness(${1-(media.value?.dim??0)})`,opacity:props.layer.fillOpacity??1}));
const positions=[{x:0,y:0,label:'Top left'},{x:.5,y:0,label:'Top center'},{x:1,y:0,label:'Top right'},{x:0,y:.5,label:'Center left'},{x:.5,y:.5,label:'Center'},{x:1,y:.5,label:'Center right'},{x:0,y:1,label:'Bottom left'},{x:.5,y:1,label:'Bottom center'},{x:1,y:1,label:'Bottom right'}];
async function mediaSetting(value:Partial<NonNullable<SceneLayer['mediaBackground']>>,target=identity.value){
  if(!media.value||locked.value||target!==identity.value)return;
  try{await studio.updateLayerMediaBackground(props.layer.id,value,props.sceneId);}
  catch{error.value='Could not save this background. Please try again.';}
}
function thumb(file:MediaLibraryFile){return file.thumbnail?mediaAssetUrl(file.thumbnail):mediaExtensions.image.test(file.name)?mediaAssetUrl(file.path):undefined;}
async function readyVideo(url:string,signal:AbortSignal){
  if(!/\.mov$/i.test(url))return url;
  phase.value='Preparing video for playback…';
  for(let attempt=0;attempt<150;attempt++){
    if(signal.aborted)throw new DOMException('Cancelled','AbortError');
    const status=await api.sourceVideoStatus(url);
    if(signal.aborted)throw new DOMException('Cancelled','AbortError');
    if(status.status==='ready'&&status.path)return status.path;
    if(status.status==='failed'||status.status==='missing')throw new Error('This video could not be prepared. Try an MP4 (H.264) file.');
    await new Promise<void>((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(new DOMException('Cancelled','AbortError'));};const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},2000);signal.addEventListener('abort',abort,{once:true});});
  }
  throw new Error('This video is still being prepared. Choose it from the library again shortly.');
}
async function applyFile(file:MediaLibraryFile,type:'image'|'video',token:number,signal:AbortSignal,target:string){
  const url=type==='video'?await readyVideo(file.path,signal):file.path;
  if(token!==epoch||signal.aborted||target!==identity.value||!open.value)return;
  await patch({mediaBackground:{kind:type,url,fit:media.value?.fit??'cover',dim:media.value?.dim??0,position:media.value?.position,loop:media.value?.loop??true},background:'#00000000',backgroundGradient:null},target);
  if(token===epoch){kind.value=type;choosing.value=false;}
}
async function choose(file:MediaLibraryFile){
  if(locked.value)return;cancel();const token=epoch,request=new AbortController(),target=identity.value,type=mediaKind.value;controller=request;busy.value=true;error.value='';
  try{await applyFile(file,type,token,request.signal,target);}catch(cause){if(!request.signal.aborted&&token===epoch)error.value=(cause as Error).message.includes('video')?(cause as Error).message:'Could not use this background. Please try again.';}finally{if(token===epoch){busy.value=false;phase.value='';}}
}
function openImagePicker(){imagePickerTarget.value=identity.value;imagePickerOpen.value=true;}
async function chooseLibraryImage(asset:MediaLibraryAsset){
  if(locked.value||imagePickerTarget.value!==identity.value||asset.origin!=='library'||asset.kind==='audio'||asset.kind!==mediaKind.value)return;
  imagePickerOpen.value=false;
  await patch({mediaBackground:{kind:asset.kind,url:mediaAssetReference(asset,true),fit:media.value?.fit??'cover',dim:media.value?.dim??0,position:media.value?.position,loop:media.value?.loop??true},background:'#00000000',backgroundGradient:null},imagePickerTarget.value);
  kind.value=asset.kind;choosing.value=false;void loadFiles();
}
async function upload(event:Event){
  const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';if(!file||locked.value)return;
  const type=mediaExtensions.video.test(file.name)?'video':mediaExtensions.image.test(file.name)?'image':null;
  if(!type){error.value='Choose a JPG, PNG, WebP, GIF, MP4, WebM, MOV or M4V file.';return;}
  if(!file.size||file.size>MAX_MEDIA_BYTES){error.value=file.size?'Choose a file smaller than 512 MB.':'This file is empty. Choose another file.';return;}
  cancel();const token=epoch,request=new AbortController(),target=identity.value;controller=request;busy.value=true;progress.value=0;phase.value='Uploading…';error.value='';
  try{
    const result=await api.uploadMedia('backgrounds',file,{signal:request.signal,sourceVideo:type==='video',onProgress:value=>{if(token===epoch){progress.value=value;phase.value=value===100?'Saving to library…':'Uploading…';}}});
    if(request.signal.aborted||token!==epoch)return;
    const entry={name:result.path.split('/').pop()??file.name,path:result.path,thumbnail:result.thumbnail};files.value=[entry,...files.value.filter(f=>f.path!==entry.path)];
    await applyFile(entry,type,token,request.signal,target);
  }catch(cause){if(!request.signal.aborted&&token===epoch)error.value=(cause as Error).message.includes('video')?(cause as Error).message:'Could not upload this background. Check your connection and try again.';}finally{if(token===epoch){busy.value=false;phase.value='';}}
}
</script>
<template>
  <details class="inspector-group lyrics-background-section" open>
    <summary><ChevronDown :size="12" /><span>Fill</span><small>{{ fillSummary }}</small></summary>
    <Popover v-model:open="open">
      <PopoverTrigger as-child><button class="lyrics-background-trigger" :aria-label="`Edit ${label.toLowerCase()} background`" :title="filename" :disabled="locked"><span class="lyrics-background-swatch" :class="{'is-transparent':savedKind()==='none'}" :style="{backgroundColor:layer.background,backgroundImage:layer.backgroundGradient||undefined}"><img v-if="poster" :src="poster" alt="" /><Film v-else-if="media?.kind==='video'" :size="16" /></span><span><b :title="filename">{{filename}}</b><small>{{media?`${media.kind==='video'?'Video':'Image'} · ${media.fit==='cover'?'Crop':media.fit==='fill'?'Stretch':'Fit'}`:savedKind()==='none'?'No fill':'Fill'}}<template v-if="savedKind()!=='none'"> · {{Math.round((layer.fillOpacity??1)*100)}}%</template></small></span><ChevronDown :size="14" /></button></PopoverTrigger>
      <PopoverContent side="left" align="start" sticky="always" :side-offset="12" :collision-padding="12" class="lyrics-background-popover" :aria-label="`${label} background settings`" @keydown.space.stop>
        <header><b>Fill</b><button class="s-icon" aria-label="Close background settings" @click="open=false"><X :size="15" /></button></header>
        <fieldset :disabled="locked" class="lyrics-background-fields">
          <div class="lyrics-background-types" role="group" aria-label="Fill type"><button v-for="type in (['none','color','gradient','image','video'] as const)" :key="type" :aria-pressed="kind===type" :aria-label="type==='color'?'Solid color':undefined" @click="changeType(type)">{{type==='color'?'Solid':type[0].toUpperCase()+type.slice(1)}}</button></div>
          <div v-if="kind==='none'" class="empty-fill is-transparent"><Layers :size="26" /><b>No fill</b><p>The layers beneath show through.</p></div>
          <template v-else-if="kind==='color'||kind==='gradient'">
            <template v-if="kind==='gradient'"><div class="gradient-preview" :style="{backgroundImage:layer.backgroundGradient||undefined}" /><div class="gradient-controls"><button v-for="stop in (['start','end'] as const)" :key="stop" :aria-pressed="gradientStop===stop" :aria-label="`${stop} gradient color`" @click="gradientStop=stop"><i :style="{background:gradient[stop]}" />{{stop==='start'?'0%':'100%'}}</button><label>Angle<StudioPropertyInput aria-label="Gradient angle" type="number" min="-360" max="360" :identity="identity" :pending="!!studio.saving" :value="gradient.angle" @commit="(value,target)=>changeGradient('angle',Number(value),target)" /></label></div></template>
            <StudioColorPicker v-if="kind==='color'" :value="layer.background" :identity="identity" :pending="!!studio.saving" @commit="changeColor" />
            <StudioColorPicker v-else :key="gradientStop" :value="gradient[gradientStop]" :identity="identity" :pending="!!studio.saving" @commit="(value,target)=>changeGradient(gradientStop,value,target)" />
          </template>
          <template v-else>
            <div class="lyrics-background-preview is-transparent" :style="{aspectRatio:`${layer.width*19.2}/${layer.height*10.8}`}"><video v-if="hasMedia&&kind==='video'&&previewing" :src="mediaAssetUrl(media!.url)" :style="mediaStyle" muted autoplay :loop="media!.loop" playsinline @error="previewing=false;error='This video could not be previewed.'" /><img v-else-if="hasMedia&&poster" :src="poster" :style="mediaStyle" alt="Selected fill" /><Film v-else-if="kind==='video'" :size="30" /><ImageIcon v-else :size="30" /><button v-if="hasMedia&&kind==='video'" class="fill-preview-toggle" :aria-label="previewing?'Pause fill preview':'Play fill preview'" @click="previewing=!previewing"><Pause v-if="previewing" :size="12" /><Play v-else :size="12" />{{previewing?'Pause':'Preview'}}</button></div>
            <div v-if="hasMedia" class="lyrics-background-file"><b :title="filename">{{filename}}</b><button class="s-icon" aria-label="Remove background" @click="changeType('none')"><Trash2 :size="14" /></button></div>
            <div class="lyrics-background-actions"><button class="s-button" :disabled="busy" @click="choosing=!choosing"><FolderOpen :size="14" />Choose media</button><button class="s-button" :disabled="busy" @click="fileInput?.click()"><Upload :size="14" />Upload</button><input ref="fileInput" type="file" :accept="mediaAccept[mediaKind]" :aria-label="`Upload ${label.toLowerCase()} background`" class="lyrics-background-file-input" :disabled="busy||locked" @change="upload" /></div>
            <div v-if="choosing||!hasMedia" class="lyrics-background-library"><LoadingSkeleton v-if="loading" class="lyrics-background-grid lyrics-background-skeletons" label="Loading backgrounds"><div v-for="n in 4" :key="n" aria-hidden="true"><Skeleton class="lyrics-background-skeleton-image" height="auto" :radius="3" /><Skeleton width="64%" :height="8" /></div></LoadingSkeleton><p v-else-if="!available.length" class="lyrics-background-note">No {{kind==='video'?'videos':'images'}} yet. Upload artwork or browse Media.</p><div v-else class="lyrics-background-grid"><button v-for="file in available" :key="file.path" :disabled="busy" :title="mediaFileLabel(file)" :aria-label="'Use background '+mediaFileLabel(file)" :aria-pressed="media?.url===file.path" @click="choose(file)"><img v-if="thumb(file)" :src="thumb(file)" loading="lazy" decoding="async" alt="" /><Film v-else :size="24" /><span>{{mediaFileLabel(file)}}</span></button></div><button class="browse-media" :disabled="busy||locked" @click="openImagePicker">Browse Media library <ChevronDown :size="12" /></button></div>
            <template v-if="hasMedia"><div class="fill-placement"><label class="lyrics-background-property">Scale<select aria-label="Background fit" :value="media!.fit" @change="mediaSetting({fit:($event.target as HTMLSelectElement).value as NonNullable<SceneLayer['mediaBackground']>['fit']})"><option value="cover">Crop</option><option value="contain">Fit</option><option value="fill">Stretch</option></select></label><div class="position-row"><span>Position</span><div class="position-grid" role="group" aria-label="Fill position"><button v-for="position in positions" :key="position.label" type="button" :aria-label="`Position ${position.label.toLowerCase()}`" :aria-pressed="(media!.position?.x??.5)===position.x&&(media!.position?.y??.5)===position.y" @click="mediaSetting({position:{x:position.x,y:position.y}})"><i /></button></div></div></div><label class="studio-field">Dim media <span>{{Math.round(media!.dim*100)}}%</span><StudioPropertyInput type="range" live min="0" max="1" step="0.01" aria-label="Dim background" :identity="identity" :pending="!!studio.saving" :value="media!.dim" @commit="(value,target)=>mediaSetting({dim:Number(value)},target)" /></label><template v-if="kind==='video'"><label class="studio-check" :title="LOOP_HINT"><input type="checkbox" aria-label="Loop background video" :checked="media!.loop" @change="mediaSetting({loop:($event.target as HTMLInputElement).checked})" />Loop video</label><p class="lyrics-background-note"><VolumeX :size="13" />Always silent</p></template><p v-else class="lyrics-background-note">Fit preserves clear space around your artwork. PNG and WebP transparency stays clear.</p></template>
          </template>
          <label v-if="kind!=='none'" class="fill-opacity">Fill opacity<StudioPropertyInput aria-label="Fill opacity" type="number" min="0" max="100" :value="Math.round((layer.fillOpacity??1)*100)" :identity="identity" :pending="!!studio.saving" @commit="(value,target)=>patch({fillOpacity:Number(value)/100},target)" /><span>%</span></label>
        </fieldset>
        <div v-if="busy" class="lyrics-background-progress" role="status"><span>{{phase||'Loading fill…'}} <template v-if="phase.startsWith('Uploading')">{{progress}}%</template></span><button class="s-button" @click="cancel">Cancel</button></div>
        <Notice v-if="error||runtimeError" class="lyrics-background-error" :message="error||runtimeError" />
      </PopoverContent>
    </Popover>
    <MediaImagePicker v-model:open="imagePickerOpen" :accepted-kinds="[mediaKind]" :selected-path="media?.url" @select="chooseLibraryImage" />
    <Notice v-if="runtimeError&&!open" class="lyrics-background-error" :message="runtimeError" />
  </details>
</template>
<style scoped>
.lyrics-background-skeletons>div{min-width:0;display:flex;flex-direction:column;gap:6px;padding:5px;border:1px solid var(--border-hair);border-radius:6px}.lyrics-background-skeleton-image{aspect-ratio:16/9}

.lyrics-background-section{min-width:0}.lyrics-background-section>.lyrics-background-trigger{margin-bottom:14px}.lyrics-background-popover>header{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;font-size:12px}
.lyrics-background-trigger{width:100%;max-width:100%;min-width:0;overflow:hidden;display:flex;align-items:center;gap:10px;border:1px solid var(--border-hair);border-radius:7px;padding:9px;background:var(--surface-2);text-align:left;color:var(--text-primary)}.lyrics-background-trigger>span:nth-child(2){flex:1 1 0%;min-width:0}.lyrics-background-trigger b{display:block;font-size:11px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lyrics-background-trigger small{display:block;font-size:10px;color:var(--text-subtle);margin-top:3px}.lyrics-background-swatch{width:34px;height:34px;border-radius:4px;overflow:hidden;display:grid;place-items:center;flex-shrink:0}.lyrics-background-swatch img{width:100%;height:100%;object-fit:cover}.is-transparent{background-image:conic-gradient(#ffffff14 25%,transparent 0 50%,#ffffff14 0 75%,transparent 0);background-size:12px 12px}
:global([data-slot="popover-content"].lyrics-background-popover.panel){width:310px;max-width:calc(100vw - 24px);max-height:min(720px,var(--reka-popover-content-available-height,calc(100dvh - 24px)));overscroll-behavior:contain;overflow-y:auto;background:var(--overlay-surface);border:1px solid var(--border-glow);border-radius:var(--radius-menu);padding:16px;box-shadow:var(--shadow-menu);gap:0;color:var(--text-primary)}.lyrics-background-fields{border:0;padding:0;margin:0;min-width:0}.lyrics-background-types{display:flex;gap:3px;background:var(--surface-0,#111215);border-radius:6px;padding:3px;margin-bottom:14px}.lyrics-background-types button{flex:1;min-width:0;padding:7px 3px;font-size:11px;border-radius:4px;color:var(--text-muted)}.lyrics-background-types button[aria-pressed=true]{color:var(--text-primary);background:var(--surface-3)}.lyrics-background-preview{aspect-ratio:16/9;border-radius:6px;background:var(--surface-2);display:grid;place-items:center;position:relative;overflow:hidden;color:var(--text-subtle)}.lyrics-background-preview img{width:100%;height:100%;object-fit:cover}.lyrics-background-preview>span{position:absolute;bottom:7px;left:7px;border-radius:4px;padding:3px 6px;background:#000a;color:#fff;font-size:10px}.lyrics-background-file{min-width:0;max-width:100%;display:flex;align-items:center;gap:8px;margin:10px 0}.lyrics-background-file b{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;font-weight:500}.lyrics-background-actions{display:flex;gap:6px;margin:12px 0}.lyrics-background-actions .s-button{flex:1;justify-content:center;font-size:11px}.lyrics-background-file-input{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}.lyrics-background-grid{min-width:0;max-width:100%;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;max-height:150px;overflow:auto;margin:12px 0}.lyrics-background-grid button{min-width:0;border:1px solid var(--border-hair);border-radius:6px;padding:5px;text-align:left}.lyrics-background-grid button[aria-pressed=true]{border-color:var(--accent)}.lyrics-background-grid img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:3px}.lyrics-background-grid span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;margin-top:5px}.lyrics-background-property{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:11px;margin:16px 0;color:var(--text-muted)}.lyrics-background-property select{width:110px;padding:7px;background:var(--surface-2);color:var(--text-primary);border-radius:5px}.lyrics-background-note{display:flex;align-items:center;gap:7px;color:var(--text-subtle);font-size:11px;line-height:1.6;margin:12px 0}.lyrics-background-error{font-size:11px;line-height:1.5;color:var(--warning,#e8b59b);margin-top:12px}.lyrics-background-progress{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;margin-top:12px}.lyrics-background-fields:disabled{opacity:.5}
.lyrics-background-fields :deep(input[type="range"]){appearance:none;height:4px;border-radius:4px;background:#ffffff24;padding:0;accent-color:var(--accent);cursor:pointer}.lyrics-background-fields :deep(input[type="range"]::-webkit-slider-thumb){appearance:none;width:12px;height:12px;background:var(--accent);border:0;border-radius:50%}.lyrics-background-fields :deep(input[type="range"]::-moz-range-thumb){width:12px;height:12px;background:var(--accent);border:0;border-radius:50%}.lyrics-background-popover .studio-check input{accent-color:var(--accent)}
@media(pointer:coarse){.lyrics-background-types button,.lyrics-background-popover .s-button,.lyrics-background-popover .s-icon,.lyrics-background-popover .studio-check{min-height:44px}.lyrics-background-property select{min-height:44px;font-size:16px}}
.empty-fill{height:160px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;border-radius:7px;color:var(--text-muted)}.empty-fill>b{font-size:12px}.empty-fill>p{font-size:10px;margin:0}.gradient-preview{height:42px;border-radius:6px;margin-bottom:12px}.gradient-controls{display:flex;gap:7px;align-items:center;margin-bottom:14px}.gradient-controls>button{display:flex;gap:5px;align-items:center;padding:6px;border:1px solid var(--border-hair);border-radius:5px;font-size:10px}.gradient-controls>button[aria-pressed=true]{border-color:var(--accent)}.gradient-controls i{width:17px;height:17px;border-radius:3px}.gradient-controls label{margin-left:auto;font-size:10px;color:var(--text-muted);display:flex;gap:6px;align-items:center}.gradient-controls :deep(input){width:55px;background:var(--surface-2);padding:6px;border-radius:4px;font-size:11px;color:var(--text-primary)}.lyrics-background-preview{min-height:85px;max-height:180px;background-color:#17191b}.lyrics-background-preview video{width:100%;height:100%;position:absolute;inset:0}.fill-preview-toggle{position:absolute;bottom:6px;left:6px;display:flex;align-items:center;gap:5px;background:#141519cf;border:1px solid #ffffff21;border-radius:5px;color:#fff;padding:5px 8px;font-size:10px}.browse-media{display:flex;align-items:center;justify-content:space-between;width:100%;font-size:10px;color:var(--text-muted);padding:8px 2px}.fill-placement{display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:center;margin:14px 0}.fill-placement .lyrics-background-property{margin:0;display:grid;gap:8px}.fill-placement select{width:100%}.position-row{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:10px;color:var(--text-muted)}.position-grid{display:grid;grid-template-columns:repeat(3,19px);padding:4px;background:var(--surface-2);border-radius:6px;gap:1px}.position-grid button{height:18px;display:grid;place-items:center;border-radius:3px}.position-grid i{width:3px;height:3px;background:var(--text-subtle);border-radius:50%}.position-grid button[aria-pressed=true]{background:color-mix(in srgb,var(--accent) 15%,transparent)}.position-grid button[aria-pressed=true] i{background:var(--accent);width:5px;height:5px}.fill-opacity{border-top:1px solid var(--border-hair);display:flex;align-items:center;gap:8px;margin-top:16px;padding-top:13px;font-size:11px;color:var(--text-muted)}.fill-opacity :deep(input){margin-left:auto;width:55px;min-width:0;background:var(--surface-2);padding:6px 8px;border:1px solid var(--border-hair);border-radius:5px;color:var(--text-primary);font-size:11px}.lyrics-background-fields>.studio-field{font-size:11px;display:grid;grid-template-columns:1fr auto;gap:12px;margin:14px 0}.lyrics-background-fields>.studio-field :deep(input){grid-column:1/-1}.lyrics-background-fields .studio-check{font-size:11px;display:flex;align-items:center;gap:8px}.lyrics-background-preview img{position:absolute;inset:0}
.lyrics-background-preview.is-transparent{background-image:conic-gradient(#ffffff12 25%,transparent 0 50%,#ffffff12 0 75%,transparent 0);background-size:12px 12px}
</style>
