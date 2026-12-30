<script setup lang="ts">
import { computed, ref } from 'vue';
import { toast } from 'vue-sonner';
import { ArrowDownUp } from 'lucide-vue-next';
import { keys } from '@/lib/platform-keys';
import { useContentStore } from '@/stores/content';
import { useIdentityStore } from '@/stores/identity';

// Off until a team chooses it: a key that goes live at once is not for everyone.
const content = useContentStore(), identity = useIdentityStore();
const on = computed(() => content.content.settings.arrowKeysLive === true), saving = ref(false);
async function toggle() {
  if (saving.value || !identity.can('*', 'author')) return;
  const next = !on.value;
  saving.value = true;
  try {
    // Off leaves no trace in the file, the way it was before this setting.
    if (await content.updateSettings({ arrowKeysLive: next || undefined })) toast.success(next ? 'Up and Down now send live' : 'Up and Down no longer send live', { id: 'settings-live-keys' });
  } finally { saving.value = false; }
}
</script>

<template>
  <div class="settings-section">
    <div class="settings-section-heading"><h2>Live keys</h2><span class="settings-scope">This station</span></div>
    <div class="settings-action-row settings-toggle-row">
      <ArrowDownUp :size="21" />
      <div>
        <h3>Up and Down keys send live</h3>
        <p>On Lyrics, Scripture and Presentation, {{ keys('up') }} and {{ keys('down') }} show the previous or next part, verse or slide at once, like a double-click. Nothing goes live while you type or have a window open.</p>
      </div>
      <button v-if="identity.can('*', 'author')" type="button" role="switch" class="settings-switch" :aria-checked="on" aria-label="Up and Down keys send live" :disabled="saving || content.saving || !content.loaded" @click="toggle">
        <span class="settings-switch-track" aria-hidden="true"><span class="settings-switch-thumb" /></span><span class="settings-switch-state">{{ on ? 'On' : 'Off' }}</span>
      </button>
      <span v-else class="settings-scope">Author access required</span>
    </div>
  </div>
</template>
