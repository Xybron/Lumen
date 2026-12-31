import { ref } from 'vue';
import { until } from '@vueuse/core';
import { createRouter, createWebHistory, START_LOCATION, type RouteLocationNormalized } from 'vue-router';
import { useAccessStore } from '@/stores/access';
import { useIdentityStore } from '@/stores/identity';

const openStudio = () => import('@/views/StudioView.vue');

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/settings', name: 'settings', component: () => import('@/views/SettingsView.vue') },
    { path: '/team', name: 'team', redirect: '/settings' },
    { path: '/media', name: 'media', component: () => import('@/views/MediaLibraryView.vue') },
    { path: '/workflows', name: 'workflows', component: () => import('@/views/WorkflowsView.vue') },
    {
      path: '/recordings',
      name: 'recordings',
      component: () => import('@/views/RecordingsView.vue'),
    },
    {
      path: '/recordings/:recordingId/editor',
      name: 'clip-editor',
      component: () => import('@/views/ClipEditorView.vue'),
    },
    {
      path: '/recordings/:recordingId/shorts',
      name: 'shorts-studio',
      component: () => import('@/views/ShortsStudioView.vue'),
    },
    {
      path: '/recordings/:recordingId/shorts/:shortId',
      name: 'short-editor',
      component: () => import('@/views/ShortEditorView.vue'),
    },
    {
      path: '/studio/multiview',
      name: 'studio-multiview',
      component: () => import('@/views/StudioMultiviewView.vue'),
    },
    {
      path: '/studio',
      name: 'studio',
      component: openStudio,
    },
    {
      path: '/studio/engine',
      name: 'studio-engine',
      component: () => import('@/views/StudioEngineView.vue'),
    },
    {
      path: '/studio/virtual-output',
      name: 'studio-virtual-output',
      component: () => import('@/views/StudioVirtualOutputView.vue'),
    },
    {
      path: '/studio/output/:outputId',
      name: 'studio-output',
      component: () => import('@/views/StudioOutputView.vue'),
    },
    {
      path: '/',
      name: 'dashboard',
      component: () => import('@/views/AppShell.vue'),
    },
    {
      // Bare /live resolves to the first channel as a fallback.
      path: '/live',
      name: 'live',
      component: () => import('@/views/LiveView.vue'),
    },
    {
      // Each channel has its own dedicated projection output.
      path: '/live/:channelId',
      name: 'live-channel',
      component: () => import('@/views/LiveView.vue'),
    },
    {
      // Public mobile page for teammates to contribute media (no login).
      path: '/contribute',
      name: 'contribute',
      component: () => import('@/views/ContributeView.vue'),
    },
    {
      // A destination output that follows the Program bus (or its pinned route).
      path: '/out/:destinationId',
      name: 'output',
      component: () => import('@/views/OutputView.vue'),
    },
    {
      // The Program/Preview switcher operator surface.
      path: '/switch',
      name: 'switch',
      component: () => import('@/views/SwitcherView.vue'),
    },
    {
      // Public page: contribute a camera/screen as a WebRTC source.
      path: '/cam',
      name: 'cam',
      component: () => import('@/views/CameraPublishView.vue'),
    },
  ],
});

/** What a person still waits for before their first page opens: the station, a
 * sign-in or, after signing in where someone else left Studio, the page itself. */
export const launchWaitsFor = ref<'station' | 'sign-in' | 'page' | null>(null);
let latest: RouteLocationNormalized | undefined;

// A fresh launch starts on the person's own page, see `home` in the identity
// store. It opens no page until their role is known, so nobody starts on one
// that turns them away. The channel dock still navigates to the dashboard
// in-session, and explicit channel/media links keep their destination.
router.beforeEach(async (to, from) => {
  latest = to;
  if (from !== START_LOCATION || to.path !== '/' || Object.keys(to.query).length || to.hash) return;
  const access = useAccessStore(), identity = useIdentityStore();
  launchWaitsFor.value = 'station';
  // Most people start in Studio, so load it while the station answers.
  void openStudio().catch(() => { /* Opening the page reports it. */ });
  await until(() => access.admitted).toBe(true);
  await identity.ensureLoaded();
  // Someone who opened another page meanwhile, such as Settings, stays there.
  if (latest === to && !identity.isAuthenticated) {
    launchWaitsFor.value = 'sign-in';
    await until(() => identity.isAuthenticated).toBe(true);
  }
  if (latest === to && identity.home !== to.path) return { path: identity.home, replace: true };
});
router.afterEach((_to, _from, failure) => { if (!failure) launchWaitsFor.value = null; });
