<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router';
import { LockKeyhole, UserRound } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { api } from '@/lib/api';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import { useAccessStore } from '@/stores/access';
import { useIdentityStore } from '@/stores/identity';
import { useConfirmation } from '@/composables/useConfirmation';
import { useWorkspaceNavigationGuard } from '@/composables/useWorkspaceDock';
import { Notice } from '@/components/ui/notice';

const access = useAccessStore();
const identity = useIdentityStore(), { confirmAction } = useConfirmation();
const name = ref(''), savedName = ref(''), currentPassword = ref(''), newPassword = ref(''), repeatPassword = ref('');
const profileBusy = ref(false), passwordBusy = ref(false), profileError = ref(''), passwordError = ref('');
const profileToastId = 'settings-profile-saved', passwordToastId = 'settings-password-updated';
let alive = true, generation = 0;
const profileDirty = computed(() => name.value !== savedName.value);
const passwordDirty = computed(() => !!(currentPassword.value || newPassword.value || repeatPassword.value));
const dirty = computed(() => profileDirty.value || passwordDirty.value);
const busy = computed(() => profileBusy.value || passwordBusy.value);
const canSave = computed(() => !!identity.me && profileDirty.value && !!name.value.trim() && !busy.value);

function clearPasswords() { currentPassword.value = ''; newPassword.value = ''; repeatPassword.value = ''; }
watch(() => identity.me?.id, () => {
  generation++; profileBusy.value = false; passwordBusy.value = false;
  name.value = savedName.value = identity.me?.displayName ?? ''; clearPasswords();
  profileError.value = ''; passwordError.value = '';
  toast.dismiss(profileToastId); toast.dismiss(passwordToastId);
}, { immediate: true });
watch(() => identity.me?.displayName, value => { if (!profileDirty.value && !profileBusy.value) name.value = savedName.value = value ?? ''; });

async function saveProfile() {
  if (!canSave.value) return;
  const userId = identity.me!.id, request = generation, submitted = name.value.trim();
  profileBusy.value = true; profileError.value = '';
  try {
    const result = await api.updateAccountProfile(submitted);
    if (!alive || request !== generation || identity.me?.id !== userId) return;
    name.value = savedName.value = submitted;
    identity.acceptProfile(result, userId);
    if (alive && request === generation && identity.me?.id === userId) toast.success('Profile saved', { id: profileToastId, description: 'Your display name is updated on this station.', duration: 3200 });
  } catch (error) { if (alive && request === generation) profileError.value = error instanceof Error ? error.message : 'Could not save your profile. Try again.'; }
  finally { if (alive && request === generation) profileBusy.value = false; }
}
async function changePassword() {
  if (!identity.me || busy.value) return;
  passwordError.value = '';
  if (newPassword.value.length < 8) { passwordError.value = 'Use at least 8 characters for your new password.'; return; }
  if (newPassword.value !== repeatPassword.value) { passwordError.value = 'The new passwords do not match.'; return; }
  const userId = identity.me.id, request = generation;
  passwordBusy.value = true;
  try {
    await api.changeAccountPassword(currentPassword.value, newPassword.value);
    if (!alive || request !== generation || identity.me?.id !== userId) return;
    clearPasswords();
    toast.success('Password updated', { id: passwordToastId, description: 'Other sessions have been signed out. You’re still signed in here.', duration: 5000 });
  } catch (error) { if (alive && request === generation) passwordError.value = error instanceof Error ? error.message : 'Could not change your password. Try again.'; }
  finally { if (alive && request === generation) passwordBusy.value = false; }
}
async function mayLeave() {
  if (busy.value) return false;
  if (!dirty.value) return true;
  const discard = await confirmAction({ title: 'Discard account changes?', description: 'Your unsaved profile and password fields will be cleared.', confirmLabel: 'Discard changes', tone: 'danger' });
  if (discard) { name.value = savedName.value; clearPasswords(); }
  return discard;
}
function beforeUnload(event: BeforeUnloadEvent) { if (dirty.value || busy.value) { event.preventDefault(); event.returnValue = ''; } }
useWorkspaceNavigationGuard(mayLeave);
onBeforeRouteLeave(mayLeave);
onBeforeRouteUpdate(mayLeave);
onMounted(() => window.addEventListener('beforeunload', beforeUnload));
onBeforeUnmount(() => { alive = false; generation++; clearPasswords(); window.removeEventListener('beforeunload', beforeUnload); });
</script>

