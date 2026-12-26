<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { avatarUrl, type PersonAvatar } from '../../../../shared/avatar.js';

/** Someone's photo, or the picture Lumen draws for them. Their name always stands next to it. */
const props = withDefaults(defineProps<{ avatar?: PersonAvatar | null; size?: number }>(), { avatar: null, size: 28 });
const failed = ref(false);
watch(() => props.avatar?.photo, () => { failed.value = false; });
const source = computed(() => !props.avatar ? '' : props.avatar.photo && !failed.value ? props.avatar.photo : avatarUrl(props.avatar.seed));
</script>

<template>
  <span class="person-avatar" :style="{ '--avatar-size': `${size}px` }" aria-hidden="true"><img v-if="source" :key="source" :src="source" alt="" decoding="async" draggable="false" @error="failed = true" /></span>
</template>

<style scoped>
.person-avatar { display: block; flex: none; width: var(--avatar-size); height: var(--avatar-size); overflow: hidden; border-radius: 50%; background: var(--surface-3); box-shadow: 0 0 0 1px #ffffff1f; }
.person-avatar img { display: block; width: 100%; height: 100%; object-fit: cover; }
</style>
