<script setup lang="ts">
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { computed, nextTick, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, LockKeyhole, Monitor, Music2 } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ContentLayer from '@/components/live/ContentLayer.vue';
import TextCleanupField from './TextCleanupField.vue';
import { worshipRequest } from '@/lib/worship/api';
import { cleanSong, cleanSummary } from '@/lib/worship/song-cleanup';
import { cutSongLines, formatSongLyrics, joinSongLines, splitSongLyrics } from '@/lib/worship/song-paste';
import { useWorkspaceNavigationGuard, workspaceNavigating } from '@/composables/useWorkspaceDock';
import { useWorkspaceDraftCache } from '@/composables/useWorkspaceDraftCache';
import type { Item } from '@/types';
import type { Song, SongSection } from '../../../../shared/worship';
import { Notice } from '@/components/ui/notice';

type SongSplitMode = 'blank' | 'line';
const props = defineProps<{ song: Song | null; initialSections?: SongSection[]; draftKey?: string;
  /** Opens cleaned up. Names the parts that are live or prepared. */ clean?: string[] }>();
const open = defineModel<boolean>('open');
const emit = defineEmits<{ saved: [song: Song] }>();
const title = ref(''), author = ref(''), copyright = ref('');
const lyricsElement = ref<HTMLTextAreaElement | null>(null);
const lyrics = ref(''), splitMode = ref<SongSplitMode>('blank');
const sections = ref<SongSection[]>([]), index = ref(0);
const lastSplit = new Map<SongSplitMode, SongSection[]>();
// How the song is stored. Text that is back to it, by Undo or by hand, gets the same parts back.
let stored = { text: '', splits: new Map<SongSplitMode, SongSection[]>() };
const cleaned = ref<{ before: string; after: string; notice: string; title: { before: string; after: string } }>();
const busy = ref(false), error = ref('');
const names = ref(new Map<string, { heading: string; name: string }>());
interface SongDraft {
  title: string; author: string; copyright: string; lyrics: string; splitMode: SongSplitMode;
  sections: SongSection[]; index: number; sourceRevision?: number;
  names: [string, { heading: string; name: string }][]; lastSplit: [SongSplitMode, SongSection[]][];
}
const drafts = useWorkspaceDraftCache<SongDraft>('songs');
const draftCacheKey = computed(() => JSON.stringify([props.draftKey ?? '', props.song?.id ?? 'new']));
const sourceRevision = ref<number>();
let restoring = false;
const active = computed(() => sections.value[index.value]);
const attribution = computed(() => [author.value.trim(), copyright.value.trim()].filter(Boolean).join(' · '));

function sectionName(section: SongSection) {
  const edit = names.value.get(section.id);
  return edit && edit.heading === section.label ? edit.name : section.label;
}
const selectedName = computed({
  get: () => active.value ? sectionName(active.value) : '',
  set: name => {
    if (active.value) names.value.set(active.value.id, { heading: active.value.label, name });
  },
});
const previewItem = computed<Item | undefined>(() => {
  const section = active.value;
  if (!section?.text.trim()) return;
  return { id: `cue_${section.id}`, type: 'lyrics', durationMs: 0, body: section.text.trim(), subtitle: attribution.value };
});

/** Nothing of this is stored before Save song. */
function cleanUp() {
  const before = lyrics.value, name = title.value, result = cleanSong(splitSongLyrics(before, lastSplit.get('blank')), props.clean, name);
  if (!result) return;
  lastSplit.set('blank', result.verses);
  lyrics.value = formatSongLyrics(result.verses);
  title.value = result.title;
  cleaned.value = { before, after: lyrics.value, notice: cleanSummary(result), title: { before: name, after: result.title } };
}
/** Undo brings the title back with the words, unless it was changed by hand since. */
function undone(text: string) {
  if (text === cleaned.value?.before && title.value === cleaned.value.title.after) title.value = cleaned.value.title.before;
}

watch(open, async visible => {
  if (!visible) return;
  cleaned.value = undefined;
  const song = props.song, parts = (song?.sections ?? props.initialSections ?? []).map(section => ({ ...section }));
  // A song that was saved line by line opens as its verses, so Blank line can bring them back.
  const joined = song ? joinSongLines(parts) : undefined, verses = joined?.map(({ verse }) => verse) ?? parts;
  stored = { text: formatSongLyrics(verses), splits: new Map([['blank', verses]]) };
  if (joined) stored.splits.set('line', parts);
  const saved = drafts.take(draftCacheKey.value);
  if (saved) {
    restoring = true;
    title.value = saved.title; author.value = saved.author; copyright.value = saved.copyright;
    lyrics.value = saved.lyrics; splitMode.value = saved.splitMode; sections.value = saved.sections;
    index.value = saved.index; sourceRevision.value = saved.sourceRevision;
    names.value = new Map(saved.names); lastSplit.clear();
    for (const [mode, value] of saved.lastSplit) lastSplit.set(mode, value);
    error.value = '';
    await nextTick(); restoring = false;
    if (props.clean) cleanUp();
    return;
  }
  sourceRevision.value = song?.revision;
  title.value = song?.title ?? '';
  author.value = song?.author ?? '';
  copyright.value = song?.copyright ?? '';
  sections.value = parts;
  splitMode.value = joined ? 'line' : 'blank';
  names.value = new Map(joined?.flatMap(({ verse, lines }) => lines.filter(line => line.label !== verse.label)
    .map((line): [string, { heading: string; name: string }] => [line.id, { heading: verse.label, name: line.label }])));
  lastSplit.clear();
  for (const [mode, value] of stored.splits) lastSplit.set(mode, value);
  lyrics.value = stored.text;
  index.value = 0;
  error.value = '';
  if (props.clean) cleanUp();
}, { immediate: true });

