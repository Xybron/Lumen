<script setup lang="ts">
import { ariaKeys, keyName, keys as keyLabel } from '@/lib/platform-keys';
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import EmptyStateArtwork from '@/components/empty-state/EmptyStateArtwork.vue';
import ChannelGroupPicker from '@/components/channel/ChannelGroupPicker.vue';
import { computed,ref,watch,onMounted,onBeforeUnmount,nextTick } from 'vue';
import { BookOpen,Music2,Search,ArrowRight,ChevronLeft,ChevronRight,Plus,EyeOff,Check,Pin,PinOff,Pencil,ArrowUp,ArrowDown,X,History,ExternalLink,MoreHorizontal,Settings2,GripVertical } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { VueDraggable } from 'vue-draggable-plus';
import { Button } from '@/components/ui/button';
import { DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Skeleton, LoadingSkeleton, SkeletonIndicator } from '@/components/ui/skeleton';
import { useWorshipStore } from '@/stores/worship';
import { useSharedListeningStore } from '@/stores/shared-listening';
import { useIdentityStore } from '@/stores/identity';
import { usePresenceStore } from '@/stores/presence';
import { useContentStore } from '@/stores/content';
import { useStudioStore } from '@/stores/studio';
import { openProjection } from '@/lib/tauri';
import { useConfirmation } from '@/composables/useConfirmation';
import { worshipRequest } from '@/lib/worship/api';
import { lyricsViews, lyricsViewGeneration } from '@/lib/worship/lyrics-view-cache';
import { scriptureViews, scriptureViewGeneration } from '@/lib/worship/scripture-view-cache';
import { newSongSectionId } from '@/lib/worship/song-paste';
import { hasKeyboardPopup, interactiveKeyboardTarget, isPrimaryKey } from '@/lib/keyboard-scope';
import ChannelCuePreview from '@/components/channel/ChannelCuePreview.vue';
import BibleLibraryDialog from '@/components/channel/BibleLibraryDialog.vue';
import SongEditorDialog from '@/components/channel/SongEditorDialog.vue';
import SongDiscoveryDialog from '@/components/channel/SongDiscoveryDialog.vue';
import LocalListeningPanel from '@/components/channel/LocalListeningPanel.vue';
import LiveScriptureMatches from '@/components/channel/LiveScriptureMatches.vue';
import ChannelProgramPanel from '@/components/channel/ChannelProgramPanel.vue';
import type { Channel } from '@/types';
import type { Verse,Song,SongSection,CueSelection,WorshipCommand,ScriptureSelection,ScriptureSearchResult,ScriptureSearchChoice,LyricsSearchHit } from '../../../shared/worship';
import { Notice } from '@/components/ui/notice';
type LyricsSelection=Extract<CueSelection,{kind:'lyrics'}>;

