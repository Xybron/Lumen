<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Check, Copy } from 'lucide-vue-next';
import type { RemoteLink } from '../../../../shared/remote-control';
import { linkSummary } from '@/lib/remote/words';
import { keys } from '@/lib/platform-keys';
import { useRemoteLinksStore } from '@/stores/remote-links';

const props = defineProps<{ link: RemoteLink; now: number }>();
const store = useRemoteLinksStore();
const copied = ref(false), byHand = ref(false), field = ref<HTMLInputElement>(), button = ref<HTMLButtonElement>();
let timer: ReturnType<typeof setTimeout> | undefined;
/** Without its secret part, because this window may be on a projector or in a stream. */
const short = computed(() => props.link.url.replace(/^https?:\/\//, '').replace(/(#.{6}).*/, '$1…'));
async function copy() {
  try {
    await navigator.clipboard.writeText(props.link.url);
    byHand.value = false; copied.value = true;
    clearTimeout(timer); timer = setTimeout(() => { copied.value = false; }, 2000);
  } catch { byHand.value = true; await nextTick(); field.value?.focus(); field.value?.select(); }
}
watch(() => props.link.url, () => { copied.value = byHand.value = false; });
const focus = () => { if (store.made === props.link.id) button.value?.focus({ preventScroll: true }); };
onMounted(focus);
watch(() => store.made, focus, { flush: 'post' });
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div class="dialog-actions share-footer" data-team-private>
    <template v-if="link.state === 'on'">
      <div v-if="byHand" class="share-footer-copy"><input ref="field" class="share-input" readonly :value="link.url" aria-label="Link" @focus="field?.select()"><p role="status">Press {{ keys('mod+c') }} to copy the link.</p></div>
      <div v-else class="share-footer-copy"><p class="share-address">{{ short || link.name }}</p><p>{{ linkSummary(link, store.data?.areas ?? [], now) }}</p></div>
      <!-- Without its key this computer has links, but no address for them. The notice above says what helps. -->
      <button ref="button" type="button" class="dialog-action dialog-action-primary" :disabled="!link.url" @click="copy"><Check v-if="copied" aria-hidden="true" /><Copy v-else aria-hidden="true" /><span aria-live="polite">{{ copied ? 'Copied' : 'Copy link' }}</span></button>
    </template>
    <template v-else>
      <div class="share-footer-copy"><p class="share-address">{{ link.state === 'off' ? 'This link is off' : 'This link’s time is up' }}</p><p>Phones can’t use it.</p></div>
      <button type="button" class="dialog-action dialog-action-primary" :aria-disabled="link.id in store.turning" @click="store.turn(link, true)">{{ link.id in store.turning ? 'Turning on…' : link.state === 'off' ? 'Turn on' : 'Turn on again' }}</button>
    </template>
  </div>
</template>

<style scoped>
.workspace-dialog-structured .share-footer { flex-wrap: nowrap; gap: 16px; }
.share-footer-copy { flex: 1; min-width: 0; color: var(--text-muted); font-size: 12px; line-height: 1.5; }
.share-footer-copy p { margin: 0; }
.share-footer-copy .share-address { overflow: hidden; color: var(--text-primary); text-overflow: ellipsis; white-space: nowrap; }
.share-footer-copy .share-input { margin-bottom: 4px; }
.share-footer button { flex: none; min-width: 108px; }
</style>
