import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { useIdentityStore } from '@/stores/identity';
import { usePresenceStore } from '@/stores/presence';
import { useStudioStore } from '@/stores/studio';
import { useWorshipStore } from '@/stores/worship';
import { useSharedListeningStore } from '@/stores/shared-listening';
import { useNotesEditorStore } from '@/stores/notes-editor';
import { useConfirmation } from './useConfirmation';
import { navigateWorkspace } from './useWorkspaceDock';
import { channelGroup, channelGroupInfo, type ChannelGroup } from '@/lib/channel-groups';
import type { Item } from '@/types';

export const channelOperationBusy = ref(false);
// Manage lands on the channel's controls while retaining any suspended editor.
export const channelManagementTarget = ref<string | null>(null);

export function useChannelOperations() {
  const content = useContentStore(), engines = useEnginesStore(), identity = useIdentityStore(), presence = usePresenceStore();
  const studio = useStudioStore(), worship = useWorshipStore(), listening = useSharedListeningStore(), notesEditors = useNotesEditorStore(), router = useRouter();
  const { confirmAction } = useConfirmation();
  const canEdit = (id: string) => identity.can(id, 'author') && !presence.controlledByOther(id);
  async function focus(id: string, options: { manage?: boolean } = {}) {
    return navigateWorkspace(async () => {
      await content.load({ force: true });
      if (content.loadError || !content.channels.some(channel => channel.id === id) || !identity.can(id, 'view')) {
        toast.error(content.loadError || 'This channel is no longer available.'); return;
      }
      // Choosing Notes again with a note open goes to its library, so that note stays closed.
      if (router.currentRoute.value.path === '/' && engines.focusedChannelId === id) notesEditors.forget(id);
      channelManagementTarget.value = options.manage ? id : null;
      engines.focusChannel(id);
      if (router.currentRoute.value.path !== '/') await router.push('/');
    });
  }
  async function create(kind: ChannelGroup, name?: string) {
    if (channelOperationBusy.value || !identity.can('*', 'author')) return;
    channelOperationBusy.value = true;
    try {
      await navigateWorkspace(async () => {
        const created = await content.addChannel(name?.trim() || `Untitled ${channelGroupInfo(kind).single}`, kind);
        channelManagementTarget.value = null;
        engines.focusChannel(created.channelId);
        if (router.currentRoute.value.path !== '/') await router.push('/');
      });
    } catch (error) { toast.error((error as Error).message); }
    finally { channelOperationBusy.value = false; }
  }
  /** Creates a channel, and optionally its first slide, without leaving the
   * current view, so a dialog can still show a failure; open it with focus().
   * Throws when the channel was not saved. */
  async function add(kind: ChannelGroup, name: string, firstItem?: Partial<Item>) {
    if (!identity.can('*', 'author')) throw new Error('Your role can view channels but not create them.');
    if (channelOperationBusy.value) throw new Error('Another channel change is still finishing. Try again in a moment.');
    channelOperationBusy.value = true;
    try {
      const created = await content.addChannel(name.trim() || `Untitled ${channelGroupInfo(kind).single}`, kind);
      if (firstItem && !await content.addItem(created.playlistId, firstItem))
        toast.warning('The presentation was created, but its first slide could not be saved.');
      return created;
    } finally { channelOperationBusy.value = false; }
  }
  async function duplicate(id: string) {
    if (['scripture','notes'].includes(content.channels.find(channel => channel.id === id)?.kind ?? '') || channelOperationBusy.value || !canEdit(id) || !identity.can('*', 'author')) return;
    channelOperationBusy.value = true;
    try {
      await navigateWorkspace(async () => {
        const source = content.channels.find(channel => channel.id === id);
        if (!source || !canEdit(id)) return;
        const copy = await content.duplicateChannel(id);
        if (source.kind === 'scripture' || source.kind === 'lyrics') {
          try {
            await Promise.all([worship.load(id), worship.load(copy)]);
            const state = worship.workspaces[id];
            if (source.kind === 'scripture') await worship.command(copy, { type: 'version', versionId: state.versionId });
            else await worship.command(copy, { type: 'setlist', songIds: [...state.setlist] });
            const cue = worship.drafts[id] ?? state.live;
            if (cue) await worship.prepare(copy, { ...cue.selection });
          } catch { toast.warning('Channel copied. Check its Bible version or setlist before use.'); }
        }
        channelManagementTarget.value = null; engines.focusChannel(copy);
        if (router.currentRoute.value.path !== '/') await router.push('/');
      });
    } catch (error) { toast.error((error as Error).message); }
    finally { channelOperationBusy.value = false; }
  }
  async function remove(ids: string[], group?: ChannelGroup) {
    if (channelOperationBusy.value || !ids.length || !identity.can('*', 'author') || ids.some(id => !canEdit(id))) return;
    const channels = content.channels.filter(channel => ids.includes(channel.id));
    if (channels.some(channel => ['scripture','notes'].includes(channel.kind))) return;
    if (channels.length !== ids.length) return;
    await studio.load();
    if (!studio.state || studio.loadError) { toast.error('Could not check scene usage. Please try again.'); return; }
    const sourceIds = new Set(studio.state?.sources.filter(source => source.kind === 'channel' && ids.includes(source.channelId ?? '')).map(source => source.id));
    const uses = (scene: { layers: Array<{ sourceId?: string }> }) => scene.layers.some(layer => sourceIds.has(layer.sourceId ?? ''));
    const scenes = studio.state?.scenes.filter(uses) ?? [];
    const onProgram = !!studio.state?.program && uses(studio.state.program);
    const title = channels.length === 1 ? 'Delete channel?' : group ? `Delete all ${channels.length} ${group === 'timer' ? 'timers' : channelGroupInfo(group).label + ' channels'}?` : `Delete ${channels.length} channels?`;
    if (!await confirmAction({ title,
      description: `${channels.length === 1 ? 'This channel' : `These ${channels.length} channels`} and ${channels.length === 1 ? 'its' : 'their'} saved content will be removed.`,
      items: channels.map(channel => ({ name: channel.name, kind: channelGroup(channel.kind), description: channel.kind === 'timer' ? 'Timer channel' : `${channelGroupInfo(channelGroup(channel.kind)).label} channel` })),
      details: scenes.map(scene => `Used in scene: ${scene.name}`),
      warning: onProgram ? { title: 'Currently used by Program', description: `Deleting ${channels.length === 1 ? 'this channel' : 'these channels'} will make ${channels.length === 1 ? 'its' : 'their'} content unavailable in Program.` } : undefined,
      note: 'Shared media, songs and Bible libraries are kept.',
      confirmLabel: channels.length === 1 ? 'Delete channel' : `Delete ${channels.length} channels`, tone: 'danger',
    })) return;
    if (ids.some(id => !canEdit(id))) return;
    if (group && content.channels.filter(channel => channelGroup(channel.kind) === group).some(channel => !ids.includes(channel.id))) {
      toast('The group changed. Review its channels before deleting.'); return;
    }
    channelOperationBusy.value = true;
    try {
      await navigateWorkspace(async () => {
        if (ids.some(id => !canEdit(id))) return;
        for (const id of ids) {
          if (listening.isLinked(id)) await listening.unlinkChannel(id);
          else if (worship.listening[id]?.session) await worship.stopListening(id);
        }
        const removed = await content.removeChannels(ids);
        if (!removed) return;
        toast.success(`${channels.length === 1 ? 'Channel' : `${channels.length} channels`} deleted`, {
          duration: 20000,
          description: channels.some(channel => channel.kind === 'timer') ? 'Undo restores timer settings and scene connections.' : undefined,
          action: { label: 'Undo', onClick: async () => {
            if (removed.channels.some(({ value }) => !identity.can(value.id, 'author'))) { toast.error('You no longer have permission to restore these channels.'); return; }
            try { if (await content.restoreChannels(removed)) toast.success('Channels restored'); }
            catch (error) { toast.error((error as Error).message); }
          } },
        });
      });
    } catch (error) { toast.error((error as Error).message); }
    finally { channelOperationBusy.value = false; }
  }
  return { focus, create, add, duplicate, remove, canEdit, busy: channelOperationBusy };
}