const props=defineProps<{channel:Channel}>(),store=useWorshipStore(),identity=useIdentityStore(),presence=usePresenceStore(),content=useContentStore(),studio=useStudioStore();
const sharedListening=useSharedListeningStore();
const discoveryOpen=ref(false);
async function importedSong(song:Song,add:boolean){
  rememberSong(song);
  await loadSongs();
  if(add){
    if(!canOperate.value)throw new Error('The song is saved in your library. Take control of Lyrics to add it to the setlist.');
    const ids=store.workspaces[props.channel.id]?.setlist??[];
    if(!ids.includes(song.id))await store.command(props.channel.id,{type:'setlist',songIds:[...ids,song.id]});
  }
  toast.success(add?'Song ready in your library and setlist.':'Song ready in your library.');
  await search();
}
const lyricsCacheGeneration=lyricsViewGeneration,scriptureCacheGeneration=scriptureViewGeneration;
const savedScripture=props.channel.kind==='scripture'?scriptureViews.get(props.channel.id):undefined;
const scriptureTab=ref<'search'|'pinned'>(savedScripture?.tab??'search'),pinsError=ref(''),pinsLoading=ref(false);
function matchingPin(selection:ScriptureSelection){return store.scripturePins.find(p=>p.selection.versionId===selection.versionId&&p.selection.book===selection.book&&p.selection.chapter===selection.chapter&&p.selection.verse===selection.verse&&(p.selection.endVerse??p.selection.verse)===(selection.endVerse??selection.verse));}
async function refreshPins(){pinsLoading.value=true;try{await store.refreshPins();pinsError.value='';}catch{pinsError.value='Could not load pinned passages. Try again.';}finally{pinsLoading.value=false;}}
async function toggleScripturePin(selection:ScriptureSelection){
  if(store.pinsBusy)return;
  const existing=matchingPin(selection);
  try{await store.savePin(selection,existing?.id);if(existing)toast('Passage unpinned',{action:{label:'Undo',onClick:()=>{void store.savePin(selection).catch(()=>toast.error('Could not restore this pin. Try again.'));}}});}
  catch{toast.error('Could not save your pins. Please try again.');}
}
watch(scriptureTab,tab=>{if(tab==='pinned')void refreshPins();});
const savedLyrics=props.channel.kind==='lyrics'?lyricsViews.get(props.channel.id):undefined;
const workspace=ref<HTMLElement|null>(null);
const songCues=ref<HTMLElement|null>(null);
const scripture=computed(()=>props.channel.kind==='scripture'),state=computed(()=>store.workspaces[props.channel.id]),draft=computed(()=>store.drafts[props.channel.id]);
const canOperate=computed(()=>!!state.value&&identity.can(props.channel.id,'author')&&presence.isMine(props.channel.id));
const { confirmAction }=useConfirmation();
// Scripture has no channel menu, so the lock notice carries its own Take control.
async function takeControl(){
  const id=props.channel.id,controller=presence.controllerOf(id),holder=presence.userName(controller);
  if(!identity.can(id,'author'))return;
  if(await confirmAction({title:'Take control?',description:`You will control “${props.channel.name}” instead of ${holder??'the team member who held it last'}.`,confirmLabel:'Take control'})&&presence.controllerOf(id)===controller)presence.takeover(id);
}
const sending=computed(()=>!!store.saving[props.channel.id]);
const preparing=computed(()=>!!store.preparing[props.channel.id]);
const canSend=computed(()=>!!draft.value&&canOperate.value&&!sending.value&&!preparing.value);
const listeningActive=computed(()=>scripture.value&&(!!store.listening[props.channel.id]?.session||sharedListening.isLinked(props.channel.id)));
const liveTopMatchGroup=computed(()=>scripture.value?store.scriptureTopMatches[props.channel.id]??null:null);
const liveMatchItems=computed(()=>liveTopMatchGroup.value?.items??[]);
const liveTranscript=computed(()=>store.sharedResults[props.channel.id]?.transcript||store.listening[props.channel.id]?.result?.transcript||liveTopMatchGroup.value?.transcript||'');
// Channels publish content only. Presence is informational, and comes from the
// committed Studio composition rather than the currently selected draft scene.
const onProgram=computed(()=>{
  const production=studio.state;if(!production||!state.value?.live||state.value.blanked)return false;
  const sources=new Set(production.sources.filter(source=>source.kind==='channel'&&source.channelId===props.channel.id).map(source=>source.id));
  return production.program?.layers.some(layer=>layer.kind==='source'&&sources.has(layer.sourceId??'')&&layer.visible&&layer.opacity>0&&layer.x<100&&layer.y<100&&layer.x+layer.width>0&&layer.y+layer.height>0)??false;
});
const canLibrary=computed(()=>identity.me?.isAdmin||identity.grants.some(g=>['owner','author'].includes(g.role)));
const query=ref(savedLyrics?.query??savedScripture?.query??''),searchInput=ref<HTMLInputElement>(),verses=ref<Verse[]>(savedScripture?.verses??[]),songs=ref<Song[]>(savedLyrics?.songs??[]),allSongs=ref<Song[]>(savedLyrics?.allSongs??[]),searching=ref(!scripture.value&&!savedLyrics),searchError=ref(''),loading=ref(!state.value),loadError=ref(''),songsLoading=ref(!scripture.value&&!savedLyrics),songsError=ref(''),booksLoading=ref(false),booksError=ref(''),versionsError=ref('');
const searchInfo=ref<ScriptureSearchResult|null>(savedScripture?.searchInfo??null),searchActive=ref(-1),completedSearch=ref(savedLyrics?.completedSearch??savedScripture?.completedSearch??'');
const songMatches=ref<Record<string,LyricsSearchHit['match']>>(savedLyrics?.songMatches??{}),selectedSongSnapshot=ref<Song|null>(savedLyrics?.selectedSongSnapshot??null);
const rememberedSongs=ref<Record<string,Song>>(savedLyrics?.rememberedSongs??{});
const searchChoices=computed(()=>searchInfo.value?.resolution.suggestions??[]);
const searchResultsId=computed(()=>`${scripture.value?'scripture':'lyrics'}-results-${props.channel.id}`);
const activeSearchId=computed(()=>searchActive.value<0?undefined:`${searchResultsId.value}-${searchActive.value}`);
const searchLabel=computed(()=>{
  const info=searchInfo.value;
  if(!query.value.trim())return '';
  if(searching.value)return 'Searching…';
  if(info?.resolution.kind==='ambiguous')return searchChoices.value.length?'Choose a book':'No matching passages';
  if(info?.resolution.label)return info.resolution.label;
  return info?.keywordMode==='relaxed'?'Matching key words':'Matching words';
});
const books=ref<{book:number;name:string;chapters:number}[]>(savedScripture?.books??[]),book=ref(savedScripture?.book??43),chapter=ref(savedScripture?.chapter??3),libraryOpen=ref(false),songOpen=ref(false),editingSong=ref<Song|null>(null),legacySections=ref<SongSection[]>([]),selectedSongId=ref(savedLyrics?.selectedSongId??'');
// A search hit may be outside the first 500 browse entries. Keep its canonical
// song available as queries change, without treating the browse cap as a library
// limit or losing the matched section while the operator is preparing it.
const selectedSong=computed(()=>[selectedSongSnapshot.value,...allSongs.value].filter((song):song is Song=>!!song&&song.id===selectedSongId.value).sort((a,b)=>b.revision-a.revision)[0]);
const setlist=computed(()=>state.value?.setlist.map(id=>allSongs.value.find(s=>s.id===id)??rememberedSongs.value[id]).filter((s):s is Song=>!!s)??[]);
const orderedSongs=ref<Song[]>([]),setlistDragging=ref(false),setlistSaving=ref(false),setlistAnnouncement=ref('');
let dragOrder:string[]=[],dragChannel='',dragCancelled=false;
watch(setlist,songs=>{if(!setlistDragging.value&&!setlistSaving.value)orderedSongs.value=[...songs];},{immediate:true});
function startSetlistDrag(){
  setlistDragging.value=true;dragOrder=[...state.value.setlist];dragChannel=props.channel.id;dragCancelled=false;
  lastTouch=null;touchClickUntil=performance.now()+700;setlistAnnouncement.value='Moving song. Press Escape to cancel.';
}
async function saveSetlistOrder(ids:string[],before:string[],channelId:string){
  if(disposed||channelId!==props.channel.id||!canOperate.value||sending.value||setlistSaving.value)return;
  if(JSON.stringify(state.value.setlist)!==JSON.stringify(before)){toast('The setlist changed. Please try moving the song again.');return;}
  if(JSON.stringify(ids)===JSON.stringify(before))return;
  setlistSaving.value=true;
  try{await store.command(channelId,{type:'setlist',songIds:ids});setlistAnnouncement.value='Setlist order saved.';}
  catch{setlistAnnouncement.value='Could not save the order. The saved setlist has been restored.';}
  finally{setlistSaving.value=false;if(!disposed)orderedSongs.value=[...setlist.value];}
}
async function endSetlistDrag(){
  const moved=orderedSongs.value.map(song=>song.id),visible=new Set(moved);
  // Preserve any library entries that have not loaded into the visible list.
  let position=0;const ids=dragOrder.map(id=>visible.has(id)?moved[position++]:id);
  setlistDragging.value=false;lastTouch=null;touchClickUntil=performance.now()+700;
  if(!dragCancelled)await saveSetlistOrder(ids,dragOrder,dragChannel);
  else setlistAnnouncement.value='Move cancelled.';
  if(!disposed)orderedSongs.value=[...setlist.value];
}
function cancelSetlistDrag(event:KeyboardEvent){if(event.key==='Escape'&&setlistDragging.value){dragCancelled=true;event.preventDefault();event.stopPropagation();setlistAnnouncement.value='Move cancelled. Release the song to finish.';}}
async function moveSetlistSong(songId:string,direction:number){
  if(setlistDragging.value||setlistSaving.value||!canOperate.value||sending.value)return;
  const before=[...state.value.setlist],from=before.indexOf(songId),to=from+direction;
  if(from<0||to<0||to>=before.length)return;
  const ids=[...before];ids.splice(from,1);ids.splice(to,0,songId);
  await saveSetlistOrder(ids,before,props.channel.id);
}
async function setlistHandleKey(event:KeyboardEvent,songId:string){
  if(!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key)||event.repeat)return;
  event.preventDefault();event.stopPropagation();const handle=event.currentTarget as HTMLButtonElement;
  await moveSetlistSong(songId,event.key==='ArrowUp'?-1:1);await nextTick();
  if(!disposed&&handle.isConnected&&!handle.disabled&&(document.activeElement===document.body||document.activeElement===handle))handle.focus({preventScroll:true});
}
const chapters=computed(()=>books.value.find(b=>b.book===book.value)?.chapters??1);
const passage=ref<ScriptureSelection|null>(savedScripture?.passage??null),rangeEnd=ref(1);
const legacyItems=computed(()=>content.content.playlists.find(p=>p.id===props.channel.playlistId)?.items??[]);
let timer:number|undefined,searchAbort:AbortController|undefined,searchRevision=0,disposed=false;
let openingSearchFocus=scripture.value;
function cancelOpeningSearchFocus(){
  openingSearchFocus=false;
  window.removeEventListener('pointerdown',cancelOpeningSearchFocus,true);
  window.removeEventListener('keydown',cancelOpeningSearchFocus,true);
}
// The search mounts with the workspace chrome. Focus it once on entry, never
// on later channel, result or cue responses, and respect external interactions.
watch(searchInput,input=>{
  if(!input||!openingSearchFocus)return;
  cancelOpeningSearchFocus();
  if(disposed||!scripture.value||!input.isConnected||libraryOpen.value||songOpen.value)return;
  if(document.querySelector('[role="dialog"],[role="menu"],[role="listbox"]:not([data-channel-search-results]),[data-studio-layer-menu],[data-animation-editor]'))return;
  if(document.activeElement?.closest('[data-testid="floating-multiview"],[data-testid="studio-multiview"]'))return;
  input.focus({preventScroll:true});
},{flush:'post'});
function run(task:Promise<unknown>){void task.catch(()=>{});}
async function action(command:WorshipCommand){if(canOperate.value)await store.command(props.channel.id,command).catch(()=>{});}
async function prepare(selection:CueSelection){try{await store.prepare(props.channel.id,selection);}catch(e){toast.error((e as Error).message);}}
function verseSelection(v:Verse):ScriptureSelection{return {kind:'scripture',versionId:v.versionId,book:v.book,chapter:v.chapter,verse:v.verse,...(v.endVerse?{endVerse:v.endVerse}:{})};}
function coversPassage(rows:Verse[],start:number,end:number){
  if(!rows.length||(rows.at(-1)!.endVerse??rows.at(-1)!.verse)-rows[0].verse>11)return false;
  let next=start;
  for(const row of rows){if(row.verse>next)return false;next=Math.max(next,(row.endVerse??row.verse)+1);if(next>end)return true;}
  return false;
}
function prepareVerse(v:Verse,event?:MouseEvent){
  // A native double-click emits two clicks before dblclick. The first prepares;
  // the second must not start a redundant request or race the explicit send.
  if(event&&event.detail>1)return;
  run(prepare(verseSelection(v)));
}
function sendVerse(v:Verse){
  if(disposed||!canOperate.value||sending.value||state.value?.versionId!==v.versionId)return;
  // The server resolves this exact selection authoritatively. Never await a
  // private preview or read an older draft here: its response may arrive late,
  // fail, or be superseded, and must never trigger another publication.
  run(action({type:'take',selection:verseSelection(v)}));
}
function sendScriptureSelection(selection:ScriptureSelection){
  if(disposed||!canOperate.value||sending.value||state.value?.versionId!==selection.versionId)return;
  run(action({type:'take',selection}));
}
function rememberSong(song:Song){
  const index=allSongs.value.findIndex(existing=>existing.id===song.id);
  if(index>=0){if(allSongs.value[index].revision<song.revision)allSongs.value[index]=song;}
  else rememberedSongs.value[song.id]=song;
  const keep=new Set([...(state.value?.setlist??[]),song.id,selectedSongId.value]);
  for(const id of Object.keys(rememberedSongs.value))if(!keep.has(id))delete rememberedSongs.value[id];
}
const pendingSongs=new Map<string,Promise<void>>();
async function hydrateSetlist(){
  const missing=(state.value?.setlist??[]).filter(id=>!allSongs.value.some(song=>song.id===id)&&!rememberedSongs.value[id]);
  let cursor=0;
  await Promise.all(Array.from({length:Math.min(4,missing.length)},async()=>{
    while(cursor<missing.length){const id=missing[cursor++];let pending=pendingSongs.get(id);if(!pending){pending=(async()=>{try{const song=await worshipRequest<Song>(`/songs/${encodeURIComponent(id)}`);if(!disposed)rememberedSongs.value[id]=song;}catch{/* Removed songs do not block the remaining library. */}finally{pendingSongs.delete(id);}})();pendingSongs.set(id,pending);}await pending;}
  }));
}
watch(()=>state.value?.setlist,()=>{if(!scripture.value&&!songsLoading.value)void hydrateSetlist();});
async function loadSongs(){
  songsLoading.value=true;songsError.value='';
  try {
  const available=await worshipRequest<Song[]>('/songs');if(disposed)return;allSongs.value=available;
  await hydrateSetlist();
  }catch(e){if(!disposed)songsError.value=(e as Error).message;}finally{songsLoading.value=false;}
}
function searchKey(){return `${props.channel.id}\n${scripture.value?state.value?.versionId??'KJV':'lyrics'}\n${query.value}`;}
function resetScriptureResults(){verses.value=[];searchInfo.value=null;searchActive.value=-1;passage.value=null;}
async function search(silent=false){
  if(disposed||scripture.value&&!state.value)return;
  if(scripture.value&&!query.value.trim()){searchAbort?.abort();searchRevision++;resetScriptureResults();searching.value=false;searchError.value='';completedSearch.value=searchKey();return;}
  searchAbort?.abort();const abort=new AbortController();searchAbort=abort;const revision=++searchRevision,key=searchKey();searching.value=!silent;searchError.value='';if(!silent)passage.value=null;
  try{
    if(scripture.value){const result=await worshipRequest<ScriptureSearchResult>(`/scripture?version=${encodeURIComponent(state.value?.versionId??'KJV')}&q=${encodeURIComponent(query.value)}`,{signal:abort.signal});if(revision!==searchRevision||disposed)return;verses.value=result.verses;searchInfo.value=result;completedSearch.value=key;passage.value=null;const r=result.reference;
      if(r?.chapter&&r.verse&&r.endVerse&&r.endVerse>=r.verse&&r.endVerse-r.verse<=11&&coversPassage(result.verses,r.verse,r.endVerse))passage.value={kind:'scripture',versionId:state.value.versionId,book:r.book,chapter:r.chapter,verse:r.verse,endVerse:r.endVerse};
    }else{const result=await worshipRequest<LyricsSearchHit[]>(`/song-search?q=${encodeURIComponent(query.value)}`,{signal:abort.signal});if(revision!==searchRevision||disposed)return;songs.value=result.map(hit=>hit.song);songMatches.value=Object.fromEntries(result.map(hit=>[hit.song.id,hit.match]));completedSearch.value=key;}
  }catch(e){if(!abort.signal.aborted&&revision===searchRevision&&!disposed)searchError.value=(e as Error).message;}finally{if(revision===searchRevision)searching.value=false;}
}
// Song search answers in milliseconds, so it waits for a shorter typing pause.
watch(query,()=>{clearTimeout(timer);searchAbort?.abort();searchRevision++;searchActive.value=-1;searching.value=true;searchError.value='';if(scripture.value)resetScriptureResults();else{songs.value=[];songMatches.value={};}timer=window.setTimeout(search,scripture.value?120:70);});
async function loadBooks(version=state.value?.versionId,force=false){
  if(!version||!scripture.value)return;
  booksLoading.value=true;booksError.value='';
  try{const available=await store.refreshBooks(version,force);if(disposed||version!==state.value?.versionId)return;books.value=available;if(!books.value.some(b=>b.book===book.value)){book.value=books.value[0]?.book??1;chapter.value=1;}}
  catch(e){if(!disposed&&version===state.value?.versionId)booksError.value=(e as Error).message;}
  finally{if(version===state.value?.versionId)booksLoading.value=false;}
}
watch(()=>state.value?.versionId,async(version,previous)=>{
  if(!version||!scripture.value)return;
  const restoring=!previous&&savedScripture?.versionId===version;
  searchAbort?.abort();searchRevision++;
  if(!restoring){resetScriptureResults();books.value=[];}
  void loadBooks(version);
  const selection=draft.value?.selection;
  if(selection?.kind==='scripture'&&selection.versionId!==version){store.drafts[props.channel.id]=null;await prepare({...selection,versionId:version});}
  if(!disposed&&state.value?.versionId===version)await search(!!restoring);
},{immediate:true});
watch(()=>draft.value?.selection,selection=>{if(selection?.kind==='scripture')rangeEnd.value=selection.endVerse??selection.verse;else if(selection?.kind==='lyrics')selectedSongId.value=selection.songId;},{immediate:true});
watch(selectedSongId,()=>{if(songCues.value)songCues.value.scrollTop=0;},{flush:'post'});
watch(()=>draft.value?.selection,()=>{
  // Reveal a matched section within its own column without moving search focus
  // or scrolling the entire workspace on smaller screens.
  const list=songCues.value,selected=list?.querySelector<HTMLElement>('.w-section-cue.selected');
  if(!list||!selected)return;
  const bounds=list.getBoundingClientRect(),cue=selected.getBoundingClientRect();
  if(cue.top<bounds.top)list.scrollTop-=bounds.top-cue.top;
  else if(cue.bottom>bounds.bottom)list.scrollTop+=Math.min(cue.bottom-bounds.bottom,cue.top-bounds.top);
},{flush:'post'});
watch(()=>store.listening[props.channel.id]?.result?.suggestedQuery,value=>{if(value&&scripture.value&&document.activeElement!==searchInput.value)query.value=value;});
function browse(){scriptureTab.value='search';chapter.value=Math.min(chapter.value,chapters.value);query.value=`${books.value.find(b=>b.book===book.value)?.name??''} ${chapter.value}`;}
function chooseBook(choice:ScriptureSearchChoice){query.value=choice.label;searchInput.value?.focus();}
async function moveSearch(e:KeyboardEvent){
  if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||!['ArrowDown','ArrowUp'].includes(e.key))return;
  e.preventDefault();
  if(searching.value||completedSearch.value!==searchKey())return;
  const count=scripture.value?searchChoices.value.length||verses.value.length:songs.value.length;if(!count)return;
  searchActive.value=(searchActive.value+(e.key==='ArrowDown'?1:searchActive.value<0?0:-1)+count)%count;
  await nextTick();if(activeSearchId.value)document.getElementById(activeSearchId.value)?.scrollIntoView({block:'nearest'});
}
async function firstResult(event?:KeyboardEvent){if(event?.isComposing)return;event?.preventDefault();clearTimeout(timer);const original=searchKey();if(searching.value||completedSearch.value!==original)await search();if(disposed||original!==searchKey()||searchError.value)return;const index=Math.max(0,searchActive.value);if(scripture.value){if(searchChoices.value[index])chooseBook(searchChoices.value[index]);else if(passage.value&&searchActive.value<0)run(prepare(passage.value));else if(verses.value[index])prepareVerse(verses.value[index]);}else if(songs.value[index])selectSearchSong(songs.value[index]);}
function songSelection(song:Song,sectionId?:string):LyricsSelection|null{const section=sectionId?song.sections.find(section=>section.id===sectionId):song.sections[0];return section?{kind:'lyrics',songId:song.id,sectionId:section.id}:null;}
function selectSong(song:Song,sectionId?:string){const selection=songSelection(song,sectionId);if(!selection)return;selectedSongSnapshot.value=song;selectedSongId.value=song.id;rememberSong(song);run(prepare(selection));}
let lastTouch:{key:string;at:number}|null=null,touchClickUntil=0;
function lyricsPointerDown(event:PointerEvent){if(event.pointerType==='mouse')touchClickUntil=0;}
function touchClick(event?:MouseEvent){return !!event&&event.detail>0&&performance.now()<touchClickUntil;}
function lyricsPointerUp(event:PointerEvent,song:Song,sectionId?:string,fromSearch=false){
  if(event.pointerType!=='touch'&&event.pointerType!=='pen')return;
  if(fromSearch&&(searching.value||completedSearch.value!==searchKey()||!songs.value.some(result=>result.id===song.id)))return;
  const selection=songSelection(song,sectionId);if(!selection)return;
  const now=performance.now(),key=`${song.id}:${selection.sectionId}`;
  touchClickUntil=now+700;
  if(lastTouch?.key===key&&now-lastTouch.at<=400){lastTouch=null;sendLyrics(selection);}
  else{lastTouch={key,at:now};selectSong(song,selection.sectionId);}
}
function sendLyrics(selection:LyricsSelection){if(disposed||!canOperate.value||sending.value)return;run(action({type:'take',selection}));}
function sendSong(song:Song,sectionId?:string,event?:MouseEvent,fromSearch=false){if(touchClick(event)||fromSearch&&(searching.value||completedSearch.value!==searchKey()||!songs.value.some(result=>result.id===song.id)))return;const selection=songSelection(song,sectionId);if(selection)sendLyrics(selection);}
function selectSearchSong(song:Song,event?:MouseEvent){if(touchClick(event)||event&&event.detail>1||searching.value||completedSearch.value!==searchKey()||!songs.value.some(result=>result.id===song.id))return;selectSong(song,songMatches.value[song.id]?.sectionId??undefined);}
function selectSetlistSong(song:Song,event?:MouseEvent){if(touchClick(event)||event&&event.detail>1)return;selectSong(song);}
function selectSection(song:Song,sectionId:string,event?:MouseEvent){if(touchClick(event)||event&&event.detail>1)return;selectSong(song,sectionId);}
/** The excerpt split around matched words, which the server marks by offset. */
function excerptParts(match:LyricsSearchHit['match']){
  const parts:{text:string;marked:boolean}[]=[];let at=0;
  for(const [start,end] of match.highlights??[]){if(start<at||end>match.excerpt.length||end<=start)continue;if(start>at)parts.push({text:match.excerpt.slice(at,start),marked:false});parts.push({text:match.excerpt.slice(start,end),marked:true});at=end;}
  if(at<match.excerpt.length)parts.push({text:match.excerpt.slice(at),marked:false});
  return parts;
}
function songMatchLabel(song:Song){
  const index=song.sections.findIndex(section=>section.id===songMatches.value[song.id]?.sectionId);
  return index>=0 ? song.sections[index].label || `Section ${index+1}` : 'Lyrics';
}
function editSong(song:Song|null){editingSong.value=song;legacySections.value=[];songOpen.value=true;}
async function savedSong(song:Song){
  const added=!editingSong.value;
  rememberSong(song);
  if(selectedSongId.value===song.id)selectedSongSnapshot.value=song;
  if(added){
    toast.success(`Added “${song.title}” to the song library.`);
    if(!selectedSongId.value){
      selectedSongSnapshot.value=song;
      selectedSongId.value=song.id;
    }
  }else{
    toast.success(`Saved “${song.title}”.`);
    // Refresh only this song's private cue. Its live snapshot and an unrelated
    // prepared song stay untouched while the library is being edited.
    const selection=draft.value?.selection;
    if(selection?.kind==='lyrics'&&selection.songId===song.id){
      const section=song.sections.find(section=>section.id===selection.sectionId)??song.sections[0];
      if(section)run(prepare({kind:'lyrics',songId:song.id,sectionId:section.id}));
    }
  }
  try{
    await loadSongs();
    if(disposed)return;
    await search();
  }catch{
    if(!disposed)toast.error('Your song was saved. Reopen Lyrics to refresh the library.');
  }
}
function pin(song:Song){rememberSong(song);const ids=state.value.setlist;run(action({type:'setlist',songIds:ids.includes(song.id)?ids.filter(id=>id!==song.id):[...ids,song.id]}));}
function reorder(i:number,d:number){const song=setlist.value[i];if(song)void moveSetlistSong(song.id,d);}
function migrateLyrics(){editingSong.value=null;legacySections.value=legacyItems.value.flatMap(item=>item.stanzas?.length?item.stanzas.map(s=>({id:newSongSectionId(),label:s.label??item.title??'Verse',text:s.lines})):item.body?[{id:newSongSectionId(),label:item.title??'Verse',text:item.body}]:[]).filter(s=>s.text.trim());songOpen.value=true;}
function isPreparedPassage(selection:CueSelection){
  const current=draft.value?.selection;
  return current?.kind==='scripture'&&selection.kind==='scripture'&&current.versionId===selection.versionId&&current.book===selection.book&&current.chapter===selection.chapter&&current.verse===selection.verse&&(current.endVerse??current.verse)===(selection.endVerse??selection.verse);
}
function recentLabel(selection:CueSelection){if(selection.kind==='lyrics')return allSongs.value.find(s=>s.id===selection.songId)?.title??'Song';return `${books.value.find(b=>b.book===selection.book)?.name??'Book '+selection.book} ${selection.chapter}:${selection.verse}${selection.endVerse?'–'+selection.endVerse:''}`;}
function versionChanged(e:Event){const id=(e.target as HTMLSelectElement).value;run(action({type:'version',versionId:id}));}
function take(){if(canSend.value)run(store.take(props.channel.id));}
function keys(e:KeyboardEvent){
  if(e.defaultPrevented||e.isComposing||e.getModifierState('AltGraph')||libraryOpen.value||songOpen.value||hasKeyboardPopup())return;
  const target=e.target instanceof Element?e.target:null;
  if(!target)return;
  if(target.closest('[role="dialog"],[role="menu"],[data-reka-popper-content-wrapper]'))return;
  const listbox=target.closest('[role="listbox"]');
  if(listbox&&(!listbox.matches('[data-channel-search-results]')||!workspace.value?.contains(listbox)))return;
  if(!e.repeat&&isPrimaryKey(e,'k')){e.preventDefault();scriptureTab.value='search';void nextTick(()=>searchInput.value?.focus());return;}
  if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&!(e.metaKey&&e.ctrlKey)&&!e.altKey&&!e.shiftKey){
    if(target.closest('select,textarea,a,[contenteditable]:not([contenteditable="false"])'))return;
    // Search now exposes accessible result navigation as a combobox. Its own
    // input retains Send live; selectors and unrelated comboboxes still cannot
    // publish a prepared cue through their native Enter handling.
    if(target.closest('[role="combobox"]')&&target!==searchInput.value)return;
    const button=target.closest('button');
    // Selection leaves its Prepare button focused. Only content selectors and
    // Send live opt into this chord; unrelated controls retain native behavior.
    if(button&&(!workspace.value?.contains(button)||!button.matches('[data-channel-prepare],[data-testid="channel-send-live"]')))return;
    if(!workspace.value?.contains(target)&&target!==document.body&&target!==document.documentElement)return;
    // Consume native Enter even during a pending prepare/send or held-key repeat
    // so it cannot re-click Prepare, double-publish, or queue an old selection.
    e.preventDefault();e.stopPropagation();if(!e.repeat)take();return;
  }
  if(e.repeat||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
  if(target.closest(interactiveKeyboardTarget))return;
  if(e.key==='ArrowRight'&&state.value?.live){e.preventDefault();run(action({type:'step',direction:1}));}
  if(e.key==='ArrowLeft'&&state.value?.live){e.preventDefault();run(action({type:'step',direction:-1}));}
}
async function loadVersions(force=false){versionsError.value='';try{if(force)await store.refreshVersions();else await store.ensureVersions();}catch(e){if(!disposed)versionsError.value=(e as Error).message;}}
async function load(force=false){
  loading.value=!state.value;loadError.value='';
  // Local metadata and library reads must not hold the whole workspace hostage.
  if(scripture.value){void refreshPins();void loadVersions();}
  else{void loadSongs();void search(!!savedLyrics);}
  try{await store.load(props.channel.id,{force});}
  catch(e){if(!disposed)loadError.value=(e as Error).message;}
  finally{loading.value=false;}
}
function scrollPosition(selector:string){return workspace.value?.querySelector<HTMLElement>(selector)?.scrollTop??0;}
function restoreLyricsScroll(){const saved=savedLyrics??savedScripture;if(!saved)return;for(const [selector,top] of [['.w-library',saved.scroll.library],['.w-setlist-list',savedLyrics?.scroll.setlist??0],['.w-results',saved.scroll.results],['.w-song-cues',savedLyrics?.scroll.cues??0]] as const){const el=workspace.value?.querySelector<HTMLElement>(selector);if(el)el.scrollTop=top;}}
let libraryRefreshTimer:ReturnType<typeof setTimeout>;
function libraryImported(){
  clearTimeout(libraryRefreshTimer);
  libraryRefreshTimer=setTimeout(()=>{
    if(disposed)return;
    if(scripture.value){void loadVersions(true);void loadBooks(state.value?.versionId,true);void refreshPins();}
    else void loadSongs();
    void search();
  },100);
}
onMounted(()=>{
  if(openingSearchFocus){window.addEventListener('pointerdown',cancelOpeningSearchFocus,true);window.addEventListener('keydown',cancelOpeningSearchFocus,true);}
  if(savedLyrics||savedScripture)void nextTick(restoreLyricsScroll);
  void load();window.addEventListener('keydown',cancelSetlistDrag,true);window.addEventListener('keydown',keys);window.addEventListener('lumen:library-imported',libraryImported);
});
onBeforeUnmount(()=>{
  if(scripture.value&&state.value&&scriptureCacheGeneration===scriptureViewGeneration)scriptureViews.set(props.channel.id,{versionId:state.value.versionId,query:query.value,verses:verses.value,searchInfo:searchInfo.value,completedSearch:completedSearch.value,passage:passage.value,books:books.value,book:book.value,chapter:chapter.value,tab:scriptureTab.value,scroll:{library:scrollPosition('.w-library'),results:scrollPosition('.w-results')}});
  if(!scripture.value&&state.value&&lyricsCacheGeneration===lyricsViewGeneration)lyricsViews.set(props.channel.id,{query:query.value,songs:songs.value,allSongs:allSongs.value,songMatches:songMatches.value,selectedSongId:selectedSongId.value,selectedSongSnapshot:selectedSongSnapshot.value,rememberedSongs:rememberedSongs.value,completedSearch:completedSearch.value,scroll:{library:scrollPosition('.w-library'),setlist:scrollPosition('.w-setlist-list'),results:scrollPosition('.w-results'),cues:scrollPosition('.w-song-cues')}});
  disposed=true;window.removeEventListener('keydown',cancelSetlistDrag,true);cancelOpeningSearchFocus();clearTimeout(timer);clearTimeout(libraryRefreshTimer);searchAbort?.abort();window.removeEventListener('keydown',keys);window.removeEventListener('lumen:library-imported',libraryImported);
});
</script>

