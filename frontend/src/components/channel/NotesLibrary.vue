<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Search, Plus, NotebookPen, LoaderCircle, RefreshCw, AudioLines, MoreHorizontal, Trash2 } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { useContentStore } from '@/stores/content';
import { useConfirmation } from '@/composables/useConfirmation';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import PreviewSurface from '@/components/dashboard/PreviewSurface.vue';
import EmptyStateArtwork from '@/components/empty-state/EmptyStateArtwork.vue';
import LumenCredit from '@/components/shell/LumenCredit.vue';
import { notesRoot, notesSeries } from '@/lib/notes-slides';
import type { Channel, Item } from '@/types';
import type { NotesLibraryEntry } from '../../../../shared/recap';
import { Notice } from '@/components/ui/notice';
import ChannelProgramButton from './ChannelProgramButton.vue';

const props=defineProps<{channel:Channel;items:Item[];sources?:{channel:Channel;items:Item[]}[];canEdit:boolean;canCreate?:boolean;creating:boolean;refreshKey:number}>();
const emit=defineEmits<{edit:[item:Item,channelId:string];create:[]}>();
const entries=ref<(NotesLibraryEntry&{channelId:string})[]>([]),query=ref(''),loading=ref(false),error=ref('');
const content=useContentStore(),{confirmAction}=useConfirmation();
const changing=ref(false);
const sources=computed(()=>props.sources??[{channel:props.channel,items:props.items}]);
const rootItems=computed(()=>sources.value.flatMap(source=>source.items.filter(item=>item.type==='notes'&&notesRoot(source.items,item).id===item.id).map(item=>({item,channelId:source.channel.id,slides:notesSeries(source.items,item).length}))));
const allCards=computed(()=>rootItems.value.map(card=>({...card,entry:entries.value.find(entry=>entry.channelId===card.channelId&&entry.itemId===card.item.id)})));
const cards=computed(()=>allCards.value.filter(card=>[card.entry?.title,card.item.title,card.entry?.excerpt,...card.entry?.recaps.map(set=>set.title)??[]].join(' ').toLocaleLowerCase().includes(query.value.toLocaleLowerCase())));
let request=0,controller:AbortController|undefined;
async function load(){
  const token=++request;controller?.abort();const abort=new AbortController();controller=abort;loading.value=true;error.value='';
  const results=await Promise.allSettled(sources.value.map(async source=>{
    const response=await fetch(`/api/notes/channels/${encodeURIComponent(source.channel.id)}/library`,{signal:abort.signal});
    if(!response.ok)throw Error('Some saved notes could not be loaded. Try again.');
    const result=await response.json();return {entries:(result.entries as NotesLibraryEntry[]).map(entry=>({...entry,channelId:source.channel.id}))};
  }));
  if(token!==request||abort.signal.aborted)return;
  entries.value=results.flatMap(result=>result.status==='fulfilled'?result.value.entries:[]);
  if(results.some(result=>result.status==='rejected'))error.value='Some saved notes could not be loaded. Try again.';
  loading.value=false;
}
function title(card:typeof cards.value[number]){return card.entry?.title||card.entry?.recaps[0]?.title||card.item.title||'Untitled notes';}
async function removeNote(card:typeof cards.value[number]){
  if(changing.value)return;
  if(!await confirmAction({title:'Delete note?',description:'This permanently deletes this note, its transcript, slides and creatives. This cannot be undone.',confirmLabel:'Delete note',cancelLabel:'Keep note',tone:'danger',items:[{name:title(card),kind:'notes',description:'Notes, transcript, slides and creatives'}],note:'Shared media stays in your library.'}))return;
  changing.value=true;
  try{
    const response=await fetch(`/api/notes/channels/${encodeURIComponent(card.channelId)}/items/${encodeURIComponent(card.item.id)}`,{method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify({contentVersion:content.content.updatedAt})});
    const result=await response.json();if(!response.ok)throw Error(result.error||'This note could not be updated.');
    await content.load({force:true});await load();
    toast.success('Note deleted');
  }catch(cause){toast.error((cause as Error).message);await content.load({force:true});await load();}
  finally{changing.value=false;}
}
function date(value:string){return new Date(value).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});}
watch(()=>[sources.value.map(source=>source.channel.id).join(','),props.canEdit,props.refreshKey,rootItems.value.map(card=>`${card.channelId}:${card.item.id}`).join(',')] as const,()=>{if(!props.canEdit){entries.value=[];return;}void load();},{immediate:true});
onBeforeUnmount(()=>{request++;controller?.abort();});
</script>
<template>
  <section class="notes-library" aria-label="Notes visual library">
    <header class="notes-library-heading"><div class="notes-library-title"><h1>Notes</h1></div><div class="notes-library-heading-actions"><ChannelProgramButton :key="channel.id" :channel="channel" /><Button variant="accent" :disabled="!canEdit||canCreate===false||creating" @click="emit('create')"><LoaderCircle v-if="creating" :size="15" class="animate-spin"/><Plus v-else :size="15"/>New creation</Button></div></header>
    <div class="notes-library-toolbar"><label><Search :size="14"/><input v-model="query" type="search" placeholder="Find a creation…" aria-label="Find a creation" /></label></div>
    <Notice v-if="error" class="notes-library-error" :message="error"><template #actions><button type="button" @click="load"><RefreshCw :size="12"/>Try again</button></template></Notice>
    <div v-if="loading&&!entries.length" class="notes-library-loading" role="status"><LoaderCircle :size="16" class="animate-spin"/>Loading saved creations…</div>
    <div v-if="!canEdit" class="notes-library-empty"><NotebookPen :size="24"/><h2>Your notes are private</h2><p>An author role is needed to open this library.</p></div>
    <div v-else-if="!rootItems.length" class="notes-library-empty"><EmptyStateArtwork subject="notes"/><h2>Make room for the next message</h2><p>Capture a transcript, write your notes and create something to share.</p><Button :disabled="canCreate===false||creating" variant="outline" @click="emit('create')"><Plus :size="14"/>Create your first note</Button></div>
    <div v-else-if="!cards.length" class="notes-library-empty"><Search :size="22"/><h2>No matching creations</h2><button @click="query=''">Clear search</button></div>
    <div v-else class="notes-library-grid">
      <article v-for="card in cards" :key="`${card.channelId}:${card.item.id}`" class="notes-creation-card" :data-item-id="card.item.id" :data-channel-id="card.channelId">
        <button class="notes-creation-open" :disabled="changing" :aria-label="`Open workspace: ${title(card)}`" @click="emit('edit',card.item,card.channelId)">
        <span class="notes-creation-art" aria-hidden="true">
          <template v-if="card.entry?.recaps.length"><span class="notes-deck-back" :data-theme="card.entry.recaps[0].design.theme"/><span class="notes-deck-cover" :data-theme="card.entry.recaps[0].design.theme"><small>SERMON NOTES</small><strong>{{card.entry.recaps[0].title}}</strong><LumenCredit/></span></template>
          <PreviewSurface v-else :item="card.item" thumbnail/>
        </span>
        <span class="notes-creation-info"><span class="notes-creation-date">{{card.entry?.updatedAt?date(card.entry.updatedAt):'Saved on this station'}}</span><span class="notes-creation-title">{{title(card)}}</span><span class="notes-creation-meta"><span><NotebookPen :size="12"/>{{card.slides}} {{card.slides===1?'slide':'slides'}}</span><span><AudioLines :size="12"/>{{card.entry?.phrases??0}} {{card.entry?.phrases===1?'phrase':'phrases'}}</span></span></span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child><button class="notes-card-menu" :disabled="changing||loading" :aria-label="`Options for ${title(card)}`"><MoreHorizontal :size="18"/></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="w-44">
            <DropdownMenuItem variant="destructive" @select="removeNote(card)"><Trash2 :size="14"/><span class="whitespace-nowrap">Delete note…</span></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </article>
    </div>
  </section>
