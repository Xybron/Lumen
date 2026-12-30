<script setup lang="ts">
import { computed } from 'vue';
import { BookOpen, Send, X } from 'lucide-vue-next';
import { canSendMatch, heardTail, isLiveMatch, isPreparedMatch } from '@/lib/worship/scripture-matches';
import type { CueSelection, ListeningSuggestion, ScriptureSelection } from '../../../../shared/worship';

// Listening goes on while the operator types or looks through pinned passages.
// This keeps what it hears in sight: two lines that never change height, so the
// results below them stay where they are.
const props = defineProps<{
  active: boolean;
  transcript: string;
  /** A book or chapter heard without a verse, such as “Romans 8”. */
  chapter?: string;
  items: ListeningSuggestion[];
  prepared?: CueSelection | null;
  live?: CueSelection | null;
  liveBlanked?: boolean;
  canOperate: boolean;
  sending: boolean;
  versionId?: string;
}>();
const emit = defineEmits<{ prepare: [selection: ScriptureSelection]; send: [selection: ScriptureSelection]; open: [chapter: string]; dismiss: [] }>();

const heard = computed(() => heardTail(props.transcript, 150));
function prepare(item: ListeningSuggestion, event: MouseEvent) {
  if (event.detail <= 1 && item.cue.selection.kind === 'scripture') emit('prepare', item.cue.selection);
}
function send(item: ListeningSuggestion) {
  if (canSendMatch(props, item) && item.cue.selection.kind === 'scripture') emit('send', item.cue.selection);
}
</script>

<template>
  <section class="listening-strip" aria-label="Heard while you search" data-testid="listening-strip">
    <div class="listening-strip-heard">
      <span class="listening-strip-dot" :class="{ idle: !active }" aria-hidden="true" />
      <p :title="transcript || undefined"><bdi dir="ltr">{{ heard || (active ? 'Listening…' : 'Listening is off') }}</bdi></p>
      <button v-if="items.length" type="button" class="listening-strip-dismiss" aria-label="Dismiss live scripture matches" title="Dismiss these suggestions" @click="emit('dismiss')"><X :size="13" /></button>
    </div>
    <div class="listening-strip-matches">
      <span v-for="item in items" :key="item.cue.reference" class="listening-strip-match" :class="{ 'is-prepared': isPreparedMatch(props, item), 'is-live': isLiveMatch(props, item) }" data-testid="live-scripture-match">
        <button type="button" data-channel-prepare :title="`${item.cue.text}\n\nClick to prepare · Double-click to send live`" @click="prepare(item, $event)" @dblclick.prevent.stop="send(item)">{{ item.cue.title }}</button>
        <button type="button" class="listening-strip-send" :disabled="!canSendMatch(props, item)" :aria-label="`Send ${item.cue.title} live`" :title="`Send ${item.cue.title} live`" @click="send(item)"><Send :size="12" /></button>
      </span>
      <button v-if="chapter" type="button" class="listening-strip-open" :title="`Search for ${chapter} instead`" @click="emit('open', chapter)"><BookOpen :size="12" />Open {{ chapter }}</button>
      <span v-if="!items.length && !chapter" class="listening-strip-hint">Suggestions appear here while you type.</span>
    </div>
  </section>
</template>

<style scoped>
.listening-strip { display: grid; grid-template-rows: 20px 28px; gap: 6px; flex-shrink: 0; min-width: 0; padding: 8px 10px; border: 1px solid var(--border-hair); border-radius: var(--radius-control); background: var(--surface-2); }
.listening-strip-heard { display: flex; align-items: center; gap: 9px; min-width: 0; }
.listening-strip-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: #82d6af; box-shadow: 0 0 0 3px #82d6af22; }
.listening-strip-dot.idle { background: var(--text-subtle); box-shadow: none; }
/* Cut at the start, not the end: the newest words are the ones that matter. */
.listening-strip-heard p { flex: 1; min-width: 0; margin: 0; overflow: hidden; direction: rtl; text-align: left; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; line-height: 20px; color: var(--text-muted); }
.listening-strip-dismiss { display: grid; place-items: center; flex: none; width: 20px; height: 20px; border-radius: 5px; color: var(--text-muted); }
.listening-strip-dismiss:hover { background: var(--bg-hover); color: var(--text-primary); }
.listening-strip-matches { display: flex; align-items: stretch; gap: 6px; min-width: 0; overflow: hidden; }
.listening-strip-match { display: flex; flex: 0 1 auto; min-width: 0; border: 1px solid var(--border-hair); border-radius: 6px; background: var(--surface-1); overflow: hidden; }
.listening-strip-match:hover { border-color: var(--border-glow); }
.listening-strip-match > button:first-child { min-width: 0; padding: 0 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 500; color: var(--text-primary); }
.listening-strip-match.is-prepared { border-color: var(--selection-border); background: var(--selection-fill); }
.listening-strip-match.is-prepared > button:first-child { color: var(--accent); }
.listening-strip-match.is-live { border-color: var(--status-live-border); background: var(--status-live-fill); }
.listening-strip-match.is-live > button:first-child { color: var(--status-live); }
.listening-strip-send { display: grid; place-items: center; flex: none; width: 28px; border-left: 1px solid var(--border-hair); color: var(--text-muted); }
.listening-strip-send:hover:not(:disabled) { background: var(--accent); color: var(--accent-foreground); }
.listening-strip-open { display: inline-flex; align-items: center; gap: 6px; flex: 0 1 auto; min-width: 0; padding: 0 9px; border: 1px dashed var(--border-glow); border-radius: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--text-primary); }
.listening-strip-open:hover { background: var(--bg-hover); }
.listening-strip-open svg { flex: none; color: var(--text-muted); }
.listening-strip-hint { align-self: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--text-subtle); }
.listening-strip button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
@media (pointer: coarse) { .listening-strip { grid-template-rows: 20px 40px; } .listening-strip-send { width: 40px; } }
</style>
