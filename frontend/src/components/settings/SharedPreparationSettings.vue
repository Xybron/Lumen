<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router';
import { Cloud, Copy, Check, ShieldCheck, UserPlus, ArrowUpRight } from 'lucide-vue-next';
import TeamMembers from '@/components/team/TeamMembers.vue';
import { useTeamStore } from '@/stores/team';
import { useConfirmation } from '@/composables/useConfirmation';
import { useWorkspaceNavigationGuard } from '@/composables/useWorkspaceDock';
import { loadStationWorkspace, type StationWorkspace } from '@/lib/team/workspace';
import '@/styles/team.css';
import { Notice } from '@/components/ui/notice';

const team = useTeamStore(), { confirmAction } = useConfirmation();
const profile = ref(''), savedProfile = ref(''), error = ref(''), notice = ref(''), busy = ref(false);
const station = ref<StationWorkspace | null>(null), stationError = ref('');
const role = ref<'editor' | 'viewer'>('editor'), token = ref(''), expiry = ref(''), copied = ref(false);
let disposed = false, request = 0;
const currentTeam = computed(() => team.teams.find(item => item.id === team.teamId));
const dirty = computed(() => profile.value !== savedProfile.value);
const syncLabel = computed(() => team.cloudUnavailable ? 'Offline · saved drafts remain on this device' : team.replicationReady ? 'Shared drafts are up to date' : team.replicationConnected ? 'Checking shared drafts' : 'Waiting to reconnect');
watch(() => team.profileName, name => { if (!dirty.value) profile.value = savedProfile.value = name || ''; }, { immediate: true });
watch(() => [team.user?.id, team.teamId], () => { request++; token.value = ''; expiry.value = ''; copied.value = false; error.value = ''; notice.value = ''; profile.value = savedProfile.value = team.profileName || ''; });
onBeforeUnmount(() => { disposed = true; request++; window.removeEventListener('beforeunload', beforeUnload); });
onMounted(async () => {
  window.addEventListener('beforeunload', beforeUnload);
  try { await team.init(); } catch { error.value = 'Shared preparation could not be opened. Your local station is still available.'; }
  if (disposed) return;
  try { station.value = await loadStationWorkspace(); } catch { if (!disposed) stationError.value = 'The connection to this station could not be checked.'; }
});
async function mayLeave() {
  if (busy.value) return false;
  if (!dirty.value) return true;
  const discard = await confirmAction({ title: 'Discard profile changes?', description: 'Your shared preparation display name has not been saved.', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' });
  if (discard) profile.value = savedProfile.value;
  return discard;
}
function beforeUnload(event: BeforeUnloadEvent) { if (dirty.value || busy.value) { event.preventDefault(); event.returnValue = ''; } }
useWorkspaceNavigationGuard(mayLeave);
onBeforeRouteLeave(mayLeave);
onBeforeRouteUpdate((to, from) => to.query.section !== from.query.section ? mayLeave() : true);
async function run(action: () => Promise<void>) {
  if (busy.value || team.cloudUnavailable) return;
  const version = ++request; busy.value = true; error.value = ''; notice.value = '';
  try { await action(); } catch (cause) { if (!disposed && version === request) error.value = cause instanceof Error ? cause.message : 'This change could not be saved.'; }
  finally { if (!disposed) busy.value = false; }
}
async function saveProfile() {
  const name = profile.value.trim(), userId = team.user?.id;
  if (!name || name.length > 60) return;
  await run(async () => { await team.setProfile(name); if (!disposed && team.user?.id === userId) { profile.value = savedProfile.value = name; notice.value = 'Shared preparation profile saved.'; } });
}
async function invite() {
  if (team.role !== 'owner') return;
  const userId = team.user?.id, teamId = team.teamId; token.value = ''; copied.value = false;
  await run(async () => { const value = await team.invite(role.value); if (!disposed && team.user?.id === userId && team.teamId === teamId) { token.value = value.token; expiry.value = value.expires_at; } });
}
async function copy() {
  try { await navigator.clipboard.writeText(token.value); copied.value = true; }
  catch { error.value = 'Clipboard access is unavailable. Select and copy the invitation below.'; }
}
</script>

<template>
  <div class="settings-sharing">
    <p v-if="!team.ready" class="sharing-message" role="status">Opening shared preparation…</p>
    <section v-else-if="!team.enabled" class="sharing-section">
      <Cloud :size="24" /><h2>Shared preparation is not connected</h2>
      <p>This optional service lets your team prepare drafts together. Church settings, operator accounts and local production work without it.</p>
    </section>
    <section v-else-if="!team.user" class="sharing-section">
      <h2>Connect your preparation account</h2><p>Sign in to access shared drafts and invitations. This does not replace your operator sign-in on this computer.</p>
      <RouterLink to="/team" class="sharing-button primary">Sign in to shared preparation<ArrowUpRight :size="15" /></RouterLink>
    </section>
    <template v-else>
      <section class="sharing-section">
        <div class="sharing-title"><h2>{{ currentTeam?.name || 'Choose a shared workspace' }}</h2><span class="sharing-tag">Shared preparation</span></div>
        <p>{{ team.user.email }}</p><p class="sharing-status" role="status">{{ syncLabel }}</p>
        <p v-if="team.pendingCount">{{ team.pendingCount }} change(s) are saved here and waiting to sync.</p>
        <div class="sharing-note"><ShieldCheck :size="18" /><span>{{ station?.configured && station.id === team.teamId ? 'This station is connected to the same workspace.' : station?.configured ? 'This computer belongs to a different workspace. Switching shared drafts does not move this station or its live output.' : 'This computer’s local church workspace remains separate from the selected shared drafts. Opening this account never moves your station or its content.' }}</span></div>
        <p v-if="stationError" role="status">{{ stationError }}</p>
        <RouterLink to="/team" class="sharing-button">Open shared drafts<ArrowUpRight :size="15" /></RouterLink>
      </section>
      <form class="sharing-section" @submit.prevent="saveProfile">
        <h2>Your preparation profile</h2><label class="sharing-field">Display name<input v-model="profile" maxlength="60" required autocomplete="name" :disabled="busy" /></label>
        <div class="sharing-actions"><span>Changes apply to your shared preparation account.</span><button class="sharing-button primary" :disabled="team.cloudUnavailable || busy || !dirty || !profile.trim()">{{ busy ? 'Saving…' : 'Save display name' }}</button></div>
      </form>
      <section class="sharing-section">
        <h2>Shared activity</h2><label class="sharing-check"><input type="checkbox" :checked="team.focusMode" @change="team.setFocusMode(($event.target as HTMLInputElement).checked)" /><span><strong>Focus mode</strong><small>Hide teammate cursors and keep your cursor private. Saved drafts continue syncing.</small></span></label>
      </section>
      <section v-if="team.role === 'owner'" class="sharing-section">
        <TeamMembers />
        <form class="sharing-invite" @submit.prevent="invite"><label class="sharing-field">Invitation access<select v-model="role" :disabled="team.cloudUnavailable || busy"><option value="editor">Editor · prepare shared drafts</option><option value="viewer">Viewer · read shared drafts</option></select></label><button class="sharing-button" :disabled="team.cloudUnavailable || busy"><UserPlus :size="15" />Create invitation</button></form>
        <div v-if="token" class="sharing-invitation" data-team-private><label class="sharing-field">Private invitation<textarea :value="token" readonly rows="3" spellcheck="false" @focus="($event.target as HTMLTextAreaElement).select()" /></label><div class="sharing-actions"><span>One use · Expires {{ new Date(expiry).toLocaleString() }}</span><button type="button" class="sharing-button" @click="copy"><Check v-if="copied" :size="15" /><Copy v-else :size="15" />{{ copied ? 'Copied' : 'Copy invitation' }}</button></div></div>
      </section>
      <p v-else class="sharing-message">Ask a workspace owner to change shared preparation access.</p>
      <details class="sharing-section"><summary>Connection details</summary><dl><dt>Shared workspace ID</dt><dd>{{ team.teamId || 'No workspace selected' }}</dd><dt>Station workspace ID</dt><dd>{{ station?.id || 'Unavailable' }}</dd><dt>Sync status</dt><dd>{{ team.syncState }}</dd></dl></details>
    </template>
    <Notice v-if="team.initError || error" class="sharing-error" :message="error || team.initError" /><p v-if="notice" class="sharing-status" role="status">{{ notice }}</p>
  </div>
</template>

<style scoped>
.settings-sharing{min-width:0}.sharing-section{padding:24px 0;border-bottom:1px solid var(--border-hair);display:grid;gap:16px}.sharing-section:first-child{padding-top:0}.sharing-section h2{font-size:15px;font-weight:550;letter-spacing:-.2px}.sharing-section p,.sharing-message{font-size:12px;color:var(--text-muted);line-height:1.7}.sharing-title,.sharing-actions,.sharing-invite{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}.sharing-tag{font-size:11px;color:var(--text-muted);padding:5px 8px;background:var(--surface-2);border-radius:5px}.sharing-field{display:grid;gap:8px;font-size:12px;min-width:0;flex:1}.sharing-field input,.sharing-field select,.sharing-field textarea{width:100%;min-height:40px;padding:10px 12px;background:var(--surface-2);border:1px solid var(--border-hair);border-radius:7px;color:var(--text-primary);font-size:13px}.sharing-field textarea{resize:vertical;overflow-wrap:anywhere}.sharing-actions>span{font-size:11px;color:var(--text-muted);line-height:1.6}.sharing-button{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:10px 14px;min-height:40px;justify-self:start;border:1px solid var(--border-hair);border-radius:7px;font-size:12px;color:var(--text-primary);background:var(--surface-2);text-decoration:none}.sharing-button.primary{background:var(--accent);color:var(--accent-foreground);border-color:var(--accent)}.sharing-button:disabled{opacity:.45;cursor:not-allowed}.sharing-note{display:flex;align-items:flex-start;gap:10px;padding:14px;background:var(--surface-2);border-radius:8px;font-size:12px;line-height:1.7;color:var(--text-muted)}.sharing-note svg{flex-shrink:0;margin-top:2px}.sharing-check{display:flex;align-items:flex-start;gap:12px;font-size:12px}.sharing-check input{accent-color:var(--accent);margin-top:3px}.sharing-check span{display:grid;gap:6px}.sharing-check small{font-size:12px;color:var(--text-muted);line-height:1.6}.sharing-invite{align-items:end;margin-top:10px}.sharing-invitation{display:grid;gap:14px}.sharing-status{font-size:12px;color:var(--status-ready)}.sharing-error{font-size:12px;color:var(--status-live);margin-top:16px}summary{font-size:12px;cursor:pointer;color:var(--text-muted)}dl{display:grid;grid-template-columns:150px minmax(0,1fr);gap:12px;font-size:12px}dt{color:var(--text-muted)}dd{overflow-wrap:anywhere}.settings-sharing :deep(.team-members){border:0;padding:0}.settings-sharing :deep(.team-member select){min-height:40px;padding:10px 12px;font-size:12px}.settings-sharing :deep(.team-member){gap:14px;padding:14px 0}@media(max-width:540px){.sharing-invite{display:grid;grid-template-columns:1fr}dl{grid-template-columns:1fr;gap:6px}.settings-sharing :deep(.team-member){flex-wrap:wrap}}
</style>
