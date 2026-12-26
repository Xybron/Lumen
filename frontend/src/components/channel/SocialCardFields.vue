<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { LoaderCircle, Plus, Sparkles, Trash2 } from 'lucide-vue-next';
import { SOCIAL_KEYS, SOCIAL_SCRIPTURES, scripturesTitle, socialCards } from '../../../../shared/social.js';
import { referenceList } from '../../../../shared/social-text.js';
import type { SocialContent, SocialKey, SocialScriptures } from '../../../../shared/recap.js';
import ProBadge from '@/components/licensing/ProBadge.vue';

// Fields for the Social card in view, then the post caption. Every change
// emits a new Social set; the dialog saves it with the creative set.
const props = defineProps<{ social: SocialContent; card: number; scripture: string; disabled?: boolean; writing?: boolean }>();
const emit = defineEmits<{ 'update:social': [social: SocialContent]; 'update:card': [index: number]; rewrite: [] }>();
const cards = computed(() => socialCards(props.social)), current = computed(() => cards.value[props.card] ?? cards.value[0]);
const kind = computed(() => current.value.kind), key = computed(() => props.social.keys[current.value.key]);
const hasPage = computed(() => cards.value.at(-1)?.kind === 'scriptures');
const value = (event: Event) => (event.target as HTMLInputElement | HTMLTextAreaElement).value;
const list = (text: string, limit: number) => [...new Set(text.split(/\s*[;,\n]\s*/).map(item => item.trim().slice(0, 60)).filter(Boolean))].slice(0, limit);
const tags = (text: string) => [...new Set(text.split(/[\s,]+/).map(tag => `#${tag.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')}`).filter(tag => /^#[\p{L}\p{N}_]{1,60}$/u.test(tag)))].slice(0, 8);
function update(change: Partial<SocialContent>) { emit('update:social', { ...props.social, ...change }); }
function updateKey(change: Partial<SocialKey>) { update({ keys: props.social.keys.map((item, index) => index === current.value.key ? { ...item, ...change } : item) }); }
function updateWeek(change: Partial<SocialContent['week']>) { update({ week: { ...props.social.week, ...change } }); }
function updateAction(index: number, text: string) {
  const actions = Array.from({ length: 3 }, (_, item) => item === index ? text : props.social.week.actions[item] ?? '');
  while (actions.length > 1 && !actions.at(-1)) actions.pop();
  updateWeek({ actions });
}

// A card taken out here can be put back as it was.
const removedKey = ref<{ at: number; key: SocialKey }>(), removedPage = ref<SocialScriptures>();
function removeKey() {
  const at = current.value.key, keys = props.social.keys.filter((_, index) => index !== at);
  removedKey.value = { at, key: props.social.keys[at] };
  update({ keys }); emit('update:card', Math.min(at + 1, keys.length));
}
function addKey() {
  const { at, key: item } = removedKey.value ?? { at: SOCIAL_KEYS, key: { statement: 'Add your *point*', line: '', refs: [] } }, index = Math.min(at, props.social.keys.length);
  removedKey.value = undefined;
  update({ keys: [...props.social.keys.slice(0, index), item, ...props.social.keys.slice(index)] }); emit('update:card', index + 1);
}

// The references keep the text as it is typed. An empty list takes the page
// away, so it only counts once the field is left.
const lines = (text: string) => text.split('\n').map(line => line.replace(/^\s*[-•]\s+/, '').trim().slice(0, 160)).filter(Boolean).slice(0, SOCIAL_SCRIPTURES);
const references = ref('');
watch(() => (props.social.scriptures?.refs ?? []).join('\n'), saved => { if (lines(references.value).join('\n') !== saved) references.value = saved; }, { immediate: true });
function updatePage(change: Partial<SocialScriptures>) { update({ scriptures: { title: '', refs: [], ...props.social.scriptures, ...change } }); }
function typeReferences(event: Event) { references.value = value(event); const refs = lines(references.value); if (refs.length) updatePage({ refs }); }
function leaveReferences() { if (lines(references.value).length) references.value = lines(references.value).join('\n'); else removePage(); }
function removePage() {
  removedPage.value = props.social.scriptures;
  updatePage({ refs: [] }); emit('update:card', cards.value.length - 2);
}
function addPage() {
  const used = [...new Set([...referenceList(props.scripture, 4), ...props.social.keys.flatMap(item => item.refs), ...props.social.week.refs])].slice(0, SOCIAL_SCRIPTURES);
  updatePage(removedPage.value ?? { refs: used.length ? used : ['Add your scripture'] });
  removedPage.value = undefined; emit('update:card', cards.value.length);
}
</script>

<template>
  <div class="social-fields">
    <div class="social-fields-source">
      <span>{{ social.origin === 'ai' ? 'Written with AI. Check it before posting.' : 'Drafted from your recap.' }}</span>
      <button type="button" class="recap-quiet" :disabled="disabled || writing" @click="emit('rewrite')"><LoaderCircle v-if="writing" :size="14" class="recap-spin" /><Sparkles v-else :size="14" />{{ writing ? 'Writing…' : 'Rewrite with AI' }}<ProBadge feature="create-share" /></button>
    </div>
    <fieldset class="recap-control-group" :disabled="disabled">
      <legend>{{ current.label }}</legend>
      <template v-if="kind === 'cover'">
        <label class="recap-field"><span class="recap-field-label">Title <small>Use *stars* to highlight</small></span><input :value="social.title" maxlength="120" @input="update({ title: value($event) })" /></label>
        <label class="recap-field"><span class="recap-field-label">Hook</span><textarea :value="social.hook" rows="3" maxlength="240" @input="update({ hook: value($event) })" /></label>
      </template>
      <template v-else-if="kind === 'key' && key">
        <label class="recap-field"><span class="recap-field-label">Key point <small>Use *stars* to highlight</small></span><input :value="key.statement" maxlength="140" @input="updateKey({ statement: value($event) })" /></label>
        <label class="recap-field"><span class="recap-field-label">Explanation</span><textarea :value="key.line" rows="3" maxlength="320" @input="updateKey({ line: value($event) })" /></label>
        <label class="recap-field"><span class="recap-field-label">Scripture <small>Separate with commas</small></span><input :value="key.refs.join(', ')" @change="updateKey({ refs: list(value($event), 4) })" /></label>
      </template>
      <template v-else-if="kind === 'week'">
        <label class="recap-field"><span class="recap-field-label">Heading <small>Use *stars* to highlight</small></span><input :value="social.week.statement" maxlength="140" @input="updateWeek({ statement: value($event) })" /></label>
        <label v-for="index in 3" :key="index" class="recap-field"><span class="recap-field-label">Action {{ index }}</span><input :value="social.week.actions[index - 1] ?? ''" maxlength="90" @input="updateAction(index - 1, value($event))" /></label>
        <label v-if="!hasPage" class="recap-field"><span class="recap-field-label">Scripture <small>Separate with commas</small></span><input :value="social.week.refs.join(', ')" @change="updateWeek({ refs: list(value($event), 8) })" /></label>
        <label class="recap-field"><span class="recap-field-label">Call to action</span><input :value="social.cta.title" maxlength="80" @input="update({ cta: { ...social.cta, title: value($event) } })" /></label>
        <label class="recap-field"><span class="recap-field-label">Where to watch</span><input :value="social.cta.detail" maxlength="120" placeholder="Link in bio" @input="update({ cta: { ...social.cta, detail: value($event) } })" /></label>
      </template>
      <template v-else>
        <label class="recap-field"><span class="recap-field-label">Heading <small>Use *stars* to highlight</small></span><input :value="social.scriptures?.title" maxlength="120" :placeholder="scripturesTitle({ scriptures: { title: '', refs: social.scriptures?.refs ?? [] } })" @input="updatePage({ title: value($event) })" /></label>
        <label class="recap-field"><span class="recap-field-label">Scriptures <small>One per line, with a note after a dash</small></span><textarea :value="references" rows="8" maxlength="4000" placeholder="Psalm 23:1 — The Lord is my shepherd" @input="typeReferences" @change="leaveReferences" /></label>
      </template>
      <div v-if="kind !== 'cover'" class="social-card-actions">
        <template v-if="kind === 'key'">
          <button v-if="social.keys.length < SOCIAL_KEYS" type="button" class="recap-quiet" @click="addKey"><Plus :size="14" />{{ removedKey ? 'Put the point back' : 'Add a point' }}</button>
          <button v-if="social.keys.length > 1" type="button" class="recap-quiet" @click="removeKey"><Trash2 :size="14" />Remove this point</button>
        </template>
        <button v-else-if="kind === 'scriptures'" type="button" class="recap-quiet" @click="removePage"><Trash2 :size="14" />Remove this page</button>
        <button v-else-if="!hasPage" type="button" class="recap-quiet" @click="addPage"><Plus :size="14" />{{ removedPage ? 'Put the Scriptures page back' : 'Add a Scriptures page' }}</button>
      </div>
    </fieldset>
    <fieldset class="recap-control-group" :disabled="disabled">
      <legend>Post caption</legend>
      <label class="recap-field"><span class="recap-field-label">Caption</span><textarea :value="social.caption" rows="4" maxlength="1200" @input="update({ caption: value($event) })" /></label>
      <label class="recap-field"><span class="recap-field-label">Hashtags <small>Separate with spaces</small></span><input :value="social.hashtags.join(' ')" placeholder="#SundayMessage" @change="update({ hashtags: tags(value($event)) })" /></label>
    </fieldset>
  </div>
</template>
