<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, Copy, X } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/notice';
import InfoTip from './InfoTip.vue';
import ShortPoster from './ShortPoster.vue';
import { chooseShortsFolder, supportsShortsFolder } from '@/lib/shorts-folder';
import { mediaDuration } from '@/lib/media-library';
import { postText } from '@/lib/short-edits';
import type { useShortsExport } from '@/composables/useShortsExport';

export interface ShortExportRow { id: string; title: string; durationMs: number; caption: string; hashtags: string[]; posterMs: number; position: number }
const props = defineProps<{ open: boolean; recordingId: string; shorts: ShortExportRow[]; exporter: ReturnType<typeof useShortsExport> }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; start: [folder: Awaited<ReturnType<typeof chooseShortsFolder>>] }>();
const copied = ref(''), error = ref(''), primary = ref<HTMLButtonElement | null>(null);
// Opening on the main action keeps the ⓘ tip closed until it is wanted.
function opening(event: Event) { event.preventDefault(); (primary.value ?? event.target as HTMLElement | null)?.focus(); }
const percent = computed(() => `${Math.round(props.exporter.progress.value * 100)}%`);
const heading = computed(() => props.shorts.length === 1 ? 'Export 1 short' : `Export ${props.shorts.length} shorts`);
async function copy(row: ShortExportRow) {
  try { await navigator.clipboard.writeText(postText(row)); copied.value = row.id; setTimeout(() => { if (copied.value === row.id) copied.value = ''; }, 1600); }
  catch { error.value = 'Copying was blocked. Select the text and copy it instead.'; }
}
// The folder picker must open straight from this click.
async function start() {
  error.value = '';
  if (!supportsShortsFolder()) { emit('start', null); return; }
  try { const folder = await chooseShortsFolder(); if (folder) emit('start', folder); }
  catch (cause) { error.value = (cause as Error).message; }
}
function close() { emit('update:open', false); if (props.exporter.done.value) props.exporter.reset(); }
</script>

<template>
  <Dialog :open="open" @update:open="value => { if (!value) close(); }">
    <DialogContent class="shorts-export" :show-close-button="false" @open-auto-focus="opening">
      <header class="shorts-export-head">
        <DialogTitle>{{ heading }}</DialogTitle>
        <InfoTip label="About export" text="Each short is saved as a 1080 × 1920 video with its captions and titles, and its post text beside it in a text file, ready for TikTok, Reels or YouTube." />
        <button type="button" class="clip-icon-button" aria-label="Close" @click="close"><X :size="15" /></button>
      </header>
      <ul class="shorts-export-list">
        <li v-for="row in shorts" :key="row.id">
          <span class="shorts-export-thumb"><ShortPoster :recording-id="recordingId" :at-ms="row.posterMs" :position="row.position" /></span>
          <div>
            <p class="shorts-export-title"><strong>{{ row.title }}</strong><span>{{ mediaDuration(row.durationMs) }}</span></p>
            <div class="shorts-export-post">
              <p>{{ row.caption }} <span>{{ row.hashtags.map(tag => `#${tag}`).join(' ') }}</span></p>
              <button type="button" class="clip-button" :aria-label="`Copy post text for ${row.title}`" @click="copy(row)"><Check v-if="copied === row.id" :size="12" /><Copy v-else :size="12" />{{ copied === row.id ? 'Copied' : 'Copy' }}</button>
            </div>
          </div>
        </li>
      </ul>
      <Notice v-if="error || exporter.problems.value.length" class="shorts-export-error" :message="error || exporter.problems.value[0]!" />
      <footer class="shorts-export-foot">
        <template v-if="exporter.done.value">
          <span class="shorts-export-done"><Check :size="14" />{{ exporter.problems.value.length ? `${shorts.length - exporter.problems.value.length} of ${shorts.length} saved` : 'Saved' }}{{ exporter.folder.value ? ` to ${exporter.folder.value}` : '' }}</span>
          <button type="button" class="clip-button clip-button-primary" @click="close">Done</button>
        </template>
        <template v-else-if="exporter.running.value">
          <span class="shorts-progress" role="progressbar" aria-label="Export progress" :aria-valuenow="Math.round(exporter.progress.value * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: percent }" /></span>
          <span class="shorts-export-status">{{ exporter.waitingLive.value ? 'Waiting for live to end' : `Exporting · ${percent}` }}</span>
          <button type="button" class="clip-button" @click="exporter.stop()">Stop</button>
        </template>
        <template v-else>
          <span class="shorts-export-format">1080 × 1920 · MP4</span>
          <button type="button" class="clip-button" @click="close">Cancel</button>
          <button ref="primary" type="button" class="clip-button clip-button-primary" data-testid="shorts-export-start" :disabled="!shorts.length" @click="start">{{ shorts.length === 1 ? 'Export' : `Export ${shorts.length}` }}</button>
        </template>
      </footer>
    </DialogContent>
  </Dialog>
</template>
