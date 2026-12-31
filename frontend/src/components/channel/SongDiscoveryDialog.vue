<script setup lang="ts">
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { Search, ArrowDownToLine, Check, LoaderCircle, X, Globe, Sparkles, ArrowUpRight, Link2 } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { worshipRequest, WorshipRequestError } from '@/lib/worship/api';
import { useConnectivityStore } from '@/stores/connectivity';
import { cleanSong, cleanSummary } from '@/lib/worship/song-cleanup';
import { formatSongLyrics, splitSongLyrics } from '@/lib/worship/song-paste';
import { useWorkspaceNavigationGuard } from '@/composables/useWorkspaceDock';
import type { OnlineSong, OnlineSongPreview } from '../../../../shared/authoring';
import type { Song } from '../../../../shared/worship';
import { Notice } from '@/components/ui/notice';

const props = defineProps<{ initialQuery: string; canSetlist: boolean; imported: (song: Song, add: boolean) => Promise<void> }>();
const connectivity = useConnectivityStore();
const open = defineModel<boolean>('open');
const method = ref<'search' | 'link'>('search');
const query = ref(''), matches = ref<OnlineSong[]>([]), selected = ref<number | string | null>(null), preview = ref<OnlineSongPreview | null>(null);
const searching = ref(false), webSearching = ref(false), loading = ref(false), saving = ref(false), error = ref(''), webError = ref(''), previewError = ref(''), original = ref(false), addToSetlist = ref(false);
const busy = computed(() => searching.value || webSearching.value);
const selectedSong = computed(() => matches.value.find(song => song.id === selected.value));
const searchInput = ref<HTMLInputElement | null>(null), completed = ref('');
let timer: ReturnType<typeof setTimeout> | undefined, webTimer: ReturnType<typeof setTimeout> | undefined, searchAbort: AbortController | undefined, webAbort: AbortController | undefined, previewAbort: AbortController | undefined, searchSequence = 0, previewSequence = 0;
// The station cleaned these lines. As the parts of a song they are looked at once more, for the numbers of a hymn's verses.
const cleaned = computed(() => {
  const verses = splitSongLyrics(preview.value?.cleaned ?? ''), title = preview.value?.title ?? '';
  return cleanSong(verses, [], title) ?? { title, verses, repeats: 0, adLibs: 0, marks: 0, words: 0 };
});
const sections = computed(() => cleaned.value.verses);
const summary = computed(() => {
  const { removed = 0, adLibs = 0, words = 0 } = preview.value ?? {}, more = cleaned.value;
  return cleanSummary({ repeats: removed + more.repeats, adLibs: adLibs + more.adLibs, marks: more.marks, words: words + more.words }) || 'Ready to import';
});
const missingTitle = computed(() => !!preview.value && !preview.value.title.trim());
const importProblem = computed(() => sections.value.length > 100 || sections.value.some(section => section.text.length > 4000) ? 'These lyrics need shorter sections. Copy them into Add a song to edit first.' : '');
function cancel() { clearTimeout(timer); clearTimeout(webTimer); searchAbort?.abort(); webAbort?.abort(); previewAbort?.abort(); searchSequence++; previewSequence++; searching.value = false; webSearching.value = false; loading.value = false; }
watch(open, async value => {
  cancel();
  if (!value) return;
  method.value = looksLikeLink(props.initialQuery) ? 'link' : 'search'; query.value = props.initialQuery; matches.value = []; preview.value = null; error.value = ''; previewError.value = ''; selected.value = null; addToSetlist.value = false; completed.value = '';
  queueSearch(); await nextTick(); searchInput.value?.focus();
});
watch(query, value => { if (open.value) { if (looksLikeLink(value)) method.value = 'link'; queueSearch(); } });
watch(() => connectivity.internetUnavailable, offline => {
  if (offline) cancel();
  // Preserve a downloaded preview: importing it only writes to the local library.
  else if (open.value && !preview.value) queueSearch();
});
onBeforeUnmount(cancel);
useWorkspaceNavigationGuard(() => !saving.value);
function looksLikeLink(value: string) { return /^(?:[a-z][a-z\d+.-]*:\/\/|www\.|[\p{L}\d.-]+\.[a-z]{2,}\/)/iu.test(value.trim()); }
async function setMethod(value: 'search' | 'link') {
  if (saving.value || method.value === value) return;
  method.value = value; query.value = ''; queueSearch(); await nextTick(); searchInput.value?.focus();
}
function queueSearch() {
  cancel(); error.value = ''; webError.value = ''; previewError.value = ''; matches.value = []; preview.value = null; selected.value = null; completed.value = '';
  const value = query.value.trim();
  if (connectivity.internetUnavailable || method.value === 'link' || value.length < 3) return;
  if (value.length > 200) { error.value = 'Keep the search under 200 characters, or choose Paste link for a page address.'; return; }
  searching.value = true; webSearching.value = true;
  const sequence = searchSequence;
  let catalogue: OnlineSong[] = [], web: OnlineSong[] = [];
  function showMatches() {
    if (!open.value || sequence !== searchSequence) return;
    // Keep a selected preview stable when the second source arrives.
    const current = selectedSong.value;
    const combined = catalogue.length ? [catalogue[0], ...web, ...catalogue.slice(1)] : web;
    matches.value = [...new Map(combined.map(song => [song.id, song])).values()].slice(0, 5);
    if (current && !matches.value.some(song => song.id === current.id)) matches.value = [current, ...matches.value].slice(0, 5);
    completed.value = value;
    if (selected.value === null && matches.value[0]) void choose(matches.value[0]);
  }
  timer = setTimeout(async () => {
    searchAbort = new AbortController();
    try {
      const result = await worshipRequest<OnlineSong[]>(`/online-songs?q=${encodeURIComponent(value)}`, { signal: searchAbort.signal });
      if (!open.value || sequence !== searchSequence) return;
      catalogue = result; showMatches();
    } catch (cause) { if (sequence === searchSequence) error.value = cause instanceof Error ? cause.message : 'Search failed. Please try again.'; }
    finally { if (sequence === searchSequence) searching.value = false; }
  }, 300);
  // Give typing a longer pause before a web search; catalogue suggestions stay fast.
  webTimer = setTimeout(async () => {
    webAbort = new AbortController();
    try {
      const result = await worshipRequest<OnlineSong[]>(`/web-songs?q=${encodeURIComponent(value)}`, { signal: webAbort.signal });
      if (!open.value || sequence !== searchSequence) return;
      web = result; showMatches();
    } catch (cause) { if (sequence === searchSequence) webError.value = cause instanceof Error ? cause.message : 'Web search is unavailable. Try again.'; }
    finally { if (sequence === searchSequence) webSearching.value = false; }
  }, 900);
}
async function fetchLink() {
  if (connectivity.internetUnavailable || saving.value || loading.value || !query.value.trim()) return;
  queueSearch();
  const value = query.value.trim(), sequence = ++previewSequence;
  previewAbort = new AbortController(); loading.value = true;
  try {
    const result = await worshipRequest<OnlineSongPreview>('/song-link', { method: 'POST', signal: previewAbort.signal, body: JSON.stringify({ url: value }) });
    if (!open.value || sequence !== previewSequence) return;
    matches.value = [result]; selected.value = result.id; preview.value = result; original.value = false; completed.value = value;
  } catch (cause) { if (sequence === previewSequence) previewError.value = cause instanceof Error ? cause.message : 'Could not fetch this lyrics page. Try another link.'; }
  finally { if (sequence === previewSequence) loading.value = false; }
}
async function choose(song: OnlineSong) {
  if (connectivity.internetUnavailable || saving.value || method.value === 'link') return;
  previewAbort?.abort(); previewAbort = new AbortController(); const sequence = ++previewSequence;
  selected.value = song.id; preview.value = null; previewError.value = ''; original.value = false; loading.value = true;
  try {
    const result = await worshipRequest<OnlineSongPreview>(`/online-songs/${song.id}`, { signal: previewAbort.signal });
    if (sequence === previewSequence && open.value) preview.value = result;
  } catch (cause) { if (sequence === previewSequence) previewError.value = cause instanceof Error ? cause.message : 'Could not load these lyrics.'; }
  finally { if (sequence === previewSequence) loading.value = false; }
}
function move(event: KeyboardEvent) {
  if (method.value === 'link') { if (event.key === 'Enter') { event.preventDefault(); void fetchLink(); } return; }
  if (!matches.value.length || saving.value || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
  event.preventDefault();
  const index = matches.value.findIndex(song => song.id === selected.value);
  if (event.key === 'Enter') { document.querySelector<HTMLElement>('.song-discovery-preview')?.focus(); return; }
  const next = Math.max(0, Math.min(matches.value.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
  if (matches.value[next]?.id !== selected.value) void choose(matches.value[next]);
}
async function importSong() {
  if (!preview.value || saving.value || loading.value || missingTitle.value || importProblem.value) return;
  const source = preview.value; saving.value = true; previewError.value = '';
  try {
    // An import is idempotent; a local edit to a previously imported song wins.
    const id = source.provider === 'web' ? String(source.id) : `lrclib_${source.id}`;
    let song: Song;
    try { song = await worshipRequest<Song>(`/songs/${id}`); }
    catch (cause) {
      if (!(cause instanceof WorshipRequestError) || cause.status !== 404) throw cause;
      try { song = await worshipRequest<Song>('/songs', { method: 'POST', body: JSON.stringify({ id, revision: 0, title: cleaned.value.title.trim().slice(0, 160), author: source.artist.trim().slice(0, 300), copyright: `Lyrics source: ${source.sourceName || 'LRCLIB'} · ${source.source}`.slice(0, 1500), showSectionLabels: false, sections: sections.value }) }); }
      catch (cause) { if (!(cause instanceof WorshipRequestError) || cause.status !== 409) throw cause; song = await worshipRequest<Song>(`/songs/${id}`); }
    }
    await props.imported(song, addToSetlist.value && props.canSetlist);
    open.value = false;
  } catch (cause) { previewError.value = cause instanceof Error ? cause.message : 'Import failed. Please try again.'; }
  finally { saving.value = false; }
}
</script>

<template>
  <Dialog :open="open" @update:open="value => { if (!saving) open = value; }">
    <DialogContent class="w-dialog song-discovery-dialog sm:max-w-4xl" :show-close-button="!saving" @escape-key-down="event => { if (saving) event.preventDefault(); }">
      <DialogHeader><div class="discovery-heading"><span class="discovery-glyph"><Globe :size="21" /></span><div><DialogTitle>Find a song online</DialogTitle><DialogDescription>Search for a song or paste a lyrics page link.</DialogDescription></div></div></DialogHeader>
      <p v-if="connectivity.internetUnavailable" class="discovery-offline" role="status">Online search requires internet. Your saved songs remain available in the library, and a preview already loaded here can still be imported.</p>
      <div class="discovery-method" role="group" aria-label="Find lyrics by"><button type="button" :aria-pressed="method === 'search'" :disabled="saving" @click="setMethod('search')"><Search :size="14" />Search songs</button><button type="button" :aria-pressed="method === 'link'" :disabled="saving" @click="setMethod('link')"><Link2 :size="14" />Paste link</button></div>
      <div class="discovery-input-row"><div data-field-group class="discovery-search"><Link2 v-if="method === 'link'" :size="18" /><Search v-else :size="18" /><input ref="searchInput" v-model="query" :aria-label="method === 'link' ? 'Lyrics page link' : 'Search online songs'" :placeholder="method === 'link' ? 'https://… Paste the lyrics page address' : 'Title, artist, a few lyrics or a page link…'" maxlength="4000" autocomplete="off" spellcheck="false" :role="method === 'search' ? 'combobox' : undefined" :aria-autocomplete="method === 'search' ? 'list' : undefined" :aria-controls="method === 'search' ? 'online-song-results' : undefined" :aria-expanded="method === 'search' ? !!matches.length : undefined" :aria-activedescendant="method === 'search' && selected ? `online-song-${selected}` : undefined" :disabled="saving || connectivity.internetUnavailable" @keydown="move" /><LoaderCircle v-if="busy" :size="16" class="cleanup-spinner" /><button v-else-if="query" type="button" class="w-icon" :disabled="saving" aria-label="Clear online search" @click="query = ''"><X :size="15" /></button></div><button v-if="method === 'link'" type="button" class="w-button discovery-fetch" :disabled="connectivity.internetUnavailable || !query.trim() || loading || saving" @click="fetchLink"><LoaderCircle v-if="loading" :size="15" class="cleanup-spinner" /><ArrowDownToLine v-else :size="15" />{{ loading ? 'Fetching…' : 'Fetch lyrics' }}</button></div>
      <div class="discovery-grid">
        <section class="discovery-results"><div class="discovery-section-label" role="status">{{ method === 'link' ? 'Lyrics page' : busy ? webSearching && matches.length ? 'Searching the web…' : 'Finding matches…' : completed ? `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}` : 'Top matches' }}<small>{{ connectivity.internetUnavailable ? 'Offline' : 'Online' }}</small></div>
          <div id="online-song-results" role="listbox" aria-label="Online song matches" :aria-busy="busy">
            <button v-for="(song, index) in matches" :id="`online-song-${song.id}`" :key="song.id" class="discovery-result" role="option" :aria-selected="selected === song.id" :disabled="saving || connectivity.internetUnavailable" @click="choose(song)"><span class="discovery-number">{{ String(index + 1).padStart(2, '0') }}</span><span><b>{{ song.title }}</b><small>{{ song.artist }}</small><small class="discovery-album">{{ song.sourceName || 'LRCLIB' }}</small></span><Check v-if="selected === song.id" :size="15" /></button>
          </div>
          <Notice v-if="webError || (error && !matches.length)" class="discovery-error" :message="webError || error"><template #actions><button type="button" @click="queueSearch">Try again</button></template></Notice>
          <div v-else-if="method === 'link' && !matches.length" class="discovery-empty"><EmptyStateIcon subject="lyrics" /><b>{{ loading ? 'Reading the lyrics page…' : 'Already found the song?' }}</b><p>Paste its page link, then fetch a cleaned preview.</p></div>
          <div v-else-if="!busy && !matches.length" class="discovery-empty"><EmptyStateIcon :subject="completed ? 'search' : 'lyrics'" /><b>{{ completed ? 'Couldn’t find matching lyrics' : 'Start with a few words' }}</b><p>{{ completed ? 'Try another spelling, the artist, or a line from the song.' : 'Suggestions appear as you type.' }}</p></div>
          <div v-else-if="busy && !matches.length" class="discovery-skeleton" aria-hidden="true"><div v-for="n in 3" :key="n"><span /><span /></div></div>
          <div v-if="method === 'link' && preview" class="discovery-song-details"><label for="linked-song-title">Song title</label><input id="linked-song-title" v-model="preview.title" maxlength="160" :disabled="saving" /><label for="linked-song-artist">Artist <span>Optional</span></label><input id="linked-song-artist" v-model="preview.artist" maxlength="300" :disabled="saving" /></div>
        </section>
        <section class="song-discovery-preview" tabindex="-1" aria-label="Song lyrics preview">
          <template v-if="preview"><div class="discovery-preview-heading"><div><h3>{{ cleaned.title }}</h3><p>{{ preview.artist }}</p></div><div class="discovery-tabs" role="group" aria-label="Lyrics preview format"><button :aria-pressed="!original" @click="original = false">Cleaned</button><button :aria-pressed="original" @click="original = true">Original</button></div></div><div class="discovery-clean-summary"><Sparkles :size="13" />{{ original ? 'As provided by the source' : `${sections.length} ${sections.length === 1 ? 'section' : 'sections'} · ${summary}` }}</div><pre class="discovery-lyrics">{{ original ? preview.original : formatSongLyrics(sections) }}</pre></template>
          <div v-else class="discovery-preview-empty"><LoaderCircle v-if="loading" :size="22" class="cleanup-spinner" /><EmptyStateIcon v-else subject="lyrics" /><p>{{ loading ? 'Preparing lyrics…' : 'Your lyrics preview appears here' }}</p></div>
          <a v-if="selectedSong && !connectivity.internetUnavailable" class="discovery-source" :href="selectedSong.source" target="_blank" rel="noopener noreferrer">Open source · {{ selectedSong.sourceName || 'LRCLIB' }}<ArrowUpRight :size="13" /></a>
          <Notice v-if="previewError || importProblem" class="discovery-error" :message="previewError || importProblem" />
        </section>
      </div>
      <footer class="discovery-footer"><label><input v-model="addToSetlist" type="checkbox" :disabled="saving || !canSetlist" />Also add to service setlist</label><button type="button" class="w-button primary" :disabled="!preview || loading || saving || missingTitle || !!importProblem" @click="importSong"><LoaderCircle v-if="saving" :size="15" class="cleanup-spinner" /><ArrowDownToLine v-else :size="15" />{{ saving ? 'Importing…' : 'Import cleaned lyrics' }}</button></footer>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.discovery-offline{padding:10px 12px;border:1px solid var(--border-hair);border-radius:8px;background:var(--surface-2);font-size:12px;line-height:1.6;color:var(--text-muted)}
.discovery-method{display:flex;align-self:flex-start;gap:3px;width:fit-content;padding:3px;border:1px solid var(--border-hair);border-radius:9px;background:var(--surface-2)}.discovery-method button{display:flex;align-items:center;gap:6px;padding:7px 11px;border:0;border-radius:6px;background:transparent;color:var(--text-muted);font-size:12px;transition:background 150ms,color 150ms}.discovery-method button[aria-pressed=true]{background:var(--bg-hover);color:var(--text-primary)}.discovery-input-row{display:flex;gap:8px;min-width:0}.discovery-input-row .discovery-search{flex:1;min-width:0}.discovery-fetch{flex-shrink:0;gap:6px}.discovery-song-details{display:grid;gap:7px;margin-top:20px;padding-top:16px;border-top:1px solid var(--border-hair)}.discovery-song-details label{font-size:11px;color:var(--text-muted);margin-top:5px}.discovery-song-details label span{margin-left:5px;color:var(--text-subtle)}.discovery-song-details input{width:100%;min-width:0}
.discovery-source{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--text-muted);margin-top:18px;align-self:flex-start}.discovery-source:hover{color:var(--accent)}
.discovery-heading{display:flex;align-items:center;gap:12px;padding-right:24px}.discovery-glyph{display:grid;place-items:center;width:40px;height:40px;border-radius:10px;background:var(--bg-hover);color:var(--accent)}.discovery-heading :deep([data-slot=dialog-description]){margin-top:5px;font-size:12px}
.discovery-search{display:flex;align-items:center;gap:9px;padding:0 12px;background:var(--surface-2);border:1px solid var(--border-glow);border-radius:var(--field-radius);color:var(--text-muted)}.discovery-search:focus-within{border-color:var(--field-focus-border);box-shadow:var(--field-focus-ring)}.discovery-search input,.discovery-search input:focus{flex:1;border:0;background:transparent;box-shadow:none;padding-inline:0}.discovery-grid{display:grid;grid-template-columns:minmax(210px,.8fr) minmax(0,1.4fr);min-height:330px;height:min(50vh,480px);border:1px solid var(--border-hair);border-radius:11px;overflow:hidden}.discovery-results{padding:16px;border-right:1px solid var(--border-hair);overflow:auto}.discovery-section-label{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;font-size:11px;color:var(--text-muted)}.discovery-section-label small{font-size:9px;color:var(--text-subtle)}
.discovery-result{display:flex;align-items:start;gap:10px;text-align:left;width:100%;padding:12px 10px;margin-bottom:6px;border:1px solid transparent;border-radius:8px;background:transparent;transition:background 150ms,border-color 150ms}.discovery-result:hover{background:var(--bg-hover)}.discovery-result[aria-selected=true]{background:var(--selection-fill);border-color:var(--selection-border);color:var(--text-primary)}.discovery-result>span:nth-child(2){flex:1;min-width:0}.discovery-result b{display:block;font-size:12px;line-height:1.5;font-weight:550}.discovery-result small{display:block;font-size:10px;color:var(--text-muted);margin-top:3px;line-height:1.4}.discovery-result .discovery-album{opacity:.65}.discovery-number{font-size:10px;color:var(--text-subtle);padding-top:3px}.discovery-result svg{margin-top:4px;color:var(--accent);flex-shrink:0}
.song-discovery-preview{display:flex;flex-direction:column;padding:20px;min-width:0;overflow:auto;outline:none;background:color-mix(in srgb,var(--bg-main) 50%,transparent)}.discovery-preview-heading{display:flex;align-items:start;justify-content:space-between;gap:10px}.discovery-preview-heading h3{font-size:15px;line-height:1.4;font-weight:600}.discovery-preview-heading p{color:var(--text-muted);font-size:11px;margin-top:5px}.discovery-tabs{display:flex;flex-shrink:0;background:var(--surface-2);border:1px solid var(--border-hair);border-radius:7px;padding:3px}.discovery-tabs button{padding:5px 7px;font-size:10px;color:var(--text-muted);border:0;border-radius:4px;background:transparent}.discovery-tabs button[aria-pressed=true]{background:var(--bg-hover);color:var(--text-primary)}.discovery-clean-summary{display:flex;align-items:center;gap:6px;font-size:10px;color:var(--text-muted);margin:16px 0}.discovery-lyrics{font-family:inherit;font-size:13px;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere;margin:0}.discovery-empty,.discovery-preview-empty{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:12px;color:var(--text-subtle);text-align:center;padding:35px 6px;font-size:12px}.discovery-empty p{font-size:11px;line-height:1.7;margin:0}.discovery-preview-empty{flex:1}.discovery-error{font-size:11px;line-height:1.6;color:#e7a896;margin:12px 0}.discovery-footer{display:flex;align-items:center;justify-content:space-between;gap:12px}.discovery-footer label{display:flex;flex-direction:row;align-items:center;gap:8px;font-size:11px;color:var(--text-muted)}.discovery-footer input{width:15px;height:15px;accent-color:var(--accent)}.discovery-footer .w-button{gap:7px}
.discovery-skeleton>div{height:75px;padding:14px 10px}.discovery-skeleton span{display:block;width:80%;height:9px;border-radius:5px;margin:7px;background:var(--bg-hover)}.discovery-skeleton span+span{width:55%}
@media(max-width:640px){.discovery-input-row{flex-wrap:wrap}.discovery-input-row .discovery-search{flex-basis:100%}.discovery-fetch{width:100%;justify-content:center}.discovery-grid{grid-template-columns:1fr;height:55vh;min-height:300px;overflow:auto}.discovery-results{border-right:0;border-bottom:1px solid var(--border-hair);overflow:visible;padding:10px}.song-discovery-preview{overflow:visible;min-height:180px;padding:15px}.discovery-preview-heading{flex-wrap:wrap}.discovery-footer{align-items:stretch;flex-direction:column}.discovery-result{padding:7px}.discovery-empty{padding:12px}}
@media(prefers-reduced-motion:reduce){.discovery-result,.discovery-method button{transition:none}}
</style>
