<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { ArrowLeft, ArrowUpRight, Building2, CircleUserRound, Cloud, FileArchive, HardDrive, KeyRound, Library, Monitor, RefreshCw, Settings2, ShieldCheck, Sparkles, WifiOff } from 'lucide-vue-next';
import WorkspaceHeader from '@/components/shell/WorkspaceHeader.vue';
import LoginGate from '@/components/shell/LoginGate.vue';
import DataTransferDialog from '@/components/data-transfer/DataTransferDialog.vue';
import SettingsDialog from '@/components/dashboard/SettingsDialog.vue';
import LicenseStatus from '@/components/settings/LicenseStatus.vue';
import { useAccessStore } from '@/stores/access';
const access = useAccessStore();
import AccountProfile from '@/components/settings/AccountProfile.vue';
import WorkspaceOverview from '@/components/settings/WorkspaceOverview.vue';
import LiveKeysSetting from '@/components/settings/LiveKeysSetting.vue';
import WorkspaceMark from '@/components/identity/WorkspaceMark.vue';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import { useWorkspaceNavigationGuard } from '@/composables/useWorkspaceDock';
import { useWorkspaceProfile } from '@/composables/useWorkspaceProfile';
import { settingsRequest } from '@/lib/settings-request';
import { useIdentityStore } from '@/stores/identity';
import { useContentStore } from '@/stores/content';
import { useStudioStore } from '@/stores/studio';
import { useConnectivityStore } from '@/stores/connectivity';
import { useWorkspaceBrandStore } from '@/stores/workspace-brand';
import { morphOnFadeEnabled } from '@/lib/studio/morph';
import type { BibleVersion, ListeningStatus } from '../../../shared/worship';
import '@/styles/settings.css';

