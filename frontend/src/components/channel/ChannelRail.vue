<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus, BookOpen, Music2, Presentation, NotebookPen, Timer, GripVertical } from 'lucide-vue-next';
import { VueDraggable } from 'vue-draggable-plus';
import { Button } from '@/components/ui/button';
import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { useIdentityStore } from '@/stores/identity';
import { channelGroup, channelGroupInfo, type ChannelGroup } from '@/lib/channel-groups';
import { useChannelOperations } from '@/composables/useChannelOperations';
import ChannelActionsMenu from './ChannelActionsMenu.vue';
const props = defineProps<{ kind: ChannelGroup; statusFor?: (id: string) => string; embedded?: boolean }>();
const content = useContentStore(), engines = useEnginesStore(), identity = useIdentityStore(), ops = useChannelOperations();
const info = computed(() => channelGroupInfo(props.kind));
const icon = computed(() => ({ presentation: Presentation, scripture: BookOpen, lyrics: Music2, notes: NotebookPen, timer: Timer }[props.kind]));
const channels = computed(() => content.channels.filter(c => channelGroup(c.kind) === props.kind && identity.can(c.id, 'view')));
const canReorder = computed(() => channels.value.length > 1 && channels.value.every(c => ops.canEdit(c.id)) && !ops.busy.value);
const ordered = computed({ get: () => [...channels.value], set: order => {
  if (!canReorder.value) return;
  const ids = order.map(c => c.id), oldIds = channels.value.map(c => c.id);
  if (ids.length !== oldIds.length || new Set(ids).size !== oldIds.length || ids.some(id => !oldIds.includes(id))) return;
  void content.save(draft => {
    if (ids.some(id => !ops.canEdit(id))) return;
    const byId = new Map(draft.channels.map(c => [c.id, c]));
    if (ids.some(id => !byId.has(id))) return;
    let i = 0; draft.channels = draft.channels.map(c => ids.includes(c.id) ? byId.get(ids[i++]!)! : c);
  });
} });
const menus = new Map<string, { open: () => void }>();
const adding = ref(false), name = ref('');
async function create() { if (name.value.trim()) { await ops.create(props.kind, name.value); name.value = ''; adding.value = false; } }
function status(id: string) {
  if (props.statusFor) return props.statusFor(id);
  if (props.kind === 'scripture') return 'Scripture channel';
  if (props.kind === 'lyrics') return 'Lyrics channel';
  if (props.kind === 'timer') return 'Timer';
  const count = content.playlistForChannel(id)?.items.length ?? 0;
  return `${count} ${count === 1 ? 'slide' : 'slides'}`;
}
</script>
<template>
  <aside class="channel-rail" :class="{ panel: !embedded }" :aria-label="`${info.label} channels`">
    <header class="channel-rail-heading"><component :is="icon" :size="15" /><h2>{{info.label}}</h2><span>{{channels.length}}</span><slot name="header" /></header>
    <VueDraggable v-model="ordered" class="channel-rail-list" handle=".channel-reorder" draggable=".channel-row" :disabled="!canReorder" :animation="160" :force-fallback="true" :fallback-tolerance="5" :scroll-sensitivity="50" :scroll-speed="8" ghost-class="channel-row-ghost">
      <div v-for="channel in ordered" :key="channel.id" class="channel-row" :class="{ active: engines.focusedChannelId === channel.id }" :data-channel-id="channel.id" @contextmenu.prevent="menus.get(channel.id)?.open()">
        <span v-if="canReorder" class="channel-reorder" title="Drag to reorder. Move up and down are also in Options." aria-hidden="true"><GripVertical :size="12" /></span>
        <button class="channel-select" :aria-label="`Open ${info.single} ${channel.name}`" :aria-current="engines.focusedChannelId === channel.id ? 'true' : undefined" @click="ops.focus(channel.id)"><strong>{{channel.name}}</strong><small>{{status(channel.id)}}</small></button>
        <ChannelActionsMenu :ref="el => { if (el) menus.set(channel.id, el as any); else menus.delete(channel.id); }" :channel-id="channel.id" />
      </div>
      <div v-if="!channels.length" class="channel-empty"><p>Create your first {{info.single}}.</p></div>
    </VueDraggable>
    <footer class="channel-rail-footer"><form v-if="adding" class="grid gap-2" @submit.prevent="create"><input v-model="name" aria-label="New channel name" :placeholder="`${info.label} name…`" maxlength="100" autofocus :disabled="ops.busy.value" /><div class="flex gap-2"><Button variant="ghost" size="sm" type="button" @click="adding=false">Cancel</Button><Button variant="accent" size="sm" type="submit" :disabled="!name.trim() || ops.busy.value">Create</Button></div></form><Button v-else variant="default" size="md" class="w-full justify-start !text-xs" :disabled="!identity.can('*','author') || ops.busy.value" @click="adding=true"><Plus :size="14" />New {{info.single}}</Button></footer>
  </aside>
</template>
<style scoped>
.channel-rail { height:100%;min-height:0;min-width:0;display:flex;flex-direction:column;overflow:hidden; }
.channel-rail-heading { display:flex;align-items:center;gap:8px;min-height:46px;padding:8px 14px;border-bottom:1px solid var(--border-hair);flex-shrink:0; }
.channel-rail-heading h2 { font-size:12px;font-weight:600; }.channel-rail-heading>svg,.channel-rail-heading>span { color:var(--text-muted); }.channel-rail-heading>span { font-size:10px;font-variant-numeric:tabular-nums; }
.channel-rail-list { flex:1;min-height:0;overflow-y:auto;padding:8px;display:flex;flex-direction:column;gap:3px; }
.channel-row { display:flex;align-items:center;gap:2px;padding:0 4px;border:1px solid transparent;border-radius:7px;flex-shrink:0; }
.channel-row:hover { background:#ffffff05; }.channel-row.active { background:var(--accent-soft);border-color:var(--accent-border, #ddfb7350); }.channel-row.active strong { color:var(--accent); }
.channel-select { display:flex;flex-direction:column;gap:3px;text-align:left;min-width:0;flex:1;padding:10px 4px;font-size:12px; }.channel-select strong { font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }.channel-select small { color:var(--text-muted);font-size:10px; }
.channel-reorder { cursor:grab;color:var(--text-muted);opacity:.45;touch-action:none;padding:5px 0; }.channel-row:hover .channel-reorder { opacity:1; }.channel-row-ghost { opacity:.35; }
.channel-rail-footer { padding:10px;border-top:1px solid var(--border-hair);flex-shrink:0; }.channel-empty { padding:16px 8px;font-size:12px;color:var(--text-muted);text-align:center; }
.channel-rail input { width:100%;height:36px;padding:0 10px;background:var(--surface-2);border:1px solid var(--border-glow);border-radius:7px;font-size:12px; }.channel-rail input:focus-visible,.channel-select:focus-visible { outline:2px solid var(--accent);outline-offset:1px;border-radius:6px; }
@media(prefers-reduced-motion:reduce) { .channel-row { transition:none!important; } }
</style>
