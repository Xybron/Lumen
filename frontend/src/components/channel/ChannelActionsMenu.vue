<script setup lang="ts">
import { computed, ref } from 'vue';
import { MoreHorizontal, Pencil, Copy, Trash2, ExternalLink, ArrowUp, ArrowDown, Hand } from 'lucide-vue-next';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useContentStore } from '@/stores/content';
import { useIdentityStore } from '@/stores/identity';
import { usePresenceStore } from '@/stores/presence';
import { useChannelOperations } from '@/composables/useChannelOperations';
import { useConfirmation } from '@/composables/useConfirmation';
import { channelGroup } from '@/lib/channel-groups';
import { openProjection } from '@/lib/tauri';
const props = defineProps<{ channelId: string }>();
const content = useContentStore(), identity = useIdentityStore(), presence = usePresenceStore(), ops = useChannelOperations();
const { confirmAction } = useConfirmation();
const channel = computed(() => content.channels.find(c => c.id === props.channelId));
const siblings = computed(() => content.channels.filter(c => channel.value && channelGroup(c.kind) === channelGroup(channel.value.kind) && identity.can(c.id, 'view')));
const index = computed(() => siblings.value.findIndex(c => c.id === props.channelId));
const editable = computed(() => ops.canEdit(props.channelId) && !ops.busy.value);
const menuOpen = ref(false), renaming = ref(false), name = ref(''), saving = ref(false);
function rename() { name.value = channel.value?.name ?? ''; renaming.value = true; }
async function saveName() {
  if (!name.value.trim() || !editable.value || saving.value) return;
  saving.value = true;
  try { if (await content.renameChannel(props.channelId, name.value.trim())) renaming.value = false; }
  finally { saving.value = false; }
}
async function move(direction: -1 | 1) {
  const target = siblings.value[index.value + direction];
  if (target && editable.value && ops.canEdit(target.id)) await content.moveChannel(props.channelId, target.id, direction > 0);
}
async function takeover() {
  const controller = presence.controllerOf(props.channelId);
  if (!identity.can(props.channelId, 'author')) return;
  if (await confirmAction({ title: 'Take control?', description: `You will control “${channel.value?.name}” instead of ${presence.userName(controller)}.`, confirmLabel: 'Take control' }) && presence.controllerOf(props.channelId) === controller && identity.can(props.channelId, 'author')) presence.takeover(props.channelId);
}
defineExpose({ open: () => { menuOpen.value = true; } });
</script>
<template>
  <DropdownMenu v-if="channel && !['scripture','notes'].includes(channel.kind)" v-model:open="menuOpen">
    <DropdownMenuTrigger as-child><button class="channel-actions" :aria-label="`Options for ${channel.name}`" :title="`Options for ${channel.name}`" @click.stop><MoreHorizontal :size="15" /></button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" side="right" :side-offset="6" class="w-48">
      <DropdownMenuItem :disabled="!editable" @select="rename"><Pencil :size="14" />Rename</DropdownMenuItem>
      <DropdownMenuItem :disabled="!editable || !identity.can('*', 'author')" @select="ops.duplicate(channelId)"><Copy :size="14" />Duplicate</DropdownMenuItem>
      <DropdownMenuItem @select="openProjection(channelId)"><ExternalLink :size="14" />Open channel output</DropdownMenuItem>
      <DropdownMenuItem v-if="presence.controlledByOther(channelId)" :disabled="!identity.can(channelId, 'author')" @select="takeover"><Hand :size="14" />Take control</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem :disabled="!editable || index === 0 || !ops.canEdit(siblings[index - 1]?.id ?? '')" @select="move(-1)"><ArrowUp :size="14" />Move up</DropdownMenuItem>
      <DropdownMenuItem :disabled="!editable || index === siblings.length - 1 || !ops.canEdit(siblings[index + 1]?.id ?? '')" @select="move(1)"><ArrowDown :size="14" />Move down</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem class="text-red-300" :disabled="!editable || !identity.can('*', 'author')" @select="ops.remove([channelId])"><Trash2 :size="14" />Delete channel</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
  <Dialog v-model:open="renaming"><DialogContent class="sm:max-w-sm"><DialogHeader><DialogTitle>Rename channel</DialogTitle><DialogDescription>Use a name that is easy to recognise during a service.</DialogDescription></DialogHeader><form class="grid gap-4" @submit.prevent="saveName"><input v-model="name" aria-label="Channel name" maxlength="100" class="channel-name-input" autofocus :disabled="saving" /><DialogFooter><Button type="button" variant="ghost" @click="renaming = false">Cancel</Button><Button type="submit" variant="accent" :disabled="!name.trim() || saving || !editable">Save name</Button></DialogFooter></form></DialogContent></Dialog>
</template>
<style scoped>
.channel-actions { display:flex;align-items:center;justify-content:center;width:28px;height:30px;flex-shrink:0;color:var(--text-muted);border-radius:6px; }
.channel-actions:hover,.channel-actions[data-state="open"] { color:var(--text-primary);background:#ffffff0a; }
.channel-actions:focus-visible { outline:2px solid var(--accent);outline-offset:1px; }
.channel-name-input { width:100%;height:36px;padding:0 10px;border:1px solid var(--border-glow);border-radius:7px;background:var(--surface-2); }
.channel-name-input:focus-visible { outline:2px solid var(--accent);outline-offset:2px; }
</style>
