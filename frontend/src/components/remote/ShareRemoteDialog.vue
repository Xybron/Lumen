<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowLeft, Plus, Smartphone } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/notice';
import { LoadingSkeleton, Skeleton } from '@/components/ui/skeleton';
import { REMOTE_LIMITS } from '../../../../shared/remote-control.js';
import { linkSummary, phoneCount } from '@/lib/remote/words';
import { useRemoteLinksStore } from '@/stores/remote-links';
import RemoteAsk from './RemoteAsk.vue';
import RemoteLinkForm from './RemoteLinkForm.vue';
import RemoteLinkList from './RemoteLinkList.vue';
import RemoteLinkName from './RemoteLinkName.vue';
import RemoteLinkSettings from './RemoteLinkSettings.vue';
import type { Ask } from './useAsks';
import { useSettled } from './useSettled';

const props = defineProps<{ asks: Ask[]; now: number }>();
const store = useRemoteLinksStore();
const title = ref<InstanceType<typeof DialogTitle>>();
const link = computed(() => store.links.find(item => item.id === store.page));
const overview = computed(() => store.data ? `${store.links.length} links · ${store.connected ? `${phoneCount(store.connected)} in now` : 'no phones in now'}` : '');
const making = computed(() => store.page === 'new'), full = computed(() => store.links.length >= REMOTE_LIMITS.links);
// Someone who starts to ask moves everything below them. A new link, and one that is turned off, puts other buttons under
// the pointer: a double click must not press those as well.
const settled = useSettled(() => `${props.asks.length} ${store.made} ${!!link.value && link.value.id in store.turning}`, true);
/** The heading, not a field: nothing should change because someone typed just after opening it. */
function focusHeading(event: Event) { event.preventDefault(); (title.value?.$el as HTMLElement | undefined)?.focus(); }
</script>

<template>
  <Dialog :open="store.open" @update:open="value => { if (!value) store.close(); }">
    <DialogContent class="share-remote-dialog" :class="{ settling: !settled }" layout="structured" data-team-private @open-auto-focus="focusHeading">
      <DialogHeader class="dialog-heading">
        <button v-if="link && store.links.length > 1" type="button" class="share-icon share-back" aria-label="All links" @click="store.turnTo()"><ArrowLeft :size="17" aria-hidden="true" /></button>
        <span v-else class="dialog-heading-icon" aria-hidden="true"><Smartphone /></span>
        <div class="dialog-heading-copy">
          <DialogTitle ref="title" tabindex="-1">{{ making && store.links.length ? 'New link' : 'Share remote' }}</DialogTitle>
          <RemoteLinkName v-if="link" :key="link.id" :link="link" />
          <DialogDescription :class="{ 'sr-only': link }">{{ link ? linkSummary(link, store.data?.areas ?? [], now) : making && !store.links.length ? 'Let your team control Lumen from their phones. They open a link; there is no app to install.' : making ? 'For another team, or someone who helps out once.' : overview }}</DialogDescription>
        </div>
        <button v-if="store.links.length && !making" type="button" class="dialog-action dialog-action-quiet share-new" :disabled="full" :title="full ? `You can have up to ${REMOTE_LIMITS.links} links.` : undefined" @click="store.turnTo('new')"><Plus aria-hidden="true" />New link</button>
      </DialogHeader>
      <section v-if="asks.length" class="share-asks" aria-label="Waiting for you">
        <template v-for="(ask, place) in asks" :key="ask.key"><RemoteAsk :ask="ask" :place="place" /><p v-if="place === store.requests.length - 1">The number is on their phone too.</p></template>
      </section>
      <div v-if="!store.data" class="dialog-body">
        <Notice v-if="store.unread" layout="panel" title="Your links can’t be shown right now" :message="store.unread"><template #actions><button type="button" @click="store.refresh()">Try again</button></template></Notice>
        <LoadingSkeleton v-else label="Loading your links…"><Skeleton v-for="line in 4" :key="line" :height="36" :radius="8" class="share-loading" /></LoadingSkeleton>
      </div>
      <RemoteLinkForm v-else-if="making" :now="now" />
      <RemoteLinkSettings v-else-if="link" :key="link.id" :link="link" :now="now" />
      <RemoteLinkList v-else :now="now" />
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.workspace-dialog-structured .dialog-heading-copy { flex: 1; }
.dialog-heading [data-slot="dialog-title"]:focus { outline: none; }
.share-back { flex-basis: 36px; height: 36px; color: var(--text-primary); }
/* Beside the close button, so the line under the title has the whole width. */
.share-new { position: absolute; top: 24px; right: 48px; translate: 0 -50%; }
.dialog-heading-copy:has(+ .share-new) [data-slot="dialog-title"] { padding-right: 104px; }
.share-asks { display: grid; flex-shrink: 0; gap: 12px; max-height: min(320px, 38dvh); margin: 0 24px; padding: 12px; border: 1px solid var(--selection-border); border-radius: 12px; background: var(--accent-soft); overflow-y: auto; overscroll-behavior: contain; }
.workspace-dialog-compact .share-asks { max-height: none; }
.share-asks > p { margin: 0; color: var(--text-muted); font-size: 12px; line-height: 1.5; }
.share-loading + .share-loading { margin-top: 12px; }
@media (max-width: 540px) { .share-asks { margin-inline: 18px; } }
</style>
<style>
.share-remote-dialog.settling :is(.dialog-body, .dialog-actions, .share-notices) { pointer-events: none; }
</style>
