<script setup lang="ts">
import { ref } from 'vue';
import { Search } from 'lucide-vue-next';
import { SkeletonIndicator } from '@/components/ui/skeleton';

defineProps<{ finding: boolean; disabled: boolean }>();
const emit = defineEmits<{ find: [focus: string] }>();
const focus = ref('');
function submit() { emit('find', focus.value.trim()); }
</script>

<template>
  <form class="shorts-find" @submit.prevent="submit">
    <SkeletonIndicator v-if="finding" />
    <Search v-else :size="22" :stroke-width="1.4" aria-hidden="true" />
    <label for="shorts-find-focus">Find more</label>
    <input id="shorts-find-focus" v-model="focus" maxlength="200" placeholder="Prayer, healing, giving…" :disabled="finding || disabled" />
    <button class="clip-button" type="submit" :disabled="finding || disabled">{{ finding ? 'Finding…' : 'Find' }}</button>
  </form>
</template>
