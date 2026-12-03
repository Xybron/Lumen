<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowLeft, ShieldCheck } from 'lucide-vue-next';
import WorkspaceHeader from '@/components/shell/WorkspaceHeader.vue';
import LoginGate from '@/components/shell/LoginGate.vue';
import MediaImageBrowser from '@/components/media/MediaImageBrowser.vue';
import { useIdentityStore } from '@/stores/identity';
import { useContentStore } from '@/stores/content';
import { workspaceDockVisible } from '@/composables/useWorkspaceDock';
import '@/styles/media-library.css';

const identity = useIdentityStore(), content = useContentStore(), route = useRoute();
const initialAssetId = computed(() => typeof route.query.asset === 'string' ? route.query.asset : '');
onMounted(() => { void identity.ensureLoaded(); });
watch(() => identity.ready && identity.isAuthenticated, ready => { if (ready) void content.ensureLoaded(); }, { immediate: true });
</script>

<template>
  <LoginGate v-if="identity.ready && !identity.isAuthenticated" />
  <main v-else class="media-app" :class="{ 'media-with-dock': workspaceDockVisible }" data-testid="media-library">
    <WorkspaceHeader />
    <div class="media-page-scroll">
      <p v-if="!identity.ready" class="media-help" role="status">Connecting to this station…</p>
      <MediaImageBrowser v-else-if="identity.can('*', 'author')" :initial-asset-id="initialAssetId" />
      <div v-else class="media-access-message"><ShieldCheck :size="30" /><h1>Author access is required</h1><p>Ask your administrator for author access to manage the station’s media library.</p><RouterLink to="/" class="media-button"><ArrowLeft :size="15" />Back to Lumen</RouterLink></div>
    </div>
  </main>
</template>
