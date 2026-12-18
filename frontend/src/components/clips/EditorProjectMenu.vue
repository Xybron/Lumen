<script setup lang="ts">
import { ref, watch } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { Check, ChevronDown, Copy, Download, Plus } from 'lucide-vue-next';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { ClipDraft } from '../../../../shared/clips';

// The project's name, and every other project made from this recording.
const props = defineProps<{ name: string; recordingName: string; drafts: ClipDraft[]; currentId: string | null; editable: boolean; busy: boolean; canCopy: boolean; original: string | null; location: (id?: string) => RouteLocationRaw }>();
const emit = defineEmits<{ rename: [name: string]; copy: []; create: [] }>();
// Each time the menu opens the field starts from the project's name. While it has focus, a refreshed
// project list never puts the old name back mid-word.
const open = ref(false), typed = ref(props.name), typing = ref(false);
watch(open, value => { if (value) { typing.value = false; typed.value = props.name; } });
watch(() => props.name, name => { if (!typing.value) typed.value = name; });
function rename(event: Event) { const value = (event.target as HTMLInputElement).value.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 120); if (value && value !== props.name) emit('rename', value); else typed.value = props.name; }
function act(event: 'copy' | 'create') { open.value = false; if (event === 'copy') emit('copy'); else emit('create'); }
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button type="button" class="nle-project-trigger" aria-label="Project" :title="name">
        <span class="shorts-recording"><strong>{{ name || 'Clip editor' }}</strong><small>{{ recordingName }}</small></span><ChevronDown :size="14" />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" class="nle-project-menu">
      <label class="short-field"><span>Name</span><input v-model="typed" class="short-input" aria-label="Project name" maxlength="120" :disabled="!editable" @focus="typing = true" @blur="typing = false" @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" @change="rename" /></label>
      <nav class="nle-project-list" aria-label="Projects from this recording">
        <RouterLink v-for="item in drafts" :key="item.id" :to="location(item.id)" class="nle-project-row" :aria-current="item.id === currentId ? 'page' : undefined" data-testid="clip-draft" :data-draft-id="item.id" @click="open = false">
          <span><strong>{{ item.name }}</strong><small>{{ item.format }} · {{ item.ownerName }}{{ item.canEdit ? '' : ' · Read only' }}</small></span><Check v-if="item.id === currentId" :size="14" />
        </RouterLink>
      </nav>
      <div class="nle-project-actions">
        <button type="button" class="clip-button clip-button-quiet" :disabled="busy" @click="act('create')"><Plus :size="13" />New project</button>
        <button type="button" class="clip-button clip-button-quiet" :disabled="busy || !canCopy" @click="act('copy')"><Copy :size="13" />Make a copy</button>
        <a v-if="original" :href="original" class="clip-button clip-button-quiet"><Download :size="13" />Download original</a>
      </div>
    </PopoverContent>
  </Popover>
</template>
