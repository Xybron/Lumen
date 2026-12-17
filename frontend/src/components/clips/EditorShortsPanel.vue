<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { Pause, Play, Sparkles, Wand2 } from 'lucide-vue-next';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import type { ClipFormat, ClipShortCandidate, ClipShortsAnalysis, ClipTranscriptStatus } from '../../../../shared/clips';
import { CAPTION_PRESETS } from '@/lib/clip-captions';
import { SHORT_KIND_LABEL, shortDuration, type ShortCreateOptions } from '@/lib/clip-shorts';
import { formatClipTime } from '@/lib/clip-timeline';
import EditorTranscriptStatus from './EditorTranscriptStatus.vue';

const props = defineProps<{ mediaUrl: string; status: ClipTranscriptStatus | null | undefined; analysis: ClipShortsAnalysis | null; analysing: boolean; requesting: boolean; disabled: boolean; building: { id: string; label: string; progress: number } | null }>();
const emit = defineEmits<{ transcribe: [retry: boolean]; analyse: [focus: string]; create: [candidates: ClipShortCandidate[], options: ShortCreateOptions]; cancel: [] }>();
const focus = ref(''), selected = ref(new Set<string>());
const options = reactive<ShortCreateOptions>({ format: '9:16', captions: 'pop', hook: true, framing: true });
const ready = computed(() => props.status?.status === 'complete');
const candidates = computed(() => [...(props.analysis?.candidates ?? [])].sort((a, b) => b.score - a.score));
const chosen = computed(() => candidates.value.filter(candidate => selected.value.has(candidate.id)));
function toggle(id: string) { const next = new Set(selected.value); if (next.has(id)) next.delete(id); else next.add(id); selected.value = next; }
watch(() => props.analysis?.createdAt, () => { selected.value = new Set(); stop(); });

// One shared player previews a suggestion's passages back to back.
const player = ref<HTMLVideoElement | null>(null), previewing = ref<string | null>(null);
let range = 0, frame = 0;
function stop() { cancelAnimationFrame(frame); player.value?.pause(); previewing.value = null; }
async function preview(candidate: ClipShortCandidate) {
  if (previewing.value === candidate.id) { stop(); return; }
  stop(); previewing.value = candidate.id; range = 0;
  const video = player.value; if (!video) return;
  if (video.src !== new URL(props.mediaUrl, location.href).href) video.src = props.mediaUrl;
  video.muted = false; video.currentTime = candidate.ranges[0]!.startMs / 1000;
  await video.play().catch(() => { video.muted = true; return video.play().catch(() => stop()); });
  const follow = () => {
    if (previewing.value !== candidate.id) return;
    const current = candidate.ranges[range]!;
    if (video.currentTime * 1000 >= current.endMs) {
      range++;
      if (range >= candidate.ranges.length) { stop(); return; }
      video.currentTime = candidate.ranges[range]!.startMs / 1000;
    }
    frame = requestAnimationFrame(follow);
  };
  frame = requestAnimationFrame(follow);
}
onBeforeUnmount(stop);
</script>

