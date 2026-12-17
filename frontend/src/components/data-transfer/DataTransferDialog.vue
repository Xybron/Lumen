<script setup lang="ts">
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, BookOpen, CheckCircle2, Clapperboard, FileArchive, Film, Images, ListMusic, Music2, NotebookPen, PanelsTopLeft, Scissors, Search, Settings2, Trash2, Upload } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { dataTransferApi, TRANSFER_FILE_LIMIT } from '@/lib/data-transfer-api';
import { useContentStore } from '@/stores/content';
import { useIdentityStore } from '@/stores/identity';
import type { ClearPreview, ClearResult, TransferCatalog, TransferCounts, TransferItem, TransferPreview, TransferResult, TransferSelection } from '../../../../shared/data-transfer';
import { Notice } from '@/components/ui/notice';

type Category = 'bibles' | 'songs' | 'presentations' | 'notes' | 'media' | 'scenes' | 'recordings' | 'setlists' | 'clips';
type Mode = 'export' | 'import' | 'clear';
type Busy = 'catalog' | 'export' | 'preview' | 'import' | 'clear-preview' | 'clear' | null;
const groups = [
  { id: 'bibles' as const, label: 'Bibles', singular: 'Bible', icon: BookOpen, description: 'Translations and their offline text.' },
  { id: 'songs' as const, label: 'Songs', singular: 'song', icon: Music2, description: 'Lyrics, sections and credits.' },
  { id: 'presentations' as const, label: 'Presentations', singular: 'presentation', icon: PanelsTopLeft, description: 'Saved presentations and the media they use.' },
  { id: 'notes' as const, label: 'Notes', singular: 'Notes channel', icon: NotebookPen, description: 'Slides, private drafts, saved transcripts and creative sets.' },
  { id: 'setlists' as const, label: 'Setlists', singular: 'setlist', icon: ListMusic, description: 'Saved worship orders and the songs they use.' },
  { id: 'scenes' as const, label: 'Studio scenes', singular: 'Studio scene', icon: Clapperboard, description: 'Scene layouts and their portable content.' },
  { id: 'recordings' as const, label: 'Recordings', singular: 'recording', icon: Film, description: 'Completed original recordings.' },
  { id: 'clips' as const, label: 'Clip projects', singular: 'clip project', icon: Scissors, description: 'Saved edits and completed clip exports.' },
  { id: 'media' as const, label: 'Media', singular: 'media file', icon: Images, description: 'Additional images, videos and audio.' },
];
const open = defineModel<boolean>('open', { default: false });
const content = useContentStore(), identity = useIdentityStore();
const mode = ref<Mode>('export'), busy = ref<Busy>(null), active = ref<Category>('bibles');
const catalog = ref<TransferCatalog | null>(null), preview = ref<TransferPreview | null>(null), result = ref<TransferResult | null>(null);
const clearReview = ref<ClearPreview | null>(null), clearResult = ref<ClearResult | null>(null), clearText = ref(''), reviewHeading = ref<HTMLElement | null>(null);
const file = ref<File | null>(null), error = ref(''), success = ref(''), query = ref(''), visibleLimit = ref(100), fileInput = ref<HTMLInputElement | null>(null);
const emptySelection = (): TransferSelection => ({ bibles: [], songs: [], presentations: [], notes: [], media: [], scenes: [], recordings: [], setlists: [], clips: [], settings: false });
const selection = ref<TransferSelection>(emptySelection());
let controller: AbortController | undefined, operation = 0, disposed = false;

const locked = computed(() => busy.value === 'import' || busy.value === 'clear');
const finished = computed(() => !!result.value || !!clearResult.value);
const validFile = computed(() => !!file.value && file.value.size <= TRANSFER_FILE_LIMIT && file.value.name.toLowerCase().endsWith('.lumen'));
const source = computed(() => mode.value === 'import' ? preview.value?.catalog ?? null : catalog.value);
const group = computed(() => groups.find(value => value.id === active.value)!);
const items = computed(() => source.value?.[active.value] ?? []);
const filtered = computed(() => {
  const text = query.value.trim().toLocaleLowerCase();
  return text ? items.value.filter(item => `${item.name} ${item.detail ?? ''} ${item.id}`.toLocaleLowerCase().includes(text)) : items.value;
});
const shown = computed(() => filtered.value.slice(0, visibleLimit.value));
const selectedCount = computed(() => groups.reduce((count, item) => count + selection.value[item.id].length, 0) + Number(selection.value.settings));
const countSummary = computed(() => {
  const parts = groups.filter(group => selection.value[group.id].length).map(group => `${selection.value[group.id].length.toLocaleString()} ${selection.value[group.id].length === 1 ? group.singular : group.label.toLowerCase()}`);
  if (selection.value.settings) parts.push(mode.value === 'clear' ? 'reset display settings' : 'display settings');
  return parts.join(' · ') || 'Nothing selected';
});
const reviewRows = computed(() => groups.filter(group => clearReview.value?.counts[group.id]).map(group => ({ label: group.label, count: clearReview.value!.counts[group.id] })));
const progress = computed(() => ({ catalog: 'Loading your library…', export: 'Preparing your .lumen file…', preview: 'Reading and checking the archive…', import: 'Importing selected content…', 'clear-preview': 'Checking the selected content and its dependencies…', clear: 'Saving a backup and clearing selected content…' }[busy.value ?? 'catalog']));

