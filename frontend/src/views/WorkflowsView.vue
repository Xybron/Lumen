<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { ArrowLeft, ShieldCheck } from 'lucide-vue-next';
import LoginGate from '@/components/shell/LoginGate.vue';
import WorkspaceHeader from '@/components/shell/WorkspaceHeader.vue';
import WorkflowsPage from '@/components/workflow/WorkflowsPage.vue';
import { useContentStore } from '@/stores/content';
import { useIdentityStore } from '@/stores/identity';
import { useStudioStore } from '@/stores/studio';
import '@/styles/workflows.css';

const identity = useIdentityStore(), content = useContentStore(), studio = useStudioStore();
onMounted(() => { void identity.ensureLoaded(); });
watch(() => identity.ready && identity.isAuthenticated, ready => { if (ready) { void content.ensureLoaded(); void studio.ensureLoaded(); } }, { immediate: true });
</script>

<template>
  <LoginGate v-if="identity.ready && !identity.isAuthenticated" />
  <main v-else class="workflows-app" data-testid="workflows">
    <WorkspaceHeader />
    <p v-if="!identity.ready" class="workflow-loading" role="status">Connecting to this station…</p>
    <WorkflowsPage v-else-if="identity.can('*', 'author')" />
    <div v-else class="workflow-none"><ShieldCheck :size="30" /><h2>Author access is required</h2><p>Ask your administrator for author access to work with workflows.</p><RouterLink to="/" class="workflow-push"><ArrowLeft :size="15" />Back to Lumen</RouterLink></div>
  </main>
</template>
