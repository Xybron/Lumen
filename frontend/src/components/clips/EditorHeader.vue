<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import { ArrowLeft, Check, CircleAlert, Download, LockKeyhole, Redo2, Undo2 } from 'lucide-vue-next';
import WorkspaceHeader from '@/components/shell/WorkspaceHeader.vue';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import ShortsModeSwitch from '@/components/shorts/ShortsModeSwitch.vue';
import EditorProjectMenu from './EditorProjectMenu.vue';
import type { ClipDraft } from '../../../../shared/clips';
import { keys as keyLabel } from '@/lib/platform-keys';

defineProps<{
  recordingId: string; recordingName: string; name: string; drafts: ClipDraft[]; currentId: string | null; editable: boolean; busy: boolean; canCopy: boolean;
  original: string | null; location: (id?: string) => RouteLocationRaw; back: RouteLocationRaw; backLabel: string; returnTo: string | null;
  canUndo: boolean; canRedo: boolean; state: string; canExport: boolean;
}>();
const emit = defineEmits<{ undo: []; redo: []; rename: [name: string]; copy: []; create: []; export: [] }>();
</script>

<template>
  <WorkspaceHeader>
    <div class="clips-header-location">
      <RouterLink :to="back" class="clip-icon-button" :aria-label="backLabel" :title="backLabel"><ArrowLeft :size="16" /></RouterLink>
      <EditorProjectMenu :name="name" :recording-name="recordingName" :drafts="drafts" :current-id="currentId" :editable="editable" :busy="busy" :can-copy="canCopy" :original="original" :location="location" @rename="emit('rename', $event)" @copy="emit('copy')" @create="emit('create')" />
    </div>
    <ShortsModeSwitch v-if="recordingId" :recording-id="recordingId" current="edit" :return-to="returnTo" />
    <div class="clips-header-actions">
      <button class="clip-icon-button" aria-label="Undo edit" :title="`Undo · ${keyLabel('mod+z')}`" :disabled="!canUndo" @click="emit('undo')"><Undo2 :size="15" /></button>
      <button class="clip-icon-button" aria-label="Redo edit" :title="`Redo · ${keyLabel('mod+shift+z')}`" :disabled="!canRedo" @click="emit('redo')"><Redo2 :size="15" /></button>
      <span class="shorts-saved clips-draft-state" :data-state="state" role="status">
        <template v-if="state === 'saving' || state === 'pending'"><SkeletonIndicator />Saving</template>
        <template v-else-if="state === 'saved'"><Check :size="14" />Saved</template>
        <template v-else-if="state === 'unsaved'"><CircleAlert :size="14" />Not saved</template>
        <template v-else-if="state === 'read-only'"><LockKeyhole :size="13" />Read only</template>
      </span>
      <button class="clip-button clip-button-primary" data-testid="clip-export" :disabled="!canExport" @click="emit('export')"><Download :size="14" />Export</button>
    </div>
  </WorkspaceHeader>
</template>