<template>
  <div class="account-profile">
    <form class="settings-section account-profile-section" :aria-busy="profileBusy" @submit.prevent="saveProfile">
      <div class="settings-section-heading">
        <div class="account-profile-heading"><UserRound :size="18" /><h2>Your profile</h2></div>
        <span class="settings-status settings-status-neutral">{{ identity.me?.isAdmin ? 'Administrator' : 'Operator' }}</span>
      </div>
      <div class="settings-fields">
        <label class="settings-field">Display name<input v-model="name" aria-label="Account display name" autocomplete="name" maxlength="60" required :disabled="!identity.me || busy" :aria-invalid="profileError ? true : undefined" :aria-describedby="profileError ? 'settings-profile-error' : 'settings-profile-help'" /></label>
        <label class="settings-field">Username<input :value="identity.me?.username ?? ''" aria-label="Account username" autocomplete="username" aria-describedby="settings-profile-help" readonly /></label>
      </div>
      <p id="settings-profile-help" class="settings-muted account-profile-help">Your display name is saved on this computer. Your sign-in email stays the same.</p>
      <Notice v-if="profileError" id="settings-profile-error" class="settings-message settings-message-error" :message="profileError" />
      <div class="settings-form-footer">
        <p class="settings-muted">{{ profileDirty ? 'You have unsaved changes.' : 'Your personal account on this station.' }}</p>
        <div class="settings-actions">
          <button type="button" class="settings-button settings-button-quiet" :disabled="!profileDirty || busy" @click="name = savedName; profileError = ''">Cancel</button>
          <button class="settings-button settings-button-primary" type="submit" :disabled="!canSave"><SkeletonIndicator v-if="profileBusy" />{{ profileBusy ? 'Saving…' : 'Save profile' }}</button>
        </div>
      </div>
    </form>
    <form class="settings-section account-profile-section" :aria-busy="passwordBusy" @submit.prevent="changePassword">
      <div class="settings-section-heading"><div class="account-profile-heading"><LockKeyhole :size="18" /><h2>Password &amp; sign-in</h2></div></div>
      <p class="settings-muted account-profile-intro">{{ access.status?.managed ? 'Your account password also unlocks this computer offline. Connect to the internet to change it.' : 'Sign in to this station with your password, even without internet.' }}</p>
      <label class="settings-field account-profile-current">Current password<input v-model="currentPassword" type="password" autocomplete="current-password" aria-label="Current account password" maxlength="1024" required :disabled="!identity.me || busy" :aria-describedby="passwordError ? 'settings-password-error' : undefined" /></label>
      <div class="settings-fields account-profile-passwords">
        <label class="settings-field">New password<input v-model="newPassword" type="password" autocomplete="new-password" aria-label="New account password" aria-describedby="settings-password-guidance" minlength="8" maxlength="1024" required :disabled="!identity.me || busy" /><small id="settings-password-guidance" class="settings-muted">At least 8 characters</small></label>
        <label class="settings-field">Confirm new password<input v-model="repeatPassword" type="password" autocomplete="new-password" aria-label="Confirm new account password" :aria-describedby="passwordError ? 'settings-password-error' : undefined" minlength="8" maxlength="1024" required :disabled="!identity.me || busy" /></label>
      </div>
      <Notice v-if="passwordError" id="settings-password-error" class="settings-message settings-message-error" :message="passwordError" />
      <div class="settings-form-footer">
        <p class="settings-muted">Changing your password signs out your other sessions.</p>
        <div class="settings-actions"><button class="settings-button" type="submit" :disabled="!identity.me || busy || !passwordDirty"><SkeletonIndicator v-if="passwordBusy" />{{ passwordBusy ? 'Updating…' : 'Change password' }}</button></div>
      </div>
    </form>
  </div>
</template>

<style scoped>
.account-profile-heading{display:flex;align-items:center;gap:10px;min-width:0}
.account-profile-heading>svg{flex:none;color:var(--text-muted)}
.account-profile input{width:100%}
.account-profile input[readonly]{color:var(--text-muted);background:var(--surface-1)}
.account-profile-help{margin:14px 0 0}
.account-profile-intro{margin:0 0 20px}
.account-profile-current{max-width:calc(50% - 10px)}
.account-profile-passwords{margin-top:18px;align-items:start}
.account-profile .settings-field small{font-size:11px;line-height:1.5}
@media(max-width:760px){.account-profile-current{max-width:none}}
</style>