<template>
  <div class="nle-bin-scroll nle-shorts-panel">
    <section class="nle-ai-card">
      <h3><Sparkles :size="15" />Shorts from this sermon</h3>
      <p>Find profound moments, teaching cuts and summaries, then turn them into captioned portrait videos that keep the preacher centred.</p>
      <EditorTranscriptStatus :status="status" :disabled="disabled" :requesting="requesting" @transcribe="emit('transcribe', $event)" />
      <template v-if="ready">
        <label class="clip-field"><span>Focus (optional)</span><input v-model="focus" maxlength="200" placeholder="e.g. faith in hard seasons, the altar call" aria-label="What to look for" @keydown.enter="emit('analyse', focus)" /></label>
        <button class="clip-button clip-button-primary nle-wide-button" :disabled="disabled || analysing" data-testid="find-shorts" @click="emit('analyse', focus)"><SkeletonIndicator v-if="analysing" /><Wand2 v-else :size="13" />{{ analysing ? 'Finding moments…' : analysis ? 'Find again' : 'Find moments' }}</button>
      </template>
    </section>
    <template v-if="analysis">
      <p v-if="analysis.notice" class="nle-inline-notice">{{ analysis.notice }}</p>
      <section class="nle-panel-section">
        <h3>Short settings</h3>
        <div class="nle-segmented" role="group" aria-label="Short format"><button v-for="value in (['9:16', '1:1', '16:9'] as ClipFormat[])" :key="value" :aria-pressed="options.format === value" @click="options.format = value">{{ value }}</button></div>
        <label class="clip-field"><span>Captions</span><select v-model="options.captions" aria-label="Caption style for new shorts"><option :value="null">No captions</option><option v-for="preset in CAPTION_PRESETS" :key="preset.id" :value="preset.id">{{ preset.label }}</option></select></label>
        <div class="nle-toggle-row"><button class="clip-button clip-button-quiet" :aria-pressed="options.framing" @click="options.framing = !options.framing">Keep speaker centred</button><button class="clip-button clip-button-quiet" :aria-pressed="options.hook" @click="options.hook = !options.hook">Hook title</button></div>
      </section>
      <video ref="player" class="nle-short-player" :class="{ visible: previewing }" playsinline preload="none" aria-label="Short preview" @error="stop" />
      <ol class="nle-short-list" aria-label="Suggested shorts">
        <li v-for="candidate in candidates" :key="candidate.id" class="nle-short-card" :class="{ selected: selected.has(candidate.id), previewing: previewing === candidate.id }" :data-kind="candidate.kind">
          <header>
            <label class="nle-check"><input type="checkbox" :checked="selected.has(candidate.id)" :aria-label="`Select ${candidate.title}`" @change="toggle(candidate.id)" /></label>
            <span class="nle-kind-badge">{{ SHORT_KIND_LABEL[candidate.kind] }}</span>
            <span class="nle-score" :title="candidate.reason">{{ candidate.score }}</span>
            <span class="clips-subtle">{{ formatClipTime(shortDuration(candidate)).slice(3) }}{{ candidate.ranges.length > 1 ? ` · ${candidate.ranges.length} parts` : '' }}</span>
          </header>
          <strong>{{ candidate.title }}</strong>
          <p class="nle-short-hook">“{{ candidate.hook }}”</p>
          <p class="nle-short-excerpt">{{ candidate.excerpt }}</p>
          <p v-if="candidate.hashtags.length" class="clips-subtle">{{ candidate.hashtags.map(tag => `#${tag.replace(/^#/, '')}`).join(' ') }}</p>
          <div v-if="building?.id === candidate.id" class="nle-progress" role="progressbar" :aria-label="building.label" :aria-valuenow="Math.round(building.progress * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${Math.max(3, building.progress * 100)}%` }" /></div>
          <footer>
            <button class="clip-button clip-button-quiet" :aria-label="previewing === candidate.id ? 'Stop preview' : `Preview ${candidate.title}`" @click="preview(candidate)"><Pause v-if="previewing === candidate.id" :size="12" /><Play v-else :size="12" />{{ previewing === candidate.id ? 'Stop' : 'Preview' }}</button>
            <span v-if="building?.id === candidate.id" class="clips-subtle">{{ building.label }}</span>
            <button class="clip-button clip-button-primary" :disabled="disabled || !!building" :data-testid="`create-short-${candidate.id}`" @click="stop(); emit('create', [candidate], { ...options })"><Sparkles :size="12" />Create short</button>
          </footer>
        </li>
      </ol>
      <p v-if="!candidates.length" class="nle-empty-note">No strong moments were found. Try a focus, or a longer recording.</p>
    </template>
    <div v-if="chosen.length || building" class="nle-bin-footer nle-shorts-footer">
      <button v-if="building" class="clip-button" @click="emit('cancel')">Cancel</button>
      <button v-else class="clip-button clip-button-primary" :disabled="disabled" @click="stop(); emit('create', chosen, { ...options })"><Sparkles :size="12" />Create {{ chosen.length }} {{ chosen.length === 1 ? 'short' : 'shorts' }}</button>
      <small>Each short is saved as its own editable draft.</small>
    </div>
  </div>
</template>
