<script setup lang="ts">
import { computed, ref } from 'vue';
import { ImagePlus, LoaderCircle, Upload } from 'lucide-vue-next';
import { Notice } from '@/components/ui/notice';
import { initialsOf } from '@/lib/identity/initials';
import { PICTURE_ACCEPT } from '@/lib/identity/pictures';
import type { WorkspaceProfile } from '@/composables/useWorkspaceProfile';

/** The church's logo, large. Click it, drop a file on it, or use the buttons. */
const props = defineProps<{ profile: WorkspaceProfile; dragging: boolean }>();
const input = ref<HTMLInputElement | null>(null);
const locked = computed(() => !props.profile.canManage || props.profile.logoBusy || props.profile.saving);
function choose(event: Event) {
  const field = event.target as HTMLInputElement, file = field.files?.[0];
  field.value = '';
  if (file) void props.profile.chooseLogo(file);
}
</script>

<template>
  <div class="logo-field" :aria-busy="profile.logoBusy">
    <button type="button" class="logo-tile" :data-empty="!profile.logo || undefined" :data-dragging="dragging || undefined" :disabled="locked"
      :style="profile.logo && profile.tile ? { background: profile.tile } : undefined" :aria-label="profile.logo ? 'Replace church logo' : 'Upload church logo'" @click="input?.click()">
      <Transition name="logo-swap" mode="out-in">
        <img v-if="profile.logo" :key="profile.logo.slice(-48)" :src="profile.logo" alt="Church logo" draggable="false" />
        <span v-else class="logo-initials">{{ initialsOf(profile.draft.name) }}</span>
      </Transition>
      <span v-if="!profile.logoBusy && profile.canManage" class="logo-hint" :data-shown="dragging || undefined"><ImagePlus :size="15" />{{ dragging ? 'Drop to use this logo' : profile.logo ? 'Replace logo' : 'Add your logo' }}</span>
      <span v-if="profile.logoBusy" class="logo-busy" role="status"><LoaderCircle :size="15" />Saving…</span>
    </button>
    <input ref="input" type="file" :accept="PICTURE_ACCEPT" aria-label="Church logo image" :disabled="locked" hidden @change="choose" />
    <div v-if="profile.canManage" class="logo-actions">
      <button type="button" class="settings-button" :disabled="locked" @click="input?.click()"><Upload :size="14" />{{ profile.logo ? 'Replace logo' : 'Upload logo' }}</button>
      <button v-if="profile.logo" type="button" class="settings-button settings-button-quiet" aria-label="Remove logo" :disabled="locked" @click="profile.removeLogo()">Remove</button>
    </div>
    <Notice v-if="profile.logoError" class="logo-problem" tone="error" :message="profile.logoError">
      <template #actions>
        <template v-if="profile.chosen"><button type="button" @click="profile.retryLogo()">Try again</button><button type="button" @click="profile.dropLogo()">{{ profile.saved?.logo ? 'Keep the old one' : 'Cancel' }}</button></template>
        <button v-else type="button" @click="input?.click()">Choose another picture</button>
      </template>
    </Notice>
  </div>
</template>

<style scoped>
.logo-field { display: grid; align-content: start; gap: 14px; min-width: 0; }
.logo-tile { position: relative; display: grid; place-items: center; width: 100%; height: 164px; padding: 26px; overflow: hidden; border: 1px solid var(--border-glow); border-radius: 18px; background: linear-gradient(155deg, var(--surface-3), var(--surface-1) 85%); box-shadow: 0 14px 34px -18px #000a, inset 0 1px 0 #ffffff0d; transition: border-color 160ms ease, box-shadow 160ms ease; }
.logo-tile[data-empty] { border-style: dashed; }
.logo-tile:hover:not(:disabled), .logo-tile[data-dragging] { border-color: color-mix(in srgb, var(--accent) 70%, transparent); }
.logo-tile[data-dragging] { box-shadow: 0 0 0 4px var(--accent-soft); }
.logo-tile:disabled { cursor: default; }
.logo-tile img { display: block; max-width: 100%; max-height: 112px; object-fit: contain; }
.logo-initials { color: var(--text-primary); font-size: 46px; font-weight: 500; letter-spacing: -.5px; line-height: 1; }
.logo-hint, .logo-busy { position: absolute; bottom: 10px; left: 50%; display: inline-flex; align-items: center; gap: 7px; padding: 6px 11px; border-radius: 999px; background: #0c0d0ee0; color: #f4f4f5; font-size: 11px; line-height: 16px; white-space: nowrap; transform: translateX(-50%); transition: opacity 140ms ease; }
.logo-hint { opacity: 0; }
.logo-tile[data-empty] .logo-hint, .logo-tile:hover .logo-hint, .logo-tile:focus-visible .logo-hint, .logo-hint[data-shown] { opacity: 1; }
.logo-busy svg { animation: logo-turn 900ms linear infinite; }
.logo-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.logo-problem { font-size: 12px; }
.logo-swap-enter-active, .logo-swap-leave-active { transition: opacity 140ms ease, transform 180ms ease; }
.logo-swap-enter-from { opacity: 0; transform: scale(.94); }
.logo-swap-leave-to { opacity: 0; }
@keyframes logo-turn { to { transform: rotate(360deg); } }
@media (hover: none) { .logo-tile:not([data-empty]) .logo-hint:not([data-shown]) { display: none; } }
@media (prefers-reduced-motion: reduce) { .logo-tile, .logo-hint, .logo-swap-enter-active, .logo-swap-leave-active { transition: none; } .logo-busy svg { animation-duration: 3s; } }
</style>
