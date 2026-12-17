<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Check, FileText, FileUp, Presentation } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { describeError, formatFileSize, type DescribedError } from '@/lib/errors';
import { presentationDocuments, type PresentationDocumentImport, type PresentationDocumentJob, type PresentationDocumentKind } from '@/lib/presentation-documents';

const props = defineProps<{ open: boolean; kind: PresentationDocumentKind; channelId: string }>();
const emit = defineEmits<{ 'update:open': [value: boolean]; imported: [value: PresentationDocumentImport] }>();
const fileInput = ref<HTMLInputElement | null>(null), job = ref<PresentationDocumentJob | null>(null), file = ref<File | null>(null);
const selected = ref<number[]>([]), uploading = ref(false), committing = ref(false), converterAvailable = ref(true), dragging = ref(false);
const failure = ref<DescribedError | null>(null), invalidFile = ref(''), commitError = ref<DescribedError | null>(null);
let generation = 0, timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | undefined, dragDepth = 0;
const busy = computed(() => uploading.value || committing.value || !!job.value && !['ready', 'error'].includes(job.value.state));
const label = computed(() => props.kind === 'pdf' ? 'PDF' : 'PowerPoint');
const stage = computed(() => failure.value ? 'failed' : job.value?.state === 'ready' ? 'review' : uploading.value || job.value ? 'working' : 'choose');
const steps = ['Choose file', 'Prepare pages', 'Review'];
const step = computed(() => stage.value === 'choose' ? 0 : stage.value === 'review' ? 2 : 1);
const description = computed(() => ({
  choose: `Pick a ${label.value} file. You review every page before anything is added.`,
  working: 'Pages appear here as they are prepared.',
  review: 'Choose the pages to add. They join this presentation as a new group.',
  failed: 'Nothing was added to your presentation.',
})[stage.value]);
const progress = computed(() => {
  const state = job.value?.state, total = job.value?.totalPages ?? 0, done = job.value?.completedPages ?? 0;
  if (uploading.value || !job.value) return { text: 'Uploading to this station…', percent: null };
  if (state === 'converting') return { text: `Converting ${label.value} slides…`, percent: null };
  return { text: total ? `Rendering page ${Math.min(done + 1, total)} of ${total}` : 'Reading pages…', percent: total ? Math.round(done / total * 100) : null };
});
const placeholders = computed(() => Math.min(12, Math.max(0, (job.value?.totalPages || (stage.value === 'working' ? 3 : 0)) - (job.value?.pages.length ?? 0))));
const fileFacts = computed(() => [file.value ? formatFileSize(file.value.size) : '', job.value?.totalPages ? `${job.value.totalPages} ${job.value.totalPages === 1 ? 'page' : 'pages'}` : ''].filter(Boolean).join(' · '));
const allSelected = computed(() => !!job.value && selected.value.length === job.value.pages.length);
const failedFallback = computed(() => props.kind === 'pdf'
  ? 'Lumen could not read this PDF. Try again, or export a new copy of the document and import that.'
  : 'Lumen could not prepare these slides. Try again, or save the presentation as a PDF in PowerPoint and import the PDF.');

