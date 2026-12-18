<script setup lang="ts">
import { computed } from 'vue';
import { Music2, Plus, Upload } from 'lucide-vue-next';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import InfoTip from '@/components/shorts/InfoTip.vue';
import type { ClipSound, ClipWorkspace } from '../../../../shared/clips';
import type { EditorMedia } from '@/composables/useClipEdits';
import { mediaDuration } from '@/lib/media-library';

const props = defineProps<{ workspace: ClipWorkspace | null; sound: ClipSound | undefined; disabled: boolean; importing: boolean; progress: number }>();
const emit = defineEmits<{ sound: [patch: ClipSound]; add: [media: EditorMedia]; import: [] }>();
const items = computed(() => (props.workspace?.assets ?? []).filter(item => item.kind === 'audio').map(item => ({ source: { kind: 'asset' as const, id: item.id }, name: item.name, kind: 'audio' as const, durationMs: item.durationMs })));
const SWITCHES = [
  { key: 'voice', label: 'Clean up voice', tip: 'Cuts rumble and steady background noise from the recorded speech. Applied when you export.' },
  { key: 'loudness', label: 'Even loudness', tip: 'Brings the sound to the level phones and social apps play at. Applied when you export.' },
] as const;
</script>

<template>
  <div class="nle-bin-scroll nle-audio-panel">
    <div v-for="option in SWITCHES" :key="option.key" class="inspector-toggle-row">
      <span>{{ option.label }}<InfoTip :label="`About ${option.label}`" :text="option.tip" /></span>
      <input type="checkbox" role="switch" class="inspector-switch" :aria-label="option.label" :checked="!!sound?.[option.key]" :disabled="disabled" @change="emit('sound', { [option.key]: ($event.target as HTMLInputElement).checked })" />
    </div>
    <button class="clip-button nle-wide-button" :disabled="disabled || importing" @click="emit('import')"><Upload :size="13" />Import music</button>
    <div v-if="importing" class="nle-upload-busy" role="status"><SkeletonIndicator />Importing {{ Math.round(progress * 100) }}%</div>
    <ul class="nle-audio-list" aria-label="Audio">
      <li v-for="item in items" :key="item.source.id">
        <Music2 :size="14" /><strong :title="item.name">{{ item.name }}</strong><small>{{ mediaDuration(item.durationMs) }}</small>
        <button class="clip-icon-button" :aria-label="`Add ${item.name} to main sequence`" title="Add at the playhead" :disabled="disabled" @click="emit('add', item)"><Plus :size="14" /></button>
      </li>
    </ul>
    <p v-if="!items.length" class="nle-empty-note">Music and voiceovers you import appear here.</p>
  </div>
</template>
