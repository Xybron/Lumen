<script setup lang="ts">
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { BookOpen, Music2, NotebookPen, Presentation, Check, ChevronLeft, ChevronRight, Eye, EyeOff, Search, X } from 'lucide-vue-next';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import { mobileRequest } from '@/lib/mobile/controller';
import { useConfirmation } from '@/composables/useConfirmation';
import type { MobileAction, MobileSearchResults, MobileSnapshot } from '../../../../shared/mobile-controller';
import { Notice } from '@/components/ui/notice';
type Candidate = MobileSearchResults['results'][number];
const props = defineProps<{ snapshot: MobileSnapshot | null; fresh: boolean; canControl: boolean; active: boolean; command: (action: MobileAction) => Promise<boolean> }>();
const { confirmAction } = useConfirmation();
const channelId = ref(''), query = ref(''), versionId = ref(''), versions = ref<{ id: string; name: string }[]>([]);
const page = ref<'browse' | 'prepare' | 'live'>('browse'), results = ref<Candidate[]>([]), drafts = ref<Record<string, Candidate | undefined>>({}), recent = ref<Record<string, Candidate[]>>({});
const reader = ref<HTMLElement | null>(null), preparedHeading = ref<HTMLElement | null>(null);
const searching = ref(false), searchError = ref(''), feedback = ref('');
const channel = computed(() => props.snapshot?.channels.find(item => item.id === channelId.value) ?? null);
const channelIcon = computed(() => channel.value?.kind === 'scripture' ? BookOpen : channel.value?.kind === 'lyrics' ? Music2 : channel.value?.kind === 'notes' ? NotebookPen : Presentation);
const permitted = computed(() => props.snapshot?.device.permissions.channels === true);
const prepared = computed(() => drafts.value[channelId.value] ?? null);
const alreadyLive = computed(() => !!prepared.value && !channel.value?.blanked && JSON.stringify(channel.value?.live?.selection) === JSON.stringify(prepared.value.selection));
const canSend = computed(() => props.canControl && permitted.value && !!prepared.value && !alreadyLive.value);
const canOperate = computed(() => props.canControl && permitted.value && !!channel.value);
let timer: ReturnType<typeof setTimeout> | undefined, request: AbortController | null = null, serial = 0;
watch(() => props.snapshot?.channels.map(item => item.id).join('|'), () => { if (!props.snapshot?.channels.some(item => item.id === channelId.value)) channelId.value = props.snapshot?.channels.find(item => item.kind === 'scripture')?.id ?? props.snapshot?.channels[0]?.id ?? ''; }, { immediate: true });
watch(channelId, () => { query.value = ''; results.value = []; feedback.value = ''; page.value = 'browse'; versionId.value = channel.value?.versionId ?? ''; }, { immediate: true });
watch(permitted, async value => { if (!value) return; try { versions.value = (await mobileRequest<{ versions: { id: string; name: string }[] }>('/versions')).versions; } catch { /* Current installed version remains usable. */ } }, { immediate: true });
watch([query, channelId, versionId, () => props.active, () => props.fresh], () => {
  clearTimeout(timer); request?.abort(); const sequence = ++serial; searching.value = false; searchError.value = '';
  if (!props.active || !props.fresh || !permitted.value || !query.value.trim() || !['scripture', 'lyrics'].includes(channel.value?.kind ?? '')) { if (!query.value.trim()) results.value = []; return; }
  results.value = []; searching.value = true;
  timer = setTimeout(async () => {
    const abort = new AbortController(); request = abort; const timeout = setTimeout(() => abort.abort(), 5000);
    try {
      const params = new URLSearchParams({ channelId: channelId.value, q: query.value.trim(), ...(versionId.value ? { versionId: versionId.value } : {}) });
      const value = await mobileRequest<MobileSearchResults>(`/search?${params}`, { signal: abort.signal });
      if (sequence === serial) results.value = value.results;
    } catch (error) { if (sequence === serial && !abort.signal.aborted) searchError.value = error instanceof Error ? error.message : 'Search unavailable. Try again.'; }
    finally { clearTimeout(timeout); if (sequence === serial) { searching.value = false; if (abort.signal.aborted && props.active && props.fresh) searchError.value = 'Search took too long. Try another reference.'; } }
  }, 200);
});
function prepare(value: Candidate) {
  drafts.value[channelId.value] = value; page.value = 'prepare'; feedback.value = '';
  const key = JSON.stringify(value.selection);
  recent.value[channelId.value] = [value, ...(recent.value[channelId.value] ?? []).filter(item => JSON.stringify(item.selection) !== key)].slice(0, 12);
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  void nextTick(() => { reader.value?.scrollTo({ top: 0 }); preparedHeading.value?.focus({ preventScroll: true }); });
}
async function sendLive() {
  const value = prepared.value, target = channelId.value;
  if (!value || !canSend.value) return;
  if (await props.command({ type: 'channel-take', channelId: target, selection: value.selection })) feedback.value = 'Sent live';
  // The prepared passage stays visible after publication and navigation.
}
async function blank() {
  const target = channel.value; if (!target || !canOperate.value) return;
  if (!target.blanked && !await confirmAction({ title: `Hide ${target.name}?`, description: 'Hide this channel wherever it is used. Your prepared passage stays here.', confirmLabel: 'Hide channel', tone: 'live' })) return;
  await props.command({ type: 'channel-blank', channelId: target.id, blanked: !target.blanked });
}
function clearDraft() { delete drafts.value[channelId.value]; feedback.value = ''; page.value = 'browse'; }
onBeforeUnmount(() => { serial++; clearTimeout(timer); request?.abort(); });
</script>
<template>
  <section class="remote-channel-screen" aria-label="Channel control">
    <header class="remote-channel-header"><component :is="channelIcon" :size="20" /><select v-model="channelId" aria-label="Remote channel"><option v-for="item in snapshot?.channels ?? []" :key="item.id" :value="item.id">{{ item.name }}</option></select><span class="remote-channel-scope">{{ channel?.kind === 'scripture' ? 'Scripture' : channel?.kind === 'lyrics' ? 'Lyrics' : 'Slides' }}</span></header>
    <nav v-if="channel" class="remote-content-tabs" aria-label="Channel workspace"><button :class="{ active: page === 'browse' }" :aria-current="page === 'browse' ? 'page' : undefined" @click="page = 'browse'">Browse</button><button :class="{ active: page === 'prepare' }" :aria-current="page === 'prepare' ? 'page' : undefined" @click="page = 'prepare'">Prepared<span v-if="prepared" class="remote-dot" /></button><button :class="{ active: page === 'live' }" :aria-current="page === 'live' ? 'page' : undefined" @click="page = 'live'">Live<span v-if="channel?.live" class="remote-dot live" /></button></nav>
    <div v-if="!channel" class="remote-no-channels mobile-empty"><EmptyStateIcon subject="presentation" /><h2>{{ permitted ? 'No channels yet' : 'Channel access is not enabled' }}</h2><p>{{ permitted ? 'Add a channel in Lumen, then return here to control it.' : 'The station operator can enable channel controls when pairing this device.' }}</p></div>
    <div v-else class="remote-channel-workspace" :data-page="page">
      <section class="remote-browse-pane" :class="{ active: page === 'browse' }" aria-label="Browse channel content">
        <template v-if="['scripture', 'lyrics'].includes(channel?.kind ?? '')">
          <div class="remote-search-row"><label data-field-group class="remote-search-field"><Search :size="17" /><input v-model="query" :disabled="!fresh || !permitted" aria-label="Search channel content" :placeholder="channel?.kind === 'scripture' ? 'Reference or words, e.g. John 3:16' : 'Search songs or lyrics'" autocomplete="off" autocapitalize="off" maxlength="500" enterkeyhint="search" @keydown.enter="($event.target as HTMLInputElement).blur()" /><SkeletonIndicator v-if="searching" /><button v-else-if="query" aria-label="Clear search" @click="query = ''"><X :size="16" /></button></label><select v-if="channel?.kind === 'scripture'" v-model="versionId" aria-label="Bible version" :disabled="!fresh || !permitted"><option v-if="!versions.length" :value="channel.versionId">{{ channel.versionId }}</option><option v-for="version in versions" :key="version.id" :value="version.id" :title="version.name">{{ version.id }}</option></select></div>
          <div class="remote-results-scroll">
            <p v-if="!permitted" class="mobile-empty">Enable channel control when pairing this device.</p>
            <Notice v-else-if="searchError" class="mobile-error" :message="searchError" />
            <p v-else-if="searching" class="remote-search-status" role="status">Finding {{ channel?.kind === 'scripture' ? 'passages' : 'lyrics' }}…</p>
            <template v-else-if="!query.trim()"><div class="remote-empty-intro"><EmptyStateIcon :subject="channel?.kind === 'scripture' ? 'scripture' : channel?.kind === 'lyrics' ? 'lyrics' : 'presentation'" /><h2>{{ channel?.kind === 'scripture' ? 'Prepare the next passage' : 'Find the next song' }}</h2><p>Search, review the full text, then send it live when ready.</p></div><template v-if="recent[channelId]?.length"><h3 class="remote-list-label">Recently prepared</h3><button v-for="(item, index) in recent[channelId]" :key="index" class="remote-recent-item" @click="prepare(item)">{{ item.title }}<ChevronRight :size="16" /></button></template></template>
            <template v-else><button v-for="(result, index) in results" :key="index" class="mobile-result" :class="{ prepared: JSON.stringify(prepared?.selection) === JSON.stringify(result.selection) }" @click="prepare(result)"><b>{{ result.title }}<ChevronRight :size="16" /></b><p>{{ result.text }}</p><small>{{ result.selection.kind === 'scripture' ? result.selection.versionId : 'Tap to prepare' }}</small></button><div v-if="!results.length && !searchError" class="mobile-empty"><EmptyStateIcon subject="search" /><p>No matches. Try a reference or a few different words.</p></div></template>
          </div>
        </template>
        <div v-else class="remote-results-scroll"><div v-if="channel && !channel.items?.length" class="remote-empty-intro"><EmptyStateIcon :subject="channel.kind === 'notes' ? 'notes' : 'presentation'" /><h2>No slides yet</h2><p>Add content to this channel on your station, then prepare it here.</p></div><button v-for="item in channel?.items ?? []" :key="item.id" class="mobile-result" @click="prepare({ title: item.title, text: item.text, selection: { kind: 'presentation', index: item.index } })"><b>{{ item.index + 1 }}. {{ item.title || 'Slide' }}</b><p>{{ item.text }}</p><small>Tap to prepare</small></button><p v-if="channel?.itemsTruncated" class="mobile-empty">First 200 items shown. Use the Live controls to reach later slides.</p></div>
      </section>
      <section class="remote-review-pane" :class="{ active: page === 'prepare' }" aria-label="Prepared content">
        <div class="remote-reader-heading"><span class="remote-reader-badge" :class="{ idle: !prepared }">{{ alreadyLive ? 'On air · prepared copy' : 'Prepared · not live' }}</span><button v-if="prepared" aria-label="Clear prepared content" @click="clearDraft"><X :size="17" /></button></div>
        <div ref="reader" class="remote-reader-scroll"><template v-if="prepared"><div class="remote-reader-title"><h2 ref="preparedHeading" tabindex="-1">{{ prepared.title }}</h2><span v-if="prepared.selection.kind === 'scripture'" class="remote-version-label">{{ prepared.selection.versionId }}</span></div><p class="remote-passage-text">{{ prepared.text }}</p></template><div v-else class="remote-empty-intro"><EmptyStateIcon :subject="channel?.kind === 'scripture' ? 'scripture' : channel?.kind === 'lyrics' ? 'lyrics' : 'presentation'" /><h2>Your next cue</h2><p>Select a passage or item from Browse. Preparing never changes what is live.</p><button class="mobile-button compact" @click="page = 'browse'">Browse content</button></div></div>
      </section>
      <section class="remote-live-pane mobile-channel-live" :class="{ active: page === 'live' }" aria-label="Live channel content">
        <div class="remote-reader-heading"><span class="remote-reader-badge live" :class="{ idle: !channel?.live || channel?.blanked }">{{ channel?.blanked ? 'Live channel · hidden' : 'Live channel' }}</span><span>{{ channel?.name }}</span></div>
        <div class="remote-reader-scroll"><EmptyStateIcon v-if="!channel?.live" subject="output" /><h2>{{ channel?.live?.reference || channel?.live?.title || 'Nothing live yet' }}</h2><p class="remote-passage-text">{{ channel?.live?.text || 'Prepare a passage, then send it live.' }}</p></div>

      </section>
    </div>
    <footer v-if="channel" class="remote-publish-bar" :class="{ 'is-live-controls': page === 'live' }" :aria-label="page === 'live' ? 'Live channel controls' : 'Publish prepared content'">
      <template v-if="page === 'live'"><div><span>{{ channel?.blanked ? 'Hidden on output' : 'Channel live' }}</span><b>{{ channel?.live?.reference || channel?.live?.title || 'Nothing live yet' }}</b></div><div class="mobile-channel-step"><button class="mobile-button compact" :disabled="!canOperate || !channel?.live" @click="command({ type: 'channel-step', channelId, direction: -1 })"><ChevronLeft :size="17" />Previous</button><button class="mobile-button compact" :disabled="!canOperate" @click="blank"><Eye v-if="channel?.blanked" :size="15" /><EyeOff v-else :size="15" />{{ channel?.blanked ? 'Show' : 'Hide' }}</button><button class="mobile-button compact" :disabled="!canOperate || !channel?.live" @click="command({ type: 'channel-step', channelId, direction: 1 })">Next<ChevronRight :size="17" /></button></div></template>
      <template v-else><div><span>{{ alreadyLive ? 'Already live' : 'Ready to send' }}</span><b>{{ prepared?.title || 'Select content to prepare' }}</b><small v-if="feedback" role="status">{{ feedback }}</small></div><button class="mobile-button primary" :disabled="!canSend" @click="sendLive"><Check v-if="alreadyLive" :size="17" />{{ alreadyLive ? 'On air' : 'Send live' }}<ChevronRight v-if="!alreadyLive" :size="17" /></button></template>
    </footer>
  </section>
