<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { ArrowLeft, BookOpen, Check, CheckCircle2, ChevronDown, Download, FileJson, HardDrive, Info, LoaderCircle, Plus, RefreshCw, ShieldCheck, Upload } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useWorshipStore } from '@/stores/worship';
import { useIdentityStore } from '@/stores/identity';
import { worshipRequest, WorshipRequestError } from '@/lib/worship/api';
import { MAX_BIBLE_FILE_BYTES, reviewBibleFile, type BibleImportReview } from '@/lib/worship/bible-import';
import type { BibleVersion } from '../../../../shared/worship';
import '@/styles/bible-library.css';

const open = defineModel<boolean>('open');
const store = useWorshipStore(), identity = useIdentityStore();
const view = ref<'library' | 'import'>('library');
const file = shallowRef<File | null>(null), review = shallowRef<BibleImportReview | null>(null);
const confirmed = ref(false), replace = ref(false), busy = ref(false), checking = ref(false), loading = ref(false), dragging = ref(false);
const error = ref(''), libraryError = ref(''), imported = shallowRef<BibleVersion | null>(null);
const fileInput = ref<HTMLInputElement>(), body = ref<HTMLElement>(), viewHeading = ref<HTMLElement>();
let fileEpoch = 0, loadEpoch = 0;
const installed = computed(() => store.versions.filter(version => version.installed));
const uninstalled = computed(() => store.versions.filter(version => !version.installed));
const existing = computed(() => installed.value.find(version => version.id.toUpperCase() === review.value?.input.version.id));
const canManage = computed(() => identity.me?.isAdmin || identity.grants.some(grant => ['owner', 'author'].includes(grant.role)));
const canImport = computed(() => !!review.value && confirmed.value && (!existing.value || replace.value) && canManage.value && !busy.value && !checking.value);
const fileSize = computed(() => file.value ? file.value.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.value.size / 1024)).toLocaleString()} KB` : `${(file.value.size / (1024 * 1024)).toFixed(1)} MB` : '');
const importHint = computed(() => busy.value ? 'Saving and indexing for offline search…' : checking.value ? 'Checking this file…' : !review.value ? 'Choose a Bible JSON file to continue.' : !confirmed.value ? 'Confirm permission to import this text.' : existing.value && !replace.value ? `Confirm replacement of ${existing.value.id} to continue.` : 'Saved locally. No internet needed.');
const formatExample = '{ "book": 43, "chapter": 3, "verse": 16, "text": "Your authorised verse text" }';

function resetFile() { fileEpoch++; file.value = null; review.value = null; confirmed.value = false; replace.value = false; checking.value = false; error.value = ''; }
async function refresh() {
  const epoch = ++loadEpoch; loading.value = true; libraryError.value = '';
  try { await store.refreshVersions(); }
  catch { if (epoch === loadEpoch) libraryError.value = 'The translation list could not be refreshed. Try again when this station is available.'; }
  finally { if (epoch === loadEpoch) loading.value = false; }
}
watch(open, value => {
  if (value) { view.value = 'library'; resetFile(); imported.value = null; void refresh(); }
  else { fileEpoch++; loadEpoch++; dragging.value = false; }
}, { immediate: true });
watch(existing, (value, previous) => { if (value?.id !== previous?.id || value?.verseCount !== previous?.verseCount) replace.value = false; });
async function changeView(value: 'library' | 'import') {
  if (busy.value) return;
  resetFile(); view.value = value; dragging.value = false;
  await nextTick(); if (body.value) body.value.scrollTop = 0; viewHeading.value?.focus({ preventScroll: true });
}
async function choose(candidate: File | null) {
  if (busy.value || !canManage.value || !candidate) return;
  resetFile(); file.value = candidate; const epoch = fileEpoch; checking.value = true;
  try {
    if (candidate.size > MAX_BIBLE_FILE_BYTES) throw new Error('This file is larger than 20 MB. Choose a smaller Bible JSON file.');
    const text = await candidate.text();
    if (epoch === fileEpoch) review.value = reviewBibleFile(text);
  } catch (cause) { if (epoch === fileEpoch) error.value = (cause as Error).message; }
  finally { if (epoch === fileEpoch) checking.value = false; }
}
function selectedFile(event: Event) { const input = event.target as HTMLInputElement; void choose(input.files?.[0] ?? null); input.value = ''; }
function drop(event: DragEvent) {
  dragging.value = false; if (busy.value || !canManage.value) return;
  if (event.dataTransfer?.files.length !== 1) { error.value = 'Choose one Bible JSON file at a time.'; return; }
  void choose(event.dataTransfer.files[0]);
}
async function importFile() {
  if (!canImport.value || !review.value) return;
  busy.value = true; error.value = ''; const epoch = fileEpoch;
  try {
    const result = await worshipRequest<BibleVersion>('/versions/import', { method: 'POST', body: JSON.stringify({ ...review.value.input, replace: !!existing.value && replace.value }) });
    // The import is committed. A later refresh failure must not invite a repeat
    // import or ask the operator to replace a successfully installed edition.
    store.versions = [...store.versions.filter(version => version.id !== result.id), result];
    window.dispatchEvent(new Event('lumen:library-imported'));
    if (epoch !== fileEpoch) return;
    imported.value = result; busy.value = false; await changeView('library'); void refresh();
  } catch (cause) {
    if (epoch !== fileEpoch) return;
    if (cause instanceof WorshipRequestError && cause.status === 409) {
      await refresh(); error.value = 'This translation is already installed. Review the replacement details before continuing.';
    } else error.value = cause instanceof WorshipRequestError ? cause.message : 'Lumen could not confirm the import. Refresh the library before trying again.';
  } finally { if (epoch === fileEpoch) busy.value = false; }
}
function downloadTemplate() {
  const content = { version: { id: 'MYBIBLE', name: 'My Bible edition', language: 'en', attribution: '' }, verses: [] };
  const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'lumen-bible-format.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
onBeforeUnmount(() => { fileEpoch++; loadEpoch++; });
</script>

<template>
  <Dialog :open="open" @update:open="value => { if (!busy) open = value; }">
    <DialogContent layout="structured" class="bible-library-dialog" :show-close-button="!busy" @escape-key-down="busy && $event.preventDefault()" @interact-outside="busy && $event.preventDefault()">
      <DialogHeader class="dialog-heading"><span class="dialog-heading-icon" aria-hidden="true"><BookOpen /></span><div class="dialog-heading-copy"><DialogTitle>Bible library</DialogTitle><DialogDescription>Your translations, ready to search and present offline.</DialogDescription></div></DialogHeader>
      <div ref="body" class="dialog-body bible-library-body" :aria-busy="busy || checking">
        <template v-if="view === 'library'">
          <div v-if="imported" class="bible-notice bible-notice-success" role="status"><CheckCircle2 :size="18" /><div><strong>{{ imported.id }} is ready offline</strong><p>{{ imported.verseCount.toLocaleString() }} {{ imported.verseCount === 1 ? 'verse' : 'verses' }} imported. Choose {{ imported.id }} in Scripture’s Translation menu when you’re ready to use it.</p></div></div>
          <div v-if="libraryError" class="bible-notice" role="alert"><Info :size="17" /><p>{{ libraryError }}</p><button type="button" class="dialog-action" :disabled="loading" @click="refresh">Retry</button></div>
          <section class="bible-installed" aria-label="Installed translations">
            <div class="bible-section-heading"><h3 ref="viewHeading" tabindex="-1">On this station <span>{{ installed.length }}</span></h3><button type="button" class="bible-icon-button" aria-label="Refresh translations" title="Refresh translations" :disabled="loading" @click="refresh"><LoaderCircle v-if="loading" class="bible-spin" :size="14" /><RefreshCw v-else :size="14" /></button></div>
            <p class="bible-section-copy">KJV is included with Lumen. Imported translations are stored here too.</p>
            <p v-if="loading && !store.versions.length" class="bible-loading" role="status"><LoaderCircle class="bible-spin" :size="16" />Checking this station’s library…</p>
            <div v-else-if="installed.length" class="bible-editions">
              <article v-for="version in installed" :key="version.id" class="bible-edition" :data-version-id="version.id"><span class="bible-edition-mark" aria-hidden="true"><BookOpen :size="17" /></span><div class="bible-edition-copy"><h4>{{ version.name }}</h4><p><b>{{ version.id }}</b><span aria-hidden="true">·</span>{{ version.verseCount.toLocaleString() }} verses</p></div><span class="bible-ready"><Check :size="12" />Ready offline</span></article>
            </div>
            <p v-else-if="!libraryError" class="bible-loading">No translations are installed yet. Import a Bible file to get started.</p>
          </section>
          <section class="bible-add"><span class="bible-add-icon" aria-hidden="true"><Plus :size="19" /></span><div><h3>Add another translation</h3><p>Bring a Bible text file you have permission to use. Import it once and keep it available offline.</p></div><button type="button" class="dialog-action" :disabled="!canManage" @click="changeView('import')"><Upload :size="14" />Import translation</button></section>
          <details v-if="uninstalled.length" class="bible-disclosure"><summary><ChevronDown :size="14" /><span>Other translations</span><small>{{ uninstalled.length }} not installed</small></summary><div><p>These translations are not included with Lumen. Import an authorised text file to use one on this station.</p><ul class="bible-uninstalled"><li v-for="version in uninstalled" :key="version.id"><b>{{ version.id }}</b><span>{{ version.name }}</span></li></ul></div></details>
          <p v-if="!canManage" class="bible-access-note"><ShieldCheck :size="14" />Ask an administrator or author to import translations.</p>
        </template>
        <template v-else>
          <div class="bible-import-heading"><button type="button" class="bible-icon-button" aria-label="Back to translations" :disabled="busy" @click="changeView('library')"><ArrowLeft :size="16" /></button><div><h3 ref="viewHeading" tabindex="-1">Import a translation</h3><p>Choose a file, review its contents, then add it to your library.</p></div></div>
          <input ref="fileInput" hidden tabindex="-1" aria-label="Bible JSON file" type="file" accept=".json,application/json" :disabled="busy || checking || !canManage" @change="selectedFile" />
          <div class="bible-file" :class="{ 'bible-file-empty': !file, 'is-dragging': dragging }" @dragover.prevent="dragging = !busy && canManage" @dragleave.prevent="dragging = false" @drop.prevent="drop">
            <FileJson :size="file ? 21 : 27" aria-hidden="true" /><div><strong>{{ file ? file.name : 'Choose a Bible file' }}</strong><p>{{ file ? `${fileSize} · ${checking ? 'Checking file…' : review ? 'Ready to review' : 'Needs attention'}` : 'Drop a JSON file here · Up to 20 MB' }}</p></div><button type="button" class="dialog-action" :class="{ 'dialog-action-primary': !file }" :disabled="busy || checking || !canManage" @click="fileInput?.click()">{{ file ? 'Change file' : 'Choose file' }}</button>
          </div>
          <div v-if="error" class="bible-notice bible-notice-error" role="alert"><Info :size="17" /><p>{{ error }}</p></div>
          <section v-if="review" class="bible-review" aria-label="Translation file review"><div class="bible-review-heading"><span>{{ review.input.version.id }}</span><h4>{{ review.input.version.name }}</h4></div><div class="bible-review-counts"><div><strong>{{ review.verseCount.toLocaleString() }}</strong><span>{{ review.verseCount === 1 ? 'verse' : 'verses' }}</span></div><div><strong>{{ review.bookCount }}</strong><span>{{ review.bookCount === 1 ? 'book' : 'books' }}</span></div></div><p>Only the verses in this file will be available.</p><details class="bible-credit"><summary>Publisher / source credit</summary><p>{{ review.input.version.attribution }}</p></details></section>
          <div v-if="existing && review" class="bible-replacement"><div><Info :size="17" /><h4>{{ existing.id }} is already installed</h4></div><p>Importing this file will replace all {{ existing.verseCount.toLocaleString() }} existing verses with {{ review.verseCount.toLocaleString() }} {{ review.verseCount === 1 ? 'verse' : 'verses' }} from this file.</p><p v-if="review.verseCount < existing.verseCount" class="bible-fewer-verses">This file has fewer verses. Verses missing from it will no longer be available in this translation.</p><label class="bible-check"><input v-model="replace" type="checkbox" :disabled="busy" />Replace the installed {{ existing.id }} with this file.</label></div>
          <label v-if="review" class="bible-check bible-permission"><input v-model="confirmed" type="checkbox" :disabled="busy" /><span>I have permission to use and display this text.</span></label>
          <details class="bible-disclosure bible-format-guide"><summary><ChevronDown :size="14" /><span>File format &amp; help</span></summary><div><p>Lumen reads Bible text in JSON format. Use a file supplied for Lumen, or ask the person providing your digital edition to follow this format.</p><button type="button" class="dialog-action" @click="downloadTemplate"><Download :size="14" />Download JSON format</button><p>Add the translation ID, name, language and publisher credit, then add verse entries like this:</p><pre>{{ formatExample }}</pre><p>Book numbers follow the 66-book order: Genesis = 1, John = 43, Revelation = 66. A file may contain a full translation or selected passages.</p><p>Have a <b>.lumen</b> backup? Import it from Settings → Data &amp; defaults instead.</p></div></details>
        </template>
      </div>
      <div class="dialog-actions"><span class="dialog-actions-note bible-footer-note" role="status"><LoaderCircle v-if="busy || checking" class="bible-spin" :size="13" /><HardDrive v-else :size="13" />{{ view === 'library' ? 'Stored on this station. Available offline.' : importHint }}</span><template v-if="view === 'import'"><button type="button" class="dialog-action" :disabled="busy" @click="changeView('library')">Cancel</button><button type="button" class="dialog-action dialog-action-primary" :disabled="!canImport" @click="importFile"><Upload :size="14" />{{ busy ? 'Importing…' : existing ? 'Replace translation' : 'Import translation' }}</button></template><button v-else type="button" class="dialog-action" @click="open = false">Done</button></div>
    </DialogContent>
  </Dialog>
</template>
