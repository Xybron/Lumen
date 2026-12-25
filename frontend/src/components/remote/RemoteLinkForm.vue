<script setup lang="ts">
import { computed, onMounted, reactive, ref, useId } from 'vue';
import type { RemoteLinkInput } from '../../../../shared/remote-control';
import { REMOTE_LIMITS, cleanRemoteName, remoteEndsAt } from '../../../../shared/remote-control.js';
import { worksUntil } from '@/lib/remote/dates';
import { useRemoteLinksStore } from '@/stores/remote-links';
import RemoteLinkFields from './RemoteLinkFields.vue';
import RemoteNotices from './RemoteNotices.vue';
import RemoteServiceNotice from './RemoteServiceNotice.vue';

const props = defineProps<{ now: number }>();
const store = useRemoteLinksStore(), id = useId();
function freeName() {
  const taken = new Set(store.links.map(link => link.name));
  let number = store.links.length + 1;
  while (taken.has(`Team ${number}`)) number++;
  return store.links.length ? `Team ${number}` : 'Sunday team';
}
// Main audio can silence the stream, so it is chosen and never comes along.
const draft = reactive<RemoteLinkInput>({ name: freeName(), areas: store.data?.areas.filter(area => area !== 'audio') ?? [], who: 'link', people: [], ask: true, until: 'off' });
const ends = computed(() => worksUntil({ endsAt: remoteEndsAt(draft.until, props.now), state: 'on' }, props.now));
const making = ref(false), missing = ref(''), body = ref<HTMLElement>();
async function create() {
  if (making.value) return;
  // What the field of addresses still has is what couldn't be read. Without it someone would be left out unnoticed.
  const address = body.value?.querySelector<HTMLInputElement>('.share-people input');
  missing.value = !draft.areas.length ? 'Choose what the link can control.' : address?.value.trim() ? 'Correct or clear the email address first.' : address && !draft.people.length ? 'Add at least one email address.' : '';
  if (missing.value) { (draft.areas.length ? address : body.value?.querySelector<HTMLElement>('.share-chip'))?.focus(); return; }
  making.value = true;
  await store.create({ ...draft, name: cleanRemoteName(draft.name) || freeName() });
  making.value = false;
}
onMounted(() => { body.value?.scrollTo(0, 0); });
</script>

<template>
  <form class="dialog-form" @submit.prevent="create">
    <div ref="body" class="dialog-body share-page">
      <RemoteServiceNotice />
      <div><label class="share-label" :for="id">Name</label><input :id="id" v-model="draft.name" class="share-input" type="text" :maxlength="REMOTE_LIMITS.name" autocomplete="off"></div>
      <RemoteLinkFields :link="draft" :ends="ends" @change="fields => { Object.assign(draft, fields); missing = ''; }" />
    </div>
    <RemoteNotices />
    <div class="dialog-actions">
      <p class="dialog-actions-note" role="status">{{ missing }}</p>
      <button v-if="store.links.length" type="button" class="dialog-action dialog-action-quiet" @click="store.turnTo()">Cancel</button>
      <button type="submit" class="dialog-action dialog-action-primary" :disabled="making">{{ making ? 'Creating…' : 'Create link' }}</button>
    </div>
  </form>
</template>

<style scoped>
.workspace-dialog-structured .dialog-actions-note { color: var(--status-live); font-size: 12px; margin-block: 0; }
</style>