watch([lyrics, splitMode], ([text, mode], [before]) => {
  if (!open.value || restoring) return;
  const previousId = active.value?.id;
  // Switching back to a split restores the names attached to its sections.
  const known = text === stored.text && text !== before ? stored.splits : lastSplit;
  const verses = splitSongLyrics(text, known.get('blank'));
  // Lines carry the name their verse was given in the preview, so it is there after saving as well.
  const named = verses.map(verse => ({ ...verse, label: sectionName(verse) }));
  const parsed = mode === 'line' ? cutSongLines(named, known.get('line') ?? lastSplit.get('line') ?? verses) : verses;
  lastSplit.set('blank', verses).set(mode, parsed);
  const retainedIndex = parsed.findIndex(section => section.id === previousId);
  sections.value = parsed;
  index.value = retainedIndex >= 0 ? retainedIndex : Math.max(0, Math.min(index.value, parsed.length - 1));
});

useWorkspaceNavigationGuard(() => {
  if (!open.value) return true;
  if (busy.value) return false;
  drafts.save(draftCacheKey.value, {
    title: title.value, author: author.value, copyright: copyright.value, lyrics: lyrics.value,
    splitMode: splitMode.value, sections: sections.value, index: index.value,
    sourceRevision: sourceRevision.value,
    names: [...names.value], lastSplit: [...lastSplit],
  });
  return true;
});
function setOpen(value: boolean) {
  if (busy.value) return;
  if (!value && !workspaceNavigating.value) drafts.clear(draftCacheKey.value);
  open.value = value;
}

const limitMessage = computed(() => {
  if (sections.value.length > 100) return 'A song can have up to 100 sections. Combine sections or choose Blank line.';
  const longSection = sections.value.findIndex(section => section.text.trim().length > 4000);
  if (longSection >= 0) return `Section ${longSection + 1} is too long. Split it into sections of up to 4,000 characters.`;
  const longName = sections.value.findIndex(section => sectionName(section).trim().length > 80);
  if (longName >= 0) return `Shorten the name of section ${longName + 1} to 80 characters or fewer.`;
  return '';
});
const canSave = computed(() => !busy.value && !!title.value.trim() && sections.value.length > 0 &&
  sections.value.every(section => section.text.trim()) && !limitMessage.value);

