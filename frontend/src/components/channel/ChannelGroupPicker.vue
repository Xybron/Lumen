<script setup lang="ts">
import { computed, ref } from 'vue';
import { BookOpen, Music2, Presentation, NotebookPen, Timer, ChevronDown, Check, Plus, Settings2, Trash2, AudioLines, Pause } from 'lucide-vue-next';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { useIdentityStore } from '@/stores/identity';
import { usePresenceStore } from '@/stores/presence';
import { useSharedListeningStore } from '@/stores/shared-listening';
import { useWorshipStore } from '@/stores/worship';
import { useRoute } from 'vue-router';
import { channelGroup, channelGroupInfo, type ChannelGroup } from '@/lib/channel-groups';
import { useChannelOperations } from '@/composables/useChannelOperations';
import { openNewChannel } from '@/composables/useNewChannel';
import ChannelActionsMenu from './ChannelActionsMenu.vue';
import { useTimers } from '@/lib/timer-client';
import { dockTimerStatus } from '@/lib/dock-timer';
import { dockGroupVisible } from '@/lib/dock-shortcuts';
import { dockShortcutAria, dockShortcutTitle } from '@/composables/useDockShortcuts';
import DockKey from '@/components/shell/DockKey.vue';
// shortcut: this item's ⌥ number on the dock (not in a channel page's header).
const props = defineProps<{ kind: ChannelGroup; workspace?: boolean; shortcut?: number }>();
const content=useContentStore(), engines=useEnginesStore(), identity=useIdentityStore(), presence=usePresenceStore(), listening=useSharedListeningStore(), worship=useWorshipStore(), ops=useChannelOperations(), route=useRoute();
const menuOpen=ref(false);
const info=computed(()=>channelGroupInfo(props.kind));
const icon=computed(()=>({presentation:Presentation,scripture:BookOpen,lyrics:Music2,notes:NotebookPen,timer:Timer}[props.kind]));
const all=computed(()=>content.channels.filter(c=>channelGroup(c.kind)===props.kind));
const channels=computed(()=>all.value.filter(c=>identity.can(c.id,'view')));
const current=computed(()=>['scripture','notes'].includes(props.kind)?channels.value[0]:channels.value.find(c=>c.id===engines.lastChannelByGroup[props.kind])??channels.value[0]);
const timers=props.kind==='timer'?useTimers():null;
const selectedTimer=computed(()=>timers?.snapshot.value?.timers.find(timer=>timer.channelId===current.value?.id));
const timerStatus=computed(()=>dockTimerStatus(selectedTimer.value,timers?.now.value??0));
const active=computed(()=>route.path==='/'&&channels.value.some(c=>c.id===engines.focusedChannelId));
const linked=(id:string)=>listening.isLinked(id)||!!worship.listening[id]?.session;
const linkedCount=computed(()=>channels.value.filter(c=>linked(c.id)).length);
const canDelete=computed(()=>all.value.length>0&&identity.can('*','author')&&all.value.every(c=>ops.canEdit(c.id))&&!ops.busy.value);
function describe(id:string) { const engine=engines.engineFor(id);return presence.controlledByOther(id)?`Controlled by ${presence.userName(presence.controllerOf(id))}`:linked(id)?'Listening':engine?.blanked.value?'Blanked':engine?.playing.value?'Playing':''; }
</script>
<template>
  <div v-if="(kind==='scripture'||kind==='notes') && dockGroupVisible(kind, channels.length, identity.can('*','author'))" class="channel-group channel-group-singleton" :class="{ 'channel-group-active':active && !workspace, 'channel-group-workspace':workspace }" :data-channel-group="kind">
    <div v-if="workspace" class="channel-group-main"><component :is="icon" :size="17" /><span class="channel-group-title">{{info.label}}</span></div>
    <button v-else class="channel-group-main" :aria-label="`Open ${info.label}`" :aria-pressed="active" :title="dockShortcutTitle(`Open ${info.label}`, shortcut)" :aria-keyshortcuts="dockShortcutAria(shortcut)" :disabled="ops.busy.value" @click="current ? ops.focus(current.id) : ops.create(kind)"><component :is="icon" :size="17" /><DockKey :number="shortcut" /><span class="channel-group-text"><span class="channel-group-title">{{info.label}}</span><small v-if="kind==='scripture'">{{linkedCount?'Listening':'Bible passages'}}</small></span><AudioLines v-if="linkedCount" :size="12" class="channel-group-listening" aria-label="Listening" /></button>
  </div>
  <div v-else-if="current && kind!=='scripture' && kind!=='notes'" class="channel-group" :class="{ 'channel-group-active':active && !workspace, 'channel-group-workspace':workspace }" :data-channel-group="kind" @contextmenu.prevent="menuOpen=true">
    <button class="channel-group-main" :aria-label="`Open ${info.label}`" :aria-pressed="workspace ? undefined : active" :title="workspace ? `Choose ${info.label} channel` : dockShortcutTitle(`Resume ${current.name}`, shortcut)" :aria-keyshortcuts="workspace ? undefined : dockShortcutAria(shortcut)" @click="workspace ? menuOpen=true : ops.focus(current.id)">
      <component :is="icon" :size="17" /><DockKey v-if="!workspace" :number="shortcut" /><span class="channel-group-text"><span class="channel-group-title">{{workspace?current.name:info.label}}<span v-if="channels.length>1" class="channel-group-count" :aria-label="`${channels.length} channels`">{{channels.length}}</span></span><small v-if="!workspace" :class="{'channel-group-timer':timerStatus}" :data-timer-state="timerStatus?.state" :title="timerStatus ? `${current.name} · ${timerStatus.state}` : current.name"><Pause v-if="timerStatus?.state==='paused'" :size="10" aria-label="Paused" />{{timerStatus?.text??current.name}}</small><small v-else>{{info.label}} channel</small></span><AudioLines v-if="linkedCount" :size="12" class="channel-group-listening" :aria-label="`${linkedCount} listening`" />
    </button>
    <DropdownMenu v-model:open="menuOpen"><DropdownMenuTrigger as-child><button class="channel-group-arrow" :aria-label="`Choose ${info.label} channel`" :title="`${info.label} channels`"><ChevronDown :size="13" /></button></DropdownMenuTrigger><DropdownMenuContent align="start" side="top" :side-offset="8" class="channel-picker-menu">
      <div class="channel-picker-heading">{{info.label}}<span>{{channels.length}}</span></div>
      <div class="channel-picker-list"><DropdownMenuItem v-for="channel in channels" :key="channel.id" :aria-label="`Switch to ${channel.name}`" @select="ops.focus(channel.id)"><component :is="icon" :size="14" /><span class="channel-picker-name">{{channel.name}}<small v-if="describe(channel.id)">{{describe(channel.id)}}</small></span><Check v-if="current.id===channel.id" :size="14" class="text-accent" /></DropdownMenuItem></div>
      <DropdownMenuSeparator /><DropdownMenuItem :disabled="!identity.can('*','author') || ops.busy.value" @select="openNewChannel(kind)"><Plus :size="14" />New {{info.single}}</DropdownMenuItem>
      <DropdownMenuItem v-if="!workspace" @select="ops.focus(current.id,{manage:true})"><Settings2 :size="14" />Manage {{info.label.toLowerCase()}}</DropdownMenuItem>
      <template v-if="!workspace"><DropdownMenuSeparator /><DropdownMenuItem class="text-red-300" :disabled="!canDelete" @select="ops.remove(all.map(c=>c.id),kind)"><Trash2 :size="14" />Delete all {{info.label.toLowerCase()}} ({{all.length}})</DropdownMenuItem></template>
    </DropdownMenuContent></DropdownMenu>
    <ChannelActionsMenu v-if="workspace" :channel-id="current.id" />
  </div>