function existing(item: TransferItem, category: Category) { return mode.value === 'import' && (category === 'bibles' || category === 'songs') && !!item.exists; }
function available(category: Category) { return (source.value?.[category] ?? []).filter(item => !item.blockedReason && !existing(item, category)); }
function defaults(value: TransferCatalog, importing: boolean) {
  selection.value = emptySelection();
  if (mode.value !== 'clear') for (const category of groups) {
    if (!importing && ['media', 'recordings', 'clips'].includes(category.id)) continue;
    selection.value[category.id] = (value[category.id] ?? []).filter(item => !item.blockedReason && !(importing && (category.id === 'bibles' || category.id === 'songs') && item.exists)).map(item => item.id);
  }
  active.value = groups.find(category => (value[category.id] ?? []).length)?.id ?? 'bibles';
}
function toggle(category: Category, id: string, checked: boolean) {
  if (busy.value) return;
  const ids = new Set(selection.value[category]);
  if (checked) ids.add(id); else ids.delete(id);
  selection.value[category] = [...ids]; success.value = '';
}
function selectAll(category: Category) { if (!busy.value) selection.value[category] = available(category).map(item => item.id); }
function selectEverything() { if (!busy.value) for (const category of groups) selection.value[category.id] = available(category.id).map(item => item.id); }
function clearAll() { if (!busy.value) selection.value = emptySelection(); }
function bytes(value: number) {
  if (value >= 1024 ** 4) return `${(value / 1024 ** 4).toFixed(1)} TB`;
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  return value >= 1024 ** 2 ? `${(value / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;
}
function countResult(counts: TransferCounts) {
  const parts = groups.filter(group => counts[group.id]).map(group => `${counts[group.id].toLocaleString()} ${counts[group.id] === 1 ? group.singular : group.label.toLowerCase()}`);
  if (counts.settings) parts.push(mode.value === 'clear' ? 'display settings reset' : 'display settings');
  return parts.join(' · ') || 'None';
}
function failure(cause: unknown) { return cause instanceof Error ? cause.message : 'The action could not be completed. Please try again.'; }
function start(phase: Busy) { controller?.abort(); controller = new AbortController(); busy.value = phase; error.value = ''; success.value = ''; return ++operation; }
function current(id: number) { return id === operation && !disposed && open.value; }
async function discardPreview() {
  const token = preview.value?.token; preview.value = null;
  if (token) await dataTransferApi.discard(token).catch(() => {});
}
async function discardClearReview() {
  const token = clearReview.value?.token; clearReview.value = null; clearText.value = '';
  if (token) await dataTransferApi.discardClear(token).catch(() => {});
}
async function loadCatalog() {
  const id = start('catalog');
  try {
    const value = await (mode.value === 'clear' ? dataTransferApi.clearCatalog(controller?.signal) : dataTransferApi.catalog(controller?.signal));
    if (current(id)) { catalog.value = value; defaults(value, false); }
  } catch (cause) { if (current(id) && !controller?.signal.aborted) error.value = failure(cause); }
  finally { if (current(id)) busy.value = null; }
}
async function changeMode(value: Mode) {
  if (busy.value || mode.value === value || (value === 'clear' && !identity.me?.isAdmin)) return;
  void discardPreview(); void discardClearReview(); mode.value = value; result.value = null; clearResult.value = null; catalog.value = null; file.value = null; error.value = ''; success.value = ''; query.value = ''; selection.value = emptySelection();
  if (value !== 'import') await loadCatalog();
}
function updateOpen(value: boolean) { if (!value && locked.value) return; open.value = value; }
function chooseFile(event: Event) {
  if (busy.value) return;
  void discardPreview(); file.value = (event.target as HTMLInputElement).files?.[0] ?? null; result.value = null; error.value = ''; success.value = ''; selection.value = emptySelection();
  if (file.value && file.value.size > TRANSFER_FILE_LIMIT) error.value = 'Choose a .lumen file no larger than 1 TB.';
  else if (file.value && !file.value.name.toLowerCase().endsWith('.lumen')) error.value = 'Choose a Lumen archive ending in .lumen.';
}
async function readPreview() {
  if (busy.value || !file.value || !validFile.value) return;
  const chosenFile = file.value, id = start('preview');
  try {
    await discardPreview(); if (!current(id)) return;
    const value = await dataTransferApi.preview(chosenFile, controller?.signal);
    if (!current(id)) { await dataTransferApi.discard(value.token).catch(() => {}); return; }
    preview.value = value; defaults(value.catalog, true); query.value = '';
  } catch (cause) { if (current(id) && !controller?.signal.aborted) error.value = failure(cause); }
  finally { if (current(id)) busy.value = null; }
}
async function exportFile() {
  if (busy.value || !selectedCount.value) return;
  const id = start('export');
  try {
    const value = await dataTransferApi.export({ ...selection.value }, controller?.signal);
    if (!current(id)) return;
    const link = document.createElement('a');
    link.href = value.downloadUrl; link.download = value.filename; document.body.append(link); link.click(); link.remove();
    success.value = `${value.filename} is ready. Open this file in Data settings on your other Lumen station.`;
  } catch (cause) { if (current(id) && !controller?.signal.aborted) error.value = failure(cause); }
  finally { if (current(id)) busy.value = null; }
}
async function refreshLibrary() { await content.load({ force: true }); window.dispatchEvent(new CustomEvent('lumen:library-imported')); }
async function importFile() {
  if (busy.value || !preview.value || !selectedCount.value) return;
  const token = preview.value.token, id = start('import');
  try {
    const value = await dataTransferApi.import(token, { ...selection.value });
    await refreshLibrary();
    if (current(id)) { result.value = value; preview.value = null; }
    await dataTransferApi.discard(token).catch(() => {});
  } catch (cause) { if (current(id)) error.value = failure(cause); }
  finally { if (current(id)) busy.value = null; }
}
async function reviewClear() {
  if (busy.value || !selectedCount.value || !identity.me?.isAdmin) return;
  const id = start('clear-preview');
  try {
    await discardClearReview(); if (!current(id)) return;
    const value = await dataTransferApi.previewClear({ ...selection.value }, controller?.signal);
    if (!current(id)) { await dataTransferApi.discardClear(value.token).catch(() => {}); return; }
    clearReview.value = value; clearText.value = ''; void nextTick(() => reviewHeading.value?.focus());
  } catch (cause) { if (current(id) && !controller?.signal.aborted) error.value = failure(cause); }
  finally { if (current(id)) busy.value = null; }
}
async function applyClear() {
  if (busy.value || !clearReview.value || clearReview.value.blockers.length || clearText.value !== 'CLEAR' || !identity.me?.isAdmin) return;
  const token = clearReview.value.token, id = start('clear');
  try {
    const value = await dataTransferApi.clear(token, clearText.value);
    await refreshLibrary();
    window.dispatchEvent(new CustomEvent('lumen:data-cleared', { detail: value }));
    if (current(id)) { clearResult.value = value; clearReview.value = null; clearText.value = ''; }
    await dataTransferApi.discardClear(token).catch(() => {});
  } catch (cause) { if (current(id)) error.value = failure(cause); }
  finally { if (current(id)) busy.value = null; }
}
function backToSelection() { if (!busy.value) { void discardClearReview(); error.value = ''; } }
function anotherFile() { result.value = null; file.value = null; error.value = ''; if (fileInput.value) fileInput.value.value = ''; }
function clearMore() { clearResult.value = null; selection.value = emptySelection(); void loadCatalog(); }
watch([active, query], () => { visibleLimit.value = 100; });
watch(open, value => {
  if (value) { mode.value = 'export'; catalog.value = null; result.value = null; clearResult.value = null; file.value = null; query.value = ''; error.value = ''; success.value = ''; selection.value = emptySelection(); void loadCatalog(); }
  else { operation++; controller?.abort(); busy.value = null; void discardPreview(); void discardClearReview(); }
});
onBeforeUnmount(() => { disposed = true; operation++; controller?.abort(); if (!locked.value) { void discardPreview(); void discardClearReview(); } });
</script>


<template>
  <Dialog :open="open" @update:open="updateOpen">
    <DialogContent layout="structured" class="transfer-dialog" data-testid="transfer-dialog" :show-close-button="!locked" @escape-key-down="locked && $event.preventDefault()" @interact-outside="locked && $event.preventDefault()">
      <div class="dialog-heading transfer-heading">
        <span class="dialog-heading-icon" aria-hidden="true"><FileArchive :size="19" :stroke-width="1.6" /></span>
        <DialogHeader class="dialog-heading-copy">
          <DialogTitle>Data settings</DialogTitle>
          <DialogDescription>Move your library between stations, or manage what stays here.</DialogDescription>
        </DialogHeader>
      </div>
      <div class="transfer-toolbar">
        <div class="transfer-modes" role="group" aria-label="Data action">
          <button type="button" data-testid="transfer-export-tab" :aria-pressed="mode === 'export'" :class="{ active: mode === 'export' }" :disabled="!!busy" @click="changeMode('export')"><ArrowDownToLine :size="15" />Export</button>
          <button type="button" data-testid="transfer-import-tab" :aria-pressed="mode === 'import'" :class="{ active: mode === 'import' }" :disabled="!!busy" @click="changeMode('import')"><ArrowUpFromLine :size="15" />Import</button>
          <button v-if="identity.me?.isAdmin" type="button" data-testid="transfer-clear-tab" :aria-pressed="mode === 'clear'" :class="{ active: mode === 'clear', 'transfer-clear-mode': mode === 'clear' }" :disabled="!!busy" @click="changeMode('clear')"><Trash2 :size="14" />Clear data</button>
        </div>
      </div>

      <div class="dialog-body transfer-body">
        <div v-if="result" class="transfer-complete" role="status" data-testid="transfer-result">
          <span class="transfer-complete-icon"><CheckCircle2 :size="27" :stroke-width="1.5" /></span><h3>Import complete</h3><p>Your selected content is ready on this station.</p>
          <dl><div><dt>Imported</dt><dd>{{ countResult(result.imported) }}</dd></div><div v-if="Object.values(result.skipped).some(Boolean)"><dt>Already present · skipped</dt><dd>{{ countResult(result.skipped) }}</dd></div></dl>
          <details v-if="result.backupPath"><summary>Backup saved before import</summary><p class="transfer-backup">{{ result.backupPath }}</p></details>
          <ul v-if="result.warnings.length" class="transfer-notes"><li v-for="(note, index) in result.warnings" :key="index">{{ note }}</li></ul>
          <button type="button" class="dialog-action" @click="anotherFile">Choose another file</button>
        </div>
        <div v-else-if="clearResult" class="transfer-complete" role="status" data-testid="transfer-clear-result">
          <span class="transfer-complete-icon"><CheckCircle2 :size="27" :stroke-width="1.5" /></span><h3>Selected data cleared</h3><p>The remaining content is ready to use.</p>
          <dl><div><dt>Removed</dt><dd>{{ countResult(clearResult.removed) }}</dd></div></dl>
          <details v-if="clearResult.backupPath"><summary>Backup saved before clearing</summary><p class="transfer-backup">{{ clearResult.backupPath }}</p></details>
          <ul v-if="clearResult.warnings.length" class="transfer-notes"><li v-for="(note, index) in clearResult.warnings" :key="index">{{ note }}</li></ul>
          <button type="button" class="dialog-action" @click="clearMore">Return to data selection</button>
        </div>
        <section v-else-if="clearReview" class="transfer-clear-review" aria-label="Review selected data" data-testid="transfer-clear-review-panel">
          <div class="transfer-clear-heading"><span><AlertTriangle :size="21" :stroke-width="1.6" /></span><div><h3 ref="reviewHeading" tabindex="-1">Review before clearing</h3><p>These items will be removed from this station.</p></div></div>
          <dl class="transfer-review-counts"><div v-for="row in reviewRows" :key="row.label"><dt>{{ row.label }}</dt><dd>{{ row.count.toLocaleString() }}</dd></div><div v-if="clearReview.counts.settings"><dt>Display settings</dt><dd>Reset to defaults</dd></div></dl>
          <p class="transfer-backup-notice"><FileArchive :size="15" />Lumen will save a backup of the selected data before clearing it.</p>
          <div v-if="clearReview.warnings.length" class="transfer-review-notes"><h4>Dependencies and changes</h4><ul class="transfer-notes"><li v-for="(note, index) in clearReview.warnings" :key="index">{{ note }}</li></ul></div>
          <Notice v-if="clearReview.blockers.length" class="transfer-clear-blockers" data-testid="transfer-clear-blockers" title="Some selected data cannot be cleared yet."><ul class="transfer-notes"><li v-for="(blocker, index) in clearReview.blockers" :key="index">{{ blocker }}</li></ul><p>Go back and adjust your selection, then review it again.</p></Notice>
          <label v-else class="transfer-clear-confirm"><span>Type <b>CLEAR</b> to confirm this selection.</span><input v-model="clearText" data-testid="transfer-clear-confirmation" aria-label="Type CLEAR to confirm" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="CLEAR" :disabled="!!busy" /></label>
        </section>
        <template v-else>
          <div v-if="mode === 'import'" class="transfer-file-box" :class="{ 'has-preview': preview }">
            <span class="transfer-file-icon" aria-hidden="true"><Upload :size="22" :stroke-width="1.5" /></span>
            <div class="transfer-file-copy"><h3>{{ file?.name ?? 'Choose a Lumen archive' }}</h3><p>{{ file ? bytes(file.size) + ' · .lumen archive' : 'Open a .lumen file to review its contents before importing.' }}</p><small v-if="!file">Lumen archives · Up to 1 TB</small></div>
            <input ref="fileInput" type="file" accept=".lumen" aria-label="Lumen archive" data-testid="transfer-file" hidden :disabled="!!busy" @change="chooseFile" />
            <button type="button" class="dialog-action" :disabled="!!busy" @click="fileInput?.click()">{{ file ? 'Change file' : 'Choose file' }}</button>
          </div>
          <p v-if="mode === 'clear'" class="transfer-clear-intro"><AlertTriangle :size="15" /><span>Choose what to remove. You will review the changes before confirming.</span></p>
          <div v-if="source" class="transfer-selection-toolbar">
            <h3>Library content</h3>
            <div class="transfer-summary-actions"><button type="button" data-testid="transfer-select-all" aria-label="Select all content" :disabled="!!busy" @click="selectEverything">Select all</button><span aria-hidden="true" /><button type="button" data-testid="transfer-clear-all" aria-label="Clear all selections" :disabled="!!busy || !selectedCount" @click="clearAll">Clear selection</button></div>
          </div>
          <label v-if="source?.settings" class="transfer-settings"><Settings2 :size="17" :stroke-width="1.6" /><span><b>{{ mode === 'clear' ? 'Reset display settings to defaults' : mode === 'import' ? 'Replace this station’s display settings' : 'Include display settings' }}</b><small>{{ mode === 'clear' ? 'Reset presentation defaults and timings.' : mode === 'import' ? 'Use the archive’s presentation defaults and timings.' : 'Presentation defaults and timings for your other station.' }}</small></span><input v-model="selection.settings" type="checkbox" data-testid="transfer-settings" :aria-label="mode === 'clear' ? 'Reset display settings' : mode === 'import' ? 'Replace display settings' : 'Include display settings'" :disabled="!!busy" /></label>
          <div v-if="source" class="transfer-picker">
            <nav class="transfer-categories" aria-label="Content categories">
              <button v-for="category in groups" :key="category.id" type="button" :data-testid="`transfer-category-${category.id}`" :aria-label="category.label" :aria-pressed="active === category.id" :class="{ active: active === category.id }" :disabled="!!busy" @click="active = category.id; query = ''"><component :is="category.icon" :size="16" :stroke-width="1.6" /><span>{{ category.label }}</span><b :class="{ selected: selection[category.id].length }" :title="`${selection[category.id].length} selected of ${source[category.id].length}`">{{ source[category.id].length.toLocaleString() }}</b></button>
            </nav>
            <section class="transfer-list-panel" :aria-label="`${group.label} selection`">
              <div class="transfer-list-heading"><div><h3>{{ group.label }}</h3><p>{{ group.description }}</p></div><div class="transfer-list-actions"><button type="button" :aria-label="`Select all ${group.label.toLowerCase()}`" :disabled="!!busy || !available(active).length" @click="selectAll(active)">All</button><button type="button" :aria-label="`Clear ${group.label.toLowerCase()} selection`" :disabled="!!busy || !selection[active].length" @click="selection[active] = []">None</button></div></div>
              <label data-field-group class="transfer-search"><Search :size="15" /><input v-model="query" :aria-label="`Search ${group.label.toLowerCase()}`" :placeholder="`Search ${group.label.toLowerCase()}…`" :disabled="!!busy" /></label>
              <template v-if="mode !== 'clear'">
                <p v-if="active === 'media' || active === 'presentations' || active === 'notes' || active === 'scenes'" class="transfer-dependency">Media used by selected slides, Notes drafts and Studio scenes is included automatically.</p>
                <p v-if="active === 'notes'" class="transfer-dependency">Includes private writing and saved transcripts. Live listening sessions stay on this station.</p>
                <p v-if="active === 'setlists'" class="transfer-dependency">Songs used by selected setlists are included automatically.</p>
                <p v-if="active === 'clips'" class="transfer-dependency">Original recordings used by selected clip projects are included automatically.</p>
                <p v-if="mode === 'import' && ['presentations', 'notes', 'setlists', 'scenes', 'recordings', 'clips'].includes(active)" class="transfer-dependency">{{ group.label }} are added as new copies.</p>
              </template>
              <p v-else class="transfer-dependency">Protected items cannot be selected. The review checks content that still depends on your selection.</p>
              <div class="transfer-items" :aria-busy="!!busy">
                <label v-for="item in shown" :key="item.id" class="transfer-item" :class="{ existing: existing(item, active) || item.blockedReason, selected: selection[active].includes(item.id) }">
                  <input type="checkbox" :data-testid="`transfer-item-${active}-${item.id}`" :aria-label="`Select ${item.name}`" :checked="selection[active].includes(item.id)" :disabled="!!busy || existing(item, active) || !!item.blockedReason" @change="toggle(active, item.id, ($event.target as HTMLInputElement).checked)" />
                  <span><b>{{ item.name }}<span v-if="active === 'bibles'" class="transfer-bible-id">{{ item.id }}</span></b><small v-if="item.detail">{{ item.detail }}</small><small v-if="existing(item, active)" class="transfer-existing">Already on this station · skipped</small><small v-if="item.blockedReason" class="transfer-blocked">{{ item.blockedReason }}</small></span><em v-if="item.bytes !== undefined">{{ bytes(item.bytes) }}</em>
                </label>
                <div v-if="!filtered.length" class="transfer-empty"><EmptyStateIcon :subject="query.trim() ? 'search' : active === 'bibles' ? 'scripture' : active === 'songs' || active === 'setlists' ? 'lyrics' : active === 'scenes' ? 'studio' : active === 'recordings' ? 'recordings' : active === 'clips' ? 'clips' : active === 'notes' ? 'notes' : active === 'media' ? 'media' : 'presentation'" /><span>{{ query.trim() ? 'No matching items.' : `No ${group.label.toLowerCase()} in this ${mode === 'import' ? 'archive' : 'library'}.` }}</span></div>
                <button v-if="filtered.length > shown.length" type="button" class="transfer-more" :disabled="!!busy" @click="visibleLimit += 100">Show more · {{ shown.length.toLocaleString() }} of {{ filtered.length.toLocaleString() }}</button>
              </div>
            </section>
          </div>
          <details v-if="preview?.warnings.length" class="transfer-warning-notes" open><summary>Archive notes</summary><ul class="transfer-notes"><li v-for="(note, index) in preview.warnings" :key="index">{{ note }}</li></ul></details>
        </template>
        <div class="transfer-messages">
          <p v-if="busy" class="transfer-progress" role="status" aria-live="polite"><SkeletonIndicator />{{ progress }}</p>
          <Notice v-if="error" class="transfer-error" data-testid="transfer-error" :message="error"><template #actions><button v-if="mode !== 'import' && !catalog && !busy" type="button" @click="loadCatalog">Try again</button></template></Notice>
          <p v-if="success" class="transfer-success" role="status"><CheckCircle2 :size="16" />{{ success }}</p>
          <p class="transfer-scope">Accounts, device connections and live output settings stay on this station.</p>
        </div>
      </div>

      <footer class="dialog-actions transfer-footer">
        <div v-if="source && !finished && !clearReview" class="dialog-actions-note transfer-selection-summary"><b>{{ selectedCount.toLocaleString() }} {{ selectedCount === 1 ? 'item' : 'items' }} selected</b><span :title="countSummary">{{ countSummary }}</span></div>
        <div class="transfer-footer-buttons">
          <button type="button" class="dialog-action dialog-action-quiet" :disabled="locked" @click="updateOpen(false)">{{ finished ? 'Done' : 'Cancel' }}</button>
          <button v-if="!finished && mode === 'export'" type="button" class="dialog-action dialog-action-primary" data-testid="transfer-export" :disabled="!!busy || !source || !selectedCount" @click="exportFile"><ArrowDownToLine :size="15" />Download .lumen file</button>
          <button v-if="!finished && mode === 'import' && !preview" type="button" class="dialog-action dialog-action-primary" data-testid="transfer-preview" :disabled="!!busy || !validFile" @click="readPreview">Preview file</button>
          <button v-if="!finished && mode === 'import' && preview" type="button" class="dialog-action dialog-action-primary" data-testid="transfer-import" :disabled="!!busy || !selectedCount" @click="importFile"><ArrowUpFromLine :size="15" />Import selected</button>
          <button v-if="!finished && mode === 'clear' && !clearReview" type="button" class="dialog-action dialog-action-primary" data-testid="transfer-clear-review" :disabled="!!busy || !source || !selectedCount" @click="reviewClear">Review selected data</button>
          <template v-if="clearReview"><button type="button" class="dialog-action" data-testid="transfer-clear-back" :disabled="!!busy" @click="backToSelection">Back to selection</button><button type="button" class="dialog-action dialog-action-danger" data-testid="transfer-clear-apply" :disabled="!!busy || !!clearReview.blockers.length || clearText !== 'CLEAR'" @click="applyClear"><Trash2 :size="15" />Clear selected data</button></template>
        </div>
      </footer>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
:global(.transfer-dialog){width:920px;height:720px;color:var(--text-primary)}
.transfer-heading{padding-right:56px}
.transfer-toolbar{flex-shrink:0;padding:0 24px 18px;border-bottom:1px solid var(--border-hair)}
.transfer-modes{display:flex;width:fit-content;max-width:100%;gap:3px;padding:3px;border:1px solid var(--border-hair);border-radius:8px;background:var(--surface-2)}
.transfer-modes button{display:flex;align-items:center;justify-content:center;gap:7px;min-height:32px;min-width:110px;padding:7px 14px;border:1px solid transparent;border-radius:5px;background:transparent;color:var(--text-muted);font-size:12px;font-weight:500;white-space:nowrap;transition:background .14s,color .14s,box-shadow .14s}
.transfer-modes button.active{color:var(--text-primary);background:var(--surface-3);border-color:var(--border-hair);box-shadow:0 1px 3px #0002}.transfer-modes button.active svg{color:var(--accent)}.transfer-modes button.active.transfer-clear-mode svg{color:#e5b2a4}
.transfer-body.dialog-body{padding:0}
.transfer-selection-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:20px 24px 14px}.transfer-selection-toolbar h3{font-size:12px;font-weight:550;margin:0;color:var(--text-primary)}
.transfer-summary-actions{display:flex;align-items:center;gap:5px;flex-shrink:0}.transfer-summary-actions>span{height:11px;width:1px;background:var(--border-hair);margin:0 3px}.transfer-summary-actions button,.transfer-list-actions button,.transfer-error button{border:0;background:transparent;color:var(--text-muted);font-size:11px;padding:5px 4px}.transfer-summary-actions button:hover:not(:disabled),.transfer-list-actions button:hover:not(:disabled),.transfer-error button:hover{color:var(--text-primary)}
.transfer-settings{display:flex;align-items:center;gap:11px;margin:0 24px 18px;padding:12px 14px;background:var(--surface-2);border:1px solid var(--border-hair);border-radius:8px;cursor:pointer}.transfer-settings>svg{color:var(--text-muted);flex-shrink:0}.transfer-settings>span{flex:1;display:grid;gap:4px;min-width:0}.transfer-settings b{font-size:12px;font-weight:500}.transfer-settings small{font-size:11px;color:var(--text-muted);line-height:1.5}
.transfer-picker{display:grid;grid-template-columns:184px minmax(0,1fr);align-items:start;border-top:1px solid var(--border-hair);border-bottom:1px solid var(--border-hair);min-height:350px;background:var(--surface-1)}
.transfer-categories{position:sticky;top:0;display:flex;flex-direction:column;gap:3px;padding:12px 10px;min-width:0;background:var(--surface-1)}
.transfer-categories button{display:flex;align-items:center;gap:9px;text-align:left;width:100%;min-height:37px;border:1px solid transparent;border-radius:6px;padding:8px 9px;color:var(--text-muted);background:transparent;min-width:0;transition:background .14s,color .14s}.transfer-categories button.active{background:var(--accent-soft);color:var(--text-primary)}.transfer-categories button.active>svg{color:var(--accent)}.transfer-categories button>svg{flex-shrink:0}.transfer-categories button>span{flex:1;font-size:12px;line-height:1.4}.transfer-categories button>b{font-size:11px;font-weight:450;color:var(--text-subtle);font-variant-numeric:tabular-nums}.transfer-categories button>b.selected{color:var(--accent)}
.transfer-list-panel{min-width:0;min-height:350px;border-left:1px solid var(--border-hair);padding:20px 22px}.transfer-list-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}.transfer-list-heading h3{margin:0;font-size:14px;font-weight:550}.transfer-list-heading p{margin:6px 0 0;font-size:11px;color:var(--text-muted);line-height:1.6}.transfer-list-actions{display:flex;gap:8px;flex-shrink:0}.transfer-list-actions button{padding:3px 0}
.transfer-search{display:flex;align-items:center;gap:8px;margin:16px 0 12px;padding:9px 11px;border:1px solid var(--border-hair);border-radius:6px;color:var(--text-subtle);background:var(--surface-2)}.transfer-search input{border:0;outline:none;background:transparent;color:var(--text-primary);font:inherit;font-size:12px;width:100%;min-width:0}.transfer-search:focus-within{border-color:color-mix(in srgb,var(--accent) 60%,transparent);box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 9%,transparent)}.transfer-search input::placeholder{color:var(--text-subtle)}
.transfer-items{min-width:0}.transfer-item{display:flex;align-items:center;gap:12px;min-height:56px;border-bottom:1px solid var(--border-hair);padding:12px 8px;cursor:pointer;border-radius:4px;transition:background .12s}.transfer-item:last-child{border-bottom:0}.transfer-item:hover:not(.existing){background:var(--bg-hover)}.transfer-item.selected{background:color-mix(in srgb,var(--accent) 3%,transparent)}.transfer-item>span{flex:1;min-width:0;display:grid;gap:5px}.transfer-item b{font-size:12px;font-weight:500;line-height:1.5;overflow-wrap:anywhere}.transfer-item small{font-size:11px;color:var(--text-muted);line-height:1.5;overflow-wrap:anywhere}.transfer-item em{font-style:normal;font-size:11px;color:var(--text-subtle);flex-shrink:0;font-variant-numeric:tabular-nums}.transfer-item.existing{cursor:default}.transfer-item .transfer-existing{color:var(--text-subtle)}.transfer-item .transfer-blocked{color:#d8b496}
.transfer-dialog input[type=checkbox]{accent-color:var(--accent);width:15px;height:15px;flex-shrink:0;cursor:pointer}.transfer-dialog input[type=checkbox]:disabled{cursor:default}.transfer-more{border:1px solid var(--border-hair);border-radius:6px;background:var(--surface-2);color:var(--text-muted);padding:9px;width:100%;font-size:11px;margin-top:12px}.transfer-empty{display:flex;flex-direction:column;align-items:center;gap:13px;padding:36px 12px;text-align:center;color:var(--text-subtle);font-size:12px;line-height:1.6}.transfer-empty svg{opacity:.7}
.transfer-bible-id{display:inline-block;margin-left:8px;padding:1px 5px;border:1px solid var(--border-hair);border-radius:4px;color:var(--text-muted);font-size:10px;font-weight:400;vertical-align:baseline;line-height:1.5}.transfer-dependency{font-size:11px;line-height:1.6;color:var(--text-muted);margin:0 0 11px}
.transfer-file-box{display:flex;align-items:center;gap:16px;margin:24px;padding:24px;border:1px dashed var(--border-glow);border-radius:10px;background:var(--surface-2)}.transfer-file-icon{width:44px;height:44px;display:grid;place-items:center;flex-shrink:0;color:var(--text-muted);background:var(--surface-3);border:1px solid var(--border-hair);border-radius:10px}.transfer-file-copy{display:grid;gap:7px;min-width:0;flex:1}.transfer-file-copy h3{margin:0;font-size:14px;font-weight:550;overflow-wrap:anywhere}.transfer-file-copy p{margin:0;font-size:12px;color:var(--text-muted);line-height:1.6}.transfer-file-copy small{font-size:11px;color:var(--text-subtle)}.transfer-file-box.has-preview{padding:16px;border-style:solid}.transfer-file-box>.dialog-action{flex-shrink:0}
.transfer-clear-intro{display:flex;align-items:flex-start;gap:9px;margin:20px 24px 0;padding:11px 13px;border:1px solid #dcab8f26;border-radius:7px;background:#dcab8f06;color:var(--text-muted);font-size:12px;line-height:1.6}.transfer-clear-intro svg{flex-shrink:0;margin-top:2px;color:#d8af98}
.transfer-clear-review{display:grid;gap:20px;padding:24px;max-width:660px;margin-inline:auto}.transfer-clear-heading{display:flex;align-items:flex-start;gap:13px}.transfer-clear-heading>span{display:grid;place-items:center;width:34px;height:34px;border:0;border-radius:10px;background:var(--status-live-fill);color:var(--status-live);flex-shrink:0}.transfer-clear-heading h3{margin:0 0 7px;font-size:17px;font-weight:550}.transfer-clear-heading p{margin:0;font-size:12px;color:var(--text-muted);line-height:1.5}.transfer-review-counts{margin:0;border:0;border-radius:10px;overflow:hidden;background:var(--surface-2)}.transfer-review-counts>div{display:flex;justify-content:space-between;gap:14px;padding:12px 15px;border-bottom:1px solid var(--border-hair);font-size:12px}.transfer-review-counts>div:last-child{border-bottom:0}.transfer-review-counts dt{color:var(--text-muted)}.transfer-review-counts dd{margin:0;font-weight:500;text-align:right;overflow-wrap:anywhere}.transfer-backup-notice{display:flex;align-items:flex-start;gap:9px;margin:0;font-size:12px;line-height:1.6;color:var(--text-muted)}.transfer-backup-notice svg{flex-shrink:0;margin-top:3px}.transfer-review-notes h4{margin:0;font-size:12px;font-weight:550}.transfer-clear-blockers{padding:14px;border:1px solid #edb5ae30;background:#edb5ae06;border-radius:8px;font-size:12px;color:#edb5ae;line-height:1.6}.transfer-clear-blockers>p{margin:10px 0 0}.transfer-clear-confirm{display:grid;gap:10px;font-size:12px;line-height:1.6}.transfer-clear-confirm input{width:100%;max-width:280px;background:var(--surface-2);border:1px solid var(--border-glow);border-radius:6px;padding:10px 12px;color:var(--text-primary);font:inherit;letter-spacing:.08em}
.transfer-messages{display:grid;gap:12px;padding:16px 24px 20px}.transfer-progress,.transfer-success,.transfer-error{display:flex;align-items:flex-start;gap:9px;margin:0;padding:11px 13px;border:1px solid var(--border-hair);border-radius:7px;font-size:12px;line-height:1.6;overflow-wrap:anywhere}.transfer-progress{color:var(--text-muted);background:var(--surface-2)}.transfer-progress :deep(svg),.transfer-success svg{flex-shrink:0;margin-top:2px}.transfer-error{color:#edb5ae;border-color:#edb5ae30;background:#edb5ae06;display:block}.transfer-error button{color:#edb5ae;margin-left:6px}.transfer-success{color:#b6d3bf;border-color:#afd5ba24;background:#afd5ba05}.transfer-scope{margin:0;color:var(--text-subtle);font-size:11px;line-height:1.6}
.transfer-warning-notes{margin:20px 24px 0;padding:13px 15px;border:1px solid var(--border-hair);border-radius:7px;background:var(--surface-2);font-size:12px;color:#d9c49e}.transfer-notes{padding-left:18px;margin:10px 0 0;font-size:11px;line-height:1.8;color:var(--text-muted);overflow-wrap:anywhere}.transfer-complete{text-align:center;padding:32px 24px 16px;max-width:620px;margin-inline:auto}.transfer-complete-icon{display:grid;place-items:center;width:54px;height:54px;margin:0 auto 18px;border-radius:14px;border:1px solid #afd5ba26;background:#afd5ba08;color:#afd5ba}.transfer-complete h3{font-size:19px;font-weight:550;margin:0 0 9px}.transfer-complete>p{font-size:12px;color:var(--text-muted);margin:0 0 24px;line-height:1.6}.transfer-complete dl{margin:0 0 18px;padding:16px;text-align:left;background:var(--surface-2);border:1px solid var(--border-hair);border-radius:8px;display:grid;gap:15px}.transfer-complete dt{font-size:11px;color:var(--text-subtle);margin-bottom:6px}.transfer-complete dd{margin:0;font-size:12px;line-height:1.6;overflow-wrap:anywhere}.transfer-complete details{font-size:11px;color:var(--text-muted);margin:16px 0;text-align:left}.transfer-backup{overflow-wrap:anywhere;font-family:ui-monospace,monospace;font-size:10px;line-height:1.7}.transfer-complete .transfer-notes{text-align:left;margin-bottom:18px}
.transfer-footer{align-items:center}.transfer-footer-buttons{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;min-width:0;margin-left:auto}.transfer-selection-summary{display:grid;gap:4px;min-width:0;flex:1 1 180px;max-width:440px}.transfer-selection-summary b{font-size:12px;font-weight:500;color:var(--text-primary)}.transfer-selection-summary span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:var(--text-subtle);font-size:10px;line-height:1.5;overflow-wrap:anywhere}
.transfer-dialog button:disabled{opacity:.45;cursor:not-allowed}.transfer-dialog button:not(:disabled),.transfer-dialog summary{cursor:pointer}.transfer-dialog button:focus-visible,.transfer-dialog input:focus-visible,.transfer-dialog summary:focus-visible{outline:2px solid var(--accent);outline-offset:3px}.transfer-dialog .transfer-search input:focus-visible{outline:none}
@media(max-width:640px){.transfer-toolbar{padding:0 16px 14px}.transfer-modes{width:100%}.transfer-modes button{flex:1;min-width:0;padding:8px 9px;gap:6px}.transfer-selection-toolbar{padding:16px 16px 12px;gap:8px;flex-wrap:wrap}.transfer-settings{margin:0 16px 16px;padding:11px 12px}.transfer-picker{grid-template-columns:minmax(0,1fr);min-height:0}.transfer-categories{position:static;flex-direction:row;gap:4px;padding:10px 16px;overflow-x:auto;border-bottom:1px solid var(--border-hair);scrollbar-width:thin;scroll-padding-inline:16px}.transfer-categories button{flex:0 0 auto;width:auto;padding:7px 9px;gap:7px}.transfer-categories button>span{white-space:nowrap}.transfer-categories button>b{font-size:10px;margin-left:2px}.transfer-list-panel{min-height:240px;border-left:0;padding:18px 16px}.transfer-list-heading{gap:10px}.transfer-item{padding:11px 4px;gap:10px}.transfer-item em{font-size:10px}.transfer-file-box{margin:18px 16px;padding:18px;flex-wrap:wrap;gap:13px}.transfer-file-icon{width:38px;height:38px}.transfer-file-copy{flex-basis:calc(100% - 53px)}.transfer-file-box>.dialog-action{margin-left:51px}.transfer-clear-intro{margin:16px 16px 0}.transfer-clear-review{padding:20px 16px;gap:18px}.transfer-warning-notes{margin:16px 16px 0}.transfer-messages{padding:14px 16px 18px}.transfer-complete{padding:26px 16px 12px}.transfer-selection-summary{flex-basis:100%;max-width:none}.transfer-selection-summary span{display:none}.transfer-footer-buttons{width:100%;gap:7px}.transfer-footer-buttons>.dialog-action{flex:1;white-space:normal;text-align:center;line-height:1.4;padding-inline:10px}.transfer-footer-buttons>.dialog-action-quiet{flex:0 1 auto}.transfer-clear-confirm input{max-width:none}}
@media(max-width:360px){.transfer-modes button{font-size:11px;padding-inline:6px}.transfer-summary-actions{gap:3px}.transfer-summary-actions button{font-size:10px}.transfer-item em{max-width:54px;text-align:right}.transfer-categories button{padding-inline:8px}.transfer-file-box>.dialog-action{margin-left:0;width:100%}}
@media(prefers-reduced-motion:reduce){.transfer-modes button,.transfer-categories button,.transfer-item{transition:none}}
</style>
