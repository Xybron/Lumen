<script setup lang="ts">
import { Toaster } from '@/components/ui/sonner';
import { useRoute, useRouter } from 'vue-router';
import { computed, defineAsyncComponent, provide, ref, watch } from 'vue';
import { useEventListener, useFullscreen } from '@vueuse/core';
import { toast } from 'vue-sonner';
import ChannelNav from '@/components/shell/ChannelNav.vue';
import { navigateWorkspace, workspaceDockVisible } from '@/composables/useWorkspaceDock';
import SceneShortcutListener from '@/components/studio/SceneShortcutListener.vue';
import TimerStartNotifications from '@/components/timer/TimerStartNotifications.vue';
import TimerEndNotifications from '@/components/timer/TimerEndNotifications.vue';
import TimerWarnings from '@/components/timer/TimerWarnings.vue';
import RemoteShare from '@/components/remote/RemoteShare.vue';
import WorkflowBackstage from '@/components/workflow/WorkflowBackstage.vue';
import StudioMultiviewOverlay from '@/components/studio/StudioMultiviewOverlay.vue';
import ConfirmationDialog from '@/components/shell/ConfirmationDialog.vue';
import NewChannelDialog from '@/components/channel/NewChannelDialog.vue';
import ExportProgressOverlay from '@/components/clips/ExportProgressOverlay.vue';
import BroadcastPanel from '@/components/broadcast/BroadcastPanel.vue';
import BroadcastAlert from '@/components/broadcast/BroadcastAlert.vue';
import SharedOutputsDialog from '@/components/studio/SharedOutputsDialog.vue';
import KeyboardShortcutsDialog from '@/components/shell/KeyboardShortcutsDialog.vue';
import { useIdentityStore } from '@/stores/identity';
import { appFullscreenKey } from '@/composables/useAppFullscreen';
import { sceneShortcutSurfaceBlocked } from '@/lib/studio/scene-shortcuts';
import { mediaReturnPath } from '@/lib/media-navigation';
import { useConnectivityStore } from '@/stores/connectivity';
import { launchWaitsFor } from '@/router';
const WelcomeFlow = defineAsyncComponent(() => import('@/components/onboarding/WelcomeFlow.vue'));
const LoginGate = defineAsyncComponent(() => import('@/components/shell/LoginGate.vue'));
import UpdateBanner from '@/components/shell/UpdateBanner.vue';
import ProUpgradeDialog from '@/components/licensing/ProUpgradeDialog.vue';
import { useAccessStore } from '@/stores/access';
import { useProTimeAlerts } from '@/composables/useProTimeAlerts';
import { useMultiview } from '@/composables/useMultiview';
const route = useRoute(), router = useRouter(), identity = useIdentityStore();
const connectivity = useConnectivityStore();
const access = useAccessStore(), updateHeight = ref(0);
useProTimeAlerts();
const multiview = useMultiview();
const operatorSurface = computed(() => !!launchWaitsFor.value || ['dashboard', 'studio', 'workflows', 'media', 'recordings', 'clip-editor', 'shorts-studio', 'short-editor', 'team', 'settings', 'switch', 'studio-multiview'].includes(String(route.name)));
watch(operatorSurface, active => { if (active) access.start(); else access.stop(); }, { immediate: true });
const accessBlocked = computed(() => operatorSurface.value && !access.admitted);
watch(operatorSurface, active => { if (active) connectivity.start(); else connectivity.stop(); }, { immediate: true });
const studioStatusHeight = ref(44);
const workspaceListeners = computed(() => route.name === 'studio'
  ? { 'status-height': (height: number) => { studioStatusHeight.value = height; } } : {});
const fullscreen = useFullscreen(document.documentElement);
provide(appFullscreenKey, fullscreen);
const separateOutputRoutes = new Set(['live', 'live-channel', 'output', 'studio-output']);
useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (operatorSurface.value && identity.isAuthenticated && (event.metaKey || event.ctrlKey) &&
    event.key === ',' && !event.altKey && !event.shiftKey && !event.repeat && !event.isComposing && !event.defaultPrevented &&
    !document.querySelector('[role="dialog"], [role="alertdialog"]')) {
    event.preventDefault();
    void navigateWorkspace(() => router.push({ name: 'settings', query: { section: 'overview' } }));
    return;
  }
  if (separateOutputRoutes.has(String(route.name)) || !fullscreen.isSupported.value ||
    event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
    event.key.toLowerCase() !== 'f' ||
    sceneShortcutSurfaceBlocked(event.target instanceof Element ? event.target : null, document, false)) return;
  event.preventDefault();
  void fullscreen.toggle().catch(() => toast.error('Fullscreen is unavailable in this window.'));
});
/** The pages with the dock. */
const docked = computed(() => ['dashboard', 'studio', 'workflows', 'media'].includes(String(route.name)));
// Floating production tools belong to the operator session, not the current
// editor. Use the shared operator scope so Media and utility pages cannot leave
// the dock showing an open Multiview whose window has been unmounted.
const floatingMultiviewSurface = computed(() => operatorSurface.value && route.name !== 'studio-multiview');
const canDockMultiview = computed(() => route.name === 'dashboard' && identity.ready && identity.isAuthenticated && identity.can('*', 'author'));
watch(canDockMultiview, eligible => multiview.setDockEligible(eligible), { immediate: true });
watch(updateHeight, height => multiview.setUpdateBannerHeight(height), { immediate: true });
const dockVisible = computed(() => !launchWaitsFor.value && identity.ready && identity.isAuthenticated && docked.value);
watch(dockVisible, visible => { workspaceDockVisible.value = visible; }, { immediate: true });
const preserveStudio = computed(() => docked.value || route.name === 'settings' ||
  (['switch', 'recordings', 'clip-editor', 'shorts-studio', 'short-editor'].includes(String(route.name)) && !!mediaReturnPath(route.query)));
