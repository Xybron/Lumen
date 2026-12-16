<script setup lang="ts">
import { computed } from 'vue';
import { ArrowRight, AudioLines, Send, X } from 'lucide-vue-next';
import type { CueSelection, ListeningSuggestion, ScriptureSelection } from '../../../../shared/worship';

const props = defineProps<{
  active: boolean;
  compact?: boolean;
  transcript: string;
  items: ListeningSuggestion[];
  prepared?: CueSelection | null;
  live?: CueSelection | null;
  liveBlanked?: boolean;
  canOperate: boolean;
  sending: boolean;
  versionId?: string;
}>();

const emit = defineEmits<{
  prepare: [selection: ScriptureSelection];
  send: [selection: ScriptureSelection];
  dismiss: [];
}>();

function sameScripture(a: CueSelection | null | undefined, b: CueSelection): boolean {
  if (a?.kind !== 'scripture' || b.kind !== 'scripture') return false;
  return a.versionId === b.versionId
    && a.book === b.book
    && a.chapter === b.chapter
    && a.verse === b.verse
    && (a.endVerse ?? a.verse) === (b.endVerse ?? b.verse);
}

function isPrepared(item: ListeningSuggestion): boolean {
  return sameScripture(props.prepared, item.cue.selection);
}

function isLive(item: ListeningSuggestion): boolean {
  return !props.liveBlanked && sameScripture(props.live, item.cue.selection);
}

function canSendItem(item: ListeningSuggestion): boolean {
  return props.canOperate
    && !props.sending
    && item.cue.selection.kind === 'scripture'
    && (!props.versionId || item.cue.selection.versionId === props.versionId);
}

function onCardClick(item: ListeningSuggestion, event: MouseEvent) {
  if (event.detail > 1) return;
  if (item.cue.selection.kind === 'scripture') emit('prepare', item.cue.selection);
}

function onCardDblClick(item: ListeningSuggestion) {
  if (!canSendItem(item)) return;
  if (item.cue.selection.kind === 'scripture') emit('send', item.cue.selection);
}

function onSendClick(item: ListeningSuggestion) {
  if (!canSendItem(item)) return;
  if (item.cue.selection.kind === 'scripture') emit('send', item.cue.selection);
}

const heardSnippet = computed(() => {
  const clean = props.transcript.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= 130) return clean;
  const tail = clean.slice(-126).replace(/^\S*\s+/, '').trimStart();
  return `…${tail || clean.slice(-120).trimStart()}`;
});

const headingLabel = computed(() => {
  if (!props.items.length) return 'Listening for scripture';
  return props.items.length === 1 ? 'Closest match' : `Closest matches · Top ${props.items.length}`;
});
</script>

