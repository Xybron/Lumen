<script setup lang="ts">
import { ref, watch } from 'vue';
import type { ClipShortInfo } from '../../../../shared/clips';
import InfoTip from './InfoTip.vue';
import { parseHashtags, setPost } from '@/lib/short-edits';
import type { ShortMutation } from '@/composables/useShortEditor';

// The words that go out with the video: copied from the export sheet, and the title names the file.
const props = defineProps<{ info: ClipShortInfo; disabled: boolean }>();
const emit = defineEmits<{ edit: [mutation: ShortMutation] }>();
const title = ref(''), caption = ref(''), tags = ref('');
const tagText = (list: readonly string[]) => list.map(tag => `#${tag}`).join(' ');
watch(() => props.info, info => { title.value = info.title; caption.value = info.caption; tags.value = tagText(info.hashtags); }, { immediate: true, deep: true });
function commit(field: 'title' | 'caption' | 'hashtags') {
  const value = { title: title.value, caption: caption.value, hashtags: tags.value }[field];
  const same = field === 'title' ? !value.trim() || value.trim() === props.info.title : field === 'caption' ? value.trim() === props.info.caption : tagText(parseHashtags(value)) === tagText(props.info.hashtags);
  if (same) { if (field === 'title') title.value = props.info.title; else if (field === 'hashtags') tags.value = tagText(props.info.hashtags); return; }
  emit('edit', (_timeline, short, draft) => setPost(short, draft, { [field]: value }));
}
</script>

<template>
  <section class="short-options" aria-labelledby="short-post-heading">
    <div class="short-panel-head"><h2 id="short-post-heading">Post</h2><InfoTip label="About the post" text="Copied with the video when you export. The title names the file." /></div>
    <label class="short-field"><span>Title</span><input v-model="title" class="short-input" maxlength="160" :disabled="disabled" @keydown.enter.prevent="commit('title')" @blur="commit('title')" /></label>
    <label class="short-field"><span>Caption</span><textarea v-model="caption" class="short-input" rows="4" maxlength="2200" :disabled="disabled" @blur="commit('caption')" /></label>
    <label class="short-field"><span>Hashtags</span><input v-model="tags" class="short-input" placeholder="#faith #gratitude" :disabled="disabled" @keydown.enter.prevent="commit('hashtags')" @blur="commit('hashtags')" /></label>
  </section>
</template>
