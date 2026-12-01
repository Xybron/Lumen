import { useIdentityStore } from '@/stores/identity';

// Private, session-only editor drafts. Never write these into the public content
// store (or browser storage) just because an operator switches workspaces.
const caches = new WeakMap<ReturnType<typeof useIdentityStore>, Map<string, unknown>>();

export function useWorkspaceDraftCache<T>(namespace: string) {
  const identity = useIdentityStore();
  let cache = caches.get(identity);
  if (!cache) {
    cache = new Map();
    caches.set(identity, cache);
    let owner = identity.me?.id;
    const sessionCache = cache;
    identity.$subscribe(() => {
      const nextOwner = identity.me?.id;
      if (owner !== nextOwner) sessionCache.clear();
      owner = nextOwner;
    }, { detached: true, flush: 'sync' });
  }
  const keyFor = (key: string) => `${namespace}:${key}`;
  return {
    peek(key: string): T | undefined { return cache.get(keyFor(key)) as T | undefined; },
    take(key: string): T | undefined {
      const value = cache.get(keyFor(key)) as T | undefined;
      cache.delete(keyFor(key));
      return value;
    },
    save(key: string, value: T) {
      if (identity.isAuthenticated) cache.set(keyFor(key), JSON.parse(JSON.stringify(value)));
    },
    clear(key: string) { cache.delete(keyFor(key)); },
  };
}
