import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue';

// The dock and floating utilities share the frontmost dialog's focus scope.
// They remain accessible without disabling keyboard or pointer protections.
const hosts = shallowRef<HTMLElement[]>([]);
export const workspaceDockTarget = computed(() => hosts.value.at(-1) ?? 'body');
export const workspaceDockVisible = ref(false);
export const workspaceDockElement = shallowRef<HTMLElement | null>(null);
/** The strip of a running workflow, on the page of the workflows: where it is, right above the dock. */
export const workspaceStrip = shallowRef<{ top: number; bottom: number } | null>(null);
export const workspaceNavigating = ref(false);
// Exit animations can outlive the navigating flag, including switches between
// channels on the same route. Old dialogs must not reclaim keyboard focus.
export const workspaceNavigationVersion = ref(0);
const guards = new Set<() => boolean | Promise<boolean>>();
const closers = new Set<() => boolean | Promise<boolean>>();
let pending: Promise<boolean> | undefined;

export function useWorkspaceDockHost(element: Ref<HTMLElement | null>, active: () => boolean = () => true) {
  let current: HTMLElement | null = null;
  function remove() {
    if (current) hosts.value = hosts.value.filter(host => host !== current);
    current = null;
  }
  watch(() => active() ? element.value : null, host => {
    remove();
    if (host) { current = host; hosts.value = [...hosts.value, host]; }
  }, { flush: 'sync' });
  onBeforeUnmount(remove);
  // Live regions in a moving utility can make aria-hidden's snapshot preserve
  // an older dialog. Track the current stack independently so its controls
  // cannot remain exposed or focusable beneath a newer modal.
  return computed(() => {
    const host = element.value;
    return !!host && active() && hosts.value.includes(host) && hosts.value.at(-1) !== host;
  });
}

export function useWorkspaceNavigationGuard(guard: () => boolean | Promise<boolean>) {
  guards.add(guard);
  onBeforeUnmount(() => guards.delete(guard));
}

export function useWorkspaceNavigationClose(close: () => boolean | Promise<boolean>) {
  closers.add(close);
  onBeforeUnmount(() => closers.delete(close));
}

/** Save private work before changing a route or the focused channel. */
export async function navigateWorkspace(action: () => void | Promise<unknown>): Promise<boolean> {
  if (pending) return false;
  const task = (async () => {
    try {
      for (const guard of guards) if (!await guard()) return false;
      workspaceNavigating.value = true;
      workspaceNavigationVersion.value++;
      for (const close of [...closers]) if (!await close()) return false;
      await nextTick();
      await action();
      await nextTick();
      return true;
    } finally { workspaceNavigating.value = false; }
  })();
  pending = task;
  try { return await task; } finally { if (pending === task) pending = undefined; }
}
