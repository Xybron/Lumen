<script setup lang="ts">
import { computed } from 'vue';
import { LoaderCircle, Sparkles } from 'lucide-vue-next';
import type { SocialContent } from '../../../../shared/recap.js';
import ProBadge from '@/components/licensing/ProBadge.vue';

// Fields for the Social card in view, then the post caption. Every change
// emits a new Social set; the dialog saves it with the creative set.
const props = defineProps<{ social: SocialContent; card: number; disabled?: boolean; writing?: boolean }>();
const emit = defineEmits<{ 'update:social': [social: SocialContent]; rewrite: [] }>();
const kind = computed(() => props.card <= 0 ? 'cover' : props.card <= props.social.keys.length ? 'key' : 'week');
const key = computed(() => props.social.keys[props.card - 1]);
const value = (event: Event) => (event.target as HTMLInputElement | HTMLTextAreaElement).value;
const list = (text: string, limit: number) => [...new Set(text.split(/\s*[;,\n]\s*/).map(item => item.trim().slice(0, 60)).filter(Boolean))].slice(0, limit);
const tags = (text: string) => [...new Set(text.split(/[\s,]+/).map(tag => `#${tag.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')}`).filter(tag => /^#[\p{L}\p{N}_]{1,60}$/u.test(tag)))].slice(0, 8);
function update(change: Partial<SocialContent>) { emit('update:social', { ...props.social, ...change }); }
function updateKey(change: Partial<SocialContent['keys'][number]>) { update({ keys: props.social.keys.map((item, index) => index === props.card - 1 ? { ...item, ...change } : item) }); }
function updateWeek(change: Partial<SocialContent['week']>) { update({ week: { ...props.social.week, ...change } }); }
function updateAction(index: number, text: string) {
  const actions = Array.from({ length: 3 }, (_, item) => item === index ? text : props.social.week.actions[item] ?? '');
  while (actions.length > 1 && !actions.at(-1)) actions.pop();
  updateWeek({ actions });
}
</script>

<template>
  <div class="social-fields">
    <div class="social-fields-source">
      <span>{{ social.origin === 'ai' ? 'Written with AI. Check it before posting.' : 'Drafted from your recap.' }}</span>
      <button type="button" class="recap-quiet" :disabled="disabled || writing" @click="emit('rewrite')"><LoaderCircle v-if="writing" :size="14" class="recap-spin" /><Sparkles v-else :size="14" />{{ writing ? 'Writing…' : 'Rewrite with AI' }}<ProBadge feature="create-share" /></button>
    </div>
    <fieldset class="recap-control-group" :disabled="disabled">
      <legend>{{ kind === 'cover' ? 'Cover' : kind === 'key' ? `Key ${card}` : 'This week' }}</legend>
      <template v-if="kind === 'cover'">
        <label class="recap-field"><span class="recap-field-label">Title <small>Use *stars* to highlight</small></span><input :value="social.title" maxlength="120" @input="update({ title: value($event) })" /></label>
        <label class="recap-field"><span class="recap-field-label">Hook</span><textarea :value="social.hook" rows="3" maxlength="240" @input="update({ hook: value($event) })" /></label>
      </template>
      <template v-else-if="kind === 'key' && key">
        <label class="recap-field"><span class="recap-field-label">Key point <small>Use *stars* to highlight</small></span><input :value="key.statement" maxlength="140" @input="updateKey({ statement: value($event) })" /></label>
        <label class="recap-field"><span class="recap-field-label">Explanation</span><textarea :value="key.line" rows="3" maxlength="320" @input="updateKey({ line: value($event) })" /></label>
        <label class="recap-field"><span class="recap-field-label">Scripture <small>Separate with commas</small></span><input :value="key.refs.join(', ')" @change="updateKey({ refs: list(value($event), 4) })" /></label>
      </template>
      <template v-else>
        <label class="recap-field"><span class="recap-field-label">Heading <small>Use *stars* to highlight</small></span><input :value="social.week.statement" maxlength="140" @input="updateWeek({ statement: value($event) })" /></label>
        <label v-for="index in 3" :key="index" class="recap-field"><span class="recap-field-label">Action {{ index }}</span><input :value="social.week.actions[index - 1] ?? ''" maxlength="90" @input="updateAction(index - 1, value($event))" /></label>
        <label class="recap-field"><span class="recap-field-label">Scripture <small>Separate with commas</small></span><input :value="social.week.refs.join(', ')" @change="updateWeek({ refs: list(value($event), 8) })" /></label>
        <label class="recap-field"><span class="recap-field-label">Call to action</span><input :value="social.cta.title" maxlength="80" @input="update({ cta: { ...social.cta, title: value($event) } })" /></label>
        <label class="recap-field"><span class="recap-field-label">Where to watch</span><input :value="social.cta.detail" maxlength="120" placeholder="Link in bio" @input="update({ cta: { ...social.cta, detail: value($event) } })" /></label>
      </template>
    </fieldset>
    <fieldset class="recap-control-group" :disabled="disabled">
      <legend>Post caption</legend>
      <label class="recap-field"><span class="recap-field-label">Caption</span><textarea :value="social.caption" rows="4" maxlength="1200" @input="update({ caption: value($event) })" /></label>
      <label class="recap-field"><span class="recap-field-label">Hashtags <small>Separate with spaces</small></span><input :value="social.hashtags.join(' ')" placeholder="#SundayMessage" @change="update({ hashtags: tags(value($event)) })" /></label>
    </fieldset>
  </div>
</template>
