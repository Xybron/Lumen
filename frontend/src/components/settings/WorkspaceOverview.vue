<script setup lang="ts">
import { computed } from 'vue';
import { Check, ChevronRight, KeyRound, RefreshCw, WifiOff } from 'lucide-vue-next';
import { LoadingSkeleton, Skeleton, SkeletonIndicator } from '@/components/ui/skeleton';
import { Notice } from '@/components/ui/notice';
import { useFileDrop } from '@/composables/useFileDrop';
import type { WorkspaceProfile } from '@/composables/useWorkspaceProfile';
import { useAccessStore } from '@/stores/access';
import { useConnectivityStore } from '@/stores/connectivity';
import IdentityGlow from '@/components/identity/IdentityGlow.vue';
import WorkspaceLogoField from './WorkspaceLogoField.vue';
import WorkspacePlaces from './WorkspacePlaces.vue';

const props = defineProps<{ profile: WorkspaceProfile; active: boolean }>();
defineEmits<{ open: [section: 'license' | 'offline'] }>();
const access = useAccessStore(), internet = useConnectivityStore();
const { dragging, target } = useFileDrop(file => { void props.profile.chooseLogo(file); }, () => props.profile.canManage && !props.profile.logoBusy && !props.profile.saving);
const plan = computed(() => access.plan === 'pro' ? 'Lumen Pro' : 'Lumen Free');
const hint = computed(() => !props.profile.canManage ? 'A station administrator can change these details.'
  : props.profile.logo ? 'Your logo is added to the notes you share. You can leave it out of a single recap.' : 'A PNG with a see-through background looks best. JPG and WebP work too.');
/** Where the details are kept. They are always on this computer first. */
const kept = computed(() => {
  const sync = props.profile.snapshot?.sync;
  if (sync === 'account') return 'Saved on this computer and in your account';
  if (sync !== 'saving' && sync !== 'waiting') return 'Saved on this computer · works without internet';
  if (internet.internetUnavailable) return 'Saved on this computer · joins your account when you’re online';
  return sync === 'saving' ? 'Saved on this computer · updating your account…' : 'Saved on this computer · not in your account yet';
});
const state = computed(() => props.profile.unsaved ? { tone: 'pending', words: 'Unsaved changes' } : { tone: 'ready', words: kept.value });
</script>

<template>
  <section aria-labelledby="settings-overview-title">
    <div class="settings-heading"><div><p class="settings-eyebrow">Church workspace</p><h1 id="settings-overview-title">Workspace overview</h1><p>Your church’s name and logo, everywhere Lumen shows them.</p></div></div>
    <LoadingSkeleton v-if="profile.loading && !profile.snapshot" label="Loading workspace settings" class="settings-loading"><Skeleton width="45%" :height="20" /><Skeleton width="90%" :height="38" /><Skeleton width="75%" :height="38" /></LoadingSkeleton>
    <form v-if="profile.snapshot" class="settings-section settings-section-first settings-identity" :aria-busy="profile.saving" @submit.prevent="profile.save()" v-bind="target">
      <IdentityGlow v-if="profile.logo" :image="profile.logo" />
      <div class="settings-identity-fields">
        <WorkspaceLogoField :profile="profile" :dragging="dragging" />
        <div class="settings-identity-inputs">
          <label class="settings-field">Church name<input v-model="profile.draft.name" name="churchName" autocomplete="organization" maxlength="80" :disabled="!profile.canManage || profile.saving" required :aria-describedby="profile.error ? 'settings-workspace-error' : undefined" /></label>
          <label class="settings-field">Location <span class="settings-optional">Optional</span><input v-model="profile.draft.location" name="churchLocation" autocomplete="address-level2" maxlength="120" :disabled="!profile.canManage || profile.saving" placeholder="City or branch" /></label>
          <p class="settings-muted">{{ hint }}</p>
        </div>
      </div>
      <div class="settings-form-footer">
        <p class="settings-form-state" :data-dirty="state.tone === 'pending'"><span class="settings-state-dot" />{{ state.words }}</p>
        <div v-if="profile.canManage" class="settings-actions" :class="{ 'settings-actions-idle': !profile.dirty && !profile.saving }">
          <button type="button" class="settings-button settings-button-quiet" :disabled="!profile.dirty || profile.saving" @click="profile.restore()">Cancel</button>
          <button type="submit" class="settings-button settings-button-primary" :disabled="!profile.dirty || !profile.valid || profile.saving || profile.logoBusy"><SkeletonIndicator v-if="profile.saving" /><Check v-else :size="14" />{{ profile.saving ? 'Saving…' : 'Save changes' }}</button>
        </div>
      </div>
    </form>
    <Notice v-if="profile.error" id="settings-workspace-error" class="settings-message settings-message-error" :message="profile.error"><template #actions><button type="button" :disabled="profile.loading || profile.saving" @click="profile.reload()"><RefreshCw :size="12" />{{ profile.conflict ? 'Reload latest settings' : 'Try again' }}</button></template></Notice>
    <WorkspacePlaces v-if="active && profile.snapshot" :name="profile.draft.name" :location="profile.draft.location" :logo="profile.logo" :tile="profile.tile" />
    <div class="overview-links">
      <button type="button" class="settings-section" @click="$emit('open', 'license')"><span class="settings-row-icon"><KeyRound :size="18" /></span><span><strong>{{ plan }}</strong><small>Account &amp; billing</small></span><ChevronRight :size="16" /></button>
      <button type="button" class="settings-section" @click="$emit('open', 'offline')"><span class="settings-row-icon"><WifiOff :size="18" /></span><span><strong>Offline readiness</strong><small>What works without internet</small></span><ChevronRight :size="16" /></button>
    </div>
  </section>
</template>

<style scoped>
.overview-links { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 20px; }
.overview-links > button { display: flex; align-items: center; gap: 13px; min-width: 0; margin: 0; padding: 18px; color: var(--text-muted); text-align: left; transition: background-color 140ms, border-color 140ms; }
.overview-links > button:hover { border-color: var(--border-glow); background: var(--surface-2); }
.overview-links span:not(.settings-row-icon) { flex: 1; min-width: 0; }
.overview-links strong { display: block; color: var(--text-primary); font-size: 13px; font-weight: 500; }
.overview-links small { display: block; margin-top: 3px; font-size: 12px; line-height: 1.5; }
.overview-links > button > svg { flex: none; color: var(--text-subtle); }
@media (max-width: 760px) { .overview-links { grid-template-columns: minmax(0, 1fr); gap: 12px; } }
</style>