<template>
  <div ref="workspace" class="w-workspace">
    <h1 class="sr-only">{{channel.name}}</h1>
    <div class="w-layout" :class="{'w-lyrics-layout':!scripture}">
      <aside class="w-library w-sidebar panel" :class="{'w-setlist-panel':!scripture}" :aria-label="scripture?'Bible library':'Service setlist'">
        <ChannelGroupPicker v-if="!scripture" kind="lyrics" workspace />
        <header class="w-sidebar-heading">
          <div><component :is="scripture?BookOpen:Music2" :size="15" /><h2>{{scripture?'Your Bible':'Service setlist'}}</h2><span v-if="!scripture" class="w-sidebar-count">{{setlist.length}}</span></div>
          <Button v-if="scripture" variant="ghost" size="icon" class="!h-7 !w-7" aria-label="Manage Bible library" title="Manage Bible library" @click="libraryOpen=true"><Settings2 :size="14" /></Button>
        </header>
        <div v-if="scripture" class="w-sidebar-body">
          <div class="w-sidebar-browse">
            <label class="w-label">Translation<select :value="state?.versionId" :disabled="!canOperate||!store.versions.length||store.saving[channel.id]" aria-label="Bible version" @change="versionChanged"><option v-for="v in store.versions" :key="v.id" :value="v.id" :disabled="!v.installed">{{v.id}} · {{v.installed?v.name:'Import required'}}</option></select></label>
            <Notice v-if="versionsError" class="w-error" :message="versionsError"><template #actions><button type="button" @click="loadVersions(true)">Retry translations</button></template></Notice><div class="w-browse-fields"><label class="w-label">Book<select v-model.number="book" :disabled="!books.length" aria-label="Bible book" @change="chapter=1;browse()"><option v-for="b in books" :key="b.book" :value="b.book">{{b.name}}</option></select></label><label class="w-label">Chapter<select v-model.number="chapter" :disabled="!books.length" aria-label="Bible chapter" @change="browse"><option v-for="c in chapters" :key="c" :value="c">{{c}}</option></select></label></div>
            <button class="w-button wide" :disabled="!books.length" @click="browse">Browse verses<ArrowRight :size="14" /></button>
          </div>
          <p v-if="booksLoading&&!books.length" class="w-sidebar-empty" role="status">Loading books from this station…</p><Notice v-if="booksError" class="w-error" :message="booksError"><template #actions><button type="button" @click="loadBooks(state?.versionId,true)">Retry books</button></template></Notice>
          <section class="w-sidebar-recents" aria-label="Recent passages">
            <h3><History :size="13" />Recent passages</h3>
            <div v-if="state&&!state.recent.length" class="w-sidebar-empty"><p>Sent passages appear here.</p></div>
            <div v-else class="w-recent-list"><button v-for="(selection,i) in state?.recent.slice(0,8)" :key="i" class="w-recent" :class="{selected:isPreparedPassage(selection)}" :aria-current="isPreparedPassage(selection)?'true':undefined" data-channel-prepare @click="prepare(selection)"><span><b>{{recentLabel(selection)}}</b><small v-if="selection.kind==='scripture'">{{selection.versionId}}</small></span><ChevronRight :size="12" /></button></div>
          </section>
        </div>
        <VueDraggable v-else v-model="orderedSongs" class="w-sidebar-body w-setlist-list" handle=".w-setlist-handle" draggable=".w-setlist-song" :disabled="!canOperate||sending||setlistSaving||setlist.length<2" :animation="160" :force-fallback="true" :fallback-tolerance="5" :scroll-sensitivity="45" :scroll-speed="9" ghost-class="w-setlist-ghost" chosen-class="w-setlist-chosen" @start="startSetlistDrag" @end="endSetlistDrag">
          <p v-if="songsLoading&&!setlist.length" class="w-sidebar-empty" role="status">Loading saved songs…</p><Notice v-else-if="songsError" class="w-error" :message="songsError"><template #actions><button type="button" @click="loadSongs">Retry songs</button></template></Notice><div v-else-if="state&&!setlist.length" class="w-sidebar-empty"><p>Pin songs from the library to build your service setlist.</p></div>
          <div v-for="(song,i) in orderedSongs" :key="song.id" :data-song-id="song.id" class="w-setlist-song" :class="{selected:selectedSongId===song.id}">
            <button class="w-setlist-handle" :aria-label="`Reorder ${song.title}`" :title="'Drag to reorder · ' + keyLabel('alt+up') + ' or ' + keyLabel('alt+down')" aria-describedby="setlist-drag-help" :disabled="!canOperate||sending||setlistSaving||setlist.length<2" @click.stop.prevent @dblclick.stop.prevent @keydown="setlistHandleKey($event,song.id)"><span>{{String(i+1).padStart(2,'0')}}</span><GripVertical :size="14" /></button>
            <button class="w-setlist-select" data-channel-prepare :aria-current="selectedSongId===song.id?'true':undefined" title="Click to prepare · Double-click to send live" @pointerdown="lyricsPointerDown" @pointerup="lyricsPointerUp($event,song)" @click="selectSetlistSong(song,$event)" @dblclick.prevent.stop="sendSong(song,undefined,$event)"><span class="w-setlist-label"><b>{{song.title}}</b><small>{{song.sections.length}} {{song.sections.length===1?'section':'sections'}}</small></span></button>
            <DropdownMenu><DropdownMenuTrigger as-child><button class="w-icon w-setlist-menu" :aria-label="`Options for ${song.title}`" :title="`Options for ${song.title}`"><MoreHorizontal :size="15" /></button></DropdownMenuTrigger><DropdownMenuContent align="start" side="right" :side-offset="6"><DropdownMenuItem :disabled="!canOperate||sending||i===0" @select="reorder(i,-1)"><ArrowUp :size="14" />Move song up</DropdownMenuItem><DropdownMenuItem :disabled="!canOperate||sending||i===setlist.length-1" @select="reorder(i,1)"><ArrowDown :size="14" />Move song down</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem :disabled="!canOperate||sending" @select="pin(song)"><X :size="14" />Remove from setlist</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
          </div>
        </VueDraggable>
        <span v-if="!scripture" id="setlist-drag-help" class="sr-only">Drag to reorder. Or hold {{ keyName('alt') }} and press the up or down arrow.</span>
        <span v-if="!scripture" class="sr-only" role="status" aria-live="polite">{{setlistAnnouncement}}</span>
        <footer class="w-sidebar-footer">
          <Button v-if="scripture" variant="default" size="md" class="w-full justify-start !text-xs" @click="libraryOpen=true"><Plus :size="14" />Manage versions</Button>
          <template v-else><Button variant="default" size="md" class="w-full justify-start !text-xs" :disabled="!canLibrary" @click="editSong(null)"><Plus :size="14" />Add a song</Button><button v-if="legacyItems.length" class="w-button wide" :disabled="!canLibrary" @click="migrateLyrics">Copy existing slides to a song</button></template>
        </footer>
      </aside>

      <section class="w-search-panel panel">
        <Notice v-if="loadError" class="w-error" :message="loadError"><template #actions><button type="button" @click="load(true)">Reconnect to channel</button></template></Notice><p v-else-if="loading&&!state" class="w-local-loading" role="status">Loading channel from this station…</p>
        <div class="w-search-heading w-scripture-search-heading"><div><h2>{{scripture?'Find a passage':'Find a song'}}</h2><p>{{scripture?'A short reference or a few remembered words.':'A little of the title, or a few remembered lyrics.'}}</p></div><LocalListeningPanel :channel-id="channel.id" :kind="channel.kind" :can-operate="canOperate" popover /></div>
        <div v-if="scripture" class="w-passage-tabs" role="group" aria-label="Passage lists"><button class="w-button" :aria-pressed="scriptureTab==='search'" @click="scriptureTab='search'"><Search :size="14" />Search</button><button class="w-button" :aria-pressed="scriptureTab==='pinned'" @click="scriptureTab='pinned'"><Pin :size="14" />Pinned <span>{{store.scripturePins.length}}</span></button></div>
        <div v-if="scripture && scriptureTab==='pinned'" class="w-pinned-passages">
          <Notice v-if="pinsError" :message="pinsError"><template #actions><button type="button" @click="refreshPins">Try again</button></template></Notice>
          <p v-else-if="pinsLoading&&!store.scripturePins.length" class="w-muted" role="status">Loading pinned passages…</p>
          <div v-else-if="!store.scripturePins.length" class="w-empty"><EmptyStateIcon subject="scripture" /><p>No pinned passages yet. Pin a verse from Search or Prepared to keep it here.</p></div>
          <div v-for="item in store.scripturePins" :key="item.id" class="w-pinned-row"><button class="w-verse-result" :class="{selected:draft?.selection.kind==='scripture'&&matchingPin(draft.selection)?.id===item.id}" data-channel-prepare @click="prepare(item.selection)"><span>{{item.reference}}<small>{{item.selection.versionId}}</small></span><p>{{item.text}}</p></button><button class="w-icon" :disabled="!canLibrary||store.pinsBusy" :aria-label="'Unpin '+item.reference" @click="toggleScripturePin(item.selection)"><PinOff :size="16" /></button></div>
          <p class="w-pins-saved">Saved on this station · Tap to preview</p>
        </div>
        <template v-if="!scripture || scriptureTab==='search'">
        <div data-field-group class="w-search-box"><Search :size="19" /><input ref="searchInput" v-model="query" :aria-label="scripture?'Search scripture':'Search songs'" :placeholder="scripture?'jn3 16, jer20 11, or a few words…':'Part of a title or a few lyrics…'" role="combobox" aria-autocomplete="list" :aria-controls="searchResultsId" :aria-expanded="scripture?!!(query.trim()&&(verses.length||searchChoices.length)):!!songs.length" :aria-activedescendant="activeSearchId" autocomplete="off" spellcheck="false" @keydown="moveSearch" @keydown.enter.exact="firstResult" /><SkeletonIndicator v-if="searching" /><kbd v-else>{{ keyLabel('mod+k') }}</kbd><button v-if="query" class="w-icon" aria-label="Clear search" @click="query='' "><X :size="14" /></button></div>
        <div class="w-results-meta" aria-live="polite"><span v-if="scripture" class="w-search-interpretation"><b v-if="searchLabel">{{searchLabel}}</b><span v-if="searchInfo?.resolution.match==='corrected'" class="w-match-note">Matched book name</span><span>{{query.trim()&&!searching&&!searchChoices.length?`${verses.length} ${verses.length===1?'verse':'verses'} · `:''}}{{state?.versionId}}</span></span><span v-else>{{searching?'Searching…':query.trim()?`${songs.length} ${songs.length===1?'song':'songs'} · Titles and lyrics`:`Song library · ${songs.length}`}}</span><button v-if="passage" class="w-text-button" data-channel-prepare @click="prepare(passage)">Prepare passage<ArrowRight :size="13" /></button><span v-if="!scripture" class="w-song-library-actions"><button class="w-text-button" :disabled="!canLibrary" @click="discoveryOpen=true"><Search :size="13" />Find online</button><button class="w-text-button" :disabled="!canLibrary" @click="editSong(null)"><Plus :size="13" />New song</button></span></div>
        <LiveScriptureMatches
          v-if="scripture && query.trim() && liveMatchItems.length"
          compact
          :active="listeningActive"
          :transcript="liveTranscript"
          :items="liveMatchItems"
          :prepared="draft?.selection ?? null"
          :live="state?.live?.selection ?? null"
          :live-blanked="state?.blanked"
          :can-operate="canOperate"
          :sending="sending"
          :version-id="state?.versionId"
          @prepare="prepare"
          @send="sendScriptureSelection"
          @dismiss="store.dismissTopMatches(channel.id)"
        />
        <Notice v-if="searchError" class="w-error" :message="searchError" />
        <LoadingSkeleton v-if="searching" :label="scripture?'Searching passages':'Searching songs'" class="w-search-skeleton"><div v-for="n in 5" :key="n" class="w-result-skeleton" aria-hidden="true"><Skeleton :width="n%2 ? '40%' : '54%'" :height="12" /><Skeleton :height="10" /><Skeleton :width="n%2 ? '82%' : '68%'" :height="10" /></div></LoadingSkeleton>
        <div v-else :id="scripture?searchResultsId:undefined" class="w-results" :role="scripture?'listbox':undefined" :aria-label="scripture?'Scripture search results':undefined" :data-scripture-results="scripture?true:undefined" :data-channel-search-results="scripture?true:undefined" :class="{'w-lyrics-results':!scripture}">
          <template v-if="scripture">
            <LiveScriptureMatches
              v-if="!query.trim() && (listeningActive || liveMatchItems.length)"
              :active="listeningActive"
              :transcript="liveTranscript"
              :items="liveMatchItems"
              :prepared="draft?.selection ?? null"
              :live="state?.live?.selection ?? null"
              :live-blanked="state?.blanked"
              :can-operate="canOperate"
              :sending="sending"
              :version-id="state?.versionId"
              @prepare="prepare"
              @send="sendScriptureSelection"
              @dismiss="store.dismissTopMatches(channel.id)"
            />
            <div v-if="!query.trim() && !liveMatchItems.length" class="w-search-welcome"><EmptyStateArtwork subject="scripture" /><h3>A few keys. The right passage.</h3><p>Book names can be short. Spaces work instead of colons. Or search words you remember.</p><div><button v-for="example in [{query:'jn3 16',label:'jn3 16'},{query:'ps23',label:'ps23'},{query:'lord my shepherd',label:'lord my shepherd'}]" :key="example.query" @click="query=example.query"><span>{{example.label}}</span><ArrowRight :size="13" /></button></div><small>↑ ↓ to choose · {{ keyLabel('enter') }} prepares · {{ keyLabel('mod+enter') }} sends live</small></div>
            <div v-if="searchChoices.length" class="w-search-choices"><button v-for="(choice,i) in searchChoices" :id="`${searchResultsId}-${i}`" :key="choice.reference.book" data-testid="scripture-book-choice" role="option" :aria-selected="searchActive===i" :data-search-active="searchActive===i" :class="{'keyboard-active':searchActive===i}" @click="chooseBook(choice)"><BookOpen :size="16" /><span>{{choice.label}}</span><ArrowRight :size="14" /></button><p>Choose the book you mean. Nothing goes live until you send it.</p></div>
            <div v-for="(v,i) in verses" :key="`${v.book}:${v.chapter}:${v.verse}`" class="w-scripture-result-row"><button :id="`${searchResultsId}-${i}`" :key="`${v.book}:${v.chapter}:${v.verse}`" class="w-verse-result" role="option" :aria-selected="searchActive===i" :data-search-active="searchActive===i" data-channel-prepare :class="{'keyboard-active':searchActive===i,selected:draft?.selection.kind==='scripture'&&draft.selection.book===v.book&&draft.selection.chapter===v.chapter&&draft.selection.verse===v.verse}" title="Click to prepare · Double-click to send live to this channel" aria-description="Single-click prepares this verse. Double-click sends this exact verse live to the Scripture channel without switching Studio scenes." @click="searchActive=i;prepareVerse(v,$event)" @dblclick.prevent.stop="sendVerse(v)"><span>{{v.bookName}} {{v.chapter}}:{{v.verse}}{{v.endVerse?'–'+v.endVerse:''}}<small>{{v.versionId}}</small></span><p>{{v.text}}</p><span class="w-result-action">Prepare<ArrowRight :size="13" /></span></button><button class="w-icon" :disabled="!canLibrary||store.pinsBusy" :aria-label="(matchingPin(verseSelection(v))?'Unpin ':'Pin ')+v.bookName+' '+v.chapter+':'+v.verse" :aria-pressed="!!matchingPin(verseSelection(v))" @click="toggleScripturePin(verseSelection(v))"><PinOff v-if="matchingPin(verseSelection(v))" :size="15" /><Pin v-else :size="15" /></button></div>
            <div v-if="query.trim()&&!!state&&!searching&&!verses.length&&!searchChoices.length&&!searchError" class="w-empty"><EmptyStateIcon subject="search" /><h3>{{searchInfo?.resolution.kind==='invalid'?'Check this reference':'No verses found'}}</h3><p>{{searchInfo?.resolution.kind==='invalid'?'Use a book, chapter and optional verse, such as jer20 11. Chapter and verse numbers must be valid.':['reference','ambiguous'].includes(searchInfo?.resolution.kind??'')?'This passage is not present in the selected edition. Check the chapter and verse, or choose another installed version.':'Try a short reference like jer20 11, or a few distinctive words. Only your selected, installed Bible is searched.'}}</p></div>
          </template>
          <template v-else><div v-if="!songs.length&&!searching&&!searchError" class="w-empty"><EmptyStateIcon v-if="query.trim()" subject="search" /><EmptyStateArtwork v-else subject="lyrics" /><h3>{{query.trim()?'No matching songs':'No songs yet'}}</h3><p>{{query.trim()?'Nothing in your library matches, even allowing for typos. Search online to add it.':'Add a song, split it into sections, then pin it to the service setlist.'}}</p><button v-if="query.trim()" class="w-button primary" :disabled="!canLibrary" @click="discoveryOpen=true"><Search :size="14" />Search online</button><button v-else class="w-button primary" :disabled="!canLibrary" @click="editSong(null)"><Plus :size="14" />Add your first song</button></div>
            <div :id="!scripture?searchResultsId:undefined" class="w-song-list" role="listbox" aria-label="Song search results" data-channel-search-results><div v-for="(song,i) in songs" :key="song.id" class="w-song-result" :data-search-active="searchActive===i" :class="{selected:selectedSongId===song.id,'keyboard-active':searchActive===i}"><button :id="`${searchResultsId}-${i}`" class="w-song-select" role="option" :aria-selected="searchActive===i" :data-search-active="searchActive===i" data-channel-prepare title="Tap to preview · Double-tap to send live" @pointerdown="lyricsPointerDown" @pointerup="lyricsPointerUp($event,song,songMatches[song.id]?.sectionId??undefined,true)" @click="searchActive=i;selectSearchSong(song,$event)" @dblclick.prevent.stop="sendSong(song,songMatches[song.id]?.sectionId??undefined,$event,true)"><span class="w-song-icon"><Music2 :size="17" /></span><div><h3>{{song.title}}<small v-if="songMatches[song.id]?.partial" class="w-match-note">Close match</small><small v-else-if="songMatches[song.id]?.corrected" class="w-match-note">Similar spelling</small></h3><p>{{song.author||'Your library'}} · {{song.sections.length}} {{song.sections.length===1?'section':'sections'}}</p><p v-if="songMatches[song.id]?.kind==='lyrics'&&songMatches[song.id]?.excerpt" class="w-song-match"><b>{{songMatchLabel(song)}}</b><template v-for="(part,index) in excerptParts(songMatches[song.id])" :key="index"><mark v-if="part.marked">{{part.text}}</mark><template v-else>{{part.text}}</template></template></p></div></button><button class="w-icon" :class="{pinned:state?.setlist.includes(song.id)}" :disabled="!canOperate" :aria-label="state?.setlist.includes(song.id)?'Unpin song':'Pin song to setlist'" @click="pin(song)"><Check v-if="state?.setlist.includes(song.id)" :size="15" /><Pin v-else :size="15" /></button><button class="w-icon" :disabled="!canLibrary" aria-label="Edit song" @click="editSong(song)"><Pencil :size="14" /></button></div></div>
          </template>
        </div>
        </template>
      </section>

      <section v-if="!scripture" class="w-song-panel panel" aria-label="Selected song">
        <div class="w-song-heading"><div><span class="w-song-eyebrow">{{selectedSong?'SELECTED SONG':'SONG SECTIONS'}}</span><h2>{{selectedSong?.title||'Choose a song'}}</h2><p v-if="selectedSong">{{selectedSong.sections.length}} {{selectedSong.sections.length===1?'section':'sections'}}<template v-if="selectedSong.author"> · {{selectedSong.author}}</template></p><p v-else>Its sections will appear here.</p></div><div v-if="selectedSong" class="w-song-actions"><button class="w-icon" :class="{pinned:state?.setlist.includes(selectedSong.id)}" :disabled="!canOperate" :aria-label="state?.setlist.includes(selectedSong.id)?'Unpin selected song':'Pin selected song to setlist'" @click="pin(selectedSong)"><Check v-if="state?.setlist.includes(selectedSong.id)" :size="15" /><Pin v-else :size="15" /></button><button class="w-icon" :disabled="!canLibrary" aria-label="Edit selected song" @click="editSong(selectedSong)"><Pencil :size="14" /></button></div></div>
        <div v-if="selectedSong" ref="songCues" class="w-song-cues" aria-label="Song sections"><button v-for="(section,i) in selectedSong.sections" :key="`${selectedSong.id}-${section.id}`" class="w-section-cue" data-channel-prepare title="Tap to preview · Double-tap to send live" :class="{selected:draft?.selection.kind==='lyrics'&&draft.selection.songId===selectedSong.id&&draft.selection.sectionId===section.id}" @pointerdown="lyricsPointerDown" @pointerup="lyricsPointerUp($event,selectedSong,section.id)" @click="selectSection(selectedSong,section.id,$event)" @dblclick.prevent.stop="sendSong(selectedSong,section.id,$event)"><span>{{String(i+1).padStart(2,'0')}}</span><div><b>{{section.label || `Section ${i+1}`}}</b><p>{{section.text}}</p></div><ArrowRight :size="14" /></button></div>
        <div v-else class="w-empty w-song-empty"><p>Select a song from the library or service setlist, then choose a section to prepare.</p></div>
      </section>

      <aside class="w-cue-panel panel"><section class="w-cue-group" aria-label="Prepared cue"><div class="w-section-heading"><h2><span class="w-preview-dot" :class="{ active: !!draft }" />Prepared</h2><button v-if="draft?.selection.kind==='scripture'" class="w-button" :disabled="!canLibrary||store.pinsBusy||preparing" :aria-pressed="!!matchingPin(draft.selection)" @click="toggleScripturePin(draft.selection)"><Pin :size="14" />{{matchingPin(draft.selection)?'Pinned':'Pin passage'}}</button><span v-else class="w-pill">PREVIEW ONLY</span></div>
        <div class="w-preview w-content-preview" data-testid="prepared-cue" :aria-busy="preparing"><ChannelCuePreview v-if="draft" :text="draft.text" :reference="draft.reference" :attribution="draft.attribution" /><LoadingSkeleton v-else-if="preparing" label="Preparing content" class="w-preparing-skeleton"><Skeleton width="78%" :height="11" /><Skeleton width="92%" :height="11" /><Skeleton width="65%" :height="11" /><Skeleton width="32%" :height="8" /></LoadingSkeleton><div v-else class="w-preview-empty"><EmptyStateIcon :subject="scripture ? 'scripture' : 'lyrics'" /><span>{{preparing?'Preparing content…':scripture?'Choose a verse to prepare':'Choose a song section'}}</span></div></div>
        <div class="w-cue-caption"><b>{{draft?.title||'Nothing prepared'}}</b><span v-if="draft?.reference">{{draft.reference}}</span><span v-else-if="!draft">Choose a section or verse to preview.</span></div>
        <div v-if="draft?.selection.kind==='scripture'" class="w-range"><span>Verse {{draft.selection.verse}} through</span><input v-model.number="rangeEnd" type="number" :min="draft.selection.verse" :max="draft.selection.verse+11" aria-label="Passage end verse" /><button class="w-button" data-channel-prepare @click="prepare({...draft.selection,endVerse:rangeEnd})">Prepare</button></div>
        <button class="w-take" data-testid="channel-send-live" :aria-keyshortcuts="ariaKeys('mod+enter')" :disabled="!canSend" :title="preparing?'Preparing the selected content…':'Publish this content to the channel. Updates appear wherever this channel is used.'" @click="take"><SkeletonIndicator v-if="sending||preparing" /><span>Send live</span><ArrowRight :size="16" /><kbd aria-hidden="true">{{ keyLabel('mod+enter') }}</kbd></button>
        <small class="w-shortcut">{{ keyLabel('mod+enter') }} · {{sharedListening.isLinked(channel.id)?'Lumen Listen stays linked · manual control disarms Auto publish':'manual control disarms listening'}}</small></section>
        <section class="w-cue-group w-cue-group-live" aria-label="Live cue controls"><div class="w-section-heading"><h2><span class="w-live-dot" :class="{ idle: !state?.live || state?.blanked }" />Channel live</h2><div class="w-channel-output-actions"><button class="w-icon" aria-label="Open channel output" title="Open this channel’s text output" @click="openProjection(channel.id)"><ExternalLink :size="14" /></button><button class="w-icon" :disabled="!canOperate||!state?.live||state?.blanked||sending" aria-label="Clear live content" title="Clear this channel’s content without changing the Studio scene" @click="action({type:'blank',value:true})"><EyeOff :size="16" /></button></div></div>
        <div class="w-preview w-content-preview w-live-preview" :class="{ active: !!state?.live && !state?.blanked }" data-testid="live-cue"><ChannelCuePreview v-if="state?.live&&!state?.blanked" :text="state?.live.text" :reference="state?.live.reference" :attribution="state?.live.attribution" /><div v-else class="w-preview-empty"><EyeOff v-if="!state || state.blanked" :size="22" /><EmptyStateIcon v-else subject="output" /><span>{{!state?'Loading channel output…':state.blanked?'Live content cleared':'Ready when you are'}}</span></div></div>
        <p v-if="state?.live&&!state?.blanked" class="w-channel-live-status" :class="{'is-onair':onProgram}" data-testid="channel-live-status" :title="onProgram?'This channel is used by the committed Program scene. Updates appear there immediately.':'This channel is ready. Add it to a scene in Studio to include it in Program.'"><span v-if="onProgram" class="w-live-dot" />{{onProgram?'On Program':'Ready to present'}}</p>
        <div class="w-step-controls"><button class="w-button" :disabled="!canOperate||!state?.live||store.saving[channel.id]" @click="action({type:'step',direction:-1})"><ChevronLeft :size="16" />Previous</button><button class="w-button" :disabled="!canOperate||!state?.live||store.saving[channel.id]" @click="action({type:'step',direction:1})">Next<ChevronRight :size="16" /></button></div>
        <p class="w-channel-design-note">Style and arrange this channel’s text in Studio.</p></section>
        <ChannelProgramPanel :channel="channel" :empty="!!state&&(!state.live||state.blanked)" :empty-hint="`Nothing is live yet. Program shows the scene’s background until you send a ${scripture?'verse':'section'} live.`" />
        <p v-if="state&&!canOperate" class="w-ownership"><template v-if="presence.controlledByOther(channel.id)">{{presence.userName(presence.controllerOf(channel.id))??'Another team member'}} controls this channel.<button v-if="identity.can(channel.id,'author')" type="button" class="w-take-control" @click="takeControl">Take control</button></template><template v-else>Read-only access. You can search and prepare; an author controls the output.</template></p>
      </aside>
    </div>
    <SongDiscoveryDialog v-if="!scripture" v-model:open="discoveryOpen" :initial-query="query" :can-setlist="canOperate" :imported="importedSong" /><BibleLibraryDialog v-model:open="libraryOpen" /><SongEditorDialog :draft-key="channel.id" v-model:open="songOpen" :song="editingSong" :initial-sections="legacySections" @saved="savedSong" />
  </div>
</template>

<style scoped>
.w-local-loading{font-size:11px;line-height:1.5;color:var(--text-muted);margin:0 0 8px;}
.w-result-skeleton { display: flex; flex-direction: column; gap: 11px; padding: 18px 0; border-bottom: 1px solid var(--border-hair); min-width: 0; }
.w-search-skeleton { flex: 1; min-height: 0; overflow: hidden; }
.w-preparing-skeleton { width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; }
</style>

<style scoped>
.w-song-library-actions{display:flex;align-items:center;gap:14px;flex-shrink:0}
</style>