<template>
  <section
    v-if="active || items.length"
    class="w-live-matches"
    :class="{ 'is-compact': compact, 'has-items': items.length > 0 }"
    data-testid="live-scripture-matches"
    aria-label="Closest live scripture matches"
  >
    <header class="w-live-matches-head">
      <div class="w-live-matches-title">
        <span class="w-live-matches-dot" :class="{ idle: !active }" aria-hidden="true" />
        <AudioLines v-if="!active" :size="13" />
        <h3>{{ headingLabel }}</h3>
      </div>
      <button
        v-if="items.length"
        type="button"
        class="w-live-matches-dismiss"
        aria-label="Dismiss live scripture matches"
        title="Dismiss live matches"
        @click="emit('dismiss')"
      >
        <X :size="13" />
      </button>
    </header>

    <p v-if="heardSnippet && !compact" class="w-live-matches-heard" :title="transcript">
      <span>Heard</span>{{ heardSnippet }}
    </p>
    <p v-else-if="active && !items.length" class="w-live-matches-idle">
      Listening for references, quotes, paraphrases, and cross-version passages…
    </p>

    <div v-if="items.length" class="w-live-matches-list" role="list">
      <div
        v-for="(item, index) in items"
        :key="`${item.cue.reference}-${index}`"
        class="w-live-match-card"
        :class="{
          'is-top': index === 0,
          selected: isPrepared(item),
          'is-live': isLive(item),
        }"
        data-testid="live-scripture-match"
        :data-match-kind="item.kind"
        role="listitem"
      >
        <button
          type="button"
          class="w-live-match-main"
          data-channel-prepare
          title="Click to prepare · Double-click to send live"
          @click="onCardClick(item, $event)"
          @dblclick.prevent.stop="onCardDblClick(item)"
        >
          <span class="w-live-match-rank" aria-hidden="true">{{ index + 1 }}</span>
          <span class="w-live-match-body">
            <span class="w-live-match-meta">
              <b>{{ item.cue.title }}</b>
              <small v-if="item.cue.selection.kind === 'scripture'" class="w-live-match-ver">{{ item.cue.selection.versionId }}</small>
              <span class="w-live-match-tag" :data-kind="item.kind">{{ item.label }}</span>
              <span v-if="isLive(item)" class="w-live-match-state is-live">Live</span>
              <span v-else-if="isPrepared(item)" class="w-live-match-state">Prepared</span>
            </span>
            <span class="w-live-match-text">{{ item.cue.text }}</span>
            <span v-if="!compact && item.matchedSnippet && item.kind !== 'reference'" class="w-live-match-cue">
              “{{ item.matchedSnippet }}”
            </span>
          </span>
          <span class="w-live-match-prepare-hint" aria-hidden="true">
            <ArrowRight :size="13" />
          </span>
        </button>

        <button
          type="button"
          class="w-live-match-send"
          :disabled="!canSendItem(item)"
          :aria-label="`Send ${item.cue.title} live`"
          :title="canSendItem(item) ? `Send ${item.cue.title} live to channel` : 'Take control of this channel to send live'"
          @click.stop="onSendClick(item)"
        >
          <Send :size="12" />
          <span>Send</span>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.w-live-matches {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--border-hair, #ffffff12);
  background: color-mix(in srgb, var(--surface-2, #1f2126) 72%, transparent);
  margin-bottom: 10px;
  min-width: 0;
}

.w-live-matches.is-compact {
  padding: 10px;
  gap: 6px;
  margin-bottom: 2px;
  flex-shrink: 0;
}

.w-live-matches-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  flex-shrink: 0;
}

.w-live-matches-title {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.w-live-matches-title h3 {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.w-live-matches-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #82d6af;
  box-shadow: 0 0 0 3px #82d6af22;
  flex-shrink: 0;
}

.w-live-matches-dot.idle {
  background: var(--text-muted);
  box-shadow: none;
}

.w-live-matches-dismiss {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  flex-shrink: 0;
}

.w-live-matches-dismiss:hover {
  background: #ffffff0c;
  color: var(--text-primary);
}

.w-live-matches-heard,
.w-live-matches-idle {
  margin: 0;
  font-size: 11px;
  line-height: 1.45;
  color: var(--text-muted);
  flex-shrink: 0;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow-wrap: anywhere;
}

.w-live-matches.is-compact .w-live-matches-heard {
  -webkit-line-clamp: 1;
}

.w-live-matches-heard span {
  display: inline-block;
  margin-right: 6px;
  font-size: 9px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #82d6af;
}

.w-live-matches-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.w-live-match-card {
  display: flex;
  align-items: stretch;
  gap: 6px;
  border: 1px solid var(--border-hair, #ffffff12);
  border-radius: 8px;
  background: color-mix(in srgb, var(--surface-1, #18191c) 88%, transparent);
  transition: border-color 140ms ease, background-color 140ms ease;
  min-width: 0;
}

.w-live-match-card.is-top {
  border-color: color-mix(in srgb, var(--accent, #ddfb73) 34%, var(--border-hair, #ffffff12));
  background: color-mix(in srgb, var(--accent, #ddfb73) 5%, var(--surface-1, #18191c));
}

.w-live-match-card:hover {
  border-color: var(--border-glow, #ffffff28);
  background: #ffffff07;
}

.w-live-match-card.selected {
  border-color: color-mix(in srgb, var(--accent, #ddfb73) 55%, transparent);
  background: color-mix(in srgb, var(--accent, #ddfb73) 9%, var(--surface-1, #18191c));
}

.w-live-match-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 9px 6px 9px 10px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.w-live-matches.is-compact .w-live-match-main {
  padding: 7px 4px 7px 8px;
  gap: 7px;
}

.w-live-match-rank {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  margin-top: 1px;
  border-radius: 6px;
  background: #ffffff0a;
  color: var(--text-muted);
  font-size: 10px;
  font-weight: 700;
  flex-shrink: 0;
}

.w-live-match-card.is-top .w-live-match-rank {
  background: color-mix(in srgb, var(--accent, #ddfb73) 18%, transparent);
  color: var(--accent, #ddfb73);
}

.w-live-match-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.w-live-match-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.w-live-match-meta b {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  letter-spacing: -0.01em;
}

.w-live-match-ver {
  font-size: 9px;
  padding: 1px 5px;
  border-radius: 4px;
  background: #ffffff0a;
  color: var(--text-muted);
  font-weight: 500;
}

.w-live-match-tag {
  font-size: 9px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 999px;
  background: #ffffff0c;
  color: var(--text-muted);
  white-space: nowrap;
}

.w-live-match-tag[data-kind='reference'] {
  background: #82d6af1c;
  color: #8ce0b8;
}

.w-live-match-tag[data-kind='quote'] {
  background: color-mix(in srgb, var(--accent, #ddfb73) 14%, transparent);
  color: var(--accent, #ddfb73);
}

.w-live-match-tag[data-kind='cross-version'] {
  background: #6da8ff1e;
  color: #96c0ff;
}

.w-live-match-tag[data-kind='paraphrase'] {
  background: #e3ba661c;
  color: #ebd08c;
}

.w-live-match-tag[data-kind='context'] {
  background: #5bd6e51c;
  color: #8ee5f0;
}

.w-live-match-state {
  font-size: 9px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--accent, #ddfb73) 16%, transparent);
  color: var(--accent, #ddfb73);
}

.w-live-match-state.is-live {
  background: #f06a6a22;
  color: #ff9c9c;
}

.w-live-match-text {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-primary);
  opacity: 0.85;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.w-live-matches.is-compact .w-live-match-text {
  -webkit-line-clamp: 1;
  font-size: 11px;
}

.w-live-match-cue {
  font-size: 10px;
  line-height: 1.35;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.w-live-match-prepare-hint {
  display: flex;
  align-items: center;
  align-self: center;
  color: var(--text-muted);
  opacity: 0;
  transition: opacity 120ms ease, color 120ms ease;
  flex-shrink: 0;
}

.w-live-match-card:hover .w-live-match-prepare-hint {
  opacity: 0.7;
  color: var(--text-muted);
}

.w-live-match-send {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  align-self: center;
  margin-right: 8px;
  padding: 6px 9px;
  border-radius: 7px;
  border: 1px solid var(--border-hair, #ffffff18);
  background: #ffffff07;
  color: var(--text-primary);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.w-live-matches.is-compact .w-live-match-send {
  padding: 5px 8px;
  font-size: 10px;
}

.w-live-match-send:hover:not(:disabled) {
  background: var(--accent, #ddfb73);
  border-color: var(--accent, #ddfb73);
  color: #161a10;
}

.w-live-match-send:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.w-live-match-main:focus-visible,
.w-live-match-send:focus-visible,
.w-live-matches-dismiss:focus-visible {
  outline: 2px solid var(--accent, #ddfb73);
  outline-offset: 2px;
}

@media (max-width: 520px) {
  .w-live-match-send span {
    display: none;
  }
  .w-live-match-send {
    padding: 6px;
  }
}
</style>
