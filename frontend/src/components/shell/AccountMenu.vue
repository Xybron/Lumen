<script setup lang="ts">
import { onDeactivated, ref, useId, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ChevronDown, ChevronUp, ChevronRight, Settings2, CircleUserRound, KeyRound, LogOut, UsersRound } from 'lucide-vue-next';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useAccessStore } from '@/stores/access';
import { useIdentityStore } from '@/stores/identity';
import { useConfirmation } from '@/composables/useConfirmation';
import { useAccountSpaces } from '@/composables/useAccountSpaces';
import { navigateWorkspace } from '@/composables/useWorkspaceDock';
import { formatProTime } from '@/lib/pro-time';
import { phoneCount } from '@/lib/remote/words';
import { useRemoteLinksStore } from '@/stores/remote-links';
import PersonAvatar from '@/components/identity/PersonAvatar.vue';
import WorkspaceMark from '@/components/identity/WorkspaceMark.vue';
import { useWorkspaceBrandStore } from '@/stores/workspace-brand';

withDefaults(defineProps<{ placement?: 'dock' | 'header' }>(), { placement: 'dock' });
const identity = useIdentityStore(), access = useAccessStore(), remote = useRemoteLinksStore(), church = useWorkspaceBrandStore();
church.start();
const route = useRoute(), router = useRouter(), menuOpen = ref(false);
const descriptionId = useId(), spaces = useAccountSpaces();
watch(menuOpen, open => { if (open) void spaces.load(); });
const dismissMenu = () => { menuOpen.value = false; };
watch(() => route.fullPath, dismissMenu);
watch(() => identity.me?.id, dismissMenu);
onDeactivated(dismissMenu);
const { confirmAction } = useConfirmation();
async function openSettings(section: string) {
  await navigateWorkspace(() => router.push({ name: 'settings', query: { section } }));
}

async function signOut(switching = false) {
  const userId = identity.me?.id;
  if (!userId || !await confirmAction({
    ...(switching ? { title: 'Switch account?', description: 'Lumen signs you out and shows the accounts on this computer.', confirmLabel: 'Switch account' }
      : { title: 'Sign out?', description: 'You will need to sign in again to control this station.', confirmLabel: 'Sign out' }),
    ...(access.status?.managed ? { note: 'This computer stays activated. Your local content stays here.' } : {}),
    // Links outlive the sign-in on purpose: volunteers may still be using them.
    ...(remote.connected ? { warning: { title: `${phoneCount(remote.connected)} can still control Lumen.`, description: 'To stop that, turn their link off in Share remote first.' } } : {}),
  })) return;
  if (identity.me?.id !== userId) return;
  spaces.picking.value = switching;
  await navigateWorkspace(() => identity.logout());
}
</script>