</template>
<style scoped>
.remote-channel-screen { height:100%; min-height:0; display:flex; flex-direction:column; gap:10px; }
.remote-channel-header { display:flex; align-items:center; gap:10px; flex-shrink:0; min-width:0; }
.remote-channel-header>svg { color:var(--accent); flex-shrink:0; }
.remote-channel-header select { max-width:400px; flex:1; min-width:0; }
.remote-channel-screen select { background-color:var(--surface-1); border:1px solid var(--border-hair); border-radius:10px; min-height:48px; padding:10px 36px 10px 12px; font-size:16px; color:var(--text-primary); }
.remote-channel-scope { margin-left:auto; color:var(--text-muted); font-size:12px; }
.remote-content-tabs { display:flex; gap:4px; padding:3px; background:var(--surface-1); border:1px solid var(--border-hair); border-radius:11px; flex-shrink:0; }
.remote-content-tabs button { flex:1; border:0; border-radius:8px; min-height:44px; background:transparent; color:var(--text-muted); font-size:13px; display:flex; align-items:center; justify-content:center; gap:7px; }
.remote-content-tabs button.active { background:var(--surface-3); color:var(--text-primary); }
.remote-dot { width:6px; height:6px; border-radius:50%; background:var(--accent); }
.remote-dot.live { background:var(--status-live); }
.remote-channel-workspace { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:16px; flex:1; min-height:0; }
.remote-browse-pane,.remote-review-pane,.remote-live-pane { display:flex; flex-direction:column; min-height:0; min-width:0; gap:10px; }
.remote-live-pane { display:none; }
.remote-channel-workspace[data-page=live] .remote-live-pane { display:flex; }
.remote-channel-workspace[data-page=live] .remote-review-pane { display:none; }
.remote-search-row { display:flex; gap:8px; flex-shrink:0; }
.remote-search-row select { max-width:100px; min-width:82px; font-size:14px; padding-left:10px; }
.remote-search-field { display:flex; align-items:center; gap:8px; flex:1; min-width:0; background:var(--surface-1); border:1px solid var(--border-glow); border-radius:10px; padding:0 10px; min-height:48px; color:var(--text-muted); }
.remote-search-field input { flex:1; min-width:0; width:100%; height:46px; font-size:16px; border:0; background:transparent; color:var(--text-primary); outline:none; }
.remote-search-field input::placeholder { font-size:13px; }
.remote-search-field button { background:transparent; border:0; color:var(--text-muted); min-width:44px; height:44px; padding:0; display:grid; place-items:center; margin-right:-8px; }
.remote-search-field svg { flex-shrink:0; }
.remote-results-scroll,.remote-reader-scroll { min-height:0; flex:1; overflow:auto; overscroll-behavior:contain; padding:2px; scrollbar-width:thin; }
.remote-results-scroll { display:flex; flex-direction:column; gap:9px; }
.remote-results-scroll .mobile-result { flex-shrink:0; padding:14px; }
.remote-results-scroll .mobile-result>p { max-height:76px; font-size:13px; }
.remote-results-scroll .mobile-result>b { font-size:14px; }
.remote-reader-heading { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:32px; flex-shrink:0; font-size:11px; color:var(--text-muted); }
.remote-reader-heading>span:last-child { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.remote-reader-heading button { background:transparent; color:var(--text-muted); border:0; width:44px; height:44px; display:grid; place-items:center; flex-shrink:0; }
.remote-reader-badge { color:var(--accent); font-size:12px; }
.remote-reader-badge.live { color:var(--status-live); }
.remote-reader-badge.idle { color:var(--text-muted); }
.remote-review-pane,.remote-live-pane { border:1px solid var(--border-hair); border-radius:12px; background:var(--surface-1); padding:16px; }
.remote-reader-scroll h2 { font-size:22px; font-weight:550; letter-spacing:-.4px; margin:4px 0 10px; line-height:1.4; outline:none; }
.remote-reader-title { display:flex; align-items:baseline; flex-wrap:wrap; gap:4px 10px; }
.remote-reader-title h2 { margin:0; }
.remote-version-label { color:var(--text-muted); font-size:12px; }
.remote-passage-text,.mobile-channel-live .remote-passage-text { font-size:clamp(18px,2.4vw,23px); line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; color:var(--text-primary); margin:16px 0; }
.remote-reader-scroll::-webkit-scrollbar,.remote-results-scroll::-webkit-scrollbar { width:4px; }
.remote-reader-scroll::-webkit-scrollbar-thumb,.remote-results-scroll::-webkit-scrollbar-thumb { background:var(--border-glow); border-radius:4px; }
.remote-live-pane.mobile-channel-live { margin:0; }
.remote-publish-bar { display:flex; align-items:center; gap:14px; padding:12px; border:1px solid var(--border-hair); border-radius:12px; background:var(--surface-1); flex-shrink:0; }
.remote-publish-bar>div { display:grid; gap:4px; flex:1; min-width:0; }
.remote-publish-bar span { font-size:11px; color:var(--text-muted); }
.remote-publish-bar b { font-size:13px; font-weight:550; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.remote-publish-bar small { font-size:11px; color:var(--accent); }
.remote-publish-bar>button { min-width:130px; min-height:48px; padding:12px 16px; font-size:14px; }
.remote-publish-bar>.mobile-channel-step { display:flex; gap:8px; margin:0; flex:none; }
.remote-publish-bar .mobile-channel-step button { min-height:48px; min-width:76px; font-size:13px; padding:10px!important; }
.remote-empty-intro { margin:auto; text-align:center; padding:24px 12px; color:var(--text-muted); }
.remote-empty-intro h2 { font-size:18px; color:var(--text-primary); margin:0 0 10px; }
.remote-empty-intro p { font-size:13px; line-height:1.7; margin:0 0 12px; }
.remote-list-label { font-size:12px; color:var(--text-muted); font-weight:500; margin:6px 0; }
.remote-recent-item { display:flex; justify-content:space-between; align-items:center; text-align:left; padding:12px; border:1px solid var(--border-hair); border-radius:9px; background:var(--surface-1); color:var(--text-primary); min-height:48px; font-size:13px; flex-shrink:0; }
.remote-search-status { font-size:13px; color:var(--text-muted); padding:16px; }
.remote-no-channels { flex:1; overflow:auto; }
@media(max-width:700px) {
 .remote-channel-workspace { display:flex; }
 .remote-browse-pane,.remote-review-pane,.remote-live-pane,.remote-channel-workspace[data-page=live] .remote-live-pane { display:none; width:100%; }
 .remote-channel-workspace .active { display:flex!important; }
 .remote-channel-scope { display:none; }
 .remote-channel-header select { max-width:none; }
 .remote-reader-scroll h2 { font-size:23px; }
 .remote-passage-text,.mobile-channel-live .remote-passage-text { font-size:20px; }
 .remote-publish-bar.is-live-controls { flex-wrap:wrap; gap:8px; }
 .remote-publish-bar.is-live-controls>div:first-child { display:none; }
 .remote-publish-bar>.mobile-channel-step { width:100%; }
 .remote-publish-bar .mobile-channel-step button { min-width:0; }
}
@media(orientation:portrait) and (max-height:700px) {
 .remote-channel-screen { gap:8px; }
 .remote-review-pane,.remote-live-pane { padding:10px 12px; gap:4px; }
 .remote-reader-scroll h2 { font-size:20px; }
 .remote-passage-text,.mobile-channel-live .remote-passage-text { font-size:18px; margin:8px 0; }
 .remote-publish-bar { padding:8px 10px; }
 .remote-publish-bar>button,.remote-publish-bar .mobile-channel-step button { min-height:44px; }
}
@media(orientation:landscape) and (max-height:600px) {
 .remote-channel-screen { display:grid; grid-template-columns:minmax(0,1fr) minmax(220px,.9fr); grid-template-rows:44px minmax(0,1fr) auto; gap:8px 12px; }
 .remote-channel-header select { min-height:44px; padding-block:6px; font-size:14px; }
 .remote-channel-scope { display:none; }
 .remote-content-tabs { padding:0; }
 .remote-content-tabs button { min-height:42px; font-size:12px; }
 .remote-channel-workspace,.remote-publish-bar,.remote-no-channels { grid-column:1/-1; }
 .remote-search-row select,.remote-search-field,.remote-search-field input { min-height:44px; height:44px; }
 .remote-reader-scroll h2 { font-size:18px; margin:0 0 6px; }
 .remote-passage-text,.mobile-channel-live .remote-passage-text { font-size:17px; margin:8px 0; }
 .remote-review-pane,.remote-live-pane { padding:10px; gap:4px; }
 .remote-reader-heading { min-height:26px; }
 .remote-publish-bar { padding:8px 10px; }
 .remote-publish-bar>button,.remote-publish-bar .mobile-channel-step button { min-height:44px; }
 .remote-reader-heading button { height:44px; }
}
@media(orientation:landscape) and (max-height:600px) and (max-width:700px) {
 .remote-channel-screen { grid-template-columns:minmax(0,1fr) minmax(190px,1fr); gap:8px; }
 .remote-channel-header>svg { display:none; }
 .remote-content-tabs button { font-size:11px; }
 .remote-publish-bar>button { min-width:110px; }
}
</style>
