<script setup lang="ts">
import { computed, ref, toRef } from 'vue';
import { onBeforeRouteLeave, useRoute } from 'vue-router';
import { toast } from 'vue-sonner';
import { ArrowLeft, Check, Download, Film } from 'lucide-vue-next';
import WorkspaceHeader from '@/components/shell/WorkspaceHeader.vue';
import EditorTranscriptStatus from '@/components/clips/EditorTranscriptStatus.vue';
import { Notice } from '@/components/ui/notice';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import ShortCard from './ShortCard.vue';
import ShortsStyleBar from './ShortsStyleBar.vue';
import ShortsFindMore from './ShortsFindMore.vue';
import ShortsExportDialog, { type ShortExportRow } from './ShortsExportDialog.vue';
import ShortsModeSwitch from './ShortsModeSwitch.vue';
import InfoTip from './InfoTip.vue';
import { useShortsStudio } from '@/composables/useShortsStudio';
import { useShortsExport } from '@/composables/useShortsExport';
import { useConfirmation } from '@/composables/useConfirmation';
import { clipsApi } from '@/lib/clips';
import { framedPositionX } from '@/lib/clip-reframe';
import { timelineDuration } from '@/lib/clip-timeline';
import { mediaReturnPath } from '@/lib/media-navigation';
import { mediaDuration } from '@/lib/media-library';
import type { ShortsFolder } from '@/lib/shorts-folder';

const props = defineProps<{ recordingId: string }>();
const route = useRoute(), { confirmAction } = useConfirmation();
const studio = useShortsStudio(toRef(props, 'recordingId'));
const exporter = useShortsExport(studio.ensureDraft);
const returnTo = computed(() => mediaReturnPath(route.query));
const kind = ref<'all' | 'moment' | 'cut'>('all'), selected = ref(new Set<string>()), exportOpen = ref(false), uploadingLogo = ref(false);
const shown = computed(() => studio.candidates.value.filter(candidate => kind.value === 'all' || (kind.value === 'moment' ? candidate.kind === 'moment' : candidate.kind !== 'moment')));
const allShown = computed(() => shown.value.length > 0 && shown.value.every(candidate => selected.value.has(candidate.id)));
const chosen = computed(() => studio.candidates.value.filter(candidate => selected.value.has(candidate.id)));
const meta = computed(() => [studio.recording.value ? mediaDuration(studio.recording.value.durationMs) : '', studio.status.value?.wordCount ? `${studio.status.value.wordCount.toLocaleString()} words` : ''].filter(Boolean).join(' · '));

