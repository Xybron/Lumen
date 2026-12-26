<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { ArrowLeft, ArrowUpRight, Building2, Check, ChevronRight, CircleUserRound, Cloud, FileArchive, HardDrive, KeyRound, Library, Monitor, RefreshCw, Settings2, ShieldCheck, Sparkles, WifiOff } from 'lucide-vue-next';
import WorkspaceHeader from '@/components/shell/WorkspaceHeader.vue';
import LoginGate from '@/components/shell/LoginGate.vue';
import DataTransferDialog from '@/components/data-transfer/DataTransferDialog.vue';
import SettingsDialog from '@/components/dashboard/SettingsDialog.vue';
import LicenseStatus from '@/components/settings/LicenseStatus.vue';
import { useAccessStore } from '@/stores/access';
const access = useAccessStore();
import AccountProfile from '@/components/settings/AccountProfile.vue';
import WorkspaceLogoField from '@/components/settings/WorkspaceLogoField.vue';
import WorkspaceBrandPreview from '@/components/settings/WorkspaceBrandPreview.vue';
import { LoadingSkeleton, Skeleton, SkeletonIndicator } from '@/components/ui/skeleton';
import { useConfirmation } from '@/composables/useConfirmation';
import { useWorkspaceNavigationGuard } from '@/composables/useWorkspaceDock';
import { useIdentityStore } from '@/stores/identity';
import { useContentStore } from '@/stores/content';
import { useStudioStore } from '@/stores/studio';
import { useConnectivityStore } from '@/stores/connectivity';
import { morphOnFadeEnabled } from '@/lib/studio/morph';
import type { BibleVersion, ListeningStatus } from '../../../shared/worship';
import type { WorkspaceSettingsSnapshot } from '../../../shared/workspace-settings';
import '@/styles/settings.css';
import { Notice } from '@/components/ui/notice';

type Section = 'overview' | 'license' | 'offline' | 'data' | 'account';
const route = useRoute(), router = useRouter(), identity = useIdentityStore(), content = useContentStore(), studio = useStudioStore(), connectivity = useConnectivityStore();
const { confirmAction } = useConfirmation();
const sections = [
  { id: 'overview', label: 'Overview', icon: Building2, group: 'Church workspace' },
  { id: 'license', label: 'Account & billing', icon: KeyRound, group: 'Church workspace' },
  { id: 'offline', label: 'Offline readiness', icon: WifiOff, group: 'This computer' },
  { id: 'data', label: 'Data & defaults', icon: HardDrive, group: 'This computer' },
  { id: 'account', label: 'Profile & security', icon: CircleUserRound, group: 'Your account' },
] as const;
const navigation = ['Church workspace', 'This computer', 'Your account'].map(label => ({ label, sections: sections.filter(section => section.group === label) }));
const section = computed<Section>(() => sections.some(item => item.id === route.query.section) ? route.query.section as Section : 'overview');
const currentSection = computed(() => sections.find(item => item.id === section.value)!);
const workspace = ref<WorkspaceSettingsSnapshot | null>(null), loading = ref(false), saving = ref(false), error = ref(''), conflict = ref(false);
const draft = reactive({ name: '', location: '', logo: '' });
const logoBusy=ref(false);
const dirty = computed(() => !!workspace.value && (draft.name !== workspace.value.workspace.name || draft.location !== workspace.value.workspace.location || draft.logo !== (workspace.value.workspace.logo || '')));
const canManage = computed(() => !!identity.me?.isAdmin && workspace.value?.access.canManageWorkspace === true);
const valid = computed(() => !!draft.name.trim() && draft.name.trim().length <= 80 && draft.location.trim().length <= 120 && !/[\u0000-\u001f\u007f]/.test(draft.name + draft.location));
const initials = computed(() => (workspace.value?.workspace.name || 'Church workspace').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase());
const transferOpen = ref(false), defaultsOpen = ref(false), morphSaving = ref(false);
const morphOnFade = computed(() => morphOnFadeEnabled(studio.state));
async function toggleMorphOnFade() {
  if (!identity.can('*', 'author') || morphSaving.value) return;
  morphSaving.value = true;
  try {
    if (!studio.state) await studio.load();
    if (!studio.state) return;
    const next = !morphOnFade.value;
    await studio.setMorphOnFade(next);
    toast.success(next ? 'Smooth source morph enabled' : 'Smooth source morph disabled', {
      id: 'settings-studio-morph',
      description: next ? 'Fade will smoothly move and mask shared sources between scenes.' : 'Fade will use a standard crossfade between scenes.',
      duration: 3000,
    });
  } catch { /* studio store reports errors */ }
  finally { morphSaving.value = false; }
}
const versions = ref<BibleVersion[] | null>(null), listening = ref<ListeningStatus | null>(null), readinessBusy = ref(false), bibleError = ref(''), listeningError = ref('');
const installedVersions = computed(() => versions.value?.filter(version => version.installed).length ?? 0);
const installedModels = computed(() => listening.value?.profiles.filter(model => model.installed) ?? []);
const localConnection = computed(() => connectivity.stationStatus === 'online' ? 'Station connected' : connectivity.stationStatus === 'offline' ? 'Station not responding' : 'Checking station');
const internetConnection = computed(() => connectivity.internetStatus === 'online' ? 'Internet connected' : connectivity.internetStatus === 'offline' ? 'Working offline' : 'Checking internet');
let disposed = false, generation = 0, readController: AbortController | undefined, readinessController: AbortController | undefined;