type Section = 'overview' | 'license' | 'offline' | 'data' | 'account';
const route = useRoute(), router = useRouter(), identity = useIdentityStore(), content = useContentStore(), studio = useStudioStore(), connectivity = useConnectivityStore(), brand = useWorkspaceBrandStore();
const profile = useWorkspaceProfile();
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
let disposed = false, readinessController: AbortController | undefined;
async function loadReadiness() {
  if (readinessBusy.value || !identity.isAuthenticated) return;
  readinessController?.abort(); const controller = new AbortController(); readinessController = controller;
  const userId = identity.me?.id; readinessBusy.value = true; bibleError.value = ''; listeningError.value = '';
  const timeout = setTimeout(() => controller.abort(), 10000);
  const results = await Promise.allSettled([
    settingsRequest<BibleVersion[]>('/api/worship/versions', { signal: controller.signal }),
    settingsRequest<ListeningStatus>('/api/worship/listening/status', { signal: controller.signal }),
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
function beforeUnload(event: BeforeUnloadEvent) { if (profile.unsaved || profile.saving) { event.preventDefault(); event.returnValue = ''; } }
useWorkspaceNavigationGuard(profile.mayLeave);
onBeforeRouteLeave(profile.mayLeave);
watch(() => identity.me?.id, id => {
  readinessController?.abort(); versions.value = null; listening.value = null; readinessBusy.value = false;
  transferOpen.value = false; defaultsOpen.value = false;
  if (id) { void content.ensureLoaded(); if (section.value === 'offline') void loadReadiness(); if (section.value === 'data' && identity.can('*', 'author')) void studio.ensureLoaded(); }
}, { immediate: true });
watch(section, value => {
  if (value === 'offline' && !versions.value && !listening.value) void loadReadiness();
  if (value === 'data' && identity.can('*', 'author')) void studio.ensureLoaded();
});
onMounted(() => { brand.start(); void identity.ensureLoaded(); window.addEventListener('beforeunload', beforeUnload); });
onBeforeUnmount(() => { disposed = true; readinessController?.abort(); window.removeEventListener('beforeunload', beforeUnload); });
</script>

<template>
  <LoginGate v-if="identity.ready && !identity.isAuthenticated" />
  <div v-else class="lumen-shell settings-app">
    <WorkspaceHeader />
    <div class="settings-layout">
      <aside class="settings-sidebar" aria-label="Settings navigation">
        <!-- Hidden until the role is known, so its label never changes in front of people. -->
        <RouterLink :to="identity.home" class="settings-back" :class="{ invisible: !identity.ready && identity.home === '/' }"><ArrowLeft :size="14" />{{ identity.home === '/studio' ? 'Back to Studio' : 'Back to channels' }}</RouterLink>
        <div class="settings-workspace-identity"><WorkspaceMark :name="profile.saved?.name || brand.name" :logo="profile.snapshot ? profile.logo : brand.brand.logo" :tile="profile.snapshot ? profile.tile : brand.brand.tile" :size="42" /><div><strong>{{ profile.saved?.name || brand.name }}</strong><small>{{ (profile.saved ?? brand.brand).location || 'Workspace settings' }}</small></div></div>
        <nav aria-label="Settings sections"><div v-for="group in navigation" :key="group.label" class="settings-nav-group"><p>{{ group.label }}</p><button v-for="item in group.sections" :key="item.id" type="button" class="settings-nav-item" :aria-current="section === item.id ? 'page' : undefined" :data-settings-section="item.id" @click="selectSection(item.id)"><span class="settings-nav-icon"><component :is="item.icon" :size="16" /></span><span>{{ item.label }}</span><span v-if="item.id === 'overview' && profile.unsaved" class="settings-unsaved-dot" aria-label="Unsaved changes" /></button></div></nav>
        <label class="settings-mobile-navigation">Settings section<select aria-label="Settings section" :value="section" @change="selectMobileSection"><optgroup v-for="group in navigation" :key="group.label" :label="group.label"><option v-for="item in group.sections" :key="item.id" :value="item.id">{{ item.label }}{{ item.id === 'overview' && profile.unsaved ? ' · Unsaved changes' : '' }}</option></optgroup></select></label>
        <div class="settings-station" :data-connected="connectivity.stationStatus === 'online'"><Monitor :size="16" /><div><strong>This computer</strong><small>{{ localConnection }}</small></div></div>
      </aside>
      <main class="settings-main" :aria-label="currentSection.label">
        <WorkspaceOverview v-show="section === 'overview'" :profile="profile" :active="section === 'overview'" @open="selectSection" />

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
          <LiveKeysSetting />
          <div class="settings-section"><div class="settings-section-heading"><h2>Presentation defaults</h2><span class="settings-scope">This station</span></div><div class="settings-action-row"><Settings2 :size="21" /><div><h3>Timing &amp; typography</h3><p>Default slide duration, transitions, countdowns, and presentation fonts.</p></div><button v-if="identity.can('*', 'author')" type="button" class="settings-button" @click="defaultsOpen = true">Edit defaults<ArrowUpRight :size="14" /></button><span v-else class="settings-scope">Author access required</span></div></div>
          <div class="settings-notice"><Library :size="19" /><p>Workspace settings do not move your station’s media, notes, or recordings. Keep a current archive somewhere separate from this computer.</p></div>
        </section>

        <section v-show="section === 'account'" aria-labelledby="settings-account-title">
          <div class="settings-heading"><div><p class="settings-eyebrow">Your account</p><h1 id="settings-account-title">Profile &amp; security</h1><p>Your picture, name and password.</p></div><span class="settings-status"><ShieldCheck :size="14" />{{ access.status?.managed ? 'Church account' : 'Local sign-in' }}</span></div>
          <AccountProfile v-if="identity.isAuthenticated" />
        </section>
      </main>
    </div>
    <DataTransferDialog v-if="identity.can('*', 'author')" v-model:open="transferOpen" />
    <SettingsDialog v-if="identity.can('*', 'author')" v-model:open="defaultsOpen" />
  </div>
</template>
