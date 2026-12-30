<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ArrowRight, ChevronLeft, ChevronRight, ExternalLink, EyeOff, Pin } from 'lucide-vue-next';
import { ariaKeys, keys as keyLabel } from '@/lib/platform-keys';
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { LoadingSkeleton, Skeleton, SkeletonIndicator } from '@/components/ui/skeleton';
import { openProjection } from '@/lib/tauri';
import { useChannelProgram } from '@/composables/useChannelProgram';
import { useConfirmation } from '@/composables/useConfirmation';
import { useLiveArrowKeys } from '@/composables/useLiveArrowKeys';
import { downSendsPrepared } from '@/lib/worship/live-step';
import { useIdentityStore } from '@/stores/identity';
import { usePresenceStore } from '@/stores/presence';
import { useSharedListeningStore } from '@/stores/shared-listening';
import { useWorshipStore } from '@/stores/worship';
import type { Channel } from '@/types';
import type { CueSelection, ScriptureSelection, WorshipCommand } from '../../../../shared/worship';
import ChannelCuePreview from './ChannelCuePreview.vue';
import ChannelProgramPanel from './ChannelProgramPanel.vue';
import '@/styles/cue-panel.css';

// Prepared, Channel live and Program for one Scripture or Lyrics channel. Every
// row keeps its height whatever the text, so Send live, Previous and Next are
// always in the same place.
const props = defineProps<{ channel: Channel; canOperate: boolean; canPin: boolean; pinned: boolean }>();
const emit = defineEmits<{ send: []; prepare: [selection: CueSelection]; pin: [selection: ScriptureSelection]; command: [command: WorshipCommand] }>();
const store = useWorshipStore(), identity = useIdentityStore(), presence = usePresenceStore(), listening = useSharedListeningStore();
const { confirmAction } = useConfirmation();
const program = useChannelProgram(() => props.channel);
const unit = computed(() => props.channel.kind === 'scripture' ? 'verse' : 'part');
const state = computed(() => store.workspaces[props.channel.id]), draft = computed(() => store.drafts[props.channel.id]);
const sending = computed(() => !!store.saving[props.channel.id]), preparing = computed(() => !!store.preparing[props.channel.id]);
const live = computed(() => state.value?.live && !state.value.blanked ? state.value.live : null);
const canStep = computed(() => props.canOperate && !!state.value?.live && !sending.value);
// With Up and Down going live, the buttons say which key does what right now.
const arrowKeysLive = useLiveArrowKeys(), downSends = computed(() => arrowKeysLive.value && downSendsPrepared(state.value, draft.value));
const stepKeys = computed(() => arrowKeysLive.value ? { previous: 'up', next: 'down' } : { previous: 'left', next: 'right' });
const sendTitle = computed(() => preparing.value ? 'Preparing the selected content…'
  : `Show this ${unit.value} wherever the channel is used · ${keyLabel('mod+enter')}${listening.isLinked(props.channel.id) ? '. Sending by hand turns Auto publish off; listening goes on.' : ''}`);

const passage = computed(() => draft.value?.selection.kind === 'scripture' ? draft.value.selection : null);
const lastVerse = ref<number | ''>(1);
watch(passage, value => { if (value) lastVerse.value = value.endVerse ?? value.verse; }, { immediate: true });
const wanted = computed(() => passage.value && typeof lastVerse.value === 'number'
  ? Math.min(passage.value.verse + 11, Math.max(passage.value.verse, Math.round(lastVerse.value))) : null);
const rangeChanged = computed(() => !!passage.value && wanted.value !== null && wanted.value !== (passage.value.endVerse ?? passage.value.verse));
function prepareRange() {
  const start = passage.value;
  if (!start) return;
  if (rangeChanged.value) emit('prepare', { ...start, endVerse: wanted.value! });
  lastVerse.value = wanted.value ?? start.endVerse ?? start.verse;
}
/** Enter shows the longer passage first. Send live never sends verses nobody has seen in Prepared. */
function rangeEnter(event: KeyboardEvent) {
  if (event.isComposing || !rangeChanged.value) return;
  event.preventDefault(); event.stopPropagation(); prepareRange();
}

const holder = computed(() => presence.controlledByOther(props.channel.id) ? presence.userName(presence.controllerOf(props.channel.id)) ?? 'Another team member' : '');
// Scripture has no channel menu, so this notice carries its own Take control.
async function takeControl() {
  const id = props.channel.id, controller = presence.controllerOf(id);
  if (!identity.can(id, 'author')) return;
  if (await confirmAction({ title: 'Take control?', description: `You will control “${props.channel.name}” instead of ${presence.userName(controller) ?? 'the team member who held it last'}.`, confirmLabel: 'Take control' })
    && presence.controllerOf(id) === controller) presence.takeover(id);
}
</script>