const exportSurface = computed(() => ['dashboard', 'studio', 'workflows', 'media', 'studio-multiview', 'switch', 'recordings', 'clip-editor', 'shorts-studio', 'short-editor'].includes(String(route.name)));
const broadcastSurface = computed(() => identity.ready && identity.isAuthenticated && identity.can('*', 'author') && (exportSurface.value || route.name === 'team'));
</script>

<template>
  <template v-if="accessBlocked"><WelcomeFlow /><ConfirmationDialog /></template>
  <div v-else class="application-surface" :class="{ 'operator-surface':operatorSurface }" :style="{ '--update-banner-height': updateHeight + 'px' }">
  <UpdateBanner v-if="operatorSurface && identity.isAuthenticated" @height="updateHeight=$event"/>
  <div class="application-workspace">
  <LoginGate v-if="launchWaitsFor === 'sign-in'" />
  <p v-else-if="launchWaitsFor === 'station'" class="application-connecting" role="status">Connecting to this station…</p>
  <RouterView v-slot="{ Component }">
    <!-- Keep the decoded Studio monitors available while editing channels or media,
         including the usage destinations opened from Media.
         Other routes and sign-out release the cached workspace. -->
    <KeepAlive :include="preserveStudio && identity.isAuthenticated ? ['StudioView'] : []">
      <component :is="Component" v-on="workspaceListeners" />
    </KeepAlive>
  </RouterView>
  </div>
  <ChannelNav v-if="dockVisible" :studio="route.name === 'studio'" :status-height="studioStatusHeight" />
  <SceneShortcutListener v-if="identity.ready && identity.isAuthenticated && operatorSurface" />
  <template v-if="identity.ready && identity.isAuthenticated && operatorSurface"><TimerStartNotifications /><TimerEndNotifications /><TimerWarnings /></template>
  <template v-if="identity.ready && identity.isAuthenticated && identity.can('*', 'author') && operatorSurface"><RemoteShare /><WorkflowBackstage /></template>
  <KeyboardShortcutsDialog v-if="identity.ready && identity.isAuthenticated && operatorSurface" />
  <StudioMultiviewOverlay v-if="identity.ready && identity.isAuthenticated && identity.can('*', 'author') && floatingMultiviewSurface" />
  <ConfirmationDialog />
  <NewChannelDialog v-if="operatorSurface && identity.isAuthenticated" />
  <ProUpgradeDialog v-if="operatorSurface && identity.isAuthenticated" />
  <ExportProgressOverlay v-if="exportSurface" :visible="exportSurface" />
  <template v-if="broadcastSurface"><BroadcastPanel /><BroadcastAlert /><SharedOutputsDialog /></template>
  <Toaster theme="dark" :position="route.name === 'settings' ? 'top-right' : 'bottom-right'" close-button :class="route.name === 'studio' ? 'studio-toaster' : route.name === 'settings' ? 'settings-toaster' : dockVisible ? 'workspace-toaster' : ''" :style="{ '--studio-status-height': studioStatusHeight + 'px' }" />
  </div>
</template>

<style>
.application-surface,.application-workspace{display:contents}.operator-surface{display:flex;flex-direction:column;height:100dvh;min-height:0;--workspace-height:calc(100dvh - var(--update-banner-height,0px))}.operator-surface>.application-workspace{display:block;flex:1;min-height:0;height:var(--workspace-height)}
/* Only for a slow station: a first page that opens at once must not flash this. */
.application-connecting{display:grid;place-items:center;height:100%;color:var(--text-muted);font-size:12px;animation:application-connecting 0s .6s both}@keyframes application-connecting{from{visibility:hidden}}
</style>