class SettingsError extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store', ...init, headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } });
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof value?.error === 'string' && value.error.length <= 300 && !/[<>\r\n]/.test(value.error) ? value.error : '';
    throw new SettingsError(detail || (response.status === 403 ? 'You do not have permission to change these settings.' : response.status === 401 ? 'Sign in to the station to continue.' : 'The station could not complete this request. Please try again.'), response.status);
  }
  if (!value) throw new Error('The station returned an incomplete response. Please try again.');
  return value as T;
}
function restoreDraft() { if (workspace.value) { draft.name = workspace.value.workspace.name; draft.location = workspace.value.workspace.location; draft.logo=workspace.value.workspace.logo||''; } }
async function loadWorkspace() {
  readController?.abort(); const controller = new AbortController(); readController = controller;
  const token = ++generation, userId = identity.me?.id; if (!userId) return;
  loading.value = true; error.value = ''; conflict.value = false;
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const value = await request<WorkspaceSettingsSnapshot>('/api/settings/workspace', { signal: controller.signal });
    if (!disposed && token === generation && userId === identity.me?.id) { workspace.value = value; restoreDraft(); }
  } catch (cause) { if (!disposed && token === generation) error.value = controller.signal.aborted ? 'The station did not respond. Check the connection and try again.' : (cause as Error).message; }
  finally { clearTimeout(timeout); if (!disposed && token === generation) loading.value = false; }
}
async function reloadWorkspace() {
  if (saving.value || dirty.value && !await confirmAction({ title: 'Reload workspace settings?', description: 'Your unsaved changes will be replaced with the latest settings from this station.', confirmLabel: 'Reload settings', cancelLabel: 'Keep editing' })) return;
  await loadWorkspace();
}
async function saveWorkspace() {
  if (!canManage.value || !valid.value || !dirty.value || saving.value || logoBusy.value || !workspace.value) return;
  saving.value = true; error.value = ''; conflict.value = false;
  const token = generation, userId = identity.me?.id;
  try {
    const value = await request<WorkspaceSettingsSnapshot>('/api/settings/workspace', { method: 'PATCH', body: JSON.stringify({ revision: workspace.value.workspace.revision, name: draft.name.trim(), location: draft.location.trim(), logo: draft.logo }), signal: AbortSignal.timeout(10000) });
    if (!disposed && token === generation && userId === identity.me?.id) { workspace.value = value; restoreDraft(); toast.success('Workspace saved', { id: 'settings-workspace-saved', description: 'Church details are up to date on this station.', duration: 3500 }); }
  } catch (cause) { if (!disposed && token === generation) { error.value = (cause as Error).name === 'TimeoutError' ? 'The save could not be confirmed. Reload the latest settings before trying again.' : (cause as Error).message; conflict.value = cause instanceof SettingsError && cause.status === 409; } }
  finally { if (!disposed && token === generation) saving.value = false; }
}
async function loadReadiness() {
  if (readinessBusy.value || !identity.isAuthenticated) return;
  readinessController?.abort(); const controller = new AbortController(); readinessController = controller;
  const userId = identity.me?.id; readinessBusy.value = true; bibleError.value = ''; listeningError.value = '';
  const timeout = setTimeout(() => controller.abort(), 10000);
  const results = await Promise.allSettled([
    request<BibleVersion[]>('/api/worship/versions', { signal: controller.signal }),
    request<ListeningStatus>('/api/worship/listening/status', { signal: controller.signal }),
  ]);
  clearTimeout(timeout);
  if (disposed || userId !== identity.me?.id || readinessController !== controller) return;
  if (results[0].status === 'fulfilled') versions.value = results[0].value; else bibleError.value = 'Bible availability could not be checked.';
  if (results[1].status === 'fulfilled') listening.value = results[1].value; else listeningError.value = 'Listening model availability could not be checked.';
  readinessBusy.value = false;
}
function selectSection(value: Section) { void router.replace({ query: { section: value } }); }
async function selectMobileSection(event: Event) {
  const picker = event.target as HTMLSelectElement;
  try { await router.replace({ query: { section: picker.value } }); }
  finally { picker.value = section.value; }
}
async function mayLeave() {
  if (saving.value) return false;
  if (!dirty.value) return true;
  if (!await confirmAction({ title: 'Leave unsaved workspace changes?', description: 'Save your church details before leaving to keep these changes.', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' })) return false;
  restoreDraft(); return true;
}
function beforeUnload(event: BeforeUnloadEvent) { if (dirty.value || saving.value) { event.preventDefault(); event.returnValue = ''; } }
useWorkspaceNavigationGuard(mayLeave);
onBeforeRouteLeave(mayLeave);
watch(() => identity.me?.id, id => {
  generation++; readController?.abort(); readinessController?.abort(); toast.dismiss('settings-workspace-saved'); workspace.value = null; versions.value = null; listening.value = null; draft.name = ''; draft.location = ''; draft.logo = ''; saving.value = false; readinessBusy.value = false;
  transferOpen.value = false; defaultsOpen.value = false;
  if (id) { void loadWorkspace(); void content.ensureLoaded(); if (section.value === 'offline') void loadReadiness(); if (section.value === 'data' && identity.can('*', 'author')) void studio.ensureLoaded(); }
}, { immediate: true });
watch(section, value => {
  if (value === 'offline' && !versions.value && !listening.value) void loadReadiness();
  if (value === 'data' && identity.can('*', 'author')) void studio.ensureLoaded();
});
watch(dirty, value => { if (value) toast.dismiss('settings-workspace-saved'); });
onMounted(() => { void identity.ensureLoaded(); window.addEventListener('beforeunload', beforeUnload); });
onBeforeUnmount(() => { disposed = true; generation++; readController?.abort(); readinessController?.abort(); window.removeEventListener('beforeunload', beforeUnload); });
</script>

<template>
  <LoginGate v-if="identity.ready && !identity.isAuthenticated" />
  <div v-else class="lumen-shell settings-app">
    <WorkspaceHeader />
    <div class="settings-layout">
      <aside class="settings-sidebar" aria-label="Settings navigation">
        <!-- Hidden until the role is known, so its label never changes in front of people. -->
        <RouterLink :to="identity.home" class="settings-back" :class="{ invisible: !identity.ready && identity.home === '/' }"><ArrowLeft :size="14" />{{ identity.home === '/studio' ? 'Back to Studio' : 'Back to channels' }}</RouterLink>
        <div class="settings-workspace-identity"><span class="settings-monogram">{{ initials }}</span><div><strong>{{ workspace?.workspace.name || 'Church workspace' }}</strong><small>Workspace settings</small></div></div>
        <nav aria-label="Settings sections"><div v-for="group in navigation" :key="group.label" class="settings-nav-group"><p>{{ group.label }}</p><button v-for="item in group.sections" :key="item.id" type="button" class="settings-nav-item" :aria-current="section === item.id ? 'page' : undefined" :data-settings-section="item.id" @click="selectSection(item.id)"><span class="settings-nav-icon"><component :is="item.icon" :size="16" /></span><span>{{ item.label }}</span><span v-if="item.id === 'overview' && dirty" class="settings-unsaved-dot" aria-label="Unsaved changes" /></button></div></nav>
        <label class="settings-mobile-navigation">Settings section<select aria-label="Settings section" :value="section" @change="selectMobileSection"><optgroup v-for="group in navigation" :key="group.label" :label="group.label"><option v-for="item in group.sections" :key="item.id" :value="item.id">{{ item.label }}{{ item.id === 'overview' && dirty ? ' · Unsaved changes' : '' }}</option></optgroup></select></label>
        <div class="settings-station" :data-connected="connectivity.stationStatus === 'online'"><Monitor :size="16" /><div><strong>This computer</strong><small>{{ localConnection }}</small></div></div>
      </aside>
      <main class="settings-main" :aria-label="currentSection.label">
        <section v-show="section === 'overview'" aria-labelledby="settings-overview-title">
          <div class="settings-heading"><div><p class="settings-eyebrow">Church workspace</p><h1 id="settings-overview-title">Workspace overview</h1><p>Your church identity and workspace license.</p></div><span class="settings-status settings-status-neutral"><Monitor :size="14" />{{ workspace?.workspace.mode === 'provisioned' ? 'Connected workspace' : 'Local workspace' }}</span></div>
          <LoadingSkeleton v-if="loading && !workspace" label="Loading workspace settings" class="settings-loading"><Skeleton width="45%" :height="20" /><Skeleton width="90%" :height="38" /><Skeleton width="75%" :height="38" /></LoadingSkeleton>
          <form v-if="workspace" class="settings-section" :aria-busy="saving" @submit.prevent="saveWorkspace">
            <div class="settings-section-heading"><div class="settings-section-title"><span class="settings-section-icon"><Building2 :size="18" /></span><div><h2>Church branding</h2><p>Your identity on sermon notes.</p></div></div><span class="settings-scope"><HardDrive :size="13" />Saved locally</span></div>
            <div class="settings-branding-layout">
              <div class="settings-branding-fields">
                <label class="settings-field">Church name<input v-model="draft.name" name="churchName" autocomplete="organization" maxlength="80" :disabled="!canManage || saving" required :aria-describedby="error ? 'settings-workspace-error' : undefined" /></label>
                <label class="settings-field">Location <span class="settings-optional">Optional</span><input v-model="draft.location" name="churchLocation" autocomplete="address-level2" maxlength="120" :disabled="!canManage || saving" placeholder="City or branch" /></label>
                <WorkspaceLogoField v-model="draft.logo" :disabled="!canManage||saving" @busy="logoBusy=$event" />
                <p class="settings-muted">Used automatically on Notes images and PDFs. You can hide it for individual recaps.</p>
              </div>
              <WorkspaceBrandPreview v-if="section==='overview'" :name="draft.name" :logo="draft.logo" />
            </div>
            <div class="settings-form-footer"><p v-if="!canManage" class="settings-muted">A station administrator can update these details.</p><p v-else class="settings-form-state" :data-dirty="dirty"><span class="settings-state-dot" />{{ dirty ? 'Unsaved changes' : 'Available offline' }}</p><div v-if="canManage" class="settings-actions"><button type="button" class="settings-button settings-button-quiet" :disabled="!dirty || saving || logoBusy" @click="restoreDraft">Cancel</button><button type="submit" class="settings-button settings-button-primary" :disabled="!dirty || !valid || saving || logoBusy"><SkeletonIndicator v-if="saving" /><Check v-else :size="14" />{{ saving ? 'Saving…' : 'Save changes' }}</button></div></div>
          </form>
          <Notice v-if="error" id="settings-workspace-error" class="settings-message settings-message-error" :message="error"><template #actions><button type="button" :disabled="loading || saving" @click="reloadWorkspace"><RefreshCw :size="12" />{{ conflict ? 'Reload latest settings' : 'Try again' }}</button></template></Notice>
          <div class="settings-section settings-section-links"><div class="settings-section-heading"><div><h2>Your workspace</h2><p>One church workspace. One station account.</p></div></div><div class="settings-link-list"><button type="button" class="settings-link-row" @click="selectSection('license')"><span class="settings-row-icon"><KeyRound :size="18" /></span><span><strong>Account &amp; billing</strong><small>Your workspace plan and Pro access.</small></span><ChevronRight :size="16" /></button><button type="button" class="settings-link-row" @click="selectSection('offline')"><span class="settings-row-icon"><WifiOff :size="18" /></span><span><strong>Offline readiness</strong><small>Check what’s ready without an internet connection.</small></span><ChevronRight :size="16" /></button></div></div>
        </section>


        <section v-show="section === 'license'" aria-labelledby="settings-license-title">
          <div class="settings-heading"><div><p class="settings-eyebrow">Church workspace</p><h1 id="settings-license-title">Account &amp; billing</h1><p>Manage your workspace plan and access.</p></div></div>
          <LicenseStatus />
        </section>


        <section v-show="section === 'offline'" aria-labelledby="settings-offline-title">
          <div class="settings-heading"><div><p class="settings-eyebrow">This computer</p><h1 id="settings-offline-title">Offline readiness</h1><p>Know what is available before the service begins.</p></div><button type="button" class="settings-button" :disabled="readinessBusy || connectivity.checking" @click="loadReadiness(); connectivity.refresh()"><SkeletonIndicator v-if="readinessBusy || connectivity.checking" /><RefreshCw v-else :size="14" />Check again</button></div>
          <div class="settings-connectivity"><div><Monitor :size="19" /><span><strong>{{ localConnection }}</strong><small>Connection to this production computer</small></span></div><div><component :is="connectivity.internetUnavailable ? WifiOff : Cloud" :size="19" /><span><strong>{{ internetConnection }}</strong><small>Cloud services and online destinations</small></span></div></div>
          <div v-if="connectivity.stationStatus === 'offline'" class="settings-message settings-message-error" role="status"><p>This device can’t reach the Lumen station, so settings and live controls are paused until it answers. If this lasts more than a minute, quit and reopen Lumen on the production computer.</p></div>
          <div class="settings-section"><div class="settings-section-heading"><h2>Available locally</h2><span class="settings-scope">Uses this station’s files and devices</span></div><div class="settings-readiness-row"><span><strong>Studio, projection &amp; recording</strong><small>Use connected displays, cameras, and audio devices.</small></span><span class="settings-status">Works without internet</span></div><div class="settings-readiness-row"><span><strong>Notes, songs &amp; media</strong><small>Saved notes and content already stored on this station.</small></span><span class="settings-status">Local content</span></div><div class="settings-readiness-row"><span><strong>Bible editions</strong><small>{{ bibleError || (versions ? 'Installed editions are available without internet.' : 'Checking the local Bible library…') }}</small></span><span class="settings-status" :class="{ 'settings-status-neutral': bibleError || !versions || !installedVersions }">{{ bibleError ? 'Not checked' : versions ? `${installedVersions} installed` : 'Checking…' }}</span></div><div class="settings-readiness-row"><span><strong>Local Scripture listening</strong><small>{{ listeningError || (listening ? installedModels.length ? installedModels.map(model => model.label).join(', ') : 'Install a local speech model in listening settings before going offline.' : 'Checking installed speech models…') }}</small></span><span class="settings-status" :class="{ 'settings-status-neutral': listeningError || !listening || !installedModels.length }">{{ listeningError ? 'Not checked' : listening ? installedModels.length ? 'Model installed' : 'Setup needed' : 'Checking…' }}</span></div><div class="settings-readiness-row"><span><strong>Remote control on this network</strong><small>Phones that are already connected keep working. Opening a remote link needs internet, or this computer’s own address.</small></span><span class="settings-status settings-status-neutral">Local network required</span></div></div>
          <div class="settings-section"><div class="settings-section-heading"><h2>Needs internet</h2><span class="settings-scope">{{ connectivity.internetUnavailable ? 'Unavailable while offline' : 'Requires a working connection' }}</span></div><div class="settings-readiness-row"><span><strong>Cloud listening &amp; AI assistance</strong><small>Use an installed local listening model when cloud recognition is unavailable.</small></span><Cloud :size="16" /></div><div class="settings-readiness-row"><span><strong>Online streaming &amp; downloads</strong><small>Local recording and downloaded media remain available.</small></span><Cloud :size="16" /></div></div>
          <div class="settings-notice"><WifiOff :size="19" /><p>Before a service, rehearse with internet disconnected. Keep the local network connected if you use phone controls, and make sure your media and Bible editions are already on this computer.</p></div>
        </section>

        <section v-show="section === 'data'" aria-labelledby="settings-data-title">
          <div class="settings-heading"><div><p class="settings-eyebrow">This computer</p><h1 id="settings-data-title">Data &amp; defaults</h1><p>Manage this station’s library and presentation defaults.</p></div></div>
          <div class="settings-section settings-section-first"><div class="settings-section-heading"><h2>Library &amp; recovery</h2></div><div class="settings-action-row"><FileArchive :size="21" /><div><h3>Export, import &amp; clear data</h3><p>Choose what to include in a Lumen archive, or review an archive before importing. Clearing data requires a separate review.</p></div><button v-if="identity.can('*', 'author')" type="button" class="settings-button" @click="transferOpen = true">Open data settings<ArrowUpRight :size="14" /></button><span v-else class="settings-scope">Administrator or author access required</span></div></div>
          <div class="settings-section"><div class="settings-section-heading"><h2>Studio transitions</h2><span class="settings-scope">This station</span></div><div class="settings-action-row settings-toggle-row"><Sparkles :size="21" /><div><h3>Morph shared sources on Fade</h3><p>When fading between scenes that share a camera, screen, media, or channel, smoothly move and mask it into the new layout instead of cross-fading two copies.</p></div><button v-if="identity.can('*', 'author')" type="button" role="switch" class="settings-switch" :aria-checked="morphOnFade" aria-label="Morph shared sources on Fade" :disabled="morphSaving || !!studio.saving" @click="toggleMorphOnFade"><span class="settings-switch-track" aria-hidden="true"><span class="settings-switch-thumb" /></span><span class="settings-switch-state">{{ morphOnFade ? 'On' : 'Off' }}</span></button><span v-else class="settings-scope">Author access required</span></div></div>
          <div class="settings-section"><div class="settings-section-heading"><h2>Presentation defaults</h2><span class="settings-scope">This station</span></div><div class="settings-action-row"><Settings2 :size="21" /><div><h3>Timing &amp; typography</h3><p>Default slide duration, transitions, countdowns, and presentation fonts.</p></div><button v-if="identity.can('*', 'author')" type="button" class="settings-button" @click="defaultsOpen = true">Edit defaults<ArrowUpRight :size="14" /></button><span v-else class="settings-scope">Author access required</span></div></div>
          <div class="settings-notice"><Library :size="19" /><p>Workspace settings do not move your station’s media, notes, or recordings. Keep a current archive somewhere separate from this computer.</p></div>
        </section>

        <section v-show="section === 'account'" aria-labelledby="settings-account-title">
          <div class="settings-heading"><div><p class="settings-eyebrow">Your account</p><h1 id="settings-account-title">Profile &amp; security</h1><p>The account used on this station.</p></div><span class="settings-status"><ShieldCheck :size="14" />{{ access.status?.managed ? 'Church account' : 'Local sign-in' }}</span></div>
          <AccountProfile v-if="identity.isAuthenticated" />
        </section>
      </main>
    </div>
    <DataTransferDialog v-if="identity.can('*', 'author')" v-model:open="transferOpen" />
    <SettingsDialog v-if="identity.can('*', 'author')" v-model:open="defaultsOpen" />
  </div>
</template>
