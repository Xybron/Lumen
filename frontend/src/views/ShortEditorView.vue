<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import LoginGate from '@/components/shell/LoginGate.vue';
import ShortEditorPage from '@/components/shorts/ShortEditorPage.vue';
import { useIdentityStore } from '@/stores/identity';
import '@/styles/clips.css';
import '@/styles/shorts.css';

const route = useRoute(), identity = useIdentityStore();
const recordingId = computed(() => String(route.params.recordingId ?? ''));
const shortId = computed(() => String(route.params.shortId ?? ''));
onMounted(() => { void identity.ensureLoaded(); });
</script>

<template>
  <LoginGate v-if="identity.ready && !identity.isAuthenticated" />
  <ShortEditorPage v-else-if="identity.ready" :key="`${identity.me?.id}:${recordingId}:${shortId}`" :recording-id="recordingId" :short-id="shortId" />
  <main v-else class="clips-app" />
</template>
