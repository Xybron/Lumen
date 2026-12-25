<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ChevronDown, Minus, Plus } from 'lucide-vue-next';
import type { RemoteChannel } from '../../../../shared/remote-control.js';
import ChannelCard from '../components/ChannelCard.vue';
import ChoiceSheet from '../components/ChoiceSheet.vue';
import ContentActions from '../components/ContentActions.vue';
import CueRow from '../components/CueRow.vue';
import ListRegion from '../components/ListRegion.vue';
import LyricsHead from '../components/LyricsHead.vue';
import OpenRow from '../components/OpenRow.vue';
import ScriptureHead from '../components/ScriptureHead.vue';
import SlidesHead from '../components/SlidesHead.vue';
import { useChannel } from '../state/channel';
import type { Cue } from '../state/cues';
import { useListPlace } from '../state/list-place';
import { REST_SEND } from '../state/locks';
import { createPress } from '../state/press';
import { words } from '../words';

/** Scripture, Lyrics, Notes and Slides: what is live on top, a list to choose from, and Send live below. */
const props = defineProps<{ channel: RemoteChannel; siblings: RemoteChannel[]; picture: boolean }>();
const content = useChannel(computed(() => props.channel)), { desk, lists, scripture, lyrics, slides, group, mark, taps, off, pick } = content;
const list = ref<InstanceType<typeof ListRegion>>(), choosing = ref(false), { find } = useListPlace(content, () => list.value!.scroller!);
const order = computed(() => `${taps.value} ${lists.rows.value.map(row => row.key).join('\n')}`), press = createPress(() => order.value);
// While taps go live, a finger that is on its way meant what was there a moment ago: before a song opened, or others were found.
watch(order, () => { if (taps.value) desk.locks.rest(group, REST_SEND); }, { flush: 'sync' });
function tap(cue: Cue, key: string, event: MouseEvent) {
  if (!press.counts(key, event)) return;
  (document.activeElement as HTMLElement | null)?.blur(); // Reading what was picked needs the whole page.
  content.choose(cue);
}
function open(key: string, run: () => void, event: MouseEvent) { if (press.counts(key, event)) run(); }
const slow = (key: string) => { const waiting = desk.locks.waiting(group); return waiting?.button === key && waiting.slow; };
const verses = computed(() => { const item = pick.value?.item; return item?.kind === 'scripture' ? words.scripture.verses(item.verse, item.endVerse ?? item.verse) : ''; });
</script>

<template>
  <section class="content" :class="{ unseen: mark !== words.content.live }" :aria-label="words.areaName(channel.area)">
    <ListRegion ref="list" :area="channel.area" :label="channel.name">
      <template #above>
        <ChannelCard :content="content" :picture="picture" @find="lists.find(); find()" />
        <div class="content-head">
          <button v-if="siblings.length > 1" type="button" class="btn picker wide" :aria-label="`${words.content.channel}: ${channel.name}`" aria-haspopup="dialog" @click="choosing = true"><span dir="auto">{{ channel.name }}</span><ChevronDown :size="18" aria-hidden="true" /></button>
          <ScriptureHead v-if="scripture" :content="content" :lists="scripture" />
          <LyricsHead v-else-if="lyrics" :content="content" :lists="lyrics" />
          <SlidesHead v-else-if="slides" :content="content" :lists="slides" />
        </div>
      </template>
      <ul v-if="lists.rows.value.length" class="cues">
        <li v-for="row in lists.rows.value" :key="row.key">
          <p v-if="row.kind === 'words'" class="row-words" :class="{ heading: row.heading }" dir="auto">{{ row.text }}</p>
          <OpenRow v-else-if="row.kind === 'open'" :row="row" :mark="mark" @pointerdown="press.down(row.key)" @pointercancel="press.cancel" @click="open(row.key, row.open, $event)" />
          <CueRow v-else :row="row" :picked="!taps && pick?.key === row.cue.key" :slow="slow(row.cue.key)" :off="taps && off" :mark="mark" :note="verses" @down="press.down(row.key)" @cancel="press.cancel" @tap="tap(row.cue, row.key, $event)">
            <div v-if="scripture" class="range" role="group" :aria-label="verses">
              <button type="button" class="icon-btn boxed" :aria-label="words.scripture.fewer" :aria-disabled="!scripture.shorter.value || undefined" @click="scripture.shorter.value && scripture.change(scripture.shorter.value)"><Minus :size="18" /></button>
              <button type="button" class="icon-btn boxed" :aria-label="words.scripture.more" :aria-disabled="!scripture.longer.value || undefined" @click="scripture.longer.value && scripture.change(scripture.longer.value)"><Plus :size="18" /></button>
            </div>
          </CueRow>
        </li>
      </ul>
      <p v-else-if="lists.problem.value" class="list-empty">{{ lists.problem.value }}<button type="button" class="btn small" @click="lists.again()">{{ words.tryAgain }}</button></p>
      <p v-else-if="lists.busy.value" class="list-empty loading">{{ words.loading }}</p>
      <p v-else class="list-empty">{{ lists.empty.value }}</p>
    </ListRegion>
    <ContentActions :content="content" />
    <ChoiceSheet v-if="choosing" :title="words.content.channel" :items="siblings.map(item => ({ id: item.id, title: item.name, text: item.live?.title }))" :chosen="channel.id" @choose="id => { desk.place.channels[channel.area] = id; }" @close="choosing = false" />
  </section>
</template>
