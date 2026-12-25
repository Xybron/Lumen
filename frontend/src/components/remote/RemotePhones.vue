<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue';
import { X } from 'lucide-vue-next';
import type { RemoteLink, RemotePhone } from '../../../../shared/remote-control';
import { phoneDetail, phoneName } from '@/lib/remote/words';
import { useRemoteLinksStore } from '@/stores/remote-links';

const props = defineProps<{ link: RemoteLink; now: number }>();
const store = useRemoteLinksStore();
/** Phones that are away are kept for months, so they come after the ones that are in, and only a few at first. */
const FEW = 3;
const all = ref(false), removing = reactive(new Set<string>()), section = ref<HTMLElement>();
const phones = computed(() => [...props.link.phones.filter(phone => phone.connected).sort((a, b) => a.joinedAt - b.joinedAt), ...props.link.phones.filter(phone => !phone.connected).sort((a, b) => b.seenAt - a.seenAt)]);
const count = computed(() => phones.value.filter(phone => phone.connected).length);
const shown = computed(() => phones.value.length <= count.value + FEW + 1 || all.value ? phones.value : phones.value.slice(0, count.value + FEW));
/** Whoever only knows the list of people may think that nobody else is in. */
const stay = computed(() => props.link.who === 'people' && props.link.phones.some(phone => phone.letIn === 'operator'));
async function remove(phone: RemotePhone, index: number) {
  if (removing.has(phone.id)) return;
  removing.add(phone.id);
  const gone = await store.removePhone(props.link, phone);
  removing.delete(phone.id); await nextTick();
  // Its button had the keyboard. The next one gets it, unless the person went on meanwhile.
  if (!gone || document.activeElement?.matches('button, input')) return;
  const buttons = section.value?.querySelectorAll<HTMLElement>('.share-phone button');
  (buttons?.[Math.min(index, buttons.length - 1)] ?? section.value?.querySelector('h3'))?.focus();
}
</script>

<template>
  <section ref="section" class="share-rule">
    <h3 id="share-phones" class="share-label" tabindex="-1">Phones on this link<span v-if="count"> · {{ count }} in now</span></h3>
    <ul v-if="phones.length" class="share-rows" aria-labelledby="share-phones">
      <li v-for="(phone, index) in shown" :key="phone.id" class="share-row share-phone" :class="{ away: !phone.connected }">
        <span class="share-avatar" aria-hidden="true">{{ [...phone.name][0] }}<i v-if="phone.connected" /></span>
        <span class="share-row-copy"><strong>{{ phone.name }}<span v-if="phone.email" :title="phone.email">{{ phone.email }}</span></strong><small>{{ phoneDetail(phone, now) }}</small></span>
        <button type="button" class="share-icon" :aria-label="`Remove ${phoneName(phone)}`" :aria-disabled="removing.has(phone.id)" @click="remove(phone, index)"><X :size="15" aria-hidden="true" /></button>
      </li>
    </ul>
    <p v-else class="share-hint share-none">No phones yet.</p>
    <button v-if="shown.length < phones.length" type="button" class="share-chip share-all" @click="all = true">Show all {{ phones.length }} phones</button>
    <p v-if="stay" class="share-hint">Phones you let in yourself stay until you remove them.</p>
  </section>
</template>

<style scoped>
/* Ends in the middle of a row when there are more, so that Turn off link stays near however many are in. */
ul { max-height: 262px; padding: 0; overflow-y: auto; list-style: none; scrollbar-width: thin; }
h3:focus { outline: none; }
.share-phone { min-height: 46px; padding-block: 4px; padding-right: 6px; }
.share-avatar { position: relative; display: grid; flex: none; place-items: center; width: 28px; height: 28px; border-radius: 50%; background: var(--surface-3); font-size: 12px; font-weight: 500; text-transform: uppercase; }
.share-avatar i { position: absolute; right: -1px; bottom: -1px; width: 9px; height: 9px; border: 2px solid var(--surface-1); border-radius: 50%; background: var(--status-ready); }
.share-phone strong span { margin-left: 8px; color: var(--text-muted); font-weight: 400; }
.away .share-avatar { color: var(--text-muted); }
.away strong { color: var(--text-muted); }
.share-page .share-none { margin: 0; }
.share-all { margin-top: 6px; }
</style>