<template>
  <DropdownMenu v-if="identity.me" v-model:open="menuOpen">
    <DropdownMenuTrigger as-child>
      <button type="button" class="account-trigger" :class="`account-trigger-${placement}`" :title="`Signed in as ${identity.me.displayName}`" :aria-label="`Account menu for ${identity.me.displayName}`">
        <PersonAvatar :avatar="identity.me.avatar" :size="28" />
        <ChevronUp v-if="placement === 'dock'" :size="13" class="account-chevron" /><ChevronDown v-else :size="13" class="account-chevron" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" :side="placement === 'dock' ? 'top' : 'bottom'" :side-offset="10" class="account-menu" aria-label="Account">
      <div class="account-menu-identity">
        <PersonAvatar :avatar="identity.me.avatar" :size="40" />
        <div><strong>{{ identity.me.displayName }}</strong><span>{{ identity.me.isAdmin ? 'Administrator' : 'Operator account' }}</span></div>
      </div>
      <div v-if="church.brand.name || church.brand.logo" class="account-menu-church"><WorkspaceMark :name="church.name" :logo="church.brand.logo" :tile="church.brand.tile" :size="24" /><span>{{ church.name }}</span></div>
      <DropdownMenuSeparator class="account-menu-divider" />
      <DropdownMenuItem class="account-menu-item" aria-label="Settings" :aria-describedby="`${descriptionId}-settings`" text-value="Settings" @select="openSettings('overview')">
        <Settings2 :size="16" aria-hidden="true" />
        <span class="account-menu-copy"><span>Settings</span><small :id="`${descriptionId}-settings`">Workspace &amp; preferences</small></span>
        <ChevronRight :size="12" class="account-menu-arrow" aria-hidden="true" />
      </DropdownMenuItem>
      <DropdownMenuItem class="account-menu-item" aria-label="My account" :aria-describedby="`${descriptionId}-profile`" text-value="My account" @select="openSettings('account')">
        <CircleUserRound :size="16" aria-hidden="true" />
        <span class="account-menu-copy"><span>My account</span><small :id="`${descriptionId}-profile`">Profile &amp; sign-in</small></span>
        <ChevronRight :size="12" class="account-menu-arrow" aria-hidden="true" />
      </DropdownMenuItem>
      <DropdownMenuItem v-if="access.status?.managed" class="account-menu-item" aria-label="Account &amp; billing" :aria-describedby="`${descriptionId}-license`" text-value="Account &amp; billing" @select="openSettings('license')">
        <KeyRound :size="16" aria-hidden="true" />
        <span class="account-menu-copy"><span>Account &amp; billing</span><small :id="`${descriptionId}-license`">{{ access.plan !== 'pro' && access.status?.proTime ? (access.status.proTime.remainingSeconds > 0 ? `Pro time: ${formatProTime(access.status.proTime.remainingSeconds)} left` : 'Pro time used · Upgrade to Pro') : 'Plan, activation & computer transfer' }}</small></span>
        <ChevronRight :size="12" class="account-menu-arrow" aria-hidden="true" />
      </DropdownMenuItem>
      <DropdownMenuSeparator class="account-menu-divider" />
      <DropdownMenuItem v-if="access.status?.managed && spaces.available.value" class="account-menu-item account-menu-signout" text-value="Switch account" @select="signOut(true)">
        <UsersRound :size="16" aria-hidden="true" /><span>Switch account</span>
      </DropdownMenuItem>
      <DropdownMenuItem class="account-menu-item account-menu-signout" aria-label="Sign out" :aria-describedby="access.status?.managed ? `${descriptionId}-signout` : undefined" text-value="Sign out" @select="signOut()">
        <LogOut :size="16" aria-hidden="true" /><span>Sign out</span>
      </DropdownMenuItem>
      <p v-if="access.status?.managed" :id="`${descriptionId}-signout`" class="account-menu-hint">This computer stays activated.</p>
    </DropdownMenuContent>
  </DropdownMenu>
</template>

<style scoped>
:global(.account-menu[data-slot="dropdown-menu-content"]){width:284px;padding:6px;font-family:inherit}
.account-menu-identity{display:flex;align-items:center;gap:11px;padding:12px 10px 10px;min-width:0}
.account-menu-identity>div{display:grid;gap:3px;min-width:0}
.account-menu-identity strong{font-size:13px;line-height:1.45;font-weight:600;overflow-wrap:anywhere}
.account-menu-identity span{font-size:11px;line-height:1.5;color:var(--text-muted)}
.account-menu-church{display:flex;align-items:center;gap:19px;min-width:0;padding:4px 10px 8px 18px;font-size:12px;line-height:1.45}
.account-menu-church>span:last-child{min-width:0;overflow-wrap:anywhere}
.account-menu .account-menu-divider{margin:6px 8px;background:var(--border-hair)}
.account-menu .account-menu-item{display:grid;grid-template-columns:18px minmax(0,1fr) 12px;gap:10px;min-height:48px;padding:9px 10px;border-radius:var(--radius-control);background:transparent;font-size:12px;line-height:1.4}
.account-menu .account-menu-item:is([data-highlighted],:focus){background:var(--surface-3)}
.account-menu .account-menu-item>svg{width:16px;height:16px;color:var(--text-muted)}
.account-menu-copy{display:grid;gap:3px;min-width:0}
.account-menu-copy>span{font-weight:500}
.account-menu-copy small{font-size:11px;line-height:1.45;color:var(--text-muted)}
.account-menu .account-menu-item>.account-menu-arrow{width:12px;height:12px;color:var(--text-subtle)}
.account-menu .account-menu-signout{min-height:36px;font-weight:500}
.account-menu-hint{margin:0;padding:0 10px 8px 38px;font-size:11px;line-height:1.5;color:var(--text-muted)}
.account-trigger{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex-shrink:0;height:38px;padding:0 7px;border-radius:var(--radius-control);color:var(--text-muted);background:transparent;cursor:pointer}
.account-trigger-header{height:36px;padding:3px 5px;border:1px solid var(--border-hair)}
.account-trigger:hover{color:var(--text-primary);background:var(--bg-hover)}.account-trigger[data-state="open"]{color:var(--accent);background:var(--accent-soft)}.account-trigger:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.account-chevron{opacity:.6}
@media(pointer:coarse){.account-trigger{min-width:44px;min-height:44px}.account-menu .account-menu-signout{min-height:44px}}
</style>
