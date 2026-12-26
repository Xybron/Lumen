<script setup lang="ts">
import { computed, ref } from 'vue';
import { Camera, LoaderCircle, Upload } from 'lucide-vue-next';
import { Notice } from '@/components/ui/notice';
import { useAccountPhoto } from '@/composables/useAccountPhoto';
import { PICTURE_ACCEPT } from '@/lib/identity/pictures';
import { useIdentityStore } from '@/stores/identity';
import PersonAvatar from './PersonAvatar.vue';
import PhotoCropDialog from './PhotoCropDialog.vue';

/** Your picture, large: the photo you chose, or the one Lumen draws for you. */
const props = defineProps<{ dragging: boolean; disabled: boolean }>();
const identity = useIdentityStore(), { picture, photo, busy, error, unusable, choose, save, remove, cancel } = useAccountPhoto();
const input = ref<HTMLInputElement | null>(null);
const locked = computed(() => props.disabled || busy.value || !identity.me);
function picked(event: Event) {
  const field = event.target as HTMLInputElement, file = field.files?.[0];
  field.value = '';
  if (file) void choose(file);
}
defineExpose({ choose: (file: File) => { if (!locked.value) void choose(file); }, locked });
</script>

<template>
  <div class="account-photo" :aria-busy="busy">
    <button type="button" class="account-photo-picture" :data-dragging="dragging || undefined" :disabled="locked" :aria-label="photo ? 'Replace your photo' : 'Upload your photo'" @click="input?.click()">
      <PersonAvatar :avatar="identity.me?.avatar" :size="132" />
      <span class="account-photo-hint" :data-shown="dragging || busy || undefined"><LoaderCircle v-if="busy" :size="22" class="account-photo-turning" /><Camera v-else :size="22" /></span>
    </button>
    <input ref="input" type="file" :accept="PICTURE_ACCEPT" aria-label="Your photo" :disabled="locked" hidden @change="picked" />
    <div class="account-photo-actions">
      <button type="button" class="settings-button" :disabled="locked" @click="input?.click()"><Upload :size="14" />{{ photo ? 'Replace photo' : 'Upload photo' }}</button>
      <button v-if="photo" type="button" class="settings-button settings-button-quiet" aria-label="Remove photo" :disabled="locked" @click="remove">Remove</button>
    </div>
    <Notice v-if="error && !picture" :message="error"><template v-if="unusable" #actions><button type="button" @click="input?.click()">Choose another photo</button></template></Notice>
    <PhotoCropDialog :picture="picture" :busy="busy" :error="error" @save="save" @another="input?.click()" @cancel="cancel" />
  </div>
</template>

<style scoped>
.account-photo { display: grid; align-content: start; justify-items: center; gap: 18px; min-width: 0; padding-top: 4px; }
.account-photo-picture { position: relative; border-radius: 50%; box-shadow: 0 14px 34px -18px #000a; transition: box-shadow 160ms ease; }
.account-photo-picture[data-dragging] { box-shadow: 0 0 0 5px var(--accent-soft), 0 0 0 1.5px var(--accent); }
.account-photo-picture:disabled { cursor: default; }
.account-photo-hint { position: absolute; inset: 0; display: grid; place-items: center; border-radius: 50%; background: #0c0d0e99; color: #fff; opacity: 0; transition: opacity 140ms ease; }
.account-photo-picture:hover:not(:disabled) .account-photo-hint, .account-photo-picture:focus-visible .account-photo-hint, .account-photo-hint[data-shown] { opacity: 1; }
.account-photo-turning { animation: account-photo-turn 900ms linear infinite; }
.account-photo-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
@keyframes account-photo-turn { to { transform: rotate(360deg); } }
@media (hover: none) { .account-photo-hint:not([data-shown]) { display: none; } }
@media (prefers-reduced-motion: reduce) { .account-photo-picture, .account-photo-hint { transition: none; } .account-photo-turning { animation-duration: 3s; } }
</style>
