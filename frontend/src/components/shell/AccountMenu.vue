<script setup lang="ts">
import { onDeactivated, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ChevronDown, ChevronUp, Settings2, CircleUserRound, LogOut } from 'lucide-vue-next';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useAccessStore } from '@/stores/access';
import { useIdentityStore } from '@/stores/identity';
import { useConfirmation } from '@/composables/useConfirmation';
import { navigateWorkspace } from '@/composables/useWorkspaceDock';

withDefaults(defineProps<{ placement?: 'dock' | 'header' }>(), { placement: 'dock' });
const identity = useIdentityStore(), access = useAccessStore();
const route = useRoute(), router = useRouter(), menuOpen = ref(false);
const dismissMenu = () => { menuOpen.value = false; };
watch(() => route.fullPath, dismissMenu);
watch(() => identity.me?.id, dismissMenu);
onDeactivated(dismissMenu);
const { confirmAction } = useConfirmation();
async function openSettings(section: string) {
  await navigateWorkspace(() => router.push({ name: 'settings', query: { section } }));
}

async function signOut() {
  const userId = identity.me?.id;
  if (!userId || !await confirmAction({
    title: 'Sign out?',
    description: 'You will need to sign in again to control this station.',
    confirmLabel: 'Sign out',
  })) return;
  if (identity.me?.id === userId) await navigateWorkspace(() => identity.logout());
}
</script>

<template>
  <DropdownMenu v-if="identity.me" v-model:open="menuOpen">
    <DropdownMenuTrigger as-child>
      <button type="button" class="account-trigger" :class="`account-trigger-${placement}`" :title="`Signed in as ${identity.me.displayName}`" :aria-label="`Account menu for ${identity.me.displayName}`">
        <img src="/images/lumen-profile-abstract.png" alt="" class="account-avatar" width="28" height="28" />
        <ChevronUp v-if="placement === 'dock'" :size="13" class="account-chevron" /><ChevronDown v-else :size="13" class="account-chevron" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" :side="placement === 'dock' ? 'top' : 'bottom'" :side-offset="8" class="w-48">
      <div class="account-menu-identity"><strong>{{ identity.me.displayName }}</strong><span>{{ identity.me.isAdmin ? 'Administrator' : 'Operator account' }}</span></div>
      <DropdownMenuSeparator />
      <DropdownMenuItem @select="openSettings('overview')"><Settings2 :size="15" /> Settings</DropdownMenuItem>
      <DropdownMenuItem @select="openSettings('account')"><CircleUserRound :size="15" /> My account</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem v-if="access.status?.managed" @select="openSettings('license')"><LogOut :size="13" /> Release this computer…</DropdownMenuItem>
      <DropdownMenuItem @select="signOut"><LogOut :size="13" /> Sign out</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>

<style scoped>
.account-menu-identity{display:grid;gap:4px;padding:9px 8px;min-width:0}.account-menu-identity strong{font-size:12px;font-weight:500;overflow-wrap:anywhere}.account-menu-identity span{font-size:11px;color:var(--text-muted)}
.account-trigger{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex-shrink:0;height:38px;padding:0 7px;border-radius:7px;color:var(--text-muted);background:transparent;cursor:pointer}
.account-trigger-header{height:36px;padding:3px 5px;border:1px solid var(--border-hair)}
.account-trigger:hover{color:var(--text-primary);background:#ffffff0a}.account-trigger:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.account-avatar{width:28px;height:28px;object-fit:cover;border-radius:50%;border:1px solid #ffffff20;background:var(--accent-soft)}.account-chevron{opacity:.6}
</style>