function toggle(id: string) { const next = new Set(selected.value); if (!next.delete(id)) next.add(id); selected.value = next; }
function selectShown() { const next = new Set(selected.value); for (const candidate of shown.value) allShown.value ? next.delete(candidate.id) : next.add(candidate.id); selected.value = next; }
const editRoute = (id: string) => ({ name: 'short-editor', params: { recordingId: props.recordingId, shortId: id }, query: returnTo.value ? { returnTo: returnTo.value } : {} });
const rows = computed<ShortExportRow[]>(() => chosen.value.map(candidate => {
  const short = studio.previews.value.get(candidate.id), info = short?.short, first = short?.timeline?.tracks[0]?.items[0];
  return { id: candidate.id, title: info?.title ?? candidate.title, durationMs: short?.timeline ? timelineDuration(short.timeline) : candidate.durationMs,
    caption: info?.caption ?? candidate.caption, hashtags: info?.hashtags ?? candidate.hashtags.map(tag => tag.replace(/^#/, '')),
    posterMs: (first?.inMs ?? candidate.ranges[0]?.startMs ?? 0) + 1500, position: first ? framedPositionX(first, '9:16', 16 / 9, 1500) : .5 };
}));
function startExport(folder: ShortsFolder | null) { void exporter.start(chosen.value, folder); }
async function chooseLogo(file: File) {
  uploadingLogo.value = true;
  try { const asset = await clipsApi.upload(file, { durationMs: 0, width: 0, height: 0 }); studio.setStyle({ logo: true, logoAsset: { id: asset.id, width: asset.width, height: asset.height } }); }
  catch (cause) { toast.error((cause as Error).message); } finally { uploadingLogo.value = false; }
}
onBeforeRouteLeave(async () => !exporter.running.value || await confirmAction({ title: 'Stop exporting shorts?', description: 'Shorts already rendering keep going and are saved. The rest are not exported.', confirmLabel: 'Leave', cancelLabel: 'Stay', tone: 'danger' }));
</script>

<template>
  <main class="clips-app shorts-studio" data-testid="shorts-studio">
    <WorkspaceHeader>
      <div class="clips-header-location">
        <RouterLink :to="returnTo ?? '/recordings'" class="clip-icon-button" :aria-label="returnTo ? 'Back to Media' : 'Back to recordings'"><ArrowLeft :size="16" /></RouterLink>
        <span class="shorts-recording"><strong :title="studio.recording.value?.name">{{ studio.recording.value?.name ?? 'Shorts' }}</strong><small v-if="meta">{{ meta }}</small></span>
      </div>
      <ShortsModeSwitch :recording-id="recordingId" current="shorts" :return-to="returnTo" />
      <div class="clips-header-actions">
        <span v-if="studio.drafts.value.size" class="shorts-saved" role="status"><SkeletonIndicator v-if="studio.pendingSaves.value" /><Check v-else :size="14" />{{ studio.pendingSaves.value ? 'Saving' : 'Saved' }}</span>
        <button class="clip-button clip-button-primary" data-testid="shorts-export" :disabled="!chosen.length" @click="exportOpen = true"><Download :size="14" />{{ chosen.length ? `Export ${chosen.length}` : 'Export' }}</button>
      </div>
    </WorkspaceHeader>
    <div v-if="studio.error.value" class="clips-empty"><Film :size="30" /><h2>Shorts unavailable</h2><p>{{ studio.error.value }}</p><div class="clips-empty-actions"><button class="clip-button" @click="studio.load()">Try again</button><RouterLink to="/recordings" class="clip-button">Recording library</RouterLink></div></div>
    <template v-else>
      <ShortsStyleBar :value="studio.style.value" :uploading="uploadingLogo" @set="studio.setStyle" @logo="chooseLogo" />
      <section class="shorts-main" aria-labelledby="shorts-heading">
        <div v-if="!studio.loading.value && !studio.transcribed.value" class="shorts-waiting">
          <h1 id="shorts-heading">Shorts start with what was said</h1>
          <EditorTranscriptStatus :status="studio.status.value" :disabled="false" :requesting="studio.requesting.value" @transcribe="studio.transcribe" />
        </div>
        <template v-else>
          <div class="shorts-head">
            <h1 id="shorts-heading">Moments</h1><span class="shorts-count">{{ studio.candidates.value.length }}</span>
            <InfoTip label="About moments" text="Found by AI in the transcript. Songs, announcements and the offering are left out." />
            <div class="shorts-kinds" role="group" aria-label="Show">
              <button v-for="option in [['all', 'All'], ['moment', 'Moments'], ['cut', 'Cuts']] as const" :key="option[0]" type="button" :aria-pressed="kind === option[0]" @click="kind = option[0]">{{ option[1] }}</button>
            </div>
            <button type="button" class="clip-button clip-button-quiet" :disabled="!shown.length" @click="selectShown">{{ allShown ? 'Clear' : 'Select all' }}</button>
          </div>
          <Notice v-if="studio.analysis.value?.notice" class="shorts-notice" :message="studio.analysis.value.notice" />
          <div class="shorts-grid">
            <template v-if="studio.loading.value || (studio.finding.value && !studio.candidates.value.length)">
              <div v-for="index in 4" :key="index" class="short-card short-card-loading" aria-hidden="true"><span class="short-thumb" /></div>
            </template>
            <ShortCard v-for="candidate in shown" v-else :key="candidate.id" :candidate="candidate" :short="studio.previews.value.get(candidate.id) ?? { name: candidate.title, inMs: 0, outMs: 1, format: '9:16', fit: 'cover', positionX: .5, positionY: .5 }" :recording-id="recordingId" :selected="selected.has(candidate.id)" :trimmed="studio.trimmed(candidate)" :to="editRoute(candidate.id)" @toggle="toggle(candidate.id)" />
            <ShortsFindMore v-if="!studio.loading.value" :finding="studio.finding.value" :disabled="!studio.transcribed.value" @find="studio.find" />
          </div>
        </template>
      </section>
    </template>
    <ShortsExportDialog v-model:open="exportOpen" :recording-id="recordingId" :shorts="rows" :exporter="exporter" @start="startExport" />
  </main>
</template>
