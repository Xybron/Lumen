<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ChevronRight, LoaderCircle, Plus, Trash2 } from 'lucide-vue-next';
import PersonAvatar from './PersonAvatar.vue';
import { Notice } from '@/components/ui/notice';
import { useAccountSpaces, type AccountSpace } from '@/composables/useAccountSpaces';
import { useConfirmation } from '@/composables/useConfirmation';

/** Everyone who has signed in on this computer. Choosing another account opens Lumen again in its space. */
const emit = defineEmits<{ current: [] }>();
const { accounts, current, reopening, load, open, create, size, remove } = useAccountSpaces(), { confirmAction } = useConfirmation();
const error = ref(''), removing = ref('');
onMounted(() => void load());

async function attempt(task: () => Promise<unknown>) {
  error.value = '';
  try { await task(); } catch (e) { error.value = (e as Error).message; }
}
const choose = (account: AccountSpace) => account.id === current.value ? emit('current') : void attempt(() => open(account.id));
const lastUsed = (account: AccountSpace) => {
  if (account.id === current.value) return 'Open now';
  if (!account.lastUsed) return 'Not used yet';
  const days = Math.floor((Date.now() - account.lastUsed) / 86_400_000);
  return days < 1 ? 'Used today' : days === 1 ? 'Used yesterday' : days < 60 ? `Used ${days} days ago` : `Not used since ${new Date(account.lastUsed).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`;
};
function space(bytes: number) {
  const megabytes = bytes / 1_000_000;
  return megabytes >= 1000 ? `${(megabytes / 1000).toFixed(1)} GB` : `${Math.max(1, Math.round(megabytes))} MB`;
}
async function removeAccount(account: AccountSpace) {
  if (removing.value) return;
  removing.value = account.id;
  await attempt(async () => {
    const used = await size(account.id);
    if (!await confirmAction({
      title: 'Remove this account from this computer?',
      description: `${account.email} and everything it made here go to the Trash: ${space(used)}.`,
      details: ['Its notes, scenes, media, recordings and settings on this computer', 'The account itself stays, and can sign in again here or on another computer'],
      note: 'You can still bring the folder back from the Trash until you empty it. Emptying it frees the space.',
      confirmLabel: 'Move to Trash', tone: 'danger',
    })) return;
    await remove(account.id);
  });
  removing.value = '';
}
</script>

<template>
  <div class="account-picker" :aria-busy="reopening">
    <ul aria-label="Accounts on this computer">
      <li v-for="account in accounts" :key="account.id">
        <button type="button" class="account-choice" :disabled="reopening || !!removing" @click="choose(account)">
          <PersonAvatar :avatar="{ seed: account.avatar, photo: null }" :size="36" />
          <span class="account-choice-copy"><strong>{{ account.name || account.email }}</strong><small v-if="account.name">{{ account.email }}</small><small>{{ lastUsed(account) }}</small></span>
          <ChevronRight :size="15" aria-hidden="true" />
        </button>
        <button v-if="account.id !== current" type="button" class="account-remove" :disabled="reopening || !!removing" :aria-label="`Remove ${account.email} from this computer`" title="Remove from this computer" @click="removeAccount(account)">
          <LoaderCircle v-if="removing === account.id" :size="15" class="account-spin" aria-hidden="true" /><Trash2 v-else :size="15" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <button type="button" class="account-add" :disabled="reopening || !!removing" @click="attempt(() => create('signin'))"><Plus :size="16" aria-hidden="true" />Use another account</button>
    <Notice v-if="error" class="account-picker-error" :message="error" />
    <p v-if="reopening" class="account-picker-note" role="status">Opening Lumen in that account…</p>
    <p v-else class="account-picker-note">Each account keeps its own notes, scenes and media.</p>
  </div>
</template>

<style scoped>
.account-picker { min-width: 0; }
.account-picker ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; max-height: min(360px, 44vh); overflow-y: auto; }
.account-picker li { display: flex; align-items: stretch; gap: 6px; min-width: 0; }
.account-choice { display: flex; align-items: center; gap: 13px; flex: 1; min-width: 0; padding: 11px 13px; border: 1px solid var(--border-hair); border-radius: 10px; background: var(--surface-2); color: var(--text-primary); font: inherit; text-align: left; cursor: pointer; transition: background-color 120ms; }
.account-choice:hover:not(:disabled) { background: var(--surface-3); }
.account-choice > svg { flex: none; color: var(--text-subtle); }
.account-choice-copy { display: grid; flex: 1; gap: 2px; min-width: 0; }
.account-choice-copy strong { color: var(--text-primary); font-size: 13px; font-weight: 550; line-height: 1.45; overflow-wrap: anywhere; }
.account-choice-copy small { color: var(--text-muted); font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
.account-remove { display: grid; place-items: center; flex: none; width: 40px; border: 0; border-radius: 10px; background: transparent; color: var(--text-muted); cursor: pointer; }
.account-remove:hover:not(:disabled) { background: var(--bg-hover); color: var(--status-live); }
.account-add { display: flex; align-items: center; justify-content: center; gap: 9px; width: 100%; min-height: 44px; margin-top: 12px; border: 1px solid var(--border-glow); border-radius: 10px; background: transparent; color: var(--text-primary); font: inherit; font-size: 13px; cursor: pointer; }
.account-add:hover:not(:disabled) { background: var(--bg-hover); }
.account-picker button:disabled { opacity: .55; cursor: default; }
.account-picker button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.account-picker .account-picker-error { margin: 14px 0 0; font-size: 12px; }
.account-picker .account-picker-note { margin: 14px 0 0; color: var(--text-muted); font-size: 12px; line-height: 1.6; text-align: center; }
.account-spin { animation: account-spin 1s linear infinite; }
@keyframes account-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .account-spin { animation: none; } }
</style>
