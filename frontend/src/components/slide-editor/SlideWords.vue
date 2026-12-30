<script setup lang="ts">
import { computed } from 'vue';
import { Plus, Trash2 } from 'lucide-vue-next';
import { hasWords, isMediaSlide, slideKind } from '@/lib/slide-kinds';
import { shortId } from '@/lib/ids';
import type { Item, Stanza } from '@/types';

/** What the slide says. The long text takes the room that is left, so the fields never scroll away. */
const props = defineProps<{ item: Item }>();
const emit = defineEmits<{ change: [patch: Partial<Item>] }>();

const kind = computed(() => slideKind(props.item.type)), prayer = computed(() => kind.value === 'prayer');
const titleLabel = computed(() => prayer.value ? 'Prayer point' : kind.value === 'lyrics' ? 'Song title' : kind.value === 'announcement' ? 'Headline' : 'Title');
const bodyLabel = computed(() => prayer.value ? 'Supporting scripture' : kind.value === 'scripture' ? 'Passage' : 'Body');
const bodyHint = computed(() => prayer.value ? 'Add the passage that supports this prayer…' : props.item.layout === 'key-points' ? 'Write each point on a new line…' : 'Write the message for your audience…');
const withReference = computed(() => ['scripture', 'prayer', 'text', 'notes'].includes(kind.value));
const titleHint = computed(() => prayer.value ? 'What are we praying for?' : isMediaSlide(props.item.type) ? 'Name it for your slide list' : 'Give this slide a title');
const value = (event: Event) => (event.target as HTMLInputElement).value;

function changeStanza(id: string, patch: Partial<Stanza>) {
  emit('change', { stanzas: props.item.stanzas?.map(stanza => stanza.id === id ? { ...stanza, ...patch } : stanza) });
}
function addStanza() { emit('change', { stanzas: [...(props.item.stanzas ?? []), { id: shortId('stz'), label: '', lines: '' }] }); }
function removeStanza(id: string) { emit('change', { stanzas: props.item.stanzas?.filter(stanza => stanza.id !== id) }); }
</script>

<template>
  <label class="slide-field"><span>{{ titleLabel }}</span><input data-slide-focus :value="item.title" :placeholder="titleHint" @input="emit('change', { title: value($event) })" /></label>
  <label v-if="kind === 'announcement'" class="slide-field"><span>Subtitle</span><input :value="item.subtitle" placeholder="Add a little more context" @input="emit('change', { subtitle: value($event) })" /></label>
  <div v-if="kind === 'lyrics'" class="slide-stanzas">
    <div class="slide-field-heading"><span>Stanzas</span><button type="button" class="slide-link" @click="addStanza"><Plus :size="13" />Add stanza</button></div>
    <div v-for="(stanza, i) in item.stanzas ?? []" :key="stanza.id" class="slide-stanza">
      <div><input :value="stanza.label" :aria-label="`Stanza ${i + 1} label`" placeholder="Verse 1 / Chorus (optional)" @input="changeStanza(stanza.id, { label: value($event) })" /><button type="button" :aria-label="`Remove stanza ${i + 1}`" title="Remove stanza" @click="removeStanza(stanza.id)"><Trash2 :size="15" /></button></div>
      <textarea :value="stanza.lines" :aria-label="`Stanza ${i + 1} lines`" rows="3" placeholder="One line per row…" @input="changeStanza(stanza.id, { lines: value($event) })" />
    </div>
    <p v-if="!item.stanzas?.length">Add a stanza to start building your song.</p>
  </div>
  <label v-else-if="hasWords(item.type)" class="slide-field is-long"><span>{{ bodyLabel }}</span><textarea :value="item.body" rows="3" :placeholder="bodyHint" @input="emit('change', { body: value($event) })" /></label>
  <label v-if="withReference" class="slide-field"><span>Reference</span><input :value="item.reference" placeholder="e.g. John 4:14" @input="emit('change', { reference: value($event) })" /></label>
</template>