function stopPolling() { clearTimeout(timer); controller?.abort(); controller = undefined; }
async function reset(keepFile = false) {
  generation++; stopPolling(); const previous = job.value; job.value = null; selected.value = [];
  failure.value = null; invalidFile.value = ''; commitError.value = null; uploading.value = false;
  if (!keepFile) file.value = null;
  if (previous) await presentationDocuments.remove(previous.id).catch(() => {});
}
async function poll(id: string, version: number) {
  if (version !== generation || !props.open) return;
  try {
    controller = new AbortController(); const next = await presentationDocuments.get(id, controller.signal);
    if (version !== generation || !props.open) return;
    job.value = next;
    if (next.state === 'ready') selected.value = next.pages.map(page => page.page);
    else if (next.state === 'error') failure.value = describeError(next.error, failedFallback.value);
    else timer = setTimeout(() => void poll(id, version), 700);
  } catch (cause) {
    if (version === generation && props.open) failure.value = describeError(cause, 'Lumen lost contact with this station while preparing the file. Try again.');
  }
}
async function start(next: File) {
  if (busy.value) return;
  await reset(); const version = generation;
  if (!(props.kind === 'pdf' ? /\.pdf$/i : /\.(ppt|pptx)$/i).test(next.name)) { invalidFile.value = `“${next.name}” is not a ${label.value} file. Choose a ${props.kind === 'pdf' ? '.pdf' : '.pptx or .ppt'} file.`; return; }
  if (!next.size || next.size > 100 * 1024 * 1024) { invalidFile.value = next.size ? `“${next.name}” is ${formatFileSize(next.size)}. Choose a file under 100 MB, or split the document.` : `“${next.name}” is empty.`; return; }
  file.value = next; uploading.value = true;
  try {
    // A completed upload returns its job id even after closing, so its
    // staging files are removed instead of being abandoned.
    const created = await presentationDocuments.start(next, props.channelId);
    if (version !== generation || !props.open) { await presentationDocuments.remove(created.id); return; }
    job.value = created; void poll(created.id, version);
  } catch (cause) {
    if (version === generation) failure.value = describeError(cause, 'The file could not be uploaded to this station. Check the connection and try again.');
  } finally { if (version === generation) uploading.value = false; }
}
function choose(event: Event) { const input = event.target as HTMLInputElement, next = input.files?.[0]; input.value = ''; if (next) void start(next); }
const converterReady = computed(() => props.kind === 'pdf' || converterAvailable.value);
function pick() { if (!busy.value && converterReady.value) fileInput.value?.click(); }
function retry() { if (file.value) void start(file.value); }
async function chooseAnother() { await reset(); pick(); }
function dragEnter(event: DragEvent) { if (stage.value !== 'choose' || !event.dataTransfer?.types.includes('Files')) return; dragDepth++; dragging.value = true; }
function dragLeave() { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dragging.value = false; }
function drop(event: DragEvent) { dragDepth = 0; dragging.value = false; const next = event.dataTransfer?.files?.[0]; if (next && stage.value === 'choose' && converterReady.value) void start(next); }
function toggle(page: number) { selected.value = selected.value.includes(page) ? selected.value.filter(value => value !== page) : [...selected.value, page].sort((a, b) => a - b); }
function toggleAll() { selected.value = allSelected.value ? [] : job.value?.pages.map(page => page.page) ?? []; }
async function commit() {
  if (!job.value || !selected.value.length || committing.value) return;
  committing.value = true; commitError.value = null;
  try { const result = await presentationDocuments.commit(job.value.id, selected.value); emit('imported', result); emit('update:open', false); }
  catch (cause) { commitError.value = describeError(cause, 'The pages could not be added to this presentation. Try again.'); }
  finally { committing.value = false; }
}
function changeOpen(value: boolean) { if (!committing.value) emit('update:open', value); }
watch(() => [props.open, props.channelId, props.kind] as const, async ([open]) => {
  if (!open) { if (!committing.value) await reset(); return; }
  await reset(); const version = generation;
  try { const capabilities = await presentationDocuments.capabilities(); if (version === generation) converterAvailable.value = capabilities.powerpoint; }
  catch { /* Upload reports actionable connection errors. */ }
}, { immediate: true });
onBeforeUnmount(() => { void reset(); });
</script>

