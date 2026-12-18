<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import LoginGate from '@/components/shell/LoginGate.vue';
import ShortsStudioPage from '@/components/shorts/ShortsStudioPage.vue';
import { useIdentityStore } from '@/stores/identity';
import '@/styles/clips.css';
import '@/styles/shorts.css';

const route = useRoute(), identity = useIdentityStore();
const recordingId = computed(() => String(route.params.recordingId ?? ''));
onMounted(() => { void identity.ensureLoaded(); });
</script>

<template>
  <LoginGate v-if="identity.ready && !identity.isAuthenticated" />
  <ShortsStudioPage v-else-if="identity.ready" :key="`${identity.me?.id}:${recordingId}`" :recording-id="recordingId" />
  <main v-else class="clips-app" />
</template>
