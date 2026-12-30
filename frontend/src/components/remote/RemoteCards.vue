<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import { useCardPlace, useFront } from '@/composables/useCardPlace';
import { useRemoteLinksStore } from '@/stores/remote-links';
import RemoteAsk from './RemoteAsk.vue';
import type { Ask } from './useAsks';

const props = defineProps<{ asks: Ask[] }>();
const store = useRemoteLinksStore();
const MOST = 3;
/** Closing a card is no answer: the question stays on the header button and in the dialog. */
const closed = reactive(new Set<string>());
// New cards go under the ones that are there, so nothing moves away from under the pointer.
const order = ref<string[]>([]);
watch(() => props.asks.map(ask => ask.key), keys => { order.value = [...order.value.filter(key => keys.includes(key)), ...keys.filter(key => !order.value.includes(key))]; }, { immediate: true });
const open = computed(() => order.value.filter(key => !closed.has(key)).flatMap(key => props.asks.find(ask => ask.key === key) ?? []));

const front = useFront(), { full, target } = front;
/** Share remote asks itself, unless something fills the screen in front of it. */
const cards = computed(() => store.open && !full.value ? [] : open.value.slice(0, MOST));

const pile = ref<HTMLElement>(), { low, place } = useCardPlace(pile, { cards, card: '.remote-card', all: () => open.value.length, front });

/** Share remote may be open already, behind what fills the screen. */
function show(link = '') { if (store.open) void document.exitFullscreen(); store.show(link); }

let from: HTMLElement | null = null;
function entered(event: FocusEvent) { const old = event.relatedTarget; if (old instanceof HTMLElement && !old.closest('.remote-cards')) from = old; }
/** Someone who came here with the keyboard goes back to where they were. */
watch(cards, () => { if (from?.isConnected && document.activeElement === document.body) from.focus({ preventScroll: true }); from = document.activeElement?.closest('.remote-cards') ? from : null; }, { flush: 'post' });
</script>

<template>
  <Teleport :to="target">
    <!-- A press here is not a press outside the dialog behind it. -->
    <section v-if="cards.length" ref="pile" class="remote-cards" :class="{ low, unseen: !place.count }" :style="{ [low ? 'bottom' : 'top']: `${place.at}px` }" aria-label="Remote requests" data-team-private @pointerdown.stop @focusin="entered">
      <article v-for="(ask, index) in cards" :key="ask.key" class="remote-card" :class="{ unseen: index >= place.count }" @keydown.esc.stop.prevent="closed.add(ask.key)">
        <RemoteAsk card :ask="ask" :place="index < place.count ? `${index} ${place.at}` : ''" @open="show(ask.link)" />
        <button type="button" class="remote-card-close" :aria-label="`Close, without an answer: ${ask.title}`" @mousedown.prevent @click="closed.add(ask.key)"><X :size="15" aria-hidden="true" /></button>
      </article>
      <button v-if="open.length > place.count" type="button" class="remote-cards-more" @mousedown.prevent @click="show()">{{ open.length - place.count }} more waiting</button>
    </section>
  </Teleport>
</template>

<style scoped>
.remote-cards { position: fixed; z-index: 999999998; right: 20px; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; width: min(352px, calc(100vw - 24px)); pointer-events: none; }
.remote-cards.low { flex-direction: column-reverse; }
.remote-card, .remote-cards-more { border: 1px solid var(--border-glow); background: var(--surface-3); box-shadow: var(--shadow-dialog); color: var(--text-primary); pointer-events: auto; }
.remote-card { position: relative; width: 100%; padding: 14px 14px 12px; border-radius: var(--radius-toast); animation: remote-card-in .18s ease-out; }
/* Still measured, so it comes as soon as there is room. */
.remote-card.unseen { position: absolute; visibility: hidden; }
.remote-cards.unseen { visibility: hidden; }
.remote-card :deep(.remote-ask-copy) { padding-right: 24px; }
.remote-card :deep(.remote-ask-actions) { flex-basis: 100%; justify-content: flex-end; }
.remote-card-close { position: absolute; top: 8px; right: 8px; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 7px; color: var(--text-muted); }
.remote-card-close:hover { background: var(--bg-hover); color: var(--text-primary); }
.remote-cards-more { min-height: 34px; padding: 7px 14px; border-radius: 17px; font-size: 12px; font-weight: 500; line-height: 18px; }
.remote-cards-more:hover { background: var(--surface-2); }
.remote-cards-more:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@keyframes remote-card-in { from { opacity: 0; transform: translateY(-6px); } }
@media (max-width: 600px) { .remote-cards { right: 12px; } }
@media (max-width: 430px) { .remote-cards { width: calc(100vw - 24px); } }
@media (pointer: coarse) { .remote-card-close { width: 44px; height: 44px; top: 2px; right: 2px; } .remote-cards-more { min-height: 44px; border-radius: 22px; } }
</style>