<template>
  <aside class="w-cue-panel panel" aria-label="Prepared and live">
    <div class="cue-panel">
      <section class="cue-group" aria-label="Prepared cue">
        <header class="cue-heading">
          <h2><span class="w-preview-dot" :class="{ active: !!draft }" />Prepared</h2>
          <template v-if="passage">
            <label class="cue-range" title="Prepare several verses together">to verse<input v-model.number="lastVerse" type="number" :min="passage.verse" :max="passage.verse + 11" aria-label="Passage end verse" @change="prepareRange" @keydown.enter="rangeEnter" /></label>
            <button type="button" class="w-icon" :disabled="!canPin || preparing" :aria-pressed="pinned" :aria-label="pinned ? 'Unpin passage' : 'Pin passage'" :title="pinned ? 'Unpin passage' : 'Pin passage'" @click="emit('pin', passage)"><Pin :size="14" /></button>
          </template>
        </header>
        <ChannelCuePreview data-testid="prepared-cue" :cue="draft" :aria-busy="preparing">
          <LoadingSkeleton v-if="preparing" label="Preparing content" class="cue-box-loading"><Skeleton width="78%" :height="11" /><Skeleton width="92%" :height="11" /><Skeleton width="65%" :height="11" /></LoadingSkeleton>
          <div v-else class="w-preview-empty"><EmptyStateIcon :subject="channel.kind === 'scripture' ? 'scripture' : 'lyrics'" /><span>{{ channel.kind === 'scripture' ? 'Choose a verse to prepare' : 'Choose a song section' }}</span></div>
        </ChannelCuePreview>
        <button v-if="!state || canOperate" type="button" class="w-take" data-testid="channel-send-live" :aria-keyshortcuts="ariaKeys('mod+enter')" :disabled="!draft || !canOperate || sending || preparing" :title="sendTitle" @click="emit('send')">
          <SkeletonIndicator v-if="sending || preparing" /><span>Send live</span><ArrowRight :size="16" /><kbd v-if="downSends" aria-hidden="true">{{ keyLabel('down') }}</kbd><kbd aria-hidden="true">{{ keyLabel('mod+enter') }}</kbd>
        </button>
        <p v-else-if="holder" class="w-ownership" :title="`${holder} controls this channel.`"><span>{{ holder }} controls this channel.</span><button v-if="identity.can(channel.id, 'author')" type="button" @click="takeControl">Take control</button></p>
        <p v-else class="w-ownership" title="You can search and prepare; an author controls the output."><span>Read-only access. An author sends this live.</span></p>
      </section>

      <section class="cue-group w-cue-group-live" aria-label="Live cue controls">
        <header class="cue-heading">
          <h2><span class="w-live-dot" :class="{ idle: !live }" />Channel live</h2>
          <button type="button" class="w-icon" aria-label="Open channel output" title="Open this channel’s text output" @click="openProjection(channel.id)"><ExternalLink :size="14" /></button>
          <button type="button" class="w-icon" :disabled="!canOperate || !live || sending" aria-label="Clear live content" title="Clear this channel’s content without changing the Studio scene" @click="emit('command', { type: 'blank', value: true })"><EyeOff :size="16" /></button>
        </header>
        <ChannelCuePreview data-testid="live-cue" class="w-live-preview" :class="{ active: !!live }" :cue="live">
          <div class="w-preview-empty"><EyeOff v-if="state?.blanked" :size="20" /><EmptyStateIcon v-else subject="output" />
            <span>{{ !state ? 'Loading channel output…' : state.blanked ? 'Live content cleared' : 'Nothing is live yet' }}<small v-if="state && program.visible">Program shows only the scene’s background.</small></span>
          </div>
        </ChannelCuePreview>
        <div class="w-step-controls">
          <button type="button" class="w-button" :disabled="!canStep" :title="`Show the previous ${unit} · ${keyLabel(stepKeys.previous)}`" :aria-keyshortcuts="ariaKeys(stepKeys.previous)" @click="emit('command', { type: 'step', direction: -1 })"><kbd v-if="arrowKeysLive" aria-hidden="true">{{ keyLabel('up') }}</kbd><ChevronLeft v-else :size="16" />Previous</button>
          <button type="button" class="w-button" :disabled="!canStep" :title="`Show the next ${unit} · ${keyLabel(stepKeys.next)}`" :aria-keyshortcuts="ariaKeys(stepKeys.next)" @click="emit('command', { type: 'step', direction: 1 })">Next<kbd v-if="arrowKeysLive && !downSends" aria-hidden="true">{{ keyLabel('down') }}</kbd><ChevronRight v-else :size="16" /></button>
        </div>
      </section>

      <ChannelProgramPanel :channel="channel" :program="program" />
    </div>
  </aside>
</template>