async function save() {
  if (!canSave.value) return;
  busy.value = true;
  error.value = '';
  try {
    const result = await worshipRequest<Song>('/songs', {
      method: 'POST',
      body: JSON.stringify({
        // Lumen up to 1.1.36 puts the names of a song's parts on screen unless the song says no.
        ...(props.song ? { id: props.song.id, revision: sourceRevision.value ?? props.song.revision } : { showSectionLabels: false }),
        title: title.value.trim(), author: author.value.trim(), copyright: copyright.value.trim(),
        sections: sections.value.map(section => ({ ...section, label: sectionName(section).trim(), text: section.text.trim() })),
      }),
    });
    drafts.clear(draftCacheKey.value);
    emit('saved', result);
    open.value = false;
  } catch (cause) {
    error.value = cause instanceof TypeError ? 'Could not reach the station. Your draft is still here. Try again.' :
      cause instanceof Error ? cause.message : 'Could not save this song. Try again.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogContent class="w-dialog song-dialog sm:max-w-4xl" :show-close-button="!busy">
      <DialogHeader>
        <div class="song-heading">
          <span class="song-glyph"><Music2 :size="20" aria-hidden="true" /></span>
          <div><span class="song-eyebrow">Lyrics / Song library</span><DialogTitle>{{ song ? 'Edit song' : 'Add a song' }}</DialogTitle></div>
        </div>
        <DialogDescription class="sr-only">Review each section in the projection preview before saving your song.</DialogDescription>
      </DialogHeader>

      <div class="w-song-form">
        <div class="song-grid">
          <div class="song-entry">
            <label>Song title<input v-model="title" required maxlength="160" placeholder="Song title" :disabled="busy" /></label>
            <TextCleanupField v-model="lyrics" kind="lyrics" label="Lyrics" :target="lyricsElement" :active="!!open" :scope-key="draftCacheKey" :title="title" :cleaned="cleaned" :disabled="busy" @undone="undone"><textarea ref="lyricsElement" v-model="lyrics" aria-label="Lyrics" rows="10" placeholder="Paste the whole song here…" :disabled="busy" /></TextCleanupField>
            <label class="song-split">New section at
              <select v-model="splitMode" aria-label="New section at" :disabled="busy"><option value="blank">Blank line</option><option value="line">Every line</option></select>
            </label>

            <details class="song-credits">
              <summary>Credits</summary>
              <label>Writer / artist<input v-model="author" maxlength="300" :disabled="busy" /></label>
              <label>Copyright / licence credit<input v-model="copyright" maxlength="1500" :disabled="busy" /></label>
            </details>
          </div>

          <section class="song-review" aria-label="Projection preview">
            <div class="song-headline"><span><Monitor :size="15" aria-hidden="true" />Projection preview</span><small>16:9</small></div>
            <div class="song-screen">
              <ContentLayer v-if="previewItem" :item="previewItem" />
              <div v-else class="song-empty"><EmptyStateIcon subject="lyrics" /><span>Your lyrics appear here</span></div>
            </div>
            <div class="song-navigation">
              <button type="button" class="w-icon" aria-label="Previous section" :disabled="index === 0" @click="index--"><ChevronLeft :size="16" /></button>
              <span aria-live="polite">{{ active ? `Section ${index + 1} of ${sections.length}` : '0 sections' }}</span>
              <button type="button" class="w-icon" aria-label="Next section" :disabled="index >= sections.length - 1" @click="index++"><ChevronRight :size="16" /></button>
            </div>
            <label><span>Section name <small aria-hidden="true">Optional</small></span>
              <input v-model="selectedName" aria-label="Section name" maxlength="80" placeholder="e.g. Chorus" :disabled="busy || !active" />
            </label>
          </section>
        </div>

        <Notice v-if="error || limitMessage" class="w-error" :message="error || limitMessage" />
        <footer class="song-footer">
          <span><LockKeyhole :size="13" aria-hidden="true" />Private preview</span>
          <button type="button" class="w-button primary" :disabled="!canSave" @click="save">{{ busy ? 'Saving…' : song ? 'Save song' : 'Add to library' }}</button>
        </footer>
      </div>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.song-heading,.song-headline,.song-headline span,.song-footer,.song-footer>span,.song-navigation{display:flex;align-items:center;gap:8px}
.song-heading{gap:12px;padding-right:24px}
.song-glyph{width:36px;height:36px;display:grid;place-items:center;border-radius:8px;color:var(--accent);background:var(--bg-hover)}
.song-eyebrow{display:block;margin-bottom:3px;text-transform:uppercase;letter-spacing:.08em;font-size:10px;font-weight:550;color:var(--text-muted)}
.song-grid{display:grid;grid-template-columns:minmax(0,.95fr) minmax(0,1.05fr);gap:22px;border-top:1px solid var(--border-hair);padding-top:18px}
.song-entry,.song-review{min-width:0;display:flex;flex-direction:column;gap:13px}
.song-entry textarea{resize:vertical;min-height:72px;line-height:var(--field-textarea-line-height)}
.song-entry .song-split{flex-direction:row;align-items:center;justify-content:space-between;gap:10px}
.song-split select{width:auto;max-width:62%}
.song-credits{color:var(--text-muted);font-size:11px}
.song-credits summary{cursor:pointer}
.song-credits label{margin-top:10px}
.song-review{align-self:start;position:sticky;top:0}
.song-headline{justify-content:space-between;font-size:12px;font-weight:550}
.song-headline small,.song-review label small,.song-navigation span,.song-footer>span{font-size:11px;color:var(--text-muted);font-weight:400}
.song-review label small{margin-left:4px}
.song-screen{position:relative;display:grid;place-items:center;aspect-ratio:16/9;background:#0a0a0c;border:1px solid var(--border-hair);border-radius:7px;overflow:hidden}
.song-empty{color:#a5abb2;font-size:12px}
.song-navigation{justify-content:center;gap:12px}
.song-navigation span{font-variant-numeric:tabular-nums}
.song-footer{border-top:1px solid var(--border-hair);padding-top:12px;justify-content:space-between}
@media(max-width:640px){
  .song-grid{grid-template-columns:minmax(0,1fr);gap:18px}
  .song-review{position:static;border-top:1px solid var(--border-hair);padding-top:14px}
  .song-entry textarea{max-height:26vh}
}
@media(pointer:coarse){
  .song-navigation .w-icon,.song-footer .w-button{min-height:44px}
  .song-navigation .w-icon{min-width:44px}
}
</style>
