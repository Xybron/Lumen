import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { useIdentityStore } from '@/stores/identity';
import { channelGroup, type ChannelGroup } from '@/lib/channel-groups';
import { dockItems, dockKeyNumber, nextDockChannel, typesWithOption, type DockItem, type DockItemId } from '@/lib/dock-shortcuts';
import { hasOpenMenu } from '@/lib/keyboard-scope';
import { ariaKeys, keys } from '@/lib/platform-keys';
import { useChannelOperations } from './useChannelOperations';
import { useMultiview } from './useMultiview';
import { useOpenWorkflow } from './useOpenWorkflow';
import { navigateWorkspace, workspaceDockElement } from './useWorkspaceDock';

/** True while ⌥ (Alt) is held: the dock shows each item's number. */
export const dockNumbersShown = ref(false);
const HOLD_MS = 500;

/** The dock's items, numbered as this station's dock shows them. */
export function useDockItems() {
  const content = useContentStore(), identity = useIdentityStore();
  return computed(() => {
    const viewable: Partial<Record<ChannelGroup, number>> = {};
    for (const channel of content.channels) {
      if (!identity.can(channel.id, 'view')) continue;
      const group = channelGroup(channel.kind);
      viewable[group] = (viewable[group] ?? 0) + 1;
    }
    return dockItems(viewable, identity.can('*', 'author'));
  });
}
export const dockShortcutTitle = (title: string, number?: number) => number === undefined ? title : `${title} · ${keys(`alt+${number}`)}`;
export const dockShortcutAria = (number?: number) => number === undefined ? undefined : ariaKeys(`alt+${number}`);

/** Mounted with the dock: ⌥1–⌥9 and ⌥0 work wherever the dock is showing and usable. */
export function useDockShortcuts(collapsed: Ref<boolean>) {
  const items = useDockItems(), router = useRouter(), route = useRoute();
  const content = useContentStore(), engines = useEnginesStore(), identity = useIdentityStore(), ops = useChannelOperations(), multiview = useMultiview(), openWorkflow = useOpenWorkflow();
  const number = (id: DockItemId) => items.value.find(item => item.id === id)?.number;
  let hold: ReturnType<typeof setTimeout> | undefined, pointerDown = false;

  function usable() {
    const dock = workspaceDockElement.value, fullscreen = document.fullscreenElement;
    // A blocking confirmation hides or covers the dock; a fullscreen monitor hides it.
    return !!dock?.isConnected && dock.getClientRects().length > 0 && !dock.closest('[inert], [aria-hidden="true"]') &&
      (!fullscreen || fullscreen.contains(dock)) && !hasOpenMenu();
  }
  function hide() { clearTimeout(hold); hold = undefined; dockNumbersShown.value = false; }

  function openGroup(kind: ChannelGroup) {
    if (ops.busy.value) return;
    const channels = content.channels.filter(channel => channelGroup(channel.kind) === kind && identity.can(channel.id, 'view'));
    // Like the dock button: Scripture and Notes are created on first use.
    if (!channels.length) { if (identity.can('*', 'author')) void ops.create(kind); return; }
    const single = kind === 'scripture' || kind === 'notes';
    const next = nextDockChannel(single ? [channels[0].id] : channels.map(channel => channel.id),
      route.path === '/' ? engines.focusedChannelId : null, single ? null : engines.lastChannelByGroup[kind] ?? null);
    if (next) void ops.focus(next);
  }
  async function openNumber(digit: number) {
    // The numbers follow the channels. Until those have arrived the dock is shorter, and a number would open something else.
    if (!content.loaded && !content.loadError) { await content.ensureLoaded(); if (!content.loaded || !usable()) return; }
    const item = items.value.find(item => item.number === digit);
    if (item) open(item);
  }
  function open(item: DockItem) {
    if (item.id === 'studio' || item.id === 'media') void navigateWorkspace(() => router.push(`/${item.id}`));
    else if (item.id === 'workflows') void openWorkflow();
    else if (item.id === 'multiview') multiview.toggle();
    else if (item.id === 'recordings') window.open('/recordings', '_blank', 'noopener');
    else openGroup(item.id);
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Alt') {
      if (event.repeat || event.ctrlKey || event.metaKey || event.shiftKey || pointerDown || collapsed.value) return;
      clearTimeout(hold);
      hold = setTimeout(() => { if (usable() && !typesWithOption(document.activeElement)) dockNumbersShown.value = true; }, HOLD_MS);
      return;
    }
    const digit = dockKeyNumber(event);
    if (digit === null) { hide(); return; }
    clearTimeout(hold);
    if (event.defaultPrevented || typesWithOption(event.target) || !usable()) return;
    event.preventDefault();
    if (!event.repeat) void openNumber(digit);
  }
  function keyup(event: KeyboardEvent) {
    if (event.key !== 'Alt') return;
    // Releasing Alt on its own shows the Windows menu bar; not after a deliberate hold.
    if (dockNumbersShown.value) event.preventDefault();
    hide();
  }
  const press = () => { pointerDown = true; hide(); }, release = () => { pointerDown = false; };
  const away = () => { pointerDown = false; hide(); };
  onMounted(() => {
    window.addEventListener('keydown', keydown, true);
    window.addEventListener('keyup', keyup, true);
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', away);
    document.addEventListener('visibilitychange', away);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', keydown, true);
    window.removeEventListener('keyup', keyup, true);
    window.removeEventListener('pointerdown', press, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('pointercancel', release, true);
    window.removeEventListener('blur', away);
    document.removeEventListener('visibilitychange', away);
    hide();
  });
  watch([() => route.fullPath, collapsed], hide);
  return { items, number };
}