</template>
<style scoped>
.channel-group-singleton .channel-group-main { padding-right:12px; }
.channel-group[data-channel-group="timer"]:not(.channel-group-workspace) .channel-group-text { width:115px; }
.channel-group-text small.channel-group-timer { display:flex;align-items:center;gap:4px;font-variant-numeric:tabular-nums;color:var(--text-primary); }
.channel-group { height:40px;display:flex;align-items:center;flex-shrink:0;border:1px solid transparent;border-radius:7px;color:var(--text-muted);transition:background-color 140ms,border-color 140ms; }
.channel-group:hover { background:#ffffff06; }.channel-group-active { background:var(--accent-soft); }.channel-group-active .channel-group-main { color:var(--accent); }
.channel-group-main { position:relative;display:flex;align-items:center;gap:8px;padding:4px 5px 4px 10px;min-width:0;height:100%;text-align:left; }.channel-group-main>svg { flex-shrink:0; }.channel-group-text { min-width:0;display:flex;flex-direction:column;gap:1px;line-height:1.2; }.channel-group-title { display:flex;align-items:center;gap:6px;font-size:12px;font-weight:500; }.channel-group-text small { font-size:10px;color:var(--text-muted);max-width:115px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis; }.channel-group-count { font-size:9px;font-variant-numeric:tabular-nums;background:#ffffff0a;padding:2px 4px;border-radius:4px;color:var(--text-muted); }.channel-group-active .channel-group-count { color:var(--accent); }
.channel-group-arrow { display:flex;align-items:center;justify-content:center;width:25px;height:30px;border-radius:5px;margin-right:3px; }.channel-group-arrow:hover,.channel-group-arrow[data-state="open"] { background:#ffffff0a;color:var(--text-primary); }.channel-group button:focus-visible { outline:none;box-shadow:inset 0 -2px 0 var(--accent);border-radius:5px; }
.channel-group-listening { color:#98cdb4; }.channel-group-workspace { height:55px;border-bottom:1px solid var(--border-hair);border-radius:0;padding:5px 8px;background:transparent;flex-shrink:0; }.channel-group-workspace .channel-group-main { flex:1; }.channel-group-workspace .channel-group-text { overflow:hidden; }.channel-group-workspace .channel-group-title { color:var(--text-primary);overflow:hidden;white-space:nowrap;text-overflow:ellipsis; }.channel-group-workspace .channel-group-main>svg { color:var(--text-muted); }
.channel-picker-heading { display:flex;justify-content:space-between;padding:6px 9px 8px;font-size:11px;color:var(--text-muted); }.channel-picker-list { max-height:240px;overflow-y:auto; }.channel-picker-name { flex:1;min-width:0;overflow-wrap:anywhere; }.channel-picker-name small { display:block;font-size:10px;color:var(--text-muted);margin-top:2px; }
@media(prefers-reduced-motion:reduce) { .channel-group { transition:none; } }
</style>
<style>.channel-picker-menu { width:260px;max-width:calc(100vw - 24px); }</style>