<template>
  <Dialog :open="open" @update:open="changeOpen">
    <DialogContent class="document-import-dialog sm:max-w-[920px] max-h-[88dvh] overflow-y-auto" :show-close-button="!committing" @escape-key-down="committing && $event.preventDefault()" @interact-outside="committing && $event.preventDefault()">
      <DialogHeader>
        <DialogTitle>Import {{ label }}</DialogTitle><DialogDescription>{{ description }}</DialogDescription>
        <ol class="document-import-steps" aria-label="Import steps">
          <li v-for="(name, index) in steps" :key="name" :class="{ current: index === step && stage !== 'failed', done: index < step, failed: index === step && stage === 'failed' }" :aria-current="index === step ? 'step' : undefined"><i><Check v-if="index < step" :size="11" /><template v-else>{{ index + 1 }}</template></i>{{ name }}</li>
        </ol>
      </DialogHeader>
      <input ref="fileInput" type="file" class="hidden" :accept="kind === 'pdf' ? '.pdf' : '.ppt,.pptx'" :aria-label="`Choose ${label} document`" @change="choose" />
      <template v-if="stage === 'choose'">
        <div class="document-import-drop" :class="{ dragging, disabled: !converterReady }" @dragenter.prevent="dragEnter" @dragover.prevent @dragleave.prevent="dragLeave" @drop.prevent="drop">
          <span class="document-import-drop-icon"><component :is="kind === 'pdf' ? FileText : Presentation" :size="24" /></span>
          <h3>{{ dragging ? 'Drop to start the import' : `Drop your ${label} here` }}</h3>
          <p>or choose it from this computer</p>
          <Button variant="accent" :disabled="!converterReady" @click="pick"><FileUp />Choose {{ label }} file</Button>
          <div class="document-import-facts"><span>{{ kind === 'pdf' ? '.pdf' : '.pptx · .ppt' }}</span><span>Up to 200 pages</span><span>100 MB max</span><span>Prepared on this computer</span></div>
        </div>
        <Notice v-if="invalidFile" class="document-import-notice" :message="invalidFile" />
        <Notice v-if="!converterReady" class="document-import-notice" tone="warning" title="PowerPoint conversion is not available on this computer" message="Save the presentation as a PDF in PowerPoint and import the PDF, or install LibreOffice and restart Lumen." />
        <Notice v-else-if="kind === 'powerpoint'" class="document-import-notice" tone="info" message="Slides arrive as still images. Animations, click builds, audio and video do not play, so check the previews for font or layout changes." />
      </template>
      <template v-else-if="stage === 'failed' && failure">
        <Notice class="document-import-notice" layout="panel" :title="`This ${label} could not be imported`" :message="failure.message" :details="failure.details">
          <template #actions><Button v-if="file" size="sm" variant="accent" @click="retry">Try again</Button><Button size="sm" variant="outline" @click="chooseAnother">Choose another file</Button></template>
        </Notice>
      </template>
      <template v-else-if="job || uploading">
        <div class="document-import-file">
          <span class="document-import-file-icon"><component :is="kind === 'pdf' ? FileText : Presentation" :size="18" /></span>
          <div class="document-import-file-text">
            <b :title="job?.sourceName ?? file?.name">{{ job?.sourceName ?? file?.name }}</b>
            <small>{{ stage === 'review' ? fileFacts : progress.text }}</small>
            <div v-if="stage === 'working'" class="document-import-bar" :class="{ indeterminate: progress.percent === null }" role="progressbar" :aria-valuenow="progress.percent ?? undefined" aria-valuemin="0" aria-valuemax="100" :aria-label="progress.text"><i :style="progress.percent === null ? undefined : { width: `${progress.percent}%` }" /></div>
          </div>
          <button v-if="stage === 'review'" type="button" class="document-import-select-all" @click="toggleAll">{{ allSelected ? 'Clear selection' : 'Select all' }}</button>
        </div>
        <div class="document-import-pages" :aria-label="stage === 'review' ? 'Pages to import' : 'Pages being prepared'">
          <template v-if="stage === 'review' && job">
            <button v-for="page in job.pages" :key="page.page" type="button" class="document-import-page" :class="{ selected: selected.includes(page.page) }" :aria-pressed="selected.includes(page.page)" :aria-label="`Page ${page.page}`" @click="toggle(page.page)">
              <img :src="page.previewUrl" :alt="`Page ${page.page} preview`" loading="lazy" /><span class="document-import-check" aria-hidden="true"><Check :size="13" /></span><span class="document-import-number">{{ page.page }}</span>
            </button>
          </template>
          <template v-else>
            <div v-for="page in job?.pages ?? []" :key="page.page" class="document-import-page pending"><img :src="page.previewUrl" :alt="`Page ${page.page} preview`" loading="lazy" /><span class="document-import-number">{{ page.page }}</span></div>
            <div v-for="index in placeholders" :key="`placeholder-${index}`" class="document-import-skeleton" aria-hidden="true" />
          </template>
        </div>
        <Notice v-if="commitError" class="document-import-notice" :message="commitError.message" :details="commitError.details" />
      </template>
      <DialogFooter class="document-import-footer">
        <span v-if="stage === 'review' && job" class="document-import-count"><b>{{ selected.length }}</b> of {{ job.pages.length }} selected<template v-if="kind === 'powerpoint'"> · check fonts in the previews</template></span>
        <Button variant="ghost" :disabled="committing" @click="changeOpen(false)">{{ busy ? 'Cancel import' : stage === 'failed' ? 'Close' : 'Cancel' }}</Button>
        <Button v-if="stage === 'review'" :disabled="!selected.length || committing" @click="commit">{{ committing ? 'Adding pages…' : `Import ${selected.length} ${selected.length === 1 ? 'page' : 'pages'}` }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.document-import-steps{display:flex;flex-wrap:wrap;align-items:center;gap:6px 18px;margin:6px 0 0;padding:0;list-style:none}.document-import-steps li{display:flex;align-items:center;gap:7px;color:var(--text-subtle);font-size:11px;font-weight:500}.document-import-steps i{display:grid;place-items:center;width:19px;height:19px;border:1px solid var(--border-glow);border-radius:50%;font-size:10px;font-style:normal}.document-import-steps li.current{color:var(--text-primary)}.document-import-steps li.current i{border-color:var(--accent);background:var(--accent-soft);color:var(--accent)}.document-import-steps li.done{color:var(--text-muted)}.document-import-steps li.done i{border-color:var(--accent);background:var(--accent);color:var(--accent-foreground)}.document-import-steps li.failed{color:var(--status-live)}.document-import-steps li.failed i{border-color:var(--status-live-border);background:var(--status-live-fill)}
.document-import-notice{margin-top:12px}
.document-import-drop{display:flex;flex-direction:column;align-items:center;gap:10px;margin-top:6px;padding:40px 24px 30px;border:1.5px dashed var(--border-glow);border-radius:14px;background:radial-gradient(120% 90% at 50% 0%,#ffffff07,transparent 70%);text-align:center;transition:border-color .15s,background-color .15s}.document-import-drop.dragging{border-color:var(--accent);background-color:var(--accent-soft)}.document-import-drop.disabled{opacity:.6}.document-import-drop-icon{display:grid;place-items:center;width:52px;height:52px;margin-bottom:4px;border:1px solid var(--selection-border);border-radius:14px;background:var(--accent-soft);color:var(--accent)}.document-import-drop h3{margin:0;font-size:16px;font-weight:600;letter-spacing:-.01em;color:var(--text-primary)}.document-import-drop p{margin:0 0 6px;font-size:12px;color:var(--text-muted)}.document-import-facts{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin-top:10px}.document-import-facts span{padding:3px 9px;border:1px solid var(--border-hair);border-radius:999px;background:var(--surface-2);color:var(--text-muted);font-size:10.5px}
.document-import-file{display:flex;align-items:center;gap:12px;margin-top:6px;padding:12px 14px;border:1px solid var(--border-hair);border-radius:12px;background:var(--surface-2)}.document-import-file-icon{display:grid;flex-shrink:0;place-items:center;width:36px;height:36px;border-radius:9px;background:#ffffff08;color:var(--text-muted)}.document-import-file-text{flex:1;min-width:0}.document-import-file-text b{display:block;overflow:hidden;font-size:12.5px;font-weight:600;text-overflow:ellipsis;white-space:nowrap}.document-import-file-text small{display:block;margin-top:2px;color:var(--text-muted);font-size:11px}.document-import-bar{height:4px;margin-top:9px;overflow:hidden;border-radius:999px;background:#ffffff10}.document-import-bar i{display:block;height:100%;border-radius:inherit;background:var(--accent);transition:width .3s ease}.document-import-bar.indeterminate i{width:35%;animation:document-import-slide 1.2s ease-in-out infinite}.document-import-select-all{flex-shrink:0;color:var(--accent);font-size:12px;font-weight:500}
@keyframes document-import-slide{from{transform:translateX(-100%)}to{transform:translateX(290%)}}
.document-import-pages{display:grid;grid-template-columns:repeat(auto-fill,minmax(176px,1fr));gap:12px;max-height:46dvh;margin-top:14px;padding:3px;overflow:auto}.document-import-page{position:relative;display:block;overflow:hidden;border:1px solid var(--border-hair);border-radius:10px;background:#0b0c0e;transition:border-color .15s,box-shadow .15s}.document-import-page:hover{border-color:var(--border-glow)}.document-import-page.selected{border-color:var(--accent);box-shadow:0 0 0 1px var(--selection-border)}.document-import-page img,.document-import-skeleton{display:block;width:100%;aspect-ratio:16/9;object-fit:contain}.document-import-page:not(.selected):not(.pending) img{opacity:.45}.document-import-page:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.document-import-number{position:absolute;left:8px;bottom:8px;padding:1px 7px;border-radius:6px;background:#000000b3;color:#f4f4f5;font-size:10.5px;font-weight:600}.document-import-check{position:absolute;top:8px;right:8px;display:grid;place-items:center;width:22px;height:22px;border:1.5px solid #ffffffa0;border-radius:50%;background:#00000080;color:transparent}.document-import-page.selected .document-import-check{border-color:var(--accent);background:var(--accent);color:var(--accent-foreground)}.document-import-skeleton{border:1px solid var(--border-hair);border-radius:10px;background:linear-gradient(100deg,#ffffff05 30%,#ffffff0e 50%,#ffffff05 70%) 0 0/300% 100%;animation:document-import-shimmer 1.4s linear infinite}
@keyframes document-import-shimmer{to{background-position:-150% 0}}
.document-import-footer{align-items:center}.document-import-count{margin-right:auto;color:var(--text-muted);font-size:12px}.document-import-count b{color:var(--text-primary);font-weight:600}
@media(max-width:600px){.document-import-pages{grid-template-columns:repeat(2,minmax(0,1fr))}.document-import-count{flex-basis:100%}}
@media(prefers-reduced-motion:reduce){.document-import-bar.indeterminate i{width:100%;opacity:.5;animation:none}.document-import-skeleton{animation:none}}
</style>