</template>
<style scoped>
.notes-library{height:100%;min-height:0;display:flex;flex-direction:column;color:var(--text-primary);background:var(--surface-1);overflow:auto;scroll-padding-bottom:110px}.notes-library-heading{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;padding:24px 24px 16px}.notes-library-heading-actions{display:flex;gap:8px;flex-wrap:wrap}.notes-library-heading h1{font-size:18px;font-weight:600;letter-spacing:-.3px}.notes-library-heading p{font-size:12px;color:var(--text-muted);margin-top:6px}.notes-library-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 24px 20px;font-size:11px;color:var(--text-muted)}.notes-creation-card:hover{border-color:var(--text-muted)}.notes-library-toolbar label{display:flex;align-items:center;gap:8px;border:1px solid var(--border-hair);border-radius:9px;padding:8px 10px;background:var(--surface-2);width:250px;max-width:70%}.notes-library-toolbar input{width:100%;min-width:0;outline:none;background:transparent;font-size:12px;color:var(--text-primary)}.notes-library-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));align-content:start;gap:18px;padding:0 24px 110px}.notes-creation-card{text-align:left;cursor:pointer;transition:border-color .15s;min-width:0;overflow:hidden;border:1px solid var(--border-hair);border-radius:14px;background:var(--surface-1);display:flex;flex-direction:column}.notes-creation-art{position:relative;display:block;width:100%;height:150px;overflow:hidden;background:var(--bg-base);border-bottom:1px solid var(--border-hair);cursor:pointer}.notes-creation-art :deep(.preview-surface){height:100%;width:100%}.notes-deck-cover,.notes-deck-back{position:absolute;top:12px;left:50%;width:96px;height:126px;border-radius:2px;background:#f1eadf;color:#292b2e}.notes-deck-back{transform:translateX(-39%) rotate(9deg);opacity:.7;box-shadow:0 8px 24px #0003}.notes-deck-cover{transform:translateX(-54%) rotate(-3deg);display:flex;flex-direction:column;align-items:flex-start;text-align:left;padding:10px;gap:7px;box-shadow:0 8px 20px #0004}.notes-deck-cover strong{font:18px/1.05 Georgia,serif;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}.notes-deck-cover small{font-size:6px;letter-spacing:.08em}.notes-deck-cover>span{font-size:7px;max-height:23px;overflow:hidden}.notes-deck-cover :deep(.lumen-credit){margin-top:auto;font-size:6px}.notes-deck-cover :deep(svg){width:10px;height:10px}.notes-deck-cover :deep(.credit-wordmark){font-size:9px}[data-theme=verdant]{background:#e8e9d8;color:#37422d}[data-theme=aurora]{background:linear-gradient(140deg,#14172e,#373460);color:#f4eeff}[data-theme=ember]{background:linear-gradient(135deg,#6a302c,#d79b6d);color:#fff4e9}[data-theme=pinboard]{background:linear-gradient(160deg,#7d2fd8,#5410a6);color:#fff}[data-theme=headline]{background:#efeadf;color:#111}[data-theme=glow]{background:radial-gradient(circle at 20% 15%,#7c3aed,transparent 60%),radial-gradient(circle at 90% 40%,#ff4fa3,transparent 55%),#0d0a26;color:#fff}[data-theme=riso]{background:radial-gradient(circle at 85% 18%,#ff4fa3 0 26%,transparent 27%),#f3eee2;color:#1f4fd8}[data-theme=notebook]{background:repeating-linear-gradient(180deg,transparent 0 11px,#cfe0f4 11px 12px),#fffdf5;color:#1f2a44}[data-theme=luxe]{background:#0c0b09;color:#e9cf8f}.notes-art-badge{position:absolute;bottom:10px;left:10px;display:flex;align-items:center;gap:5px;border:1px solid #ffffff18;background:#151619ed;color:#e7e7e9;border-radius:6px;padding:5px 7px;font-size:9px}.notes-creation-info{padding:14px 16px 16px;display:flex;flex-direction:column;flex:1}.notes-creation-date{color:var(--text-muted);font-size:10px}.notes-creation-title{font-size:15px;font-weight:600;margin:7px 0;line-height:1.4;overflow-wrap:anywhere}.notes-creation-excerpt{font-size:12px;color:var(--text-muted);line-height:1.65;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:39px}.notes-creation-meta{display:flex;gap:12px;margin-top:6px;font-size:11px;color:var(--text-muted)}.notes-creation-meta span{display:flex;align-items:center;gap:5px}.notes-creation-card footer{display:flex;flex-wrap:wrap;gap:5px;padding:0 13px 16px}.notes-creation-card footer button{font-size:11px}.notes-library-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:50px 24px;gap:14px;text-align:center}.notes-library-empty h2{font-size:18px}.notes-library-empty p{font-size:12px;color:var(--text-muted);max-width:330px;line-height:1.7}.notes-library-footnote{padding:4px 24px 110px;font-size:11px;color:var(--text-muted)}.notes-library-error,.notes-library-loading{display:flex;align-items:center;gap:10px;padding:12px 24px;font-size:12px}.notes-library-error{color:var(--status-live)}.notes-library-error button{display:flex;gap:5px}.notes-library button:focus-visible{outline:2px solid var(--accent);outline-offset:-3px}@media(max-width:600px){.notes-library-heading{padding:18px 16px}.notes-library-toolbar{padding-inline:16px}.notes-library-grid{padding-inline:16px;gap:14px}.notes-library-footnote{padding-inline:16px}}
.notes-creation-card{position:relative;cursor:default}.notes-creation-open{text-align:left;display:flex;flex-direction:column;width:100%;flex:1;cursor:pointer}.notes-creation-open:disabled{cursor:default}.notes-card-menu{position:absolute;right:10px;top:10px;width:30px;height:30px;display:grid;place-items:center;border-radius:8px;background:var(--surface-1);color:var(--text-muted);border:1px solid var(--border-hair);box-shadow:0 2px 8px #0002}.notes-card-menu:hover{background:var(--surface-3);color:var(--text-primary)}.notes-library-title{display:flex;align-items:center;gap:7px}.notes-creation-card:hover:has(.notes-creation-open:disabled){border-color:var(--border-hair)}
</style>
